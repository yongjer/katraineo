// The mistake deck: positions where a player lost many points, taken from reviewed games, to find a better move in
// again later (src/state/deck.ts runs the quizzes), and problems imported from collections of SGF problems. Each card
// is reviewed on a spaced-repetition schedule (SM-2): a position solved comes back after longer and longer intervals,
// one missed comes back soon, so the mistakes one keeps making keep coming back.

import type { Player } from "./constants";
import type { GameNode } from "./gameNode";
import { mainLine } from "./batch";
import { Board } from "./board";
import { gameDate, hashText, isoDay, MISTAKE_POINTS } from "./library";
import { escapeValue, parseSgfCollection } from "./sgf";

export const DAY = 24 * 60 * 60 * 1000;
/** A position missed comes back after this long (then a day after it is solved, then six days, …). */
export const RELEARN_DELAY = 10 * 60 * 1000;
export const MIN_EASE = 1.3;
export const START_EASE = 2.5;

export interface DeckSettings {
  /** moves losing at least this many points become cards */
  minLoss: number;
  /** a move found in a quiz passes when it loses at most this many points */
  passLoss: number;
  /** at most this many cards from each player's game, the biggest mistakes */
  perGame: number;
  /** at most this many positions never tried come up each day */
  newPerDay: number;
}

/** A try at a card. */
export interface Review {
  at: number;
  /** the move played, e.g. "Q16" */
  move: string;
  /** null when the player gave up, or for a problem judged by its answers */
  pointsLost: number | null;
  passed: boolean;
}

export interface DeckCard {
  /** the hash of the position */
  id: string;
  /** the game up to the position, without its analysis or comments */
  sgf: string;
  /** who is to play in the position */
  player: Player;
  /** of the move to find */
  moveNumber: number;
  /** the move played in the game, and what it lost ("" and 0 for a problem) */
  played: string;
  pointsLost: number;
  /** KataGo's best move then (a problem's first answer) */
  best: string | null;
  /**
   * Only for a problem from a collection: the first moves its record marks correct, which judge a try; empty when it
   * marks none, and KataGo judges by the points lost.
   */
  answers?: string[];
  source: { name: string; path: string | null; date: string | null; black: string; white: string };
  added: number;
  /** when to review it next (ms since the epoch) */
  due: number;
  /** days between the last two reviews; 0 while it is being relearned */
  interval: number;
  ease: number;
  /** passed in a row */
  reps: number;
  /** times missed after being passed */
  lapses: number;
  reviews: Review[];
}

export interface Deck {
  settings: DeckSettings;
  cards: DeckCard[];
}

export function emptyDeck(): Deck {
  return { settings: { minLoss: MISTAKE_POINTS, passLoss: 1, perGame: 10, newPerDay: 10 }, cards: [] };
}

const isCard = (c: unknown): c is DeckCard => {
  const card = c as DeckCard;
  return (
    !!card &&
    typeof card.id === "string" &&
    typeof card.sgf === "string" &&
    (card.player === "B" || card.player === "W") &&
    typeof card.due === "number" &&
    typeof card.played === "string"
  );
};

/** A deck as saved (see writeDeck); anything unreadable in it is left out. */
export function readDeck(text: string | null): Deck {
  const deck = emptyDeck();
  if (!text) return deck;
  let saved: Partial<Deck>;
  try {
    saved = JSON.parse(text) as Partial<Deck>;
  } catch {
    return deck;
  }
  if (saved.settings && typeof saved.settings === "object") {
    for (const key of Object.keys(deck.settings) as (keyof DeckSettings)[])
      if (typeof saved.settings[key] === "number" && Number.isFinite(saved.settings[key]))
        deck.settings[key] = saved.settings[key];
  }
  if (Array.isArray(saved.cards))
    deck.cards = saved.cards.filter(isCard).map((c) => ({
      ...c,
      interval: Number(c.interval) || 0,
      ease: Number(c.ease) || START_EASE,
      reps: Number(c.reps) || 0,
      lapses: Number(c.lapses) || 0,
      reviews: Array.isArray(c.reviews) ? c.reviews : [],
      ...(c.answers === undefined ? {} : { answers: Array.isArray(c.answers) ? c.answers.map(String) : [] }),
    }));
  return deck;
}

export function writeDeck(deck: Deck): string {
  return JSON.stringify({ katraineo: "deck", version: 1, ...deck });
}

