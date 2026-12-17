// Calibrated Rank with "adjust rank": its rank follows the results of the games played against it.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/state/platform", () => ({
  platform: { saveConfig: async () => {} },
}));

import { AI_RANK, MODE_PLAY } from "../src/core/constants";
import { Game } from "../src/core/game";
import { GameNode } from "../src/core/gameNode";
import { Move } from "../src/core/move";
import { KYU_RANKS, aiPlayedIn, nextKyuRank, updateAdaptiveRank, winnerOf } from "../src/state/adaptiveRank";
import { get, set } from "../src/state/appState";
import { mergeConfig, parseSavedConfig } from "../src/state/config";
import { updateConfig } from "../src/state/store";
import { host } from "./helpers";

function playedGame(...moves: (string | null)[]) {
  const game = new Game(host, null, { moveTree: new GameNode(null, { SZ: 9 }) });
  let node = game.root;
  for (const m of moves) node = node.play(m ? Move.fromGtp(m, node.nextPlayer) : Move.pass(node.nextPlayer));
  game.setCurrentNode(node);
  return game;
}
const score = (node: GameNode, scoreLead: number) =>
  node.setAnalysis({ id: "x", moveInfos: [], rootInfo: { visits: 1, winrate: 0.5, scoreLead } });

describe("the winner of a game", () => {
  it("is the one who did not resign, or who leads after two passes", () => {
    const resigned = playedGame("E5", "C3");
    expect(winnerOf(resigned)).toBeNull();
    resigned.currentNode.endState = "W+R";
    expect(winnerOf(resigned)).toBe("W");
    const passed = playedGame("E5", null, null);
    expect(winnerOf(passed)).toBeNull(); // no score yet
    score(passed.currentNode, -2.5);
    expect(winnerOf(passed)).toBe("W");
    score(passed.currentNode, 0);
    expect(winnerOf(passed)).toBeNull(); // a draw
  });
});

describe("the next rank", () => {
  it("is a step stronger after a win and weaker after a loss, within its range", () => {
    expect(nextKyuRank(4, true)).toBe(3);
    expect(nextKyuRank(4, false)).toBe(5);
    expect(nextKyuRank(4.4, true)).toBe(3);
    expect(nextKyuRank(KYU_RANKS[0], true)).toBe(KYU_RANKS[0]);
    expect(nextKyuRank(KYU_RANKS[1], false)).toBe(KYU_RANKS[1]);
  });
});

describe("after a game against Calibrated Rank", () => {
  const setUp = (adjust: boolean) => {
    updateConfig((c) => {
      c.ai[AI_RANK] = { kyu_rank: 4, adjust_rank: adjust };
      c.ui.players.B = { ...c.ui.players.B, type: "player:human" };
      c.ui.players.W = { ...c.ui.players.W, type: "player:ai", strategy: AI_RANK };
    });
    const game = playedGame("E5", "C3", "D4");
    aiPlayedIn(game);
    set({ game, mode: MODE_PLAY });
    return game;
  };

  it("moves its rank once, when it is to adjust it", () => {
    const game = setUp(true);
    updateAdaptiveRank();
    expect(get().config.ai[AI_RANK].kyu_rank).toBe(4); // not over yet
    game.currentNode.endState = "B+R"; // White resigned: you won
    updateAdaptiveRank();
    expect(get().config.ai[AI_RANK].kyu_rank).toBe(3);
    expect(get().status?.message).toContain("4k");
    updateAdaptiveRank();
    expect(get().config.ai[AI_RANK].kyu_rank).toBe(3);
  });

  it("leaves it when it is not to, or the game was not against it", () => {
    let game = setUp(false);
    game.currentNode.endState = "W+R";
    updateAdaptiveRank();
    expect(get().config.ai[AI_RANK].kyu_rank).toBe(4);
    // a game opened finished, in which the AI played nothing here
    const opened = playedGame("E5", "C3");
    opened.currentNode.endState = "B+R";
    updateConfig((c) => void (c.ai[AI_RANK].adjust_rank = true));
    set({ game: opened });
    updateAdaptiveRank();
    expect(get().config.ai[AI_RANK].kyu_rank).toBe(4);
    game = setUp(true);
    updateConfig((c) => void (c.ui.players.W.strategy = "ai:policy"));
    game.currentNode.endState = "W+R";
    updateAdaptiveRank();
    expect(get().config.ai[AI_RANK].kyu_rank).toBe(4);
  });

  it("is a setting, also in a config saved before there was one", () => {
    expect(parseSavedConfig(null).ai[AI_RANK]).toEqual({ kyu_rank: 4, adjust_rank: false });
    const saved = parseSavedConfig(JSON.stringify({ ai: { [AI_RANK]: { kyu_rank: 7 }, "ai:mine": { x: 1 } } }));
    expect(saved.ai[AI_RANK]).toEqual({ kyu_rank: 7, adjust_rank: false });
    expect(saved.ai["ai:mine"]).toEqual({ x: 1 });
    expect(mergeConfig({ ai: { a: { b: 1 } } }, { ai: { a: { c: 2 } } })).toEqual({ ai: { a: { b: 1, c: 2 } } });
  });
});
