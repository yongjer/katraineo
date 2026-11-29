// Analyzing game records without showing them, for analyzing a folder of games at once (src/state/library.ts): the
// moves of the main line, at a fixed number of visits, behind everything the user asks KataGo for meanwhile.

import type { KataGoEngine } from "./engine";
import type { GameNode } from "./gameNode";

/** Behind every other query, also those of games in other tabs. */
export const PRIORITY_BATCH = -1_000_000;
/** A position KataGo cannot analyze (an illegal move before it, say) is asked for this often, then left out. */
const MAX_ATTEMPTS = 3;
/** How long the engine may be down (restarting after a settings change, say) before the analysis gives up. */
const MAX_ENGINE_DOWN_MS = 60_000;
const POLL_MS = 200;

/** The root and the first child of each node from there: the game as it was played. */
export function mainLine(root: GameNode): GameNode[] {
  const nodes = [root];
  let node = root;
  while (node.children.length) {
    node = node.children[0];
    nodes.push(node);
  }
  return nodes;
}

export class BatchCancelled extends Error {
  constructor() {
    super("cancelled");
  }
}

/**
 * Analyze the positions of the main line that have no analysis yet (one loaded from the SGF counts), with `visits`
 * visits each. Resolves once each has its analysis, or was left out because KataGo could not analyze it; queries the
 * engine dropped (when it restarted) are asked again. Rejects with BatchCancelled when `signal` aborts, and when the
 * engine stays down.
 */
export async function analyzeMainLine(
  engine: KataGoEngine,
  root: GameNode,
  opts: { visits: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void },
): Promise<void> {
  const nodes = mainLine(root);
  const attempts = new Map<GameNode, number>();
  const failed = new Set<GameNode>();
  const request = (node: GameNode) => {
    const n = (attempts.get(node) ?? 0) + 1;
    attempts.set(node, n);
    if (n > MAX_ATTEMPTS) return void failed.add(node);
    engine.requestAnalysis(node, {
      callback: (result, partial) => node.setAnalysis(result, null, false, null, partial),
      errorCallback: () => failed.add(node),
      priority: PRIORITY_BATCH,
      visits: opts.visits,
      reportEvery: null,
    });
  };
  const left = () => nodes.filter((n) => !n.analysisComplete && !failed.has(n));
  for (const node of left()) request(node);
  let downSince: number | null = null;
  for (;;) {
    const remaining = left();
    opts.onProgress?.(nodes.length - remaining.length, nodes.length);
    if (!remaining.length) return;
    if (opts.signal?.aborted) {
      engine.forgetGame(root);
      throw new BatchCancelled();
    }
    if (engine.isAlive) {
      downSince = null;
      const pending = engine.pendingNodes();
      for (const node of remaining) if (!pending.has(node)) request(node);
    } else {
      downSince ??= performance.now();
      if (engine.state === "dead" || performance.now() - downSince > MAX_ENGINE_DOWN_MS)
        throw new Error(engine.lastError ?? "KataGo is not running");
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
