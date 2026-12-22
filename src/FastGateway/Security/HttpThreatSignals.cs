using System.Buffers;
using System.Collections.Frozen;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;

namespace FastGateway.Security;

public readonly record struct HttpPathSignature(int Weight, string Reason);

/// <summary>
///     Jev 威胁研判使用的请求特征：过滤内网/本机 IP，并给已知扫描路径打权重。
///     使用 SIMD 向量化 <see cref="SearchValues{T}" />、<see cref="FrozenSet{T}" /> 与栈上字节缓冲区消除堆分配。
/// </summary>
public static class HttpThreatSignals
{
    private static readonly FrozenSet<string> LocalAddresses = LoadLocalAddresses();

    private static readonly FrozenSet<string> RiskyMethods =
        ((HashSet<string>)
        [
            with(StringComparer.OrdinalIgnoreCase),
            "TRACE", "CONNECT", "PROPFIND", "PROPPATCH", "MKCOL", "COPY", "MOVE", "LOCK", "UNLOCK", "DEBUG"
        ]).ToFrozenSet(StringComparer.OrdinalIgnoreCase);

    private static readonly FrozenSet<string> KnownMethods =
        ((HashSet<string>)
        [
            with(StringComparer.OrdinalIgnoreCase),
            "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT",
            "PROPFIND", "PROPPATCH", "MKCOL", "COPY", "MOVE", "LOCK", "UNLOCK", "DEBUG"
        ]).ToFrozenSet(StringComparer.OrdinalIgnoreCase);

    // SIMD 加速多模式子串检索（.NET 9+ / .NET 11 Teddy/Aho-Corasick 向量化实现）
    private static readonly SearchValues<string> VcsMetadataPatterns =
        SearchValues.Create(["/.git", "/.svn", "/.hg", "/.ds_store"], StringComparison.Ordinal);

    private static readonly SearchValues<string> SensitiveFilePatterns =
        SearchValues.Create(["/etc/passwd", "/proc/self", "/id_rsa", "/.ssh/", "/private_key"],
            StringComparison.Ordinal);

    private static readonly SearchValues<string> TraversalPatterns =
        SearchValues.Create(["../", "..\\", "%2e%2e", "%252e%252e"], StringComparison.Ordinal);

    private static readonly SearchValues<string> ConfigCredentialPatterns =
        SearchValues.Create(["appsettings.json", "gateway.config", "web.config", "credentials", "secret"],
            StringComparison.Ordinal);

    private static readonly SearchValues<string> CloudMetadataPatterns =
        SearchValues.Create(["169.254.169.254", "/latest/meta-data", "/computemetadata"], StringComparison.Ordinal);

    private static readonly SearchValues<string> InjectionPatterns =
        SearchValues.Create(["jndi:", "${", "%24%7b"], StringComparison.Ordinal);

    private static readonly SearchValues<string> AdminProbePatterns =
        SearchValues.Create([
            "/wp-login", "/wp-admin", "/xmlrpc.php", "/phpmyadmin", "/adminer",
            "/admin/config", "/manager/html", "/actuator", "/console", "/jenkins", "/v2/_catalog",
            "/server-status", "/cgi-bin"
        ], StringComparison.Ordinal);

    private static readonly SearchValues<string> AiSseProbePatterns =
        SearchValues.Create(["/mcp", "/sse", "/api/mcp"], StringComparison.Ordinal);

    public static bool ShouldTrackIp(string? rawIp)
    {
        if (!IPAddress.TryParse(rawIp, out var address)) return false;
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (IPAddress.IsLoopback(address) || address.IsIPv6LinkLocal || address.IsIPv6SiteLocal)
            return false;
        if (LocalAddresses.Contains(address.ToString())) return false;

        Span<byte> bytes = stackalloc byte[16];
        if (!address.TryWriteBytes(bytes, out _)) return false;

        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            return !(bytes[0] == 0 ||
                     bytes[0] == 10 ||
                     bytes[0] == 127 ||
                     bytes[0] >= 224 ||
                     (bytes[0] == 169 && bytes[1] == 254) ||
                     (bytes[0] == 172 && bytes[1] is >= 16 and <= 31) ||
                     (bytes[0] == 192 && bytes[1] == 168) ||
                     (bytes[0] == 100 && bytes[1] is >= 64 and <= 127));
        }

