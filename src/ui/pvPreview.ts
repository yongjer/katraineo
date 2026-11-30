// The principal variation shown while the mouse is over a top move or next move: how many of its moves are shown.
// It is played out one move at a time (general/anim_pv_time, general/anim_pv_moves), as in KaTrain. Scrolling over
// the move (with a mouse wheel or a touchpad) and the keys , and . show fewer or more of them, and stop the animation.

import { create } from "zustand";
import { WheelStepper } from "./wheel";

interface PvPreview {
  /** what is previewed (a key for the node and point), or null */
  target: string | null;
  /** the moves of the previewed variation */
  length: number;
  /** how many of them are shown; null: all */
  depth: number | null;
  /** while the variation is played out: the moves it ends up showing at most; otherwise null */
  animateTo: number | null;
}

export const usePvPreview = create<PvPreview>(() => ({ target: null, length: 0, depth: null, animateTo: null }));

/** Playing a variation out on the board: the seconds between its moves, and how many it shows (0: all at once). */
export interface PvAnimation {
  seconds: number;
  moves: number;
}

let timer: ReturnType<typeof setTimeout> | null = null;

function stopAnimation() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (usePvPreview.getState().animateTo !== null) usePvPreview.setState({ animateTo: null });
}

/**
 * The board shows a variation (or none). Another move's is played out from its first move, or with no animation shown
 * whole; the same move's keeps how many moves are shown when analysis changes it.
 */
export function previewPv(target: string | null, length: number, animation: PvAnimation | null = null) {
  const s = usePvPreview.getState();
  if (s.target === target) {
    if (s.length !== length) usePvPreview.setState({ length });
    return;
  }
  stopAnimation();
  if (!target || length < 2 || !animation || animation.moves < 1) {
    usePvPreview.setState({ target, length, depth: null });
    return;
  }
  const ms = Math.max(0.05, animation.seconds) * 1000;
  usePvPreview.setState({ target, length, depth: 1, animateTo: animation.moves });
  const step = () => {
    const now = usePvPreview.getState();
    if (now.target !== target || now.animateTo === null) return;
    const end = Math.min(now.length, now.animateTo);
    const next = shownMoves(now.length, now.depth) + 1;
    if (next < end) {
      usePvPreview.setState({ depth: next });
      timer = setTimeout(step, ms);
    } else {
      // played out: all of it, or as many moves as the animation shows
      timer = null;
      usePvPreview.setState({ depth: end >= now.length ? null : end, animateTo: null });
    }
  };
  timer = setTimeout(step, ms);
}

/** The number of moves shown of a variation of `length` moves. */
export function shownMoves(length: number, depth: number | null): number {
  return depth === null ? length : Math.max(1, Math.min(length, depth));
}

/** Show `delta` more moves of the previewed variation (fewer if negative). Returns false if there is none. */
export function stepPvDepth(delta: number): boolean {
  const { target, length, depth } = usePvPreview.getState();
  if (!target || !length) return false;
  stopAnimation();
  const next = shownMoves(length, shownMoves(length, depth) + delta);
  usePvPreview.setState({ depth: next === length ? null : next });
  return true;
}

const wheel = new WheelStepper();

/** A wheel event over the previewed move: scrolling down shows more moves, up fewer. */
export function wheelPvDepth(deltaY: number, deltaMode: number, time: number) {
  const step = wheel.step(deltaY, deltaMode, time);
  if (step) stepPvDepth(step);
}
