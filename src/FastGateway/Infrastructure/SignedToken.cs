using System.Buffers;
using System.Buffers.Text;
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;

namespace FastGateway.Infrastructure;

/// <summary>
///     HMAC-SHA256 签名的 JSON 令牌：<c>base64url(payload).base64url(signature)</c>，
///     用于挑战状态与 clearance cookie。只防篡改，不加密，payload 不得包含机密。
///     签名覆盖 payload 类型名做域分隔：挑战状态与 clearance 字段高度重叠且共用密钥，
///     不区分类型时挑战状态可直接当 clearance 使用。
/// </summary>
public static class SignedToken
{
    private const int StackHashThreshold = 512;
    private static readonly ConcurrentDictionary<Type, byte[]> DomainPrefixes = new();

    public static string Sign<T>(T value, JsonTypeInfo<T> typeInfo, byte[] key)
    {
        var payload = JsonSerializer.SerializeToUtf8Bytes(value, typeInfo);
        Span<byte> signature = stackalloc byte[HMACSHA256.HashSizeInBytes];
        ComputeSignature(key, typeInfo, payload, signature);
        return $"{Base64Url.EncodeToString(payload)}.{Base64Url.EncodeToString(signature)}";
    }

    public static bool TryRead<T>(string? encoded, JsonTypeInfo<T> typeInfo, byte[] key, out T value)
    {
        value = default!;
        if (string.IsNullOrWhiteSpace(encoded)) return false;

        var span = encoded.AsSpan();
        var separator = span.IndexOf('.');
        if (separator <= 0 || separator == span.Length - 1) return false;

        var payloadChars = span[..separator];
        var sigChars = span[(separator + 1)..];
        var maxPayloadBytes = Base64Url.GetMaxDecodedLength(payloadChars.Length);
        var maxSigBytes = Base64Url.GetMaxDecodedLength(sigChars.Length);
        if (maxSigBytes > 64) return false;

        byte[]? rentedPayload = null;
        try
        {
            Span<byte> payloadBuf = maxPayloadBytes <= StackHashThreshold
                ? stackalloc byte[StackHashThreshold]
                : (rentedPayload = ArrayPool<byte>.Shared.Rent(maxPayloadBytes));

            if (!Base64Url.TryDecodeFromChars(payloadChars, payloadBuf, out var payloadLen))
                return false;

            Span<byte> sigBuf = stackalloc byte[64];
            if (!Base64Url.TryDecodeFromChars(sigChars, sigBuf, out var sigLen) ||
                sigLen != HMACSHA256.HashSizeInBytes)
                return false;

            var payloadSlice = payloadBuf[..payloadLen];
            Span<byte> expected = stackalloc byte[HMACSHA256.HashSizeInBytes];
            ComputeSignature(key, typeInfo, payloadSlice, expected);
            if (!CryptographicOperations.FixedTimeEquals(sigBuf[..sigLen], expected))
                return false;

            var deserialized = JsonSerializer.Deserialize(payloadSlice, typeInfo);
            if (deserialized == null) return false;

            value = deserialized;
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
        catch (JsonException)
        {
            return false;
        }
        finally
        {
            if (rentedPayload is not null)
                ArrayPool<byte>.Shared.Return(rentedPayload);
        }
    }

    private static void ComputeSignature(byte[] key, JsonTypeInfo typeInfo, ReadOnlySpan<byte> payload,
        Span<byte> destination)
    {
        var prefix = DomainPrefixes.GetOrAdd(typeInfo.Type, static type =>
        {
            var name = type.FullName ?? type.Name;
            var byteCount = Encoding.UTF8.GetByteCount(name);
            var buf = new byte[byteCount + 1];
            Encoding.UTF8.GetBytes(name, buf);
            buf[byteCount] = 0;
            return buf;
        });

        var totalLen = prefix.Length + payload.Length;
        byte[]? rented = null;
        try
        {
            Span<byte> buffer = totalLen <= StackHashThreshold
                ? stackalloc byte[StackHashThreshold]
                : (rented = ArrayPool<byte>.Shared.Rent(totalLen));

            prefix.CopyTo(buffer);
            payload.CopyTo(buffer[prefix.Length..]);
            HMACSHA256.HashData(key, buffer[..totalLen], destination);
        }
        finally
        {
            if (rented is not null)
                ArrayPool<byte>.Shared.Return(rented);
        }
    }

    public static string CreateNonce()
    {
        Span<byte> bytes = stackalloc byte[16];
        RandomNumberGenerator.Fill(bytes);
        return Base64Url.EncodeToString(bytes);
    }

    public static string Base64UrlEncode(ReadOnlySpan<byte> bytes)
    {
        return Base64Url.EncodeToString(bytes);
    }

    public static byte[] Base64UrlDecode(string value)
    {
        return Base64Url.DecodeFromChars(value);
    }
}
