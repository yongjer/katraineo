// Contributing to KataGo's distributed training (katagotraining.org): what KataGo's contribute command prints, and the
// games it plays. With logGamesAsJson, KataGo prints a line of JSON before each move it plays, with the game's id,
// players, rules and starting position, the moves so far, the move it plays and the analysis that chose it. Its log
// says when a game is finished and uploaded. Of the games it plays at once, one is shown at a time, a move every few
// seconds, as in KaTrain: the one with the most moves left to show.

import type { Player } from "./constants";
import { GameNode, type KataGoResponse } from "./gameNode";
import { Move } from "./move";

/** A line of JSON from KataGo's contribute command: the analysis of a position and the move played there. */
export interface ContributeMove extends KataGoResponse {
  gameId: string;
  /** [player, GTP coordinates] of the move KataGo plays next */
  move: [string, string];
  blackPlayer: string;
  whitePlayer: string;
  rules: Record<string, unknown> & { komi?: number };
  boardXSize: number;
  boardYSize: number;
  /** the moves played before */
  moves: [string, string][];
  initialStones: [string, string][];
  initialPlayer?: string;
}

export type ContributeLine =
  | { kind: "move"; data: ContributeMove }
  /** a game is finished (and uploaded, unless it was empty); KataGo's own record of it is `sgf` */
  | { kind: "finished"; gameId: string; sgf: string; uploaded: boolean }
  /** the server refused (a wrong password, say), or KataGo stopped on an error */
  | { kind: "error"; message: string }
  | { kind: "log"; message: string };

/** The time KataGo's log puts before each of its lines. */
const LOG_TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d[+-]\d{4}: /;
const FINISHED = /^Finished game \d+ \((?:training|rating)\), (uploaded|skipping uploading) sgf (.+?\.sgf)(?= |$)/;
const ERRORS = ["not status code 200 OK", "Server returned error", "Uncaught exception:"];

/** What a line of KataGo's output says. */
export function parseContributeLine(line: string): ContributeLine {
  const text = line.trim();
  if (text.startsWith("{")) {
    try {
      const data = JSON.parse(text) as ContributeMove;
      if (typeof data.gameId === "string" && Array.isArray(data.moves) && Array.isArray(data.move) && data.rootInfo)
        return { kind: "move", data };
    } catch {
      /* not a move after all */
    }
  }
  const message = text.replace(LOG_TIME, "");
  const finished = FINISHED.exec(message);
  if (finished) {
    const sgf = finished[2];
    const gameId = (sgf.split(/[\\/]/).pop() ?? sgf).replace(/\.sgf$/, "");
    return { kind: "finished", gameId, sgf, uploaded: finished[1] === "uploaded" };
  }
  if (ERRORS.some((e) => message.includes(e)))
    return { kind: "error", message: message.replace("Uncaught exception:", "").replace("what():", "").trim() };
  return { kind: "log", message };
}

/** A game KataGo plays. */
export interface ContributeGame<G> {
  id: string;
  game: G;
  /** the positions of the game, the start first and then after each move */
  line: GameNode[];
  /** which of them is shown */
  shown: number;
  /** when its last move came (ms) */
  lastMoveAt: number;
  /** KataGo finished it */
  finished: boolean;
  /** its result, from KataGo's record of it */
  result: string | null;
  /** shown to its end, or given up on: it is not shown again */
  watched: boolean;
}

/** How long a finished game stays on screen, and after how long without a move a game is no longer waited for. */
export const SHOW_RESULT_MS = 5000;
export const GIVE_UP_MS = 120_000;

const player = (p: string): Player => (p.toUpperCase().startsWith("W") ? "W" : "B");

/** The start of a game KataGo plays: its board, komi, rules, players and stones. */
export function contributeRoot(data: ContributeMove): GameNode {
  const size: [number, number] = [data.boardXSize, data.boardYSize];
  const root = new GameNode(null, {
    GM: 1,
    FF: 4,
    SZ: size[0] === size[1] ? size[0] : `${size[0]}:${size[1]}`,
    KM: data.rules?.komi ?? 7.5,
    RU: JSON.stringify(data.rules ?? {}),
    PB: data.blackPlayer,
    PW: data.whitePlayer,
  });
  for (const color of ["B", "W"] as const) {
    const stones = data.initialStones.filter(([p]) => player(p) === color).map(([p, m]) => Move.fromGtp(m, player(p)));
    if (stones.length)
      root.setProperty(
        `A${color}`,
        stones.map((m) => m.sgf(size)),
      );
  }
  if (data.initialPlayer && player(data.initialPlayer) === "W") root.setProperty("PL", "W");
  return root;
}

