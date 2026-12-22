using MessagePack;

namespace Core.Entities;

/// <summary>
///     FG-Link 节点间加速传输模式。
/// </summary>
public enum PeerTransportMode : byte
{
    /// <summary>HTTP/3 (QUIC) 优先，周期探测实时 RTT 与失败率，UDP 劣化时自动平滑切换至保活 HTTP/2</summary>
    Auto = 0,

    /// <summary>强制 HTTP/3 (QUIC)，零 TCP 队头阻塞</summary>
    Http3Only = 1,

    /// <summary>强制多连接保活 HTTP/2（适用于明确封禁 UDP 的机房/防火墙）</summary>
    Http2KeepAlive = 2
}

/// <summary>
///     FG-Link 跨洋段双向透明流压缩模式。
/// </summary>
public enum PeerCompressionMode : byte
{
    /// <summary>智能压缩：自动对可压缩文本/JSON/API 启用 Brotli Fastest 流式压缩，已压缩内容与 SSE 零缓冲跳过</summary>
    Auto = 0,

    /// <summary>强制对非流式/非已压缩负载启用 Brotli Fastest</summary>
    BrotliFastest = 1,

    /// <summary>关闭跨洋段压缩，仅使用传输层加速与中间件旁路</summary>
    None = 2
}

/// <summary>
///     路由级 FastGateway 节点间加速（FG-Link）配置。
///     当路由转发目标本身是另一台 FastGateway（如香港边缘节点 → 美国源站节点）时，
///     启用后自动使用热连接预热池、QUIC/H3 优先 + H2 保活自动择优、跨洋双向透明压缩与对端中间件旁路。
/// </summary>
[MessagePackObject(true)]
public sealed class PeerAccelerationConfig
{
    /// <summary>是否启用 FG-Link 节点间加速协议</summary>
    public bool Enable { get; set; }

    /// <summary>
    ///     可选路由级共享密钥；为空时自动回退至系统全局节点加速密钥。
    ///     允许同一香港节点对接不同团队/不同密钥的远端 FastGateway。
    /// </summary>
    public string? Secret { get; set; }

    /// <summary>传输层策略（默认 Auto：HTTP/3 QUIC 优先并按实时探测自动回退保活 HTTP/2）</summary>
    public PeerTransportMode Transport { get; set; } = PeerTransportMode.Auto;

    /// <summary>跨洋段双向流式压缩策略（默认 Auto）</summary>
    public PeerCompressionMode Compression { get; set; } = PeerCompressionMode.Auto;

    /// <summary>对端验签通过后是否跳过重复的黑白名单/限流/Bot/风控检查并透传真实客户端 IP（默认开启）</summary>
    public bool BypassPeerMiddlewares { get; set; } = true;

    /// <summary>后台预热并常驻保活的连接数（0 表示不预热，默认 2，范围 0..16）</summary>
    public int WarmConnections { get; set; } = 2;

    /// <summary>透传访客原始 Host（默认开启，确保远端 FastGateway 按域名匹配路由）</summary>
    public bool PreserveOriginalHost { get; set; } = true;
}
