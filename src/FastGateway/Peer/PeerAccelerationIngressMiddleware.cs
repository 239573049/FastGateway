using System.Globalization;
using System.IO.Compression;
using Core.Entities;
using FastGateway.Infrastructure;
using Microsoft.AspNetCore.Http.Features;

namespace FastGateway.Peer;

/// <summary>
///     FG-Link 对端（如美国节点）入站加速中间件：
///     1. 处理 <c>GET /__fastgateway/peer/v1/ping</c> 预热/保活/RTT 探测端点；
///     2. 普通流量单次查头后同步尾调用直通，零异步与堆分配开销；
///     3. 校验无状态 HMAC-SHA256 签名与防环跳数，失败时清除伪造头；
///     4. 验签通过后恢复真实客户端 IP、解压跨洋流式请求体、标记旁路重复中间件，并在响应侧挂载流式 Brotli 压缩。
/// </summary>
public sealed class PeerAccelerationIngressMiddleware
{
    private static readonly byte[] PingBurstPayload = CreatePingBurstPayload();

    private readonly RequestDelegate _next;

    public PeerAccelerationIngressMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    private static byte[] CreatePingBurstPayload()
    {
        var buffer = new byte[PeerProtocol.MaxPingBurstBytes];
        for (var i = 0; i < buffer.Length; i++)
            buffer[i] = (byte)(i * 31 + 17);
        return buffer;
    }

    public Task InvokeAsync(HttpContext context)
    {
        if (context.Request.Path.Equals(PeerProtocol.PingPath, StringComparison.OrdinalIgnoreCase))
            return HandlePingAsync(context);

        // 非 FG-Link 普通访客请求：单次查头，同步尾调用零开销直通
        if (!context.Request.Headers.TryGetValue(PeerProtocol.ProtoHeader, out var protoValues))
            return _next(context);

        return InvokePeerAsync(context, protoValues.FirstOrJoined());
    }

    private static Task HandlePingAsync(HttpContext context)
    {
        var headers = context.Request.Headers;
        var key = PeerAccelerationStore.GetGlobalKeyBytes();
        var auth = headers.TryGetValue(PeerProtocol.AuthHeader, out var authValues)
            ? authValues.FirstOrJoined()
            : null;
        var hopText = headers.TryGetValue(PeerProtocol.HopHeader, out var hopValues)
            ? hopValues.FirstOrJoined()
            : null;
        var flagsText = headers.TryGetValue(PeerProtocol.FlagsHeader, out var flagsValues)
            ? flagsValues.FirstOrJoined()
            : null;
        var clientIp = headers.TryGetValue(PeerProtocol.ClientIpHeader, out var ipValues)
            ? ipValues.FirstOrJoined() ?? string.Empty
            : string.Empty;

        var hop = int.TryParse(hopText, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedHop)
            ? parsedHop
            : 1;
        PeerProtocol.TryParseFlags(flagsText, out var flags);

        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var valid = PeerProtocol.VerifyRequest(
            key,
            auth,
            now,
            hop,
            flags,
            clientIp,
            context.Request.Host.Value,
            context.Request.Method,
            PeerProtocol.PingPath);

        if (!valid)
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            context.Response.Headers.CacheControl = "no-store";
            return Task.CompletedTask;
        }

        context.Response.StatusCode = StatusCodes.Status200OK;
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers[PeerProtocol.PeerVersionHeader] = PeerProtocol.ProtocolVersion;
        context.Response.Headers[PeerProtocol.PeerTransportHeader] = context.Request.Protocol;

        // 可选突发吞吐探测：/?bytes=N（1..65536），使用预分配静态缓冲零分配写出，向后兼容旧节点
        if (context.Request.Query.TryGetValue("bytes", out var bytesRaw) &&
            int.TryParse(bytesRaw.FirstOrJoined(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var requestedBytes) &&
            requestedBytes > 0)
        {
            var burstLen = Math.Min(requestedBytes, PeerProtocol.MaxPingBurstBytes);
            context.Response.ContentType = "application/octet-stream";
            context.Response.ContentLength = burstLen;
            return context.Response.Body.WriteAsync(PingBurstPayload.AsMemory(0, burstLen), context.RequestAborted).AsTask();
        }

        context.Response.ContentLength = 0;
        return Task.CompletedTask;
    }

