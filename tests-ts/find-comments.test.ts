// Finding text in the comments of a game (src/core/findComments.ts).
import { describe, expect, it } from "vitest";
import { findInComments } from "../src/core/findComments";
import { parseSgf } from "../src/core/sgf";

const game = parseSgf(
  "(;SZ[19]C[A lecture on ladders.];B[pd];W[dp]C[Fine.];B[pp](;W[dd]C[The LADDER works\nfor White here, so this is safe.];B[fq])(;W[qj]C[No ladder: white is captured.]))",
);
const where = (m: ReturnType<typeof findInComments>[number]) => [m.node.depth, m.node.move?.gtp() ?? null, m.mainLine];

describe("finding text in comments", () => {
  it("finds it in every branch, in any case, the main line first", () => {
    const found = findInComments(game, "ladder");
    expect(found.map(where)).toEqual([
      [0, null, true],
      [4, "D16", true],
      [4, "R10", false],
    ]);
    expect(found[1]).toMatchObject({
      before: "The ",
      match: "LADDER",
      after: " works for White here, so this i…",
    });
  });

  it("cuts long comments around the match", () => {
    const root = parseSgf(`(;SZ[9];B[ee]C[${"a".repeat(50)} ko ${"b".repeat(50)}])`);
    const [m] = findInComments(root, "KO");
    expect(m.before).toBe(`…${"a".repeat(31)} `);
    expect(m.after).toBe(` ${"b".repeat(31)}…`);
  });

  it("finds nothing for an empty text, and treats the text literally", () => {
    expect(findInComments(game, "  ")).toEqual([]);
    expect(findInComments(game, "safe.")).toHaveLength(1);
    expect(findInComments(game, "s.fe")).toHaveLength(0);
    expect(findInComments(game, "(")).toHaveLength(0);
  });

  it("stops at the limit", () => {
    expect(findInComments(game, "e", 2)).toHaveLength(2);
  });
});
