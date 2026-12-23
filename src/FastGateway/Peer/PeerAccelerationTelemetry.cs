using System.Collections.Concurrent;
using System.Net;
using System.Net.Quic;
using System.Numerics;
using Core.Entities;
using FastGateway.Dto;

namespace FastGateway.Peer;

/// <summary>
///     单台对端 FastGateway 节点的实时链路遥测与自适应传输协议状态机（无锁原子更新）。
///     追踪 HTTP/3 (QUIC) 与 HTTP/2 (KeepAlive TCP) 各自的纯探针 EWMA RTT、RFC 3550 抖动、
///     滑窗探针丢包率、突发吞吐延迟、失败次数、活跃并发与压缩收益，
///     在 Auto 模式下实现滞回切换与半开探测恢复，精准规避运营商 UDP 限速/高抖动/间歇丢包。
/// </summary>
public sealed class PeerEndpointState
{
    private const double EwmaAlpha = 0.25;
    private const double JitterAlpha = 0.25;
    private const double JitterWeight = 1.5;
    private const double BurstEwmaAlpha = 0.35;
    private const int H3FailureFallbackThreshold = 3;
    private const long H3CooldownMs = 60_000;
    private const double H3DegradationRatio = 1.35;
    private const double H3DegradationBiasMs = 15.0;
    private const double H3RecoveryRatio = 1.15;
    private const double H3RecoveryBiasMs = 5.0;
    private const double H3BurstDegradationRatio = 1.5;
    private const double H3BurstDegradationBiasMs = 40.0;
    private const double H3BurstRecoveryRatio = 1.2;
    private const double H3BurstRecoveryBiasMs = 15.0;
    private const int ProbeWindowSize = 10;
    private const ulong ProbeWindowMask = (1UL << ProbeWindowSize) - 1;
    private const int MinProbeSamplesForLossCheck = 5;
    private const double H3LossDegradationRate = 0.20;
    private const double H3LossRecoveryRate = 0.10;
    private const double H3LossDeltaMargin = 0.10;

    // C# 15 原生 Union：使用预分配单例表达当前选定传输层，编译期穷举且零堆分配
    public sealed class Http3Transport { public static readonly Http3Transport Instance = new(); }
    public sealed class Http2Transport { public static readonly Http2Transport Instance = new(); }
    public union SelectedTransport(Http3Transport, Http2Transport);

    private long _ewmaH3RttBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private long _ewmaH2RttBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private long _lastH3RttSampleBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private long _lastH2RttSampleBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private long _ewmaH3JitterBits = BitConverter.DoubleToInt64Bits(0.0);
    private long _ewmaH2JitterBits = BitConverter.DoubleToInt64Bits(0.0);
    private long _ewmaH3BurstBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private long _ewmaH2BurstBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private ulong _h3ProbeWindowBits;
    private ulong _h2ProbeWindowBits;
    private int _h3ProbeSamples;
    private int _h2ProbeSamples;
    private int _h3ConsecutiveFailures;
    private int _h2ConsecutiveFailures;
    private int _h3DegradedByRtt;
    private int _h3DegradedByLoss;
    private int _h3DegradedByBurst;
    private long _h3CooldownUntilTicks;
    private long _lastProbeUtcMs;
    private int _activeConcurrency;
    private long _totalRequests;
    private long _http3Requests;
    private long _http2Requests;
    private long _fallbacks;
    private long _reqBytesIn;
    private long _reqBytesOut;
    private long _respBytesIn;
    private long _respBytesOut;

    public PeerEndpointState(string normalizedOrigin, bool supportsHttps)
    {
        Endpoint = normalizedOrigin;
        SupportsHttps = supportsHttps;
    }

    public string Endpoint { get; }
    public bool SupportsHttps { get; }

