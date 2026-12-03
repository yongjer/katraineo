// How the board lies on the screen: turned by quarter turns, as rotated by the user (src/state/uiState.ts). Points of
// the board are [column, row] from its bottom left corner (A1), as everywhere in the app; on the screen a point is in
// a cell, [column, row] from the top left.

import { GTP_COORD, type Coords } from "../core/move";
import type { Rotation } from "../state/appState";

export interface BoardView {
  /** the board's size on the screen: how many columns and rows of cells */
  width: number;
  height: number;
  /** the cell a point is in */
  toScreen(point: Coords): Coords;
  /** the point in a cell, or null outside the board */
  toBoard(cell: Coords): Coords | null;
  /** the coordinates written along the sides: for a column of cells (A, B, … or 1, 2, …), and for a row */
  columnLabel(column: number): string;
  rowLabel(row: number): string;
}

export function boardView([sx, sy]: readonly [number, number], rotation: Rotation): BoardView {
  const turned = rotation % 2 === 1;
  const [width, height] = turned ? [sy, sx] : [sx, sy];
  const toScreen = ([x, y]: Coords): Coords => {
    switch (rotation) {
      case 0:
        return [x, sy - 1 - y];
      case 1:
        return [y, x];
      case 2:
        return [sx - 1 - x, y];
      case 3:
        return [sy - 1 - y, sx - 1 - x];
    }
  };
  const point = ([column, row]: Coords): Coords => {
    switch (rotation) {
      case 0:
        return [column, sy - 1 - row];
      case 1:
        return [row, column];
      case 2:
        return [sx - 1 - column, row];
      case 3:
        return [sx - 1 - row, sy - 1 - column];
    }
  };
  const label = (along: "x" | "y", [x, y]: Coords) => (along === "x" ? GTP_COORD[x] : String(y + 1));
  return {
    width,
    height,
    toScreen,
    toBoard: (cell) => (cell[0] >= 0 && cell[0] < width && cell[1] >= 0 && cell[1] < height ? point(cell) : null),
    columnLabel: (column) => label(turned ? "y" : "x", point([column, 0])),
    rowLabel: (row) => label(turned ? "x" : "y", point([0, row])),
  };
}

/** The cells of a rectangle between two points: its top left cell, and how many columns and rows it has. */
export function cellsBetween(view: BoardView, a: Coords, b: Coords): { x: number; y: number; w: number; h: number } {
  const [[x1, y1], [x2, y2]] = [view.toScreen(a), view.toScreen(b)];
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x1 - x2) + 1, h: Math.abs(y1 - y2) + 1 };
}
