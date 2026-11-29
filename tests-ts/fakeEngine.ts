// A KataGo engine that answers at once, with the analyses of the golden report game (tests-ts/golden/report.json).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import type { KataGoEngine } from "../src/core/engine";
import type { GameNode, KataGoResponse } from "../src/core/gameNode";

export interface Golden {
  file: string;
  thresholds: number[];
  analyses: { index: number; json: KataGoResponse; partial: boolean }[];
  reports: Record<string, { sum_stats: Record<string, Record<string, number>>; ptloss: Record<string, number[]> }>;
}

export const golden = JSON.parse(readFileSync(join(__dirname, "golden/report.json"), "utf-8")) as Golden;
export const sgf = readFileSync(join(__dirname, "data", golden.file), "utf-8");
/** The complete analysis of each position of the golden game, by move number. */
export const answers = new Map(golden.analyses.filter((a) => !a.partial).map((a) => [a.index, a.json]));

/**
 * An engine that answers each query at once with the golden analysis of the position (or the last one), except the
 * positions in `failing`, which get an error, and those in `dropping`, whose first query is dropped (a restart);
 * a `silent` one never answers.
 */
export function fakeEngine(opts: { failing?: number[]; dropping?: number[]; silent?: boolean } = {}) {
  const pending = new Map<GameNode, () => void>();
  const dropped = new Set<number>();
  const requests: number[] = [];
  const requested = new Set<GameNode>();
  const engine = {
    isAlive: true,
    state: "ready",
    lastError: null,
    requestAnalysis(
      node: GameNode,
      req: { callback: (r: KataGoResponse, partial: boolean) => void; errorCallback?: () => void; priority: number },
    ) {
      requests.push(node.depth);
      requested.add(node);
      expect(req.priority).toBeLessThan(-1000);
      if (opts.dropping?.includes(node.depth) && !dropped.has(node.depth)) return void dropped.add(node.depth);
      const answer = () => {
        pending.delete(node);
        if (opts.failing?.includes(node.depth)) return req.errorCallback?.();
        req.callback(answers.get(node.depth) ?? [...answers.values()].at(-1)!, false);
      };
      pending.set(node, answer);
      if (!opts.silent) setTimeout(() => pending.get(node)?.(), 1);
    },
    pendingNodes: () => new Set(pending.keys()),
    forgetGame: (root: GameNode) => {
      for (const node of pending.keys()) if (node.root === root) pending.delete(node);
    },
  };
  return { engine: engine as unknown as KataGoEngine, requests, requested, pending };
}
