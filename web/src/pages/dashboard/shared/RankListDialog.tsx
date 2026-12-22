import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Filter } from "lucide-react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Pagination } from "@/components/arc/pagination/pagination";
import { SearchField } from "@/components/arc/search-field/search-field";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { getStatisticsRankingsPaged, type RankingType } from "@/services/StatisticsService";
import { formatCount, type RankingItem, type StatRange } from "../types";
import styles from "./RankListDialog.module.css";

const PAGE_SIZE = 20;
const SEARCH_FETCH_SIZE = 100;

interface RankListDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  type: RankingType;
  range: StatRange;
  host?: string;
  onSelectHost?: (host: string) => void;
}

export function RankListDialog({
  open,
  onOpenChange,
  title,
  type,
  range,
  host,
  onSelectHost,
}: RankListDialogProps) {
  const [items, setItems] = useState<RankingItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const wasSearchingRef = useRef(false);

  const isSearching = query.trim().length > 0;

  const load = useCallback(
    async (nextPage: number, size: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++seqRef.current;

      setLoading(true);
      try {
        const res = (await getStatisticsRankingsPaged(
          range,
          type,
          nextPage,
          size,
          host,
          { signal: controller.signal }
        )) as {
          data?: { items?: RankingItem[]; total?: number };
        };
        if (controller.signal.aborted || seq !== seqRef.current) return;
        const data = res?.data;
        setItems(Array.isArray(data?.items) ? data.items : []);
        setTotal(Number(data?.total) || 0);
        setPage(nextPage);
      } catch (error) {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        if ((error as Error)?.name !== "AbortError") {
          console.error(error);
        }
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [range, type, host]
  );

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      seqRef.current += 1;
      wasSearchingRef.current = false;
      return;
    }
    wasSearchingRef.current = false;
    setQuery("");
    load(1, PAGE_SIZE);
    return () => {
      abortRef.current?.abort();
      seqRef.current += 1;
    };
  }, [open, load]);

  useEffect(() => {
    if (!open) {
      wasSearchingRef.current = false;
      return;
    }
    if (isSearching) {
      wasSearchingRef.current = true;
      if (items.length < Math.min(total, SEARCH_FETCH_SIZE)) {
        load(1, SEARCH_FETCH_SIZE);
      }
    } else if (wasSearchingRef.current) {
      wasSearchingRef.current = false;
      load(1, PAGE_SIZE);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearching, open]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => (item.key || "").toLowerCase().includes(q));
  }, [items, query]);

  const pageCount = isSearching ? 1 : Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        description={
          isSearching
            ? `已匹配 ${filteredItems.length} 条（基于前 ${items.length} 条结果筛选）`
            : `共 ${total} 条记录`
        }
      >
        <div className={styles.dialogBody}>
          <SearchField
            label="筛选条目"
            placeholder="输入关键字搜索..."
            value={query}
            onValueChange={setQuery}
          />

          <div className={styles.listWrap}>
            {loading ? (
              <Skeleton lines={6} label="正在加载排行数据" />
            ) : filteredItems.length === 0 ? (
              <div className={styles.empty}>
                {isSearching ? "没有匹配当前关键字的条目" : "暂无排行数据"}
              </div>
            ) : (
              filteredItems.map((item, i) => (
                <div key={`${item.key}-${i}`} className={styles.row}>
                  <span className={styles.index}>
                    {isSearching ? i + 1 : (page - 1) * PAGE_SIZE + i + 1}
                  </span>
                  <span className={styles.key} title={item.key}>
                    {item.key || "-"}
                  </span>
                  {type === "host" && onSelectHost && item.key && item.key !== "-" ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        onSelectHost(item.key);
                        onOpenChange(false);
                      }}
                    >
                      <Filter size={13} aria-hidden="true" />
                      按此域名筛选
                    </Button>
                  ) : null}
                  <span className={styles.count}>{formatCount(item.count)}</span>
                  <span className={styles.percent}>{item.percent.toFixed(1)}%</span>
                </div>
              ))
            )}
          </div>

          <div className={styles.footer}>
            <span className={styles.meta}>
              {isSearching ? `匹配 ${filteredItems.length} 条` : `共 ${total} 条`}
            </span>
            {!isSearching && pageCount > 1 ? (
              <Pagination
                page={page}
                pageCount={pageCount}
                onPageChange={(next) => load(next, PAGE_SIZE)}
                label="排行分页"
              />
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
