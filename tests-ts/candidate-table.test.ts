// The table of candidate moves (the Details tab): what it shows of an analysis.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/state/platform", () => ({
  platform: { saveConfig: async () => {} },
}));

import { GameNode } from "../src/core/gameNode";
import { CandidateTable } from "../src/ui/CandidateTable";

const info = (move: string, order: number, scoreLead: number, visits: number, prior?: number) => ({
  move,
  order,
  visits,
  winrate: 0.5 + scoreLead / 100,
  scoreLead,
  prior,
  pv: [move, "C3"],
});

function analyzed(moves: ReturnType<typeof info>[]) {
  const node = new GameNode(null, { SZ: 9 });
  node.setAnalysis({
    id: "x",
    moveInfos: moves,
    rootInfo: { visits: 300, winrate: 0.55, scoreLead: 5 },
    policy: new Array(82).fill(0.01),
  });
  return node;
}

const cells = (html: string) =>
  [...html.matchAll(/<tr>(.*?)<\/tr>/g)]
    .slice(1)
    .map((row) =>
      [...row[1].matchAll(/<t[hd][^>]*>(?:<button[^>]*>)?(.*?)(?:<\/button>)?<\/t[hd]>/g)].map((c) => c[1]),
    );

describe("the table of candidate moves", () => {
  it("lists them best first, with what KataGo says of each", () => {
    const node = analyzed([
      info("D5", 1, 3.2, 40, 0.12),
      info("E5", 0, 5, 250, 0.4567),
      info("pass", 3, -20, 1),
      info("A1", 2, -1, 0, 0.001),
    ]);
    const html = renderToStaticMarkup(createElement(CandidateTable, { node }));
    expect(html).toContain("<caption>");
    expect(cells(html)).toEqual([
      ["E5", "0.0", "B+5.0", "B 55.0%", "250", "45.7%"],
      ["D5", "1.8", "B+3.2", "B 53.2%", "40", "12.0%"],
      // a move without visits is left out; one without a prior has none
      ["pass", "25.0", "W+20.0", "W 70.0%", "1", "–"],
    ]);
  });

  it("is not there without an analysis", () => {
    expect(renderToStaticMarkup(createElement(CandidateTable, { node: new GameNode(null, { SZ: 9 }) }))).toBe("");
  });
});
