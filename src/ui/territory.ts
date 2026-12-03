// How the expected territory is drawn (Settings → Appearance): as KaTrain does, in one of four styles on the points,
// and with marks on the stones.
//   blended: colors over the board, the surer the stronger, that flow into each other
//   shaded:  the same in squares
//   marks:   a square on each point, the surer the larger
//   blocks:  all of a side's territory in its color, and the rest left as it is

import type { Player } from "../core/constants";
import type { AppearanceSettings } from "../state/config";
import { THEME } from "./theme";

export interface TerritorySquare {
  /** the point */
  x: number;
  y: number;
  /** whose it is (with the loss of a teaching undo, always Black's: it has a color of its own) */
  owner: Player;
  /** the length of its sides: 1 covers the point's whole cell */
  size: number;
  opacity: number;
}

/**
 * The squares that show a grid of values in [-1, 1], positive for Black: rows from the bottom up. Values too small to
 * see have none.
 */
export function territorySquares(grid: number[][], style: AppearanceSettings["territory"]): TerritorySquare[] {
  const squares: TerritorySquare[] = [];
  grid.forEach((row, y) =>
    row.forEach((value, x) => {
      const sure = Math.min(1, Math.abs(value));
      const owner = value > 0 ? "B" : "W";
      if (style === "marks") {
        if (sure >= 0.01) squares.push({ x, y, owner, size: markSize(sure), opacity: 1 });
      } else if (style === "blocks") {
        if (sure > THEME.blocksThreshold) squares.push({ x, y, owner, size: 1, opacity: 1 });
      } else {
        const opacity = sure ** (1 / THEME.ownershipGamma);
        if (opacity >= 0.02) squares.push({ x, y, owner, size: 1, opacity });
      }
    }),
  );
  return squares;
}

/** The size of a mark, on a point or a stone, that says how sure it is (0 to 1) whose it is. */
const markSize = (sure: number) => THEME.markSize * sure * THEME.stoneRadius * 2;

/**
 * How a stone shows whose it is expected to be at the end (`ownership`, in [-1, 1], positive for Black): the less sure
 * it lives, the more transparent it is, except with the marks style; and its mark, if it gets one.
 */
export function stoneOwnership(
  player: Player,
  ownership: number,
  { territory, stoneMarks }: Pick<AppearanceSettings, "territory" | "stoneMarks">,
): { opacity: number; mark: { owner: Player; size: number } | null } {
  const owner: Player = ownership > 0 ? "B" : "W";
  const sure = Math.min(1, Math.abs(ownership));
  const lives = player === owner;
  const opacity =
    territory === "marks" ? 1 : lives ? THEME.stoneMinAlpha + (1 - THEME.stoneMinAlpha) * sure : THEME.stoneMinAlpha;
  const marked = stoneMarks === "all" || (stoneMarks === "weak" && !lives);
  return { opacity, mark: marked ? { owner, size: markSize(sure) } : null };
}
