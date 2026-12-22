"use client";

import { Button } from "../button/button";
import { useEffect, useRef, useState } from "react";
import { DragDropVerticalIcon } from "@hugeicons/core-free-icons";
import { Icon as Glyph } from "../lib/icons";
import { Reorder, useDragControls, useMotionValue, useReducedMotion } from "motion/react";
import { motionTokensV2 as motionTokens } from "../lib/motion-tokens";
import styles from "./reorderable-list.module.css";

export type ReorderableItem = { id: string; title: string; detail?: string };

const settle = { bounceStiffness: 1156, bounceDamping: 68 };

export function ReorderableList({ items, onReorder, label = "Reorder items" }: { items: ReorderableItem[]; onReorder: (items: ReorderableItem[]) => void; label?: string }) {
  const [moved, setMoved] = useState<string | null>(null);
  const handles = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (!moved) return;
    // Reordering moves DOM nodes, which can drop focus. Keep it on the handle that was moved.
    const handle = handles.current.get(moved);
    if (handle && document.activeElement !== handle) handle.focus();
    const timer = window.setTimeout(() => setMoved(null), 260);
    return () => window.clearTimeout(timer);
  }, [moved, items]);
  function move(id: string, direction: -1 | 1) {
    const index = items.findIndex(item => item.id === id);
    const next = index + direction;
    if (next < 0 || next >= items.length) return;
    const copy = [...items];
    [copy[index], copy[next]] = [copy[next]!, copy[index]!];
    setMoved(id);
    onReorder(copy);
  }
  return <Reorder.Group axis="y" values={items} onReorder={onReorder} className={styles.list} aria-label={label}>
    {items.map((item, index) => <Row key={item.id} item={item} index={index} count={items.length} onMove={move} lifted={moved === item.id} handleRef={element => { if (element) handles.current.set(item.id, element); else handles.current.delete(item.id); }} />)}
  </Reorder.Group>;
}

function Row({ item, index, count, onMove, lifted, handleRef }: { item: ReorderableItem; index: number; count: number; onMove: (id: string, direction: -1 | 1) => void; lifted: boolean; handleRef: (element: HTMLButtonElement | null) => void }) {
  const controls = useDragControls();
  const reduced = useReducedMotion() ?? false;
  const [dragging, setDragging] = useState(false);
  // Show the active row before the drag threshold, even on a short press.
  const [pressed, setPressed] = useState(false);
  useEffect(() => {
    if (!pressed) return;
    const release = () => setPressed(false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => { window.removeEventListener("pointerup", release); window.removeEventListener("pointercancel", release); };
  }, [pressed]);
  const raised = dragging || lifted || pressed;
  // Reduced motion: the row still follows the pointer, but lands in its slot at once instead of gliding there.
  const y = useMotionValue(0);
  return <Reorder.Item value={item} dragControls={controls} dragListener={false} dragMomentum={false} dragTransition={settle} data-lifted={raised || undefined}
    style={{ y }}
    onDragStart={() => setDragging(true)} onDragEnd={() => { setDragging(false); if (reduced) y.jump(0); }}
    transition={reduced ? { duration: 0 } : motionTokens.spring.smooth} className={styles.row}>
    <Button variant="ghost" size="sm" ref={handleRef} type="button" className={styles.handle} aria-label={`Reorder ${item.title}. Position ${index + 1} of ${count}. Use arrow keys.`} onPointerDown={event => { if (event.button === 0) setPressed(true); controls.start(event); }} onKeyDown={event => { if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); onMove(item.id, event.key === "ArrowUp" ? -1 : 1); } }}><Glyph icon={DragDropVerticalIcon} /></Button>
    <span className={styles.copy}><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</span>
  </Reorder.Item>;
}
