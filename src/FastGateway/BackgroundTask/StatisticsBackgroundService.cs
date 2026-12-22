using System.Buffers;
using System.Globalization;
using System.IO.Hashing;
using System.Runtime.InteropServices;
using System.Text;
using FastGateway.Services;
using FastGateway.Services.Statistics;
using Microsoft.Data.Sqlite;
using static FastGateway.Services.Statistics.SqlRunner;

namespace FastGateway.BackgroundTask;

/// <summary>
///     统计后台消费者：单读者批量消费采集通道，完成 geo/UA 富化后在单事务内
///     批量写入明细、分钟/小时聚合桶、维度聚合与每日唯一集合，并负责保留期清理。
/// </summary>
public sealed class StatisticsBackgroundService(
    ILogger<StatisticsBackgroundService> logger,
    ConfigurationService configurationService) : BackgroundService
{
    private const int BatchSize = 500;
    private const int BatchDelayMs = 1000;
    private const int RawRetentionDays = 7; // 仅用于一次性地理回填的时间窗口，清理保留期见 LogRetention
    private const int AggRetentionDays = 90;
    private const int DimKeyLimitPerBucket = 300;
    private const string DimOverflowKey = "__other__";
    private const int MetaFlushBatches = 60;
    private const string GeoZhBackfillMetaKey = "geo_zh_country_v1_completed";

    // 预缓存 HTTP 状态码文本（100..599），避免每条日志 ToString() 分配
    private static readonly string[] StatusCodeStrings = BuildStatusCodeStrings();

    private static string[] BuildStatusCodeStrings()
    {
        var arr = new string[500];
        for (var i = 0; i < arr.Length; i++)
            arr[i] = (i + 100).ToString(CultureInfo.InvariantCulture);
        return arr;
    }

    private static string FormatStatusCode(int status)
    {
        var index = status - 100;
        return (uint)index < (uint)StatusCodeStrings.Length
            ? StatusCodeStrings[index]
            : status.ToString(CultureInfo.InvariantCulture);
    }

    // 无界维度基数限制追踪（当前小时内 (bucket,host,type) 已见 key 集合）
    private readonly Dictionary<(long Bucket, string Host, int Type), HashSet<string>> _dimKeyTracker = new();

    // 当日唯一集合（day → (host,kind) → 已写入哈希），避免重复写库
    private readonly Dictionary<int, Dictionary<(string Host, int Kind), HashSet<long>>> _uniqueSeen = new();

    // 单个 (day, host, kind) 去重集合的内存上限（50 万条 long 的 HashSet 约 12MB）
    private const int UniqueSeenLimit = 500_000;

    private long _lastCleanupTs;
    private int _batchesSinceMetaFlush;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        GeoIpService.Initialize(logger);
        LogRetention.Refresh(configurationService);

        while (!stoppingToken.IsCancellationRequested && !StatisticsDb.IsAvailable)
        {
            StatisticsDb.Initialize(logger);
            if (StatisticsDb.IsAvailable) break;

            logger.LogWarning("统计数据库暂不可用，30 秒后重试。{Reason}", StatisticsDb.UnavailableReason);
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(30), stoppingToken);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }

        if (!StatisticsDb.IsAvailable) return;

        // 地理回填属非关键的一次性数据修复，任何异常都不得拖垮宿主
        // （BackgroundServiceExceptionBehavior 默认 StopHost 会连带停掉整个网关）
        try
        {
            BackfillGeoLocalization();
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "地理统计回填失败，已跳过（不影响网关运行）");
        }

        logger.LogInformation("统计后台服务已启动");

        SqliteConnection? connection = null;
        var batch = new List<RequestStatEntry>(BatchSize);

        try
        {
            connection = StatisticsDb.OpenWriteConnection();
            _lastCleanupTs = ReadMetaLong(connection, "last_cleanup_ts");

            var reader = StatisticsCollector.Reader;

            while (!stoppingToken.IsCancellationRequested)
            {
                if (!await reader.WaitToReadAsync(stoppingToken)) break;

                batch.Clear();
                while (batch.Count < BatchSize && reader.TryRead(out var entry)) batch.Add(entry);

                // 未凑满一批则等一个批处理周期再补齐，摊薄事务开销
                if (batch.Count < BatchSize)
                {
                    try
                    {
                        await Task.Delay(BatchDelayMs, stoppingToken);
                    }
                    catch (OperationCanceledException)
                    {
                        // 停机前落盘已读取的数据
                    }

                    while (batch.Count < BatchSize && reader.TryRead(out var entry)) batch.Add(entry);
                }

                if (batch.Count == 0) continue;

                try
                {
                    WriteBatch(connection, batch);
                }
                catch (Exception ex)
                {
                    logger.LogError(ex, "统计批量写入失败，丢弃 {Count} 条", batch.Count);
                }

                if (++_batchesSinceMetaFlush >= MetaFlushBatches)
                {
                    _batchesSinceMetaFlush = 0;
                    TryFlushMeta(connection);
                }

                var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                if (now - _lastCleanupTs >= 3600)
                {
                    _lastCleanupTs = now;
                    TryCleanup(connection, now);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // 正常停机
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "统计后台服务异常退出");
        }
        finally
        {
            connection?.Dispose();
        }
    }

    private void BackfillGeoLocalization()
    {
        if (!GeoIpService.IsReady)
        {
            logger.LogWarning("ip2region.xdb 不可用，跳过地理统计回填");
            return;
        }

        using var connection = StatisticsDb.OpenWriteConnection();
        var completed = ExecuteScalarString(connection,
            "SELECT value FROM stat_meta WHERE key = @key", parameters: [new P("@key", GeoZhBackfillMetaKey)]);
        if (completed == "1") return;

        var startTs = DateTimeOffset.UtcNow.AddDays(-RawRetentionDays).ToUnixTimeSeconds();
        var bucketStart = startTs / 3600 * 3600;
        var rows = Query(connection,
            "SELECT id AS Id, ip AS Ip FROM request_log WHERE ts >= @startTs",
            r => new GeoBackfillRow { Id = r.GetLong(0), Ip = r.GetStringOrEmpty(1) },
            parameters: [new P("@startTs", startTs)]);

        using var transaction = connection.BeginTransaction();
        foreach (var row in rows)
        {
            var (country, province) = GeoIpService.Resolve(row.Ip);
            Execute(connection,
                "UPDATE request_log SET country = @country, province = @province WHERE id = @id",
                transaction,
                new P("@country", country), new P("@province", province), new P("@id", row.Id));
        }

        // 旧聚合里可能残留英文国名；超过 7 天且无 IP 的记录仅做名称归一
        var englishCountries = Query(connection,
            """
            SELECT DISTINCT dim_key FROM stat_dim
            WHERE dim_type = @dimType AND dim_key GLOB '*[A-Za-z]*'
            """,
            r => r.GetStringOrEmpty(0),
            transaction, new P("@dimType", StatDimType.Country));
        foreach (var oldName in englishCountries)
        {
            var zh = GeoIpService.NormalizeCountryName(oldName);
            if (zh == oldName) continue;
            Execute(connection,
                """
                UPDATE stat_dim
                SET dim_key = @zh
                WHERE dim_type = @dimType AND dim_key = @oldName
                  AND NOT EXISTS (
                      SELECT 1 FROM stat_dim x
                      WHERE x.bucket = stat_dim.bucket AND x.host = stat_dim.host
                        AND x.dim_type = stat_dim.dim_type AND x.dim_key = @zh)
                """,
                transaction,
                new P("@zh", zh), new P("@oldName", oldName), new P("@dimType", StatDimType.Country));
            Execute(connection,
                """
                UPDATE stat_dim
                SET cnt = cnt + (
                        SELECT COALESCE(SUM(s.cnt), 0) FROM stat_dim s
                        WHERE s.bucket = stat_dim.bucket AND s.host = stat_dim.host
                          AND s.dim_type = stat_dim.dim_type AND s.dim_key = @oldName),
                    blocked = blocked + (
                        SELECT COALESCE(SUM(s.blocked), 0) FROM stat_dim s
                        WHERE s.bucket = stat_dim.bucket AND s.host = stat_dim.host
                          AND s.dim_type = stat_dim.dim_type AND s.dim_key = @oldName)
                WHERE dim_type = @dimType AND dim_key = @zh
                """,
                transaction,
                new P("@zh", zh), new P("@oldName", oldName), new P("@dimType", StatDimType.Country));
            Execute(connection,
                "DELETE FROM stat_dim WHERE dim_type = @dimType AND dim_key = @oldName",
                transaction,
                new P("@dimType", StatDimType.Country), new P("@oldName", oldName));
        }

        Execute(connection,
            """
            DELETE FROM stat_dim
            WHERE (dim_type = @countryType OR dim_type = @provinceType)
              AND bucket >= @bucketStart
            """,
            transaction,
            new P("@countryType", StatDimType.Country),
            new P("@provinceType", StatDimType.Province),
            new P("@bucketStart", bucketStart));
        Execute(connection,
            """
            INSERT INTO stat_dim (bucket, host, dim_type, dim_key, cnt, blocked)
            SELECT ts / 3600 * 3600, host, @countryType, country, COUNT(*),
                   SUM(CASE WHEN blocked != 0 THEN 1 ELSE 0 END)
            FROM request_log
            WHERE ts >= @startTs AND country != ''
            GROUP BY ts / 3600 * 3600, host, country
            UNION ALL
            SELECT ts / 3600 * 3600, '', @countryType, country, COUNT(*),
                   SUM(CASE WHEN blocked != 0 THEN 1 ELSE 0 END)
            FROM request_log
            WHERE ts >= @startTs AND country != ''
            GROUP BY ts / 3600 * 3600, country
            UNION ALL
            SELECT ts / 3600 * 3600, host, @provinceType, province, COUNT(*),
                   SUM(CASE WHEN blocked != 0 THEN 1 ELSE 0 END)
            FROM request_log
            WHERE ts >= @startTs AND country = @china AND province != ''
            GROUP BY ts / 3600 * 3600, host, province
            UNION ALL
            SELECT ts / 3600 * 3600, '', @provinceType, province, COUNT(*),
                   SUM(CASE WHEN blocked != 0 THEN 1 ELSE 0 END)
            FROM request_log
            WHERE ts >= @startTs AND country = @china AND province != ''
            GROUP BY ts / 3600 * 3600, province
            ON CONFLICT (bucket, host, dim_type, dim_key) DO UPDATE SET
                cnt = cnt + excluded.cnt, blocked = blocked + excluded.blocked
            """,
            transaction,
            new P("@countryType", StatDimType.Country),
            new P("@provinceType", StatDimType.Province),
            new P("@startTs", startTs),
            new P("@china", GeoIpService.China));
        Execute(connection,
            "INSERT INTO stat_meta (key, value) VALUES (@key, '1') ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            transaction,
            new P("@key", GeoZhBackfillMetaKey));
        transaction.Commit();

        logger.LogInformation("已回填 {Count} 条最近 {Days} 天的中文地理统计", rows.Count, RawRetentionDays);
    }

    private void WriteBatch(SqliteConnection connection, List<RequestStatEntry> batch)
    {
        List<RequestLogRow> rows = [with(capacity: batch.Count)];
        var buckets = new Dictionary<(int Granularity, long Bucket, string Host), BucketAgg>();
        var dims = new Dictionary<(long Bucket, string Host, int Type, string Key), DimAgg>();
        List<UniqueRow> uniques = [with(capacity: batch.Count * 2)];

        foreach (var entry in batch) Accumulate(entry, rows, buckets, dims, uniques);

        using var transaction = connection.BeginTransaction();

        ExecuteBatch(connection,
            """
            INSERT INTO request_log
                (ts, server_id, host, path, method, status, elapsed_ms, ip, country, province,
                 os, browser, visitor_hash, referer_host, referer_url, blocked, is_page)
            VALUES
                (@Ts, @ServerId, @Host, @Path, @Method, @Status, @ElapsedMs, @Ip, @Country, @Province,
                 @Os, @Browser, @VisitorHash, @RefererHost, @RefererUrl, @Blocked, @IsPage)
            """, transaction, rows, static (cmd, row) =>
            {
                cmd.SetParam("@Ts", row.Ts);
                cmd.SetParam("@ServerId", row.ServerId);
                cmd.SetParam("@Host", row.Host);
                cmd.SetParam("@Path", row.Path);
                cmd.SetParam("@Method", row.Method);
                cmd.SetParam("@Status", row.Status);
                cmd.SetParam("@ElapsedMs", row.ElapsedMs);
                cmd.SetParam("@Ip", row.Ip);
                cmd.SetParam("@Country", row.Country);
                cmd.SetParam("@Province", row.Province);
                cmd.SetParam("@Os", row.Os);
                cmd.SetParam("@Browser", row.Browser);
                cmd.SetParam("@VisitorHash", row.VisitorHash);
                cmd.SetParam("@RefererHost", row.RefererHost);
                cmd.SetParam("@RefererUrl", row.RefererUrl);
                cmd.SetParam("@Blocked", row.Blocked);
                cmd.SetParam("@IsPage", row.IsPage);
            });

        ExecuteBatch(connection,
            """
            INSERT INTO stat_bucket
                (granularity, bucket, host, requests, page_views, blocked, blocked_403, blocked_429, blocked_bot,
                 status_2xx, status_3xx, status_4xx, status_5xx, elapsed_sum)
            VALUES
                (@Granularity, @Bucket, @Host, @Requests, @PageViews, @Blocked, @Blocked403, @Blocked429, @BlockedBot,
                 @Status2xx, @Status3xx, @Status4xx, @Status5xx, @ElapsedSum)
            ON CONFLICT (granularity, bucket, host) DO UPDATE SET
                requests    = requests    + excluded.requests,
                page_views  = page_views  + excluded.page_views,
                blocked     = blocked     + excluded.blocked,
                blocked_403 = blocked_403 + excluded.blocked_403,
                blocked_429 = blocked_429 + excluded.blocked_429,
                blocked_bot = blocked_bot + excluded.blocked_bot,
                status_2xx  = status_2xx  + excluded.status_2xx,
                status_3xx  = status_3xx  + excluded.status_3xx,
                status_4xx  = status_4xx  + excluded.status_4xx,
                status_5xx  = status_5xx  + excluded.status_5xx,
                elapsed_sum = elapsed_sum + excluded.elapsed_sum
            """, transaction, buckets, static (cmd, pair) =>
            {
                cmd.SetParam("@Granularity", pair.Key.Granularity);
                cmd.SetParam("@Bucket", pair.Key.Bucket);
                cmd.SetParam("@Host", pair.Key.Host);
                cmd.SetParam("@Requests", pair.Value.Requests);
                cmd.SetParam("@PageViews", pair.Value.PageViews);
                cmd.SetParam("@Blocked", pair.Value.Blocked);
                cmd.SetParam("@Blocked403", pair.Value.Blocked403);
                cmd.SetParam("@Blocked429", pair.Value.Blocked429);
                cmd.SetParam("@BlockedBot", pair.Value.BlockedBot);
                cmd.SetParam("@Status2xx", pair.Value.Status2xx);
                cmd.SetParam("@Status3xx", pair.Value.Status3xx);
                cmd.SetParam("@Status4xx", pair.Value.Status4xx);
                cmd.SetParam("@Status5xx", pair.Value.Status5xx);
                cmd.SetParam("@ElapsedSum", pair.Value.ElapsedSum);
            });

        ExecuteBatch(connection,
            """
            INSERT INTO stat_dim (bucket, host, dim_type, dim_key, cnt, blocked)
            VALUES (@Bucket, @Host, @Type, @Key, @Cnt, @Blocked)
            ON CONFLICT (bucket, host, dim_type, dim_key) DO UPDATE SET
                cnt = cnt + excluded.cnt, blocked = blocked + excluded.blocked
            """, transaction, dims, static (cmd, pair) =>
            {
                cmd.SetParam("@Bucket", pair.Key.Bucket);
                cmd.SetParam("@Host", pair.Key.Host);
                cmd.SetParam("@Type", pair.Key.Type);
                cmd.SetParam("@Key", pair.Key.Key);
                cmd.SetParam("@Cnt", pair.Value.Cnt);
                cmd.SetParam("@Blocked", pair.Value.Blocked);
            });

        ExecuteBatch(connection,
            "INSERT OR IGNORE INTO stat_unique_daily (day, host, kind, hash) VALUES (@Day, @Host, @Kind, @Hash)",
            transaction, uniques, static (cmd, u) =>
            {
                cmd.SetParam("@Day", u.Day);
                cmd.SetParam("@Host", u.Host);
                cmd.SetParam("@Kind", u.Kind);
                cmd.SetParam("@Hash", u.Hash);
            });

        transaction.Commit();
    }

    private void Accumulate(
        in RequestStatEntry entry,
        List<RequestLogRow> rows,
        Dictionary<(int, long, string), BucketAgg> buckets,
        Dictionary<(long, string, int, string), DimAgg> dims,
        List<UniqueRow> uniques)
    {
        var (country, province) = GeoIpService.Resolve(entry.Ip);
        var (os, browser) = UserAgentService.Parse(entry.UserAgent);
        var (refererHost, refererUrl) = ParseReferer(entry.Referer, entry.Host);

        var visitorHash = HashPair(entry.Ip, entry.UserAgent);
        var ipHash = Hash(entry.Ip);
        var statusText = FormatStatusCode(entry.Status);
        var isBlocked = entry.Blocked != 0;

        rows.Add(new RequestLogRow
        {
            Ts = entry.Ts,
            ServerId = entry.ServerId,
            Host = entry.Host,
            Path = entry.Path,
            Method = entry.Method,
            Status = entry.Status,
            ElapsedMs = entry.ElapsedMs,
            Ip = entry.Ip,
            Country = country,
            Province = province,
            Os = os,
            Browser = browser,
            VisitorHash = visitorHash,
            RefererHost = refererHost,
            RefererUrl = refererUrl,
            Blocked = (int)entry.Blocked,
            IsPage = entry.IsPage ? 1 : 0
        });

        var minuteBucket = entry.Ts / 60 * 60;
        var hourBucket = entry.Ts / 3600 * 3600;
        var day = LocalDay(entry.Ts);

        foreach (var host in (ReadOnlySpan<string>)[entry.Host, string.Empty])
        {
            AccumulateBucket(buckets, (1, minuteBucket, host), entry, isBlocked);
            AccumulateBucket(buckets, (2, hourBucket, host), entry, isBlocked);

            AccumulateDim(dims, hourBucket, host, StatDimType.Country, country, isBlocked);
            if (province.Length > 0)
                AccumulateDim(dims, hourBucket, host, StatDimType.Province, province, isBlocked);
            AccumulateDim(dims, hourBucket, host, StatDimType.Os, os, isBlocked);
            AccumulateDim(dims, hourBucket, host, StatDimType.Browser, browser, isBlocked);
            AccumulateDim(dims, hourBucket, host, StatDimType.Status, statusText, isBlocked);
            AccumulateDim(dims, hourBucket, host, StatDimType.Path, entry.Path, isBlocked);
            if (refererHost.Length > 0)
            {
                AccumulateDim(dims, hourBucket, host, StatDimType.RefererHost, refererHost, isBlocked);
                AccumulateDim(dims, hourBucket, host, StatDimType.RefererUrl, refererUrl, isBlocked);
            }

            AccumulateUnique(uniques, day, host, StatUniqueKind.Ip, ipHash);
            AccumulateUnique(uniques, day, host, StatUniqueKind.Visitor, visitorHash);
            if (isBlocked)
                AccumulateUnique(uniques, day, host, StatUniqueKind.BlockedIp, ipHash);
        }
    }

    private static void AccumulateBucket(
        Dictionary<(int, long, string), BucketAgg> buckets,
        (int, long, string) key,
        in RequestStatEntry entry,
        bool isBlocked)
    {
        ref var agg = ref CollectionsMarshal.GetValueRefOrAddDefault(buckets, key, out var exists);
        if (!exists) agg = new BucketAgg();

        agg!.Requests++;
        if (entry.IsPage) agg.PageViews++;
        if (isBlocked)
        {
            agg.Blocked++;
            if (entry.Blocked is (byte)BlockReason.RateLimit or (byte)BlockReason.RiskBlock) agg.Blocked429++;
            else agg.Blocked403++;
            if (entry.Blocked is (byte)BlockReason.BotChallenge or (byte)BlockReason.RiskChallenge) agg.BlockedBot++;
        }

        switch (entry.Status / 100)
        {
            case 2: agg.Status2xx++; break;
            case 3: agg.Status3xx++; break;
            case 4: agg.Status4xx++; break;
            case 5: agg.Status5xx++; break;
        }

        agg.ElapsedSum += entry.ElapsedMs;
    }

    private void AccumulateDim(
        Dictionary<(long, string, int, string), DimAgg> dims,
        long bucket, string host, int type, string key, bool isBlocked)
    {
        key = LimitDimKey(bucket, host, type, key);

        var dimKey = (bucket, host, type, key);
        ref var agg = ref CollectionsMarshal.GetValueRefOrAddDefault(dims, dimKey, out var exists);
        if (!exists) agg = new DimAgg();

        agg!.Cnt++;
        if (isBlocked) agg.Blocked++;
    }

    /// <summary>
    ///     无界维度（path/referer）限制每小时每 host 最多 300 个 distinct key，溢出并入 __other__。
    /// </summary>
    private string LimitDimKey(long bucket, string host, int type, string key)
    {
        if (type is not (StatDimType.RefererHost or StatDimType.RefererUrl or StatDimType.Path)) return key;

        var trackerKey = (bucket, host, type);
        if (!_dimKeyTracker.TryGetValue(trackerKey, out var seen))
        {
            // 新的小时桶出现时清掉过期追踪，控制内存
            if (_dimKeyTracker.Count > 0 && _dimKeyTracker.Keys.First().Bucket != bucket)
                _dimKeyTracker.Clear();

            seen = [];
            _dimKeyTracker[trackerKey] = seen;
        }

        if (seen.Contains(key)) return key;
        if (seen.Count >= DimKeyLimitPerBucket) return DimOverflowKey;

        seen.Add(key);
        return key;
    }

    private void AccumulateUnique(List<UniqueRow> uniques, int day, string host, int kind, long hash)
    {
        if (!_uniqueSeen.TryGetValue(day, out var byHostKind))
        {
            // 只保留当天与前一天（跨零点写入），其余清除
            foreach (var staleDay in _uniqueSeen.Keys.Where(d => d < day - 1).ToArray())
                _uniqueSeen.Remove(staleDay);

            byHostKind = new Dictionary<(string, int), HashSet<long>>();
            _uniqueSeen[day] = byHostKind;
        }

        if (!byHostKind.TryGetValue((host, kind), out var seen))
        {
            seen = [];
            byHostKind[(host, kind)] = seen;
        }

        // 内存封顶：超限后不再去重，直接写库交由 INSERT OR IGNORE 兜底，
        // 防止超大流量站点单日 UV 集合无限膨胀
        if (seen.Count >= UniqueSeenLimit)
        {
            uniques.Add(new UniqueRow(day, host, kind, hash));
            return;
        }

        if (!seen.Add(hash)) return;

        uniques.Add(new UniqueRow(day, host, kind, hash));
    }

    private static (string Host, string Url) ParseReferer(string? referer, string requestHost)
    {
        if (string.IsNullOrEmpty(referer)) return (string.Empty, string.Empty);

        if (!Uri.TryCreate(referer, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            return (string.Empty, string.Empty);

        var host = uri.Host.ToLowerInvariant();

        // 仅记录外部来源
        if (string.Equals(host, requestHost, StringComparison.OrdinalIgnoreCase))
            return (string.Empty, string.Empty);

        var url = referer.Length > 512 ? referer[..512] : referer;
        return (host, url);
    }

    private static long Hash(string value)
    {
        var maxBytes = Encoding.UTF8.GetMaxByteCount(value.Length);
        byte[]? rented = null;
        try
        {
            Span<byte> buf = maxBytes <= 512
                ? stackalloc byte[512]
                : (rented = ArrayPool<byte>.Shared.Rent(maxBytes));
            var written = Encoding.UTF8.GetBytes(value, buf);
            return unchecked((long)XxHash64.HashToUInt64(buf[..written]));
        }
        finally
        {
            if (rented is not null) ArrayPool<byte>.Shared.Return(rented);
        }
    }

    /// <summary>
    ///     等价于 Hash($"{first}|{second}")，但直接在栈/池缓冲区拼接 UTF-8 字节，零字符串与字节数组分配。
    /// </summary>
    private static long HashPair(string first, string? second)
    {
        var secondSpan = second.AsSpan();
        var maxBytes = Encoding.UTF8.GetMaxByteCount(first.Length) + 1 + Encoding.UTF8.GetMaxByteCount(secondSpan.Length);
        byte[]? rented = null;
        try
        {
            Span<byte> buf = maxBytes <= 512
                ? stackalloc byte[512]
                : (rented = ArrayPool<byte>.Shared.Rent(maxBytes));
            var pos = Encoding.UTF8.GetBytes(first, buf);
            buf[pos++] = (byte)'|';
            pos += Encoding.UTF8.GetBytes(secondSpan, buf[pos..]);
            return unchecked((long)XxHash64.HashToUInt64(buf[..pos]));
        }
        finally
        {
            if (rented is not null) ArrayPool<byte>.Shared.Return(rented);
        }
    }

    private static int LocalDay(long ts)
    {
        var local = DateTimeOffset.FromUnixTimeSeconds(ts).ToLocalTime();
        return local.Year * 10000 + local.Month * 100 + local.Day;
    }

    private static long ReadMetaLong(SqliteConnection connection, string key)
    {
        var value = ExecuteScalarString(connection,
            "SELECT value FROM stat_meta WHERE key = @key", parameters: [new P("@key", key)]);
        return long.TryParse(value, out var result) ? result : 0;
    }

    private void TryFlushMeta(SqliteConnection connection)
    {
        try
        {
            Execute(connection,
                "INSERT INTO stat_meta (key, value) VALUES ('dropped_entries_total', @value) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                parameters: [new P("@value", StatisticsCollector.DroppedCount.ToString())]);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "统计元数据写入失败");
        }
    }

    private void TryCleanup(SqliteConnection connection, long now)
    {
        try
        {
            // 每轮清理重读配置，设置变更后最迟一小时生效
            var rawRetentionDays = LogRetention.Refresh(configurationService);
            var rawCutoff = now - rawRetentionDays * 86400L;
            var aggCutoff = now - AggRetentionDays * 86400L;
            var dayCutoff = LocalDay(aggCutoff);

            // 分批删除明细，保持写事务短小
            while (true)
            {
                var deleted = Execute(connection,
                    "DELETE FROM request_log WHERE id IN (SELECT id FROM request_log WHERE ts < @rawCutoff LIMIT 20000)",
                    parameters: [new P("@rawCutoff", rawCutoff)]);
                if (deleted == 0) break;
            }

            Execute(connection, "DELETE FROM stat_bucket WHERE granularity = 1 AND bucket < @rawCutoff",
                parameters: [new P("@rawCutoff", rawCutoff)]);
            Execute(connection, "DELETE FROM stat_bucket WHERE granularity = 2 AND bucket < @aggCutoff",
                parameters: [new P("@aggCutoff", aggCutoff)]);
            Execute(connection, "DELETE FROM stat_dim WHERE bucket < @aggCutoff",
                parameters: [new P("@aggCutoff", aggCutoff)]);
            Execute(connection, "DELETE FROM stat_unique_daily WHERE day < @dayCutoff",
                parameters: [new P("@dayCutoff", dayCutoff)]);

            Execute(connection,
                "INSERT INTO stat_meta (key, value) VALUES ('last_cleanup_ts', @value) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                parameters: [new P("@value", now.ToString())]);

            Execute(connection, "PRAGMA incremental_vacuum(2000);");
            Execute(connection, "PRAGMA wal_checkpoint(PASSIVE);");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "统计数据清理失败");
        }
    }

    private sealed class GeoBackfillRow
    {
        public long Id { get; init; }
        public string Ip { get; init; } = string.Empty;
    }

    /// <summary>request_log 单行写入载荷（替代原匿名对象，AOT 安全）。</summary>
    private readonly struct RequestLogRow
    {
        public long Ts { get; init; }
        public string? ServerId { get; init; }
        public string Host { get; init; }
        public string Path { get; init; }
        public string Method { get; init; }
        public int Status { get; init; }
        public int ElapsedMs { get; init; }
        public string Ip { get; init; }
        public string Country { get; init; }
        public string Province { get; init; }
        public string Os { get; init; }
        public string Browser { get; init; }
        public long VisitorHash { get; init; }
        public string RefererHost { get; init; }
        public string RefererUrl { get; init; }
        public int Blocked { get; init; }
        public int IsPage { get; init; }
    }

    /// <summary>stat_unique_daily 单行写入载荷。</summary>
    private readonly record struct UniqueRow(int Day, string Host, int Kind, long Hash);

    private sealed class BucketAgg
    {
        public long Requests;
        public long PageViews;
        public long Blocked;
        public long Blocked403;
        public long Blocked429;
        public long BlockedBot;
        public long Status2xx;
        public long Status3xx;
        public long Status4xx;
        public long Status5xx;
        public long ElapsedSum;
    }

    private sealed class DimAgg
    {
        public long Cnt;
        public long Blocked;
    }
}
