// Replaying the moves of the line on screen on their own (src/state/replay.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const played = vi.hoisted(() => [] as string[]);
vi.mock("../src/state/platform", () => ({ platform: { saveConfig: async () => {} } }));
vi.mock("../src/ui/sounds", () => ({
  sounds: { stone: () => played.push("stone"), capture: () => played.push("capture") },
}));

import { Game } from "../src/core/game";
import { GameNode } from "../src/core/gameNode";
import { Move } from "../src/core/move";
import { get, set } from "../src/state/appState";
import { redo, startReplay, stopReplay, toggleReplay, updateConfig } from "../src/state/store";
import { host } from "./helpers";

/** A 5×5 game: black captures white's A1 stone with its fifth move. */
function game() {
  const g = new Game(host, null, { moveTree: new GameNode(null, { SZ: 5 }) });
  for (const m of ["B1", "A1", "C3", "pass", "A2", "E5"]) g.play(Move.fromGtp(m, g.currentNode.nextPlayer));
  g.setCurrentNode(g.root);
  return g;
}

beforeEach(() => {
  vi.useFakeTimers();
  played.length = 0;
  updateConfig((c) => void (c.general.replay_seconds = 2));
  set({ game: game() });
});
afterEach(() => {
  stopReplay();
  vi.runOnlyPendingTimers(); // the render refresh() scheduled
  vi.useRealTimers();
});

const moveNumber = () => get().game!.currentNode.depth;

describe("replaying a game", () => {
  it("plays the moves of the line one every few seconds, with their sounds, and stops at its end", () => {
    startReplay();
    expect(get().replaying).toBe(true);
    vi.advanceTimersByTime(1999);
    expect(moveNumber()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(moveNumber()).toBe(1);
    vi.advanceTimersByTime(2000 * 4);
    expect(moveNumber()).toBe(5);
    expect(played).toEqual(["stone", "stone", "stone", "capture"]); // the pass is silent
    vi.advanceTimersByTime(2000);
    expect(moveNumber()).toBe(6);
    expect(get().replaying).toBe(false);
    vi.advanceTimersByTime(10000);
    expect(moveNumber()).toBe(6);
  });

  it("starts again from the beginning when at the end of the line", () => {
    get().game!.redo(99);
    startReplay();
    expect(moveNumber()).toBe(0);
    vi.advanceTimersByTime(2000);
    expect(moveNumber()).toBe(1);
  });

  it("pauses and goes on with the same button", () => {
    toggleReplay();
    vi.advanceTimersByTime(4000);
    toggleReplay();
    expect(get().replaying).toBe(false);
    vi.advanceTimersByTime(10000);
    expect(moveNumber()).toBe(2);
    toggleReplay();
    vi.advanceTimersByTime(2000);
    expect(moveNumber()).toBe(3);
  });

  it("stops when the user moves elsewhere, or another game is on screen", () => {
    startReplay();
    vi.advanceTimersByTime(2000);
    redo(1);
    vi.advanceTimersByTime(20); // the next render
    expect(get().replaying).toBe(false);
    vi.advanceTimersByTime(10000);
    expect(moveNumber()).toBe(2);

    startReplay();
    vi.advanceTimersByTime(20);
    set({ game: game() });
    expect(get().replaying).toBe(false);
  });

  it("follows the pace set while it runs", () => {
    startReplay();
    updateConfig((c) => void (c.general.replay_seconds = 0.5));
    vi.advanceTimersByTime(2000); // the first wait was set at 2 s
    vi.advanceTimersByTime(500);
    expect(moveNumber()).toBe(2);
  });
});
