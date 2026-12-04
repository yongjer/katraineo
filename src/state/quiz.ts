// Which open games are quizzes of the mistake deck (src/state/deck.ts): a position to find a better move in, with
// KataGo's hints hidden until the move is played and judged.

import type { BoardTransform, DeckCard } from "../core/deck";
import type { Game } from "../core/game";
import type { GameNode } from "../core/gameNode";

export interface QuizResult {
  /** the move played on screen (first move for a multi-move problem), or null when the player gave up */
  move: string | null;
  pointsLost: number | null;
  passed: boolean;
  /** an SGF comment from the problem tree explaining the outcome, if any */
  comment?: string;
  /** when it was judged, and when the card comes back */
  at: number;
  due: number;
}

export interface Quiz {
  card: DeckCard;
  /** where the move is to be found */
  position: GameNode;
  /** orientation / color transform applied for this review */
  transform: BoardTransform;
  /** board dimensions, for mapping displayed coordinates back to the canonical position */
  boardSize: [number, number];
  /** for multi-move problems: the root and current node of the (transformed) solution tree */
  solutionRoot: GameNode | null;
  solutionNode: GameNode | null;
  /** the node in the game the solver is expected to play from next */
  expectFrom: GameNode;
  /** the opponent's last reply while a multi-move problem is still under way */
  lastReply: { move: string; comment: string } | null;
  /** the first move played from the position: the one judged (or recorded for a multi-move problem) */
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
