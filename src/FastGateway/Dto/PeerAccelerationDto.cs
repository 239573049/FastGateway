namespace FastGateway.Dto;

public sealed class PeerAccelerationSettingsDto
{
    public bool SecretConfigured { get; set; }
    public string Secret { get; set; } = string.Empty;
    public string SecretHint { get; set; } = string.Empty;
    public bool Http3Supported { get; set; }
    public List<PeerEndpointMetricsDto> Endpoints { get; set; } = [];
}

public sealed class UpdatePeerAccelerationSettingsRequest
{
    public string? Secret { get; set; }
    public bool Regenerate { get; set; }
}

public sealed class PeerProbeRequest
{
    public string Target { get; set; } = string.Empty;
    public string? Secret { get; set; }
}

public sealed class PeerProbeResultDto
{
    public bool Success { get; set; }
    public string? Message { get; set; }
    public bool AuthVerified { get; set; }
    public string? PeerVersion { get; set; }
    public string RecommendedTransport { get; set; } = "HTTP/2";
    public bool Http3Supported { get; set; }
    public bool Http3Available { get; set; }
    public double? Http3RttMs { get; set; }
    public string? Http3Error { get; set; }
    public bool Http2Available { get; set; }
    public double? Http2RttMs { get; set; }
    public string? Http2Error { get; set; }
}

public sealed class PeerEndpointMetricsDto
{
    public string Endpoint { get; set; } = string.Empty;
    public string ActiveTransport { get; set; } = "HTTP/2";
    public double? Http3RttMs { get; set; }
    public double? Http2RttMs { get; set; }
    public long TotalRequests { get; set; }
    public long Http3Requests { get; set; }
    public long Http2Requests { get; set; }
    public long Fallbacks { get; set; }
    public long CompressedRequestBytesIn { get; set; }
    public long CompressedRequestBytesOut { get; set; }
    public long CompressedResponseBytesIn { get; set; }
    public long CompressedResponseBytesOut { get; set; }
    public long LastProbeUtcMs { get; set; }
    public bool Healthy { get; set; }
}
