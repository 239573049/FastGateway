using System.Diagnostics;
using System.Net;
using System.Net.Quic;
using System.Net.Security;
using System.Net.Sockets;
using System.Text;
using Core.Entities;
using FastGateway.Options;
using Yarp.ReverseProxy.Forwarder;

namespace FastGateway.Peer;

/// <summary>
///     FG-Link 跨洋长肥管道（LFN）专用 HttpClient 工厂。
///     维护进程级共享的 HTTP/3 (QUIC) 与保活 HTTP/2 两套 LFN 调优连接池：
///     - 2 MB HTTP/2 初始流窗口（突破默认 64 KB 在 180ms 跨洋 RTT 下的 355 KB/s 单流瓶颈）
///     - 512 KB TCP 收发缓冲区 + TCP_NODELAY + 20s KeepAlive 心跳（防止跨国 NAT/防火墙回收连接）
///     - Auto 模式下按实时 EWMA RTT 与错误率自动择优并在单次请求遇 H3 故障时无感回退 H2 重试
/// </summary>
public sealed class PeerForwarderHttpClientFactory : IForwarderHttpClientFactory
{
    // 长肥网络调优参数：针对港美 130~220ms 高 RTT 链路最大化单流吞吐与连接存活率
    private const int LfnHttp2StreamWindowBytes = 2 * 1024 * 1024;
    private const int LfnSocketBufferBytes = 512 * 1024;

    private static readonly Lazy<SocketsHttpHandler> SharedH3Handler =
        new(() => CreateLfnHandler(enableHttp3: true, allowAnyCert: false),
            LazyThreadSafetyMode.ExecutionAndPublication);

    private static readonly Lazy<SocketsHttpHandler> SharedH2Handler =
        new(() => CreateLfnHandler(enableHttp3: false, allowAnyCert: false),
            LazyThreadSafetyMode.ExecutionAndPublication);

    private static readonly Lazy<HttpMessageInvoker> SharedH3ProbeInvoker =
        new(() => new HttpMessageInvoker(SharedH3Handler.Value, disposeHandler: false),
            LazyThreadSafetyMode.ExecutionAndPublication);

    private static readonly Lazy<HttpMessageInvoker> SharedH2ProbeInvoker =
        new(() => new HttpMessageInvoker(SharedH2Handler.Value, disposeHandler: false),
            LazyThreadSafetyMode.ExecutionAndPublication);

    public static HttpMessageInvoker CreateSharedProbeInvoker(
        bool enableHttp3,
        bool allowAnyServerCertificate = false,
        bool freshInstance = false)
    {
        if (!allowAnyServerCertificate && !freshInstance)
        {
            return enableHttp3 ? SharedH3ProbeInvoker.Value : SharedH2ProbeInvoker.Value;
        }

        return new HttpMessageInvoker(CreateLfnHandler(enableHttp3, allowAnyServerCertificate), disposeHandler: true);
    }

    public HttpMessageInvoker CreateClient(ForwarderHttpClientContext context)
    {
        var mode = ParseTransportMode(context.NewMetadata);

        // 路由热重载时若传输模式未变化，直接复用现有 Invoker，避免无谓对象重建
        if (context.OldClient is PeerTransportHttpMessageInvoker existing &&
            existing.Mode == mode)
        {
            return existing;
        }

        return new PeerTransportHttpMessageInvoker(SharedH3Handler.Value, SharedH2Handler.Value, mode);
    }

    private static PeerTransportMode ParseTransportMode(IReadOnlyDictionary<string, string>? metadata)
    {
        if (metadata is not null &&
            metadata.TryGetValue(PeerProtocol.TransportMetadataKey, out var raw) &&
            Enum.TryParse<PeerTransportMode>(raw, ignoreCase: true, out var parsed))
        {
            return parsed;
        }

        return PeerTransportMode.Auto;
    }

