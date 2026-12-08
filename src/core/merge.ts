// Merging another record of a game into the game on screen: the moves already there are followed, the others become
// new branches, with their comments, markup and saved analysis (KT). Both must start from the same position.

import { GameNode } from "./gameNode";

/** The records do not start from the same position: another board size, or other setup stones. */
export class MergeError extends Error {
  constructor(
    readonly reason: "size" | "setup",
    message: string,
  ) {
    super(message);
  }
}

export interface MergeResult {
  /** the positions added, in the order of the tree */
  added: GameNode[];
  /** the positions already there that got a comment of the other record */
  notes: number;
}

/** What a node does to the board: its moves and setup stones, in a form that does not depend on how SGF wrote them. */
function signature(node: GameNode): string {
  return [
    ...node.moves.map((m) => `${m.player}:${m.gtp()}`),
    ...node.placements.map((m) => `A${m.player}:${m.gtp()}`),
    ...node.clearPlacements.map((m) => `AE:${m.gtp()}`),
  ]
    .sort()
    .join(",");
}

/** Add the other record's comment under this one's, unless it already says it. Returns whether it changed. */
function mergeNote(into: GameNode, from: GameNode): boolean {
  const note = from.note.trim();
  if (!note || into.note.includes(note)) return false;
  into.note = into.note.trim() ? `${into.note.trim()}\n\n${note}` : note;
  return true;
}

/** A copy of `src` and all that follows it, as a new child of `parent`. */
function graft(parent: GameNode, src: GameNode, added: GameNode[]) {
  const node = new GameNode(parent);
  for (const [key, values] of src.properties) node.properties.set(key, [...values]);
  node.note = src.note;
  node.analysisFromSgf = src.analysisFromSgf;
  added.push(node);
  for (const child of src.children) graft(node, child, added);
}

/** Merge the game tree of `other` (a record just read) into the one of `root`. */
export function mergeGame(root: GameNode, other: GameNode): MergeResult {
  const [x, y] = root.boardSize;
  const [ox, oy] = other.boardSize;
  if (x !== ox || y !== oy) throw new MergeError("size", `board size ${ox}×${oy}, not ${x}×${y}`);
  if (signature(root) !== signature(other)) throw new MergeError("setup", "different setup stones");
  const result: MergeResult = { added: [], notes: 0 };
  const walk = (into: GameNode, from: GameNode) => {
    if (mergeNote(into, from)) result.notes++;
    for (const child of from.children) {
      const sig = signature(child);
      const same = into.children.find((c) => signature(c) === sig);
      if (same) walk(same, child);
      else graft(into, child, result.added);
    }
  };
  walk(root, other);
  return result;
}