        return !(address.IsIPv6Multicast || bytes[0] is 0xfc or 0xfd);
    }

    private static FrozenSet<string> LoadLocalAddresses()
    {
        HashSet<string> result = [with(StringComparer.OrdinalIgnoreCase)];
        try
        {
            foreach (var networkInterface in NetworkInterface.GetAllNetworkInterfaces())
            {
                foreach (var unicast in networkInterface.GetIPProperties().UnicastAddresses)
                {
                    var address = unicast.Address;
                    if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
                    result.Add(address.ToString());
                }
            }
        }
        catch
        {
            // 读取网卡失败时仍保留回环/私网过滤，不能让检测器影响请求处理。
        }

        return result.ToFrozenSet(StringComparer.OrdinalIgnoreCase);
    }

    public static HttpPathSignature AnalyzePath(string path, string method)
    {
        var normalized = NormalizePath(path);
        return Classify(normalized, method);
    }

    private static HttpPathSignature Classify(string path, string method)
    {
        var span = path.AsSpan();
        var totalWeight = 0;
        string? firstReason = null;
        StringBuilder? reasonBuilder = null;

        if (span.Contains("/.env", StringComparison.Ordinal))
            AddSignal(75, "探测 .env 环境变量");
        if (span.ContainsAny(VcsMetadataPatterns))
            AddSignal(75, "探测版本控制或系统元数据");
        if (span.ContainsAny(SensitiveFilePatterns))
            AddSignal(90, "敏感文件或路径穿越");
        if (span.ContainsAny(TraversalPatterns))
            AddSignal(90, "路径穿越");
        if (span.ContainsAny(ConfigCredentialPatterns))
            AddSignal(85, "探测配置文件或凭据");
        if (span.ContainsAny(CloudMetadataPatterns))
            AddSignal(90, "探测云元数据");
        if (span.ContainsAny(InjectionPatterns))
            AddSignal(90, "注入载荷特征");
        if (span.Contains("/sdk/weblanguage", StringComparison.Ordinal))
            AddSignal(85, "设备命令注入探测");
        if (span.ContainsAny(AdminProbePatterns))
            AddSignal(60, "管理面或组件漏洞扫描");
        if (HasScriptExtension(span))
            AddSignal(50, "脚本文件扫描");
        if (span.ContainsAny(AiSseProbePatterns))
            AddSignal(60, "探测暴露的 AI/SSE 服务");

        if (RiskyMethods.Contains(method))
            AddSignal(50, $"异常 HTTP 方法 {method}");
        else if (!KnownMethods.Contains(method))
            AddSignal(30, $"非标准 HTTP 方法 {method}");

        var finalReason = reasonBuilder is not null
            ? reasonBuilder.ToString()
            : firstReason ?? string.Empty;

        return new HttpPathSignature(Math.Min(90, totalWeight), finalReason);

        void AddSignal(int weight, string reason)
        {
            totalWeight += weight;
            if (firstReason is null)
            {
                firstReason = reason;
                return;
            }

            if (reasonBuilder is null)
            {
                reasonBuilder = new StringBuilder(firstReason.Length + reason.Length + 4);
                reasonBuilder.Append(firstReason);
            }

            reasonBuilder.Append('；').Append(reason);
        }
    }

    private static string NormalizePath(string path)
    {
        var current = path;
        if (current.Contains('%'))
        {
            for (var i = 0; i < 2; i++)
            {
                try
                {
                    var decoded = Uri.UnescapeDataString(current);
                    if (decoded == current) break;
                    current = decoded;
                    if (!current.Contains('%')) break;
                }
                catch (UriFormatException)
                {
                    break;
                }
            }
        }

        if (current.Contains('\\')) current = current.Replace('\\', '/');
        if (current.AsSpan().IndexOfAnyInRange('A', 'Z') >= 0) current = current.ToLowerInvariant();
        while (current.Contains("//", StringComparison.Ordinal))
            current = current.Replace("//", "/", StringComparison.Ordinal);
        return current.Length > 2048 ? current[..2048] : current;
    }

    private static bool HasScriptExtension(ReadOnlySpan<char> path)
    {
        return path.EndsWith(".php", StringComparison.Ordinal) ||
               path.EndsWith(".jsp", StringComparison.Ordinal) ||
               path.EndsWith(".aspx", StringComparison.Ordinal) ||
               path.EndsWith(".asp", StringComparison.Ordinal) ||
               path.EndsWith(".cgi", StringComparison.Ordinal);
    }
}
