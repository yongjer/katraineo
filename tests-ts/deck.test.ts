import { describe, expect, it } from "vitest";
import { mainLine } from "../src/core/batch";
import {
  addCards,
  answerQuality,
  cardOf,
  DAY,
  dueCards,
  emptyDeck,
  filterCards,
  findMistakes,
  invertCoords,
  invertMoveGtp,
  isTrivialVerdictComment,
  MIN_EASE,
  mostMissed,
  newLeftToday,
  positionSgf,
  problemAnswers,
  problemCard,
  problemCards,
  problemStart,
  quality,
  randomTransform,
  readDeck,
  RELEARN_DELAY,
  resetCard,
  reviewsByDay,
  schedule,
  solutionLine,
  solveRateByWeek,
  startOfDay,
  stepProblem,
  transformCoords,
  transformMoveGtp,
  transformTree,
  writeDeck,
  type BoardTransform,
  type DeckCard,
  type Review,
} from "../src/core/deck";
import { hashText } from "../src/core/library";
import { parseSgf, parseSgfCollection } from "../src/core/sgf";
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
    // a deck saved before there was a daily limit gets the default one
    expect(readDeck(JSON.stringify({ settings: { minLoss: 4 } })).settings.newPerDay).toBe(10);
    const problem = problemCard(parseSgf(PROBLEM), { name: "p.sgf", path: null }, 0)!;
    expect(readDeck(writeDeck({ ...deck, cards: [problem] })).cards).toEqual([problem]);
    expect(readDeck(writeDeck({ ...deck, cards: [{ ...problem, answers: "D4" as never }] })).cards[0].answers).toEqual(
      [],
    );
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

  it("brings up at most so many new positions a day", () => {
    const now = new Date(2026, 10, 29, 15).getTime();
    const today = startOfDay(now);
    expect(new Date(today).getHours()).toBe(0);
    const tried = (id: string, firstTry: number) =>
      ({ id, due: now + DAY, reviews: [{ at: firstTry, passed: true }] }) as DeckCard;
    const fresh = (id: string, added: number) => ({ id, due: added, reviews: [] as Review[] }) as DeckCard;
    const deck = {
      ...emptyDeck(),
      settings: { ...emptyDeck().settings, newPerDay: 3 },
      cards: [tried("old", today - DAY), tried("t1", today + 1000), fresh("n3", 30), fresh("n1", 10), fresh("n2", 20)],
    };
    expect(newLeftToday(deck, now)).toBe(2); // one position was tried for the first time today
    expect(dueCards(deck, now).map((c) => c.id)).toEqual(["n1", "n2"]); // the oldest first
    expect(dueCards(deck, now + DAY).map((c) => c.id)).toEqual(["old", "t1", "n1", "n2", "n3"]); // a new day
    deck.cards.push(tried("t2", today + 2000), tried("t3", today + 3000));
    expect(newLeftToday(deck, now)).toBe(0);
    expect(dueCards(deck, now)).toEqual([]);
  });
});

/** A problem in the style of goproblems.com: Black to live, with a right line and wrong ones. */
const PROBLEM =
  "(;GM[1]FF[4]SZ[9]AB[ba][bb][cb][db]AW[ab][ac][bc][cc][dc][ec][eb]C[Black to live.]PL[B]" +
  "(;B[ea];W[fa]C[RIGHT])(;B[ca];W[ea]C[Black dies.])(;B[fa];W[ea]C[Wrong]))";

