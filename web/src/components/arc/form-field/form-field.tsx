"use client";

import { RollingTextDigits } from "../animated-counter/animated-counter";
import { Children, cloneElement, createContext, isValidElement, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HTMLAttributes, ReactElement, ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Tick02Icon, ArrowDown01Icon, AlertCircleIcon } from "@hugeicons/core-free-icons";
import { Icon } from "../lib/icons";
import { motionTokensV2 as motionTokens } from "../lib/motion-tokens";
import styles from "./form-field.module.css";

/** Props FormField hands to its control: spread them on any input, textarea, select or custom control. */
export interface FormFieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "aria-required"?: true;
  disabled?: boolean;
}

export interface FormFieldProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Visible label, tied to the control. */
  label: ReactNode;
  /** One control element, wired automatically, or a render function that receives the control props. */
  children: ReactElement | ((control: FormFieldControlProps) => ReactNode);
  /** Helper copy under the control. An error or success message takes its place on the same line. */
  hint?: ReactNode;
  /** Validation message. Any truthy value marks the control invalid. */
  error?: ReactNode;
  /** Positive confirmation, such as an available username. Ignored while there is an error. */
  success?: ReactNode;
  /** Marks the control required and shows a quiet Required marker. */
  required?: boolean;
  /** Shows a quiet Optional marker instead. */
  optional?: boolean;
  /** Shows a character count against this limit. The limit is soft: going over marks the control invalid. */
  maxLength?: number;
  /** Current length, when it cannot be read from the control. By default the field counts what is typed. */
  count?: number;
  /** Control id. Generated when omitted. */
  id?: string;
  disabled?: boolean;
}

const FieldContext = createContext<FormFieldControlProps | null>(null);

/** Control props for a custom control rendered anywhere inside a FormField. Returns null outside one. */
export function useFormField() { return useContext(FieldContext); }

const ease = [...motionTokens.ease.enter] as [number, number, number, number];

