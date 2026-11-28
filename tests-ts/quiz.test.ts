// Reviewing the mistake deck: each position due in a tab of its own, with KataGo's hints hidden until a move is
// played and judged, then scheduled again by how it went.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { GameNode, KataGoResponse } from "../src/core/gameNode";

const fake = vi.hoisted(() => {
  const queries: { node: GameNode; callback: (r: KataGoResponse, partial: boolean) => void }[] = [];
  return {
    data: {} as Record<string, string>,
    queries,
    engine: {
      isAlive: true,
      state: "ready",
      lastError: null,
      requestAnalysis(node: GameNode, req: { callback: (r: KataGoResponse, partial: boolean) => void }) {
        queries.push({ node, callback: req.callback });
      },
      pendingNodes: () => new Set(),
      forgetGame() {},
      focusGame() {},
      stopPondering() {},
      terminateQueries() {},
    },
  };
});

vi.mock("../src/state/platform", () => ({
  platform: {
    isDesktop: true,
    loadConfig: async () => null,
    saveConfig: async () => {},
    appVersion: async () => "2.0.0",
    checkForUpdate: async () => null,
    makeTransport: () => ({ setHandlers() {}, async start() {}, async send() {}, async stop() {} }),
    transportKind: () => "fake",
    takePendingOpenFile: async () => null,
    loadAutosave: async () => null,
    saveAutosave: async () => {},
    clearAutosave: async () => {},
    setWindowTitle: async () => {},
    loadData: async (name: string) => fake.data[name] ?? null,
    saveData: async (name: string, contents: string) => void (fake.data[name] = contents),
  },
}));

vi.mock("../src/state/engineState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/state/engineState")>()),
  getEngine: () => fake.engine,
}));

/** KataGo's analysis of a position: Black leads by `score`, and `best` is the move to play. */
const analysis = (score: number, best = "C3"): KataGoResponse =>
  ({
    id: "x",
    rootInfo: { scoreLead: score, winrate: 0.5, visits: 500 },
    moveInfos: [{ move: best, order: 0, scoreLead: score, winrate: 0.5, visits: 400, pv: [best] }],
  }) as unknown as KataGoResponse;

/** Answer KataGo's queries about a node. */
function answer(node: GameNode, score: number) {
  const queries = fake.queries.filter((q) => q.node === node);
  expect(queries.length).toBeGreaterThan(0);
  for (const q of queries) q.callback(analysis(score), false);
}

const GAME = "(;GM[1]FF[4]SZ[9]KM[6.5]PB[Alice]PW[Bob];B[ee];W[cc];B[gc];W[gg])";

async function boot() {
  vi.resetModules();
  fake.data = {};
  fake.queries.length = 0;
  const i18n = await import("../src/core/i18n");
  const english = i18n.parsePo(readFileSync(join(__dirname, "../src/i18n/en.po"), "utf-8"));
  // two cards: Black's 3rd move lost 4 points, then White's 4th move lost 4 points
  const { parseSgf } = await import("../src/core/sgf");
  const { cardOf, emptyDeck, writeDeck } = await import("../src/core/deck");
  const root = parseSgf(GAME);
  const line = [root, ...root.nodesInTree.slice(1)];
  [0, 0, 0, -4, 0].forEach((score, i) => line[i].setAnalysis(analysis(score), null));
  const now = Date.now();
  const white = cardOf(line[4], { name: "a.sgf", path: "/games/a.sgf" }, now - 2000);
  const black = cardOf(line[3], { name: "a.sgf", path: "/games/a.sgf" }, now - 1000);
  fake.data["deck.json"] = writeDeck({ ...emptyDeck(), cards: [white, black] });
  const store = await import("../src/state/store");
  await store.init();
  i18n.setCatalogs(english, english);
  return { store, state: () => store.useStore.getState(), white, black };
}

describe("reviewing the mistake deck", () => {
  it("hides KataGo's hints until the move played is judged, then schedules the position", async () => {
    const { store, state, white } = await boot();
    await store.startReview();
    const game = state().game!;
    const quiz = store.quizOf(game)!;
    expect(state().tabs).toHaveLength(1); // the new game had nothing in it
    expect(store.tabTitle(game)).toBe("Mistake, move 4");
    expect(quiz).toMatchObject({ index: 1, total: 2 });
    expect(quiz.card.id).toBe(white.id);
    expect(quiz.position.depth).toBe(3);
    expect(game.currentNode).toBe(quiz.position);
    expect(game.currentNode.nextPlayer).toBe("W");
    expect(game.currentNode.children).toEqual([]); // the move of the game is not there

    expect(store.quizHidesAnalysis(game)).toBe(true);
    const hints = state().config.ui.analyze.hints;
    store.toggleControl("hints");
    expect(state().config.ui.analyze.hints).toBe(hints);
    expect(state().status?.message).toBe("Hidden until you play your move");

    answer(quiz.position, -4);
    store.playAt([2, 2]); // C3
    expect(state().dirty).toBe(false); // nothing to save
    expect(quiz.result).toBeNull(); // not analyzed yet
    answer(game.currentNode, -3.7);
    await vi.waitFor(() => expect(quiz.result).not.toBeNull());
    expect(quiz.result).toMatchObject({ move: "C3", passed: true });
    expect(quiz.result!.pointsLost).toBeCloseTo(0.3);
    expect(store.quizHidesAnalysis(game)).toBe(false);

    const { readDeck, DAY } = await import("../src/core/deck");
    await vi.waitFor(() => expect(readDeck(fake.data["deck.json"]).cards[0].reps).toBe(1));
    const saved = readDeck(fake.data["deck.json"]).cards[0];
    expect(saved).toMatchObject({ interval: 1, due: quiz.result!.at + DAY });
    expect(saved.reviews).toEqual([
      { at: quiz.result!.at, move: "C3", pointsLost: quiz.result!.pointsLost, passed: true },
    ]);

    store.backToPosition();
    expect(state().game!.currentNode).toBe(quiz.position);
  });

  it("goes on to the next position in the same tab, and back to the deck at the end", async () => {
    const { store, state, black } = await boot();
    await store.startReview();
    store.giveUp();
    const first = store.quizOf(state().game)!;
    expect(first.result).toMatchObject({ move: null, passed: false });

    store.nextCard();
    const game = state().game!;
    const quiz = store.quizOf(game)!;
    expect(state().tabs).toHaveLength(1);
    expect(quiz).toMatchObject({ index: 2, total: 2, result: null });
    expect(quiz.card.id).toBe(black.id);
    expect(game.currentNode.nextPlayer).toBe("B");

    answer(quiz.position, 0);
    store.playAt([6, 6]); // G7, the move of the game
    answer(game.currentNode, -4);
    await vi.waitFor(() => expect(quiz.result).toMatchObject({ move: "G7", passed: false }));

    const { readDeck, RELEARN_DELAY } = await import("../src/core/deck");
    await vi.waitFor(() => expect(readDeck(fake.data["deck.json"]).cards.every((c) => c.reviews.length)).toBe(true));
    for (const card of readDeck(fake.data["deck.json"]).cards) {
      expect(card.due - card.reviews[0].at).toBe(RELEARN_DELAY);
      expect(card.reps).toBe(0);
    }

    store.nextCard();
    expect(store.quizOf(state().game)).toBeUndefined();
    expect(state().dialog).toBe("deck");
    await store.startReview();
    expect(state().status?.message).toBe("Nothing to review now");
  });
});
