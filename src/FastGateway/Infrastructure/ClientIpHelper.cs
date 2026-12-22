using System.Collections.Concurrent;
using System.Net;
using Core.Entities;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

namespace FastGateway.Infrastructure;

public static class ClientIpHelper
{
    private sealed class ServerSourceCell(ClientIpSource initial)
    {
        private int _source = (int)initial;

        public ClientIpSource Value
        {
            get => (ClientIpSource)Volatile.Read(ref _source);
            set => Volatile.Write(ref _source, (int)value);
        }
    }

    private static readonly ConcurrentDictionary<string, ServerSourceCell> ServerSources = new(StringComparer.Ordinal);
    private static readonly object ResolvedClientIpKey = new();

    public const string ResolvedClientIpHeader = "X-FastGateway-Client-IP";

    public static void SetClientIpSource(string serverId, ClientIpSource source)
    {
        if (string.IsNullOrWhiteSpace(serverId)) return;
        if (ServerSources.TryGetValue(serverId, out var cell))
            cell.Value = source;
        else
            ServerSources.AddOrUpdate(serverId, static (_, s) => new ServerSourceCell(s),
                static (_, existing, s) =>
                {
                    existing.Value = s;
                    return existing;
                }, source);
    }

    public static void RemoveClientIpSource(string serverId)
    {
        if (string.IsNullOrWhiteSpace(serverId)) return;
        ServerSources.TryRemove(serverId, out _);
    }

    public static IApplicationBuilder UseClientIpResolution(this IApplicationBuilder app, string serverId,
        ClientIpSource defaultSource)
    {
        SetClientIpSource(serverId, defaultSource);
        var cell = ServerSources.GetOrAdd(serverId, static (_, s) => new ServerSourceCell(s), defaultSource);

        // 同步尾调用：直接返回 next(context)，省去每请求异步帧开销与字典哈希查找
        return app.Use((context, next) =>
        {
            context.Request.Headers.Remove(ResolvedClientIpHeader);
            context.Items[ResolvedClientIpKey] = GetClientIp(context, cell.Value);
            return next(context);
        });
    }

    public static void SetResolvedClientIp(HttpContext context, string ip)
    {
        if (!string.IsNullOrWhiteSpace(ip))
            context.Items[ResolvedClientIpKey] = ip;
    }

    public static string GetClientIp(HttpContext context)
    {
        if (context.Items.TryGetValue(ResolvedClientIpKey, out var value) && value is string ip)
            return ip;

        return GetClientIp(context, ClientIpSource.Default);
    }

    public static string GetClientIp(HttpContext context, ClientIpSource source)
    {
        return source switch
        {
            ClientIpSource.XForwardedFor => GetHeaderIpOrRemote(context, "X-Forwarded-For"),
            ClientIpSource.XRealIp => GetHeaderIpOrRemote(context, "X-Real-IP"),
            ClientIpSource.CfConnectingIp => GetHeaderIpOrRemote(context, "CF-Connecting-IP"),
            _ => GetRemoteIp(context)
        };
    }

    private static string GetHeaderIpOrRemote(HttpContext context, string headerName)
    {
        return TryGetHeaderIp(context, headerName, out var ip) ? ip : GetRemoteIp(context);
    }

    private static bool TryGetHeaderIp(HttpContext context, string headerName, out string ip)
    {
        ip = string.Empty;
        if (!context.Request.Headers.TryGetValue(headerName, out var headerValue) || headerValue.Count == 0)
            return false;

        // 取最后一个头值的最后一段：代理只会在末尾追加它看到的对端地址，前面的段可由客户端任意伪造。
        // 直接按 Span 切片，避免 ToString 拼接与 Split 分配
        var raw = headerValue[^1];
        if (string.IsNullOrEmpty(raw)) return false;

        var span = raw.AsSpan();
        var comma = span.LastIndexOf(',');
        if (comma >= 0) span = span[(comma + 1)..];

        return TryParseIp(span.Trim(), out ip);
    }

    private static string GetRemoteIp(HttpContext context)
    {
        var remote = context.Connection.RemoteIpAddress;
        return remote == null ? string.Empty : Normalize(remote);
    }

    private static bool TryParseIp(ReadOnlySpan<char> raw, out string ip)
    {
        ip = string.Empty;
        if (raw.IsEmpty)
        {
            return false;
        }

        if (IPAddress.TryParse(raw, out var address))
        {
            ip = Normalize(address);
            return true;
        }

        if (IPEndPoint.TryParse(raw, out var endpoint))
        {
            ip = Normalize(endpoint.Address);
            return true;
        }

        return false;
    }

    /// <summary>
    ///     双栈监听下 IPv4 客户端表现为 IPv4 映射地址（::ffff:1.2.3.4），
    ///     直接从末 4 字节格式化为 IPv4 字符串，避免 MapToIPv4() 的额外 IPAddress 对象分配。
    /// </summary>
    private static string Normalize(IPAddress address)
    {
        if (!address.IsIPv4MappedToIPv6) return address.ToString();

        Span<byte> bytes = stackalloc byte[16];
        if (!address.TryWriteBytes(bytes, out var written) || written != 16)
            return address.MapToIPv4().ToString();

        Span<char> chars = stackalloc char[15];
        var pos = 0;
        for (var i = 12; i < 16; i++)
        {
            if (i > 12) chars[pos++] = '.';
            bytes[i].TryFormat(chars[pos..], out var charsWritten);
            pos += charsWritten;
        }

        return new string(chars[..pos]);
    }
}

