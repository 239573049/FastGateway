using Core.Entities;
using Yarp.ReverseProxy.LoadBalancing;
using Yarp.ReverseProxy.Model;

namespace FastGateway.Peer;

/// <summary>
///     FG-Link 延迟感知负载均衡策略（Power-of-Two-Choices + EWMA RTT + 活跃并发）。
///     当路由配置多个对端 FastGateway 节点时，实时避开跨洋拥塞或高抖动节点。
/// </summary>
public sealed class PeerLatencyLoadBalancingPolicy : ILoadBalancingPolicy
{
    public const string PolicyName = "PeerLatency";

    public string Name => PolicyName;

    public DestinationState? PickDestination(
        HttpContext context,
        ClusterState cluster,
        IReadOnlyList<DestinationState> availableDestinations)
    {
        var count = availableDestinations.Count;
        if (count == 0) return null;
        if (count == 1) return availableDestinations[0];

        var mode = PeerTransportMode.Auto;
        if (cluster.Model.Config.Metadata is not null &&
            cluster.Model.Config.Metadata.TryGetValue(PeerProtocol.TransportMetadataKey, out var raw) &&
            Enum.TryParse<PeerTransportMode>(raw, ignoreCase: true, out var parsed))
        {
            mode = parsed;
        }

        // 小集群（<= 4 节点）直接全量选最优；大集群采用 P2C（O(1) 避免惊群效应）
        if (count <= 4)
        {
            var best = availableDestinations[0];
            var bestScore = ScoreOf(best, mode);
            for (var i = 1; i < count; i++)
            {
                var candidate = availableDestinations[i];
                var score = ScoreOf(candidate, mode);
                if (score < bestScore)
                {
                    best = candidate;
                    bestScore = score;
                }
            }

            return best;
        }

        var idxA = Random.Shared.Next(count);
        var idxB = Random.Shared.Next(count - 1);
        if (idxB >= idxA) idxB++;

        var destA = availableDestinations[idxA];
        var destB = availableDestinations[idxB];
        return ScoreOf(destA, mode) <= ScoreOf(destB, mode) ? destA : destB;
    }

    private static double ScoreOf(DestinationState destination, PeerTransportMode mode)
    {
        var state = PeerAccelerationTelemetry.TryGet(destination.Model.Config.Address);
        if (state is null)
            return 50.0 * (1.0 + 0.15 * destination.ConcurrentRequestCount);

        return state.ComputeRoutingScore(mode);
    }
}
