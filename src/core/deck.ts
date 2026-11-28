// The mistake deck: positions where a player lost many points, taken from reviewed games, to find a better move in
// again later (src/state/deck.ts runs the quizzes). Each card is reviewed on a spaced-repetition schedule (SM-2): a
// position solved comes back after longer and longer intervals, one missed comes back soon, so the mistakes one keeps
// making keep coming back.

import type { Player } from "./constants";
import type { GameNode } from "./gameNode";
import { mainLine } from "./batch";
import { gameDate, hashText, MISTAKE_POINTS } from "./library";
import { escapeValue } from "./sgf";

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
}

/** A try at a card. */
export interface Review {
  at: number;
  /** the move played, e.g. "Q16" */
  move: string;
  /** null when the player gave up */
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
  /** the move played in the game, and what it lost */
  played: string;
  pointsLost: number;
  /** KataGo's best move then */
  best: string | null;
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
  return { settings: { minLoss: MISTAKE_POINTS, passLoss: 1, perGame: 10 }, cards: [] };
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

/** The game up to `position`: its moves (so that KataGo knows the ko), without analysis, comments or variations. */
export function positionSgf(position: GameNode): string {
  const nodes = position.nodesFromRoot.map((node) => {
    const keep = node.isRoot ? ROOT_PROPERTIES : NODE_PROPERTIES;
    const properties = [...node.properties].filter(([key, values]) => keep.has(key) && values.length);
    return `;${properties.map(([key, values]) => key + values.map((v) => `[${escapeValue(v)}]`).join("")).join("")}`;
  });
  return `(${nodes.join("")})`;
}

/**
 * The mistakes of `player` in the main line of a game, as the moves (nodes) that made them: at least
 * `settings.minLoss` points lost, the biggest `settings.perGame`, in the order they were played. Passes and moves
 * not analyzed yet are left out.
 */
export function findMistakes(root: GameNode, player: Player, settings: DeckSettings): GameNode[] {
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

/** The cards to review now, those due longest first. */
export function dueCards(deck: Deck, now: number): DeckCard[] {
  return deck.cards.filter((c) => isDue(c, now)).sort((a, b) => a.due - b.due);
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
