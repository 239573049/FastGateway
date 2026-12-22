import { useEffect, useRef } from "react";

export interface UsePollingOptions {
  /** Whether polling is active. Defaults to true. */
  enabled?: boolean;
}

/**
 * Periodic polling hook: pauses when the page is hidden or disabled,
 * triggers immediately when resumed or visible, and aborts in-flight requests on teardown.
 */
export function usePolling(
  fn: (signal: AbortSignal) => Promise<void> | void,
  intervalMs: number,
  deps: unknown[] = [],
  options?: UsePollingOptions
) {
  const enabled = options?.enabled ?? true;
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    if (!enabled) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    let controller: AbortController | null = null;
    let disposed = false;

    const tick = () => {
      if (document.visibilityState === "hidden") return;
      controller?.abort();
      controller = new AbortController();
      Promise.resolve(fnRef.current(controller.signal)).catch((error) => {
        if ((error as Error)?.name !== "AbortError" && !disposed) {
          console.error(error);
        }
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };

    tick();
    timer = setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      disposed = true;
      if (timer) clearInterval(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs, enabled, ...deps]);
}
