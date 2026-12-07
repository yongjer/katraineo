// What hides KataGo's view of the game (its top moves and hints, its evaluation of the moves, the score, the win rate
// and the graph): a position of the mistake deck until its move is judged, a position whose score is to be guessed
// (src/state/scoreGuess.ts) until the guess, and *Lock AI* (trainer/lock_ai, a teaching setting) while you play, until
// the game is over. KataGo still analyzes all along: the AI plays, and the game can be
// reviewed in Analysis mode, or once it is over.

import { MODE_PLAY } from "../core/constants";
import type { Game } from "../core/game";
import type { State } from "./appState";
import { quizHidesAnalysis } from "./quiz";
import { guessHidesAnalysis } from "./scoreGuess";

/** Whether the line through the current move ends the game: resigned, out of time, or two passes. */
export function gameIsOver(game: Game): boolean {
  const line = game.mainLineThroughCurrent;
  const last = line[line.length - 1];
  return !!last.endState || (!!last.parent && last.isPass && last.parent.isPass);
}

type View = Pick<State, "config" | "mode" | "game">;

/** Lock AI hides KataGo's view: in Play mode, until the game is over. */
export function aiLocked(s: View): boolean {
  return !!s.game && s.config.trainer.lock_ai && s.mode === MODE_PLAY && !gameIsOver(s.game);
}

/** What hides KataGo's view of the game: a position of the mistake deck or to guess the score of, Lock AI, or nothing. */
export function analysisHiddenBy(s: View): "deck" | "guess" | "lock" | null {
  if (quizHidesAnalysis(s.game)) return "deck";
  if (guessHidesAnalysis(s.game)) return "guess";
  return aiLocked(s) ? "lock" : null;
}

/** The message that says why KataGo's view is hidden. */
export function hiddenMessage(by: "deck" | "guess" | "lock"): string {
  return `${by}:hidden`;
}
