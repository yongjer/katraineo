// The point loss series of the graph: how many points each move of the line lost.
import { describe, expect, it } from "vitest";
import type { GameNode, KataGoResponse } from "../src/core/gameNode";
import { parseSgf } from "../src/core/sgf";
import { parseSavedConfig } from "../src/state/config";
import { pointLossRange, pointLossSeries } from "../src/ui/graphData";

/** KataGo's analysis of a position: Black leads by `score`. */
const analysis = (score: number): KataGoResponse =>
  ({
    id: "x",
    rootInfo: { scoreLead: score, winrate: 0.5, visits: 500 },
    moveInfos: [{ move: "C3", order: 0, scoreLead: score, winrate: 0.5, visits: 400, pv: ["C3"] }],
  }) as unknown as KataGoResponse;

/** The main line of a game record, each position analysed with Black's lead given (null: not analysed). */
function line(sgf: string, scores: (number | null)[]): GameNode[] {
  const nodes = [parseSgf(sgf)];
  while (nodes[nodes.length - 1].children.length) nodes.push(nodes[nodes.length - 1].children[0]);
  scores.forEach((s, i) => void (s !== null && nodes[i].setAnalysis(analysis(s), null)));
  return nodes;
}

describe("the point loss series", () => {
  it("gives each move the points it lost, Black's and White's", () => {
    const nodes = line("(;GM[1]FF[4]SZ[9];B[ee];W[cc];B[gc])", [0, -2, 1, -0.5]);
    expect(pointLossSeries(nodes)).toEqual([
      null, // the root: no move
      { index: 1, player: "B", loss: 2 },
      { index: 2, player: "W", loss: 3 },
      { index: 3, player: "B", loss: 1.5 },
    ]);
  });

  it("gives a move that gained points no loss", () => {
    expect(pointLossSeries(line("(;SZ[9];B[ee])", [0, 1]))[1]).toEqual({ index: 1, player: "B", loss: 0 });
  });

  it("leaves out the moves that KataGo has not analysed, or whose position before them it has not", () => {
    const series = pointLossSeries(line("(;SZ[9];B[ee];W[cc];B[gc])", [0, -2, null, 1]));
    expect(series).toEqual([null, { index: 1, player: "B", loss: 2 }, null, null]);
  });

  it("counts a pass as a move", () => {
    const series = pointLossSeries(line("(;SZ[9];B[ee];W[])", [0, 0, 4]));
    expect(series[2]).toEqual({ index: 2, player: "W", loss: 4 });
  });

  it("starts with White's first move in a handicap game", () => {
    const series = pointLossSeries(line("(;SZ[9]HA[2]AB[cc][gg];W[ee];B[cg])", [5, 6, 4]));
    expect(series).toEqual([null, { index: 1, player: "W", loss: 1 }, { index: 2, player: "B", loss: 2 }]);
  });

  it("is drawn to the largest loss, rounded up to 5 points", () => {
    const of = (...losses: number[]) => pointLossRange(losses.map((loss, index) => ({ index, player: "B", loss })));
    expect(pointLossRange([])).toBe(5);
    expect(pointLossRange([null, null])).toBe(5);
    expect(of(0, 0)).toBe(5);
    expect(of(1, 5)).toBe(5);
    expect(of(5.1)).toBe(10);
    expect(of(2, 12)).toBe(15);
  });
});

describe("the graph's series", () => {
  it("show the point loss only when asked for, and remember it", () => {
    expect(parseSavedConfig(null).ui.graph).toEqual({ score: true, winrate: true, pointloss: false });
    // a config saved before there was a point loss series
    const old = parseSavedConfig(JSON.stringify({ ui: { graph: { score: false, winrate: true } } }));
    expect(old.ui.graph).toEqual({ score: false, winrate: true, pointloss: false });
    const on = parseSavedConfig(JSON.stringify({ ui: { graph: { score: true, winrate: true, pointloss: true } } }));
    expect(on.ui.graph.pointloss).toBe(true);
  });
});
