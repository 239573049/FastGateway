using System.Buffers;
using System.IO.Compression;
using System.IO.Pipelines;
using System.Net;
using Core.Entities;
using Microsoft.AspNetCore.Http.Features;

namespace FastGateway.Peer;

/// <summary>
///     FG-Link 跨洋段流式双向压缩支持（基于 .NET 11 内置 SIMD Brotli Fastest）。
///     仅压缩未压缩的文本/JSON/API 负载，对已压缩内容、二进制媒体与 SSE 流式响应零开销透传。
/// </summary>
public static class PeerCompression
{
    public const int MinRequestCompressBytes = 256;
    public const int MinResponseCompressBytes = 512;

    /// <summary>判断 Content-Type 是否适合在跨洋段进行透明流式压缩。</summary>
    public static bool IsCompressibleContentType(string? contentType, PeerCompressionMode mode)
    {
        if (mode == PeerCompressionMode.None) return false;
        if (string.IsNullOrWhiteSpace(contentType)) return false;

        var span = contentType.AsSpan();
        var semi = span.IndexOf(';');
        if (semi >= 0) span = span[..semi];
        span = span.Trim();

        // SSE 必须零缓冲实时吐字，绝不压缩
        if (span.Equals("text/event-stream", StringComparison.OrdinalIgnoreCase))
            return false;

        if (span.StartsWith("text/", StringComparison.OrdinalIgnoreCase))
            return true;

        if (span.Equals("application/json", StringComparison.OrdinalIgnoreCase) ||
            span.Equals("application/javascript", StringComparison.OrdinalIgnoreCase) ||
            span.Equals("application/xml", StringComparison.OrdinalIgnoreCase) ||
            span.Equals("application/x-www-form-urlencoded", StringComparison.OrdinalIgnoreCase) ||
            span.Equals("application/graphql", StringComparison.OrdinalIgnoreCase) ||
            span.Equals("image/svg+xml", StringComparison.OrdinalIgnoreCase) ||
            span.EndsWith("+json", StringComparison.OrdinalIgnoreCase) ||
            span.EndsWith("+xml", StringComparison.OrdinalIgnoreCase))
            return true;

        if (mode == PeerCompressionMode.BrotliFastest)
        {
            // 强制模式仍排除已高度压缩的音视频/归档格式，避免浪费 CPU 反而膨胀
            if (span.StartsWith("image/", StringComparison.OrdinalIgnoreCase) ||
                span.StartsWith("video/", StringComparison.OrdinalIgnoreCase) ||
                span.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) ||
                span.Equals("application/zip", StringComparison.OrdinalIgnoreCase) ||
                span.Equals("application/gzip", StringComparison.OrdinalIgnoreCase) ||
                span.Equals("application/zstd", StringComparison.OrdinalIgnoreCase) ||
                span.Equals("application/x-br", StringComparison.OrdinalIgnoreCase) ||
                span.Equals("multipart/form-data", StringComparison.OrdinalIgnoreCase))
                return false;

            return true;
        }

        return false;
    }

    public static bool ShouldCompressRequest(HttpRequest request, PeerCompressionMode mode)
    {
        if (mode == PeerCompressionMode.None) return false;

        // 仅对带负载的方法启用
        var method = request.Method;
        if (HttpMethods.IsGet(method) || HttpMethods.IsHead(method) ||
            HttpMethods.IsOptions(method) || HttpMethods.IsTrace(method))
            return false;

        if (request.Headers.ContainsKey("Content-Encoding"))
            return false;

        if (request.ContentLength is 0 or < MinRequestCompressBytes)
            return false;

        return IsCompressibleContentType(request.ContentType, mode);
    }

    public static bool ShouldCompressResponse(HttpRequest request, HttpResponse response, PeerCompressionMode mode)
    {
        if (mode == PeerCompressionMode.None) return false;

        // HEAD 严禁写出响应体（包括 Brotli 尾帧），直接跳过
        if (HttpMethods.IsHead(request.Method))
            return false;

        var status = response.StatusCode;
        if (status < 200 || status is StatusCodes.Status204NoContent
                or StatusCodes.Status206PartialContent
                or StatusCodes.Status304NotModified)
            return false;

        if (response.Headers.ContentEncoding.Count > 0 || response.Headers.ContainsKey("Content-Range"))
            return false;

        if (response.ContentLength is >= 0 and < MinResponseCompressBytes)
            return false;

        return IsCompressibleContentType(response.ContentType, mode);
    }
}

