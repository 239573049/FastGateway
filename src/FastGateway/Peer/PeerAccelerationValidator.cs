using System.ComponentModel.DataAnnotations;
using Core.Entities;
using Core.Entities.Core;

namespace FastGateway.Peer;

public static class PeerAccelerationValidator
{
    public const int MaxWarmConnections = 16;

    public static void Normalize(DomainName domainName)
    {
        var config = domainName.PeerAcceleration;
        if (config is null) return;

        // 静态文件路由不支持对端加速，自动清空
        if (domainName.ServiceType == ServiceType.StaticFile || !config.Enable)
        {
            config.Enable = false;
            config.Secret = string.IsNullOrWhiteSpace(config.Secret) ? null : config.Secret.Trim();
            config.WarmConnections = Math.Clamp(config.WarmConnections, 0, MaxWarmConnections);
            return;
        }

        if (!Enum.IsDefined(config.Transport))
            throw new ValidationException("不支持的节点加速传输模式");

        if (!Enum.IsDefined(config.Compression))
            throw new ValidationException("不支持的节点加速压缩模式");

        var secret = config.Secret?.Trim();
        if (!string.IsNullOrEmpty(secret))
        {
            if (secret.Length < 16)
                throw new ValidationException("路由级节点加速密钥长度至少为 16 个字符（留空则使用全局密钥）");
            if (secret.Length > 256)
                throw new ValidationException("路由级节点加速密钥长度不能超过 256 个字符");
            config.Secret = secret;
        }
        else
        {
            config.Secret = null;
        }

        config.WarmConnections = Math.Clamp(config.WarmConnections, 0, MaxWarmConnections);
    }
}
