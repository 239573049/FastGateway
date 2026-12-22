import { useEffect, useState } from "react";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Select } from "@/components/arc/select/select";
import { getServers } from "@/services/ServerService";
import { getDomains } from "@/services/DomainNameService";
import { useDashboardStore } from "@/pages/dashboard/store";
import type { StatRange } from "@/pages/dashboard/types";
import styles from "../security.module.css";

const ALL_HOSTS = "__all__";

const SEGMENT_RANGE_OPTIONS: Array<{ value: StatRange; label: string }> = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

export interface SecurityFilterBarProps {
  showHost?: boolean;
  /** Pass controlled range/onRangeChange to avoid mutating the shared dashboard store. */
  range?: StatRange;
  onRangeChange?: (range: StatRange) => void;
  /** Pass controlled host/onHostChange to keep domain filter scoped to a page. */
  host?: string;
  onHostChange?: (host: string | undefined) => void;
}

interface ServerLike {
  id?: string | null;
}

interface DomainGroupLike {
  domains?: string[];
}

export function SecurityFilterBar({
  showHost = true,
  range: rangeProp,
  onRangeChange,
  host: hostProp,
  onHostChange,
}: SecurityFilterBarProps) {
  const store = useDashboardStore();
  const [domains, setDomains] = useState<string[]>([]);

  const range = rangeProp ?? store.range;
  const host = onHostChange ? hostProp : store.host;
  const setRange = onRangeChange ?? store.setRange;
  const setHost = onHostChange ?? store.setHost;

  useEffect(() => {
    if (!showHost) return;
    let live = true;
    (async () => {
      try {
        const res = (await getServers()) as { data?: ServerLike[] } | undefined;
        const servers = Array.isArray(res?.data) ? res.data : [];
        const validServers = servers.filter(
          (s): s is { id: string } => typeof s.id === "string" && s.id.length > 0,
        );
        const settled = await Promise.allSettled(
          validServers.map(async (s) => {
            const domainRes = (await getDomains(s.id)) as { data?: DomainGroupLike[] } | undefined;
            const items = Array.isArray(domainRes?.data) ? domainRes.data : [];
            return items.flatMap((d) => (Array.isArray(d.domains) ? d.domains : []));
          }),
        );
        if (!live) return;
        const collected = settled.flatMap((result) =>
          result.status === "fulfilled" ? result.value : [],
        );
        const unique = [...new Set(collected.filter((d): d is string => Boolean(d) && d !== "*"))];
        setDomains(unique.sort());
      } catch (error) {
        console.error(error);
      }
    })();
    return () => {
      live = false;
    };
  }, [showHost]);

  const domainOptions =
    host && host !== ALL_HOSTS && !domains.includes(host)
      ? [host, ...domains]
      : domains;

  const hostOptions = [
    { value: ALL_HOSTS, label: "全部应用" },
    ...domainOptions.map((domain) => ({ value: domain, label: domain })),
  ];

  return (
    <div className={styles.filterBar}>
      {showHost && (
        <div className={styles.hostSelectWrap}>
          <Select
            label="应用域名"
            value={host ?? ALL_HOSTS}
            onValueChange={(value) => setHost(value === ALL_HOSTS ? undefined : value)}
            options={hostOptions}
            placeholder="全部应用"
          />
        </div>
      )}

      <div className={styles.segmentedWrap}>
        <SegmentedControl
          label="时间范围"
          options={SEGMENT_RANGE_OPTIONS}
          value={range}
          onValueChange={(value) => setRange(value as StatRange)}
        />
      </div>
    </div>
  );
}

export default SecurityFilterBar;
