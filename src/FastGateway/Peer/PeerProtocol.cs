using System.Buffers;
using System.Buffers.Text;
using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace FastGateway.Peer;

[Flags]
public enum PeerFlags : byte
{
    None = 0,
    BypassMiddlewares = 1 << 0,
    RequestCompressedBrotli = 1 << 1,
    AcceptResponseBrotli = 1 << 2,
    PreserveOriginalHost = 1 << 3,
    ForceResponseBrotli = 1 << 4
}

/// <summary>
///     入站已验签的 FG-Link 对端上下文，挂载在 <see cref="HttpContext.Items" /> 供下游中间件零锁查询。
/// </summary>
public sealed class PeerIngressContext(
    int hopCount,
    PeerFlags flags,
    string? clientIp,
    string transportProtocol)
{
    public int HopCount { get; } = hopCount;
    public PeerFlags Flags { get; } = flags;
    public string? ClientIp { get; } = clientIp;
    public string TransportProtocol { get; } = transportProtocol;
    public bool BypassMiddlewares => (Flags & PeerFlags.BypassMiddlewares) != 0;
    public bool AcceptResponseBrotli => (Flags & PeerFlags.AcceptResponseBrotli) != 0;
    public bool ForceResponseBrotli => (Flags & PeerFlags.ForceResponseBrotli) != 0;
    public bool RequestCompressedBrotli => (Flags & PeerFlags.RequestCompressedBrotli) != 0;
}

/// <summary>
///     FG-Link v1 节点间加速线协议定义与零分配 HMAC-SHA256 无状态认证。
/// </summary>
public static class PeerProtocol
{
    public const string ProtocolVersion = "fg-link/1";
    public const string PingPath = "/__fastgateway/peer/v1/ping";
    public const int MaxPingBurstBytes = 65_536;

    public const string ProtoHeader = "X-FG-Peer-Proto";
    public const string AuthHeader = "X-FG-Peer-Auth";
    public const string HopHeader = "X-FG-Peer-Hop";
    public const string FlagsHeader = "X-FG-Peer-Flags";
    public const string ClientIpHeader = "X-FG-Peer-Client-Ip";
    public const string RequestEncodingHeader = "X-FG-Peer-Req-Enc";
    public const string ResponseEncodingHeader = "X-FG-Peer-Resp-Enc";
    public const string PeerVersionHeader = "X-FG-Peer-Version";
    public const string PeerTransportHeader = "X-FG-Peer-Transport";

    public const string BrotliEncoding = "br";

    /// <summary>节点间最多允许 4 跳（防止配置成环产生放大循环）</summary>
    public const int MaxHops = 4;

    /// <summary>无状态签名允许的节点时钟偏移（秒）</summary>
    public const long ClockSkewSeconds = 60;

    /// <summary>YARP Cluster / Route 元数据键</summary>
    public const string PeerClientMode = "Peer";
    public const string TransportMetadataKey = "FastGateway.Peer.Transport";
    public const string CompressionMetadataKey = "FastGateway.Peer.Compression";
    public const string BypassMetadataKey = "FastGateway.Peer.Bypass";
    public const string WarmMetadataKey = "FastGateway.Peer.Warm";
    public const string SecretMetadataKey = "FastGateway.Peer.Secret";
    public const string PreserveHostMetadataKey = "FastGateway.Peer.PreserveHost";

    public static readonly object VerifiedContextKey = new();

    private const int MacLengthBytes = 16; // 128-bit truncated HMAC-SHA256
    private const int StackInputLimit = 512;

    private static readonly string[] AllPeerRequestHeaders =
    [
        ProtoHeader,
        AuthHeader,
        HopHeader,
        FlagsHeader,
        ClientIpHeader,
        RequestEncodingHeader
    ];

    /// <summary>判断当前请求是否来自已验签的 FastGateway 加速节点且声明旁路重复中间件。</summary>
    public static bool ShouldBypassMiddlewares(HttpContext context)
    {
        return context.Items.TryGetValue(VerifiedContextKey, out var value) &&
               value is PeerIngressContext { BypassMiddlewares: true };
    }

    public static PeerIngressContext? GetIngressContext(HttpContext context)
    {
        return context.Items.TryGetValue(VerifiedContextKey, out var value)
            ? value as PeerIngressContext
            : null;
    }

    /// <summary>向真实上游转发前剥离所有内部 FG-Link 请求头，防止信息泄漏。</summary>
    public static void StripPeerRequestHeaders(HttpRequestHeaders headers)
    {
        foreach (var header in AllPeerRequestHeaders)
            headers.Remove(header);
    }

    /// <summary>验签失败时清除入站伪造的 FG-Link 请求头。</summary>
    public static void StripPeerRequestHeaders(IHeaderDictionary headers)
    {
        foreach (var header in AllPeerRequestHeaders)
            headers.Remove(header);
    }

    /// <summary>
    ///     生成无状态认证头值：<c>{unixSeconds}.{base64url(HMAC-SHA256[0..16])}</c>。
    ///     签名覆盖时间戳、跳数、标志位、客户端 IP、原始 Host、方法与路径，防止篡改与重放。
    /// </summary>
    public static string SignRequest(
        ReadOnlySpan<byte> secretKey,
        long unixSeconds,
        int hop,
        PeerFlags flags,
        ReadOnlySpan<char> clientIp,
        ReadOnlySpan<char> host,
        ReadOnlySpan<char> method,
        ReadOnlySpan<char> path)
    {
        Span<byte> mac = stackalloc byte[HMACSHA256.HashSizeInBytes];
        ComputeMac(secretKey, unixSeconds, hop, flags, clientIp, host, method, path, mac);

        Span<char> output = stackalloc char[64];
        unixSeconds.TryFormat(output, out var pos, provider: CultureInfo.InvariantCulture);
        output[pos++] = '.';
        Base64Url.TryEncodeToChars(mac[..MacLengthBytes], output[pos..], out var sigChars);
        return new string(output[..(pos + sigChars)]);
    }

