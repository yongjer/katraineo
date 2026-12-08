// The games shown in Progress as a CSV file (src/core/progressCsv.ts).
import { describe, expect, it } from "vitest";
import type { MyGame } from "../src/core/library";
import { PROGRESS_CSV_HEADER, progressCsv } from "../src/core/progressCsv";

const stats = {
  moves: 120,
  accuracy: 81.234,
  meanLoss: 0.8765,
  weightedLoss: 1.2,
  top5: 0.6543,
  mistakes: 7,
  blunders: 2,
};
const game = (over: Partial<MyGame> = {}, name = "Lee Sedol"): MyGame => ({
  entry: {
    id: "a.sgf",
    path: "/games/a.sgf",
    name: "a.sgf",
    hash: "x",
    date: "2026-11-02",
    players: { B: { name: "me", rank: "3k" }, W: { name, rank: "9d" } },
    result: "W+R",
    winner: "W",
    size: 19,
    handicap: 0,
    komi: 6.5,
    moves: 241,
    visits: 100,
    analyzedAt: 0,
    stats: { B: { game: stats, opening: stats }, W: {} },
  },
  color: "B",
  opponent: { name, rank: "9d" },
  won: false,
  stats: { game: stats, opening: stats },
  rank: { rank: -2, low: -4, high: 0, moves: 100 },
  day: "2026-11-02",
  ...over,
});

const parse = (csv: string) => csv.replace(/^﻿/, "").trimEnd().split("\r\n");

describe("Progress as CSV", () => {
  it("has a header and a row per game, with a byte order mark and CRLF line ends", () => {
    const csv = progressCsv([game(), game({ won: true, rank: null })]);
    expect(csv.startsWith("﻿date,game,color,opponent,")).toBe(true);
    const [header, first, second] = parse(csv);
    expect(header.split(",")).toEqual(PROGRESS_CSV_HEADER);
    expect(new Set(PROGRESS_CSV_HEADER).size).toBe(PROGRESS_CSV_HEADER.length);
    const row = Object.fromEntries(PROGRESS_CSV_HEADER.map((h, i) => [h, first.split(",")[i]]));
    expect(row).toMatchObject({
      date: "2026-11-02",
      game: "a.sgf",
      color: "B",
      opponent: "Lee Sedol",
      opponent_rank: "9d",
      result: "W+R",
      won: "no",
      board_size: "19",
      komi: "6.5",
      total_moves: "241",
      game_moves: "120", // the moves of the user analyzed
      game_accuracy: "81.2",
      game_mean_loss: "0.88",
      game_top5_percent: "65.4",
      game_blunders: "2",
      opening_mistakes: "7",
      midgame_accuracy: "", // no midgame stats
      rank: "3k",
      rank_low: "5k",
      rank_high: "1k",
    });
    expect(second.split(",").at(6)).toBe("yes");
    expect(second.endsWith(",,,")).toBe(true); // no rank
  });

  it("quotes text with commas, quotes or line breaks, and keeps names from being read as formulas", () => {
    const [, row] = parse(progressCsv([game({}, 'Kim, "the" Pro')]));
    expect(row).toContain(',"Kim, ""the"" Pro",9d,');
    const [, formula] = parse(progressCsv([game({}, "=HYPERLINK(1)")]));
    expect(formula).toContain(",'=HYPERLINK(1),");
    const [, minus] = parse(progressCsv([game({}, "-me")]));
    expect(minus).toContain(",'-me,");
  });

  it("is only a header without games", () => {
    expect(parse(progressCsv([]))).toHaveLength(1);
  });
});
