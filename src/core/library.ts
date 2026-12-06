// The library of analyzed games: what analyzing a folder of games found out about each (src/state/library.ts), for
// following one's progress over many games (src/ui/dialogs/ProgressDialog.tsx).

import type { Player } from "./constants";
import type { GameNode } from "./gameNode";
import { mainLine } from "./batch";
import type { OgsAccount } from "./ogs";
import type { GameRanks, RankEstimate } from "./rankEstimate";
import { gameReport, REPORT_FILTERS } from "./report";

export const PHASES = ["game", "opening", "midgame", "endgame"] as const;
export type Phase = (typeof PHASES)[number];

/** The depth filters of the phases, as in the report (fractions of the board area). */
export const PHASE_FILTERS: Record<Phase, [number, number] | null> = {
  game: REPORT_FILTERS["Entire Game"],
  opening: REPORT_FILTERS.Opening,
  midgame: REPORT_FILTERS.Midgame,
  endgame: REPORT_FILTERS.Endgame,
};

/** A move losing this many points or more is a mistake, and one losing BLUNDER_POINTS or more a blunder. */
export const MISTAKE_POINTS = 3;
export const BLUNDER_POINTS = 6;

/** How one player played in a phase of a game (see gameReport). */
export interface PhaseStats {
  /** moves with an evaluation */
  moves: number;
  accuracy: number;
  /** mean points lost per move */
  meanLoss: number;
  weightedLoss: number;
  /** the share of moves among KataGo's top 5, or as good */
  top5: number;
  mistakes: number;
  blunders: number;
}

export interface LibraryEntry {
  /** the file's path, its name within the folder when there is no path (in a browser), or the link of an OGS game */
  id: string;
  path: string | null;
  /** where the game is online (an OGS game), to open it again */
  link?: string;
  name: string;
  /** of the file's contents, to tell when it changed */
  hash: string;
  /** when the game was played (YYYY-MM-DD), if the record says */
  date: string | null;
  players: Record<Player, { name: string; rank: string }>;
  result: string;
  winner: Player | null;
  size: number;
  handicap: number;
  komi: number;
  /** moves in the main line */
  moves: number;
  visits: number;
  /** when it was analyzed, in ms since 1970 */
  analyzedAt: number;
  stats: Record<Player, Partial<Record<Phase, PhaseStats>>>;
  /** the rank each player played at (src/core/rankEstimate.ts), when the human-like model was there to tell */
  ranks?: GameRanks;
}

export interface BatchSettings {
  /** where the games come from: a folder, or the OGS accounts of the library */
  source: "folder" | "ogs";
  folder: string;
  recursive: boolean;
  visits: number;
  /** leave out records the library has, unchanged, with at least as many visits */
  skipAnalyzed: boolean;
  /** save each game with its analysis here too (no folder: do not) */
  outputFolder: string;
  /** add the user's mistakes in each game to the mistake deck (src/core/deck.ts) */
  addToDeck: boolean;
  /** estimate the rank each game was played at, with the human-like model when there is one */
  estimateRank: boolean;
  /** how many of the newest games of each OGS account to look at for games not in the library */
  ogsRecent: number;
}

export interface Library {
  /** the names the user plays under, to tell which side of each game was theirs */
  myNames: string[];
  /** whose games on OGS to import */
  ogsAccounts: OgsAccount[];
  batch: BatchSettings;
  games: LibraryEntry[];
}

export function emptyLibrary(): Library {
  return {
    myNames: [],
    ogsAccounts: [],
    batch: {
      source: "folder",
      folder: "",
      recursive: true,
      visits: 500,
      skipAnalyzed: true,
      outputFolder: "",
      addToDeck: true,
      estimateRank: true,
      ogsRecent: 50,
    },
    games: [],
  };
}

