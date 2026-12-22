import { useEffect, useMemo } from "react";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { registerToastApi } from "@/utils/toast";

export function ArcToastBridge() {
  const { toast, update, dismiss } = useToastStack();
  const stableApi = useMemo(() => ({ toast, update, dismiss }), [toast, update, dismiss]);

  useEffect(() => {
    registerToastApi(stableApi);
    return () => registerToastApi(null);
  }, [stableApi]);

  return null;
}
