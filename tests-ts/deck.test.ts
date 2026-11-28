import { describe, expect, it } from "vitest";
import { mainLine } from "../src/core/batch";
import {
  addCards,
  cardOf,
  DAY,
  dueCards,
  emptyDeck,
  findMistakes,
  MIN_EASE,
  positionSgf,
  quality,
  readDeck,
  RELEARN_DELAY,
  schedule,
  writeDeck,
  type DeckCard,
} from "../src/core/deck";
import { hashText } from "../src/core/library";
import { parseSgf } from "../src/core/sgf";
import { golden, sgf } from "./fakeEngine";

/** The golden game, with its analysis. */
function analyzedGame() {
  const root = parseSgf(sgf);
  const main = mainLine(root);
  for (const a of golden.analyses) main[a.index].setAnalysis(a.json, null, false, null, a.partial);
  return { root, main };
}

const SETTINGS = { minLoss: 3, passLoss: 1, perGame: 100 };

describe("the mistake deck", () => {
  it("finds the mistakes of a player in the main line, in the order they were played", () => {
    const { root, main } = analyzedGame();
    for (const player of ["B", "W"] as const) {
      const mistakes = findMistakes(root, player, SETTINGS);
      // the moves of the performance report losing 3 points or more, but passes and those still being analyzed
      const left = main.filter(
        (n) =>
          n.move?.player === player &&
          n.pointsLost! >= 3 &&
          (n.move.isPass || !n.analysisComplete || !n.parent!.analysisComplete),
      );
      expect(left.length).toBeGreaterThan(0);
      expect(mistakes).toHaveLength(golden.reports.all.ptloss[player].filter((l) => l >= 3).length - left.length);
      expect(mistakes.every((n) => n.player === player && n.pointsLost! >= 3)).toBe(true);
      const depths = mistakes.map((n) => n.depth);
      expect(depths).toEqual(depths.toSorted((a, b) => a - b));
    }
    const biggest = findMistakes(root, "B", { ...SETTINGS, perGame: 3 });
    expect(biggest).toHaveLength(3);
    const losses = findMistakes(root, "B", SETTINGS).map((n) => n.pointsLost!);
    const third = [...losses].sort((a, b) => b - a)[2];
    expect(biggest.every((n) => n.pointsLost! >= third)).toBe(true);
    expect(findMistakes(parseSgf(sgf), "B", SETTINGS)).toEqual([]); // nothing analyzed
  });

  it("keeps the moves up to the position, and nothing that gives the answer away", () => {
    const { root } = analyzedGame();
    const mistake = findMistakes(root, "W", SETTINGS)[0];
    const text = positionSgf(mistake.parent!);
    expect(text).not.toMatch(/KT\[|C\[/);
    const copy = parseSgf(text);
    const line = mainLine(copy);
    expect(line.at(-1)!.depth).toBe(mistake.depth - 1);
    expect(line.map((n) => n.move?.gtp() ?? null)).toEqual(
      mistake.parent!.nodesFromRoot.map((n) => n.move?.gtp() ?? null),
    );
    expect(copy.getProperty("SZ")).toBe(root.getProperty("SZ"));
    expect(copy.getProperty("KM")).toBe(root.getProperty("KM"));
    expect(line.at(-1)!.nextPlayer).toBe("W");
  });

  it("makes a card of a mistake, and adds each position once", () => {
    const { root } = analyzedGame();
    const mistake = findMistakes(root, "B", SETTINGS)[0];
    const card = cardOf(mistake, { name: "panda1.sgf", path: "/games/panda1.sgf" }, 1000);
    expect(card).toMatchObject({
      id: hashText(card.sgf),
      player: "B",
      moveNumber: mistake.depth,
      played: mistake.move!.gtp(),
      pointsLost: mistake.pointsLost,
      due: 1000,
      reps: 0,
      reviews: [],
    });
    expect(card.best).toBe(mistake.parent!.candidateMoves.find((c) => c.order === 0)!.move);
    expect(card.source).toMatchObject({
      name: "panda1.sgf",
      black: root.getProperty("PB"),
      white: root.getProperty("PW"),
    });

    const deck = emptyDeck();
    const first = addCards(deck, [card, { ...card }]);
    expect(first.added).toBe(1);
    const reviewed = { ...card, due: 5000, reps: 2 };
    const again = addCards({ ...first.deck, cards: [reviewed] }, [card]);
    expect(again.added).toBe(0);
    expect(again.deck.cards).toEqual([reviewed]); // its schedule is kept
  });

  it("is read back as written, and survives damage", () => {
    const { root } = analyzedGame();
    const deck = emptyDeck();
    deck.settings.passLoss = 0.5;
    deck.cards = findMistakes(root, "B", SETTINGS)
      .slice(0, 2)
      .map((n) => cardOf(n, { name: "x", path: null }, 0));
    expect(readDeck(writeDeck(deck))).toEqual(deck);
    expect(readDeck("{oops")).toEqual(emptyDeck());
    const damaged = readDeck(JSON.stringify({ settings: { minLoss: "big", perGame: 4 }, cards: [{ id: 1 }, null] }));
    expect(damaged.settings).toEqual({ ...emptyDeck().settings, perGame: 4 });
    expect(damaged.cards).toEqual([]);
  });

  it("brings positions back sooner and sooner when missed, later and later when solved (SM-2)", () => {
    const card = { id: "x", due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0, reviews: [] } as unknown as DeckCard;
    const at = (day: number) => ({ at: day * DAY, move: "D4", pointsLost: 0.8, passed: true });
    expect([quality(0.2, 1), quality(0.8, 1), quality(2, 1), quality(null, 1)]).toEqual([5, 4, 1, 0]);

    const first = schedule(card, at(0), 4);
    expect(first).toMatchObject({ reps: 1, interval: 1, due: DAY, ease: 2.5 });
    const second = schedule(first, at(1), 4);
    expect(second).toMatchObject({ reps: 2, interval: 6, due: 7 * DAY });
    const third = schedule(second, at(7), 5);
    expect(third).toMatchObject({ reps: 3, interval: 15, due: 22 * DAY });
    expect(third.ease).toBeCloseTo(2.6);
    expect(third.reviews).toHaveLength(3);

    const missed = schedule(third, { ...at(22), passed: false, pointsLost: 4 }, 1);
    expect(missed).toMatchObject({ reps: 0, lapses: 1, interval: 0, due: 22 * DAY + RELEARN_DELAY });
    expect(missed.ease).toBeCloseTo(2.6 - 0.54);
    const relearned = schedule(missed, at(23), 4);
    expect(relearned).toMatchObject({ reps: 1, interval: 1 });

    let hard = card;
    for (let i = 0; i < 10; i++) hard = schedule(hard, at(i), 0);
    expect(hard.ease).toBe(MIN_EASE);
    expect(hard.lapses).toBe(0); // never passed: nothing to lapse from
  });

  it("lists the cards due, those due longest first, and the new ones", () => {
    const card = (id: string, due: number, tried = true) => ({ id, due, reviews: tried ? [{}] : [] }) as DeckCard;
    const deck = {
      ...emptyDeck(),
      cards: [card("a", 30), card("b", 10), card("c", 99), card("d", 20), card("e", 50, false)],
    };
    expect(dueCards(deck, 30).map((c) => c.id)).toEqual(["b", "d", "a", "e"]); // a new card at once
  });
});
