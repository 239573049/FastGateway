import { Outlet } from "react-router-dom";
import { ArcProvider } from "@/components/arc/lib/arc-provider";
import { ToastStack, ToastStackProvider } from "@/components/arc/toast-stack/toast-stack";
import { ArcRouterLink } from "@/components/arc-shell/ArcRouterLink";
import { ArcToastBridge } from "@/components/arc-shell/ArcToastBridge";

export default function RootLayout() {
  return (
    <ArcProvider link={ArcRouterLink}>
      <ToastStackProvider duration={3600} limit={5}>
        <ArcToastBridge />
        <Outlet />
        <ToastStack position="bottom-right" label="系统通知" />
      </ToastStackProvider>
    </ArcProvider>
  );
}
