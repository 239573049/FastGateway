"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { AnimatePresence, LayoutGroup, cancelFrame, frame, motion, useReducedMotion } from "motion/react";
import type { HTMLMotionProps, MotionProps, Transition, Variants } from "motion/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "../lib/icons";
import { motionTokensV2 as motionTokens } from "../lib/motion-tokens";
import { Button } from "../button/button";
import styles from "./card.module.css";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  title: string;
  description?: string;
  media?: ReactNode;
  action?: ReactNode;
  /** A small leading visual for the footer, such as the owner's avatar. */
  avatar?: ReactNode;
  /** Who the card belongs to, such as the owner's name. */
  meta?: ReactNode;
  /** A short status under the meta, such as "Updated 2 hours ago". Changed words rise in and are announced politely. */
  status?: string;
  /** Content for a quick look. When set, the whole card opens and grows into a larger view; Escape or the close control morphs it back. */
  details?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

type Side = "card" | "panel";
type Geometry = { card?: number; panel?: number; measure?: number };
type Landing = { top: number; left: number; width: number; height: number };

const { duration, ease, spring } = motionTokens;
/** motion: a large surface crossing the screen needs a little longer than the shared presets, or it reads as a pop.
    The curve leaves gently, moves evenly and stops without a tail: no frame covers more than about a tenth of the way.
    Surface, photo, copy, corners and backdrop all share it, so they start and land together. Closing is quicker. */
const OPEN_S = .36, CLOSE_S = .32;
const glide: [number, number, number, number] = [.4, .1, .4, 1];
const grow: Transition = { duration: OPEN_S, ease: glide };
const settle: Transition = { duration: CLOSE_S, ease: glide };
/** The card takes over a few frames after the closing tween has landed, so a late first frame never cuts the travel short. */
const RETURN_MS = CLOSE_S * 1000 + 50;
/** The handoff after the return: the surface already sits on the card's box, so the card takes over without a layout animation. */
const handoff: Transition = { duration: 0 };
const fade: Transition = { duration: duration.instant };
/** The details and the close control arrive once the surface is about 60% there, and are fully in as it lands. Closing, they leave first. */
const reveal: Transition = { delay: OPEN_S * .42, duration: OPEN_S * .58, ease: glide };

const lineMotion: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: { duration: duration.fast, ease: ease.standard } },
  exit: { opacity: 0, transition: { duration: duration.exit } },
};

function Status({ text, reduced }: { text: string; reduced: boolean }) {
  return <span className={styles.status} role="status">
    <span className={styles.srOnly}>{text}</span>
    <span className={styles.roll} aria-hidden="true"><AnimatePresence mode="popLayout" initial={false}>
      <motion.span key={text} className={styles.line} variants={lineMotion} initial={reduced ? false : "enter"} animate="center" exit={reduced ? undefined : "exit"}>
        {text}
      </motion.span>
    </AnimatePresence></span>
  </span>;
}

/** Motion only scale-corrects pixel radii, so token radii are read back in pixels for the morph. */
function px(node: Element, value: string) {
  const amount = parseFloat(value);
  if (!Number.isFinite(amount)) return undefined;
  return value.trim().endsWith("rem") ? amount * parseFloat(getComputedStyle(node.ownerDocument.documentElement).fontSize) : amount;
}

