using System.Diagnostics;
using FastGateway.Infrastructure;
using FastGateway.Services.Statistics;

namespace FastGateway.Middleware;

/// <summary>
///     请求统计采集中间件：仅填充结构体并写入有界通道，geo/UA 解析与持久化全部在后台完成。
/// </summary>
public sealed class StatisticsCaptureMiddleware
{
    private static readonly string[] PageExtensions = [".html", ".htm", ".php", ".asp", ".aspx", ".jsp"];

    private readonly RequestDelegate _next;
    private readonly string _serverId;

    public StatisticsCaptureMiddleware(RequestDelegate next, string serverId)
    {
        _next = next;
        _serverId = serverId;
    }

    public Task InvokeAsync(HttpContext context)
    {
        var path = context.Request.Path;
        if (path.StartsWithSegments("/internal/gateway", StringComparison.OrdinalIgnoreCase) ||
            path.StartsWithSegments("/.well-known/acme-challenge", StringComparison.OrdinalIgnoreCase) ||
            path.StartsWithSegments(BotProtectionMiddleware.ChallengePath, StringComparison.OrdinalIgnoreCase) ||
            path.StartsWithSegments(BotProtectionMiddleware.VerifyPath, StringComparison.OrdinalIgnoreCase))
        {
            return _next(context);
        }

        return InvokeTrackedAsync(context);
    }

    private async Task InvokeTrackedAsync(HttpContext context)
    {
        var start = Stopwatch.GetTimestamp();
        GatewayResourceMetrics.HttpRequestOpened();
        try
        {
            await _next(context);
        }
        finally
        {
            GatewayResourceMetrics.HttpRequestClosed();
            Record(context, start);
        }
    }

    private void Record(HttpContext context, long start)
    {
        try
        {
            var elapsedMs = (int)Math.Min(Stopwatch.GetElapsedTime(start).TotalMilliseconds, int.MaxValue);
            var status = context.Response.StatusCode;
            var blocked = context.Items.TryGetValue(StatisticsCollector.BlockReasonKey, out var reason)
                ? (byte)(reason is byte b ? b : 0)
                : (byte)0;

            var request = context.Request;
            StatisticsCollector.Enqueue(new RequestStatEntry
            {
                Ts = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                ServerId = _serverId,
                Host = ToLowerFast(request.Host.Host),
                Path = request.Path.Value ?? "/",
                Method = request.Method,
                Status = status,
                ElapsedMs = elapsedMs,
                Ip = ClientIpHelper.GetClientIp(context),
                UserAgent = request.Headers.UserAgent.FirstOrJoined(),
                Referer = request.Headers.Referer.FirstOrJoined(),
                Blocked = blocked,
                IsPage = blocked == 0 && IsPageView(request, status)
            });
        }
        catch
        {
            // 统计采集绝不影响请求处理
        }
    }

    /// <summary>
    ///     Host 几乎总是已小写（DNS 大小写不敏感、浏览器规范化），SIMD 向量扫描仅在确有大写字母时才分配新串。
    /// </summary>
    private static string ToLowerFast(string host)
    {
        return host.AsSpan().IndexOfAnyInRange('A', 'Z') < 0 ? host : host.ToLowerInvariant();
    }

    /// <summary>
    ///     PV 判定：GET 且非错误响应，优先 Sec-Fetch-Dest: document，否则按扩展名启发式。
    /// </summary>
    private static bool IsPageView(HttpRequest request, int status)
    {
        if (!HttpMethods.IsGet(request.Method) || status >= 400) return false;

        if (request.Headers.TryGetValue("Sec-Fetch-Dest", out var dest))
            return string.Equals(dest.FirstOrJoined(), "document", StringComparison.OrdinalIgnoreCase);

        var path = request.Path.Value;
        if (string.IsNullOrEmpty(path)) return true;

        var lastDot = path.LastIndexOf('.');
        var lastSlash = path.LastIndexOf('/');
        if (lastDot < 0 || lastDot < lastSlash) return true;

        var extension = path.AsSpan(lastDot);
        foreach (var pageExtension in PageExtensions)
            if (extension.Equals(pageExtension, StringComparison.OrdinalIgnoreCase))
                return true;

        return false;
    }
}

public static class StatisticsCaptureMiddlewareExtensions
{
    public static IApplicationBuilder UseStatisticsCapture(this IApplicationBuilder app, string serverId)
    {
        return app.UseMiddleware<StatisticsCaptureMiddleware>(serverId);
    }
}