    internal static SocketsHttpHandler CreateLfnHandler(bool enableHttp3, bool allowAnyCert)
    {
        var handler = new SocketsHttpHandler
        {
            UseProxy = false,
            AllowAutoRedirect = false,
            AutomaticDecompression = DecompressionMethods.None,
            UseCookies = false,
            ActivityHeadersPropagator = new ReverseProxyPropagator(DistributedContextPropagator.Current),
            RequestHeaderEncodingSelector = (_, _) => Encoding.UTF8,
            ConnectTimeout = TimeSpan.FromSeconds(3),
            PooledConnectionLifetime = TimeSpan.FromMinutes(30),
            PooledConnectionIdleTimeout = TimeSpan.FromMinutes(10),
            KeepAlivePingPolicy = HttpKeepAlivePingPolicy.Always,
            KeepAlivePingDelay = TimeSpan.FromSeconds(20),
            KeepAlivePingTimeout = TimeSpan.FromSeconds(5),
            ResponseDrainTimeout = TimeSpan.FromSeconds(5),
            EnableMultipleHttp2Connections = true,
            EnableMultipleHttp3Connections = enableHttp3,
            InitialHttp2StreamWindowSize = LfnHttp2StreamWindowBytes,
            MaxConnectionsPerServer = FastGatewayOptions.MaxConnectionsPerUpstream,
            ConnectCallback = LfnTcpConnectCallback
        };

        if (allowAnyCert)
        {
            handler.SslOptions = new SslClientAuthenticationOptions
            {
                RemoteCertificateValidationCallback = static (_, _, _, _) => true
            };
        }

        return handler;
    }

    private static async ValueTask<Stream> LfnTcpConnectCallback(
        SocketsHttpConnectionContext context,
        CancellationToken cancellationToken)
    {
        var socket = new Socket(SocketType.Stream, ProtocolType.Tcp)
        {
            NoDelay = true
        };

        // Linux 内核默认启用 TCP Dynamic Right-Sizing 自动扩窗（可达 4–16 MB），
        // 手动设置 SO_SNDBUF/SO_RCVBUF 会锁定缓冲区并禁用自动调优；仅在非 Linux 平台手动拉大缓冲
        if (!OperatingSystem.IsLinux())
        {
            socket.SendBufferSize = LfnSocketBufferBytes;
            socket.ReceiveBufferSize = LfnSocketBufferBytes;
        }

        try
        {
            socket.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.KeepAlive, true);
            socket.SetSocketOption(SocketOptionLevel.Tcp, SocketOptionName.TcpKeepAliveTime, 20);
            socket.SetSocketOption(SocketOptionLevel.Tcp, SocketOptionName.TcpKeepAliveInterval, 5);
            socket.SetSocketOption(SocketOptionLevel.Tcp, SocketOptionName.TcpKeepAliveRetryCount, 3);
        }
        catch
        {
            // 部分平台不支持精细 TCP KeepAlive 选项，忽略并保留基础连接能力
        }

        try
        {
            await socket.ConnectAsync(context.DnsEndPoint, cancellationToken).ConfigureAwait(false);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }
}

/// <summary>
///     自适应传输层 Invoker：根据实时遥测选择 HTTP/3 (QUIC) 或保活 HTTP/2，
///     记录真实流量 RTT 并在 Auto 模式下于 H3 建连失败时自动回退 H2 重试。
/// </summary>
internal sealed class PeerTransportHttpMessageInvoker : HttpMessageInvoker
{
    private readonly SocketsHttpHandler _h3Handler;
    private readonly HttpMessageInvoker _h2Invoker;
    private readonly PeerTransportMode _mode;

    public PeerTransportHttpMessageInvoker(
        SocketsHttpHandler h3Handler,
        SocketsHttpHandler h2Handler,
        PeerTransportMode mode)
        : base(h3Handler, disposeHandler: false)
    {
        _h3Handler = h3Handler;
        _h2Invoker = new HttpMessageInvoker(h2Handler, disposeHandler: false);
        _mode = mode;
    }

    public PeerTransportMode Mode => _mode;

