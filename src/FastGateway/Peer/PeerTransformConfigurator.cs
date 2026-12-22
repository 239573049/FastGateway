using System.Globalization;
using Core.Entities;
using FastGateway.Infrastructure;
using Microsoft.Extensions.Primitives;
using Yarp.ReverseProxy.Model;
using Yarp.ReverseProxy.Transforms;
using Yarp.ReverseProxy.Transforms.Builder;

namespace FastGateway.Peer;

/// <summary>
///     FG-Link 出站 YARP 请求/响应转换器：
///     - 请求侧：签发无状态 HMAC-SHA256 认证头、防环跳数、透传真实访客 IP、按需启用流式 Brotli 请求体压缩；
///     - 响应侧：支持下游客户端已声明 Accept-Encoding: br 时的零解压透传，以及不支持 br 时的透明流式解压。
/// </summary>
public static class PeerTransformConfigurator
{
    private static readonly object PeerTelemetryItemKey = new();

    public static void Configure(TransformBuilderContext context)
    {
        var metadata = context.Cluster?.Metadata;
        var compression = ParseEnum(metadata, PeerProtocol.CompressionMetadataKey, PeerCompressionMode.Auto);
        var bypass = ParseBool(metadata, PeerProtocol.BypassMetadataKey, defaultValue: true);
        var preserveHost = ParseBool(metadata, PeerProtocol.PreserveHostMetadataKey, defaultValue: true);
        var routeSecret = metadata is not null && metadata.TryGetValue(PeerProtocol.SecretMetadataKey, out var secret)
            ? secret
            : null;

        context.AddOriginalHost(preserveHost);

        context.AddRequestTransform(transformContext =>
        {
            var httpContext = transformContext.HttpContext;
            var proxyRequest = transformContext.ProxyRequest;
            var proxyHeaders = proxyRequest.Headers;

            // 先剥离内部 Cookie、集群中继头与旧对端头，避免污染或伪造
            HttpHotPathExtensions.RemoveInternalRequestHeaders(proxyHeaders);

            var incomingPeer = PeerProtocol.GetIngressContext(httpContext);
            var nextHop = (incomingPeer?.HopCount ?? 0) + 1;
            var clientIp = ClientIpHelper.GetClientIp(httpContext);
            var isWebSocket = httpContext.WebSockets.IsWebSocketRequest;

            var flags = PeerFlags.None;
            if (bypass) flags |= PeerFlags.BypassMiddlewares;
            if (preserveHost) flags |= PeerFlags.PreserveOriginalHost;
            if (compression != PeerCompressionMode.None && !isWebSocket)
            {
                flags |= PeerFlags.AcceptResponseBrotli;
                if (compression == PeerCompressionMode.BrotliFastest)
                    flags |= PeerFlags.ForceResponseBrotli;
            }

            // 跨洋请求体流式 Brotli 压缩：YARP 禁止在 RequestTransform 中替换 proxyRequest.Content，
            // 故此处仅打标 X-FG-Peer-Req-Enc 并清除 Content-Length，由 PeerTransportHttpMessageInvoker.SendAsync 流式包装。
            if (compression != PeerCompressionMode.None &&
                !isWebSocket &&
                proxyRequest.Content is not null &&
                PeerCompression.ShouldCompressRequest(httpContext.Request, compression))
            {
                proxyRequest.Content.Headers.ContentLength = null;
                proxyHeaders.TryAddWithoutValidation(PeerProtocol.RequestEncodingHeader, PeerProtocol.BrotliEncoding);
                flags |= PeerFlags.RequestCompressedBrotli;
            }

            if (Uri.TryCreate(transformContext.DestinationPrefix, UriKind.Absolute, out var destUri))
                httpContext.Items[PeerTelemetryItemKey] = PeerAccelerationTelemetry.GetOrCreate(destUri);

            var outboundHost = ResolveOutboundHost(transformContext, preserveHost);
            var outboundPath = ResolveOutboundPath(transformContext.DestinationPrefix, transformContext.Path);
            var key = PeerAccelerationStore.ResolveOutboundKey(routeSecret);
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var auth = PeerProtocol.SignRequest(
                key,
                now,
                nextHop,
                flags,
                clientIp,
                outboundHost,
                proxyRequest.Method.Method,
                outboundPath);

            proxyHeaders.TryAddWithoutValidation(PeerProtocol.ProtoHeader, PeerProtocol.ProtocolVersion);
            proxyHeaders.TryAddWithoutValidation(PeerProtocol.HopHeader, PeerProtocol.FormatHop(nextHop));
            proxyHeaders.TryAddWithoutValidation(PeerProtocol.FlagsHeader, PeerProtocol.FormatFlags(flags));
            if (!string.IsNullOrEmpty(clientIp))
                proxyHeaders.TryAddWithoutValidation(PeerProtocol.ClientIpHeader, clientIp);
            proxyHeaders.TryAddWithoutValidation(PeerProtocol.AuthHeader, auth);

            return ValueTask.CompletedTask;
        });

        context.AddResponseTransform(transformContext =>
        {
            var proxyResponse = transformContext.ProxyResponse;
            if (proxyResponse is null) return ValueTask.CompletedTask;

            if (!proxyResponse.Headers.NonValidated.TryGetValues(PeerProtocol.ResponseEncodingHeader, out var encValues))
                return ValueTask.CompletedTask;

            var isBrotli = false;
            foreach (var v in encValues)
            {
                if (string.Equals(v, PeerProtocol.BrotliEncoding, StringComparison.OrdinalIgnoreCase))
                {
                    isBrotli = true;
                    break;
                }
            }

            var httpContext = transformContext.HttpContext;
            var responseHeaders = httpContext.Response.Headers;
            responseHeaders.Remove(PeerProtocol.ResponseEncodingHeader);

            if (!isBrotli) return ValueTask.CompletedTask;

            var clientAcceptsBr = AcceptsBrotli(httpContext.Request.Headers.AcceptEncoding);
            if (clientAcceptsBr && responseHeaders.ContentEncoding.Count == 0)
            {
                // 零解压透传：下游浏览器本就支持 br，直接升级为 Content-Encoding: br，省去边缘节点解压 CPU
                responseHeaders.ContentEncoding = PeerProtocol.BrotliEncoding;
                responseHeaders.ContentLength = null;
                AppendVaryAcceptEncoding(responseHeaders);
                WeakenStrongETag(responseHeaders);
            }
            else if (proxyResponse.Content is not null)
            {
                // 下游不支持 br：流式解压还原原始响应体字节并累计压缩节省遥测
                responseHeaders.ContentLength = null;
                var telemetry = httpContext.Items.TryGetValue(PeerTelemetryItemKey, out var t)
                    ? t as PeerEndpointState
                    : null;
                if (telemetry is null &&
                    httpContext.Features.Get<IReverseProxyFeature>()?.ProxiedDestination?.Model.Config.Address is { } addr &&
                    Uri.TryCreate(addr, UriKind.Absolute, out var uri))
                {
                    telemetry = PeerAccelerationTelemetry.GetOrCreate(uri);
                }

                proxyResponse.Content = new BrotliDecompressingHttpContent(proxyResponse.Content, telemetry);
            }

            return ValueTask.CompletedTask;
        });
    }

