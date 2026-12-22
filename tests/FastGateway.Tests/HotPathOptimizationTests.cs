using System.Net.Http;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using Core.Entities;
using FastGateway.Cluster;
using FastGateway.Dto;
using FastGateway.Infrastructure;
using FastGateway.Risk;
using FastGateway.Security;
using FastGateway.Services;
using Microsoft.Extensions.Primitives;
using Xunit;
using Yarp.ReverseProxy.Configuration;
using Yarp.ReverseProxy.Model;

namespace FastGateway.Tests;

public sealed class HotPathOptimizationTests
{
    [Fact]
    public void RemoveInternalRequestHeaders_NoInternalCookies_PreservesHeaderWithZeroAllocation()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "http://example.com");
        request.Headers.TryAddWithoutValidation("Cookie", "session=abc123; theme=dark; lang=zh-CN");

        // 预热 JIT
        HttpHotPathExtensions.RemoveInternalRequestHeaders(request.Headers);

        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 100; i++)
            HttpHotPathExtensions.RemoveInternalRequestHeaders(request.Headers);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        Assert.Equal("session=abc123; theme=dark; lang=zh-CN",
            Assert.Single(request.Headers.GetValues("Cookie")));
        // NonValidated.TryGetValues + Span 扫描：未命中内部 Cookie 时严格 0 字节分配
        Assert.Equal(0, allocated);
    }

    [Fact]
    public void RemoveInternalRequestHeaders_StripsBothBotAndRiskClearanceCookiesAndRelayHeaders()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "http://example.com");
        request.Headers.TryAddWithoutValidation(ClusterRelay.RelayCountHeader, "1");
        request.Headers.TryAddWithoutValidation(ClusterRelay.RelayTokenHeader, "secret-token");
        request.Headers.TryAddWithoutValidation("Cookie",
            $"sid=1; {BotProtectionService.ClearanceCookieName}=bot_tok; {RiskGuardMiddleware.ClearanceCookieName}=risk_tok; pref=light");

        HttpHotPathExtensions.RemoveInternalRequestHeaders(request.Headers);

        Assert.False(request.Headers.Contains(ClusterRelay.RelayCountHeader));
        Assert.False(request.Headers.Contains(ClusterRelay.RelayTokenHeader));
        Assert.Equal("sid=1; pref=light", Assert.Single(request.Headers.GetValues("Cookie")));
    }

    [Fact]
    public void RemoveInternalRequestHeaders_OnlyInternalCookies_RemovesCookieHeaderCompletely()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "http://example.com");
        request.Headers.TryAddWithoutValidation("Cookie",
            $"{BotProtectionService.ClearanceCookieName}=bot_tok; {RiskGuardMiddleware.ClearanceCookieName}=risk_tok");

        HttpHotPathExtensions.RemoveInternalRequestHeaders(request.Headers);

        Assert.False(request.Headers.Contains("Cookie"));
    }

    [Fact]
    public void RouteModelExtensionIndexer_ReadsMetadataSafely()
    {
        RouteModel? nullRoute = null;
        Assert.Null(nullRoute["Root"]);

        var route = new RouteModel(
            new RouteConfig
            {
                RouteId = "r1",
                Metadata = new Dictionary<string, string> { ["Root"] = "/var/www" }
            },
            cluster: null,
            transformer: Yarp.ReverseProxy.Forwarder.HttpTransformer.Default);

        Assert.Equal("/var/www", route["Root"]);
        Assert.Null(route["Missing"]);
    }

    [Fact]
    public void StringValuesExtensions_HandleSingleAndMultiValuesCorrectly()
    {
        var single = new StringValues("text/event-stream; charset=utf-8");
        var multi = new StringValues(["application/json", "text/event-stream"]);
        var proto = new StringValues(["HTTPS, http", "http"]);

        Assert.True(single.ContainsIgnoreCase("TEXT/EVENT-STREAM"));
        Assert.True(multi.ContainsIgnoreCase("text/event-stream"));
        Assert.False(new StringValues("application/json").ContainsIgnoreCase("text/event-stream"));
        Assert.Equal("text/event-stream; charset=utf-8", single.FirstOrJoined());
        Assert.Null(StringValues.Empty.FirstOrJoined());
        Assert.True(proto.FirstCommaSegmentEqualsIgnoreCase("https"));
        Assert.False(new StringValues("http, https").FirstCommaSegmentEqualsIgnoreCase("https"));
    }

    [Theory]
    [InlineData("2001:db8::/64", "2001:db8::1", true)]
    [InlineData("2001:db8::/64", "2001:db8::ffff:ffff:ffff:ffff", true)]
    [InlineData("2001:db8::/64", "2001:db8:0:1::1", false)]
    [InlineData("fd00::1234/64", "fd00::abcd", true)]
    [InlineData("2001:db8::/65", "2001:db8::7fff:ffff:ffff:ffff", true)]
    [InlineData("2001:db8::/65", "2001:db8::8000:0:0:0", false)]
    [InlineData("2001:db8::1/128", "2001:db8::1", true)]
    [InlineData("2001:db8::1/128", "2001:db8::2", false)]
    [InlineData("::/0", "2606:4700::1111", true)]
    public void IpPolicyMatcher_Ipv6UlongBitmask_MatchesAccurately(string rule, string ip, bool expected)
    {
        var matcher = IpPolicyMatcher.Build([rule]);
        Assert.Equal(expected, matcher.Contains(ip));
    }

    [Fact]
    public void IpPolicyMatcher_Ipv4RangesAndAdjacentMerge_MatchesBoundariesAndZeroAlloc()
    {
        var matcher = IpPolicyMatcher.Build([
            "10.0.0.1-10.0.0.10",
            "10.0.0.11-10.0.0.20",
            "192.168.1.0/24",
            "255.255.255.254-255.255.255.255"
        ]);

        Assert.True(matcher.Contains("10.0.0.1"));
        Assert.True(matcher.Contains("10.0.0.11"));
        Assert.True(matcher.Contains("10.0.0.20"));
        Assert.False(matcher.Contains("10.0.0.21"));
        Assert.True(matcher.Contains("192.168.1.255"));
        Assert.True(matcher.Contains("255.255.255.255"));

        var before = GC.GetAllocatedBytesForCurrentThread();
        for (var i = 0; i < 1000; i++)
            Assert.True(matcher.Contains("10.0.0.15"));
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;
        Assert.Equal(0, allocated);
    }

    [Fact]
    public void SignedToken_Base64UrlAndPoolFallback_RoundTripsSmallAndLargePayloads()
    {
        var key = RandomNumberGenerator.GetBytes(32);

        // 栈路径（<= 512 字节）
        var small = new BotChallengeState
        {
            Host = "example.com",
            RouteId = "route-1",
            RoutePath = "/",
            ReturnUrl = "/dashboard",
            Action = "business-access",
            Nonce = SignedToken.CreateNonce(),
            IssuedAt = 100,
            ExpiresAt = long.MaxValue
        };
        var smallToken = SignedToken.Sign(small, AppJsonContext.Default.BotChallengeState, key);
        Assert.True(SignedToken.TryRead(smallToken, AppJsonContext.Default.BotChallengeState, key, out var decodedSmall));
        Assert.Equal(small.Nonce, decodedSmall.Nonce);

        // 池化回退路径（> 512 字节）
        var large = new BotChallengeState
        {
            Host = "example.com",
            RouteId = "route-large",
            RoutePath = "/app",
            ReturnUrl = "/" + new string('a', 900),
            Action = "business-access",
            Nonce = SignedToken.CreateNonce(),
            IssuedAt = 100,
            ExpiresAt = long.MaxValue
        };
        var largeToken = SignedToken.Sign(large, AppJsonContext.Default.BotChallengeState, key);
        Assert.True(SignedToken.TryRead(largeToken, AppJsonContext.Default.BotChallengeState, key, out var decodedLarge));
        Assert.Equal(large.ReturnUrl, decodedLarge.ReturnUrl);

        // 篡改签名必须被拒绝
        var tampered = largeToken[..^1] + (largeToken[^1] == 'A' ? 'B' : 'A');
        Assert.False(SignedToken.TryRead(tampered, AppJsonContext.Default.BotChallengeState, key, out _));
    }

    [Theory]
    [InlineData("192.0.2.42", "192.0.2.0/24")]
    [InlineData("::ffff:192.0.2.42", "192.0.2.0/24")]
    [InlineData("2001:db8:1234:5678::99", "2001:db8:1234:5678::/64")]
    [InlineData("not-an-ip", null)]
    public void IpSubnet_GetKey_FormatsIpv4MappedAndIpv6Correctly(string ip, string? expected)
    {
        Assert.Equal(expected, IpSubnet.GetKey(ip));
    }

    [Fact]
    public void HttpThreatSignals_SearchValues_DetectsThreatsAndCleanPaths()
    {
        var clean = HttpThreatSignals.AnalyzePath("/api/v1/users/profile", "GET");
        Assert.Equal(0, clean.Weight);
        Assert.Equal(string.Empty, clean.Reason);

        var envProbe = HttpThreatSignals.AnalyzePath("/.ENV", "GET");
        Assert.Equal(75, envProbe.Weight);
        Assert.Contains(".env", envProbe.Reason);

        var combined = HttpThreatSignals.AnalyzePath("/../../etc/passwd?x=${jndi:ldap://a}", "TRACE");
        Assert.Equal(90, combined.Weight);
        Assert.Contains("路径穿越", combined.Reason);
        Assert.Contains("异常 HTTP 方法 TRACE", combined.Reason);
    }

    [Fact]
    public void QpsItem_PaddedCountersAndStats_AccurateUnderConcurrency()
    {
        var item = new QpsItem();
        Parallel.For(0, 1000, i =>
        {
            item.IncrementRequests();
            item.IncrementSuccessRequests();
            item.RecordResponseTime(i % 100);
        });

        var (total, success, failed) = item.GetRequestCounts();
        Assert.Equal(1000, total);
        Assert.Equal(1000, success);
        Assert.Equal(0, failed);

        var stats = item.GetResponseTimeStats();
        Assert.Equal(0, stats.Min);
        Assert.Equal(99, stats.Max);
        Assert.InRange(stats.Avg, 45, 55);
    }

    [Fact]
    public void FastGatewayAssembly_CompiledWithDotNet11RuntimeAsync()
    {
        var assemblyPath = typeof(HttpHotPathExtensions).Assembly.Location;
        Assert.True(File.Exists(assemblyPath));

        using var stream = File.OpenRead(assemblyPath);
        using var peReader = new PEReader(stream);
        var metadata = peReader.GetMetadataReader();

        var referencesAsyncHelpers = false;
        foreach (var handle in metadata.TypeReferences)
        {
            var typeRef = metadata.GetTypeReference(handle);
            var name = metadata.GetString(typeRef.Name);
            var ns = metadata.GetString(typeRef.Namespace);
            if (name == "AsyncHelpers" && ns == "System.Runtime.CompilerServices")
            {
                referencesAsyncHelpers = true;
                break;
            }
        }

        Assert.True(referencesAsyncHelpers,
            "FastGateway.dll should reference System.Runtime.CompilerServices.AsyncHelpers when compiled with runtime-async=on.");
    }
}
