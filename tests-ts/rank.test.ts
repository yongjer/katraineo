// Estimating the rank a game was played at from the human-like model's policies (src/core/rankEstimate.ts).
import { describe, expect, it } from "vitest";
import { rankLabel } from "../src/core/ai";
import { BatchCancelled } from "../src/core/batch";
import type { GameNode } from "../src/core/gameNode";
import { HUMAN_RANKS, rankedMoves } from "../src/core/humanReview";
import { Move } from "../src/core/move";
import {
  ESTIMATE_PROFILES,
  ESTIMATE_RANKS,
  gameRanks,
  likeliestRank,
  MIN_ESTIMATE_MOVES,
  playedPositions,
  policyShare,
  rankValue,
  requestHumanPolicies,
} from "../src/core/rankEstimate";
import { parseSgf } from "../src/core/sgf";
import { fakeEngine } from "./fakeEngine";

/** A 19x19 game of 100 moves on the points with even coordinates: no stone ever touches another. */
function quietGame(): GameNode {
  const moves: string[] = [];
  const letters = "abcdefghijklmnopqrs";
  for (let i = 0; i < 100; i++) {
    const [x, y] = [(i % 10) * 2, Math.floor(i / 10) * 2];
    moves.push(`;${i % 2 ? "W" : "B"}[${letters[x]}${letters[y]}]`);
  }
  return parseSgf(`(;GM[1]FF[4]SZ[19]KM[6.5]${moves.join("")};B[];W[])`);
}

/**
 * A human policy in which the move played next is likeliest for players of `target` rank: its share falls off with
 * the distance of the profile's rank from the target, and the rest goes to the other points.
 */
function policyFor(node: GameNode, profile: string, target: Record<"B" | "W", string>): number[] {
  const next = node.children[0].move!;
  const value = rankValue(profile.replace("rank_", ""));
  const share = 0.6 * Math.exp(-((value - rankValue(target[next.player])) ** 2) / 18);
  const policy = new Array<number>(19 * 19 + 1).fill((1 - share) / (19 * 19));
  if (!next.isPass) policy[(18 - next.coords![1]) * 19 + next.coords![0]] = share;
  return policy;
}