describe("problem collections", () => {
  it("reads every problem of a collection", () => {
    const text = `${PROBLEM}\n(;GM[1]SZ[9]AB[ee]PL[W];W[ef]C[Correct])\n(;GM[1]SZ[9];B[ee])`;
    const roots = parseSgfCollection(text);
    expect(roots).toHaveLength(3);
    expect(roots[1].getProperty("PL")).toBe("W");
    expect(parseSgf(text).note).toBe("Black to live."); // a game is the first tree
    expect(() => parseSgfCollection("no games here")).toThrow();

    const cards = problemCards(text, { name: "life.sgf", path: "/p/life.sgf" }, 5);
    expect(cards.map((c) => c.source.name)).toEqual(["life.sgf #1", "life.sgf #2"]); // the third has no stones
    expect(cards.map((c) => c.answers)).toEqual([["E9"], ["E4"]]);
    expect(cards.map((c) => c.player)).toEqual(["B", "W"]);
    expect(cards[0]).toMatchObject({ played: "", pointsLost: 0, best: "E9", due: 5, reviews: [] });
    expect(problemCards(PROBLEM, { name: "one.sgf", path: null }, 0)[0].source.name).toBe("one.sgf");
  });

  it("keeps the problem's question, without its solution, with the player to play", () => {
    const card = problemCard(parseSgf(PROBLEM), { name: "p", path: null }, 0)!;
    const copy = parseSgf(card.sgf);
    expect(copy.children).toEqual([]);
    expect(copy.note).toBe("Black to live.");
    expect(copy.nextPlayer).toBe("B");
    expect(card.id).toBe(hashText(card.sgf));
    // no PL: the player of the first move, here White, though the board has only black stones
    const white = problemCard(parseSgf("(;SZ[9]AB[ee][ef];W[fe]C[RIGHT])"), { name: "p", path: null }, 0)!;
    expect(white.player).toBe("W");
    expect(parseSgf(white.sgf).nextPlayer).toBe("W");
    // the stones may be set up in a node after the root
    const later = parseSgf("(;SZ[9]GN[x];AB[ee]AW[ef](;B[fe]C[+])(;B[df]))");
    expect(problemStart(later)).toBe(later.children[0]);
    expect(problemCard(later, { name: "p", path: null }, 0)).toMatchObject({ answers: ["F5"], moveNumber: 1 });
  });

  it("finds the answers the record marks, or leaves the judging to KataGo", () => {
    const answers = (sgf: string) => problemAnswers(problemStart(parseSgf(sgf)));
    expect(answers(PROBLEM)).toEqual(["E9"]);
    // several right first moves, marked deeper in their lines, or by TE
    expect(answers("(;SZ[9]AB[ee](;B[fe];W[ff];B[gf]C[Correct!])(;B[de]TE[1])(;B[ed]C[Wrong]))")).toEqual(["F5", "D5"]);
    // "incorrect" is not "correct"; only wrong lines marked: the other first moves are right
    expect(answers("(;SZ[9]AB[ee](;B[fe]C[Incorrect])(;B[de]))")).toEqual(["D5"]);
    expect(answers("(;SZ[9]AB[ee](;B[fe]BM[1])(;B[de]C[-]))")).toEqual([]);
    // the only line given is the solution; several unmarked lines tell nothing
    expect(answers("(;SZ[9]AB[ee];B[fe];W[ff])")).toEqual(["F5"]);
    expect(answers("(;SZ[9]AB[ee](;B[fe])(;B[de]))")).toEqual([]);
    expect(answers("(;SZ[9]AB[ee]C[正解は？](;B[fe]C[正解])(;B[de]C[失敗]))")).toEqual(["F5"]);
  });

  it("judges a try at a problem by its answers", () => {
    expect([answerQuality("E9", true), answerQuality("C9", false), answerQuality(null, false)]).toEqual([5, 1, 0]);
  });

  it("steps through multi-move problem trees, opponent replies and refutations", () => {
    const multi =
      "(;GM[1]SZ[9]AB[ba][bb][cb][db]AW[ab][ac][bc][cc][dc][ec][eb]PL[B]" +
      "(;B[ea](;W[fa];B[ga]C[RIGHT])(;W[ga];B[fa]C[Correct]))" +
      "(;B[ca];W[ea]C[Black dies.]))";
    const card = problemCard(parseSgf(multi), { name: "multi.sgf", path: null }, 0)!;
    expect(card.solution).toBeTruthy();
    const sol = parseSgf(card.solution!);
    expect(solutionLine(sol, "B")).toEqual(["E9", "F9", "G9"]);

    // move 1 right -> opponent responds F9 -> continue
    const step1 = stepProblem(sol, "E9", "B", (r) => r[0]);
    expect(step1).toMatchObject({ status: "continue", reply: "F9" });
    // move 2 wrong -> off-tree fails
    expect(stepProblem(step1.nextNode!, "H9", "B")).toMatchObject({ status: "wrong", reply: null });
    // move 2 right -> solved
    expect(stepProblem(step1.nextNode!, "G9", "B")).toMatchObject({ status: "correct", reply: null });

    // alternative opponent branch G9 requires F9
    const alt1 = stepProblem(sol, "E9", "B", (r) => r[1]);
    expect(alt1).toMatchObject({ status: "continue", reply: "G9" });
    expect(stepProblem(alt1.nextNode!, "F9", "B")).toMatchObject({ status: "correct", reply: null });

    // wrong first move plays refutation and keeps its comment
    expect(stepProblem(sol, "C9", "B")).toMatchObject({ status: "wrong", reply: "E9", comment: "Black dies." });
    expect(isTrivialVerdictComment("RIGHT")).toBe(true);
    expect(isTrivialVerdictComment("正解")).toBe(true);
    expect(isTrivialVerdictComment("Black dies.")).toBe(false);

    // re-importing upgrades an older card that lacked `solution` without touching its schedule
    const oldCard: DeckCard = { ...card, reps: 3, interval: 14, solution: undefined };
    const upgraded = addCards({ ...emptyDeck(), cards: [oldCard] }, [card]);
    expect(upgraded.added).toBe(0);
    expect(upgraded.deck.cards[0]).toMatchObject({ reps: 3, interval: 14, solution: card.solution });
  });
});

