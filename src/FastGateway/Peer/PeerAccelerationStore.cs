using System.Buffers.Text;
using System.Collections.Concurrent;
using System.ComponentModel.DataAnnotations;
using System.Net.Quic;
using System.Security.Cryptography;
using System.Text;
using Core.Entities;
using FastGateway.Cluster;
using FastGateway.Dto;
using FastGateway.Services;

namespace FastGateway.Peer;

/// <summary>
///     FG-Link 全局节点加速密钥存储。
///     首次启动自动生成 256 位高熵密钥并持久化到受保护设置，同时缓存 UTF-8 字节数组保证热路径零分配读取。
/// </summary>
public static class PeerAccelerationStore
{
    public const string SettingKey = "peer_acceleration_secret";

    private static ConfigurationService? _configService;
    private static ClusterStateService? _clusterState;
    private static readonly Lock LoadLock = new();
    private static bool _generatingSecret;

    private static string _globalSecret = string.Empty;
    private static byte[] _globalKeyBytes = [];

    // 路由级自定义密钥 UTF-8 缓存（数量极少，避免每次签名 GetBytes 分配）
    private static readonly ConcurrentDictionary<string, byte[]> RouteSecretCache = new(StringComparer.Ordinal);

    public static bool IsHttp3Supported => QuicConnection.IsSupported;

    public static void Initialize(ConfigurationService configService, ClusterStateService clusterState)
    {
        _configService = configService;
        _clusterState = clusterState;
        ConfigurationService.ConfigurationChanged += Load;
        Load();
    }

    /// <summary>仅用于单元测试注入内存密钥，不依赖配置文件。</summary>
    public static void SetRuntimeSecretForTesting(string secret)
    {
        var trimmed = secret.Trim();
        Volatile.Write(ref _globalSecret, trimmed);
        Volatile.Write(ref _globalKeyBytes, string.IsNullOrEmpty(trimmed) ? [] : Encoding.UTF8.GetBytes(trimmed));
    }

    private static void Load()
    {
        var configService = _configService;
        if (configService == null) return;

        lock (LoadLock)
        {
            // AddOrUpdateSetting 内部同步触发 ConfigurationChanged 时的同线程重入直接跳过
            if (_generatingSecret) return;

            var existing = configService.GetSetting(SettingKey)?.Value?.Trim();
            if (!string.IsNullOrEmpty(existing))
            {
                if (!string.Equals(Volatile.Read(ref _globalSecret), existing, StringComparison.Ordinal))
                {
                    Volatile.Write(ref _globalSecret, existing);
                    Volatile.Write(ref _globalKeyBytes, Encoding.UTF8.GetBytes(existing));
                }

                return;
            }

            // 从节点等待主网关同步密钥
            if (_clusterState?.Get().Role == ClusterRole.Worker) return;

            var generated = GenerateSecret();
            _generatingSecret = true;
            try
            {
                configService.AddOrUpdateSetting(new Setting
                {
                    Key = SettingKey,
                    Value = generated,
                    Description = "FastGateway 节点间加速（FG-Link）全局共享密钥（自动生成，请妥善保管）",
                    IsPublic = false,
                    IsSystem = true,
                    Group = "peer"
                });
            }
            finally
            {
                _generatingSecret = false;
            }

            Volatile.Write(ref _globalSecret, generated);
            Volatile.Write(ref _globalKeyBytes, Encoding.UTF8.GetBytes(generated));
        }
    }

    public static string GenerateSecret()
    {
        Span<byte> random = stackalloc byte[32];
        RandomNumberGenerator.Fill(random);
        return "fgp_" + Base64Url.EncodeToString(random);
    }

    public static string GetGlobalSecret() => Volatile.Read(ref _globalSecret);

    public static byte[] GetGlobalKeyBytes() => Volatile.Read(ref _globalKeyBytes);

    /// <summary>解析出站签名密钥：优先使用路由专属密钥，未填则回退全局密钥。</summary>
    public static byte[] ResolveOutboundKey(string? routeSecret)
    {
        if (string.IsNullOrWhiteSpace(routeSecret))
            return Volatile.Read(ref _globalKeyBytes);

        var trimmed = routeSecret.Trim();
        if (RouteSecretCache.Count > 256)
            RouteSecretCache.Clear();

        return RouteSecretCache.GetOrAdd(trimmed, static s => Encoding.UTF8.GetBytes(s));
    }

    public static PeerAccelerationSettingsDto GetSettingsDto()
    {
        var secret = GetGlobalSecret();
        return new PeerAccelerationSettingsDto
        {
            SecretConfigured = !string.IsNullOrEmpty(secret),
            Secret = secret,
            SecretHint = MaskSecret(secret),
            Http3Supported = IsHttp3Supported,
            Endpoints = PeerAccelerationTelemetry.GetSnapshot()
        };
    }

    public static PeerAccelerationSettingsDto SaveSecret(
        ConfigurationService configService,
        UpdatePeerAccelerationSettingsRequest request)
    {
        string nextSecret;
        if (request.Regenerate)
        {
            nextSecret = GenerateSecret();
        }
        else
        {
            nextSecret = request.Secret?.Trim() ?? string.Empty;
            if (nextSecret.Length < 16)
                throw new ValidationException("节点加速共享密钥长度至少为 16 个字符");
            if (nextSecret.Length > 256)
                throw new ValidationException("节点加速共享密钥长度不能超过 256 个字符");
        }

        configService.SetManagedSetting(SettingKey, new Setting
        {
            Key = SettingKey,
            Value = nextSecret,
            Description = "FastGateway 节点间加速（FG-Link）全局共享密钥",
            IsPublic = false,
            IsSystem = true,
            Group = "peer"
        });

        Volatile.Write(ref _globalSecret, nextSecret);
        Volatile.Write(ref _globalKeyBytes, Encoding.UTF8.GetBytes(nextSecret));
        return GetSettingsDto();
    }

    private static string MaskSecret(string secret)
    {
        if (string.IsNullOrEmpty(secret)) return string.Empty;
        if (secret.Length <= 8) return "****";
        return $"{secret[..4]}****{secret[^4..]}";
    }
}
