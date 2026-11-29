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
 * a `silent` one never answers. A query with a humanSLProfile gets the policy `humanPolicy` gives (none without it).
 */
export function fakeEngine(
  opts: {
    failing?: number[];
    dropping?: number[];
    silent?: boolean;
    humanPolicy?: (node: GameNode, profile: string) => number[];
  } = {},
) {
  const pending = new Map<GameNode, () => void>();
  /** the queries with a humanSLProfile, by node and profile: a node has one for each profile */
  const humanPending = new Map<string, { node: GameNode; answer: () => void }>();
  const humanQueries: string[] = [];
  const humanDropped = new Set<string>();
  const dropped = new Set<number>();
  const requests: number[] = [];
  const requested = new Set<GameNode>();
  const engine = {
    isAlive: true,
    state: "ready",
    lastError: null,
    requestAnalysis(
      node: GameNode,
      req: {
        callback: (r: KataGoResponse, partial: boolean) => void;
        errorCallback?: () => void;
        priority: number;
        visits?: number;
        extraSettings?: { humanSLProfile?: string };
      },
    ) {
      const profile = req.extraSettings?.humanSLProfile;
      if (profile) {
        expect(req.visits).toBe(1);
        const key = `${node.id} ${profile}`;
        humanQueries.push(`${node.depth} ${profile}`);
        if (opts.dropping?.includes(node.depth) && !humanDropped.has(`${node.depth} ${profile}`)) {
          // a restart drops the first query of the position for each profile
          humanDropped.add(`${node.depth} ${profile}`);
          return;
        }
        const answer = () => {
          humanPending.delete(key);
          const humanPolicy = opts.humanPolicy?.(node, profile);
          const json = answers.get(node.depth) ?? [...answers.values()].at(-1)!;
          req.callback({ ...json, ...(humanPolicy ? { humanPolicy } : {}) }, false);
        };
        humanPending.set(key, { node, answer });
        if (!opts.silent) setTimeout(() => humanPending.get(key)?.answer(), 1);
        return;
      }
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
    pendingNodes: () => new Set([...pending.keys(), ...[...humanPending.values()].map((q) => q.node)]),
    forgetGame: (root: GameNode) => {
      for (const node of pending.keys()) if (node.root === root) pending.delete(node);
      for (const [key, q] of humanPending) if (q.node.root === root) humanPending.delete(key);
    },
  };
  return { engine: engine as unknown as KataGoEngine, requests, requested, pending, humanQueries };
}
