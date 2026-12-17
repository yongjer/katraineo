// Go to move…: the node of a move number on the line through the current node.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/state/platform", () => ({
  platform: { saveConfig: async () => {} },
}));

import { parseSgf } from "../src/core/sgf";
import { nodeAtMove } from "../src/state/moves";
import { ACTIONS } from "../src/ui/shortcuts";

// main line D4 Q16 C3 D3, a variation at move 3: R4 Q4
const root = parseSgf("(;GM[1]FF[4]SZ[19];B[dp];W[pd](;B[cq];W[dq])(;B[qp];W[pp]))");
const at = (...gtp: string[]) => {
  let n = root;
  for (const m of gtp) n = n.children.find((c) => c.move?.gtp() === m)!;
  return n;
};
const moves = (n: ReturnType<typeof at>) => n.nodesFromRoot.slice(1).map((m) => m.move!.gtp());

describe("go to a move number", () => {
  it("goes back along the path, or on along the branch shown", () => {
    const variation = at("D4", "Q16", "R4");
    expect(moves(nodeAtMove(variation, 1))).toEqual(["D4"]);
    expect(nodeAtMove(variation, 0)).toBe(root);
    expect(nodeAtMove(variation, 3)).toBe(variation);
    // on along the variation it is in, not the main line
    expect(moves(nodeAtMove(variation, 4))).toEqual(["D4", "Q16", "R4", "Q4"]);
    // from the start: the main line
    expect(moves(nodeAtMove(root, 4))).toEqual(["D4", "Q16", "C3", "D3"]);
  });

  it("stops at the last move of the line", () => {
    expect(moves(nodeAtMove(at("D4"), 99))).toEqual(["D4", "Q16", "C3", "D3"]);
    expect(nodeAtMove(at("D4"), Infinity).depth).toBe(4);
  });

  it("has a shortcut, Ctrl/Cmd+G", () => {
    expect(ACTIONS.find((a) => a.id === "go-to-move")?.defaults).toEqual(["Mod+G"]);
  });
});
