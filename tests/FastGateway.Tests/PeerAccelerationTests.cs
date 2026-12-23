using System.ComponentModel.DataAnnotations;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Quic;
using System.Text;
using System.Text.Json;
using Core.Entities;
using Core.Entities.Core;
using FastGateway.Cluster;
using FastGateway.Dto;
using FastGateway.Infrastructure;
using FastGateway.Peer;
using FastGateway.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Primitives;
using Xunit;
using Yarp.ReverseProxy.Configuration;
using Yarp.ReverseProxy.Forwarder;
using Yarp.ReverseProxy.LoadBalancing;
using Yarp.ReverseProxy.Model;
using Yarp.ReverseProxy.Transforms;

namespace FastGateway.Tests;

public sealed class PeerAccelerationTests
{
    private const string TestSecret = "fgp_test_shared_secret_0123456789abcdef";

    [Fact]
    public void PeerProtocol_SignAndVerify_SucceedsAndZeroAllocatesOnVerify()
    {
        var key = Encoding.UTF8.GetBytes(TestSecret);
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        const PeerFlags flags = PeerFlags.BypassMiddlewares | PeerFlags.AcceptResponseBrotli | PeerFlags.PreserveOriginalHost;

        var auth = PeerProtocol.SignRequest(key, now, hop: 1, flags, "203.0.113.10", "App.Example.COM", "POST", "/api/v1/chat");

        // 预热 JIT
        Assert.True(PeerProtocol.VerifyRequest(key, auth, now, 1, flags, "203.0.113.10", "app.example.com", "POST", "/api/v1/chat"));

        // 热路径验签应为严格 0 字节堆分配
        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 500; i++)
        {
            Assert.True(PeerProtocol.VerifyRequest(key, auth, now, 1, flags, "203.0.113.10", "app.example.com", "POST", "/api/v1/chat"));
        }

        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.Equal(0, allocated);
    }

    [Fact]
    public void PeerProtocol_VerifyRequest_RejectsTamperingWrongKeyAndExpiredTimestamp()
    {
        var key = Encoding.UTF8.GetBytes(TestSecret);
        var otherKey = Encoding.UTF8.GetBytes("fgp_wrong_secret_0123456789abcdef");
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        const PeerFlags flags = PeerFlags.BypassMiddlewares;

        var auth = PeerProtocol.SignRequest(key, now, 1, flags, "203.0.113.10", "app.example.com", "GET", "/hello");

        Assert.False(PeerProtocol.VerifyRequest(otherKey, auth, now, 1, flags, "203.0.113.10", "app.example.com", "GET", "/hello"));
        Assert.False(PeerProtocol.VerifyRequest(key, auth, now + 120, 1, flags, "203.0.113.10", "app.example.com", "GET", "/hello"));
        Assert.False(PeerProtocol.VerifyRequest(key, auth, now, 2, flags, "203.0.113.10", "app.example.com", "GET", "/hello"));
        Assert.False(PeerProtocol.VerifyRequest(key, auth, now, 1, PeerFlags.None, "203.0.113.10", "app.example.com", "GET", "/hello"));
        Assert.False(PeerProtocol.VerifyRequest(key, auth, now, 1, flags, "203.0.113.11", "app.example.com", "GET", "/hello"));
        Assert.False(PeerProtocol.VerifyRequest(key, auth, now, 1, flags, "203.0.113.10", "evil.example.com", "GET", "/hello"));
        Assert.False(PeerProtocol.VerifyRequest(key, auth, now, 1, flags, "203.0.113.10", "app.example.com", "POST", "/hello"));
        Assert.False(PeerProtocol.VerifyRequest(key, auth, now, 1, flags, "203.0.113.10", "app.example.com", "GET", "/other"));
        Assert.False(PeerProtocol.VerifyRequest(key, "malformed-token", now, 1, flags, "203.0.113.10", "app.example.com", "GET", "/hello"));
    }

    [Fact]
    public void PeerAccelerationValidator_NormalizesAndRejectsInvalidSecret()
    {
        var validDomain = new DomainName
        {
            Id = "d1",
            Path = "/",
            ServerId = "s1",
            ServiceType = ServiceType.Service,
            Service = "https://us.example.com",
            PeerAcceleration = new PeerAccelerationConfig
            {
                Enable = true,
                Secret = "  " + TestSecret + "  ",
                WarmConnections = 99
            }
        };

        PeerAccelerationValidator.Normalize(validDomain);
        Assert.Equal(TestSecret, validDomain.PeerAcceleration.Secret);
        Assert.Equal(PeerAccelerationValidator.MaxWarmConnections, validDomain.PeerAcceleration.WarmConnections);

        var shortSecretDomain = new DomainName
        {
            Id = "d2",
            Path = "/",
            ServerId = "s1",
            ServiceType = ServiceType.Service,
            Service = "https://us.example.com",
            PeerAcceleration = new PeerAccelerationConfig
            {
                Enable = true,
                Secret = "too-short"
            }
        };
        Assert.Throws<ValidationException>(() => PeerAccelerationValidator.Normalize(shortSecretDomain));

        var staticDomain = new DomainName
        {
            Id = "d3",
            Path = "/",
            ServerId = "s1",
            ServiceType = ServiceType.StaticFile,
            Root = "/var/www",
            PeerAcceleration = new PeerAccelerationConfig { Enable = true }
        };
        PeerAccelerationValidator.Normalize(staticDomain);
        Assert.False(staticDomain.PeerAcceleration.Enable);
    }

    [Fact]
    public void PeerAccelerationConfig_RoundTripsInJsonAndClusterMessagePack()
    {
        var config = new GatewayConfig();
        config.DomainNames.Add(new DomainName
        {
            Id = "r-peer",
            ServerId = "s1",
            Path = "/",
            Domains = ["app.example.com"],
            ServiceType = ServiceType.Service,
            Service = "https://us-node.example.com",
            Enable = true,
            PeerAcceleration = new PeerAccelerationConfig
            {
                Enable = true,
                Secret = TestSecret,
                Transport = PeerTransportMode.Auto,
                Compression = PeerCompressionMode.BrotliFastest,
                BypassPeerMiddlewares = true,
                WarmConnections = 4,
                PreserveOriginalHost = true
            }
        });

        var json = JsonSerializer.Serialize(config, ConfigJsonContext.Default.GatewayConfig);
        var fromJson = JsonSerializer.Deserialize(json, ConfigJsonContext.Default.GatewayConfig)!;
        var peerJson = Assert.Single(fromJson.DomainNames).PeerAcceleration!;
        Assert.True(peerJson.Enable);
        Assert.Equal(TestSecret, peerJson.Secret);
        Assert.Equal(PeerCompressionMode.BrotliFastest, peerJson.Compression);
        Assert.Equal(4, peerJson.WarmConnections);

        var frame = ClusterProtocol.Encode(new ClusterMessage
        {
            Type = ClusterMessage.TypeConfig,
            Config = new ClusterConfigPayload { Config = config }
        });
        using var ms = new MemoryStream();
        ms.Write(frame);
        var fromCluster = ClusterProtocol.Decode(ms)!.Config!.Config;
        var peerCluster = Assert.Single(fromCluster.DomainNames).PeerAcceleration!;
        Assert.True(peerCluster.Enable);
        Assert.Equal(TestSecret, peerCluster.Secret);
        Assert.Equal(4, peerCluster.WarmConnections);
    }

    [Fact]
    public void PeerEndpointState_AdaptiveTransportSwitchesOnDegradationAndFailures()
    {
        var httpState = new PeerEndpointState("http://us-plain.example.com", supportsHttps: false);
        Assert.IsType<PeerEndpointState.Http2Transport>(httpState.ChooseTransport(PeerTransportMode.Auto).Value);
        Assert.Equal("HTTP/1.1", httpState.ToDto().ActiveTransport);

        var httpsState = new PeerEndpointState("https://us-edge.example.com", supportsHttps: true);
        Assert.IsType<PeerEndpointState.Http2Transport>(httpsState.ChooseTransport(PeerTransportMode.Http2KeepAlive).Value);

        // 对端仅响应 HTTP/2 时，遥测应如实展示 HTTP/2 而非误报 HTTP/3
        var h2OnlyHttps = new PeerEndpointState("https://us-h2-only.example.com", supportsHttps: true);
        h2OnlyHttps.RecordRequestSuccess(HttpVersion.Version20);
        Assert.Equal("HTTP/2", h2OnlyHttps.ToDto().ActiveTransport);
        Assert.Null(h2OnlyHttps.ToDto().Http2RttMs);

        if (QuicConnection.IsSupported)
        {
            // 初始默认优先 HTTP/3
            Assert.IsType<PeerEndpointState.Http3Transport>(httpsState.ChooseTransport(PeerTransportMode.Auto).Value);

            // 真实业务请求成功不应污染纯网络 RTT 样本，也不应触发误降级
            httpsState.RecordProbeOutcome(HttpVersion.Version20, 140);
            httpsState.RecordProbeOutcome(HttpVersion.Version30, 145);
            for (var i = 0; i < 10; i++)
                httpsState.RecordRequestSuccess(HttpVersion.Version30);
            Assert.Equal(145, httpsState.EwmaH3RttMs);
            Assert.Equal(10, httpsState.ToDto().Http3Requests);
            Assert.IsType<PeerEndpointState.Http3Transport>(httpsState.ChooseTransport(PeerTransportMode.Auto).Value);

            // H3 纯探针延迟显著劣化（EWMA 超过 140 * 1.35 + 15 = 204ms）时自动切保活 H2
            for (var i = 0; i < 6; i++)
                httpsState.RecordProbeOutcome(HttpVersion.Version30, 280);
            Assert.True(httpsState.IsH3DegradedByRtt);
            Assert.IsType<PeerEndpointState.Http2Transport>(httpsState.ChooseTransport(PeerTransportMode.Auto).Value);

            // 滞回区间内（高于恢复阈值 140 * 1.15 + 5 = 166ms 但低于劣化阈值 204ms）保持 H2，避免临界抖动乒乓
            while (httpsState.EwmaH3RttMs > 190)
                httpsState.RecordProbeOutcome(HttpVersion.Version30, 175);
            Assert.True(httpsState.EwmaH3RttMs > 166 && httpsState.EwmaH3RttMs < 204);
            Assert.True(httpsState.IsH3DegradedByRtt);
            Assert.IsType<PeerEndpointState.Http2Transport>(httpsState.ChooseTransport(PeerTransportMode.Auto).Value);

            // H3 稳定恢复到恢复阈值以下时重新切回 HTTP/3
            for (var i = 0; i < 8; i++)
                httpsState.RecordProbeOutcome(HttpVersion.Version30, 130);
            Assert.False(httpsState.IsH3DegradedByRtt);
            Assert.IsType<PeerEndpointState.Http3Transport>(httpsState.ChooseTransport(PeerTransportMode.Auto).Value);
            Assert.Equal("HTTP/3 (QUIC)", httpsState.ToDto().ActiveTransport);

            // H3 连续失败 3 次进入冷却与熔断回退 H2
            httpsState.RecordTransportFailure(wasHttp3: true);
            httpsState.RecordTransportFailure(wasHttp3: true);
            httpsState.RecordTransportFailure(wasHttp3: true, triggeredFallback: true);
            Assert.True(httpsState.IsInH3Cooldown);
            Assert.True(httpsState.IsH3CircuitOpen);
            Assert.IsType<PeerEndpointState.Http2Transport>(httpsState.ChooseTransport(PeerTransportMode.Auto).Value);

            // 探测恢复成功后解除冷却与熔断
            httpsState.RecordProbeOutcome(HttpVersion.Version30, 125);
            Assert.False(httpsState.IsInH3Cooldown);
            Assert.False(httpsState.IsH3CircuitOpen);
            Assert.IsType<PeerEndpointState.Http3Transport>(httpsState.ChooseTransport(PeerTransportMode.Auto).Value);
        }
    }

    [Fact]
    public void PeerEndpointState_DetectsJitterIntermittentLossAndBurstThrottling()
    {
        if (!QuicConnection.IsSupported)
            return;

        // 1. 剧烈抖动（平均 RTT 相近但 80ms <-> 260ms 抖动）应触发降级，稳定后恢复
        var jitterState = new PeerEndpointState("https://us-jitter.example.com", supportsHttps: true);
        for (var i = 0; i < 6; i++)
            jitterState.RecordProbeOutcome(HttpVersion.Version20, 150);
        for (var i = 0; i < 8; i++)
            jitterState.RecordProbeOutcome(HttpVersion.Version30, i % 2 == 0 ? 80 : 260);
        Assert.True(jitterState.EwmaH3JitterMs > 100);
        Assert.True(jitterState.IsH3DegradedByRtt);
        Assert.IsType<PeerEndpointState.Http2Transport>(jitterState.ChooseTransport(PeerTransportMode.Auto).Value);

        for (var i = 0; i < 16; i++)
            jitterState.RecordProbeOutcome(HttpVersion.Version30, 145);
        Assert.False(jitterState.IsH3DegradedByRtt);
        Assert.IsType<PeerEndpointState.Http3Transport>(jitterState.ChooseTransport(PeerTransportMode.Auto).Value);

        // 2. 间歇性 20% 探针丢包（未达连续 3 次失败）也应通过滑窗丢包率降级 H2，恢复后切回 H3
        var lossState = new PeerEndpointState("https://us-loss.example.com", supportsHttps: true);
        for (var i = 0; i < 6; i++)
            lossState.RecordProbeOutcome(HttpVersion.Version20, 140);
        lossState.RecordProbeOutcome(HttpVersion.Version30, 140);
        lossState.RecordTransportFailure(wasHttp3: true, isProbe: true);
        lossState.RecordProbeOutcome(HttpVersion.Version30, 140);
        lossState.RecordProbeOutcome(HttpVersion.Version30, 140);
        lossState.RecordTransportFailure(wasHttp3: true, isProbe: true);
        lossState.RecordProbeOutcome(HttpVersion.Version30, 140);
        Assert.False(lossState.IsH3CircuitOpen);
        Assert.True(lossState.H3ProbeLossRate >= 0.20);
        Assert.True(lossState.IsH3DegradedByLoss);
        Assert.IsType<PeerEndpointState.Http2Transport>(lossState.ChooseTransport(PeerTransportMode.Auto).Value);

        for (var i = 0; i < 9; i++)
            lossState.RecordProbeOutcome(HttpVersion.Version30, 140);
        Assert.True(lossState.H3ProbeLossRate <= 0.10);
        Assert.False(lossState.IsH3DegradedByLoss);
        Assert.IsType<PeerEndpointState.Http3Transport>(lossState.ChooseTransport(PeerTransportMode.Auto).Value);

        // 3. 小包 RTT 相同但 32KB 突发测速被运营商 UDP 限速时降级 H2，突发恢复后切回 H3
        var burstState = new PeerEndpointState("https://us-burst.example.com", supportsHttps: true);
        burstState.RecordProbeOutcome(HttpVersion.Version20, 140);
        burstState.RecordProbeOutcome(HttpVersion.Version30, 140);
        burstState.RecordBurstProbeOutcome(HttpVersion.Version20, 160);
        burstState.RecordBurstProbeOutcome(HttpVersion.Version30, 420);
        Assert.True(burstState.IsH3DegradedByBurst);
        Assert.IsType<PeerEndpointState.Http2Transport>(burstState.ChooseTransport(PeerTransportMode.Auto).Value);

        for (var i = 0; i < 6; i++)
            burstState.RecordBurstProbeOutcome(HttpVersion.Version30, 165);
        Assert.False(burstState.IsH3DegradedByBurst);
        Assert.IsType<PeerEndpointState.Http3Transport>(burstState.ChooseTransport(PeerTransportMode.Auto).Value);
    }

    [Fact]
    public async Task PeerTransportInvoker_PostFallbackBeforeBodyReadExactH3AndMultiLaneH2RoundRobin()
    {
        if (!QuicConnection.IsSupported)
            return;

        var ct = TestContext.Current.CancellationToken;
        PeerAccelerationTelemetry.ResetForTesting();
        var endpoint = new Uri("https://us-fallback-test.example.com/v1/chat/completions");
        var state = PeerAccelerationTelemetry.GetOrCreate(endpoint);

        // 先通过探针确认对端支持 H3：出站 H3 应自动升级为 RequestVersionExact 避开 Alt-Svc 静默降级
        state.RecordProbeOutcome(HttpVersion.Version20, 140);
        state.RecordProbeOutcome(HttpVersion.Version30, 135);
        Assert.True(state.HasConfirmedHttp3);

        HttpVersionPolicy? seenH3Policy = null;
        var h3FailBeforeRead = true;
        var h3Handler = new DelegateHttpMessageHandler(async (req, token) =>
        {
            seenH3Policy = req.VersionPolicy;
            if (h3FailBeforeRead)
                throw new HttpRequestException("simulated QUIC handshake failure");

            // 模拟建连已成功并已消费部分/全部请求体后中途断开：此时不可重复回退非幂等 POST
            if (req.Content is not null)
                _ = await req.Content.ReadAsByteArrayAsync(token);
            throw new HttpRequestException("simulated mid-stream H3 disconnect");
        });

        var laneHits = new int[3];
        var h2Handlers = Enumerable.Range(0, 3).Select(idx => new DelegateHttpMessageHandler(async (req, token) =>
        {
            Interlocked.Increment(ref laneHits[idx]);
            var body = req.Content is not null ? await req.Content.ReadAsStringAsync(token) : string.Empty;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Version = HttpVersion.Version20,
                Content = new StringContent($"lane={idx};body={body}", Encoding.UTF8, "text/plain")
            };
        })).ToArray<HttpMessageHandler>();

        using var invoker = PeerForwarderHttpClientFactory.CreateInvokerForTesting(h3Handler, h2Handlers, PeerTransportMode.Auto);

        // 场景 1：POST 在 QUIC 建连前失败（请求体 0 字节消费）→ 应 100% 安全回退 H2 且完整送达 POST Body
        using (var postReq = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = new StringContent("{\"model\":\"gpt\"}", Encoding.UTF8, "application/json")
        })
        {
            using var resp = await invoker.SendAsync(postReq, ct);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            Assert.Equal(HttpVersionPolicy.RequestVersionExact, seenH3Policy);
            var text = await resp.Content.ReadAsStringAsync(ct);
            Assert.Contains("body={\"model\":\"gpt\"}", text);
        }
        Assert.Equal(1, state.ToDto().Fallbacks);

        // 场景 2：POST 在请求体已开始消费后断连 → 严禁回退重放，必须直接抛出异常
        h3FailBeforeRead = false;
        using (var postReq2 = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = new StringContent("{\"non_idempotent\":true}", Encoding.UTF8, "application/json")
        })
        {
            await Assert.ThrowsAsync<HttpRequestException>(() => invoker.SendAsync(postReq2, ct));
        }

        // 场景 3：H2 模式下多分片轮询，所有 3 条物理分片均应均匀分担请求
        using var h2OnlyInvoker = PeerForwarderHttpClientFactory.CreateInvokerForTesting(
            h3Handler,
            h2Handlers,
            PeerTransportMode.Http2KeepAlive);
        Array.Clear(laneHits);
        for (var i = 0; i < 6; i++)
        {
            using var getReq = new HttpRequestMessage(HttpMethod.Get, endpoint);
            using var resp = await h2OnlyInvoker.SendAsync(getReq, ct);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }

        Assert.All(laneHits, hits => Assert.Equal(2, hits));
    }

    [Fact]
    public void PeerTransformConfigurator_AcceptsBrotli_HandlesQZeroAndExactTokens()
    {
        Assert.True(PeerTransformConfigurator.AcceptsBrotli(new StringValues("br")));
        Assert.True(PeerTransformConfigurator.AcceptsBrotli(new StringValues("gzip, deflate, br")));
        Assert.True(PeerTransformConfigurator.AcceptsBrotli(new StringValues("gzip, BR;q=0.8")));
        Assert.True(PeerTransformConfigurator.AcceptsBrotli(new StringValues(["gzip", "br;q=1.0"])));

        Assert.False(PeerTransformConfigurator.AcceptsBrotli(new StringValues("br;q=0")));
        Assert.False(PeerTransformConfigurator.AcceptsBrotli(new StringValues("gzip, br;q=0.0")));
        Assert.False(PeerTransformConfigurator.AcceptsBrotli(new StringValues("gzip, br; q=0.000")));
        Assert.False(PeerTransformConfigurator.AcceptsBrotli(new StringValues("x-br, abracadabra")));
        Assert.False(PeerTransformConfigurator.AcceptsBrotli(StringValues.Empty));
    }

    [Fact]
    public void PeerCompression_ShouldCompressResponse_SkipsHeadPartialAndHonorsForceMode()
    {
        var headCtx = new DefaultHttpContext();
        headCtx.Request.Method = HttpMethods.Head;
        headCtx.Response.StatusCode = StatusCodes.Status200OK;
        headCtx.Response.ContentType = "application/json";
        Assert.False(PeerCompression.ShouldCompressResponse(headCtx.Request, headCtx.Response, PeerCompressionMode.Auto));

        var partialCtx = new DefaultHttpContext();
        partialCtx.Request.Method = HttpMethods.Get;
        partialCtx.Response.StatusCode = StatusCodes.Status206PartialContent;
        partialCtx.Response.ContentType = "text/plain";
        partialCtx.Response.Headers["Content-Range"] = "bytes 0-1023/4096";
        Assert.False(PeerCompression.ShouldCompressResponse(partialCtx.Request, partialCtx.Response, PeerCompressionMode.BrotliFastest));

        var binCtx = new DefaultHttpContext();
        binCtx.Request.Method = HttpMethods.Get;
        binCtx.Response.StatusCode = StatusCodes.Status200OK;
        binCtx.Response.ContentType = "application/octet-stream";
        Assert.False(PeerCompression.ShouldCompressResponse(binCtx.Request, binCtx.Response, PeerCompressionMode.Auto));
        Assert.True(PeerCompression.ShouldCompressResponse(binCtx.Request, binCtx.Response, PeerCompressionMode.BrotliFastest));

        var imgCtx = new DefaultHttpContext();
        imgCtx.Request.Method = HttpMethods.Get;
        imgCtx.Response.StatusCode = StatusCodes.Status200OK;
        imgCtx.Response.ContentType = "image/png";
        Assert.False(PeerCompression.ShouldCompressResponse(imgCtx.Request, imgCtx.Response, PeerCompressionMode.BrotliFastest));
    }

    [Fact]
    public async Task PeerLatencyLoadBalancingPolicy_PicksLowestLatencyNode()
    {
        PeerAccelerationTelemetry.ResetForTesting();
        var fastUri = new Uri("https://us-fast.example.com");
        var slowUri = new Uri("https://us-slow.example.com");

        PeerAccelerationTelemetry.GetOrCreate(fastUri).RecordProbeOutcome(HttpVersion.Version20, 135);
        PeerAccelerationTelemetry.GetOrCreate(slowUri).RecordProbeOutcome(HttpVersion.Version20, 320);

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddSingleton<ILoadBalancingPolicy, PeerLatencyLoadBalancingPolicy>();
        builder.Services.AddReverseProxy().LoadFromMemory(
            [
                new RouteConfig
                {
                    RouteId = "r1",
                    ClusterId = "c1",
                    Match = new RouteMatch { Path = "/{**catch-all}" }
                }
            ],
            [
                new ClusterConfig
                {
                    ClusterId = "c1",
                    LoadBalancingPolicy = PeerLatencyLoadBalancingPolicy.PolicyName,
                    Destinations = new Dictionary<string, DestinationConfig>
                    {
                        ["slow"] = new() { Address = slowUri.ToString() },
                        ["fast"] = new() { Address = fastUri.ToString() }
                    },
                    Metadata = new Dictionary<string, string>
                    {
                        [PeerProtocol.TransportMetadataKey] = PeerTransportMode.Http2KeepAlive.ToString()
                    }
                }
            ]);

        await using var app = builder.Build();
        app.MapReverseProxy();
        await app.StartAsync(TestContext.Current.CancellationToken);
        var lookup = app.Services.GetRequiredService<Yarp.ReverseProxy.IProxyStateLookup>();
        Assert.True(lookup.TryGetCluster("c1", out var cluster));
        Assert.NotNull(cluster);

        var policy = new PeerLatencyLoadBalancingPolicy();
        var picked = policy.PickDestination(new DefaultHttpContext(), cluster!, cluster!.DestinationsState.AvailableDestinations);
        Assert.NotNull(picked);
        Assert.Equal("fast", picked!.DestinationId);
    }

    [Fact]
    public async Task EndToEnd_HkEdgeToUsOrigin_CompressesBypassesRestoresIpStreamsSseAndBlocksSpoofing()
    {
        var ct = TestContext.Current.CancellationToken;
        PeerAccelerationTelemetry.ResetForTesting();
        PeerAccelerationStore.SetRuntimeSecretForTesting(TestSecret);

        // 1. 启动真实源站业务服务（Origin）
        var originApp = await StartOriginServerAsync(ct);
        var originUrl = GetAddress(originApp);

        // 2. 启动美国 FastGateway 节点（挂黑名单拦截 127.0.0.1，仅合法 FG-Link 可旁路；含入站加速中间件 + YARP）
        var usApp = await StartUsGatewayAsync(originUrl, ct);
        var usUrl = GetAddress(usApp);

        // 3. 启动香港 FastGateway 边缘加速节点（开启 FG-Link Auto + 双向压缩 + 旁路 + 透传 Host）
        var hkApp = await StartHkGatewayAsync(usUrl, ct);
        var hkUrl = GetAddress(hkApp);

        try
        {
            using var rawHandler = new SocketsHttpHandler { AutomaticDecompression = DecompressionMethods.None };
            using var hkClient = new HttpClient(rawHandler) { BaseAddress = new Uri(hkUrl) };
            using var usDirectClient = new HttpClient(rawHandler) { BaseAddress = new Uri(usUrl) };

            // 场景 A：大 JSON POST，客户端不支持 br（香港压缩请求体 → 美国解压转发源站 → 美国压缩响应体 → 香港透明解压还原）
            var payload = JsonSerializer.Serialize(new
            {
                prompt = string.Concat(Enumerable.Repeat("fastgateway-hk-to-us-acceleration-", 60))
            });
            using (var req = new HttpRequestMessage(HttpMethod.Post, "/api/echo"))
            {
                req.Headers.Host = "app.example.com";
                req.Headers.TryAddWithoutValidation("X-Forwarded-For", "203.0.113.77");
                req.Headers.TryAddWithoutValidation("Accept-Encoding", "gzip, br;q=0");
                req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

                using var resp = await hkClient.SendAsync(req, ct);
                if (resp.StatusCode != HttpStatusCode.OK)
                {
                    var errBody = await resp.Content.ReadAsStringAsync(ct);
                    Assert.Fail($"Expected 200 OK, got {(int)resp.StatusCode} {resp.StatusCode}: {errBody}");
                }
                Assert.False(resp.Headers.Contains(PeerProtocol.ResponseEncodingHeader));
                Assert.Empty(resp.Content.Headers.ContentEncoding);

                var bodyText = await resp.Content.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(bodyText);
                Assert.Equal("203.0.113.77", doc.RootElement.GetProperty("xff").GetString());
                Assert.Equal("app.example.com", doc.RootElement.GetProperty("host").GetString());
                Assert.Equal(payload.Length, doc.RootElement.GetProperty("receivedLength").GetInt32());
                Assert.False(doc.RootElement.GetProperty("leakedPeerHeader").GetBoolean());
                Assert.True(doc.RootElement.GetProperty("pad").GetString()!.Length >= 2000);
            }

            // 场景 B：客户端声明 Accept-Encoding: br → 香港零解压直接透传 br 响应并附加 Vary: Accept-Encoding
            using (var req = new HttpRequestMessage(HttpMethod.Post, "/api/echo"))
            {
                req.Headers.Host = "app.example.com";
                req.Headers.TryAddWithoutValidation("X-Forwarded-For", "203.0.113.88");
                req.Headers.AcceptEncoding.ParseAdd("br");
                req.Content = new StringContent(payload, Encoding.UTF8, "application/json");

                using var resp = await hkClient.SendAsync(req, ct);
                if (resp.StatusCode != HttpStatusCode.OK)
                {
                    var errBody = await resp.Content.ReadAsStringAsync(ct);
                    Assert.Fail($"Expected 200 OK, got {(int)resp.StatusCode} {resp.StatusCode}: {errBody}");
                }
                Assert.False(resp.Headers.Contains(PeerProtocol.ResponseEncodingHeader));
                Assert.Contains("br", resp.Content.Headers.ContentEncoding);
                Assert.Contains("Accept-Encoding", resp.Headers.Vary);

                await using var compressedStream = await resp.Content.ReadAsStreamAsync(ct);
                await using var br = new BrotliStream(compressedStream, CompressionMode.Decompress);
                using var reader = new StreamReader(br, Encoding.UTF8);
                var decompressed = await reader.ReadToEndAsync(ct);
                using var doc = JsonDocument.Parse(decompressed);
                Assert.Equal("203.0.113.88", doc.RootElement.GetProperty("xff").GetString());
                Assert.Equal(payload.Length, doc.RootElement.GetProperty("receivedLength").GetInt32());
            }

            // 场景 C：SSE 流式响应必须零缓冲透传，绝不压缩
            using (var req = new HttpRequestMessage(HttpMethod.Get, "/api/sse"))
            {
                req.Headers.Host = "app.example.com";
                req.Headers.AcceptEncoding.ParseAdd("br");
                using var resp = await hkClient.SendAsync(req, ct);
                if (resp.StatusCode != HttpStatusCode.OK)
                {
                    var errBody = await resp.Content.ReadAsStringAsync(ct);
                    Assert.Fail($"Expected 200 OK, got {(int)resp.StatusCode} {resp.StatusCode}: {errBody}");
                }
                Assert.Equal("text/event-stream", resp.Content.Headers.ContentType?.MediaType);
                Assert.Empty(resp.Content.Headers.ContentEncoding);
                var sse = await resp.Content.ReadAsStringAsync(ct);
                Assert.Contains("data: chunk-1", sse);
                Assert.Contains("data: chunk-2", sse);
            }

            // 场景 D：二进制流与 HEAD 请求不压缩直通
            using (var req = new HttpRequestMessage(HttpMethod.Get, "/api/binary"))
            {
                req.Headers.Host = "app.example.com";
                req.Headers.AcceptEncoding.ParseAdd("br");
                using var resp = await hkClient.SendAsync(req, ct);
                if (resp.StatusCode != HttpStatusCode.OK)
                {
                    var errBody = await resp.Content.ReadAsStringAsync(ct);
                    Assert.Fail($"Expected 200 OK, got {(int)resp.StatusCode} {resp.StatusCode}: {errBody}");
                }
                Assert.Empty(resp.Content.Headers.ContentEncoding);
                var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
                Assert.Equal(2048, bytes.Length);
            }

            using (var headReq = new HttpRequestMessage(HttpMethod.Head, "/api/head"))
            {
                headReq.Headers.Host = "app.example.com";
                headReq.Headers.AcceptEncoding.ParseAdd("br");
                using var resp = await hkClient.SendAsync(headReq, ct);
                Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                Assert.Empty(resp.Content.Headers.ContentEncoding);
                Assert.Empty(await resp.Content.ReadAsByteArrayAsync(ct));
            }

            // 场景 E：伪造 FG-Link 头部直连美国节点必须验签失败、剥离伪造头并被美国黑名单拦截 (403)
            using (var forged = new HttpRequestMessage(HttpMethod.Get, "/api/binary"))
            {
                forged.Headers.Host = "app.example.com";
                forged.Headers.TryAddWithoutValidation(PeerProtocol.ProtoHeader, PeerProtocol.ProtocolVersion);
                forged.Headers.TryAddWithoutValidation(PeerProtocol.HopHeader, "1");
                forged.Headers.TryAddWithoutValidation(PeerProtocol.FlagsHeader, PeerProtocol.FormatFlags(PeerFlags.BypassMiddlewares));
                forged.Headers.TryAddWithoutValidation(PeerProtocol.ClientIpHeader, "8.8.8.8");
                forged.Headers.TryAddWithoutValidation(PeerProtocol.AuthHeader, "9999999999.forgedsignature");

                using var resp = await usDirectClient.SendAsync(forged, ct);
                Assert.Equal(HttpStatusCode.Forbidden, resp.StatusCode);
            }

            // 场景 F：超过最大跳数的合法签名请求触发防环保护 (508 Loop Detected)
            using (var looped = new HttpRequestMessage(HttpMethod.Get, "/api/binary"))
            {
                var key = Encoding.UTF8.GetBytes(TestSecret);
                var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                var hop = PeerProtocol.MaxHops + 1;
                var auth = PeerProtocol.SignRequest(key, now, hop, PeerFlags.BypassMiddlewares, "203.0.113.1",
                    "app.example.com", "GET", "/api/binary");

                looped.Headers.Host = "app.example.com";
                looped.Headers.TryAddWithoutValidation(PeerProtocol.ProtoHeader, PeerProtocol.ProtocolVersion);
                looped.Headers.TryAddWithoutValidation(PeerProtocol.HopHeader, hop.ToString());
                looped.Headers.TryAddWithoutValidation(PeerProtocol.FlagsHeader, PeerProtocol.FormatFlags(PeerFlags.BypassMiddlewares));
                looped.Headers.TryAddWithoutValidation(PeerProtocol.ClientIpHeader, "203.0.113.1");
                looped.Headers.TryAddWithoutValidation(PeerProtocol.AuthHeader, auth);

                using var resp = await usDirectClient.SendAsync(looped, ct);
                Assert.Equal(HttpStatusCode.LoopDetected, resp.StatusCode);
            }

            // 探测前仅有业务代理流量：请求计数应累计，但纯网络 RTT 指标不应被业务 TTFB 污染
            var preProbeMetric = Assert.Single(
                PeerAccelerationTelemetry.GetSnapshot(),
                m => m.Endpoint == PeerAccelerationTelemetry.NormalizeOrigin(new Uri(usUrl)));
            Assert.True(preProbeMetric.TotalRequests >= 5);
            Assert.Null(preProbeMetric.Http2RttMs);
            Assert.Null(preProbeMetric.Http3RttMs);

            // 场景 G：一键探测端点（正确密钥成功 + 错误密钥 401 失败）
            var okProbe = await PeerWarmupBackgroundService.ProbeAsync(
                new PeerProbeRequest { Target = usUrl, Secret = TestSecret },
                ct);
            Assert.True(okProbe.Success);
            Assert.True(okProbe.AuthVerified);
            Assert.Equal(PeerProtocol.ProtocolVersion, okProbe.PeerVersion);
            Assert.True(okProbe.Http2Available);
            Assert.True(okProbe.Http2RttMs >= 0);

            var badProbe = await PeerWarmupBackgroundService.ProbeAsync(
                new PeerProbeRequest { Target = usUrl, Secret = "fgp_invalid_secret_for_probe_test" },
                ct);
            Assert.False(badProbe.Success);
            Assert.False(badProbe.AuthVerified);

            // 场景 H：突发吞吐探测端点（/?bytes=32768 返回精确 32KB；超限自动截断到 MaxPingBurstBytes）
            var keyForBurst = Encoding.UTF8.GetBytes(TestSecret);
            var burstNow = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var usUri = new Uri(usUrl);
            var burstHost = usUri.IsDefaultPort ? usUri.Host : $"{usUri.Host}:{usUri.Port}";
            var burstAuth = PeerProtocol.SignRequest(keyForBurst, burstNow, 1, PeerFlags.None,
                ReadOnlySpan<char>.Empty, burstHost, "GET", PeerProtocol.PingPath);

            using (var burstReq = new HttpRequestMessage(HttpMethod.Get, $"{PeerProtocol.PingPath}?bytes=32768"))
            {
                burstReq.Headers.TryAddWithoutValidation(PeerProtocol.ProtoHeader, PeerProtocol.ProtocolVersion);
                burstReq.Headers.TryAddWithoutValidation(PeerProtocol.HopHeader, "1");
                burstReq.Headers.TryAddWithoutValidation(PeerProtocol.FlagsHeader, PeerProtocol.FormatFlags(PeerFlags.None));
                burstReq.Headers.TryAddWithoutValidation(PeerProtocol.AuthHeader, burstAuth);

                using var burstResp = await usDirectClient.SendAsync(burstReq, ct);
                Assert.Equal(HttpStatusCode.OK, burstResp.StatusCode);
                var burstBytes = await burstResp.Content.ReadAsByteArrayAsync(ct);
                Assert.Equal(32768, burstBytes.Length);
            }

            using (var clampedReq = new HttpRequestMessage(HttpMethod.Get, $"{PeerProtocol.PingPath}?bytes=999999"))
            {
                clampedReq.Headers.TryAddWithoutValidation(PeerProtocol.ProtoHeader, PeerProtocol.ProtocolVersion);
                clampedReq.Headers.TryAddWithoutValidation(PeerProtocol.HopHeader, "1");
                clampedReq.Headers.TryAddWithoutValidation(PeerProtocol.FlagsHeader, PeerProtocol.FormatFlags(PeerFlags.None));
                clampedReq.Headers.TryAddWithoutValidation(PeerProtocol.AuthHeader, burstAuth);

                using var clampedResp = await usDirectClient.SendAsync(clampedReq, ct);
                Assert.Equal(HttpStatusCode.OK, clampedResp.StatusCode);
                var clampedBytes = await clampedResp.Content.ReadAsByteArrayAsync(ct);
                Assert.Equal(PeerProtocol.MaxPingBurstBytes, clampedBytes.Length);
            }

            // 遥测应已记录纯探针 RTT、加速请求与跨洋双向压缩节省统计
            var metrics = PeerAccelerationTelemetry.GetSnapshot();
            var usMetric = Assert.Single(metrics, m => m.Endpoint == PeerAccelerationTelemetry.NormalizeOrigin(new Uri(usUrl)));
            Assert.True(usMetric.TotalRequests >= 5);
            Assert.NotNull(usMetric.Http2RttMs);
            Assert.True(usMetric.CompressedRequestBytesIn > usMetric.CompressedRequestBytesOut);
            Assert.True(usMetric.CompressedResponseBytesIn > usMetric.CompressedResponseBytesOut,
                $"Response compression stats mismatch: in={usMetric.CompressedResponseBytesIn}, out={usMetric.CompressedResponseBytesOut}, reqIn={usMetric.CompressedRequestBytesIn}, reqOut={usMetric.CompressedRequestBytesOut}, totalReq={usMetric.TotalRequests}, endpoints={string.Join(',', metrics.Select(m => m.Endpoint))}");
        }
        finally
        {
            await hkApp.DisposeAsync();
            await usApp.DisposeAsync();
            await originApp.DisposeAsync();
            // 恢复空黑名单避免影响其他测试
            BlacklistAndWhitelistService.RefreshCache([]);
        }
    }

    private static async Task<WebApplication> StartOriginServerAsync(CancellationToken ct)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        var app = builder.Build();

        app.MapPost("/api/echo", async context =>
        {
            using var reader = new StreamReader(context.Request.Body, Encoding.UTF8);
            var body = await reader.ReadToEndAsync();
            var leaked = context.Request.Headers.Keys.Any(k => k.StartsWith("X-FG-Peer-", StringComparison.OrdinalIgnoreCase));
            var responseObj = new
            {
                xff = context.Request.Headers["X-Forwarded-For"].FirstOrJoined() ?? string.Empty,
                host = context.Request.Host.Value,
                receivedLength = body.Length,
                leakedPeerHeader = leaked,
                pad = string.Concat(Enumerable.Repeat("origin-response-compressible-json-", 80))
            };
            context.Response.ContentType = "application/json; charset=utf-8";
            await context.Response.WriteAsync(JsonSerializer.Serialize(responseObj));
        });

        app.MapGet("/api/sse", async context =>
        {
            context.Response.ContentType = "text/event-stream; charset=utf-8";
            await context.Response.WriteAsync("data: chunk-1\n\n");
            await context.Response.Body.FlushAsync();
            await context.Response.WriteAsync("data: chunk-2\n\n");
            await context.Response.Body.FlushAsync();
        });

        app.MapGet("/api/binary", async context =>
        {
            context.Response.ContentType = "application/octet-stream";
            var data = new byte[2048];
            Random.Shared.NextBytes(data);
            await context.Response.Body.WriteAsync(data);
        });

        app.MapMethods("/api/head", [HttpMethods.Head], context =>
        {
            context.Response.ContentType = "application/json; charset=utf-8";
            context.Response.ContentLength = 4096;
            return Task.CompletedTask;
        });

        await app.StartAsync(ct);
        return app;
    }

    private static async Task<WebApplication> StartUsGatewayAsync(string originUrl, CancellationToken ct)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddReverseProxy()
            .LoadFromMemory(
                [
                    new RouteConfig
                    {
                        RouteId = "us-route",
                        ClusterId = "us-cluster",
                        Match = new RouteMatch { Hosts = ["app.example.com"], Path = "/{**catch-all}" }
                    }
                ],
                [
                    new ClusterConfig
                    {
                        ClusterId = "us-cluster",
                        Destinations = new Dictionary<string, DestinationConfig>
                        {
                            ["origin"] = new() { Address = originUrl }
                        }
                    }
                ])
            .AddTransforms(ctx =>
            {
                ctx.AddOriginalHost();
                ctx.UseDefaultForwarders = false;
                ctx.AddXForwardedProto();
                ctx.AddXForwardedHost();
                ctx.AddRequestTransform(t =>
                {
                    var proxyHeaders = t.ProxyRequest.Headers;
                    HttpHotPathExtensions.RemoveInternalRequestHeaders(proxyHeaders);
                    if (PeerProtocol.GetIngressContext(t.HttpContext) is { ClientIp: { Length: > 0 } peerClientIp })
                    {
                        proxyHeaders.Remove("X-Forwarded-For");
                        proxyHeaders.TryAddWithoutValidation("X-Forwarded-For", peerClientIp);
                    }

                    return ValueTask.CompletedTask;
                });
            });

        var app = builder.Build();
        app.UseClientIpResolution("us-test", ClientIpSource.Default);
        app.UsePeerAccelerationIngress();
        // 美国节点故意将 127.0.0.1 拉入黑名单，用于验证：合法 FG-Link 可旁路，伪造头会被 403 拦截
        app.UseBlacklistMiddleware(
            [
                new BlacklistAndWhitelist
                {
                    Id = 1, Name = "block-loopback", Enable = true, IsBlacklist = true, Ips = ["127.0.0.1", "::1"]
                }
            ],
            enableBlacklist: true,
            enableWhitelist: false);
        app.MapReverseProxy();
        await app.StartAsync(ct);
        return app;
    }

    private static async Task<WebApplication> StartHkGatewayAsync(string usUrl, CancellationToken ct)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddSingleton<PeerForwarderHttpClientFactory>();
        builder.Services.AddSingleton<IForwarderHttpClientFactory>(sp => sp.GetRequiredService<PeerForwarderHttpClientFactory>());
        builder.Services.AddSingleton<ILoadBalancingPolicy, PeerLatencyLoadBalancingPolicy>();
        builder.Services.AddReverseProxy()
            .LoadFromMemory(
                [
                    new RouteConfig
                    {
                        RouteId = "hk-route",
                        ClusterId = "hk-cluster",
                        Match = new RouteMatch { Hosts = ["app.example.com"], Path = "/{**catch-all}" }
                    }
                ],
                [
                    new ClusterConfig
                    {
                        ClusterId = "hk-cluster",
                        LoadBalancingPolicy = PeerLatencyLoadBalancingPolicy.PolicyName,
                        Destinations = new Dictionary<string, DestinationConfig>
                        {
                            ["us-node"] = new() { Address = usUrl }
                        },
                        Metadata = new Dictionary<string, string>
                        {
                            ["FastGateway.ClientMode"] = PeerProtocol.PeerClientMode,
                            [PeerProtocol.TransportMetadataKey] = PeerTransportMode.Auto.ToString(),
                            [PeerProtocol.CompressionMetadataKey] = PeerCompressionMode.Auto.ToString(),
                            [PeerProtocol.BypassMetadataKey] = "true",
                            [PeerProtocol.PreserveHostMetadataKey] = "true",
                            [PeerProtocol.SecretMetadataKey] = TestSecret
                        }
                    }
                ])
            .AddTransforms(PeerTransformConfigurator.Configure);

        var app = builder.Build();
        app.Use(async (ctx, next) =>
        {
            await next(ctx);
            var err = ctx.Features.Get<IForwarderErrorFeature>();
            if (err is not null && !ctx.Response.HasStarted)
                await ctx.Response.WriteAsync($"HK_ERR={err.Error}: {err.Exception}");
        });
        app.UseClientIpResolution("hk-test", ClientIpSource.XForwardedFor);
        app.MapReverseProxy();
        await app.StartAsync(ct);
        return app;
    }

    private static string GetAddress(WebApplication app)
    {
        return app.Services.GetRequiredService<IServer>()
            .Features.Get<IServerAddressesFeature>()!.Addresses.Single();
    }

    private sealed class DelegateHttpMessageHandler(
        Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> handler) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken) =>
            handler(request, cancellationToken);
    }
}
