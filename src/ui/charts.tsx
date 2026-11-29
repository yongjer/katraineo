// The pieces the charts of Progress are made of (src/ui/dialogs/ProgressDialog.tsx and DeckHistory.tsx): stat
// tiles, the width of a chart, axis ticks and bars.

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { t } from "../core/i18n";

export const fmt = (v: number | null, digits = 1) => (v === null ? "–" : v.toFixed(digits));

export function Tile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-delta">{children}</div>
    </div>
  );
}

/**
 * The change against earlier games or days: an arrow for its direction, colored by whether it is better, and what it
 * is compared with (`against`).
 */
export function Delta({
  now,
  before,
  upIsGood = false,
  digits = 1,
  unit = "",
  against = t("progress:vs-earlier"),
}: {
  now: number | null;
  before: number | null;
  upIsGood?: boolean;
  digits?: number;
  unit?: string;
  against?: string;
}) {
  if (now === null || before === null) return null;
  const d = now - before;
  if (Math.abs(d) < 0.5 * 10 ** -digits) return <span>{t("progress:no-change")}</span>;
  const better = d > 0 === upIsGood;
  return (
    <span className={better ? "delta-better" : "delta-worse"}>
      {d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(digits)}
      {unit} {against}
    </span>
  );
}

/** The width of an element, following it as it resizes. */
export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Round tick values from lo to hi. */
export function ticks(lo: number, hi: number, count = 4): number[] {
  const step = [1, 2, 5, 10, 20, 25, 50].find((s) => (hi - lo) / s <= count) ?? 100;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

/** A horizontal bar, square at the baseline (x0) and rounded at its end. */
export function barPath(x0: number, y0: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h / 2);
  return `M${x0},${y0}H${x0 + w - r}Q${x0 + w},${y0} ${x0 + w},${y0 + r}V${y0 + h - r}Q${x0 + w},${y0 + h} ${
    x0 + w - r
  },${y0 + h}H${x0}Z`;
}

/** A vertical bar standing on the baseline (y0, below), square there and rounded at its top when `rounded`. */
export function columnPath(x0: number, y0: number, w: number, h: number, rounded = true): string {
  const r = rounded ? Math.min(4, w / 2, h) : 0;
  const top = y0 - h;
  return `M${x0},${y0}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + w - r}Q${x0 + w},${top} ${x0 + w},${
    top + r
  }V${y0}Z`;
}