/** A library as saved (see writeLibrary); anything unreadable in it is left out. */
export function readLibrary(text: string | null): Library {
  const library = emptyLibrary();
  if (!text) return library;
  let saved: Partial<Library>;
  try {
    saved = JSON.parse(text) as Partial<Library>;
  } catch {
    return library;
  }
  if (Array.isArray(saved.myNames)) library.myNames = saved.myNames.filter((n) => typeof n === "string");
  if (Array.isArray(saved.ogsAccounts))
    library.ogsAccounts = saved.ogsAccounts.filter((a) => typeof a?.username === "string" && Number.isInteger(a.id));
  if (saved.batch && typeof saved.batch === "object") library.batch = { ...library.batch, ...saved.batch };
  if (Array.isArray(saved.games))
    library.games = saved.games.filter((g) => typeof g?.id === "string" && g.stats && g.players);
  return library;
}

export function writeLibrary(library: Library): string {
  return JSON.stringify({ katraineo: "library", version: 1, ...library });
}

/** A short hash of a text (FNV-1a), to tell whether a file changed. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, "0")}-${text.length}`;
}

/** The day of a DT property ("2026-11-28", "2026-11-28,29", "2026-11-28 10 33 09", "2026.11.28"), or null. */
export function gameDate(dt: string | null | undefined): string | null {
  const m = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(dt ?? "");
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

/** Results that mean no side won (a draw, jigo, or void game). */
const DRAW_RESULT = /\b(draw|jigo|void)\b|和棋|平局|持碁|無勝負|无胜负|무승부|무효/i;

/**
 * Who won, from an RE property: standard SGF ("B+R", "W+3.5"), English ("Black wins"), or Chinese, Japanese and Korean
 * records ("黑中盤勝", "白胜2.5目", "黒中押し勝ち", "흑 불계승").
 */
export function winnerOf(result: string): Player | null {
  const s = result.trim();
  if (!s || DRAW_RESULT.test(s)) return null;
  const sgf = /^([BW])\+/i.exec(s);
  if (sgf) return sgf[1].toUpperCase() as Player;
  if (/^black\s*(?:\+|wins?\b)/i.test(s)) return "B";
  if (/^white\s*(?:\+|wins?\b)/i.test(s)) return "W";
  // Chinese, Japanese and Korean results start with the winner's color and name how they won
  const winTerm =
    /[勝胜贏赢勝ち승+]|中[盤盘押]|半目|目|子|집|[時时][間间]|超[時时]|不[戰战]|棄權|弃权|反則|불계|시간|반칙/;
  if (/^[黑黒흑]/.test(s) && winTerm.test(s.slice(1))) return "B";
  if (/^[白백]/.test(s) && winTerm.test(s.slice(1))) return "W";
  return null;
}

/** The statistics of each player in each phase of an analyzed game: the moves of its main line. */
export function gameStats(root: GameNode, thresholds: number[]): LibraryEntry["stats"] {
  const stats: LibraryEntry["stats"] = { B: {}, W: {} };
  for (const phase of PHASES) {
    const report = gameReport(root, thresholds, PHASE_FILTERS[phase]);
    for (const player of ["B", "W"] as Player[]) {
      const s = report.sumStats[player];
      const losses = report.playerPtloss[player];
      if (!losses.length || s.accuracy === undefined) continue;
      stats[player][phase] = {
        moves: losses.length,
        accuracy: s.accuracy,
        meanLoss: s.mean_ptloss!,
        weightedLoss: s.weighted_ptloss!,
        top5: s.ai_top5_move!,
        mistakes: losses.filter((l) => l >= MISTAKE_POINTS).length,
        blunders: losses.filter((l) => l >= BLUNDER_POINTS).length,
      };
    }
  }
  return stats;
}

/** The library entry of an analyzed game. */
export function libraryEntry(
  root: GameNode,
  thresholds: number[],
  file: { id: string; path: string | null; link?: string; name: string; hash: string; visits: number },
): LibraryEntry {
  const prop = (p: string) => (root.getProperty(p) ?? "").trim();
  const result = prop("RE");
  return {
    ...file,
    date: gameDate(prop("DT")),
    players: {
      B: { name: prop("PB"), rank: prop("BR") },
      W: { name: prop("PW"), rank: prop("WR") },
    },
    result,
    winner: winnerOf(result),
    size: root.boardSize[0],
    handicap: root.handicap,
    komi: root.komi,
    moves: mainLine(root).filter((n) => n.move).length,
    analyzedAt: Date.now(),
    stats: gameStats(root, thresholds),
  };
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The side of a game the user played, by their names: null when neither or both. */
export function myColor(entry: LibraryEntry, myNames: string[]): Player | null {
  const mine = (p: Player) => !!entry.players[p].name && myNames.some((n) => sameName(n, entry.players[p].name));
  const [b, w] = [mine("B"), mine("W")];
  return b === w ? null : b ? "B" : "W";
}

/** Names that play in several games of the library, the most frequent first: likely the user's own. */
export function frequentNames(entries: LibraryEntry[], max = 5): string[] {
  const counts = new Map<string, { name: string; n: number }>();
  for (const e of entries)
    for (const p of ["B", "W"] as Player[]) {
      const name = e.players[p].name;
      if (!name) continue;
      const key = name.toLowerCase();
      const c = counts.get(key) ?? { name, n: 0 };
      c.n++;
      counts.set(key, c);
    }
  return [...counts.values()]
    .filter((c) => c.n >= 2)
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .slice(0, max)
    .map((c) => c.name);
}

/** A game of the user's, as the progress dashboard shows it. */
export interface MyGame {
  entry: LibraryEntry;
  color: Player;
  opponent: { name: string; rank: string };
  won: boolean | null;
  stats: Partial<Record<Phase, PhaseStats>>;
  /** the rank the user played at over the game, when it was estimated */
  rank: RankEstimate | null;
  /** the date it was played, or else analyzed (YYYY-MM-DD) */
  day: string;
}

/** The local day of a time (YYYY-MM-DD). */
export function isoDay(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A game the user played fewer moves of says nothing of their play: one given up early, or a disconnection. */
export const MIN_MY_MOVES = 10;

/** The user's games in the library, oldest first, but for those too short to tell anything (MIN_MY_MOVES). */
export function myGames(library: Library): MyGame[] {
  const games: MyGame[] = [];
  for (const entry of library.games) {
    const color = myColor(entry, library.myNames);
    if (!color || (entry.stats[color].game?.moves ?? 0) < MIN_MY_MOVES) continue;
    const other: Player = color === "B" ? "W" : "B";
    const winner = entry.winner ?? winnerOf(entry.result);
    games.push({
      entry,
      color,
      opponent: entry.players[other],
      won: winner ? winner === color : null,
      stats: entry.stats[color],
      rank: entry.ranks?.[color].game ?? null,
      day: entry.date ?? isoDay(entry.analyzedAt),
    });
  }
  return games.sort((a, b) => a.day.localeCompare(b.day) || a.entry.analyzedAt - b.entry.analyzedAt);
}

/** Filters for the games shown in Progress. */
export interface ProgressFilter {
  size?: number | null;
  color?: Player | null;
  query?: string;
}

/** The board sizes present in `games`, largest first (19, 13, 9, …). */
export function boardSizes(games: MyGame[]): number[] {
  return [...new Set(games.map((g) => g.entry.size))].sort((a, b) => b - a);
}

/** The games matching `filter`: board size, color played, and opponent or game name. */
export function filterMyGames(games: MyGame[], filter: ProgressFilter): MyGame[] {
  const q = filter.query?.trim().toLowerCase() ?? "";
  return games.filter((g) => {
    if (filter.size && g.entry.size !== filter.size) return false;
    if (filter.color && g.color !== filter.color) return false;
    if (q) {
      const hay = `${g.opponent.name} ${g.opponent.rank} ${g.entry.name} ${g.day}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** The mean of a statistic over games that have it, or null when none has. */
export function meanOf(games: MyGame[], phase: Phase, key: keyof PhaseStats): number | null {
  const values = games.map((g) => g.stats[phase]?.[key]).filter((v): v is number => v !== undefined);
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
}

/** The mean of the `window` values up to each one: the trend of a statistic over games. */
export function rollingMean(values: number[], window: number): number[] {
  return values.map((_, i) => {
    const part = values.slice(Math.max(0, i - window + 1), i + 1);
    return part.reduce((s, v) => s + v, 0) / part.length;
  });
}