describe("estimating the rank a game was played at", () => {
  it("names ranks as numbers and back", () => {
    expect(["20k", "1k", "1d", "9d", "5k"].map(rankValue)).toEqual([-19, 0, 1, 9, -4]);
    expect(() => rankValue("pro")).toThrow();
    for (const rank of HUMAN_RANKS) expect(rankLabel(rankValue(rank))).toBe(rank);
    expect(ESTIMATE_RANKS.every((r) => (HUMAN_RANKS as readonly string[]).includes(r))).toBe(true);
    expect(ESTIMATE_PROFILES[0]).toBe("rank_20k");
  });

  it("marks round ranks on the axis of the rank chart", async () => {
    const { rankTicks } = await import("../src/ui/charts");
    expect(rankTicks(-20, 10).map(rankLabel)).toEqual(["20k", "15k", "10k", "5k", "1d", "5d"]);
    expect(rankTicks(-12, -5).map(rankLabel)).toEqual(["12k", "10k", "8k", "6k"]);
    expect(rankTicks(-2, 3).map(rankLabel)).toEqual(["3k", "2k", "1k", "1d", "2d", "3d"]);
  });

  it("reads the share of a move from a policy in KataGo's order", () => {
    const root = quietGame();
    const node = root.children[0];
    const policy = Array.from({ length: 19 * 19 + 1 }, (_, i) => i / 1e6);
    for (const { move, share } of rankedMoves(policy, node).slice(0, 20))
      expect(policyShare(policy, move, [19, 19])).toBe(share);
    expect(policyShare(policy, Move.pass("W"), [19, 19])).toBe(policy[361]);
  });

  it("finds the likeliest rank between the ranks asked about, and the likely range", () => {
    // a parabola peaking at -2.5 (between 3k and 2k): the peak is found exactly from the three best points
    const points = ESTIMATE_RANKS.map(rankValue).map((value) => ({ value, ll: -0.1 * (value + 2.5) ** 2 }));
    const estimate = likeliestRank(points, 50);
    expect(estimate.rank).toBeCloseTo(-2.5);
    expect(estimate.moves).toBe(50);
    // within 2 of the best: |value + 2.5| <= sqrt(20), interpolated between the points
    expect(estimate.low).toBeLessThan(-6);
    expect(estimate.low).toBeGreaterThan(-8);
    expect(estimate.high).toBeGreaterThan(1);
    expect(estimate.high).toBeLessThan(3);
    // the best at an end: that end, and the range reaches it
    const strong = likeliestRank(
      points.map((p) => ({ ...p, ll: p.value })),
      20,
    );
    expect(strong).toMatchObject({ rank: 9, high: 9 });
    expect(strong.low).toBeCloseTo(7);
  });

  it("estimates each player over the game and in each phase", () => {
    const root = quietGame();
    const target = { B: "3k", W: "2d" } as const;
    const positions = playedPositions(root);
    expect(positions).toHaveLength(100); // the passes are left out
    for (const { position } of positions)
      for (const profile of ESTIMATE_PROFILES)
        position.humanPolicies.set(profile, policyFor(position, profile, target));
    const ranks = gameRanks(root);
    expect(ranks.B.game!.rank).toBeCloseTo(rankValue("3k"), 0);
    expect(ranks.W.game!.rank).toBeCloseTo(rankValue("2d"), 0);
    expect(ranks.B.game!.moves).toBe(50);
    expect(rankLabel(ranks.B.game!.rank)).toBe("3k");
    // 19x19: the opening is the first 51 moves, the middle game up to move 145
    expect(ranks.B.opening!.moves).toBe(25);
    expect(ranks.W.midgame!.moves).toBe(25);
    expect(ranks.B.endgame).toBeUndefined();

    // positions without a policy for every rank are left out, and too few moves tell nothing
    for (const { position } of positions.slice(0, 60)) position.humanPolicies.delete("rank_9d");
    const fewer = gameRanks(root);
    expect(fewer.B.game!.moves).toBe(20);
    expect(fewer.B.opening).toBeUndefined();
    for (const { position } of positions.slice(60, 92)) position.humanPolicies.set("rank_9d", null);
    expect(MIN_ESTIMATE_MOVES).toBeGreaterThan(4);
    expect(gameRanks(root).B.game).toBeUndefined(); // 4 moves left
  });

  it("asks KataGo for the human policies it needs, again after a restart", async () => {
    const root = quietGame();
    const target = { B: "10k", W: "10k" } as const;
    const fake = fakeEngine({ dropping: [3], humanPolicy: (node, profile) => policyFor(node, profile, target) });
    const progress: [number, number][] = [];
    await requestHumanPolicies(fake.engine, root, {
      priority: -1_000_000,
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(progress.at(-1)).toEqual([900, 900]);
    // each position once per rank, and the dropped position's queries twice
    expect(fake.humanQueries).toHaveLength(900 + 9);
    expect(fake.humanQueries.filter((q) => q.startsWith("3 "))).toHaveLength(18);
    expect(gameRanks(root).B.game!.rank).toBeCloseTo(-9, 0);
    // asked again, nothing is missing
    await requestHumanPolicies(fake.engine, root, { priority: -1_000_000 });
    expect(fake.humanQueries).toHaveLength(909);
  });

  it("stops when cancelled", async () => {
    const root = quietGame();
    const fake = fakeEngine({ silent: true });
    const controller = new AbortController();
    const run = requestHumanPolicies(fake.engine, root, { priority: -1_000_000, signal: controller.signal });
    controller.abort();
    await expect(run).rejects.toBeInstanceOf(BatchCancelled);
  });
});
