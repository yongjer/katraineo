// The games shown in Progress as a CSV file (RFC 4180), for a spreadsheet: one row per game, the user's side of it.

import { rankLabel } from "./ai";
import { PHASES, type MyGame, type PhaseStats } from "./library";

const STATS: [keyof PhaseStats, string, (v: number) => string][] = [
  ["moves", "moves", (v) => String(v)],
  ["accuracy", "accuracy", (v) => v.toFixed(1)],
  ["meanLoss", "mean_loss", (v) => v.toFixed(2)],
  ["weightedLoss", "weighted_loss", (v) => v.toFixed(2)],
  ["top5", "top5_percent", (v) => (100 * v).toFixed(1)],
  ["mistakes", "mistakes", (v) => String(v)],
  ["blunders", "blunders", (v) => String(v)],
];

/**
 * A field of text from a game record: quoted when it has to be, and kept from being read as a formula (a name that
 * starts with =, +, -, @ or a tab is code to a spreadsheet; OWASP's "CSV injection").
 */
function text(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const PROGRESS_CSV_HEADER = [
  "date",
  "game",
  "color",
  "opponent",
  "opponent_rank",
  "result",
  "won",
  "board_size",
  "handicap",
  "komi",
  "total_moves",
  ...PHASES.flatMap((phase) => STATS.map(([, name]) => `${phase}_${name}`)),
  "rank",
  "rank_low",
  "rank_high",
];

/** The games, oldest first, as CSV text: with a byte order mark, so that Excel reads it as UTF-8 too. */
export function progressCsv(games: MyGame[]): string {
  const rows = games.map((g) => {
    const e = g.entry;
    return [
      g.day,
      text(e.name),
      g.color,
      text(g.opponent.name),
      text(g.opponent.rank),
      text(e.result),
      g.won === null ? "" : g.won ? "yes" : "no",
      String(e.size),
      String(e.handicap),
      String(e.komi),
      String(e.moves),
      ...PHASES.flatMap((phase) =>
        STATS.map(([key, , format]) => {
          const v = g.stats[phase]?.[key];
          return v === undefined || v === null ? "" : format(v);
        }),
      ),
      g.rank ? rankLabel(g.rank.rank) : "",
      g.rank ? rankLabel(g.rank.low) : "",
      g.rank ? rankLabel(g.rank.high) : "",
    ].join(",");
  });
  return `﻿${[PROGRESS_CSV_HEADER.join(","), ...rows].join("\r\n")}\r\n`;
}