export function FormField({ label, children, hint, error, success, required, optional, maxLength, count, id, disabled, className, ...props }: FormFieldProps) {
  const reduced = useReducedMotion();
  const generated = useId();
  const child = typeof children === "function" ? null : Children.only(children);
  // An id on the control itself wins, so the label always points at the element that carries it.
  const childId = isValidElement<{ id?: unknown }>(child) && typeof child.props.id === "string" ? child.props.id : undefined;
  const controlId = String(childId ?? id ?? generated);
  const controlRef = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState(0);

  // The field counts characters itself from input events that bubble up from the control, controlled or not.
  const childValue = isValidElement<{ value?: unknown }>(child) ? child.props.value : undefined;
  const length = count ?? (typeof childValue === "string" ? childValue.length : typed);
  useLayoutEffect(() => {
    if (maxLength === undefined || count !== undefined) return;
    const node = controlRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    if (node) setTyped(node.value.length);
  }, [maxLength, count]);

  const over = maxLength !== undefined && length > maxLength;
  const invalid = Boolean(error) || over;
  const tone: "error" | "success" | "hint" | null = error ? "error" : success ? "success" : hint ? "hint" : null;
  const text = error || success || hint;
  const messageId = tone ? `${controlId}-message` : undefined;
  const countId = maxLength !== undefined ? `${controlId}-count` : undefined;

  const control = useMemo<FormFieldControlProps>(() => ({
    id: controlId,
    "aria-describedby": [messageId, countId].filter(Boolean).join(" ") || undefined,
    "aria-invalid": invalid ? true : undefined,
    "aria-required": required ? true : undefined,
    disabled: disabled || undefined,
  }), [controlId, countId, disabled, invalid, messageId, required]);

  // Components that forward only an id, such as Select, still get the wiring: the field mirrors its aria attributes onto
  // the element that carries the control id. For native controls the attributes already match, so nothing changes.
  const mirrored = useRef(false);
  useLayoutEffect(() => {
    const node = Array.from(controlRef.current?.querySelectorAll<HTMLElement>("[id]") ?? []).find(element => element.id === controlId);
    if (!node) return;
    const ours = [`${controlId}-message`, `${controlId}-count`];
    const kept = (node.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(token => token && !ours.includes(token));
    const describedBy = [...kept, messageId, countId].filter(Boolean).join(" ");
    if (describedBy) node.setAttribute("aria-describedby", describedBy); else node.removeAttribute("aria-describedby");
    if (invalid) { if (node.getAttribute("aria-invalid") !== "true") { node.setAttribute("aria-invalid", "true"); mirrored.current = true; } }
    else if (mirrored.current) { node.removeAttribute("aria-invalid"); mirrored.current = false; }
    if (required) node.setAttribute("aria-required", "true");
  });

  let rendered: ReactNode;
  if (typeof children === "function") rendered = children(control);
  else if (isValidElement<Record<string, unknown>>(child)) {
    const own = child.props;
    rendered = cloneElement(child, {
      id: controlId,
      "aria-describedby": [own["aria-describedby"], control["aria-describedby"]].filter(Boolean).join(" ") || undefined,
      "aria-invalid": control["aria-invalid"] ?? own["aria-invalid"],
      "aria-required": control["aria-required"] ?? own["aria-required"],
      disabled: disabled ?? own.disabled,
    });
  } else rendered = children;
  const isSelect = isValidElement(child) && child.type === "select";

  return <FieldContext.Provider value={control}>
    <div {...props} className={[styles.field, className].filter(Boolean).join(" ")} data-invalid={invalid ? "" : undefined} data-disabled={disabled ? "" : undefined}>
      <label className={styles.label} htmlFor={controlId}>
        {label}
        {required ? <span className={styles.marker} aria-hidden="true">Required</span> : optional ? <span className={styles.marker}>Optional</span> : null}
      </label>
      <div ref={controlRef} className={styles.control} data-select={isSelect ? "" : undefined} onInput={maxLength !== undefined && count === undefined ? event => { const target = event.target as HTMLInputElement; if (typeof target.value === "string") setTyped(target.value.length); } : undefined}>
        {rendered}
        {isSelect ? <Icon icon={ArrowDown01Icon} className={styles.chevron} /> : null}
      </div>
      <div className={styles.footer}>
        <MessageLine id={messageId} tone={tone} text={text} reduced={!!reduced} />
        {maxLength !== undefined ? <Counter id={countId!} length={length} max={maxLength} reduced={!!reduced} /> : null}
      </div>
    </div>
  </FieldContext.Provider>;
}

/** One reserved line under the control. Messages swap in place, so the layout below only moves when a message wraps, and then on a spring. */
function MessageLine({ id, tone, text, reduced }: { id?: string; tone: "error" | "success" | "hint" | null; text: ReactNode; reduced: boolean }) {
  const stackRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  useEffect(() => {
    const node = stackRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setHeight(entry.borderBoxSize?.[0]?.blockSize ?? node.offsetHeight); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // A new key per message, so a changed error replaces the old one instead of editing it in place.
  const key = tone ? `${tone}:${typeof text === "string" ? text : ""}` : "empty";
  const offset = tone === "hint" ? 0 : -4;
  return <motion.div className={styles.messageSlot} initial={false} animate={{ height }} transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}>
    <div ref={stackRef} className={styles.messageStack} aria-live="polite">
      <AnimatePresence initial={false}>
        {tone ? <motion.p key={key} id={id} className={styles.message} data-tone={tone}
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: offset, filter: `blur(${motionTokens.blur.subtle}px)` }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 3, filter: `blur(${motionTokens.blur.subtle}px)`, transition: { duration: motionTokens.duration.instant, ease: [...motionTokens.ease.standard] } }}
          transition={reduced ? { duration: motionTokens.duration.instant } : { duration: motionTokens.duration.standard, ease }}>
          {tone === "error" ? <Icon icon={AlertCircleIcon} size={14} /> : tone === "success" ? <Icon icon={Tick02Icon} size={14} /> : null}
          <span>{text}</span>
        </motion.p> : null}
      </AnimatePresence>
    </div>
  </motion.div>;
}

/** Tabular digits that roll up as the count grows and down as it shrinks, in a box sized for the longest count. */
function Counter({ id, length, max, reduced }: { id: string; length: number; max: number; reduced: boolean }) {
  const [shown, setShown] = useState({ length, direction: 1 });
  if (shown.length !== length) setShown({ length, direction: length > shown.length ? 1 : -1 });
  const near = length >= max * .9;
  const state = length > max ? "over" : near ? "near" : undefined;
  const remaining = max - length;
  // Spoken only near the limit, so every keystroke is not announced.
  const spoken = remaining < 0 ? `${-remaining} characters over the limit` : `${remaining} characters left`;
  return <span className={styles.count} data-state={state}>
    <span id={id} className={styles.srOnly}>{`${length} of ${max} characters`}</span>
    <span className={styles.srOnly} aria-live="polite">{near ? spoken : ""}</span>
    <span className={styles.countValue} aria-hidden="true" style={{ minWidth: `${String(max).length}ch` }}>
      <RollingTextDigits text={String(length)} direction={shown.direction} reduced={reduced} />
    </span>
    <span className={styles.countMax} aria-hidden="true">/{max}</span>
  </span>;
}