/// <summary>
///     追踪请求体是否已开始读取，用于在 QUIC 建连前失败（0 字节消费）时安全回退 H2 重放非幂等请求。
/// </summary>
internal interface IFallbackTrackableContent
{
    bool HasStartedReading { get; }
}

/// <summary>
///     零缓冲读取追踪包装器：透传原始请求体与 Content-Length，仅标记是否已开始读取流。
/// </summary>
internal sealed class ReadTrackingHttpContent : HttpContent, IFallbackTrackableContent
{
    private readonly HttpContent _inner;
    private readonly long? _contentLength;
    private int _startedReading;

    public ReadTrackingHttpContent(HttpContent inner)
    {
        _inner = inner;
        _contentLength = inner.Headers.ContentLength;
        foreach (var header in inner.Headers)
            Headers.TryAddWithoutValidation(header.Key, header.Value);
    }

    public bool HasStartedReading => Volatile.Read(ref _startedReading) != 0;

    protected override bool TryComputeLength(out long length)
    {
        if (_contentLength.HasValue)
        {
            length = _contentLength.Value;
            return true;
        }

        length = -1;
        return false;
    }

    protected override Task SerializeToStreamAsync(
        Stream stream,
        TransportContext? context,
        CancellationToken cancellationToken)
    {
        Volatile.Write(ref _startedReading, 1);
        return _inner.CopyToAsync(stream, context, cancellationToken);
    }

    protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        => SerializeToStreamAsync(stream, context, CancellationToken.None);

    protected override void Dispose(bool disposing)
    {
        if (disposing) _inner.Dispose();
        base.Dispose(disposing);
    }
}

/// <summary>
///     零整包缓冲的流式 Brotli 请求体包装器（香港 → 美国）。
/// </summary>
internal sealed class BrotliCompressingHttpContent : HttpContent, IFallbackTrackableContent
{
    private readonly HttpContent _inner;
    private readonly PeerEndpointState? _telemetry;
    private int _startedReading;

    public BrotliCompressingHttpContent(HttpContent inner, PeerEndpointState? telemetry)
    {
        _inner = inner;
        _telemetry = telemetry;

        foreach (var header in inner.Headers)
        {
            if (string.Equals(header.Key, "Content-Length", StringComparison.OrdinalIgnoreCase))
                continue;
            Headers.TryAddWithoutValidation(header.Key, header.Value);
        }
    }

    public bool HasStartedReading => Volatile.Read(ref _startedReading) != 0;

    protected override bool TryComputeLength(out long length)
    {
        length = -1;
        return false;
    }

    protected override async Task SerializeToStreamAsync(
        Stream stream,
        TransportContext? context,
        CancellationToken cancellationToken)
    {
        Volatile.Write(ref _startedReading, 1);
        await using var countingOut = new CountingWriteStream(stream);
        await using var brotli = new BrotliStream(countingOut, CompressionLevel.Fastest, leaveOpen: true);
        await using var countingIn = new CountingWriteStream(brotli);

        await _inner.CopyToAsync(countingIn, context, cancellationToken).ConfigureAwait(false);
        await brotli.FlushAsync(cancellationToken).ConfigureAwait(false);
        await brotli.DisposeAsync().ConfigureAwait(false);

        _telemetry?.RecordRequestCompression(countingIn.BytesWritten, countingOut.BytesWritten);
    }

    protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        => SerializeToStreamAsync(stream, context, CancellationToken.None);

    protected override void Dispose(bool disposing)
    {
        if (disposing) _inner.Dispose();
        base.Dispose(disposing);
    }
}

/// <summary>
///     香港边缘端用于不支持 br 的客户端的流式 Brotli 解压响应体包装器。
/// </summary>
internal sealed class BrotliDecompressingHttpContent : HttpContent
{
    private readonly HttpContent _inner;
    private readonly PeerEndpointState? _telemetry;

    public BrotliDecompressingHttpContent(HttpContent inner, PeerEndpointState? telemetry = null)
    {
        _inner = inner;
        _telemetry = telemetry;
        foreach (var header in inner.Headers)
        {
            if (string.Equals(header.Key, "Content-Length", StringComparison.OrdinalIgnoreCase))
                continue;
            Headers.TryAddWithoutValidation(header.Key, header.Value);
        }
    }

    protected override bool TryComputeLength(out long length)
    {
        length = -1;
        return false;
    }

    protected override async Task<Stream> CreateContentReadStreamAsync(CancellationToken cancellationToken)
    {
        var compressed = await _inner.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        return new CountingBrotliDecompressStream(compressed, _telemetry);
    }

    protected override async Task SerializeToStreamAsync(
        Stream stream,
        TransportContext? context,
        CancellationToken cancellationToken)
    {
        await using var compressed = await _inner.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        await using var decompressor = new CountingBrotliDecompressStream(compressed, _telemetry);
        await decompressor.CopyToAsync(stream, 64 * 1024, cancellationToken).ConfigureAwait(false);
    }

    protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        => SerializeToStreamAsync(stream, context, CancellationToken.None);

    protected override void Dispose(bool disposing)
    {
        if (disposing) _inner.Dispose();
        base.Dispose(disposing);
    }
}

/// <summary>
///     在流式解压跨洋 Brotli 响应体时统计压缩字节与还原字节，用于面板遥测压缩节省流量。
/// </summary>
internal sealed class CountingBrotliDecompressStream : Stream
{
    private readonly CountingReadStream _compressedReader;
    private readonly BrotliStream _brotli;
    private readonly PeerEndpointState? _telemetry;
    private long _decompressedBytes;
    private int _recorded;

    public CountingBrotliDecompressStream(Stream compressedStream, PeerEndpointState? telemetry)
    {
        _compressedReader = new CountingReadStream(compressedStream);
        _brotli = new BrotliStream(_compressedReader, CompressionMode.Decompress, leaveOpen: false);
        _telemetry = telemetry;
    }

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() => _brotli.Flush();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    public override int Read(byte[] buffer, int offset, int count)
    {
        var n = _brotli.Read(buffer, offset, count);
        if (n > 0) _decompressedBytes += n;
        else FlushTelemetry();
        return n;
    }

    public override int Read(Span<byte> buffer)
    {
        var n = _brotli.Read(buffer);
        if (n > 0) _decompressedBytes += n;
        else FlushTelemetry();
        return n;
    }

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        var n = await _brotli.ReadAsync(buffer, cancellationToken).ConfigureAwait(false);
        if (n > 0) _decompressedBytes += n;
        else FlushTelemetry();
        return n;
    }

    public override async Task CopyToAsync(Stream destination, int bufferSize, CancellationToken cancellationToken)
    {
        var buffer = ArrayPool<byte>.Shared.Rent(Math.Max(bufferSize, 16 * 1024));
        try
        {
            while (true)
            {
                var n = await _brotli.ReadAsync(buffer.AsMemory(), cancellationToken).ConfigureAwait(false);
                if (n <= 0)
                {
                    FlushTelemetry();
                    break;
                }

                _decompressedBytes += n;
                await destination.WriteAsync(buffer.AsMemory(0, n), cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }

    public override async Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        var n = await _brotli.ReadAsync(buffer.AsMemory(offset, count), cancellationToken).ConfigureAwait(false);
        if (n > 0) _decompressedBytes += n;
        else FlushTelemetry();
        return n;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            FlushTelemetry();
            _brotli.Dispose();
        }
        base.Dispose(disposing);
    }

    public override async ValueTask DisposeAsync()
    {
        FlushTelemetry();
        await _brotli.DisposeAsync().ConfigureAwait(false);
        await base.DisposeAsync().ConfigureAwait(false);
    }

    private void FlushTelemetry()
    {
        if (_decompressedBytes > 0 && Interlocked.Exchange(ref _recorded, 1) == 0)
            _telemetry?.RecordResponseCompression(_decompressedBytes, _compressedReader.BytesRead);
    }
}

