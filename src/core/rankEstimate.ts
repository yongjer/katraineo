// Estimating the rank a game was played at with KataGo's human-like model: how likely each move played was for players
// of each rank (the human policies of src/core/humanReview.ts) says which rank plays most like the moves of the game.
// Each player is estimated over the whole game and over each phase of it.

import { BatchCancelled, mainLine } from "./batch";
import type { Player } from "./constants";
import type { KataGoEngine } from "./engine";
import type { GameNode } from "./gameNode";
import { humanProfile } from "./humanReview";
import { PHASE_FILTERS, PHASES, type Phase } from "./library";
import type { Move } from "./move";

/** The ranks asked about: every few ranks over the range of the human model; the estimate falls between them. */
export const ESTIMATE_RANKS = ["20k", "15k", "10k", "6k", "3k", "1k", "2d", "5d", "9d"] as const;
export const ESTIMATE_PROFILES = ESTIMATE_RANKS.map(humanProfile);

/** Fewer moves than this say too little about a rank. */
export const MIN_ESTIMATE_MOVES = 10;
/** The policy of a move the human model gives no chance to: one in a million, so that one move does not decide. */
const FLOOR = 1e-6;
/** The ranks whose likelihood is within this of the best one are the likely range (a likelihood ratio of e²). */
const RANGE_LOG_LIKELIHOOD = 2;

/** A rank as a number, as rankLabel (src/core/ai.ts) names them: 1k is 0, 1d is 1, 20k is -19, 9d is 9. */
export function rankValue(rank: string): number {
  const m = /^(\d+)\s*([kd])$/i.exec(rank.trim());
  if (!m) throw new Error(`not a rank: ${rank}`);
  const n = Number(m[1]);
  return m[2].toLowerCase() === "d" ? n : 1 - n;
}

export interface RankEstimate {
  /** the likeliest rank (see rankValue), between the ranks asked about */
  rank: number;
  /** the ranks that play the moves nearly as likely */
  low: number;
  high: number;
  /** the moves it is estimated from */
  moves: number;
}

/** The share of `move` in a policy (by KataGo's order: rows from the top, then pass). */
export function policyShare(policy: number[], move: Move, size: [number, number]): number {
  const [sx, sy] = size;
  if (move.isPass) return policy[sx * sy] ?? 0;
  const [x, y] = move.coords!;
  return policy[(sy - 1 - y) * sx + x] ?? 0;
}

/** The positions of the main line where a move other than a pass was played, with the move. */
export function playedPositions(root: GameNode): { position: GameNode; move: Move; depth: number }[] {
  return mainLine(root)
    .filter((n) => n.parent && n.move && !n.move.isPass)
    .map((n) => ({ position: n.parent!, move: n.move!, depth: n.depth }));
}

/**
 * The likeliest rank from the log-likelihood of the moves at each rank asked about (`points`, by rank value): the
 * peak of the parabola through the best one and its neighbors, and the range where the likelihood, interpolated
 * between the ranks, is within RANGE_LOG_LIKELIHOOD of it.
 */
export function likeliestRank(points: { value: number; ll: number }[], moves: number): RankEstimate {
  const k = points.reduce((best, p, i) => (p.ll > points[best].ll ? i : best), 0);
  const [x1, y1] = [points[k].value, points[k].ll];
  let rank = x1;
  if (k > 0 && k < points.length - 1) {
    const [x0, y0] = [points[k - 1].value, points[k - 1].ll];
    const [x2, y2] = [points[k + 1].value, points[k + 1].ll];
    const denominator = (x1 - x0) * (y1 - y2) - (x1 - x2) * (y1 - y0);
    if (denominator !== 0) {
      const vertex = x1 - (0.5 * ((x1 - x0) ** 2 * (y1 - y2) - (x1 - x2) ** 2 * (y1 - y0))) / denominator;
      rank = Math.min(x2, Math.max(x0, vertex));
    }
  }
  const floor = y1 - RANGE_LOG_LIKELIHOOD;
  /** Where the likelihood falls below `floor`, going from the best rank in `step`'s direction. */
  const edge = (step: 1 | -1) => {
    for (let i = k; i + step >= 0 && i + step < points.length; i += step) {
      const [a, b] = [points[i], points[i + step]];
      if (b.ll < floor) return a.value + ((b.value - a.value) * (a.ll - floor)) / (a.ll - b.ll);
    }
    return points[step > 0 ? points.length - 1 : 0].value;
  };
  return { rank, low: Math.min(edge(-1), rank), high: Math.max(edge(1), rank), moves };
}

