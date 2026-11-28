import { describe, expect, it } from "vitest";
import type { KataGoResponse } from "../src/core/gameNode";
import { judgePlayedMove, rankedMoves, topHumanMoves } from "../src/core/humanReview";
import { parseSgf } from "../src/core/sgf";

/** A 3x3 policy in KataGo's order (rows from the top, then pass), from rows given top first. */
const policy = (rows: number[][], pass = 0) => [...rows.flat(), pass];

/** Analysis of a 3x3 position where the move at `best` is best and every other loses `loss` points. */
function analysis(moves: Record<string, number>, rootScore = 0): KataGoResponse {
  return {
    id: "x",
    rootInfo: { scoreLead: rootScore, winrate: 0.5, visits: 100 } as KataGoResponse["rootInfo"],
    moveInfos: Object.entries(moves).map(([move, scoreLead], order) => ({
      move,
      order,
      scoreLead,
      winrate: 0.5,
      visits: 10,
      pv: [move],
    })) as KataGoResponse["moveInfos"],
  };
}

describe("comparing with human players", () => {
  const root = parseSgf("(;GM[1]SZ[3];B[aa])");
  const played = root.children[0]; // B A3 (the top left)

  it("ranks the moves of a human policy, in board coordinates", () => {
    const ranked = rankedMoves(
      policy(
        [
          [0.1, 0, 0],
          [0, 0.6, 0],
          [0, 0, 0.2],
        ],
        0.1,
      ),
      root,
    );
    expect(ranked.map((m) => [m.move.gtp(), m.share])).toEqual([
      ["B2", 0.6],
      ["C1", 0.2],
      ["A3", 0.1],
      ["pass", 0.1],
    ]);
    expect(ranked[0].move.player).toBe("B");
  });

  it("lists the likeliest human moves with KataGo's evaluation of each", () => {
    root.setAnalysis(analysis({ B2: 0, A3: -4 }));
    const top = topHumanMoves(
      policy([
        [0.3, 0, 0],
        [0, 0.62, 0],
        [0.02, 0, 0.06],
      ]),
      root,
    );
    expect(top.map((m) => m.move.gtp())).toEqual(["B2", "A3", "C1"]); // A1 is below 3%
    expect(top[0].candidate?.pointsLost).toBe(0);
    expect(top[1].candidate?.pointsLost).toBe(4);
    expect(top[2].candidate).toBeNull();
  });

  it("tells a typical mistake from a rare blunder", () => {
    root.setAnalysis(analysis({ B2: 0 }));
    played.setAnalysis(analysis({ B2: -4 }, -4)); // A3 lost 4 points
    expect(played.pointsLost).toBe(4);
    const judge = (shareOfA3: number) =>
      judgePlayedMove(
        played,
        policy([
          [shareOfA3, 0, 0],
          [0, 1 - shareOfA3, 0],
          [0, 0, 0],
        ]),
      );
    expect(judge(0.3)).toMatchObject({ verdict: "typical-mistake", share: 0.3, humanRank: 2 });
    expect(judge(0.05)?.verdict).toBe("mistake");
    expect(judge(0.01)?.verdict).toBe("rare-blunder");
    expect(judge(0)).toMatchObject({ verdict: "rare-blunder", share: 0 });

    played.setAnalysis(analysis({ B2: -0.2 }, -0.2)); // A3 is fine after all
    expect(judge(0.01)?.verdict).toBe("fine-find");
    expect(judge(0.5)?.verdict).toBe("fine");
  });

  it("judges nothing without a move or its evaluation", () => {
    expect(
      judgePlayedMove(
        root,
        policy([
          [1, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ]),
      ),
    ).toBeNull();
    const fresh = parseSgf("(;GM[1]SZ[3];B[aa])").children[0];
    expect(
      judgePlayedMove(
        fresh,
        policy([
          [1, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ]),
      ),
    ).toBeNull();
  });
});
