// Lock AI (trainer/lock_ai): in Play mode, KataGo's view of the game stays hidden until the game is over.
import { describe, expect, it, vi } from "vitest";
import { MODE_ANALYZE, MODE_PLAY } from "../src/core/constants";
import { Game } from "../src/core/game";
import { GameNode } from "../src/core/gameNode";
import { Move } from "../src/core/move";
import { parseSavedConfig } from "../src/state/config";
import { aiLocked, analysisHiddenBy, gameIsOver } from "../src/state/lockAi";
import { host } from "./helpers";

vi.mock("../src/state/platform", () => ({
  platform: {
    isDesktop: true,
    loadConfig: async () => JSON.stringify({ trainer: { lock_ai: true } }),
    saveConfig: async () => {},
    makeTransport: () => ({
      setHandlers() {},
      start: async () => ({ ready: true }),
      send: async () => {},
      stop: async () => {},
    }),
    transportKind: () => "fake",
    appVersion: async () => "0.0.0",
    checkForUpdate: async () => null,
  },
}));

const newGame = () => new Game(host, null, { moveTree: new GameNode(null, { SZ: ["19"] }) });
const play = (g: Game, gtp: string, player: "B" | "W") => g.play(Move.fromGtp(gtp, player));

describe("the end of a game", () => {
  it("is a resignation, a loss on time or two passes, at the end of the line through the move shown", () => {
    const g = newGame();
    play(g, "Q16", "B");
    play(g, "D4", "W");
    expect(gameIsOver(g)).toBe(false);
    play(g, "pass", "B");
    expect(gameIsOver(g)).toBe(false);
    play(g, "pass", "W");
    expect(gameIsOver(g)).toBe(true);
    // looking back at an earlier move of the game that ended
    g.setCurrentNode(g.root.children[0]);
    expect(gameIsOver(g)).toBe(true);

    const resigned = newGame();
    play(resigned, "Q16", "B");
    resigned.currentNode.endState = "W+R";
    expect(gameIsOver(resigned)).toBe(true);
  });
});

describe("Lock AI", () => {
  const view = (lock: boolean, mode: typeof MODE_PLAY | typeof MODE_ANALYZE, game: Game) => {
    const config = parseSavedConfig(null);
    config.trainer.lock_ai = lock;
    return { config, mode, game };
  };

  it("hides KataGo's view while playing, until the game is over", () => {
    const g = newGame();
    play(g, "Q16", "B");
    expect(aiLocked(view(true, MODE_PLAY, g))).toBe(true);
    expect(analysisHiddenBy(view(true, MODE_PLAY, g))).toBe("lock");
    // Analysis mode, or the setting off
    expect(aiLocked(view(true, MODE_ANALYZE, g))).toBe(false);
    expect(aiLocked(view(false, MODE_PLAY, g))).toBe(false);
    expect(analysisHiddenBy(view(false, MODE_PLAY, g))).toBeNull();
    // the game is over
    play(g, "pass", "W");
    play(g, "pass", "B");
    expect(aiLocked(view(true, MODE_PLAY, g))).toBe(false);
  });

  it("refuses to turn on KataGo's hints while it hides them", async () => {
    const store = await import("../src/state/store");
    await store.init();
    const state = () => store.useStore.getState();
    expect(state().config.trainer.lock_ai).toBe(true);
    expect(state().mode).toBe(MODE_PLAY);
    const before = state().config.ui[MODE_PLAY].hints;
    store.toggleControl("hints");
    expect(state().config.ui[MODE_PLAY].hints).toBe(before);
    expect(state().status?.message).toContain("AI locked");
    // in Analysis mode they can be
    store.setMode(MODE_ANALYZE);
    const analysis = state().config.ui[MODE_ANALYZE].hints;
    store.toggleControl("hints");
    expect(state().config.ui[MODE_ANALYZE].hints).toBe(!analysis);
  });
});