    internal static string ResolveOutboundHost(RequestTransformContext context, bool preserveHost)
    {
        if (!string.IsNullOrEmpty(context.ProxyRequest.Headers.Host))
            return context.ProxyRequest.Headers.Host;

        if (preserveHost)
            return context.HttpContext.Request.Host.Value ?? string.Empty;

        if (Uri.TryCreate(context.DestinationPrefix, UriKind.Absolute, out var uri))
            return uri.IsDefaultPort ? uri.Host : $"{uri.Host}:{uri.Port}";

        return context.HttpContext.Request.Host.Value ?? string.Empty;
    }

    internal static string ResolveOutboundPath(string destinationPrefix, PathString requestPath)
    {
        var path = requestPath.Value ?? "/";
        if (Uri.TryCreate(destinationPrefix, UriKind.Absolute, out var uri))
        {
            var basePath = uri.AbsolutePath;
            if (!string.IsNullOrEmpty(basePath) && basePath != "/")
            {
                basePath = basePath.TrimEnd('/');
                return path.StartsWith('/') ? basePath + path : basePath + "/" + path;
            }
        }

        return string.IsNullOrEmpty(path) ? "/" : path;
    }

    /// <summary>
    ///     零分配校验客户端 Accept-Encoding 是否明确接受 br（精确匹配 token 且排除 q=0）。
    /// </summary>
    public static bool AcceptsBrotli(StringValues acceptEncoding)
    {
        for (var i = 0; i < acceptEncoding.Count; i++)
        {
            var header = acceptEncoding[i];
            if (string.IsNullOrEmpty(header)) continue;

            var span = header.AsSpan();
            foreach (var range in span.Split(','))
            {
                var segment = span[range].Trim();
                if (segment.IsEmpty) continue;

                var semi = segment.IndexOf(';');
                var token = (semi >= 0 ? segment[..semi] : segment).Trim();
                if (!token.Equals("br", StringComparison.OrdinalIgnoreCase))
                    continue;

                if (semi < 0) return true;

                // 解析权重参数（如 ;q=0 / ;q=0.0 视为显式拒绝）
                var parameters = segment[(semi + 1)..];
                var rejected = false;
                foreach (var paramRange in parameters.Split(';'))
                {
                    var param = parameters[paramRange].Trim();
                    var eq = param.IndexOf('=');
                    if (eq <= 0) continue;

                    var name = param[..eq].Trim();
                    if (!name.Equals("q", StringComparison.OrdinalIgnoreCase)) continue;

                    var qVal = param[(eq + 1)..].Trim();
                    if (double.TryParse(qVal, NumberStyles.Float, CultureInfo.InvariantCulture, out var q) && q <= 0.0)
                    {
                        rejected = true;
                        break;
                    }
                }

                if (!rejected) return true;
            }
        }

        return false;
    }

    private static void AppendVaryAcceptEncoding(IHeaderDictionary headers)
    {
        if (headers.Vary.ContainsIgnoreCase("Accept-Encoding"))
            return;

        headers.Vary = StringValues.Concat(headers.Vary, "Accept-Encoding");
    }

    private static void WeakenStrongETag(IHeaderDictionary headers)
    {
        var etag = headers.ETag.FirstOrJoined();
        if (!string.IsNullOrEmpty(etag) && etag.StartsWith('"'))
            headers.ETag = "W/" + etag;
    }

    private static TEnum ParseEnum<TEnum>(IReadOnlyDictionary<string, string>? metadata, string key, TEnum fallback)
        where TEnum : struct, Enum
    {
        return metadata is not null &&
               metadata.TryGetValue(key, out var raw) &&
               Enum.TryParse<TEnum>(raw, ignoreCase: true, out var parsed)
            ? parsed
            : fallback;
    }

    private static bool ParseBool(IReadOnlyDictionary<string, string>? metadata, string key, bool defaultValue)
    {
        return metadata is not null &&
               metadata.TryGetValue(key, out var raw) &&
               bool.TryParse(raw, out var parsed)
            ? parsed
            : defaultValue;
    }
}