    public double EwmaH3RttMs => BitConverter.Int64BitsToDouble(Volatile.Read(ref _ewmaH3RttBits));
    public double EwmaH2RttMs => BitConverter.Int64BitsToDouble(Volatile.Read(ref _ewmaH2RttBits));
    public double EwmaH3JitterMs => BitConverter.Int64BitsToDouble(Volatile.Read(ref _ewmaH3JitterBits));
    public double EwmaH2JitterMs => BitConverter.Int64BitsToDouble(Volatile.Read(ref _ewmaH2JitterBits));
    public double EwmaH3BurstMs => BitConverter.Int64BitsToDouble(Volatile.Read(ref _ewmaH3BurstBits));
    public double EwmaH2BurstMs => BitConverter.Int64BitsToDouble(Volatile.Read(ref _ewmaH2BurstBits));
    public double H3ProbeLossRate => ComputeLossRate(Volatile.Read(ref _h3ProbeWindowBits), Volatile.Read(ref _h3ProbeSamples));
    public double H2ProbeLossRate => ComputeLossRate(Volatile.Read(ref _h2ProbeWindowBits), Volatile.Read(ref _h2ProbeSamples));
    public int ActiveConcurrency => Volatile.Read(ref _activeConcurrency);
    public bool HasConfirmedHttp3 => !double.IsNaN(EwmaH3RttMs) || Volatile.Read(ref _http3Requests) > 0;
    public bool IsInH3Cooldown => Environment.TickCount64 < Volatile.Read(ref _h3CooldownUntilTicks);
    public bool IsH3CircuitOpen => Volatile.Read(ref _h3ConsecutiveFailures) >= H3FailureFallbackThreshold;
    public bool IsH3DegradedByRtt => Volatile.Read(ref _h3DegradedByRtt) != 0;
    public bool IsH3DegradedByLoss => Volatile.Read(ref _h3DegradedByLoss) != 0;
    public bool IsH3DegradedByBurst => Volatile.Read(ref _h3DegradedByBurst) != 0;
    public bool IsH3Degraded => IsH3DegradedByRtt || IsH3DegradedByLoss || IsH3DegradedByBurst;

    public bool IsHealthy =>
        Volatile.Read(ref _h3ConsecutiveFailures) < H3FailureFallbackThreshold ||
        Volatile.Read(ref _h2ConsecutiveFailures) < H3FailureFallbackThreshold;

    /// <summary>
    ///     根据模式与实时链路质量选定本次请求传输层（零分配）。
    /// </summary>
    public SelectedTransport ChooseTransport(PeerTransportMode mode)
    {
        if (!SupportsHttps || !QuicConnection.IsSupported)
            return Http2Transport.Instance;

        return mode switch
        {
            PeerTransportMode.Http2KeepAlive => Http2Transport.Instance,
            PeerTransportMode.Http3Only => Http3Transport.Instance,
            _ => ChooseAutoTransport()
        };
    }

    private SelectedTransport ChooseAutoTransport()
    {
        // H3 处于冷却、半开熔断（等待后台探测恢复）或 RTT/抖动/滑窗丢包/突发限速劣化区间时，流量稳定走保活 H2
        if (IsInH3Cooldown || IsH3CircuitOpen || IsH3Degraded)
            return Http2Transport.Instance;

        return Http3Transport.Instance;
    }

    /// <summary>用于 P2C 延迟感知负载均衡的综合代价分（越低越优，综合纯 RTT、抖动、滑窗丢包与活跃并发）。</summary>
    public double ComputeRoutingScore(PeerTransportMode mode)
    {
        var transport = ChooseTransport(mode);
        var (rtt, jitter, lossRate, failures) = transport switch
        {
            Http3Transport => (EwmaH3RttMs, EwmaH3JitterMs, H3ProbeLossRate, Volatile.Read(ref _h3ConsecutiveFailures)),
            Http2Transport => (EwmaH2RttMs, EwmaH2JitterMs, H2ProbeLossRate, Volatile.Read(ref _h2ConsecutiveFailures))
        };

        if (double.IsNaN(rtt))
            rtt = !double.IsNaN(EwmaH2RttMs) ? EwmaH2RttMs : !double.IsNaN(EwmaH3RttMs) ? EwmaH3RttMs : 50.0;

        var concurrency = Math.Max(0, Volatile.Read(ref _activeConcurrency));
        var effectiveLatency = rtt + JitterWeight * jitter;
        var failurePenalty = failures > 0 ? failures * 200.0 : 0.0;
        var lossPenalty = lossRate * 300.0;
        return (effectiveLatency + failurePenalty + lossPenalty) * (1.0 + 0.15 * concurrency);
    }

    public void EnterRequest() => Interlocked.Increment(ref _activeConcurrency);

