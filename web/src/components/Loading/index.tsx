import { Skeleton } from "@/components/arc/skeleton/skeleton";
import styles from "./Loading.module.css";

interface LoadingProps {
  fullscreen?: boolean;
}

const Loading = ({ fullscreen = true }: LoadingProps) => {
  if (fullscreen) {
    return (
      <div className={styles.fullscreen} aria-busy="true" aria-label="正在加载">
        <div className={styles.centerCard}>
          <Skeleton lines={3} label="正在加载应用" />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.inline} aria-busy="true" aria-label="正在加载页面">
      <div className={styles.header}>
        <Skeleton lines={2} label="正在加载页眉" />
      </div>
      <div className={styles.grid}>
        <Skeleton lines={2} label="正在加载指标卡片" />
        <Skeleton lines={2} label="正在加载指标卡片" />
        <Skeleton lines={2} label="正在加载指标卡片" />
        <Skeleton lines={2} label="正在加载指标卡片" />
      </div>
      <Skeleton lines={5} label="正在加载页面主体" />
    </div>
  );
};

export default Loading;