/** What a card keeps of the root: the board, the rules and who played. */
const ROOT_PROPERTIES = new Set(["GM", "FF", "CA", "SZ", "KM", "RU", "HA", "AB", "AW", "AE", "PL", "PB", "PW", "BR", "WR", "DT", "EV", "GN"]); // prettier-ignore
/** …and of the other nodes: the moves and setup stones. */
const NODE_PROPERTIES = new Set(["B", "W", "AB", "AW", "AE", "PL"]);

/**
 * The game up to `position`: its moves (so that KataGo knows the ko), without analysis, comments or variations; with
 * `player` to play there, and its comment when `comment` (a problem's question).
 */
export function positionSgf(position: GameNode, opts: { player?: Player; comment?: boolean } = {}): string {
  const nodes = position.nodesFromRoot.map((node) => {
    const keep = node.isRoot ? ROOT_PROPERTIES : NODE_PROPERTIES;
    const properties = new Map([...node.properties].filter(([key, values]) => keep.has(key) && values.length));
    if (node === position) {
      if (opts.player) properties.set("PL", [opts.player]);
      const comment = node.note.trim(); // the SGF's C
      if (opts.comment && comment) properties.set("C", [comment]);
    }
    return `;${[...properties].map(([key, values]) => key + values.map((v) => `[${escapeValue(v)}]`).join("")).join("")}`;
  });
  return `(${nodes.join("")})`;
}

/**
 * The mistakes of `player` in the main line of a game, as the moves (nodes) that made them: at least
 * `settings.minLoss` points lost, the biggest `settings.perGame`, in the order they were played. Passes and moves
 * not analyzed yet are left out.
 */
export function findMistakes(
  root: GameNode,
  player: Player,
  settings: Pick<DeckSettings, "minLoss" | "perGame">,
): GameNode[] {
  const mistakes = mainLine(root).filter(
    (n) =>
      n.move?.player === player &&
      !n.move.isPass &&
      n.parent &&
      n.analysisComplete &&
      n.parent.analysisComplete &&
      (n.pointsLost ?? -Infinity) >= settings.minLoss,
  );
  const biggest = new Set(
    [...mistakes].sort((a, b) => b.pointsLost! - a.pointsLost!).slice(0, Math.max(0, settings.perGame)),
  );
  return mistakes.filter((n) => biggest.has(n));
}

/** A card for finding a better move than the mistake `node`. */
export function cardOf(node: GameNode, source: { name: string; path: string | null }, now: number): DeckCard {
  const position = node.parent!;
  const root = node.root;
  const sgf = positionSgf(position);
  const name = (p: Player) => root.getProperty(p === "B" ? "PB" : "PW", "")!.trim();
  return {
    id: hashText(sgf),
    sgf,
    player: node.move!.player,
    moveNumber: node.depth,
    played: node.move!.gtp(),
    pointsLost: node.pointsLost!,
    best: position.candidateMoves.find((c) => c.order === 0)?.move ?? null,
    source: { ...source, date: gameDate(root.getProperty("DT")), black: name("B"), white: name("W") },
    added: now,
    due: now,
    interval: 0,
    ease: START_EASE,
    reps: 0,
    lapses: 0,
    reviews: [],
  };
}

/** Each position of a game by the id its card has (from positionSgf): what finds the game's cards in a deck. */
export function cardPositions(root: GameNode): Map<string, GameNode> {
  return new Map(root.nodesInTree.map((node) => [hashText(positionSgf(node)), node]));
}

/**
 * The deck after the game info of a game changed (its players, rules or komi): the cards of its positions, found by
 * `before` (its cardPositions before the change), take the new game info, and the id that goes with it.
 */
export function followGameInfo(deck: Deck, before: Map<string, GameNode>): Deck {
  const ids = new Set<string>();
  const cards: DeckCard[] = [];
  for (const card of deck.cards) {
    const position = before.get(card.id);
    let next = card;
    if (position) {
      const sgf = positionSgf(position);
      const name = (p: Player) => position.root.getProperty(p === "B" ? "PB" : "PW", "")!.trim();
      next = { ...card, id: hashText(sgf), sgf, source: { ...card.source, black: name("B"), white: name("W") } };
    }
    // a card the deck has already (by position)
    if (ids.has(next.id)) continue;
    ids.add(next.id);
    cards.push(next);
  }
  return { ...deck, cards };
}

