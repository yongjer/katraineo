import { describe, expect, it, vi } from "vitest";
import { analyzeMainLine, BatchCancelled, mainLine } from "../src/core/batch";
import {
  boardSizes,
  emptyLibrary,
  filterMyGames,
  frequentNames,
  gameDate,
  gameStats,
  hashText,
  libraryEntry,
  myColor,
  myGames,
  readLibrary,
  rollingMean,
  winnerOf,
  writeLibrary,
  type LibraryEntry,
} from "../src/core/library";
import { parseSgf } from "../src/core/sgf";
import { answers, fakeEngine, golden, sgf } from "./fakeEngine";

describe("the library of analyzed games", () => {
  it("reads the days, results and hashes of game records", () => {
    expect(gameDate("2026-11-28")).toBe("2026-11-28");
    expect(gameDate("2026-11-28,29")).toBe("2026-11-28");
    expect(gameDate("2026-11-28 10 33 09")).toBe("2026-11-28");
    expect(gameDate("2026.1.5")).toBe("2026-01-05");
    expect(gameDate("sometime")).toBeNull();
    expect(winnerOf("B+R")).toBe("B");
    expect(winnerOf("w+3.5")).toBe("W");
    expect(winnerOf("Black wins by resignation")).toBe("B");
    expect(winnerOf("White+2.5")).toBe("W");
    expect(winnerOf("黑中盤勝")).toBe("B");
    expect(winnerOf("黑中盘胜")).toBe("B");
    expect(winnerOf("白勝2.5目")).toBe("W");
    expect(winnerOf("白胜3又1/4子")).toBe("W");
    expect(winnerOf("黒中押し勝ち")).toBe("B");
    expect(winnerOf("白半目勝ち")).toBe("W");
    expect(winnerOf("흑 불계승")).toBe("B");
    expect(winnerOf("백 3.5집승")).toBe("W");
    expect(winnerOf("Draw")).toBeNull();
    expect(winnerOf("Jigo")).toBeNull();
    expect(winnerOf("和棋")).toBeNull();
    expect(winnerOf("持碁")).toBeNull();
    expect(winnerOf("무승부")).toBeNull();
    expect(hashText("(;B[aa])")).toBe(hashText("(;B[aa])"));
    expect(hashText("(;B[aa])")).not.toBe(hashText("(;B[ab])"));
  });

  it("has the statistics of the performance report for each phase", () => {
    const root = parseSgf(sgf);
    const main = mainLine(root);
    for (const a of golden.analyses) main[a.index].setAnalysis(a.json, null, false, null, a.partial);
    const stats = gameStats(root, golden.thresholds);
    const phases = { game: "all", opening: "opening", midgame: "mid", endgame: "end" } as const;
    for (const [phase, key] of Object.entries(phases)) {
      for (const p of ["B", "W"] as const) {
        const expected = golden.reports[key].sum_stats[p];
        const s = stats[p][phase as keyof typeof phases]!;
        expect(s.accuracy).toBeCloseTo(expected.accuracy, 9);
        expect(s.meanLoss).toBeCloseTo(expected.mean_ptloss, 9);
        expect(s.moves).toBe(golden.reports[key].ptloss[p].length);
        expect(s.blunders).toBe(golden.reports[key].ptloss[p].filter((l) => l >= 6).length);
      }
    }
  });

  it("is read back as written, and survives damage", () => {
    const library = emptyLibrary();
    library.myNames = ["yongjer"];
    expect(readLibrary(writeLibrary(library))).toEqual(library);
    expect(readLibrary("{not json")).toEqual(emptyLibrary());
    expect(readLibrary(JSON.stringify({ games: [{ id: 1 }, null], batch: { visits: 50 } })).games).toEqual([]);
    expect(readLibrary(JSON.stringify({ batch: { visits: 50 } })).batch.recursive).toBe(true);
  });

  it("tells which games are the user's, oldest first", () => {
    const entry = (id: string, b: string, w: string, date: string | null, result = "B+R"): LibraryEntry => ({
      id,
      path: `/games/${id}.sgf`,
      name: `${id}.sgf`,
      hash: "",
      date,
      players: { B: { name: b, rank: "3d" }, W: { name: w, rank: "2d" } },
      result,
      winner: winnerOf(result),
      size: 19,
      handicap: 0,
      komi: 6.5,
      moves: 200,
      visits: 100,
      analyzedAt: Date.UTC(2026, 10, 1),
      stats: {
        B: { game: { moves: 100, accuracy: 80, meanLoss: 1, weightedLoss: 1, top5: 0.5, mistakes: 3, blunders: 1 } },
        W: { game: { moves: 100, accuracy: 60, meanLoss: 2, weightedLoss: 2, top5: 0.4, mistakes: 6, blunders: 3 } },
      },
    });
    const games = [
      entry("c", "Me", "Rival", "2026-03-01", "W+5.5"),
      entry("a", "Rival", "me ", "2026-01-01"),
      entry("b", "Other", "Rival", "2026-02-01"),
      entry("d", "Me", "me", null),
      { ...entry("e", "Me", "Rival", "2026-04-01"), moves: 2 }, // abandoned
    ];
    games[4].stats.B.game!.moves = 1;
    expect(myColor(games[0], ["me"])).toBe("B");
    expect(myColor(games[1], ["me"])).toBe("W");
    expect(myColor(games[2], ["me"])).toBeNull();
    expect(myColor(games[3], ["me"])).toBeNull(); // both sides
    expect(frequentNames(games)).toEqual(["Me", "Rival"]);
    const mine = myGames({ ...emptyLibrary(), myNames: ["ME"], games });
    expect(mine.map((g) => [g.entry.id, g.color, g.won, g.stats.game?.accuracy])).toEqual([
      ["a", "W", false, 60],
      ["c", "B", false, 80],
    ]);
    expect(mine[0].opponent.name).toBe("Rival");
    expect(rollingMean([1, 2, 3, 4], 2)).toEqual([1, 1.5, 2.5, 3.5]);

    // an older library entry saved with winner: null still resolves a localized result
    const localized: LibraryEntry = { ...entry("f", "Me", "FoxPro", "2026-05-01", "黑中盤勝"), winner: null, size: 9 };
    const withLocalized = myGames({ ...emptyLibrary(), myNames: ["Me"], games: [...games, localized] });
    expect(withLocalized.at(-1)?.won).toBe(true);
    expect(boardSizes(withLocalized)).toEqual([19, 9]);
    expect(filterMyGames(withLocalized, { size: 9 }).map((g) => g.entry.id)).toEqual(["f"]);
    expect(filterMyGames(withLocalized, { color: "W" }).map((g) => g.entry.id)).toEqual(["a"]);
    expect(filterMyGames(withLocalized, { query: "foxpro" }).map((g) => g.entry.id)).toEqual(["f"]);
    expect(filterMyGames(withLocalized, { size: 19, color: "B", query: "rival" }).map((g) => g.entry.id)).toEqual([
      "c",
    ]);
  });
});