describe("board transforms, resetting and filtering", () => {
  it("bijectively transforms and inverts coordinates for all dihedral symmetries", () => {
    for (const size of [
      [19, 19],
      [9, 9],
    ] as const) {
      for (const rotation of [0, 1, 2, 3] as const) {
        for (const flip of [false, true]) {
          const t: BoardTransform = { rotation, flip, swapColors: false };
          for (const p of [
            [0, 0],
            [3, 15],
            [size[0] - 1, size[1] - 1],
          ] as [number, number][]) {
            const mapped = transformCoords(p, size, t);
            expect(invertCoords(mapped, size, t)).toEqual(p);
          }
          expect(invertMoveGtp(transformMoveGtp("Q16", [19, 19], t), [19, 19], t)).toBe("Q16");
          expect(transformMoveGtp("pass", [19, 19], t)).toBe("pass");
        }
      }
    }
    // rectangular boards only pick 0 or 180 degree rotations so dimensions stay intact
    for (let i = 0; i < 10; i++) {
      const tr = randomTransform([9, 13], { orientation: true, colors: true }, () => i / 10);
      expect([0, 2]).toContain(tr.rotation);
    }
  });

  it("transforms SGF trees including setup stones, labels, moves and color swaps", () => {
    const src = parseSgf("(;GM[1]SZ[9]KM[6.5]PB[Alice]PW[Bob]AB[aa]AW[bi]LB[aa:A]PL[B];B[ea];W[fa])");
    const tr: BoardTransform = { rotation: 1, flip: false, swapColors: true };
    const dst = transformTree(src, tr);
    expect(dst.getProperty("PB")).toBe("Bob");
    expect(dst.getProperty("PW")).toBe("Alice");
    expect(dst.getProperty("KM")).toBe("-6.5");
    expect(dst.getProperty("PL")).toBe("W");
    // B[ea] (4,8 on 9x9) -> rot1 (8,4) -> W[ie] (J5); AB[aa] (0,8) -> rot1 (8,8) -> AW[ia]
    expect(dst.children[0].move?.player).toBe("W");
    expect(dst.children[0].move?.gtp()).toBe(transformMoveGtp("E9", [9, 9], tr));
    expect(dst.getListProperty("AW")).toEqual(["ia"]);
    expect(dst.getListProperty("LB")).toEqual(["ia:A"]);
    // original tree is untouched
    expect(src.getProperty("PB")).toBe("Alice");
    expect(src.getProperty("KM")).toBe("6.5");
  });

  it("resets card schedules and filters cards by category and text", () => {
    const now = 10_000;
    const mistakeDue = {
      id: "m1",
      due: now - 100,
      played: "Q16",
      source: { name: "a.sgf", path: null, date: "2026-11-01", black: "Alice", white: "Bob" },
      reviews: [{ at: now - 500, move: "D4", pointsLost: 0.2, passed: true }],
      reps: 2,
      interval: 6,
      ease: 2.6,
      lapses: 1,
    } as DeckCard;
    const mistakeFuture = {
      ...mistakeDue,
      id: "m2",
      due: now + DAY,
      source: { name: "b.sgf", path: null, date: "2026-11-02", black: "Alice", white: "Charlie" },
    } as DeckCard;
    const problem = {
      ...mistakeDue,
      id: "p1",
      answers: ["E9"],
      played: "",
      reviews: [],
      due: now + DAY,
      source: { name: "tsumego.sgf #1", path: null, date: null, black: "", white: "" },
    } as DeckCard;
    const all = [mistakeDue, mistakeFuture, problem];
    expect(filterCards(all, { kind: "due" }, now).map((c) => c.id)).toEqual(["m1", "p1"]);
    expect(filterCards(all, { kind: "mistakes" }, now).map((c) => c.id)).toEqual(["m1", "m2"]);
    expect(filterCards(all, { kind: "problems" }, now).map((c) => c.id)).toEqual(["p1"]);
    expect(filterCards(all, { query: "charlie" }, now).map((c) => c.id)).toEqual(["m2"]);
    expect(filterCards(all, { kind: "problems", query: "tsumego" }, now).map((c) => c.id)).toEqual(["p1"]);

    const reset = resetCard(mistakeDue, now);
    expect(reset).toMatchObject({ due: now, interval: 0, reps: 0, lapses: 0, reviews: [] });
  });
});