/** The deck with the cards it does not have yet (by position); the cards it has keep their schedule. */
export function addCards(deck: Deck, cards: DeckCard[]): { deck: Deck; added: number } {
  const known = new Set(deck.cards.map((c) => c.id));
  const fresh = cards.filter((c) => !known.has(c.id) && known.add(c.id));
  return { deck: fresh.length ? { ...deck, cards: [...deck.cards, ...fresh] } : deck, added: fresh.length };
}

/** A run of reviews takes at most this many cards. */
export const RUN_SIZE = 20;

/** A card is due once its time has come, and a new one (never tried) at once. */
export const isDue = (card: DeckCard, now: number) => card.due <= now || !card.reviews.length;

/** The start of the local day of a time. */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** How many positions never tried may still come up today (see DeckSettings.newPerDay). */
export function newLeftToday(deck: Deck, now: number): number {
  const today = startOfDay(now);
  const started = deck.cards.filter((c) => c.reviews.length && c.reviews[0].at >= today).length;
  return Math.max(0, deck.settings.newPerDay - started);
}

/** The cards to review now: those due, longest first, then new ones, the oldest first, up to the day's limit. */
export function dueCards(deck: Deck, now: number): DeckCard[] {
  const byDue = (a: DeckCard, b: DeckCard) => a.due - b.due;
  const due = deck.cards.filter((c) => c.reviews.length && c.due <= now).sort(byDue);
  const fresh = deck.cards.filter((c) => !c.reviews.length).sort(byDue);
  return [...due, ...fresh.slice(0, newLeftToday(deck, now))];
}

/**
 * How well a try went, as SM-2's quality of recall (0-5): 5 for a move as good as KataGo's best, 4 for one within the
 * pass threshold, 1 for a miss (and 0 for giving up).
 */
export function quality(pointsLost: number | null, passLoss: number): number {
  if (pointsLost === null) return 0;
  if (pointsLost <= Math.min(0.5, passLoss)) return 5;
  return pointsLost <= passLoss ? 4 : 1;
}

/** How well a try at a problem judged by its answers went (see quality): right, wrong or given up. */
export function answerQuality(move: string | null, passed: boolean): number {
  return move === null ? 0 : passed ? 5 : 1;
}

