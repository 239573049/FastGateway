"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { ArrowRight02Icon, Loading03Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../lib/icons";
import { Button } from "../button/button";
import styles from "./action-button.module.css";

export interface ActionButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "onDrag" | "onDragEnd" | "onDragStart" | "onAnimationStart"> {
  label: string;
  successLabel?: string;
  pendingLabel?: string;
  onAction: () => void | Promise<void>;
  resetAfterMs?: number;
  onActionError?: (error: unknown) => void;
}

export function ActionButton({ label, successLabel = "Saved", pendingLabel = "Saving", onAction, resetAfterMs = 2400, onActionError, className, disabled, ...props }: ActionButtonProps) {
  const [state, setState] = useState<"idle" | "pending" | "success">("idle");
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const text = state === "pending" ? pendingLabel : state === "success" ? successLabel : label;

  useEffect(() => () => { if (resetTimer.current) clearTimeout(resetTimer.current); }, []);

  async function run() {
    if (state === "pending") return;
    if (resetTimer.current) clearTimeout(resetTimer.current);
    setState("pending");
    try {
      await onAction();
      setState("success");
      if (resetAfterMs > 0) resetTimer.current = setTimeout(() => setState("idle"), resetAfterMs);
    } catch (error) {
      setState("idle");
      onActionError?.(error);
    }
  }

  const pending = state === "pending";
  return <Button {...props} type={props.type ?? "button"} className={className} disabled={disabled}
    aria-disabled={pending || props["aria-disabled"]} aria-busy={pending} data-state={state} onClick={run}>
    <span aria-live="polite">{text}</span>
    <Icon icon={pending ? Loading03Icon : state === "success" ? Tick02Icon : ArrowRight02Icon} className={pending ? styles.spinner : undefined} />
  </Button>;
}

export default ActionButton;
