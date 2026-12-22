using System.Net;
using System.Net.Sockets;

namespace FastGateway.Risk;

public static class IpSubnet
{
    /// <summary>
    ///     IPv4 归入 /24，IPv6 归入 /64（通常对应同一用户或同一机房分配的地址段）。
    ///     使用栈缓冲区替代 GetAddressBytes() / new IPAddress(byte[])，避免中间数组与地址对象分配。
    /// </summary>
    public static string? GetKey(string? ip)
    {
        if (string.IsNullOrEmpty(ip) || !IPAddress.TryParse(ip, out var address)) return null;

        Span<byte> bytes = stackalloc byte[16];
        if (!address.TryWriteBytes(bytes, out var written)) return null;

        if (address.IsIPv4MappedToIPv6 && written == 16)
            return FormatIpv4Slash24(bytes[12], bytes[13], bytes[14]);

        switch (address.AddressFamily)
        {
            case AddressFamily.InterNetwork when written == 4:
                return FormatIpv4Slash24(bytes[0], bytes[1], bytes[2]);
            case AddressFamily.InterNetworkV6 when written == 16:
                bytes[8..16].Clear();
                var masked = new IPAddress(bytes[..16]);
                Span<char> chars = stackalloc char[48];
                if (masked.TryFormat(chars, out var len))
                {
                    "/64".AsSpan().CopyTo(chars[len..]);
                    return new string(chars[..(len + 3)]);
                }

                return $"{masked}/64";
            default:
                return null;
        }
    }

    private static string FormatIpv4Slash24(byte b0, byte b1, byte b2)
    {
        Span<char> chars = stackalloc char[18];
        var pos = 0;
        b0.TryFormat(chars[pos..], out var w);
        pos += w;
        chars[pos++] = '.';
        b1.TryFormat(chars[pos..], out w);
        pos += w;
        chars[pos++] = '.';
        b2.TryFormat(chars[pos..], out w);
        pos += w;
        ".0/24".AsSpan().CopyTo(chars[pos..]);
        return new string(chars[..(pos + 5)]);
    }
}
