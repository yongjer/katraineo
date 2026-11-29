// Reviewing a game with KataGo's human-like model (engine.humanlike_model): what players of a rank would play in a
// position, next to what KataGo finds best, and whether a mistake is one players of that rank often make or a rare
// blunder. The human policy of a position comes from a one-visit query with a humanSLProfile (src/state/human.ts).

import type { CandidateMove, GameNode } from "./gameNode";
import { MISTAKE_POINTS } from "./library";
import { Move } from "./move";
import { varToGrid } from "./utils";

/** The ranks to compare with: the profiles of the human model trained on modern (post-AlphaZero) games. */
export const HUMAN_RANKS = [
  "20k", "15k", "12k", "10k", "8k", "6k", "5k", "4k", "3k", "2k", "1k",
  "1d", "2d", "3d", "4d", "5d", "6d", "7d", "8d", "9d",
] as const; // prettier-ignore
export const DEFAULT_HUMAN_RANK = "5k";

/** The humanSLProfile of a rank, e.g. "rank_5k". */
export const humanProfile = (rank: string) => `rank_${rank}`;

/** Human moves below this share are not shown: players of the rank hardly consider them. */
export const MIN_HUMAN_SHARE = 0.03;

/** The moves of a human policy (or any policy), the likeliest first, with their share. */
export function rankedMoves(policy: number[], node: GameNode): { move: Move; share: number }[] {
  const [sx, sy] = node.boardSize;
  const grid = varToGrid(policy, [sx, sy]);
  const player = node.nextPlayer;
  const moves: { move: Move; share: number }[] = [];
  for (let x = 0; x < sx; x++)
    for (let y = 0; y < sy; y++) if (grid[y][x] > 0) moves.push({ move: new Move([x, y], player), share: grid[y][x] });
  const pass = policy.length > sx * sy ? policy[policy.length - 1] : 0;
  if (pass > 0) moves.push({ move: Move.pass(player), share: pass });
  return moves.sort((a, b) => b.share - a.share);
}

/** What players of a rank would play in a position, and what KataGo makes of each move. */
export interface HumanMove {
  move: Move;
  /** of the human policy */
  share: number;
  /** KataGo's evaluation, when it has one */
  candidate: CandidateMove | null;
}

/** The likeliest human moves (at most `max`, each with at least MIN_HUMAN_SHARE). */
export function topHumanMoves(policy: number[], node: GameNode, max = 5): HumanMove[] {
  const candidates = new Map(node.candidateMoves.map((c) => [c.move, c]));
  return rankedMoves(policy, node)
    .filter((m, i) => i === 0 || m.share >= MIN_HUMAN_SHARE)
    .slice(0, max)
    .map(({ move, share }) => ({ move, share, candidate: candidates.get(move.gtp()) ?? null }));
}

/** How the move played into `node` compares with what players of the rank would play. */
export type Verdict =
  /** a mistake players of the rank often make */
  | "typical-mistake"
  /** a mistake players of the rank seldom make */
  | "rare-blunder"
  | "mistake"
  /** not a mistake, and a move few players of the rank would find */
  | "fine-find"
  | "fine";

/** A mistake that this share of players of the rank, or more, would make is typical of the rank. */
export const TYPICAL_SHARE = 0.1;
/** A mistake that less than this share would make is rare. */
export const RARE_SHARE = 0.02;

export interface PlayedMove {
  move: Move;
  pointsLost: number;
  /** of the human policy of the position before it */
  share: number;
  /** among the human moves: 1 for the likeliest */
  humanRank: number;
  verdict: Verdict;
}

/** The move played into `node`, judged by its point loss and by how many players of the rank would play it. */
export function judgePlayedMove(node: GameNode, parentPolicy: number[]): PlayedMove | null {
  const move = node.move;
  const parent = node.parent;
  const pointsLost = node.pointsLost;
  if (!move || !parent || pointsLost === null) return null;
  const ranked = rankedMoves(parentPolicy, parent);
  const index = ranked.findIndex((m) => m.move.equals(move));
  const share = index < 0 ? 0 : ranked[index].share;
  let verdict: Verdict;
  if (pointsLost >= MISTAKE_POINTS) {
    verdict = share >= TYPICAL_SHARE ? "typical-mistake" : share < RARE_SHARE ? "rare-blunder" : "mistake";
  } else {
    verdict = pointsLost < 1 && share < RARE_SHARE ? "fine-find" : "fine";
  }
  return { move, pointsLost, share, humanRank: index < 0 ? ranked.length + 1 : index + 1, verdict };
}