    public void ExitRequest()
    {
        while (true)
        {
            var cur = Volatile.Read(ref _activeConcurrency);
            if (cur <= 0) return;
            if (Interlocked.CompareExchange(ref _activeConcurrency, cur - 1, cur) == cur) return;
        }
    }

    /// <summary>
    ///     记录纯网络探测（/__fastgateway/peer/v1/ping）的 RTT 样本。
    ///     仅探针样本更新 EWMA RTT、抖动、滑窗成功率与 H3/H2 滞回切换状态，避免真实业务上游处理耗时（TTFB）污染传输层决策。
    /// </summary>
    public void RecordProbeOutcome(Version actualVersion, double rttMs)
    {
        Volatile.Write(ref _lastProbeUtcMs, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

        if (actualVersion.Major >= 3)
        {
            Interlocked.Exchange(ref _h3ConsecutiveFailures, 0);
            Volatile.Write(ref _h3CooldownUntilTicks, 0);
            PushProbeWindow(ref _h3ProbeWindowBits, ref _h3ProbeSamples, failed: false);
            UpdateRttAndJitter(ref _ewmaH3RttBits, ref _lastH3RttSampleBits, ref _ewmaH3JitterBits, rttMs);
        }
        else
        {
            Interlocked.Exchange(ref _h2ConsecutiveFailures, 0);
            PushProbeWindow(ref _h2ProbeWindowBits, ref _h2ProbeSamples, failed: false);
            UpdateRttAndJitter(ref _ewmaH2RttBits, ref _lastH2RttSampleBits, ref _ewmaH2JitterBits, rttMs);
        }

        EvaluateH3RttDegradation();
        EvaluateH3LossDegradation();
    }

    /// <summary>
    ///     记录小载荷突发吞吐探测（/__fastgateway/peer/v1/ping?bytes=32768）耗时，
    ///     识别运营商「UDP 小包低延迟但大流量限速」的 QoS 劣化。
    /// </summary>
    public void RecordBurstProbeOutcome(Version actualVersion, double elapsedMs)
    {
        if (actualVersion.Major >= 3)
            UpdateEwma(ref _ewmaH3BurstBits, elapsedMs, BurstEwmaAlpha);
        else
            UpdateEwma(ref _ewmaH2BurstBits, elapsedMs, BurstEwmaAlpha);

        EvaluateH3BurstDegradation();
    }

    /// <summary>
    ///     记录真实代理业务请求成功（仅维护请求计数与健康状态，不将上游业务 TTFB 混入网络 RTT）。
    /// </summary>
    public void RecordRequestSuccess(Version actualVersion)
    {
        var isH3 = actualVersion.Major >= 3;
        Interlocked.Increment(ref _totalRequests);
        if (isH3)
        {
            Interlocked.Increment(ref _http3Requests);
            Interlocked.Exchange(ref _h3ConsecutiveFailures, 0);
            Volatile.Write(ref _h3CooldownUntilTicks, 0);
        }
        else
        {
            Interlocked.Increment(ref _http2Requests);
            Interlocked.Exchange(ref _h2ConsecutiveFailures, 0);
        }
    }

    private void EvaluateH3RttDegradation()
    {
        var h3Rtt = EwmaH3RttMs;
        var h2Rtt = EwmaH2RttMs;
        if (double.IsNaN(h3Rtt) || double.IsNaN(h2Rtt))
            return;

        var h3Effective = h3Rtt + JitterWeight * EwmaH3JitterMs;
        var h2Effective = h2Rtt + JitterWeight * EwmaH2JitterMs;

        if (Volatile.Read(ref _h3DegradedByRtt) == 0)
        {
            if (h3Effective > h2Effective * H3DegradationRatio + H3DegradationBiasMs)
                Volatile.Write(ref _h3DegradedByRtt, 1);
        }
        else if (h3Effective <= h2Effective * H3RecoveryRatio + H3RecoveryBiasMs)
        {
            Volatile.Write(ref _h3DegradedByRtt, 0);
        }
    }

    private void EvaluateH3LossDegradation()
    {
        var h3Samples = Volatile.Read(ref _h3ProbeSamples);
        if (h3Samples < MinProbeSamplesForLossCheck)
            return;

        var h3Loss = H3ProbeLossRate;
        var h2Loss = H2ProbeLossRate;

        if (Volatile.Read(ref _h3DegradedByLoss) == 0)
        {
            if (h3Loss >= H3LossDegradationRate && h3Loss >= h2Loss + H3LossDeltaMargin)
                Volatile.Write(ref _h3DegradedByLoss, 1);
        }
        else if (h3Loss <= H3LossRecoveryRate || h3Loss <= h2Loss)
        {
            Volatile.Write(ref _h3DegradedByLoss, 0);
        }
    }

    private void EvaluateH3BurstDegradation()
    {
        var h3Burst = EwmaH3BurstMs;
        var h2Burst = EwmaH2BurstMs;
        if (double.IsNaN(h3Burst) || double.IsNaN(h2Burst))
            return;

        if (Volatile.Read(ref _h3DegradedByBurst) == 0)
        {
            if (h3Burst > h2Burst * H3BurstDegradationRatio + H3BurstDegradationBiasMs)
                Volatile.Write(ref _h3DegradedByBurst, 1);
        }
        else if (h3Burst <= h2Burst * H3BurstRecoveryRatio + H3BurstRecoveryBiasMs)
        {
            Volatile.Write(ref _h3DegradedByBurst, 0);
        }
    }

    public void RecordTransportFailure(bool wasHttp3, bool triggeredFallback = false, bool isProbe = false)
    {
        if (triggeredFallback)
            Interlocked.Increment(ref _fallbacks);

        if (wasHttp3)
        {
            var failures = Interlocked.Increment(ref _h3ConsecutiveFailures);
            if (failures >= H3FailureFallbackThreshold)
            {
                Volatile.Write(ref _h3CooldownUntilTicks, Environment.TickCount64 + H3CooldownMs);
            }

            if (isProbe)
            {
                PushProbeWindow(ref _h3ProbeWindowBits, ref _h3ProbeSamples, failed: true);
                EvaluateH3LossDegradation();
            }
        }
        else
        {
            Interlocked.Increment(ref _h2ConsecutiveFailures);
            if (isProbe)
            {
                PushProbeWindow(ref _h2ProbeWindowBits, ref _h2ProbeSamples, failed: true);
                EvaluateH3LossDegradation();
            }
        }
    }

    public void RecordRequestCompression(long rawBytes, long compressedBytes)
    {
        if (rawBytes > 0) Interlocked.Add(ref _reqBytesIn, rawBytes);
        if (compressedBytes > 0) Interlocked.Add(ref _reqBytesOut, compressedBytes);
    }

    public void RecordResponseCompression(long rawBytes, long compressedBytes)
    {
        if (rawBytes > 0) Interlocked.Add(ref _respBytesIn, rawBytes);
        if (compressedBytes > 0) Interlocked.Add(ref _respBytesOut, compressedBytes);
    }

    public PeerEndpointMetricsDto ToDto()
    {
        var h3 = EwmaH3RttMs;
        var h2 = EwmaH2RttMs;
        var h3Reqs = Volatile.Read(ref _http3Requests);
        var h2Reqs = Volatile.Read(ref _http2Requests);
        string active;
        if (!SupportsHttps)
        {
            active = "HTTP/1.1";
        }
        else if (ChooseTransport(PeerTransportMode.Auto) is Http2Transport)
        {
            active = "HTTP/2";
        }
        else if (double.IsNaN(h3) && (!double.IsNaN(h2) || (h2Reqs > 0 && h3Reqs == 0)))
        {
            // 对端未协商出 H3（RequestVersionOrLower 实际走了 H2），如实展示真实传输层
            active = "HTTP/2";
        }
        else
        {
            active = "HTTP/3 (QUIC)";
        }

        return new PeerEndpointMetricsDto
        {
            Endpoint = Endpoint,
            ActiveTransport = active,
            Http3RttMs = double.IsNaN(h3) ? null : Math.Round(h3, 2),
            Http2RttMs = double.IsNaN(h2) ? null : Math.Round(h2, 2),
            TotalRequests = Volatile.Read(ref _totalRequests),
            Http3Requests = h3Reqs,
            Http2Requests = h2Reqs,
            Fallbacks = Volatile.Read(ref _fallbacks),
            CompressedRequestBytesIn = Volatile.Read(ref _reqBytesIn),
            CompressedRequestBytesOut = Volatile.Read(ref _reqBytesOut),
            CompressedResponseBytesIn = Volatile.Read(ref _respBytesIn),
            CompressedResponseBytesOut = Volatile.Read(ref _respBytesOut),
            LastProbeUtcMs = Volatile.Read(ref _lastProbeUtcMs),
            Healthy = IsHealthy
        };
    }

    private static void UpdateRttAndJitter(
        ref long ewmaBits,
        ref long lastSampleBits,
        ref long jitterBits,
        double sampleMs)
    {
        var clamped = Math.Clamp(sampleMs, 0.05, 60_000.0);
        var prevSampleBits = Interlocked.Exchange(ref lastSampleBits, BitConverter.DoubleToInt64Bits(clamped));
        var prevSample = BitConverter.Int64BitsToDouble(prevSampleBits);
        if (!double.IsNaN(prevSample))
        {
            var diff = Math.Abs(clamped - prevSample);
            UpdateEwma(ref jitterBits, diff, JitterAlpha);
        }

        UpdateEwma(ref ewmaBits, clamped, EwmaAlpha);
    }

    private static void UpdateEwma(ref long targetBits, double sampleMs, double alpha = EwmaAlpha)
    {
        var clamped = Math.Clamp(sampleMs, 0.0, 60_000.0);
        while (true)
        {
            var curBits = Volatile.Read(ref targetBits);
            var cur = BitConverter.Int64BitsToDouble(curBits);
            var next = double.IsNaN(cur) ? clamped : cur * (1.0 - alpha) + clamped * alpha;
            var nextBits = BitConverter.DoubleToInt64Bits(next);
            if (Interlocked.CompareExchange(ref targetBits, nextBits, curBits) == curBits)
                return;
        }
    }

    private static void PushProbeWindow(ref ulong windowBits, ref int sampleCount, bool failed)
    {
        var bit = failed ? 1UL : 0UL;
        while (true)
        {
            var cur = Volatile.Read(ref windowBits);
            var next = ((cur << 1) | bit) & ProbeWindowMask;
            if (Interlocked.CompareExchange(ref windowBits, next, cur) == cur)
                break;
        }

        while (true)
        {
            var cur = Volatile.Read(ref sampleCount);
            if (cur >= ProbeWindowSize) return;
            if (Interlocked.CompareExchange(ref sampleCount, cur + 1, cur) == cur)
                return;
        }
    }

    private static double ComputeLossRate(ulong windowBits, int samples)
    {
        if (samples <= 0) return 0.0;
        var effectiveSamples = Math.Min(samples, ProbeWindowSize);
        var failures = BitOperations.PopCount(windowBits & ProbeWindowMask);
        return (double)failures / effectiveSamples;
    }
}

/// <summary>
///     进程级 FG-Link 加速节点遥测注册表（供网关子应用转发器、后台预热探针与管理面板共享）。
/// </summary>
public static class PeerAccelerationTelemetry
{
    private static readonly ConcurrentDictionary<string, PeerEndpointState> States =
        new(StringComparer.OrdinalIgnoreCase);

    public static PeerEndpointState GetOrCreate(Uri uri)
    {
        var origin = NormalizeOrigin(uri);
        var isHttps = string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);
        return States.GetOrAdd(origin, static (key, https) => new PeerEndpointState(key, https), isHttps);
    }

    public static PeerEndpointState? TryGet(string address)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri)) return null;
        return States.GetValueOrDefault(NormalizeOrigin(uri));
    }

    public static List<PeerEndpointMetricsDto> GetSnapshot()
    {
        List<PeerEndpointMetricsDto> list = [with(capacity: States.Count)];
        foreach (var state in States.Values)
            list.Add(state.ToDto());
        list.Sort((a, b) => string.Compare(a.Endpoint, b.Endpoint, StringComparison.OrdinalIgnoreCase));
        return list;
    }

    public static void ResetForTesting() => States.Clear();

    public static string NormalizeOrigin(Uri uri)
    {
        return uri.IsDefaultPort
            ? $"{uri.Scheme.ToLowerInvariant()}://{uri.Host.ToLowerInvariant()}"
            : $"{uri.Scheme.ToLowerInvariant()}://{uri.Host.ToLowerInvariant()}:{uri.Port}";
    }
}
