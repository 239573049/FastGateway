"use client";

import { Button } from "../button/button";
import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { motionTokensV2 as motionTokens } from "../lib/motion-tokens";
import { useCopyFeedback, type CopyFeedbackState } from "../lib/use-copy-feedback";
import styles from "./copy-button.module.css";

export interface CopyButtonProps {
  value: string;
  label?: string;
  className?: string;
  iconOnly?: boolean;
  variant?: "outline" | "plain";
  disabled?: boolean;
  onCopied?: () => void;
}

const ease = [...motionTokens.ease.standard] as [number, number, number, number];
const instant = { duration: 0 } as const;
/** Icons settle on a short critically damped spring; nothing overshoots. */
const settle = { ...motionTokens.spring.snappy } as const;

/*
 * Every transform here runs on an HTML span, never inside the SVG: Safari scales SVG groups around the wrong origin,
 * which made the old glyph collapse on iPhone. No blur either: Safari rasterizes filtered text and icons, so they look
 * soft mid-animation and snap sharp at the end. The SVGs only animate pathLength, which every engine draws the same.
 */
const iconReduced = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0, transition: instant }, transition: instant };

function CopyIcon({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="12" height="12" rx="2.5" />
    <path d="M5 15c-1.1 0-2-.9-2-2V5c0-1.1.9-2 2-2h8c1.1 0 2 .9 2 2" />
  </svg>;
}

/** Copy icon out fast and small; the tick pops in on a tight spring while its stroke is drawn. */
const copyOut = {
  initial: { opacity: 0, scale: .85 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: .85, transition: { duration: motionTokens.duration.instant, ease } },
  transition: { ...settle, opacity: { duration: motionTokens.duration.instant, ease } },
};
const tickIn = {
  initial: { opacity: 0, scale: .8 },
  animate: { opacity: 1, scale: 1 },
  exit: { opacity: 0, scale: .8, transition: { duration: motionTokens.duration.instant, ease } },
  transition: { ...settle, opacity: { duration: .06, ease } },
};

/**
 * The glyph a copy control shows: the copy icon at rest; on success it shrinks away and a drawn tick pops in its place
 * (a straight short leg into a long one, drawn in about 150ms), on failure a short alert mark. `pulse`
 * redraws the tick when the same value is copied twice. Shared with the site's copy controls.
 */
export function CopyGlyph({ state, pulse = 0, size = 16, reduced = false }: { state: CopyFeedbackState; pulse?: number; size?: number; reduced?: boolean }) {
  const key = state === "copied" ? `copied-${pulse}` : state;
  const motionProps = reduced ? iconReduced : state === "copied" ? tickIn : copyOut;
  return <span className={styles.glyph} style={{ width: size, height: size }} data-state={state} aria-hidden="true">
    <AnimatePresence initial={false}>
      <motion.span key={key} className={styles.glyphLayer} {...motionProps}>
        {state === "copied" ? <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <motion.path d="M5.5 12.5l4 4 9-9" initial={reduced ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={reduced ? instant : { duration: .15, ease: [...motionTokens.ease.enter] as [number, number, number, number], delay: .03 }} />
        </svg> : state === "error" ? <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" /><path d="M12 7.5v5" /><path d="M12 16.2h.01" />
        </svg> : <CopyIcon size={size} />}
      </motion.span>
    </AnimatePresence>
  </span>;
}

export function CopyButton({ value, label = "Copy", className, iconOnly = false, variant = "outline", disabled, onCopied }: CopyButtonProps) {
  const { state, copy } = useCopyFeedback(1800);
  // The server can't know the motion preference, so the first client render matches it (motion on) and the
  // preference applies right after hydration. Reading it during hydration would make the markup differ.
  const prefersReduced = useReducedMotion() ?? false;
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => { queueMicrotask(() => setHydrated(true)); }, []);
  const reduced = hydrated && prefersReduced;
  const text = state === "copied" ? "Copied" : state === "error" ? "Failed" : label;
  async function handleCopy() {
    if (await copy(value)) {
      onCopied?.();
    }
  }

  return <><Button
    type="button"
    size="sm"
    iconOnly={iconOnly}
    variant={variant === "plain" ? "ghost" : "secondary"}
    className={[styles.button, className].filter(Boolean).join(" ")}
    onClick={() => void handleCopy()}
    aria-label={label}
    data-copy-state={state}
    disabled={disabled}
  >
    <CopyGlyph state={state} reduced={reduced} />
    {/* The label keeps the width of its longest word, so the button never resizes and nothing around it moves. */}
    {!iconOnly && <span className={styles.label} aria-hidden="true">
      {[...new Set([label, "Copied", "Failed"])].map(word => <span key={word} className={styles.word} data-visible={text === word}>{word}</span>)}
    </span>}
  </Button><span className={styles.srOnly} role="status" aria-live="polite">{state === "idle" ? "" : state === "error" ? `${label}: Could not copy` : `${label}: Copied`}</span></>;
}
