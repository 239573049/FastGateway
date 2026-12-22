import { useEffect, useMemo, useState } from "react";
import { Globe2 } from "lucide-react";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { getStatisticsGeo } from "@/services/StatisticsService";
import { useDashboardControl } from "../../context";
import { usePolling } from "../../hooks/usePolling";
import { useDashboardStore } from "../../store";
import { formatCount, type GeoItem } from "../../types";
import { ChinaMap } from "./ChinaMap";
import { Globe3D } from "./Globe3D";
import { WorldMap2D } from "./WorldMap2D";
import { ensureWorldMap, normalizeCountry } from "./map-utils";
import styles from "./GeoCard.module.css";

export function GeoCard() {
  const { range, host } = useDashboardStore();
  const { paused, refreshNonce } = useDashboardControl();
  const [scope, setScope] = useState<"world" | "china">("world");
  const [mode, setMode] = useState<"all" | "blocked">("all");
  const [dimension, setDimension] = useState<"3d" | "2d">("3d");
  const [items, setItems] = useState<GeoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [worldNameMap, setWorldNameMap] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    if (scope !== "world" || worldNameMap) return;
    let live = true;
    ensureWorldMap()
      .then((map) => {
        if (live) setWorldNameMap(map);
      })
      .catch((error) => {
        console.error("Failed to load world nameMap", error);
      });
    return () => {
      live = false;
    };
  }, [scope, worldNameMap]);

  usePolling(
    async (signal) => {
      const res = (await getStatisticsGeo(range, scope, mode, host, 20, { signal })) as {
        data?: { items?: GeoItem[] };
      };
      if (signal.aborted) return;
      const next = Array.isArray(res?.data?.items) ? res.data.items : [];
      setItems(next);
      setLoading(false);
    },
    60000,
    [range, host, scope, mode, refreshNonce],
    { enabled: !paused }
  );

  const handleScopeChange = (value: string) => {
    const nextScope = value as "world" | "china";
    if (nextScope === scope) return;
    setItems([]);
    setLoading(true);
    setScope(nextScope);
  };

  const displayItems = useMemo(() => {
    if (scope !== "world") return items;
    const merged = new Map<string, GeoItem>();
    for (const item of items) {
      const name = normalizeCountry(item.name, worldNameMap);
      const prev = merged.get(name);
      if (!prev) {
        merged.set(name, { ...item, name });
        continue;
      }
      prev.count += item.count;
      prev.blocked += item.blocked;
    }
    return Array.from(merged.values()).sort((a, b) =>
      mode === "blocked" ? b.blocked - a.blocked : b.count - a.count
    );
  }, [items, scope, mode, worldNameMap]);

  const topItems = displayItems.slice(0, 8);
  const valueOf = (x: GeoItem) => (mode === "blocked" ? x.blocked : x.count);
  const maxValue = Math.max(...topItems.map(valueOf), 1);

  return (
    <section className={styles.card} aria-label="地理位置分布">
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <Globe2 size={16} aria-hidden="true" />
          <h2 className={styles.title}>地理位置</h2>
        </div>

        <div className={styles.controls}>
          {scope === "world" ? (
            <SegmentedControl
              label="视图维度"
              value={dimension}
              onValueChange={(value) => setDimension(value as "3d" | "2d")}
              options={[
                { value: "3d", label: "3D" },
                { value: "2d", label: "2D" },
              ]}
            />
          ) : null}

          <SegmentedControl
            label="地图范围"
            value={scope}
            onValueChange={handleScopeChange}
            options={[
              { value: "world", label: "世界" },
              { value: "china", label: "中国" },
            ]}
          />

          <SegmentedControl
            label="统计口径"
            value={mode}
            onValueChange={(value) => setMode(value as "all" | "blocked")}
            options={[
              { value: "all", label: "访问" },
              { value: "blocked", label: "仅拦截" },
            ]}
          />
        </div>
      </div>

      <div className={styles.layout}>
        <div className={styles.mapStage}>
          {scope === "china" ? (
            <ChinaMap items={items} mode={mode} />
          ) : dimension === "3d" ? (
            <Globe3D items={displayItems} mode={mode} />
          ) : (
            <WorldMap2D items={displayItems} mode={mode} />
          )}
        </div>

        <aside className={styles.sideColumn} aria-label="Top 8 地区排行">
          <div className={styles.sideHeader}>
            <h3 className={styles.sideTitle}>Top 8 地区</h3>
            <span className={styles.sideMeta}>
              {mode === "blocked" ? "拦截数" : "访问数"}
            </span>
          </div>

          {loading ? (
            <Skeleton lines={6} label="正在加载地区排行" />
          ) : topItems.length === 0 ? (
            <p className={styles.empty}>当前范围暂无地区数据</p>
          ) : (
            <ol className={styles.rankList}>
              {topItems.map((item, idx) => {
                const val = valueOf(item);
                const pct = Math.min(100, Math.max(2, (val / maxValue) * 100));
                return (
                  <li key={item.name} className={styles.rankItem}>
                    <div className={styles.rankTop}>
                      <span className={styles.rankNameGroup}>
                        <span className={styles.rankIndex}>{idx + 1}</span>
                        <span className={styles.rankName} title={item.name}>
                          {item.name}
                        </span>
                      </span>
                      <span className={styles.rankCount}>{formatCount(val)}</span>
                    </div>
                    <div className={styles.barTrack} aria-hidden="true">
                      <div
                        className={styles.barFill}
                        data-mode={mode}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </aside>
      </div>
    </section>
  );
}