export function Card({ title, description, media, action, avatar, meta, status, details, open: openProp, defaultOpen = false, onOpenChange, children, className, style, ...props }: CardProps) {
  const reduced = useReducedMotion() ?? false;
  const group = useId();
  const cardRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const descriptionRef = useRef<HTMLParagraphElement>(null);
  const [uncontrolled, setUncontrolled] = useState(defaultOpen);
  const [hovered, setHovered] = useState(false);
  const [geometry, setGeometry] = useState<Geometry>({});
  /** Where the quick look lands when it closes: the card's box on screen. The panel travels there above the page, then hands back to the card. */
  const [landing, setLanding] = useState<Landing | null>(null);
  /** True for a moment after the return lands. The card snaps to its own box instead of animating from the panel's last
      snapshot, which is measured in a different scroll frame when the page is scrolled and made the card jump. */
  const [landed, setLanded] = useState(false);
  const open = details ? openProp ?? uncontrolled : false;
  const morph = Boolean(details) && !reduced;
  const returning = !open && landing !== null;
  const hasDescription = Boolean(description);
  const setOpen = useCallback((next: boolean) => { if (openProp === undefined) setUncontrolled(next); onOpenChange?.(next); }, [openProp, onOpenChange]);

  // The quick look keeps the card's line length, so the description never rewraps while it travels.
  useEffect(() => {
    const node = cardRef.current, text = descriptionRef.current;
    if (!morph || !node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const computed = getComputedStyle(node);
      const radius = px(node, computed.borderTopLeftRadius), surface = px(node, computed.getPropertyValue("--radius-surface")), measure = text?.offsetWidth || undefined;
      setGeometry(current => current.card !== undefined && current.measure === measure ? current : { card: current.card ?? radius, panel: current.panel ?? surface, measure });
    });
    observer.observe(node);
    if (text) observer.observe(text);
    return () => observer.disconnect();
  }, [morph, hasDescription]);

  // Closing keeps the quick look mounted and sends it back to the card's box, so the surface never drops behind the page or a clipped preview.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    const node = cardRef.current;
    if (open) setLanding(null); // eslint-disable-line react-hooks/set-state-in-effect -- reopening mid-return cancels the landing
    else if (closed && morph && node) {
      const box = node.getBoundingClientRect();
      setLanding({ top: box.top, left: box.left, width: box.width, height: box.height });
    }
  }, [open, morph]);
  // A quick look that was scrolled returns to its top as it leaves, so the photo lands on the card's photo. Motion has already taken its starting positions here.
  useLayoutEffect(() => { if (returning && panelRef.current) panelRef.current.scrollTop = 0; }, [returning]);
  // Media with a fixed height has a different shape in the card and in the quick look. The frame changes shape around it while the media
  // is counter-scaled to fill it evenly from the center, so it is cropped and never squeezed. Matching shapes need no correction.
  useLayoutEffect(() => {
    if (!morph || !(open || returning)) return;
    const correct = () => {
      // The dialog portal mounts a beat after this effect, so the media is looked up as it plays.
      const inner = photoRef.current, outer = inner?.parentElement;
      if (!inner || !outer) return;
      const box = outer.getBoundingClientRect(), x = box.width / outer.offsetWidth, y = box.height / outer.offsetHeight, even = Math.max(x, y);
      inner.style.transform = Math.abs(x / y - 1) > .01 ? `scale(${even / x}, ${even / y})` : "";
    };
    const stop = () => cancelFrame(correct);
    frame.postRender(correct, true);
    const timer = window.setTimeout(stop, OPEN_S * 1000 + 200);
    return () => { stop(); window.clearTimeout(timer); };
  }, [open, returning, morph]);
  // Once the surface has visually landed, the card takes over. Any last sub-pixel of travel carries on in the card itself, so the handoff has no seam.
  useEffect(() => {
    if (!returning) return;
    const timer = window.setTimeout(() => { setLanded(true); setLanding(null); }, RETURN_MS);
    return () => window.clearTimeout(timer);
  }, [returning]);
  useEffect(() => {
    if (!landed) return;
    const timer = window.setTimeout(() => setLanded(false), 120);
    return () => window.clearTimeout(timer);
  }, [landed]);

  /** The same pieces live in the card and in the quick look; a shared id lets each one travel between them.
      Crossfade is off: the arriving piece takes over at full opacity and the other hides, so one solid surface moves instead of two translucent copies.
      Closing, every piece rides the surface's own curve, so the photo and copy land with it instead of trailing into the handoff. */
  const shared = (id: string, side: Side, layout: true | "position" | "preserve-aspect" = true): MotionProps => morph ? { layoutId: id, layout, layoutCrossfade: false, layoutDependency: side === "card" ? open : returning ? "return" : "panel", transition: { layout: side === "card" && landed ? handoff : side === "card" || returning ? settle : grow } } : {};

  /** Pieces that only exist in the quick look hold their place on the surface at full size, so they never stretch with it. */
  const pinned = (corner: "left" | "right"): MotionProps => morph ? { layout: "position", layoutAnchor: { x: corner === "left" ? 0 : 1, y: 0 }, layoutDependency: returning ? "return" : "panel" } : {};

  const photo = (side: Side) => media ? <motion.div className={styles.media} {...shared("media", side)}><div ref={side === "panel" ? photoRef : undefined} className={styles.zoom}>{media}</div></motion.div> : null;

  const footer = (side: Side) => avatar || meta || status || action ? <div className={styles.footer}>
    {avatar || meta || status ? <motion.div className={styles.byline} {...shared("byline", side, "position")}>
      {avatar ? <span className={styles.avatar}>{avatar}</span> : null}
      <span className={styles.bylineText}>{meta ? <span className={styles.meta}>{meta}</span> : null}{status ? <Status text={status} reduced={reduced} /> : null}</span>
    </motion.div> : null}
    {action ? <motion.div className={styles.action} {...shared("action", side, "position")}>{action}</motion.div> : null}
  </div> : null;

  const card = <motion.article
    {...(props as HTMLMotionProps<"article">)}
    ref={cardRef}
    className={[styles.card, className].filter(Boolean).join(" ")}
    style={{ ...style, borderRadius: geometry.card ?? style?.borderRadius }}
    data-hover={hovered || undefined}
    onHoverStart={() => setHovered(true)}
    onHoverEnd={() => setHovered(false)}
    {...shared("card", "card")}
    transition={{ default: spring.snappy, layout: landed ? handoff : settle }}
  >
    {photo("card")}
    <div className={styles.content}>
      <motion.h3 className={styles.title} {...shared("title", "card", "preserve-aspect")}>{details ? <Dialog.Trigger asChild><button ref={triggerRef} type="button" className={styles.trigger}>{title}</button></Dialog.Trigger> : title}</motion.h3>
      {description ? <motion.p ref={descriptionRef} className={styles.description} {...shared("description", "card", "position")}>{description}</motion.p> : null}
      {children}
      {footer("card")}
    </div>
  </motion.article>;

  if (!details) return card;

  // The quick look grows out of the card: the surface, photo, and copy travel on one curve while the details settle in beneath them.
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <LayoutGroup id={group}>
      {card}
      <AnimatePresence>
        {(open || returning) && <Dialog.Portal key="quick-look" forceMount>
          <AnimatePresence propagate>{open && <Dialog.Overlay key="overlay" asChild forceMount><motion.div className={styles.overlay} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: reduced ? fade : settle }} transition={reduced ? fade : grow} /></Dialog.Overlay>}</AnimatePresence>
          <Dialog.Content asChild forceMount onCloseAutoFocus={event => { event.preventDefault(); triggerRef.current?.focus({ preventScroll: true }); }} {...(description ? {} : { "aria-describedby": undefined })}>
            <motion.div
              ref={panelRef}
              className={styles.panel}
              data-framer-portal-id={group}
              data-returning={returning || undefined}
              layoutScroll
              style={{ borderRadius: geometry.panel, "--card-measure": geometry.measure ? `${geometry.measure}px` : undefined, ...(landing && returning ? { "--landing-top": `${landing.top}px`, "--landing-left": `${landing.left}px`, "--landing-width": `${landing.width}px`, "--landing-height": `${landing.height}px` } : {}) } as CSSProperties}
              {...(morph ? {
                ...shared("card", "panel"),
                initial: false,
                animate: geometry.card !== undefined && geometry.panel !== undefined ? { borderRadius: returning ? geometry.card : geometry.panel } : undefined,
                transition: { layout: returning ? settle : grow, borderRadius: returning ? settle : grow },
                exit: { opacity: 0, transition: { duration: 0 } },
              } : { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0, transition: fade }, transition: fade })}
            >
              {photo("panel")}
              <motion.span className={styles.closeSlot} {...pinned("right")} initial={{ opacity: 0 }} animate={{ opacity: returning ? 0 : 1 }} transition={{ opacity: returning || reduced ? fade : reveal, layout: returning ? settle : grow }}><Dialog.Close asChild><Button variant="secondary" size="sm" type="button" className={styles.close} aria-label="Close quick look"><Icon icon={Cancel01Icon} size={16} /></Button></Dialog.Close></motion.span>
              <div className={styles.content}>
                <Dialog.Title asChild><motion.h2 className={styles.title} {...shared("title", "panel", "preserve-aspect")}>{title}</motion.h2></Dialog.Title>
                {description ? <Dialog.Description asChild><motion.p className={styles.description} {...shared("description", "panel", "position")}>{description}</motion.p></Dialog.Description> : null}
                {children}
                {footer("panel")}
                <motion.div className={styles.details} {...pinned("left")} initial={reduced ? false : { opacity: 0 }} animate={{ opacity: returning ? 0 : 1 }} exit={{ opacity: 0, transition: fade }} transition={{ opacity: returning || reduced ? fade : reveal, layout: returning ? settle : grow }}>{details}</motion.div>
              </div>
            </motion.div>
          </Dialog.Content>
        </Dialog.Portal>}
      </AnimatePresence>
    </LayoutGroup>
  </Dialog.Root>;
}
