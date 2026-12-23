using System.Diagnostics;
using System.Globalization;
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
///     维护进程级共享的 HTTP/3 (QUIC) 与多分片保活 HTTP/2 两套 LFN 调优连接池：
///     - 2 MB HTTP/2 初始流窗口（突破默认 64 KB 在 180ms 跨洋 RTT 下的 355 KB/s 单流瓶颈）
///     - 4 条独立分片 H2 连接池（避免 1~99 并发请求全部挤在 1 条 TCP 连接上触发队头阻塞与单流限速）
///     - H3 1.5s 快速建连超时 + 已确认 H3 直走 RequestVersionExact 避开 Alt-Svc 10 分钟静默降级
///     - 512 KB TCP 收发缓冲区（非 Linux）/ Linux DRS 自动扩窗 + TCP_NODELAY + 20s KeepAlive 心跳
///     - Auto 模式下按实时探针 RTT/抖动/丢包/突发限速自动择优，并在建连前故障时无感回退 H2（含未消费请求体的 POST）
/// </summary>
public sealed class PeerForwarderHttpClientFactory : IForwarderHttpClientFactory
{
    // 长肥网络调优参数：针对港美 130~220ms 高 RTT 链路最大化单流吞吐与连接存活率
    private const int LfnHttp2StreamWindowBytes = 2 * 1024 * 1024;
    private const int LfnSocketBufferBytes = 512 * 1024;
    internal const int H2LaneCount = 4;
    internal const int DefaultH2Lanes = 2;

    private static readonly Lazy<SocketsHttpHandler> SharedH3Handler =
        new(() => CreateLfnHandler(enableHttp3: true, allowAnyCert: false),
            LazyThreadSafetyMode.ExecutionAndPublication);

    private static readonly Lazy<SocketsHttpHandler>[] SharedH2Handlers = CreateH2HandlerLanes();

    private static readonly Lazy<HttpMessageInvoker> SharedH3ProbeInvoker =
        new(() => new HttpMessageInvoker(SharedH3Handler.Value, disposeHandler: false),
            LazyThreadSafetyMode.ExecutionAndPublication);

    private static readonly Lazy<HttpMessageInvoker>[] SharedH2ProbeInvokers = CreateH2ProbeInvokerLanes();

    private static Lazy<SocketsHttpHandler>[] CreateH2HandlerLanes()
    {
        var lanes = new Lazy<SocketsHttpHandler>[H2LaneCount];
        for (var i = 0; i < H2LaneCount; i++)
        {
            lanes[i] = new Lazy<SocketsHttpHandler>(
                () => CreateLfnHandler(enableHttp3: false, allowAnyCert: false),
                LazyThreadSafetyMode.ExecutionAndPublication);
        }

        return lanes;
    }

    private static Lazy<HttpMessageInvoker>[] CreateH2ProbeInvokerLanes()
    {
        var lanes = new Lazy<HttpMessageInvoker>[H2LaneCount];
        for (var i = 0; i < H2LaneCount; i++)
        {
            var idx = i;
            lanes[i] = new Lazy<HttpMessageInvoker>(
                () => new HttpMessageInvoker(SharedH2Handlers[idx].Value, disposeHandler: false),
                LazyThreadSafetyMode.ExecutionAndPublication);
        }

        return lanes;
    }

    public static int ResolveActiveH2LaneCount(int warmConnections) =>
        Math.Clamp(Math.Max(DefaultH2Lanes, warmConnections), 1, H2LaneCount);

    /// <summary>仅用于单元测试注入自定义 H3 / 多分片 H2 Handler，验证回退、分片轮询与版本策略。</summary>
    public static HttpMessageInvoker CreateInvokerForTesting(
        HttpMessageHandler h3Handler,
        HttpMessageHandler[] h2Handlers,
        PeerTransportMode mode = PeerTransportMode.Auto) =>
        new PeerTransportHttpMessageInvoker(h3Handler, h2Handlers, mode);

    public static HttpMessageInvoker CreateSharedProbeInvoker(
        bool enableHttp3,
        bool allowAnyServerCertificate = false,
        bool freshInstance = false,
        int laneIndex = 0)
    {
        if (!allowAnyServerCertificate && !freshInstance)
        {
            if (enableHttp3)
                return SharedH3ProbeInvoker.Value;

            var idx = (int)((uint)laneIndex % H2LaneCount);
            return SharedH2ProbeInvokers[idx].Value;
        }

        return new HttpMessageInvoker(CreateLfnHandler(enableHttp3, allowAnyServerCertificate), disposeHandler: true);
    }

