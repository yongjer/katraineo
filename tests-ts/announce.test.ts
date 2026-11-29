import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/state/platform", () => ({
  platform: { saveConfig: async () => {} },
}));

import { mainLine } from "../src/core/batch";
import { Game } from "../src/core/game";
import { GameNode } from "../src/core/gameNode";
import * as i18n from "../src/core/i18n";
import { Move } from "../src/core/move";
import { parseSgf } from "../src/core/sgf";
import { useStore } from "../src/state/store";
import { evaluationText, followGame, lastAnnouncement, moveText, pointText } from "../src/ui/Announcer";
import { golden, sgf } from "./fakeEngine";
import { host } from "./helpers";

const english = i18n.parsePo(readFileSync(join(__dirname, "../src/i18n/en.po"), "utf-8"));
i18n.setCatalogs(english, english);

/** A 9x9 game where Black's third move captures a stone. */
function capturingGame() {
  const game = new Game(host, null, { moveTree: new GameNode(null, { SZ: 9 }) });
  for (const [x, y, p] of [
    [1, 0, "B"],
    [0, 0, "W"],
    [0, 1, "B"],
  ] as const)
    game.play(new Move([x, y], p));
  return game;
}

describe("telling a screen reader what happens", () => {
  it("names a point and what is on it", () => {
    expect(pointText([3, 3], "B")).toBe("D4, black stone");
    expect(pointText([8, 0], "W")).toBe("J1, white stone");
    expect(pointText([0, 18], null)).toBe("A19, empty");
  });

  it("tells a move, its number and what it captured", () => {
    const game = capturingGame();
    expect(moveText(game, game.currentNode)).toBe("Move 3: Black A2, 1 captured");
    expect(moveText(game, game.currentNode.parent!)).toBe("Move 2: White A1");
    expect(moveText(game, game.root)).toBe("Start of the game");
    game.play(new Move(null, "W"));
    expect(moveText(game, game.currentNode)).toBe("Move 4: White passes");
  });

  it("tells KataGo's evaluation and what the move lost", () => {
    const root = parseSgf(sgf);
    const main = mainLine(root);
    for (const a of golden.analyses) main[a.index].setAnalysis(a.json, null, false, null, a.partial);
    const node = main.find((n) => n.parent && n.move && (n.pointsLost ?? 0) > 1)!;
    const text = evaluationText(node)!;
    expect(text).toMatch(/^KataGo: (Black|White) leads by \d+\.\d, (Black|White) \d+% to win\. /);
    expect(text).toContain(`lost ${node.pointsLost!.toFixed(1)} points`);
    expect(evaluationText(new GameNode(null, { SZ: 19 }))).toBeNull();
  });

  it("follows the game on screen", () => {
    const game = capturingGame();
    useStore.setState({ game });
    const stop = followGame();
    game.undo(1);
    useStore.setState({ tick: useStore.getState().tick + 1 });
    expect(lastAnnouncement()).toBe("Move 2: White A1");
    game.redo(1);
    useStore.setState({ tick: useStore.getState().tick + 1 });
    expect(lastAnnouncement()).toBe("Move 3: Black A2, 1 captured");
    stop();
    game.undo(1);
    useStore.setState({ tick: useStore.getState().tick + 1 });
    expect(lastAnnouncement()).toBe("Move 3: Black A2, 1 captured");
  });
});
