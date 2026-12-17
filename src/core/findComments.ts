// Finding text in the comments of a game: the positions whose comment contains it, in every branch, with the words
// around the match.

import type { GameNode } from "./gameNode";

export interface CommentMatch {
  node: GameNode;
  /** on the line followed from the start (the first child each time), not in a branch */
  mainLine: boolean;
  before: string;
  match: string;
  after: string;
}

const CONTEXT = 32;

function onMainLine(node: GameNode): boolean {
  for (let n = node; n.parent; n = n.parent) if (n.parent.children[0] !== n) return false;
  return true;
}

/** Up to `limit` matches of `query` (any case), the main line first, then the branches, each in move order. */
export function findInComments(root: GameNode, query: string, limit = 100): CommentMatch[] {
  const q = query.trim();
  if (!q) return [];
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  const matches: CommentMatch[] = [];
  // depth first, so that a branch's moves stay together and in order
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    stack.push(...[...node.children].reverse());
    const text = node.note.replace(/\s+/g, " ");
    const m = re.exec(text);
    if (!m) continue;
    const start = m.index;
    const end = start + m[0].length;
    matches.push({
      node,
      mainLine: onMainLine(node),
      before: (start > CONTEXT ? "…" : "") + text.slice(Math.max(0, start - CONTEXT), start),
      match: m[0],
      after: text.slice(end, end + CONTEXT) + (text.length > end + CONTEXT ? "…" : ""),
    });
  }
  const main = matches.filter((m) => m.mainLine);
  return [...main, ...matches.filter((m) => !m.mainLine)].slice(0, limit);
}
