// Guessing the score of a position made by Set up Position with a random score.
import { describe, expect, it } from "vitest";
import { Game } from "../src/core/game";
import { GameNode } from "../src/core/gameNode";
import { analysisHiddenBy, hiddenMessage } from "../src/state/lockAi";
import {
  answerGuess,
  guessHidesAnalysis,
  guessSession,
  randomTarget,
  setScoreGuess,
  type ScoreGuess,
} from "../src/state/scoreGuess";
import { parseSavedConfig } from "../src/state/config";
import { host } from "./helpers";

function guessOn(game: Game): ScoreGuess {
  const guess: ScoreGuess = {
    settings: { size: "19", komi: 6.5, handicap: 0, rules: "japanese" },
    untilMove: 2,
    range: 20,
    position: null,
    guess: null,
    answer: null,
  };
  setScoreGuess(game, guess);
  return guess;
}

describe("a random score to aim at", () => {
  it("is within the range, in half points", () => {
    expect(randomTarget(20, () => 0)).toBe(-20);
    expect(randomTarget(20, () => 0.999999)).toBe(20);
    expect(randomTarget(-30, () => 0.5)).toBe(0);
    expect(randomTarget(10, () => 0.6)).toBe(2);
    expect(Math.abs(randomTarget(7, () => 0.27) % 0.5)).toBe(0);
    expect(
      Object.is(
        randomTarget(1, () => 0.4),
        -0,
      ),
    ).toBe(false);
  });
});

describe("guessing the score", () => {
  it("hides KataGo's view until the guess", () => {
    const game = new Game(host, null, { moveTree: new GameNode(null, { SZ: 19 }) });
    const view = { game, mode: "analyze", config: parseSavedConfig(null) } as Parameters<typeof analysisHiddenBy>[0];
    expect(analysisHiddenBy(view)).toBeNull();
    const guess = guessOn(game);
    expect(guessHidesAnalysis(game)).toBe(true);
    expect(analysisHiddenBy(view)).toBe("guess");
    expect(hiddenMessage("guess")).toBe("guess:hidden");

    // the position is made, but KataGo has no score of it yet
    guess.position = game.root;
    expect(answerGuess(guess, 3)).toBe(false);
    game.root.setAnalysis({ id: "x", moveInfos: [], rootInfo: { visits: 10, winrate: 0.6, scoreLead: 4.5 } });

    const before = guessSession();
    expect(answerGuess(guess, 2)).toBe(true);
    expect(guess).toMatchObject({ guess: 2, answer: 4.5 });
    expect(analysisHiddenBy(view)).toBeNull();
    // once only
    expect(answerGuess(guess, 9)).toBe(false);
    const after = guessSession();
    expect(after.count).toBe(before.count + 1);
    expect(after.average * after.count - before.average * before.count).toBeCloseTo(2.5);
  });

  it("is off by default in the settings", () => {
    expect(parseSavedConfig(null).game.setup_random).toBe(false);
  });
});
