// Which open games are quizzes of the mistake deck (src/state/deck.ts): a position to find a better move in, with
// KataGo's hints hidden until the move is played and judged.

import type { DeckCard } from "../core/deck";
import type { Game } from "../core/game";
import type { GameNode } from "../core/gameNode";

export interface QuizResult {
  /** the move played, or null when the player gave up */
  move: string | null;
  pointsLost: number | null;
  passed: boolean;
  /** when it was judged, and when the card comes back */
  at: number;
  due: number;
}

export interface Quiz {
  card: DeckCard;
  /** where the move is to be found */
  position: GameNode;
  /** the first move played from the position: the one judged */
  answer: GameNode | null;
  result: QuizResult | null;
  /** the cards after this one in this run of reviews (their ids), and this card's place in the run */
  queue: string[];
  index: number;
  total: number;
}

const quizzes = new WeakMap<Game, Quiz>();

export function quizOf(game: Game | null | undefined): Quiz | undefined {
  return game ? quizzes.get(game) : undefined;
}

export function setQuiz(game: Game, quiz: Quiz) {
  quizzes.set(game, quiz);
}

/** The game is a quiz not answered yet: KataGo's hints and evaluations stay hidden. */
export function quizHidesAnalysis(game: Game | null | undefined): boolean {
  const quiz = quizOf(game);
  return !!quiz && !quiz.result;
}