/** The card after a try of the given quality (see quality): when it comes back, and how easy it has become. */
export function schedule(card: DeckCard, review: Review, q: number): DeckCard {
  const ease = Math.max(MIN_EASE, card.ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  const reviews = [...card.reviews, review];
  if (q < 3)
    return {
      ...card,
      ease,
      reps: 0,
      lapses: card.lapses + (card.reps > 0 ? 1 : 0),
      interval: 0,
      due: review.at + RELEARN_DELAY,
      reviews,
    };
  const reps = card.reps + 1;
  const interval = reps === 1 ? 1 : reps === 2 ? 6 : Math.round(Math.max(1, card.interval) * card.ease);
  return { ...card, ease, reps, interval, due: review.at + interval * DAY, reviews };
}

// ---------------------------------------------------------------- problem collections
/** Comments that mark a line correct or wrong, as problem collections do ("RIGHT", "Correct", "+", "正解"). */
const CORRECT = /\b(right|correct)\b|正解|正确|正確|^\s*\+\s*$/im;
const WRONG = /\b(wrong|incorrect|failure|fail(ed|s)?)\b|失敗|失败|錯誤|错误|^\s*-\s*$/im;

// a node's note is the comment (C) of its record
const markedCorrect = (node: GameNode) => node.hasProperty("TE") || (CORRECT.test(node.note) && !WRONG.test(node.note));
const markedWrong = (node: GameNode) => node.hasProperty("BM") || WRONG.test(node.note);

/** Where a problem starts: the last node before its first move, along the main line (past setup nodes). */
export function problemStart(root: GameNode): GameNode {
  let node = root;
  while (node.children.length === 1 && !node.children[0].move) node = node.children[0];
  return node;
}

/**
 * The first moves a problem's record marks correct: those with a line marked correct after them; else, when some
 * lines are marked wrong, the first moves of the others; else the first move of the only line, the solution. Empty
 * when the record tells nothing.
 */
export function problemAnswers(start: GameNode): string[] {
  const firsts = start.children.filter((c) => c.move && !c.move.isPass);
  const gtp = (nodes: GameNode[]) => [...new Set(nodes.map((n) => n.move!.gtp()))];
  const correct = firsts.filter((c) => c.nodesInTree.some(markedCorrect));
  if (correct.length) return gtp(correct);
  const wrong = firsts.filter((c) => c.nodesInTree.some(markedWrong));
  if (wrong.length) return wrong.length < firsts.length ? gtp(firsts.filter((c) => !wrong.includes(c))) : [];
  return firsts.length === 1 ? gtp(firsts) : [];
}

/** A card for a problem (the root of its record), or null when it has no stones to solve. */
export function problemCard(
  root: GameNode,
  source: { name: string; path: string | null },
  now: number,
): DeckCard | null {
  const start = problemStart(root);
  if (!Board.after(root.boardSize, start.nodesFromRoot).stones.length) return null;
  const answers = problemAnswers(start);
  const first = start.children.find((c) => c.move)?.move;
  const player: Player = start.hasProperty("PL") || !first ? start.nextPlayer : first.player;
  const sgf = positionSgf(start, { player, comment: true });
  return {
    id: hashText(sgf),
    sgf,
    player,
    moveNumber: start.depth + 1,
    played: "",
    pointsLost: 0,
    best: answers[0] ?? null,
    answers,
    source: { ...source, date: null, black: "", white: "" },
    added: now,
    due: now,
    interval: 0,
    ease: START_EASE,
    reps: 0,
    lapses: 0,
    reviews: [],
  };
}

/** The cards of the problems in an SGF file, which may hold one problem or a collection of them. */
export function problemCards(contents: string, file: { name: string; path: string | null }, now: number): DeckCard[] {
  const roots = parseSgfCollection(contents);
  return roots.flatMap((root, i) => {
    const name = roots.length > 1 ? `${file.name} #${i + 1}` : file.name;
    return problemCard(root, { name, path: file.path }, now) ?? [];
  });
}

// ---------------------------------------------------------------- review history
export interface DayReviews {
  /** YYYY-MM-DD, local time */
  day: string;
  solved: number;
  missed: number;
}

const allReviews = (deck: Deck) => deck.cards.flatMap((c) => c.reviews);

/** The tries of each of the last `days` days, up to the day of `now`, oldest first. */
export function reviewsByDay(deck: Deck, now: number, days = 30): DayReviews[] {
  const today = startOfDay(now);
  // days are found by date, not by 24-hour steps, which daylight saving time would throw off
  const out: DayReviews[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    out.push({ day: isoDay(d.getTime()), solved: 0, missed: 0 });
  }
  const index = new Map(out.map((d, i) => [d.day, i]));
  for (const r of allReviews(deck)) {
    const i = index.get(isoDay(r.at));
    if (i !== undefined) out[i][r.passed ? "solved" : "missed"]++;
  }
  return out;
}

export interface WeekReviews {
  /** the first day of the week (YYYY-MM-DD), which ends on a day like today */
  start: string;
  tries: number;
  /** the share of tries solved (0-1), or null without tries */
  rate: number | null;
}

/** The tries and how many were solved in each of the last `weeks` weeks (of 7 days, ending today), oldest first. */
export function solveRateByWeek(deck: Deck, now: number, weeks = 12): WeekReviews[] {
  const days = reviewsByDay(deck, now, weeks * 7);
  return Array.from({ length: weeks }, (_, w) => {
    const part = days.slice(w * 7, w * 7 + 7);
    const solved = part.reduce((s, d) => s + d.solved, 0);
    const tries = solved + part.reduce((s, d) => s + d.missed, 0);
    return { start: part[0].day, tries, rate: tries ? solved / tries : null };
  });
}

/** How many tries at a card failed (given up or missed). */
export const misses = (card: DeckCard) => card.reviews.filter((r) => !r.passed).length;

/** The cards missed most often, at most `max`: the most misses first, then those missed most recently. */
export function mostMissed(deck: Deck, max = 10): DeckCard[] {
  const lastMiss = (c: DeckCard) => Math.max(...c.reviews.filter((r) => !r.passed).map((r) => r.at));
  return deck.cards
    .filter((c) => misses(c) > 0)
    .sort((a, b) => misses(b) - misses(a) || lastMiss(b) - lastMiss(a))
    .slice(0, max);
}