internal sealed class CountingReadStream(Stream inner) : Stream
{
    public long BytesRead { get; private set; }
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() => inner.Flush();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    public override int Read(byte[] buffer, int offset, int count)
    {
        var n = inner.Read(buffer, offset, count);
        if (n > 0) BytesRead += n;
        return n;
    }

    public override int Read(Span<byte> buffer)
    {
        var n = inner.Read(buffer);
        if (n > 0) BytesRead += n;
        return n;
    }

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        var n = await inner.ReadAsync(buffer, cancellationToken).ConfigureAwait(false);
        if (n > 0) BytesRead += n;
        return n;
    }

    public override async Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        var n = await inner.ReadAsync(buffer.AsMemory(offset, count), cancellationToken).ConfigureAwait(false);
        if (n > 0) BytesRead += n;
        return n;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) inner.Dispose();
        base.Dispose(disposing);
    }

    public override ValueTask DisposeAsync() => inner.DisposeAsync();
}

/// <summary>
///     美国节点入站响应流式压缩特性包装器（完整接管 <see cref="IHttpResponseBodyFeature" />，
///     同时兼容 Stream 与 PipeWriter 写入路径，并在首次写出时动态决定压缩或零开销直通）。
/// </summary>
internal sealed class PeerCompressingResponseBodyFeature : Stream, IHttpResponseBodyFeature
{
    private readonly HttpContext _context;
    private readonly IHttpResponseBodyFeature _inner;
    private readonly PeerCompressionMode _mode;

    private bool _decided;
    private bool _compressing;
    private BrotliStream? _brotli;
    private PipeWriter? _pipeWriter;
    private bool _completed;

    public PeerCompressingResponseBodyFeature(
        HttpContext context,
        IHttpResponseBodyFeature inner,
        PeerCompressionMode mode)
    {
        _context = context;
        _inner = inner;
        _mode = mode;
    }

    public Stream Stream => this;

    public PipeWriter Writer => _pipeWriter ??= PipeWriter.Create(this, new StreamPipeWriterOptions(leaveOpen: true));

    public void DisableBuffering() => _inner.DisableBuffering();

    public Task StartAsync(CancellationToken cancellationToken = default)
    {
        EnsureDecision();
        return _inner.StartAsync(cancellationToken);
    }

    public async Task SendFileAsync(string path, long offset, long? count, CancellationToken cancellationToken = default)
    {
        EnsureDecision();
        if (!_compressing)
        {
            await _inner.SendFileAsync(path, offset, count, cancellationToken).ConfigureAwait(false);
            return;
        }

        await using var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 64 * 1024,
            FileOptions.Asynchronous | FileOptions.SequentialScan);
        if (offset > 0) file.Seek(offset, SeekOrigin.Begin);

        var buffer = ArrayPool<byte>.Shared.Rent(64 * 1024);
        try
        {
            var remaining = count ?? long.MaxValue;
            while (remaining > 0)
            {
                var toRead = (int)Math.Min(buffer.Length, remaining);
                var read = await file.ReadAsync(buffer.AsMemory(0, toRead), cancellationToken).ConfigureAwait(false);
                if (read == 0) break;

                await _brotli!.WriteAsync(buffer.AsMemory(0, read), cancellationToken).ConfigureAwait(false);
                remaining -= read;
            }
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }

    public async Task CompleteAsync()
    {
        if (_completed) return;
        _completed = true;

        if (_pipeWriter is not null)
            await _pipeWriter.CompleteAsync().ConfigureAwait(false);

        if (_brotli is not null)
        {
            await _brotli.DisposeAsync().ConfigureAwait(false);
            _brotli = null;
        }

        await _inner.CompleteAsync().ConfigureAwait(false);
    }

    public async ValueTask FinishAsync()
    {
        if (_pipeWriter is not null)
            await _pipeWriter.FlushAsync().ConfigureAwait(false);

        if (_brotli is not null)
        {
            await _brotli.DisposeAsync().ConfigureAwait(false);
            _brotli = null;
        }
    }

    /// <summary>
    ///     异常中止时的兜底清理：确保原生 Brotli 编码器句柄立即释放而不泄漏到终结器队列。
    /// </summary>
    public void CleanupRemaining()
    {
        var brotli = _brotli;
        _brotli = null;
        if (brotli is null) return;

        try
        {
            brotli.Dispose();
        }
        catch
        {
            // 客户端断连或底层流已中止时忽略尾帧写出异常，核心目标是释放原生编码器句柄
        }
    }

    private void EnsureDecision()
    {
        if (_decided) return;
        _decided = true;

        if (!_context.Response.HasStarted &&
            PeerCompression.ShouldCompressResponse(_context.Request, _context.Response, _mode))
        {
            _compressing = true;
            _context.Response.Headers.ContentLength = null;
            _context.Response.Headers[PeerProtocol.ResponseEncodingHeader] = PeerProtocol.BrotliEncoding;
            _brotli = new BrotliStream(_inner.Stream, CompressionLevel.Fastest, leaveOpen: true);
        }
    }

    public override bool CanRead => false;
    public override bool CanSeek => false;
    public override bool CanWrite => true;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();

    public override void Flush()
    {
        if (_decided) (_brotli ?? _inner.Stream).Flush();
    }

    public override Task FlushAsync(CancellationToken cancellationToken)
    {
        if (!_decided) return _inner.Stream.FlushAsync(cancellationToken);
        return (_brotli ?? _inner.Stream).FlushAsync(cancellationToken);
    }

    public override void Write(byte[] buffer, int offset, int count)
    {
        EnsureDecision();
        (_brotli ?? _inner.Stream).Write(buffer, offset, count);
    }

    public override void Write(ReadOnlySpan<byte> buffer)
    {
        EnsureDecision();
        (_brotli ?? _inner.Stream).Write(buffer);
    }

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        EnsureDecision();
        return (_brotli ?? _inner.Stream).WriteAsync(buffer, offset, count, cancellationToken);
    }

    public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        EnsureDecision();
        return (_brotli ?? _inner.Stream).WriteAsync(buffer, cancellationToken);
    }
}

internal sealed class CountingWriteStream(Stream inner) : Stream
{
    public long BytesWritten { get; private set; }

    public override bool CanRead => false;
    public override bool CanSeek => false;
    public override bool CanWrite => true;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

    public override void Flush() => inner.Flush();
    public override Task FlushAsync(CancellationToken cancellationToken) => inner.FlushAsync(cancellationToken);
    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();

    public override void Write(byte[] buffer, int offset, int count)
    {
        BytesWritten += count;
        inner.Write(buffer, offset, count);
    }

    public override void Write(ReadOnlySpan<byte> buffer)
    {
        BytesWritten += buffer.Length;
        inner.Write(buffer);
    }

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        BytesWritten += count;
        return inner.WriteAsync(buffer, offset, count, cancellationToken);
    }

    public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        BytesWritten += buffer.Length;
        return inner.WriteAsync(buffer, cancellationToken);
    }
}