    public HttpMessageInvoker CreateClient(ForwarderHttpClientContext context)
    {
        var mode = ParseTransportMode(context.NewMetadata);
        var h2Lanes = ParseH2LaneCount(context.NewMetadata);

        // 路由热重载时若传输模式与分片数未变化，直接复用现有 Invoker，避免无谓对象重建
        if (context.OldClient is PeerTransportHttpMessageInvoker existing &&
            existing.Mode == mode &&
            existing.H2LaneCount == h2Lanes)
        {
            return existing;
        }

        var h2Handlers = new SocketsHttpHandler[h2Lanes];
        for (var i = 0; i < h2Lanes; i++)
            h2Handlers[i] = SharedH2Handlers[i].Value;

        return new PeerTransportHttpMessageInvoker(SharedH3Handler.Value, h2Handlers, mode);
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

    private static int ParseH2LaneCount(IReadOnlyDictionary<string, string>? metadata)
    {
        if (metadata is not null &&
            metadata.TryGetValue(PeerProtocol.WarmMetadataKey, out var raw) &&
            int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var warm))
        {
            return ResolveActiveH2LaneCount(warm);
        }

        return DefaultH2Lanes;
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
            // H3 采用 1.5s 快速建连超时，UDP 黑洞时比默认 3s 快一倍无感切回保活 H2
            ConnectTimeout = enableHttp3 ? TimeSpan.FromMilliseconds(1500) : TimeSpan.FromSeconds(3),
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
///     自适应传输层 Invoker：根据实时探测遥测选择 HTTP/3 (QUIC) 或多分片保活 HTTP/2，
///     维护请求计数与健康状态，并在 Auto 模式下于 H3 建连失败时无感回退保活 H2 重试（含未消费请求体的 POST）。
/// </summary>
internal sealed class PeerTransportHttpMessageInvoker : HttpMessageInvoker
{
    private readonly HttpMessageInvoker[] _h2Invokers;
    private readonly PeerTransportMode _mode;
    private int _h2LaneCursor;

    public PeerTransportHttpMessageInvoker(
        HttpMessageHandler h3Handler,
        HttpMessageHandler[] h2Handlers,
        PeerTransportMode mode)
        : base(h3Handler, disposeHandler: false)
    {
        _h2Invokers = new HttpMessageInvoker[h2Handlers.Length];
        for (var i = 0; i < h2Handlers.Length; i++)
            _h2Invokers[i] = new HttpMessageInvoker(h2Handlers[i], disposeHandler: false);
        _mode = mode;
    }

    public PeerTransportMode Mode => _mode;
    public int H2LaneCount => _h2Invokers.Length;

    private HttpMessageInvoker NextH2Invoker()
    {
        if (_h2Invokers.Length == 1)
            return _h2Invokers[0];

        var idx = (uint)Interlocked.Increment(ref _h2LaneCursor) % (uint)_h2Invokers.Length;
        return _h2Invokers[idx];
    }

    public override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        var uri = request.RequestUri;
        if (uri is null)
            return await NextH2Invoker().SendAsync(request, cancellationToken).ConfigureAwait(false);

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

        // Auto 模式下非幂等带体请求走 H3 前套零缓冲读取追踪，建连前失败（0 字节消费）可安全回退 H2
        if (useH3 &&
            _mode == PeerTransportMode.Auto &&
            request.Content is not null &&
            request.Content is not IFallbackTrackableContent &&
            !IsIdempotentMethod(request.Method))
        {
            request.Content = new ReadTrackingHttpContent(request.Content);
        }

        state.EnterRequest();
        try
        {
            if (useH3)
            {
                request.Version = HttpVersion.Version30;
                // 强制 H3 或探针已确认对端支持 H3 时使用 RequestVersionExact，
                // 避免 SocketsHttpHandler 因 Alt-Svc 缓存失效静默滑回 H2；突发故障由下方 catch 即刻无感回退 H2
                request.VersionPolicy = (_mode == PeerTransportMode.Http3Only || state.HasConfirmedHttp3)
                    ? HttpVersionPolicy.RequestVersionExact
                    : HttpVersionPolicy.RequestVersionOrLower;

                try
                {
                    var response = await base.SendAsync(request, cancellationToken).ConfigureAwait(false);
                    state.RecordRequestSuccess(response.Version);
                    return response;
                }
                catch (Exception ex) when (_mode == PeerTransportMode.Auto &&
                                           CanFallbackToHttp2(request) &&
                                           IsRetriableH3Failure(ex, cancellationToken))
                {
                    state.RecordTransportFailure(wasHttp3: true, triggeredFallback: true);
                    request.Version = HttpVersion.Version20;
                    request.VersionPolicy = HttpVersionPolicy.RequestVersionOrLower;

                    var fallbackResponse = await NextH2Invoker().SendAsync(request, cancellationToken)
                        .ConfigureAwait(false);
                    state.RecordRequestSuccess(fallbackResponse.Version);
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
                var response = await NextH2Invoker().SendAsync(request, cancellationToken).ConfigureAwait(false);
                state.RecordRequestSuccess(response.Version);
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

    private static bool IsIdempotentMethod(HttpMethod method) =>
        method == HttpMethod.Get || method == HttpMethod.Head || method == HttpMethod.Options;

    private static bool CanFallbackToHttp2(HttpRequestMessage request)
    {
        // 无请求体或幂等只读请求可直接重放；带体非幂等请求仅在 0 字节被读取（建连前失败）时安全回退
        if (request.Content is null || IsIdempotentMethod(request.Method))
            return true;

        return request.Content is IFallbackTrackableContent { HasStartedReading: false };
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            foreach (var invoker in _h2Invokers)
                invoker.Dispose();
        }

        base.Dispose(disposing);
    }
}
