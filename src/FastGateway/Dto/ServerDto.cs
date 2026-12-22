using Core.Entities;

namespace FastGateway.Dto;

public class ServerDto
{
    public string Id { get; set; }

    /// <summary>
    ///     服务端口
    /// </summary>
    public ushort Listen { get; set; }

    /// <summary>
    ///     服务名称
    /// </summary>
    public string Name { get; set; } = null!;

    /// <summary>
    ///     服务描述
    /// </summary>
    public string? Description { get; set; }

    /// <summary>
    ///     重定向到HTTPS
    /// </summary>
    public bool RedirectHttps { get; set; }

    /// <summary>
    ///     是否启动
    /// </summary>
    public bool Enable { get; set; }

    /// <summary>
    ///     静态资源压缩
    /// </summary>
    public bool StaticCompress { get; set; }

    /// <summary>
    ///     是否HTTPS
    /// </summary>
    public bool IsHttps { get; set; }

    /// <summary>
    ///     X-Frame-Options 注入策略：空 / SAMEORIGIN（默认）、DENY、NONE
    /// </summary>
    public string? FrameOptions { get; set; }

    /// <summary>
    ///     Referrer-Policy 注入策略：空（默认 no-referrer）/ 标准策略值 / NONE
    /// </summary>
    public string? ReferrerPolicy { get; set; }

    /// <summary>
    ///     是否启用隧道
    /// </summary>
    public bool EnableTunnel { get; set; }

    /// <summary>
    ///     启用黑名单
    /// </summary>
    public bool EnableBlacklist { get; set; }

    /// <summary>
    ///     启用白名单 （白名单优先级高，设置了白名单则忽略黑名单）
    /// </summary>
    public bool EnableWhitelist { get; set; }

    public ClientIpSource ClientIpSource { get; set; } = ClientIpSource.Default;

    public bool OnLine { get; set; }

    /// <summary>
    ///     是否复制请求域名
    /// </summary>
    public bool CopyRequestHost { get; set; }

    /// <summary>
    ///     最大请求体大小限制（单位：字节）。为null时不限制
    /// </summary>
    public long? MaxRequestBodySize { get; set; }

    /// <summary>
    ///     请求超时时间（单位：秒）。默认900秒（15分钟）
    /// </summary>
    public int Timeout { get; set; } = 900;

    /// <summary>
    ///     是否启用请求级故障转移
    /// </summary>
    public bool EnableRequestFailover { get; set; }

    /// <summary>
    ///     请求级故障转移的连接超时（毫秒）
    /// </summary>
    public int FailoverConnectTimeoutMs { get; set; } = 150;

    /// <summary>
    ///     单个请求故障转移总预算（毫秒）
    /// </summary>
    public int FailoverBudgetMs { get; set; } = 500;

    /// <summary>
    ///     单个请求故障转移最大尝试次数
    /// </summary>
    public int FailoverMaxAttempts { get; set; } = 3;

    public long? MaxConcurrentConnections { get; set; } = 4096;

    public long? MaxConcurrentUpgradedConnections { get; set; } = 1024;
}