/** The games KataGo plays, and which of them is shown. */
export class ContributeGames<G extends { setCurrentNode(node: GameNode): void }> {
  readonly games = new Map<string, ContributeGame<G>>();
  /** the id of the game shown */
  showing: string | null = null;
  /** when the game shown last changed (ms) */
  lastAdvance = 0;
  moves = 0;
  visits = 0;
  uploaded = 0;
  /** games shown to their end */
  watched = 0;
  /** when the first move came (ms) */
  startedAt: number | null = null;

  constructor(
    private readonly makeGame: (root: GameNode, id: string) => G,
    public maxGames: number,
  ) {}

  get shownGame(): ContributeGame<G> | null {
    return (this.showing && this.games.get(this.showing)) || null;
  }

  /** A move KataGo is about to play: its game gets the analysis of the position, and the move. */
  addMove(data: ContributeMove, now: number): ContributeGame<G> {
    let entry = this.games.get(data.gameId);
    if (!entry) {
      const root = contributeRoot(data);
      entry = {
        id: data.gameId,
        game: this.makeGame(root, data.gameId),
        line: [root],
        shown: 0,
        lastMoveAt: now,
        finished: false,
        result: null,
        watched: false,
      };
      this.games.set(data.gameId, entry);
      this.dropExtraGames();
    }
    const { line } = entry;
    const n = data.moves.length;
    for (let i = line.length - 1; i < n; i++)
      line.push(line[i].play(Move.fromGtp(data.moves[i][1], player(data.moves[i][0]))));
    const node = line[n];
    node.setAnalysis({
      id: data.gameId,
      moveInfos: data.moveInfos ?? [],
      rootInfo: { ...data.rootInfo },
      ownership: data.ownership,
    });
    if (line.length === n + 1) line.push(node.play(Move.fromGtp(data.move[1], player(data.move[0]))));
    entry.lastMoveAt = now;
    this.moves++;
    this.visits += data.rootInfo?.visits ?? 0;
    this.startedAt ??= now;
    return entry;
  }

  /** KataGo finished a game (and uploaded it, when `uploaded`). */
  finish(gameId: string, uploaded: boolean): ContributeGame<G> | null {
    if (uploaded) this.uploaded++;
    const entry = this.games.get(gameId);
    if (!entry) return null;
    entry.finished = true;
    // shown to its last pass before KataGo said so: nothing of it is left to show
    if (entry.watched) this.games.delete(gameId);
    return entry;
  }

  /**
   * Show the next move of the game shown, when it is time to (every `speed` seconds, or at once when many games wait
   * to be shown); or, once it has ended and its result was shown for a while, the game with the most moves left to
   * show. Whether the position shown changed.
   */
  advance(now: number, speed: number): boolean {
    const shown = this.shownGame;
    if (shown) {
      if (shown.shown < shown.line.length - 1) {
        const crowded = this.waiting >= 2 * this.maxGames;
        if (!crowded && now - this.lastAdvance < speed * 1000) return false;
        shown.shown++;
        shown.game.setCurrentNode(shown.line[shown.shown]);
        this.lastAdvance = now;
        return true;
      }
      if (shown.finished || endedByPasses(shown.line)) {
        if (now - this.lastAdvance < SHOW_RESULT_MS) return false;
        this.watched++;
      } else if (now - shown.lastMoveAt < GIVE_UP_MS) return false;
      shown.watched = true;
      if (shown.finished) this.games.delete(shown.id);
      this.showing = null;
    }
    let best: ContributeGame<G> | null = null;
    for (const entry of this.games.values()) {
      if (entry.watched) continue;
      if (!best || entry.line.length - 1 - entry.shown > best.line.length - 1 - best.shown) best = entry;
    }
    if (!best) return false;
    this.showing = best.id;
    best.game.setCurrentNode(best.line[best.shown]);
    this.lastAdvance = now;
    return true;
  }

  /** The games left to show, other than the one shown. */
  get waiting(): number {
    let count = 0;
    for (const entry of this.games.values()) if (!entry.watched && entry.id !== this.showing) count++;
    return count;
  }

  /**
   * With many more games than KataGo plays at once (it plays faster than they are shown), forget the finished ones
   * not shown yet, the oldest first, and those given up on.
   */
  private dropExtraGames() {
    const limit = 3 * this.maxGames;
    for (const entry of this.games.values()) {
      if (this.games.size <= limit) return;
      if ((entry.finished || entry.watched) && entry.id !== this.showing) this.games.delete(entry.id);
    }
  }
}

/** A game ended by two passes in a row. */
function endedByPasses(line: GameNode[]): boolean {
  const [a, b] = line.slice(-2);
  return line.length > 2 && !!a?.isPass && !!b?.isPass;
}
