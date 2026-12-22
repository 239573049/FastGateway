import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronsRight, RefreshCw, X } from "lucide-react";
import {
  getSliderChallenge,
  verifySlider,
  type SliderChallenge,
  type SliderTrackPoint,
} from "@/services/AuthorizationService";
import styles from "./SliderCaptcha.module.css";

type Status = "loading" | "idle" | "dragging" | "verifying" | "success" | "failed" | "error";

const MAX_TRACK_POINTS = 500;

interface SliderCaptchaProps {
  onTicket: (ticket: string | null) => void;
  disabled?: boolean;
}

const SliderCaptcha = ({ onTicket, disabled }: SliderCaptchaProps) => {
  const [challenge, setChallenge] = useState<SliderChallenge | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [errorText, setErrorText] = useState("");
  const [offset, setOffset] = useState(0);
  const [scale, setScale] = useState(1);
  const boxRef = useRef<HTMLDivElement>(null);
  const loadSeqRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const drag = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    offset: number;
    track: SliderTrackPoint[];
  } | null>(null);
  const onTicketRef = useRef(onTicket);
  onTicketRef.current = onTicket;

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const load = useCallback(async () => {
    clearRetryTimer();
    const seq = ++loadSeqRef.current;
    setStatus("loading");
    setOffset(0);
    onTicketRef.current(null);
    try {
      const response = await getSliderChallenge();
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      if (!response.success) throw new Error(response.message);
      setChallenge(response.data);
      setStatus("idle");
    } catch (e) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setErrorText(e instanceof Error && e.message ? e.message : "验证图片加载失败");
      setChallenge(null);
      setStatus("error");
    }
  }, [clearRetryTimer]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      clearRetryTimer();
    };
  }, [clearRetryTimer, load]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || !challenge) return;
    const update = () => {
      if (box.clientWidth > 0 && challenge.width > 0) {
        setScale(box.clientWidth / challenge.width);
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box);
    return () => observer.disconnect();
  }, [challenge]);

  const maxOffset = challenge ? challenge.width - challenge.pieceSize : 0;
  const interactive = !disabled && challenge !== null && (status === "idle" || status === "dragging");

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!interactive || status !== "idle" || scale <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      offset: 0,
      track: [{ x: 0, y: 0, t: 0 }],
    };
    setStatus("dragging");
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || status !== "dragging" || scale <= 0) return;

    const samples = e.nativeEvent.getCoalescedEvents?.() ?? [];
    const now = performance.now();
    for (const sample of samples.length > 0 ? samples : [e.nativeEvent]) {
      const next = Math.min(Math.max((sample.clientX - current.startX) / scale, 0), maxOffset);
      current.offset = next;
      if (current.track.length < MAX_TRACK_POINTS) {
        current.track.push({
          x: Math.round(next),
          y: Math.round((sample.clientY - current.startY) / scale),
          t: Math.max(0, Math.round(now - current.startTime)),
        });
      }
    }
    setOffset(current.offset);
  };

  const handlePointerCancel = () => {
    drag.current = null;
    if (status === "dragging") {
      setOffset(0);
      setStatus("idle");
    }
  };

  const handlePointerUp = async () => {
    const current = drag.current;
    drag.current = null;
    if (!current || !challenge || status !== "dragging") return;

    const x = Math.round(current.offset);
    const last = current.track[current.track.length - 1];
    if (last.x !== x) {
      current.track.push({
        x,
        y: last.y,
        t: Math.max(0, Math.round(performance.now() - current.startTime)),
      });
    }

    const seq = loadSeqRef.current;
    setStatus("verifying");
    try {
      const response = await verifySlider(challenge.id, x, current.track);
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      if (response.success && typeof response.data === "string") {
        setStatus("success");
        onTicketRef.current(response.data);
        return;
      }
    } catch {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
    }
    setStatus("failed");
    clearRetryTimer();
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      void load();
    }, 800);
  };

  const pieceLeft = offset * scale;
  const handleWidth = challenge ? challenge.pieceSize * scale : 44;

  return (
    <div className={styles.wrapper}>
      <div
        ref={boxRef}
        className={styles.stage}
        style={{ aspectRatio: challenge ? `${challenge.width} / ${challenge.height}` : "300 / 160" }}
      >
        {challenge && (
          <>
            <img
              src={challenge.background}
              alt="滑块验证背景"
              draggable={false}
              className={styles.bgImage}
            />
            <img
              src={challenge.piece}
              alt=""
              draggable={false}
              className={styles.pieceImage}
              style={{ left: pieceLeft, width: handleWidth }}
            />
          </>
        )}

        {status === "loading" && (
          <div className={styles.overlayCenter}>正在加载验证图片...</div>
        )}

        {status === "error" && (
          <button type="button" onClick={() => void load()} className={styles.overlayCenter}>
            <RefreshCw size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{errorText}，点击重试</span>
          </button>
        )}

        {(status === "success" || status === "failed") && (
          <div className={styles.statusBar} data-status={status}>
            {status === "success" ? "验证通过" : "验证未通过，请重试"}
          </div>
        )}

        {challenge && status !== "success" && (
          <button
            type="button"
            onClick={() => void load()}
            disabled={disabled || status === "verifying" || status === "dragging"}
            className={styles.refreshBtn}
            aria-label="刷新验证图片"
          >
            <RefreshCw size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className={styles.track}>
        <div
          className={styles.trackFill}
          data-status={status}
          style={{ width: pieceLeft + handleWidth / 2 }}
        />
        <div className={styles.trackHint}>
          {status === "success"
            ? ""
            : status === "verifying"
              ? "正在验证..."
              : "向右拖动滑块完成拼图"}
        </div>
        <button
          type="button"
          aria-label="拖动滑块完成验证"
          disabled={!interactive}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => void handlePointerUp()}
          onPointerCancel={handlePointerCancel}
          className={styles.thumb}
          data-status={status}
          style={{ left: pieceLeft, width: handleWidth }}
        >
          {status === "success" ? (
            <Check size={16} strokeWidth={1.75} aria-hidden="true" />
          ) : status === "failed" ? (
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <ChevronsRight size={16} strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
};

export default SliderCaptcha;
