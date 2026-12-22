using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Quic;
using Core.Entities;
using Core.Entities.Core;
using FastGateway.Dto;
using FastGateway.Services;

namespace FastGateway.Peer;

/// <summary>
///     FG-Link 后台连接预热、保活心跳与 HTTP/3 vs HTTP/2 实时 RTT 探测服务。
///     同时提供面板「一键探测加速链路」能力。
/// </summary>
public sealed class PeerWarmupBackgroundService(
    ConfigurationService configurationService,
    ILogger<PeerWarmupBackgroundService> logger) : BackgroundService
{
    private static readonly TimeSpan ProbeInterval = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(4);

    private readonly SemaphoreSlim _wakeSignal = new(0, 1);
    private volatile bool _dirty = true;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        ConfigurationService.ConfigurationChanged += OnConfigChanged;
        try
        {
            // 启动后稍等 2 秒待所有子网关就绪即刻预热热连接池
            await Task.Delay(TimeSpan.FromSeconds(2), stoppingToken);

            while (!stoppingToken.IsCancellationRequested)
            {
                var warmupPass = _dirty;
                _dirty = false;

                var hasTargets = false;
                try
                {
                    hasTargets = await ProbeAndWarmAllAsync(warmupPass, stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    return;
                }
                catch (Exception ex)
                {
                    logger.LogDebug(ex, "FG-Link 后台预热探测轮次异常");
                }

                // 无 FG-Link 目标时挂起直到配置变更事件唤醒，零周期空轮询；
                // 有目标时精准休眠 ProbeInterval，配置变更可立即打断唤醒
                if (!_dirty)
                {
                    if (hasTargets)
                        await _wakeSignal.WaitAsync(ProbeInterval, stoppingToken);
                    else
                        await _wakeSignal.WaitAsync(stoppingToken);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // 正常退出
        }
        finally
        {
            ConfigurationService.ConfigurationChanged -= OnConfigChanged;
        }
    }

    private void OnConfigChanged()
    {
        _dirty = true;
        if (_wakeSignal.CurrentCount == 0)
        {
            try
            {
                _wakeSignal.Release();
            }
            catch (SemaphoreFullException)
            {
                // 已有待处理唤醒信号，无需重复释放
            }
        }
    }

    public override void Dispose()
    {
        _wakeSignal.Dispose();
        base.Dispose();
    }

    private async Task<bool> ProbeAndWarmAllAsync(bool warmupPass, CancellationToken ct)
    {
        var targets = CollectTargets(configurationService);
        if (targets.Count == 0) return false;

        List<Task> tasks = [with(capacity: targets.Count)];
        foreach (var target in targets)
            tasks.Add(ProbeTargetAsync(target, warmupPass, ct));

        await Task.WhenAll(tasks);
        return true;
    }

    private static List<WarmTarget> CollectTargets(ConfigurationService configService)
    {
        var byTargetKey = new Dictionary<(string Origin, string Secret), WarmTarget>();
        foreach (var domain in configService.GetDomainNames())
        {
            if (!domain.Enable || domain.PeerAcceleration is not { Enable: true } peer)
                continue;

            if (domain.ServiceType == ServiceType.Service && !string.IsNullOrWhiteSpace(domain.Service))
                Add(domain.Service!, peer);
            else if (domain.ServiceType == ServiceType.ServiceCluster)
                foreach (var up in domain.UpStreams)
                    if (!string.IsNullOrWhiteSpace(up.Service))
                        Add(up.Service, peer);
        }

        return [.. byTargetKey.Values];

        void Add(string rawAddress, PeerAccelerationConfig peer)
        {
            if (!Uri.TryCreate(rawAddress, UriKind.Absolute, out var uri)) return;
            if (uri.Scheme is not ("http" or "https")) return;

            var origin = PeerAccelerationTelemetry.NormalizeOrigin(uri);
            var secretKey = peer.Secret?.Trim() ?? string.Empty;
            var dedupKey = (origin, secretKey);
            if (byTargetKey.TryGetValue(dedupKey, out var existing))
            {
                if (peer.WarmConnections > existing.WarmConnections)
                    byTargetKey[dedupKey] = existing with { WarmConnections = peer.WarmConnections };
                return;
            }

            byTargetKey[dedupKey] = new WarmTarget(
                new Uri(origin + PeerProtocol.PingPath),
                peer.Transport,
                string.IsNullOrEmpty(secretKey) ? null : secretKey,
                Math.Clamp(peer.WarmConnections, 0, PeerAccelerationValidator.MaxWarmConnections));
        }
    }

    private static async Task ProbeTargetAsync(WarmTarget target, bool warmupPass, CancellationToken ct)
    {
        var key = PeerAccelerationStore.ResolveOutboundKey(target.Secret);
        if (key.Length == 0) return;

        var state = PeerAccelerationTelemetry.GetOrCreate(target.PingUri);
        var supportsH3 = state.SupportsHttps && QuicConnection.IsSupported &&
                         target.Transport != PeerTransportMode.Http2KeepAlive;
        var probeH2 = target.Transport != PeerTransportMode.Http3Only;

        // 冷却期内跳过周期 H3 探测，避免在 UDP 阻塞机房每 20s 浪费 4s 超时；冷却到期或配置重载时恢复探测
        var shouldProbeH3 = supportsH3 && (warmupPass || !state.IsInH3Cooldown);

        // 并行探测 H3 与 H2，避免 UDP 阻塞时串行拖慢 H2 连接预热
        Task? h3Task = null;
        Task? h2Task = null;

        if (shouldProbeH3)
        {
            var count = warmupPass ? Math.Max(1, target.WarmConnections) : 1;
            h3Task = WarmTransportAsync(target.PingUri, key, useHttp3: true, count, state, ct);
        }

        if (probeH2)
        {
            var count = warmupPass && !shouldProbeH3 ? Math.Max(1, target.WarmConnections) : 1;
            h2Task = WarmTransportAsync(target.PingUri, key, useHttp3: false, count, state, ct);
        }

        if (h3Task is not null && h2Task is not null)
            await Task.WhenAll(h3Task, h2Task);
        else if (h3Task is not null)
            await h3Task;
        else if (h2Task is not null)
            await h2Task;
    }

    private static async Task WarmTransportAsync(
        Uri pingUri,
        byte[] key,
        bool useHttp3,
        int concurrency,
        PeerEndpointState state,
        CancellationToken ct)
    {
        var invoker = PeerForwarderHttpClientFactory.CreateSharedProbeInvoker(enableHttp3: useHttp3);
        if (concurrency <= 1)
        {
            await SendSinglePingAsync(invoker, pingUri, key, useHttp3, state, ct);
            return;
        }

        List<Task> tasks = [with(capacity: concurrency)];
        for (var i = 0; i < concurrency; i++)
            tasks.Add(SendSinglePingAsync(invoker, pingUri, key, useHttp3, state, ct));
        await Task.WhenAll(tasks);
    }

    private static async Task SendSinglePingAsync(
        HttpMessageInvoker invoker,
        Uri pingUri,
        byte[] key,
        bool useHttp3,
        PeerEndpointState state,
        CancellationToken ct)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(ProbeTimeout);

        using var request = CreateSignedPingRequest(pingUri, key, useHttp3);
        var start = Stopwatch.GetTimestamp();
        try
        {
            using var response = await invoker.SendAsync(request, timeoutCts.Token).ConfigureAwait(false);
            if (response.IsSuccessStatusCode)
            {
                var elapsedMs = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                state.RecordRequestOutcome(response.Version, elapsedMs, isProbe: true);
            }
            else
            {
                state.RecordTransportFailure(useHttp3);
            }
        }
        catch
        {
            state.RecordTransportFailure(useHttp3);
        }
    }

    /// <summary>
    ///     面板一键探测：并行以 HTTP/3 (QUIC) 与 HTTP/2 探测对端 FastGateway，
    ///     校验共享密钥并实测两种协议的真实 RTT，返回推荐传输模式。
    /// </summary>
    public static async Task<PeerProbeResultDto> ProbeAsync(
        PeerProbeRequest input,
        CancellationToken ct,
        bool allowAnyServerCertificate = false)
    {
        var result = new PeerProbeResultDto
        {
            Http3Supported = QuicConnection.IsSupported
        };

        if (string.IsNullOrWhiteSpace(input.Target) ||
            !Uri.TryCreate(input.Target.Trim(), UriKind.Absolute, out var targetUri) ||
            targetUri.Scheme is not ("http" or "https"))
        {
            result.Message = "请输入合法的对端 FastGateway 地址（http:// 或 https://）";
            return result;
        }

        var key = PeerAccelerationStore.ResolveOutboundKey(input.Secret);
        if (key.Length == 0)
        {
            result.Message = "节点加速共享密钥未配置";
            return result;
        }

        var origin = PeerAccelerationTelemetry.NormalizeOrigin(targetUri);
        var pingUri = new Uri(origin + PeerProtocol.PingPath);
        var isHttps = string.Equals(targetUri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);

        var h2Task = ProbeOneAsync(pingUri, key, useHttp3: false, allowAnyServerCertificate, ct);
        var h3Task = isHttps && QuicConnection.IsSupported
            ? ProbeOneAsync(pingUri, key, useHttp3: true, allowAnyServerCertificate, ct)
            : Task.FromResult(new SingleProbeOutcome(false, false, null, null,
                isHttps ? "当前运行环境未启用 QUIC (libmsquic)" : "HTTP/3 (QUIC) 需要对端使用 https:// 地址"));

        await Task.WhenAll(h2Task, h3Task);
        var h2 = h2Task.Result;
        var h3 = h3Task.Result;

        result.Http2Available = h2.Available;
        result.Http2RttMs = h2.RttMs is { } h2Ms ? Math.Round(h2Ms, 2) : null;
        result.Http2Error = h2.Error;

        result.Http3Available = h3.Available;
        result.Http3RttMs = h3.RttMs is { } h3Ms ? Math.Round(h3Ms, 2) : null;
        result.Http3Error = h3.Error;

        result.PeerVersion = h3.PeerVersion ?? h2.PeerVersion;
        result.AuthVerified = h3.AuthVerified || h2.AuthVerified;
        result.Success = result.AuthVerified && (result.Http3Available || result.Http2Available);

        if (result.Http3Available && (!result.Http2Available || result.Http3RttMs <= result.Http2RttMs * 1.35 + 15))
            result.RecommendedTransport = "HTTP/3 (QUIC)";
        else if (result.Http2Available)
            result.RecommendedTransport = "HTTP/2 (KeepAlive)";

        if (result.Success)
        {
            var state = PeerAccelerationTelemetry.GetOrCreate(pingUri);
            if (h3.Available && h3.RttMs.HasValue)
                state.RecordRequestOutcome(HttpVersion.Version30, h3.RttMs.Value, isProbe: true);
            if (h2.Available && h2.RttMs.HasValue)
                state.RecordRequestOutcome(HttpVersion.Version20, h2.RttMs.Value, isProbe: true);

            result.Message = $"握手成功，推荐传输层：{result.RecommendedTransport}";
        }
        else if (!result.AuthVerified && (h2.Error?.Contains("401") == true || h3.Error?.Contains("401") == true))
        {
            result.Message = "对端已响应，但共享密钥验证失败（401），请核对两端节点加速密钥是否一致";
        }
        else
        {
            result.Message = h2.Error ?? h3.Error ?? "无法连接到对端 FastGateway 加速端点";
        }

        return result;
    }

    private static async Task<SingleProbeOutcome> ProbeOneAsync(
        Uri pingUri,
        byte[] key,
        bool useHttp3,
        bool allowAnyServerCertificate,
        CancellationToken ct)
    {
        // 手动 HTTP/3 探测使用独立短生命周期 handler，避免命中共享连接池 10 分钟 Alt-Svc 失败黑名单
        var shouldDispose = allowAnyServerCertificate || useHttp3;
        var invoker = PeerForwarderHttpClientFactory.CreateSharedProbeInvoker(
            useHttp3,
            allowAnyServerCertificate,
            freshInstance: shouldDispose);
        try
        {
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(5));

            // 首包建连 + 鉴权校验
            using var request = CreateSignedPingRequest(pingUri, key, useHttp3);
            var start = Stopwatch.GetTimestamp();
            using var response = await invoker.SendAsync(request, timeoutCts.Token).ConfigureAwait(false);
            var elapsedMs = Stopwatch.GetElapsedTime(start).TotalMilliseconds;

            if (response.StatusCode == HttpStatusCode.Unauthorized)
                return new SingleProbeOutcome(false, false, null, null, "鉴权失败 (HTTP 401)");

            if (!response.IsSuccessStatusCode)
                return new SingleProbeOutcome(false, false, null, null, $"对端返回 HTTP {(int)response.StatusCode}");

            var version = response.Headers.TryGetValues(PeerProtocol.PeerVersionHeader, out var values)
                ? values.FirstOrDefault()
                : null;
            if (!string.Equals(version, PeerProtocol.ProtocolVersion, StringComparison.Ordinal))
                return new SingleProbeOutcome(false, false, null, null, "对端未返回 FG-Link 协议标识，可能不是 FastGateway 新版本节点");

            if (useHttp3 && response.Version.Major < 3)
                return new SingleProbeOutcome(false, true, null, version, $"对端未协商 HTTP/3（实际协议 HTTP/{response.Version}）");

            // 复用已预热连接再测一次真实稳态 RTT，避免首包把 DNS/TCP/TLS 握手耗时尚算入展示延迟
            try
            {
                using var warmReq = CreateSignedPingRequest(pingUri, key, useHttp3);
                var warmStart = Stopwatch.GetTimestamp();
                using var warmResp = await invoker.SendAsync(warmReq, timeoutCts.Token).ConfigureAwait(false);
                if (warmResp.IsSuccessStatusCode)
                    elapsedMs = Stopwatch.GetElapsedTime(warmStart).TotalMilliseconds;
            }
            catch
            {
                // 二次测量失败则保留首次成功 RTT
            }

            return new SingleProbeOutcome(true, true, elapsedMs, version, null);
        }
        catch (Exception ex)
        {
            var detail = ex.InnerException is { Message.Length: > 0 } inner &&
                         !string.Equals(inner.Message, ex.Message, StringComparison.Ordinal)
                ? $"{ex.Message} ({inner.Message})"
                : ex.Message;
            return new SingleProbeOutcome(false, false, null, null, detail);
        }
        finally
        {
            if (shouldDispose)
                invoker.Dispose();
        }
    }

    private static HttpRequestMessage CreateSignedPingRequest(Uri pingUri, byte[] key, bool useHttp3)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, pingUri)
        {
            Version = useHttp3 ? HttpVersion.Version30 : HttpVersion.Version20,
            VersionPolicy = useHttp3 ? HttpVersionPolicy.RequestVersionExact : HttpVersionPolicy.RequestVersionOrLower
        };

        var host = pingUri.IsDefaultPort ? pingUri.Host : $"{pingUri.Host}:{pingUri.Port}";
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        const int hop = 1;
        const PeerFlags flags = PeerFlags.None;
        var auth = PeerProtocol.SignRequest(key, now, hop, flags, ReadOnlySpan<char>.Empty, host, "GET",
            PeerProtocol.PingPath);

        request.Headers.TryAddWithoutValidation(PeerProtocol.ProtoHeader, PeerProtocol.ProtocolVersion);
        request.Headers.TryAddWithoutValidation(PeerProtocol.HopHeader, PeerProtocol.FormatHop(hop));
        request.Headers.TryAddWithoutValidation(PeerProtocol.FlagsHeader, PeerProtocol.FormatFlags(flags));
        request.Headers.TryAddWithoutValidation(PeerProtocol.AuthHeader, auth);
        return request;
    }

    private readonly record struct WarmTarget(
        Uri PingUri,
        PeerTransportMode Transport,
        string? Secret,
        int WarmConnections);

    private readonly record struct SingleProbeOutcome(
        bool Available,
        bool AuthVerified,
        double? RttMs,
        string? PeerVersion,
        string? Error);
}
