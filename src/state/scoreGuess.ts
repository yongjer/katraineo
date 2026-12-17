// Guessing the score of a position that Set up Position made with a random score (New Game → Set up Position →
// Random score): KataGo's view of the game stays hidden while the position is made and until the guess
// (src/state/lockAi.ts), and the bar above the board (src/ui/GuessBar.tsx) asks for it, then shows how far off it was.

import type { Game, NewGameSettings } from "../core/game";
import type { GameNode } from "../core/gameNode";

export interface ScoreGuess {
  /** what made the position: to make another one like it */
  settings: NewGameSettings;
  untilMove: number;
  /** the largest lead the position was aimed at, for either side */
  range: number;
  /** the position to guess, once self-play has made it */
  position: GameNode | null;
  /** the guess, Black's lead (negative: White's), and KataGo's score of the position then */
  guess: number | null;
  answer: number | null;
}

const guesses = new WeakMap<Game, ScoreGuess>();

export function scoreGuessOf(game: Game | null | undefined): ScoreGuess | undefined {
  return game ? guesses.get(game) : undefined;
}

export function setScoreGuess(game: Game, guess: ScoreGuess) {
  guesses.set(game, guess);
}

/** The game is a position to guess the score of, not guessed yet: KataGo's view stays hidden. */
export function guessHidesAnalysis(game: Game | null | undefined): boolean {
  const guess = scoreGuessOf(game);
  return !!guess && guess.answer === null;
}

/** A score to aim at, at random between -range and +range, in half points. */
export function randomTarget(range: number, random = Math.random): number {
  const r = Math.abs(range);
  return Math.round((random() * 2 - 1) * r * 2) / 2 || 0; // (not -0)
}

/** The guesses of this session: how many, and how far off they were in all. */
const session = { count: 0, error: 0 };

export function guessSession(): { count: number; average: number } {
  return { count: session.count, average: session.count ? session.error / session.count : 0 };
}

/** Take a guess at the position's score: KataGo's score of it is the answer. False while it has none yet. */
export function answerGuess(guess: ScoreGuess, value: number): boolean {
  const score = guess.position?.score;
  if (score === null || score === undefined || guess.answer !== null) return false;
  guess.guess = value;
  guess.answer = score;
  session.count += 1;
  session.error += Math.abs(value - score);
  return true;
}
