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
    // 15s 周期位于常见运营商 15~30s UDP NAT 映射超时窗口内，同时开销极低
    private static readonly TimeSpan ProbeInterval = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan ProbeTimeout = TimeSpan.FromSeconds(4);
    private static readonly TimeSpan BurstProbeTimeout = TimeSpan.FromSeconds(5);
    private const int BurstProbeBytes = 32 * 1024;
    private const int BurstProbeEveryRounds = 8;

    private readonly SemaphoreSlim _wakeSignal = new(0, 1);
    private volatile bool _dirty = true;
    private long _probeRound;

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

        var round = Interlocked.Increment(ref _probeRound);
        List<Task> tasks = [with(capacity: targets.Count)];
        foreach (var target in targets)
            tasks.Add(ProbeTargetAsync(target, warmupPass, round, ct));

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

    private static async Task ProbeTargetAsync(WarmTarget target, bool warmupPass, long round, CancellationToken ct)
    {
        var key = PeerAccelerationStore.ResolveOutboundKey(target.Secret);
        if (key.Length == 0) return;

        var state = PeerAccelerationTelemetry.GetOrCreate(target.PingUri);
        var supportsH3 = state.SupportsHttps && QuicConnection.IsSupported &&
                         target.Transport != PeerTransportMode.Http2KeepAlive;
        var probeH2 = target.Transport != PeerTransportMode.Http3Only;

        // 冷却期内跳过周期 H3 探测，避免在 UDP 阻塞机房每 15s 浪费超时；冷却到期或配置重载时恢复探测
        var shouldProbeH3 = supportsH3 && (warmupPass || !state.IsInH3Cooldown);
        var h2LaneCount = PeerForwarderHttpClientFactory.ResolveActiveH2LaneCount(target.WarmConnections);

        // 并行探测 H3 与多分片 H2，避免 UDP 阻塞时串行拖慢 H2 连接预热
        Task? h3Task = null;
        Task? h2Task = null;

        if (shouldProbeH3)
        {
            var count = warmupPass ? Math.Max(1, target.WarmConnections) : 1;
            h3Task = WarmH3TransportAsync(target.PingUri, key, count, warmupPass, state, ct);
        }

        if (probeH2)
        {
            h2Task = WarmH2LanesAsync(target.PingUri, key, h2LaneCount, warmupPass, round, state, ct);
        }

        if (h3Task is not null && h2Task is not null)
            await Task.WhenAll(h3Task, h2Task);
        else if (h3Task is not null)
            await h3Task;
        else if (h2Task is not null)
            await h2Task;

        // 低频（启动预热后或每 8 轮 ≈ 2 分钟）在 H3 与 H2 均可用时并行做 32KB 突发测速，识别运营商 UDP 大流量限速
        if (shouldProbeH3 &&
            probeH2 &&
            (warmupPass || round % BurstProbeEveryRounds == 0) &&
            !state.IsInH3Cooldown &&
            !state.IsH3CircuitOpen &&
            !double.IsNaN(state.EwmaH3RttMs) &&
            !double.IsNaN(state.EwmaH2RttMs))
        {
            var h3Burst = ProbeBurstAsync(
                PeerForwarderHttpClientFactory.CreateSharedProbeInvoker(enableHttp3: true),
                target.PingUri,
                key,
                useHttp3: true,
                state,
                ct);
            var h2Burst = ProbeBurstAsync(
                PeerForwarderHttpClientFactory.CreateSharedProbeInvoker(enableHttp3: false, laneIndex: (int)(round % h2LaneCount)),
                target.PingUri,
                key,
                useHttp3: false,
                state,
                ct);
            await Task.WhenAll(h3Burst, h2Burst);
        }
    }

    private static async Task WarmH3TransportAsync(
        Uri pingUri,
        byte[] key,
        int concurrency,
        bool warmupPass,
        PeerEndpointState state,
        CancellationToken ct)
    {
        var invoker = PeerForwarderHttpClientFactory.CreateSharedProbeInvoker(enableHttp3: true);
        var needsWarmupBeforeMeasure = warmupPass || double.IsNaN(state.EwmaH3RttMs) || state.IsH3CircuitOpen;

        if (needsWarmupBeforeMeasure)
        {
            // 先预热连接再复用热连接测一次稳态 RTT，避免首包 DNS/QUIC/TLS 握手耗时污染基线
            bool anySucceeded;
            if (concurrency <= 1)
            {
                anySucceeded = await SendSinglePingAsync(invoker, pingUri, key, useHttp3: true, state, recordRtt: false, ct);
            }
            else
            {
                List<Task<bool>> tasks = [with(capacity: concurrency)];
                for (var i = 0; i < concurrency; i++)
                    tasks.Add(SendSinglePingAsync(invoker, pingUri, key, useHttp3: true, state, recordRtt: false, ct));
                var results = await Task.WhenAll(tasks);
                anySucceeded = results.Any(static ok => ok);
            }

            if (!anySucceeded)
                return;
        }

        await SendSinglePingAsync(invoker, pingUri, key, useHttp3: true, state, recordRtt: true, ct);
    }

    private static async Task WarmH2LanesAsync(
        Uri pingUri,
        byte[] key,
        int laneCount,
        bool warmupPass,
        long round,
        PeerEndpointState state,
        CancellationToken ct)
    {
        var needsWarmupBeforeMeasure = warmupPass || double.IsNaN(state.EwmaH2RttMs);
        if (needsWarmupBeforeMeasure)
        {
            // 按物理分片逐条预热，确保建立 laneCount 条独立保活 TCP+H2 连接而非全部挤在单连接上
            List<Task<bool>> tasks = [with(capacity: laneCount)];
            for (var i = 0; i < laneCount; i++)
            {
                var laneInvoker = PeerForwarderHttpClientFactory.CreateSharedProbeInvoker(enableHttp3: false, laneIndex: i);
                tasks.Add(SendSinglePingAsync(laneInvoker, pingUri, key, useHttp3: false, state, recordRtt: false, ct));
            }

            var results = await Task.WhenAll(tasks);
            if (!results.Any(static ok => ok))
                return;
        }

        // 周期轮询各分片测一次稳态 RTT，兼顾全分片连接保活与低探针开销
        var measureLane = (int)(round % laneCount);
        var invoker = PeerForwarderHttpClientFactory.CreateSharedProbeInvoker(enableHttp3: false, laneIndex: measureLane);
        await SendSinglePingAsync(invoker, pingUri, key, useHttp3: false, state, recordRtt: true, ct);
    }

    private static async Task<bool> SendSinglePingAsync(
        HttpMessageInvoker invoker,
        Uri pingUri,
        byte[] key,
        bool useHttp3,
        PeerEndpointState state,
        bool recordRtt,
        CancellationToken ct)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(ProbeTimeout);

        using var request = CreateSignedPingRequest(pingUri, key, useHttp3);
        var start = Stopwatch.GetTimestamp();
        try
        {
            using var response = await invoker.SendAsync(request, timeoutCts.Token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode ||
                (useHttp3 && response.Version.Major < 3) ||
                !response.Headers.TryGetValues(PeerProtocol.PeerVersionHeader, out var values) ||
                !values.Any(static v => string.Equals(v, PeerProtocol.ProtocolVersion, StringComparison.Ordinal)))
            {
                state.RecordTransportFailure(useHttp3, isProbe: true);
                return false;
            }

            if (recordRtt)
            {
                var elapsedMs = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                state.RecordProbeOutcome(response.Version, elapsedMs);
            }

            return true;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            state.RecordTransportFailure(useHttp3, isProbe: true);
            return false;
        }
    }

    private static async Task ProbeBurstAsync(
        HttpMessageInvoker invoker,
        Uri pingUri,
        byte[] key,
        bool useHttp3,
        PeerEndpointState state,
        CancellationToken ct)
    {
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeoutCts.CancelAfter(BurstProbeTimeout);

        var burstUri = new Uri($"{pingUri}?bytes={BurstProbeBytes}");
        using var request = CreateSignedPingRequest(burstUri, key, useHttp3);
        var start = Stopwatch.GetTimestamp();
        try
        {
            using var response = await invoker.SendAsync(request, timeoutCts.Token).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode || (useHttp3 && response.Version.Major < 3))
                return;

            // 旧版对端节点忽略 ?bytes 参数并返回 0 字节，仅当对端完整返回突发负载时才计入吞吐对比
            await using var bodyStream = await response.Content.ReadAsStreamAsync(timeoutCts.Token).ConfigureAwait(false);
            var buf = System.Buffers.ArrayPool<byte>.Shared.Rent(16 * 1024);
            var totalRead = 0;
            try
            {
                while (true)
                {
                    var n = await bodyStream.ReadAsync(buf.AsMemory(), timeoutCts.Token).ConfigureAwait(false);
                    if (n <= 0) break;
                    totalRead += n;
                }
            }
            finally
            {
                System.Buffers.ArrayPool<byte>.Shared.Return(buf);
            }

            if (totalRead >= BurstProbeBytes)
            {
                var elapsedMs = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                state.RecordBurstProbeOutcome(response.Version, elapsedMs);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch
        {
            // 突发测速仅作辅助吞吐评估，异常不触发硬熔断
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
                state.RecordProbeOutcome(HttpVersion.Version30, h3.RttMs.Value);
            if (h2.Available && h2.RttMs.HasValue)
                state.RecordProbeOutcome(HttpVersion.Version20, h2.RttMs.Value);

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
