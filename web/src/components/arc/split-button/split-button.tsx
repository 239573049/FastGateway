"use client";

import type { ReactNode } from "react";
import * as DropdownPrimitive from "@radix-ui/react-dropdown-menu";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../lib/icons";
import { Button } from "../button/button";
import styles from "./split-button.module.css";

export interface SplitButtonAction { label: string; onSelect?: () => void; disabled?: boolean; destructive?: boolean; icon?: ReactNode; }
export interface SplitButtonProps { label: string; actions: SplitButtonAction[]; onClick?: () => void; disabled?: boolean; icon?: ReactNode; variant?: "primary" | "secondary"; }

export function SplitButton({ label, actions, onClick, disabled, icon, variant = "primary" }: SplitButtonProps) {
  return <DropdownPrimitive.Root>
    <div className={styles.group}>
      <Button type="button" variant={variant} className={styles.primary} onClick={onClick} disabled={disabled} aria-live="polite">
        {icon}{label}
      </Button>
      <DropdownPrimitive.Trigger asChild disabled={disabled}>
        <Button iconOnly type="button" variant={variant} className={styles.trigger} aria-label={`${label} more actions`}>
          <Icon icon={ArrowDown01Icon} className={styles.chevron} />
        </Button>
      </DropdownPrimitive.Trigger>
    </div>
    <DropdownPrimitive.Portal><DropdownPrimitive.Content className={styles.menu} sideOffset={4} align="end" collisionPadding={12} loop>
      {actions.map(action => <DropdownPrimitive.Item key={action.label} className={[styles.item, action.destructive ? styles.destructive : ""].filter(Boolean).join(" ")} disabled={action.disabled} onSelect={action.onSelect}>{action.icon ? <span className={styles.icon} aria-hidden="true">{action.icon}</span> : null}{action.label}</DropdownPrimitive.Item>)}
    </DropdownPrimitive.Content></DropdownPrimitive.Portal>
  </DropdownPrimitive.Root>;
}

export default SplitButton;