describe("analyzing a game record without showing it", () => {
  it("analyzes each position of the main line, behind everything else", async () => {
    const root = parseSgf(sgf);
    const { engine, requested } = fakeEngine();
    const progress: number[] = [];
    await analyzeMainLine(engine, root, { visits: 100, onProgress: (done) => progress.push(done) });
    const main = mainLine(root);
    expect(main.every((n) => n.analysisComplete)).toBe(true);
    expect(requested.size).toBe(main.length);
    expect(progress.at(-1)).toBe(main.length);
    const entry = libraryEntry(root, golden.thresholds, { id: "x", path: null, name: "x.sgf", hash: "h", visits: 100 });
    expect(entry.moves).toBe(main.filter((n) => n.move).length);
    expect(entry.stats.B.game?.moves).toBeGreaterThan(50);
  });

  it("asks again for positions whose query was dropped, and leaves out those KataGo cannot analyze", async () => {
    const root = parseSgf(sgf);
    const { engine, requests } = fakeEngine({ failing: [5], dropping: [3, 7] });
    await analyzeMainLine(engine, root, { visits: 100 });
    const main = mainLine(root);
    expect(main.filter((n) => !n.analysisComplete).map((n) => n.depth)).toEqual([5]);
    expect(requests.filter((d) => d === 3)).toHaveLength(2);
    expect(requests.filter((d) => d === 5)).toHaveLength(1);
  });

  it("does not analyze again what the record has analysis for", async () => {
    const root = parseSgf(sgf);
    const main = mainLine(root);
    for (const n of main.slice(0, 10)) n.setAnalysis(answers.get(n.depth) ?? [...answers.values()][0], null);
    const { engine, requests } = fakeEngine();
    await analyzeMainLine(engine, root, { visits: 100 });
    expect(requests.some((d) => d < 10)).toBe(false);
  });

  it("stops when cancelled, dropping its queries", async () => {
    vi.useFakeTimers();
    try {
      const root = parseSgf(sgf);
      const { engine, pending } = fakeEngine({ silent: true });
      expect(pending.size).toBe(0);
      const controller = new AbortController();
      const run = analyzeMainLine(engine, root, { visits: 100, signal: controller.signal }).catch((e) => e);
      expect(pending.size).toBeGreaterThan(0);
      controller.abort();
      await vi.advanceTimersByTimeAsync(500);
      expect(await run).toBeInstanceOf(BatchCancelled);
      expect(pending.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
