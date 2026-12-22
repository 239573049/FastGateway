import { useEffect, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { getAdminSecurityStatus } from "@/services/AuthorizationService";

/**
 * Displays a warning banner when the gateway is still using the default admin password.
 * Fetches status once per mount and stays silent on network error.
 */
export function DefaultPasswordBanner() {
  const [usingDefault, setUsingDefault] = useState(false);

  useEffect(() => {
    let disposed = false;
    getAdminSecurityStatus()
      .then((response) => {
        if (!disposed && response?.success) {
          setUsingDefault(Boolean(response.data?.usingDefaultPassword));
        }
      })
      .catch(() => {
        // Silently ignore if endpoint unavailable
      });

    return () => {
      disposed = true;
    };
  }, []);

  if (!usingDefault) return null;

  return (
    <Alert tone="danger" title="当前仍在使用默认管理员密码">
      请尽快通过环境变量 <code>PASSWORD</code> 设置高强度管理员密码并重启网关服务，避免控制台被未授权访问。
    </Alert>
  );
}

export default DefaultPasswordBanner;