export type GameRanks = Record<Player, Partial<Record<Phase, RankEstimate>>>;

/**
 * The rank each player played at, over the game and in each phase, from the human policies of the positions of the
 * main line (in their humanPolicies, see requestHumanPolicies); positions without all of them are left out. A phase
 * with fewer than MIN_ESTIMATE_MOVES moves of a player has no estimate.
 */
export function gameRanks(root: GameNode): GameRanks {
  const ranks: GameRanks = { B: {}, W: {} };
  const values = ESTIMATE_RANKS.map(rankValue);
  const [sx, sy] = root.boardSize;
  const played = playedPositions(root).flatMap(({ position, move, depth }) => {
    const policies = ESTIMATE_PROFILES.map((p) => position.humanPolicies.get(p));
    if (policies.some((p) => !p)) return [];
    const lls = policies.map((p) => Math.log(Math.max(FLOOR, policyShare(p!, move, root.boardSize))));
    return [{ player: move.player, depth, lls }];
  });
  for (const phase of PHASES) {
    const [lo, hi] = (PHASE_FILTERS[phase] ?? [0, 1e9]).map((f) => Math.ceil(f * sx * sy));
    for (const player of ["B", "W"] as Player[]) {
      const moves = played.filter((m) => m.player === player && lo <= m.depth && m.depth < hi);
      if (moves.length < MIN_ESTIMATE_MOVES) continue;
      const points = values.map((value, i) => ({ value, ll: moves.reduce((s, m) => s + m.lls[i], 0) }));
      ranks[player][phase] = likeliestRank(points, moves.length);
    }
  }
  return ranks;
}

/** A position KataGo cannot give a policy of is asked for this often, then left out. */
const MAX_ATTEMPTS = 3;
const MAX_ENGINE_DOWN_MS = 60_000;
const POLL_MS = 200;

/**
 * Ask KataGo for the human policies of `profiles` at the positions before each move of the main line that do not have
 * them yet (one visit each), storing them in the positions' humanPolicies. Resolves once each has its policies or was
 * left out; rejects with BatchCancelled when `signal` aborts, and when the engine stays down.
 */
export async function requestHumanPolicies(
  engine: KataGoEngine,
  root: GameNode,
  opts: {
    profiles?: readonly string[];
    priority: number;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<void> {
  const profiles = opts.profiles ?? ESTIMATE_PROFILES;
  const positions = [...new Set(playedPositions(root).map((p) => p.position))];
  const attempts = new Map<string, number>();
  const failed = new Set<string>();
  const key = (node: GameNode, profile: string) => `${node.id} ${profile}`;
  const request = (node: GameNode, profile: string) => {
    const k = key(node, profile);
    const n = (attempts.get(k) ?? 0) + 1;
    attempts.set(k, n);
    if (n > MAX_ATTEMPTS) return void failed.add(k);
    engine.requestAnalysis(node, {
      callback: (result, partial) => !partial && node.humanPolicies.set(profile, result.humanPolicy ?? null),
      errorCallback: () => failed.add(k),
      priority: opts.priority,
      visits: 1,
      timeLimit: false,
      ownership: false,
      reportEvery: null,
      // averaged over the 8 symmetries of the board: one picked at random each time KataGo starts moves the shares
      // enough (a third, at times) to move the estimate by ranks between one run and the next
      extraSettings: { humanSLProfile: profile, ignorePreRootHistory: false, rootNumSymmetriesToSample: 8 },
    });
  };
  const left = () =>
    positions.flatMap((node) =>
      profiles.filter((p) => !node.humanPolicies.has(p) && !failed.has(key(node, p))).map((p) => [node, p] as const),
    );
  const total = positions.length * profiles.length;
  for (const [node, profile] of left()) request(node, profile);
  let downSince: number | null = null;
  for (;;) {
    const remaining = left();
    opts.onProgress?.(total - remaining.length, total);
    if (!remaining.length) return;
    if (opts.signal?.aborted) {
      engine.forgetGame(root);
      throw new BatchCancelled();
    }
    if (engine.isAlive) {
      downSince = null;
      // a query the engine dropped (when it restarted) is asked again
      const pending = engine.pendingNodes();
      for (const [node, profile] of remaining) if (!pending.has(node)) request(node, profile);
    } else {
      downSince ??= performance.now();
      if (engine.state === "dead" || performance.now() - downSince > MAX_ENGINE_DOWN_MS)
        throw new Error(engine.lastError ?? "KataGo is not running");
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