    private async Task InvokePeerAsync(HttpContext context, string? proto)
    {
        var headers = context.Request.Headers;
        if (!string.Equals(proto, PeerProtocol.ProtocolVersion, StringComparison.Ordinal))
        {
            PeerProtocol.StripPeerRequestHeaders(headers);
            await _next(context);
            return;
        }

        var hopText = headers.TryGetValue(PeerProtocol.HopHeader, out var hopValues)
            ? hopValues.FirstOrJoined()
            : null;
        if (!int.TryParse(hopText, NumberStyles.Integer, CultureInfo.InvariantCulture, out var hop) || hop < 1)
            hop = 1;

        var flagsText = headers.TryGetValue(PeerProtocol.FlagsHeader, out var flagsValues)
            ? flagsValues.FirstOrJoined()
            : null;
        PeerProtocol.TryParseFlags(flagsText, out var flags);

        var clientIp = headers.TryGetValue(PeerProtocol.ClientIpHeader, out var ipValues)
            ? ipValues.FirstOrJoined() ?? string.Empty
            : string.Empty;

        var auth = headers.TryGetValue(PeerProtocol.AuthHeader, out var authValues)
            ? authValues.FirstOrJoined()
            : null;

        var key = PeerAccelerationStore.GetGlobalKeyBytes();
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var path = context.Request.Path.Value ?? "/";

        var verified = PeerProtocol.VerifyRequest(
            key,
            auth,
            now,
            hop,
            flags,
            clientIp,
            context.Request.Host.Value,
            context.Request.Method,
            path);

        if (!verified)
        {
            // 未通过验签：彻底剥离所有伪造头，按普通不受信任访客流处理
            PeerProtocol.StripPeerRequestHeaders(headers);
            await _next(context);
            return;
        }

        if (hop > PeerProtocol.MaxHops)
        {
            context.Response.StatusCode = StatusCodes.Status508LoopDetected;
            return;
        }

        // 记录已验签的对端上下文（供后续中间件旁路重复检查）
        var ingress = new PeerIngressContext(hop, flags, clientIp, context.Request.Protocol);
        context.Items[PeerProtocol.VerifiedContextKey] = ingress;

        // 恢复香港边缘侧解析出的真实访客 IP（供统计、日志和上游 X-Forwarded-For 使用）
        if (!string.IsNullOrEmpty(clientIp))
        {
            ClientIpHelper.SetResolvedClientIp(context, clientIp);
            headers["X-Forwarded-For"] = clientIp;
        }

        // 透明解压跨洋段 Brotli 请求体
        var originalBody = context.Request.Body;
        BrotliStream? requestDecompressor = null;
        if (ingress.RequestCompressedBrotli &&
            headers.TryGetValue(PeerProtocol.RequestEncodingHeader, out var reqEnc) &&
            string.Equals(reqEnc.FirstOrJoined(), PeerProtocol.BrotliEncoding, StringComparison.OrdinalIgnoreCase))
        {
            requestDecompressor = new BrotliStream(originalBody, CompressionMode.Decompress, leaveOpen: true);
            context.Request.Body = requestDecompressor;
            context.Request.ContentLength = null;
            headers.Remove(PeerProtocol.RequestEncodingHeader);
        }

        // 若香港端声明支持响应流式压缩且非 WebSocket/HEAD，挂载响应体流压缩包装器
        IHttpResponseBodyFeature? originalBodyFeature = null;
        PeerCompressingResponseBodyFeature? compressingFeature = null;
        if (ingress.AcceptResponseBrotli &&
            !context.WebSockets.IsWebSocketRequest &&
            !HttpMethods.IsHead(context.Request.Method))
        {
            originalBodyFeature = context.Features.Get<IHttpResponseBodyFeature>();
            if (originalBodyFeature is not null)
            {
                var responseCompressionMode = ingress.ForceResponseBrotli
                    ? PeerCompressionMode.BrotliFastest
                    : PeerCompressionMode.Auto;
                compressingFeature = new PeerCompressingResponseBodyFeature(
                    context, originalBodyFeature, responseCompressionMode);
                context.Features.Set<IHttpResponseBodyFeature>(compressingFeature);
            }
        }

        try
        {
            await _next(context);
            if (compressingFeature is not null)
                await compressingFeature.FinishAsync();
        }
        finally
        {
            compressingFeature?.CleanupRemaining();

            if (compressingFeature is not null && originalBodyFeature is not null)
                context.Features.Set(originalBodyFeature);

            if (requestDecompressor is not null)
            {
                context.Request.Body = originalBody;
                await requestDecompressor.DisposeAsync();
            }
        }
    }
}

public static class PeerAccelerationIngressExtensions
{
    public static IApplicationBuilder UsePeerAccelerationIngress(this IApplicationBuilder app)
    {
        return app.UseMiddleware<PeerAccelerationIngressMiddleware>();
    }
}