    public override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        var uri = request.RequestUri;
        if (uri is null)
            return await _h2Invoker.SendAsync(request, cancellationToken).ConfigureAwait(false);

        var state = PeerAccelerationTelemetry.GetOrCreate(uri);

        // 若 FG-Link 请求转换已标记跨洋压缩，在发出前对请求体套零缓冲流式 Brotli 包装
        if (request.Content is not null &&
            request.Content is not BrotliCompressingHttpContent &&
            HasBrotliRequestEncoding(request))
        {
            request.Content = new BrotliCompressingHttpContent(request.Content, state);
        }

        var selected = state.ChooseTransport(_mode);
        var useH3 = selected is PeerEndpointState.Http3Transport;

        state.EnterRequest();
        var start = Stopwatch.GetTimestamp();
        try
        {
            if (useH3)
            {
                request.Version = HttpVersion.Version30;
                request.VersionPolicy = _mode == PeerTransportMode.Http3Only
                    ? HttpVersionPolicy.RequestVersionExact
                    : HttpVersionPolicy.RequestVersionOrLower;

                try
                {
                    var response = await base.SendAsync(request, cancellationToken).ConfigureAwait(false);
                    var elapsedMs = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                    state.RecordRequestOutcome(response.Version, elapsedMs);
                    return response;
                }
                catch (Exception ex) when (_mode == PeerTransportMode.Auto &&
                                           CanFallbackToHttp2(request) &&
                                           IsRetriableH3Failure(ex, cancellationToken))
                {
                    state.RecordTransportFailure(wasHttp3: true, triggeredFallback: true);
                    request.Version = HttpVersion.Version20;
                    request.VersionPolicy = HttpVersionPolicy.RequestVersionOrLower;

                    var fallbackStart = Stopwatch.GetTimestamp();
                    var fallbackResponse = await _h2Invoker.SendAsync(request, cancellationToken)
                        .ConfigureAwait(false);
                    state.RecordRequestOutcome(fallbackResponse.Version,
                        Stopwatch.GetElapsedTime(fallbackStart).TotalMilliseconds);
                    return fallbackResponse;
                }
                catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
                {
                    state.RecordTransportFailure(wasHttp3: true);
                    throw;
                }
            }

            request.Version = HttpVersion.Version20;
            request.VersionPolicy = HttpVersionPolicy.RequestVersionOrLower;
            try
            {
                var response = await _h2Invoker.SendAsync(request, cancellationToken).ConfigureAwait(false);
                var elapsedMs = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                state.RecordRequestOutcome(response.Version, elapsedMs);
                return response;
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                state.RecordTransportFailure(wasHttp3: false);
                throw;
            }
        }
        finally
        {
            state.ExitRequest();
        }
    }

    private static bool HasBrotliRequestEncoding(HttpRequestMessage request)
    {
        if (!request.Headers.NonValidated.TryGetValues(PeerProtocol.RequestEncodingHeader, out var values))
            return false;

        foreach (var v in values)
            if (string.Equals(v, PeerProtocol.BrotliEncoding, StringComparison.OrdinalIgnoreCase))
                return true;

        return false;
    }

    private static bool IsRetriableH3Failure(Exception ex, CancellationToken cancellationToken)
    {
        if (ex is HttpRequestException or QuicException)
            return true;

        // UDP 443 被防火墙静默丢弃时，QUIC 建连超时抛出 TaskCanceledException（非客户端主动取消）
        return ex is TaskCanceledException && !cancellationToken.IsCancellationRequested;
    }

    private static bool CanFallbackToHttp2(HttpRequestMessage request)
    {
        // 无请求体或幂等只读请求可安全无感回退重放；避免非幂等带体请求重复提交
        if (request.Content is null) return true;
        var method = request.Method;
        return method == HttpMethod.Get || method == HttpMethod.Head || method == HttpMethod.Options;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _h2Invoker.Dispose();
        base.Dispose(disposing);
    }
}
