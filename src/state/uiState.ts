// UI state that is not part of the game or the config: dialogs, the mode tab, coordinates, selecting a region.

import type { UiMode } from "../core/constants";
import { t, tf } from "../core/i18n";
import { get, refresh, set, setStatus, type DialogKind, type FocusMode, type Rotation } from "./appState";
import { clearStatus } from "./engineState";
import { platform } from "./platform";

/** A dialog can stop closing (Escape, the close button, a click outside) to ask about unsaved changes first. */
let dialogCloseGuard: (() => boolean) | null = null;
export function setDialogCloseGuard(guard: (() => boolean) | null) {
  dialogCloseGuard = guard;
}

/** Close the open dialog unless its close guard keeps it open. */
export function requestCloseDialog() {
  if (dialogCloseGuard?.()) return;
  openDialog(null);
}

export function openDialog(dialog: DialogKind) {
  set((s) => ({ dialog, timer: dialog ? { ...s.timer, paused: true } : s.timer })); // popups pause the clock, as in KaTrain
  if (dialog === null) refresh();
}

export function setMode(mode: UiMode) {
  set({ mode });
  refresh();
}

/** Cycle the focus modes: side panels hidden, then only the board, then everything again (KaTrain's zen mode). */
export function cycleFocusMode() {
  set((s) => ({ focusMode: ((s.focusMode + 1) % 3) as FocusMode }));
}

export function setFocusMode(focusMode: FocusMode) {
  set({ focusMode });
}

export function toggleCoordinates() {
  set((s) => ({ showCoords: !s.showCoords }));
}

/** Turn the board by a quarter turn clockwise: only how it is shown, in this tab. */
export function rotateBoard() {
  set((s) => ({ rotation: ((s.rotation + 1) % 4) as Rotation }));
}

// ---------------------------------------------------------------- region of interest
export function setRegionOfInterest(region: [number, number, number, number] | null) {
  get().game?.setRegionOfInterest(region);
  refresh();
}

export function startRegionSelect() {
  if (!get().game) return;
  set({ selectingRegion: true });
  setStatus(t("analysis:region:start"), "info");
}

export function finishRegionSelect(region: [number, number, number, number] | null) {
  const game = get().game;
  set({ selectingRegion: false });
  if (game && region) game.setRegionOfInterest(region);
  clearStatus();
  refresh();
}

/** Fill the screen with the window (the page, in a browser), or stop; not on phones and tablets. */
export async function toggleFullscreen() {
  const fullscreen = platform.fullscreen;
  if (!fullscreen) return;
  try {
    await fullscreen.set(!(await fullscreen.isOn()));
  } catch (e) {
    setStatus(tf("fullscreen:failed", { error: String(e) }), "error");
  }
}
