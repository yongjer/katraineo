// The point loss series of the graph (katrain/gui/widgets/graph.py, show_pointloss): how many points each move of the
// line through the current move lost, by KataGo's evaluation.

import type { Player } from "../core/constants";
import type { GameNode } from "../core/gameNode";

export interface PointLoss {
  /** the move's place in the line */
  index: number;
  player: Player;
  /** the points the move lost: a move that gained points lost none */
  loss: number;
}

/**
 * The point loss of each node of `nodes`, or null where there is none: the root, setup stones (handicap stones
 * included), and moves that KataGo has not analyzed yet (or whose position before them it has not).
 * A pass is a move like any other: it can lose points.
 */
export function pointLossSeries(nodes: GameNode[]): (PointLoss | null)[] {
  return nodes.map((node, index) => {
    const move = node.move;
    const lost = node.pointsLost;
    if (!move || lost === null) return null;
    return { index, player: move.player, loss: Math.max(0, lost) };
  });
}

/** The height of the point loss bars, in points: the largest loss, rounded up to a multiple of 5 (at least 5). */
export function pointLossRange(series: (PointLoss | null)[]): number {
  const largest = Math.max(0, ...series.map((p) => p?.loss ?? 0));
  return Math.max(Math.ceil(largest / 5), 1) * 5;
}