    /// <summary>
    ///     零堆分配校验入站 FG-Link 认证头（时钟窗 + 常量时间 MAC 对比）。
    /// </summary>
    public static bool VerifyRequest(
        ReadOnlySpan<byte> secretKey,
        ReadOnlySpan<char> authHeaderValue,
        long nowUnixSeconds,
        int hop,
        PeerFlags flags,
        ReadOnlySpan<char> clientIp,
        ReadOnlySpan<char> host,
        ReadOnlySpan<char> method,
        ReadOnlySpan<char> path)
    {
        if (secretKey.IsEmpty || authHeaderValue.IsEmpty) return false;

        var dot = authHeaderValue.IndexOf('.');
        if (dot <= 0 || dot >= authHeaderValue.Length - 1) return false;

        if (!long.TryParse(authHeaderValue[..dot], NumberStyles.Integer, CultureInfo.InvariantCulture, out var ts))
            return false;

        if (Math.Abs(nowUnixSeconds - ts) > ClockSkewSeconds)
            return false;

        var sigChars = authHeaderValue[(dot + 1)..];
        if (Base64Url.GetMaxDecodedLength(sigChars.Length) > 32)
            return false;

        Span<byte> providedMac = stackalloc byte[32];
        if (!Base64Url.TryDecodeFromChars(sigChars, providedMac, out var decodedLen) ||
            decodedLen != MacLengthBytes)
            return false;

        Span<byte> expectedMac = stackalloc byte[HMACSHA256.HashSizeInBytes];
        ComputeMac(secretKey, ts, hop, flags, clientIp, host, method, path, expectedMac);

        return CryptographicOperations.FixedTimeEquals(providedMac[..MacLengthBytes], expectedMac[..MacLengthBytes]);
    }

    private static void ComputeMac(
        ReadOnlySpan<byte> secretKey,
        long unixSeconds,
        int hop,
        PeerFlags flags,
        ReadOnlySpan<char> clientIp,
        ReadOnlySpan<char> host,
        ReadOnlySpan<char> method,
        ReadOnlySpan<char> path,
        Span<byte> destination)
    {
        var maxBytes = 48 +
                       Encoding.UTF8.GetMaxByteCount(clientIp.Length) +
                       Encoding.UTF8.GetMaxByteCount(host.Length) +
                       Encoding.UTF8.GetMaxByteCount(method.Length) +
                       Encoding.UTF8.GetMaxByteCount(path.Length);

        byte[]? rented = null;
        try
        {
            Span<byte> buf = maxBytes <= StackInputLimit
                ? stackalloc byte[StackInputLimit]
                : (rented = ArrayPool<byte>.Shared.Rent(maxBytes));

            var pos = 0;
            Utf8Formatter.TryFormat(unixSeconds, buf[pos..], out var written);
            pos += written;
            buf[pos++] = (byte)'|';

            Utf8Formatter.TryFormat(hop, buf[pos..], out written);
            pos += written;
            buf[pos++] = (byte)'|';

            Utf8Formatter.TryFormat((byte)flags, buf[pos..], out written);
            pos += written;
            buf[pos++] = (byte)'|';

            pos += Encoding.UTF8.GetBytes(clientIp, buf[pos..]);
            buf[pos++] = (byte)'|';

            // Host 规范化为小写参与签名，避免大小写差异导致误拒
            pos += WriteLowerAsciiOrUtf8(host, buf[pos..]);
            buf[pos++] = (byte)'|';

            pos += Encoding.UTF8.GetBytes(method, buf[pos..]);
            buf[pos++] = (byte)'|';

            pos += Encoding.UTF8.GetBytes(path, buf[pos..]);

            HMACSHA256.HashData(secretKey, buf[..pos], destination);
        }
        finally
        {
            if (rented is not null)
                ArrayPool<byte>.Shared.Return(rented);
        }
    }

    private static int WriteLowerAsciiOrUtf8(ReadOnlySpan<char> source, Span<byte> destination)
    {
        var written = Encoding.UTF8.GetBytes(source, destination);
        for (var i = 0; i < written; i++)
        {
            var b = destination[i];
            if ((uint)(b - 'A') <= ('Z' - 'A'))
                destination[i] = (byte)(b | 0x20);
        }

        return written;
    }

    private static readonly string[] FlagsHexTable = CreateFlagsHexTable();
    private static readonly string[] HopTable = ["0", "1", "2", "3", "4", "5", "6", "7", "8"];

    private static string[] CreateFlagsHexTable()
    {
        var table = new string[256];
        for (var i = 0; i < table.Length; i++)
            table[i] = i.ToString("X2", CultureInfo.InvariantCulture);
        return table;
    }

    public static string FormatFlags(PeerFlags flags) => FlagsHexTable[(byte)flags];

    public static string FormatHop(int hop) =>
        (uint)hop < (uint)HopTable.Length ? HopTable[hop] : hop.ToString(CultureInfo.InvariantCulture);

    public static bool TryParseFlags(ReadOnlySpan<char> text, out PeerFlags flags)
    {
        if (byte.TryParse(text, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var raw))
        {
            flags = (PeerFlags)raw;
            return true;
        }

        flags = PeerFlags.None;
        return false;
    }
}
