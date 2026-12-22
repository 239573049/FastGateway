import { createContext, useContext } from "react";

export interface DashboardControlContextValue {
  paused: boolean;
  refreshNonce: number;
  reportUpdated: (at?: Date) => void;
}

export const DashboardControlContext = createContext<DashboardControlContextValue>({
  paused: false,
  refreshNonce: 0,
  reportUpdated: () => {},
});

export function useDashboardControl() {
  return useContext(DashboardControlContext);
}
