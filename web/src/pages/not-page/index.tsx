import { useNavigate } from "react-router-dom";
import { Compass } from "lucide-react";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import styles from "./not-page.module.css";

export default function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <div className={styles.wrapper}>
      <EmptyState
        icon={<Compass size={22} strokeWidth={1.75} aria-hidden="true" />}
        title="页面不存在"
        description="您访问的地址可能已移动或输入有误，请返回仪表盘继续操作。"
        action={
          <Button type="button" onClick={() => navigate("/dashboard")}>
            返回仪表盘
          </Button>
        }
      />
    </div>
  );
}
