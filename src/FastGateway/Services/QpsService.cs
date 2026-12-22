using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Diagnostics;
using System.Collections.Concurrent;
using FastGateway.Dto;
using FastGateway.Infrastructure;

namespace FastGateway.Services;

public sealed class QpsItem
{
    // 64 字节缓存行填充：隔离高并发热写原子计数，避免多核伪共享导致缓存行乒乓
    [StructLayout(LayoutKind.Explicit, Size = 64)]
    private struct PaddedLong
    {
        [FieldOffset(0)]
        public long Value;
    }

    private static readonly long WindowTicks = Stopwatch.Frequency * 3;
    private static readonly double InvFrequency = 1.0 / Stopwatch.Frequency;

    private int _lastQps; // last calculated 3s average QPS
    private PaddedLong _totalRequests;
    private PaddedLong _successRequests;
    private PaddedLong _failedRequests;

    // 响应时间环形缓冲：容量 2 的幂，写入方仅一次 Interlocked + 数组写，
    // 替代 ConcurrentQueue 的节点分配与 O(n) Count 修剪
    private const int ResponseTimeCapacity = 1024;
    private readonly long[] _responseTimes = new long[ResponseTimeCapacity];
    private PaddedLong _responseTimeSequence;

    // 3s window tracking (lock-free)
    private PaddedLong _windowRequestCount; // requests accumulated in current window
    private PaddedLong _windowStartTicks = new() { Value = Stopwatch.GetTimestamp() };

