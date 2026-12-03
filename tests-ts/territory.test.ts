// How the expected territory and the stones' fate are drawn in each style (src/ui/territory.ts).
import { describe, expect, it, vi } from "vitest";
import { stoneOwnership, territorySquares } from "../src/ui/territory";
import { THEME } from "../src/ui/theme";

vi.mock("../src/state/platform", () => ({ platform: {} }));

/** Rows from the bottom up: Black's for sure, a bit White's, nobody's; a bit Black's, White's for sure, almost nobody's. */
const GRID = [
  [1, -0.2, 0],
  [0.5, -1, 0.001],
];
const at = (squares: ReturnType<typeof territorySquares>) =>
  Object.fromEntries(squares.map((s) => [`${s.x},${s.y}`, `${s.owner} ${s.size.toFixed(2)} ${s.opacity.toFixed(2)}`]));
const full = (2 * THEME.markSize * THEME.stoneRadius).toFixed(2);
const half = (THEME.markSize * THEME.stoneRadius).toFixed(2);

describe("the expected territory", () => {
  it("is colored the more the surer it is, blended or in squares", () => {
    const squares = at(territorySquares(GRID, "blended"));
    expect(squares).toEqual({
      "0,0": "B 1.00 1.00",
      "1,0": `W 1.00 ${(0.2 ** (1 / 1.33)).toFixed(2)}`,
      "0,1": `B 1.00 ${(0.5 ** (1 / 1.33)).toFixed(2)}`,
      "1,1": "W 1.00 1.00",
    });
    expect(at(territorySquares(GRID, "shaded"))).toEqual(squares);
  });

  it("is marked with squares, the larger the surer", () => {
    expect(at(territorySquares(GRID, "marks"))).toEqual({
      "0,0": `B ${full} 1.00`,
      "1,0": `W ${(0.4 * THEME.markSize * THEME.stoneRadius).toFixed(2)} 1.00`,
      "0,1": `B ${half} 1.00`,
      "1,1": `W ${full} 1.00`,
    });
  });

  it("is in blocks where it is likely enough a side's", () => {
    expect(at(territorySquares(GRID, "blocks"))).toEqual({
      "0,0": "B 1.00 1.00",
      "0,1": "B 1.00 1.00",
      "1,1": "W 1.00 1.00",
    });
  });
});

describe("a stone", () => {
  const styles = { territory: "blended", stoneMarks: "weak" } as const;

  it("is marked when it is expected to die, or always, or never", () => {
    const marks = (["weak", "all", "none"] as const).map((stoneMarks) =>
      [0.5, -0.5].map((ownership) => stoneOwnership("B", ownership, { ...styles, stoneMarks }).mark?.owner ?? null),
    );
    expect(marks).toEqual([
      [null, "W"],
      ["B", "W"],
      [null, null],
    ]);
    expect(stoneOwnership("B", -0.5, styles).mark!.size.toFixed(2)).toBe(half);
  });

  it("is more transparent the less sure it lives, except among marks", () => {
    const opacity = (ownership: number, territory: "blended" | "marks" = "blended") =>
      stoneOwnership("W", ownership, { ...styles, territory }).opacity;
    expect([opacity(-1), opacity(-0.5), opacity(0.8)]).toEqual([1, 0.925, 0.85]);
    expect([opacity(-0.1, "marks"), opacity(0.8, "marks")]).toEqual([1, 1]);
  });
});
