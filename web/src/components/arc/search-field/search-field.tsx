"use client";
import Button from "../button/button";
import { forwardRef, useId, useRef } from "react";
import type { InputHTMLAttributes } from "react";
import { Icon } from "../lib/icons";
import { Search01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import styles from "./search-field.module.css";
export interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> { label: string; value: string; onValueChange: (value: string) => void }
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField({ label, value, onValueChange, id, className, ...props }, ref) {
  const generated = useId(); const controlId = id ?? generated; const inputRef = useRef<HTMLInputElement | null>(null);
  const setRefs = (node: HTMLInputElement | null) => { inputRef.current = node; if (typeof ref === "function") ref(node); else if (ref) ref.current = node; };
  // Clearing returns focus to the field, since the clear button becomes inert.
  function clear() { onValueChange(""); inputRef.current?.focus(); }
  return <div className={styles.field}><label htmlFor={controlId}>{label}</label><div className={styles.shell} data-filled={value ? "true" : undefined}>
    <Icon icon={Search01Icon} size={18} aria-hidden="true"/><input {...props} ref={setRefs} id={controlId} type="search" value={value} onChange={event => onValueChange(event.target.value)} className={[styles.input, className].filter(Boolean).join(" ")} />
    {/* The clear button has a reserved slot, so the field never changes width when it appears or leaves. */}
    <span className={styles.clearSlot} inert={!value}>
      <Button type="button" variant="ghost" size="sm" disabled={props.disabled || props.readOnly} aria-label="Clear search" onClick={clear}><Icon icon={Cancel01Icon} /></Button>
    </span>
  </div></div>;
});
