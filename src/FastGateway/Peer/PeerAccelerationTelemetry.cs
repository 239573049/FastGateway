using System.Collections.Concurrent;
using System.Net;
using System.Net.Quic;
using Core.Entities;
using FastGateway.Dto;

namespace FastGateway.Peer;

/// <summary>
///     单台对端 FastGateway 节点的实时链路遥测与自适应传输协议状态机（无锁原子更新）。
///     追踪 HTTP/3 (QUIC) 与 HTTP/2 (KeepAlive TCP) 各自的 EWMA RTT、失败次数、活跃并发与压缩收益，
///     在 Auto 模式下实现滞回切换与自动探测恢复，避免运营商 UDP 限速导致劣化。
/// </summary>
public sealed class PeerEndpointState
{
    private const double EwmaAlpha = 0.25;
    private const int H3FailureFallbackThreshold = 3;
    private const long H3CooldownMs = 60_000;
    private const double H3DegradationRatio = 1.35;
    private const double H3DegradationBiasMs = 15.0;

    // C# 15 原生 Union：使用预分配单例表达当前选定传输层，编译期穷举且零堆分配
    public sealed class Http3Transport { public static readonly Http3Transport Instance = new(); }
    public sealed class Http2Transport { public static readonly Http2Transport Instance = new(); }
    public union SelectedTransport(Http3Transport, Http2Transport);

    private long _ewmaH3RttBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private long _ewmaH2RttBits = BitConverter.DoubleToInt64Bits(double.NaN);
    private int _h3ConsecutiveFailures;
    private int _h2ConsecutiveFailures;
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
    public int ActiveConcurrency => Volatile.Read(ref _activeConcurrency);
    public bool IsInH3Cooldown => Environment.TickCount64 < Volatile.Read(ref _h3CooldownUntilTicks);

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
        var now = Environment.TickCount64;
        if (now < Volatile.Read(ref _h3CooldownUntilTicks))
            return Http2Transport.Instance;

        var h3Rtt = EwmaH3RttMs;
        var h2Rtt = EwmaH2RttMs;

        // 当两者均有有效样本且 H3 明显慢于 H2（运营商 UDP 限速/高丢包）时自动退回保活 H2
        if (!double.IsNaN(h3Rtt) && !double.IsNaN(h2Rtt) &&
            h3Rtt > h2Rtt * H3DegradationRatio + H3DegradationBiasMs)
        {
            return Http2Transport.Instance;
        }

        return Http3Transport.Instance;
    }

    /// <summary>用于 P2C 延迟感知负载均衡的综合代价分（越低越优）。</summary>
    public double ComputeRoutingScore(PeerTransportMode mode)
    {
        var transport = ChooseTransport(mode);
        var rtt = transport switch
        {
            Http3Transport => EwmaH3RttMs,
            Http2Transport => EwmaH2RttMs
        };

        if (double.IsNaN(rtt))
            rtt = !double.IsNaN(EwmaH2RttMs) ? EwmaH2RttMs : !double.IsNaN(EwmaH3RttMs) ? EwmaH3RttMs : 50.0;

        var failures = transport switch
        {
            Http3Transport => Volatile.Read(ref _h3ConsecutiveFailures),
            Http2Transport => Volatile.Read(ref _h2ConsecutiveFailures)
        };

        var concurrency = Math.Max(0, Volatile.Read(ref _activeConcurrency));
        var failurePenalty = failures > 0 ? failures * 200.0 : 0.0;
        return (rtt + failurePenalty) * (1.0 + 0.15 * concurrency);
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

    public void RecordRequestOutcome(Version actualVersion, double elapsedMs, bool isProbe = false)
    {
        var isH3 = actualVersion.Major >= 3;
        if (!isProbe)
        {
            Interlocked.Increment(ref _totalRequests);
            if (isH3) Interlocked.Increment(ref _http3Requests);
            else Interlocked.Increment(ref _http2Requests);
        }
        else
        {
            Volatile.Write(ref _lastProbeUtcMs, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        }

        if (isH3)
        {
            Interlocked.Exchange(ref _h3ConsecutiveFailures, 0);
            Volatile.Write(ref _h3CooldownUntilTicks, 0);
            UpdateEwma(ref _ewmaH3RttBits, elapsedMs);
        }
        else
        {
            Interlocked.Exchange(ref _h2ConsecutiveFailures, 0);
            UpdateEwma(ref _ewmaH2RttBits, elapsedMs);
        }
    }

    public void RecordTransportFailure(bool wasHttp3, bool triggeredFallback = false)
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
        }
        else
        {
            Interlocked.Increment(ref _h2ConsecutiveFailures);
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

    private static void UpdateEwma(ref long targetBits, double sampleMs)
    {
        var clamped = Math.Clamp(sampleMs, 0.05, 60_000.0);
        while (true)
        {
            var curBits = Volatile.Read(ref targetBits);
            var cur = BitConverter.Int64BitsToDouble(curBits);
            var next = double.IsNaN(cur) ? clamped : cur * (1.0 - EwmaAlpha) + clamped * EwmaAlpha;
            var nextBits = BitConverter.DoubleToInt64Bits(next);
            if (Interlocked.CompareExchange(ref targetBits, nextBits, curBits) == curBits)
                return;
        }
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
