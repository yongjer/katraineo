// A small picture of a position of the mistake deck (an SGF up to it, src/core/deck.ts): the board, its stones and the
// last move, drawn as a few paths so that a long list of them stays cheap.

import { useMemo } from "react";
import { mainLine } from "../core/batch";
import { Board } from "../core/board";
import { parseSgf } from "../core/sgf";

interface Picture {
  size: [number, number];
  grid: string;
  black: string;
  white: string;
  /** the last move, and who played it */
  last: { at: [number, number]; player: "B" | "W" } | null;
}

const STONE = 0.47;
/** A circle as a path, so that all the stones of a color are one element. */
const circle = (x: number, y: number, r: number) =>
  `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;

const pictures = new Map<string, Picture | null>();

/** The picture of the position at the end of an SGF's main line, or null when it cannot be read. */
export function pictureOf(sgf: string): Picture | null {
  if (pictures.has(sgf)) return pictures.get(sgf)!;
  let picture: Picture | null = null;
  try {
    const root = parseSgf(sgf);
    const nodes = mainLine(root);
    const size = root.boardSize;
    const [sx, sy] = size;
    const board = Board.after(size, nodes);
    // points are 1…sx across and 1…sy down, the top row being y = sy - 1
    const at = (x: number, y: number): [number, number] => [x + 1, sy - y];
    let grid = "";
    for (let x = 1; x <= sx; x++) grid += `M${x},1V${sy}`;
    for (let y = 1; y <= sy; y++) grid += `M1,${y}H${sx}`;
    let black = "";
    let white = "";
    for (const stone of board.stones) {
      if (!stone.coords) continue;
      const [x, y] = at(...stone.coords);
      if (stone.player === "B") black += circle(x, y, STONE);
      else white += circle(x, y, STONE);
    }
    const lastMove = nodes.at(-1)?.move;
    const last = lastMove?.coords ? { at: at(...lastMove.coords), player: lastMove.player } : null;
    picture = { size, grid, black, white, last };
  } catch {
    picture = null;
  }
  if (pictures.size > 2000) pictures.clear();
  pictures.set(sgf, picture);
  return picture;
}

export function PositionPreview({ sgf, width = 56, label }: { sgf: string; width?: number; label?: string }) {
  const picture = useMemo(() => pictureOf(sgf), [sgf]);
  if (!picture) return null;
  const [sx, sy] = picture.size;
  return (
    <svg
      className="position-preview"
      width={width}
      height={(width * (sy + 1)) / (sx + 1)}
      viewBox={`0 0 ${sx + 1} ${sy + 1}`}
      // a picture for the eyes only, when nothing names it (the row it is in says what position it is)
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <rect className="preview-board" width={sx + 1} height={sy + 1} rx={0.4} />
      <path className="preview-grid" d={picture.grid} />
      {picture.black && <path className="preview-black" d={picture.black} />}
      {picture.white && <path className="preview-white" d={picture.white} />}
      {picture.last && (
        <circle
          className={`preview-last preview-last-${picture.last.player}`}
          cx={picture.last.at[0]}
          cy={picture.last.at[1]}
          r={0.2}
        />
      )}
    </svg>
  );
}
