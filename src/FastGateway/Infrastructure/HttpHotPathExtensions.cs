using System.Net.Http.Headers;
using System.Text;
using FastGateway.Cluster;
using FastGateway.Peer;
using FastGateway.Risk;
using FastGateway.Services;
using Microsoft.Extensions.Primitives;
using Yarp.ReverseProxy.Model;

namespace FastGateway.Infrastructure;

/// <summary>
///     HTTP 热路径零分配扩展与请求头清洗工具。
///     利用 C# 15 扩展索引器、带标签 break/continue 与集合表达式参数消除常规转发路径上的堆分配。
/// </summary>
public static class HttpHotPathExtensions
{
    extension(RouteModel? route)
    {
        /// <summary>
        ///     C# 15 扩展索引器：直接从 YARP 路由元数据读取键值，避免反复判空与 TryGetValue 样板。
        /// </summary>
        public string? this[string metadataKey]
        {
            get
            {
                var metadata = route?.Config.Metadata;
                return metadata is not null && metadata.TryGetValue(metadataKey, out var value)
                    ? value
                    : null;
            }
        }
    }

    extension(StringValues values)
    {
        /// <summary>
        ///     在所有头值中按 OrdinalIgnoreCase 查找子串，避免 <see cref="StringValues.ToString()" /> 在多值场景下的拼接分配。
        /// </summary>
        public bool ContainsIgnoreCase(ReadOnlySpan<char> value)
        {
            var count = values.Count;
            for (var i = 0; i < count; i++)
            {
                var item = values[i];
                if (!string.IsNullOrEmpty(item) &&
                    item.AsSpan().Contains(value, StringComparison.OrdinalIgnoreCase))
                    return true;
            }

            return false;
        }

        /// <summary>
        ///     无分配读取单值头（多值时回退 ToString）。
        /// </summary>
        public string? FirstOrJoined()
        {
            return values.Count switch
            {
                0 => null,
                1 => values[0],
                _ => values.ToString()
            };
        }

        /// <summary>
        ///     按逗号分隔的首段进行大小写不敏感匹配（如 X-Forwarded-Proto: https,http）。
        /// </summary>
        public bool FirstCommaSegmentEqualsIgnoreCase(ReadOnlySpan<char> expected)
        {
            if (values.Count == 0) return false;
            var raw = values[0];
            if (string.IsNullOrWhiteSpace(raw)) return false;

            var span = raw.AsSpan();
            var comma = span.IndexOf(',');
            if (comma >= 0) span = span[..comma];
            return span.Trim().Equals(expected, StringComparison.OrdinalIgnoreCase);
        }
    }

    /// <summary>
    ///     剥离集群内部头与网关人机/风控通行 Cookie，避免泄漏到上游业务服务。
    ///     热路径先做零分配 Span 扫描：未携带内部 Cookie 时完全跳过拆分与重建。
    /// </summary>
    public static void RemoveInternalRequestHeaders(HttpRequestHeaders proxyHeaders)
    {
        proxyHeaders.Remove(ClusterRelay.RelayCountHeader);
        proxyHeaders.Remove(ClusterRelay.RelayTokenHeader);
        PeerProtocol.StripPeerRequestHeaders(proxyHeaders);

        // 使用 NonValidated.TryGetValues 返回零分配结构体 HeaderStringValues，避免 TryGetValues 分配 string[] / 枚举器
        if (!proxyHeaders.NonValidated.TryGetValues("Cookie", out var cookieValues)) return;

        // 快路径：先零分配扫描是否包含任意需要剥离的内部 Cookie 名
        var needsStrip = false;
        scan:
        foreach (var cookieHeader in cookieValues)
        {
            if (string.IsNullOrEmpty(cookieHeader)) continue;
            var span = cookieHeader.AsSpan();
            if (!span.Contains(BotProtectionService.ClearanceCookieName, StringComparison.Ordinal) &&
                !span.Contains(RiskGuardMiddleware.ClearanceCookieName, StringComparison.Ordinal))
                continue;

            foreach (var range in span.Split(';'))
            {
                var part = span[range];
                var sep = part.IndexOf('=');
                var name = (sep >= 0 ? part[..sep] : part).Trim();
                if (name.Equals(BotProtectionService.ClearanceCookieName, StringComparison.Ordinal) ||
                    name.Equals(RiskGuardMiddleware.ClearanceCookieName, StringComparison.Ordinal))
                {
                    needsStrip = true;
                    break scan;
                }
            }
        }

        if (!needsStrip) return;

        // 慢路径：仅在确有内部 Cookie 时才重建 Cookie 头（C# 15 集合表达式参数预设容量）
        StringBuilder? rebuilt = null;
        foreach (var cookieHeader in cookieValues)
        {
            if (string.IsNullOrEmpty(cookieHeader)) continue;
            var span = cookieHeader.AsSpan();
            foreach (var range in span.Split(';'))
            {
                var cookie = span[range].Trim();
                if (cookie.IsEmpty) continue;

                var sep = cookie.IndexOf('=');
                var name = (sep >= 0 ? cookie[..sep] : cookie).Trim();
                if (name.IsEmpty ||
                    name.Equals(BotProtectionService.ClearanceCookieName, StringComparison.Ordinal) ||
                    name.Equals(RiskGuardMiddleware.ClearanceCookieName, StringComparison.Ordinal))
                    continue;

                rebuilt ??= new StringBuilder(cookieHeader.Length);
                if (rebuilt.Length > 0) rebuilt.Append("; ");
                rebuilt.Append(cookie);
            }
        }

        proxyHeaders.Remove("Cookie");
        if (rebuilt is { Length: > 0 })
            proxyHeaders.TryAddWithoutValidation("Cookie", rebuilt.ToString());
    }
}