    // 缓存最近 50 次 QPS 数据
    private readonly ConcurrentQueue<QpsHistoryItem> _qpsHistory = new();

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void IncrementRequests()
    {
        Interlocked.Increment(ref _totalRequests.Value);
        Interlocked.Increment(ref _windowRequestCount.Value);
        TryCalculateWindowQps();
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private void TryCalculateWindowQps()
    {
        // 纯整数快路径：3 秒窗口内不做任何浮点除法或双精度转换
        var start = Volatile.Read(ref _windowStartTicks.Value);
        if (Stopwatch.GetTimestamp() - start < WindowTicks) return;

        RotateWindowSlow();
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private void RotateWindowSlow()
    {
        var nowTicks = Stopwatch.GetTimestamp();
        var start = Volatile.Read(ref _windowStartTicks.Value);
        var delta = nowTicks - start;
        if (delta < WindowTicks) return;

        // Attempt to rotate window atomically
        if (Interlocked.CompareExchange(ref _windowStartTicks.Value, nowTicks, start) == start)
        {
            var windowCount = Interlocked.Exchange(ref _windowRequestCount.Value, 0);
            var elapsedSeconds = delta * InvFrequency;
            var calculatedQps = elapsedSeconds > 0 ? (int)(windowCount / elapsedSeconds) : 0;
            Volatile.Write(ref _lastQps, calculatedQps);

            // 添加到历史记录
            _qpsHistory.Enqueue(new QpsHistoryItem
            {
                Time = DateTime.Now.ToString("HH:mm:ss"),
                Qps = calculatedQps
            });

            // 保持最近 50 条记录
            while (_qpsHistory.Count > 50)
            {
                _qpsHistory.TryDequeue(out _);
            }
        }
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void IncrementSuccessRequests()
    {
        Interlocked.Increment(ref _successRequests.Value);
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void IncrementFailedRequests()
    {
        Interlocked.Increment(ref _failedRequests.Value);
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void RecordResponseTime(long milliseconds)
    {
        var seq = Interlocked.Increment(ref _responseTimeSequence.Value) - 1;
        Volatile.Write(ref _responseTimes[seq & (ResponseTimeCapacity - 1)], milliseconds);
    }

    // Manual trigger (e.g., timer) to ensure QPS updates even during idle periods
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void CalculateQps()
    {
        TryCalculateWindowQps();
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public int GetQps()
    {
        // Ensure we refresh if window elapsed without new requests
        TryCalculateWindowQps();
        return Volatile.Read(ref _lastQps);
    }

    public (long total, long success, long failed) GetRequestCounts()
    {
        return (
            Volatile.Read(ref _totalRequests.Value),
            Volatile.Read(ref _successRequests.Value),
            Volatile.Read(ref _failedRequests.Value));
    }

    public ResponseTimeStats GetResponseTimeStats()
    {
        var count = (int)Math.Min(Volatile.Read(ref _responseTimeSequence.Value), ResponseTimeCapacity);
        if (count == 0)
        {
            return new ResponseTimeStats(0, 0, 0, 0, 0);
        }

        // 读侧仅为仪表盘每 3 秒轮询，快照时单趟累加均值避免额外 LINQ 遍历
        var times = new long[count];
        long sum = 0;
        for (var i = 0; i < count; i++)
        {
            var value = Volatile.Read(ref _responseTimes[i]);
            times[i] = value;
            sum += value;
        }

        Array.Sort(times);
        var avg = sum / count;
        var min = times[0];
        var max = times[^1];
        var p95Index = (int)(times.Length * 0.95);
        var p99Index = (int)(times.Length * 0.99);
        var p95 = times[Math.Min(p95Index, times.Length - 1)];
        var p99 = times[Math.Min(p99Index, times.Length - 1)];

        return new ResponseTimeStats(avg, p95, p99, min, max);
    }
    
    public QpsHistoryItem[] GetQpsHistory()
    {
        return _qpsHistory.ToArray();
    }
}

public record QpsHistoryItem
{
    public string Time { get; init; } = string.Empty;
    public int Qps { get; init; }
}

public record ResponseTimeStats(long Avg, long P95, long P99, long Min, long Max);

public static class SystemMonitorService
{
    // PerformanceCounter 依赖反射、不兼容 Native AOT，故仅在 Windows 目标编译（WINDOWS 常量由 csproj 按 RID 定义）。
    // 非 Windows 构建根本不引用该包，计数器恒不可用，CPU/磁盘 IO 统计降级为 0。
#if WINDOWS
    private static readonly Lazy<PerformanceCounter> _cpuCounter = new(() =>
        new PerformanceCounter("Processor", "% Processor Time", "_Total"));
    private static readonly Lazy<PerformanceCounter> _memoryCounter = new(() =>
        new PerformanceCounter("Memory", "Available MBytes"));
    private static readonly Lazy<PerformanceCounter> _diskReadCounter = new(() =>
        new PerformanceCounter("PhysicalDisk", "Disk Read Bytes/sec", "_Total"));
    private static readonly Lazy<PerformanceCounter> _diskWriteCounter = new(() =>
        new PerformanceCounter("PhysicalDisk", "Disk Write Bytes/sec", "_Total"));

    private static bool _performanceCountersAvailable = OperatingSystem.IsWindows();
    private static bool _diskCountersAvailable = OperatingSystem.IsWindows();
#else
    // 非 Windows：计数器不可用，字段保留以便其余逻辑无需分支判断。
    private const bool _performanceCountersAvailable = false;
    private const bool _diskCountersAvailable = false;
#endif

#if WINDOWS
    static SystemMonitorService()
    {
        try
        {
            if (_performanceCountersAvailable)
            {
                _cpuCounter.Value.NextValue();
                _memoryCounter.Value.NextValue();
            }
        }
        catch
        {
            _performanceCountersAvailable = false;
        }

        try
        {
            if (_diskCountersAvailable)
            {
                _diskReadCounter.Value.NextValue();
                _diskWriteCounter.Value.NextValue();
            }
        }
        catch
        {
            _diskCountersAvailable = false;
        }
    }
#endif

    public static SystemStats GetSystemStats()
    {
        try
        {
            float cpuUsage = 0;
            float availableMemoryMB = 0;
            long diskReadBytesPerSec = 0;
            long diskWriteBytesPerSec = 0;

#if WINDOWS
            if (_performanceCountersAvailable)
            {
                try
                {
                    cpuUsage = _cpuCounter.Value.NextValue();
                    availableMemoryMB = _memoryCounter.Value.NextValue();
                }
                catch
                {
                    _performanceCountersAvailable = false;
                }
            }

            if (_diskCountersAvailable)
            {
                try
                {
                    diskReadBytesPerSec = (long)_diskReadCounter.Value.NextValue();
                    diskWriteBytesPerSec = (long)_diskWriteCounter.Value.NextValue();
                }
                catch
                {
                    _diskCountersAvailable = false;
                }
            }
#endif

            var totalMemoryBytes = GC.GetTotalMemory(false);
            var workingSetBytes = Environment.WorkingSet;

            long totalSystemMemoryBytes;
            long availableSystemMemoryBytes;

            if (!TryGetSystemMemoryBytes(out totalSystemMemoryBytes, out availableSystemMemoryBytes))
            {
                if (_performanceCountersAvailable && availableMemoryMB > 0)
                {
                    availableSystemMemoryBytes = (long)(availableMemoryMB * 1024 * 1024);
                    totalSystemMemoryBytes = availableSystemMemoryBytes + workingSetBytes;
                }
                else
                {
                    totalSystemMemoryBytes = Math.Max(workingSetBytes * 4, workingSetBytes);
                    availableSystemMemoryBytes = Math.Max(0, totalSystemMemoryBytes - workingSetBytes);
                }
            }

            var usedSystemMemoryBytes = Math.Max(0, totalSystemMemoryBytes - availableSystemMemoryBytes);
            var memoryUsagePercent = totalSystemMemoryBytes > 0
                ? Math.Min((double)usedSystemMemoryBytes / totalSystemMemoryBytes * 100, 100)
                : 0;

            return new SystemStats(
                CpuUsage: cpuUsage,
                MemoryUsagePercent: memoryUsagePercent,
                TotalMemoryBytes: totalSystemMemoryBytes,
                UsedMemoryBytes: usedSystemMemoryBytes,
                AvailableMemoryBytes: availableSystemMemoryBytes,
                ProcessorCount: Environment.ProcessorCount,
                WorkingSetBytes: workingSetBytes,
                GCMemoryBytes: totalMemoryBytes,
                DiskReadBytesPerSec: diskReadBytesPerSec,
                DiskWriteBytesPerSec: diskWriteBytesPerSec
            );
        }
        catch
        {
            var workingSetBytes = Environment.WorkingSet;
            var gcMemoryBytes = GC.GetTotalMemory(false);

            return new SystemStats(
                CpuUsage: 0,
                MemoryUsagePercent: 0,
                TotalMemoryBytes: workingSetBytes,
                UsedMemoryBytes: workingSetBytes,
                AvailableMemoryBytes: 0,
                ProcessorCount: Environment.ProcessorCount,
                WorkingSetBytes: workingSetBytes,
                GCMemoryBytes: gcMemoryBytes,
                DiskReadBytesPerSec: 0,
                DiskWriteBytesPerSec: 0
            );
        }
    }

    private static bool TryGetSystemMemoryBytes(out long totalBytes, out long availableBytes)
    {
        totalBytes = 0;
        availableBytes = 0;

        if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
        {
            return TryGetWindowsMemoryBytes(out totalBytes, out availableBytes);
        }

        if (RuntimeInformation.IsOSPlatform(OSPlatform.Linux))
        {
            return TryGetLinuxMemoryBytes(out totalBytes, out availableBytes);
        }

        return false;
    }

    private static bool TryGetWindowsMemoryBytes(out long totalBytes, out long availableBytes)
    {
        totalBytes = 0;
        availableBytes = 0;

        try
        {
            var memoryInfo = new MEMORY_INFO();
            memoryInfo.DWLength = (uint)Marshal.SizeOf(memoryInfo);
            if (!GlobalMemoryStatusEx(ref memoryInfo))
            {
                return false;
            }

            totalBytes = (long)memoryInfo.ullTotalPhys;
            availableBytes = (long)memoryInfo.ullAvailPhys;
            return totalBytes > 0 && availableBytes >= 0;
        }
        catch
        {
            return false;
        }
    }

    private static bool TryGetLinuxMemoryBytes(out long totalBytes, out long availableBytes)
    {
        totalBytes = 0;
        availableBytes = 0;

        try
        {
            if (!File.Exists("/proc/meminfo"))
            {
                return false;
            }

            foreach (var line in File.ReadLines("/proc/meminfo"))
            {
                if (line.StartsWith("MemTotal:", StringComparison.Ordinal))
                {
                    totalBytes = ParseMeminfoLineToBytes(line);
                }
                else if (line.StartsWith("MemAvailable:", StringComparison.Ordinal))
                {
                    availableBytes = ParseMeminfoLineToBytes(line);
                }

                if (totalBytes > 0 && availableBytes > 0)
                {
                    break;
                }
            }

            return totalBytes > 0 && availableBytes > 0;
        }
        catch
        {
            return false;
        }
    }

    private static long ParseMeminfoLineToBytes(string line)
    {
        var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2)
        {
            return 0;
        }

        return long.TryParse(parts[1], out var kb) ? kb * 1024 : 0;
    }

    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MEMORY_INFO mi);

    [StructLayout(LayoutKind.Sequential)]
    private struct MEMORY_INFO
    {
        public uint DWLength;
        public uint DWMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPagefile;
        public ulong ullAvailPagefile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }
}

public record SystemStats(
    float CpuUsage,
    double MemoryUsagePercent,
    long TotalMemoryBytes,
    long UsedMemoryBytes,
    long AvailableMemoryBytes,
    int ProcessorCount,
    long WorkingSetBytes,
    long GCMemoryBytes,
    long DiskReadBytesPerSec,
    long DiskWriteBytesPerSec
);

public static class QpsService
{
    private static readonly QpsItem QpsItem = new();
    private static readonly DateTime _startTime = DateTime.UtcNow;

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static void IncrementServiceRequests()
    {
        QpsItem.IncrementRequests();
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static void RecordSuccessRequest(long responseTimeMs)
    {
        QpsItem.IncrementSuccessRequests();
        QpsItem.RecordResponseTime(responseTimeMs);
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static void RecordFailedRequest(long responseTimeMs = 0)
    {
        QpsItem.IncrementFailedRequests();
        if (responseTimeMs > 0)
        {
            QpsItem.RecordResponseTime(responseTimeMs);
        }
    }

    public static void CalculateServiceQps()
    {
        QpsItem.CalculateQps();
    }

    public static int GetServiceQps()
    {
        return QpsItem.GetQps();
    }

    public static (long total, long success, long failed) GetRequestCounts()
    {
        return QpsItem.GetRequestCounts();
    }

    public static ResponseTimeStats GetResponseTimeStats()
    {
        return QpsItem.GetResponseTimeStats();
    }

    public static QpsHistoryItem[] GetQpsHistory()
    {
        return QpsItem.GetQpsHistory();
    }

    public static TimeSpan GetUptime()
    {
        return DateTime.UtcNow - _startTime;
    }
}

public static class ApiQpsService
{
    public static IEndpointRouteBuilder MapApiQpsService(this IEndpointRouteBuilder app)
    {
        var qpsService = app.MapGroup("/api/v1/qps")
            .WithTags("QPS")
            .WithDescription("QPS管理")
            .RequireAuthorization()
            .WithDisplayName("QPS");

        qpsService.MapGet(string.Empty, GetAsync)
            .WithDescription("获取QPS")
            .WithDisplayName("获取QPS")
            .WithTags("QPS");

        return app;
    }

    public static async Task GetAsync(HttpContext context)
    {
        try
        {
            var systemStats = SystemMonitorService.GetSystemStats();
            var requestCounts = QpsService.GetRequestCounts();
            var responseTimeStats = QpsService.GetResponseTimeStats();
            var qpsHistory = QpsService.GetQpsHistory();
            var uptime = QpsService.GetUptime();

            var data = new QpsRealtimeDto
            {
                Qps = QpsService.GetServiceQps(), // 3s average QPS
                QpsHistory = qpsHistory
                    .Select(h => new QpsHistoryPointDto { Time = h.Time, Qps = h.Qps })
                    .ToArray(),
                Now = DateTime.Now.ToString("HH:mm:ss"),
                Requests = new QpsRequestsDto
                {
                    Total = requestCounts.total,
                    Success = requestCounts.success,
                    Failed = requestCounts.failed,
                    SuccessRate = requestCounts.total > 0
                        ? Math.Round((double)requestCounts.success / requestCounts.total * 100, 2)
                        : 0.0
                },
                ResponseTime = new QpsResponseTimeDto
                {
                    Avg = responseTimeStats.Avg,
                    P95 = responseTimeStats.P95,
                    P99 = responseTimeStats.P99,
                    Min = responseTimeStats.Min,
                    Max = responseTimeStats.Max
                },
                System = new QpsSystemDto
                {
                    Cpu = new QpsCpuDto
                    {
                        Usage = Math.Round(systemStats.CpuUsage, 2),
                        Cores = systemStats.ProcessorCount
                    },
                    Memory = new QpsMemoryDto
                    {
                        Usage = Math.Round(systemStats.MemoryUsagePercent, 2),
                        Total = systemStats.TotalMemoryBytes,
                        Used = systemStats.UsedMemoryBytes,
                        Available = systemStats.AvailableMemoryBytes,
                        WorkingSet = systemStats.WorkingSetBytes,
                        Gc = systemStats.GCMemoryBytes
                    },
                    Disk = new QpsDiskDto
                    {
                        ReadBytesPerSec = systemStats.DiskReadBytesPerSec,
                        WriteBytesPerSec = systemStats.DiskWriteBytesPerSec
                    }
                },
                Service = new QpsServiceDto
                {
                    IsOnline = true,
                    Uptime = new QpsUptimeDto
                    {
                        Days = uptime.Days,
                        Hours = uptime.Hours,
                        Minutes = uptime.Minutes,
                        Seconds = uptime.Seconds,
                        TotalSeconds = (long)uptime.TotalSeconds
                    },
                    LastUpdate = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                }
            };

            await context.Response.WriteAsJsonAsync(data, AppJsonContext.Default.QpsRealtimeDto);
        }
        finally { }
    }
}