describe("the review history", () => {
  const now = new Date(2026, 10, 29, 15).getTime();
  const at = (daysAgo: number, passed: boolean): Review => {
    const d = new Date(now);
    d.setDate(d.getDate() - daysAgo);
    return { at: d.getTime(), move: "D4", pointsLost: 0, passed };
  };
  const card = (id: string, reviews: Review[]) => ({ id, reviews }) as DeckCard;
  const deck = {
    ...emptyDeck(),
    cards: [
      card("a", [at(0, true), at(0, false), at(2, true)]),
      card("b", [at(1, false), at(8, false), at(40, true)]),
      card("c", [at(3, false)]),
      card("d", []),
    ],
  };

  it("counts the tries of each day, and how many were solved", () => {
    const days = reviewsByDay(deck, now, 10);
    expect(days).toHaveLength(10);
    expect(days.at(-1)).toEqual({ day: "2026-11-29", solved: 1, missed: 1 });
    expect(days.at(-2)).toEqual({ day: "2026-11-28", solved: 0, missed: 1 });
    expect(days[0].day).toBe("2026-11-20");
    expect(days.reduce((s, d) => s + d.solved + d.missed, 0)).toBe(6); // the tries 40 days ago are left out
  });

  it("gives the solve rate of each week", () => {
    const weeks = solveRateByWeek(deck, now, 3);
    expect(weeks.map((w) => w.start)).toEqual(["2026-11-09", "2026-11-16", "2026-11-23"]);
    expect(weeks.map((w) => w.tries)).toEqual([0, 1, 5]);
    expect(weeks[0].rate).toBeNull();
    expect(weeks[2].rate).toBeCloseTo(2 / 5);
  });

  it("lists the positions missed most often", () => {
    expect(mostMissed(deck).map((c) => c.id)).toEqual(["b", "a", "c"]); // a's miss is newer than c's
    expect(mostMissed(deck, 1).map((c) => c.id)).toEqual(["b"]);
  });
});
