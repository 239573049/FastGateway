import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App.tsx";
import "./index.css";
import { ThemeProvider } from "./components/theme-provider.tsx";

createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user">
    <ThemeProvider defaultTheme="system" storageKey="fastgateway-theme">
      <App />
    </ThemeProvider>
  </MotionConfig>
);
