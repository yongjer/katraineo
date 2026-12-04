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
    /** game records on disk, by path */
    files: {} as Record<string, string>,
    /** web responses, by URL */
    urls: {} as Record<string, string>,
    /** what the file and folder pickers choose */
    picked: {
      file: null as { contents: string; name: string; path: string | null } | null,
      folder: null as string | null,
    },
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
    openGameFile: async () => fake.picked.file,
    pickFolder: async () => fake.picked.folder,
    listGameFiles: async (folder: string) => Object.keys(fake.files).filter((p) => p.startsWith(`${folder}/`)),
    readGameFile: async (path: string) => {
      if (!(path in fake.files)) throw new Error(`no file ${path}`);
      return { contents: fake.files[path], name: path.split("/").pop()!, path };
    },
    fetchText: async (url: string) => {
      if (!(url in fake.urls)) throw new Error(`404 ${url}`);
      return fake.urls[url];
    },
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

/** Black to live: E9 is right, the other first moves are wrong. */
const PROBLEM =
  "(;GM[1]FF[4]SZ[9]AB[ba][bb][cb][db]AW[ab][ac][bc][cc][dc][ec][eb]C[Black to live.]PL[B]" +
  "(;B[ea];W[fa]C[RIGHT])(;B[ca];W[ea]C[Black dies.])(;B[fa];W[ea]C[Wrong]))";

async function boot(problems: string[] = []) {
  vi.resetModules();
  fake.data = {};
  fake.files = {};
  fake.urls = {};
  fake.picked = { file: null, folder: null };
  fake.queries.length = 0;
  const i18n = await import("../src/core/i18n");
  const english = i18n.parsePo(readFileSync(join(__dirname, "../src/i18n/en.po"), "utf-8"));
  // two cards: Black's 3rd move lost 4 points, then White's 4th move lost 4 points
  const { parseSgf } = await import("../src/core/sgf");
  const { cardOf, emptyDeck, problemCards, writeDeck } = await import("../src/core/deck");
  const root = parseSgf(GAME);
  const line = [root, ...root.nodesInTree.slice(1)];
  [0, 0, 0, -4, 0].forEach((score, i) => line[i].setAnalysis(analysis(score), null));
  const now = Date.now();
  const white = cardOf(line[4], { name: "a.sgf", path: "/games/a.sgf" }, now - 2000);
  const black = cardOf(line[3], { name: "a.sgf", path: "/games/a.sgf" }, now - 1000);
  const puzzles = problems.flatMap((p, i) => problemCards(p, { name: `p${i}.sgf`, path: `/p/p${i}.sgf` }, now));
  fake.data["deck.json"] = writeDeck({ ...emptyDeck(), cards: [white, black, ...puzzles] });
  const store = await import("../src/state/store");
  await store.init();
  i18n.setCatalogs(english, english);
  return { store, state: () => store.useStore.getState(), white, black, puzzles };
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
    // a screen reader is told the moves, but not KataGo's evaluation until the move is judged
    const { followGame, lastAnnouncement } = await import("../src/ui/Announcer");
    const { quizVerdict } = await import("../src/ui/QuizBar");
    const stopAnnouncing = followGame();

    answer(quiz.position, -4);
    store.playAt([2, 2]); // C3
    expect(state().dirty).toBe(false); // nothing to save
    expect(quiz.result).toBeNull(); // not analyzed yet
    await vi.waitFor(() => expect(lastAnnouncement()).toBe("Move 4: White C3"));
    answer(game.currentNode, -3.7);
    await vi.waitFor(() => expect(quiz.result).not.toBeNull());
    expect(quiz.result).toMatchObject({ move: "C3", passed: true });
    expect(quiz.result!.pointsLost).toBeCloseTo(0.3);
    expect(store.quizHidesAnalysis(game)).toBe(false);
    await vi.waitFor(() => expect(lastAnnouncement()).toContain(quizVerdict(quiz)!.text));
    expect(lastAnnouncement()).toMatch(/^KataGo: White leads by 3\.7, .* White C3 lost 0\.3 points/);
    stopAnnouncing();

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

  it("brings up no more new positions than the day's limit", async () => {
    const { store, state } = await boot([PROBLEM]);
    await store.setDeckSettings({ newPerDay: 2 });
    await store.startReview();
    expect(store.quizOf(state().game)!.total).toBe(2);
  });

  it("opens the game a mistake comes from, at the move played there", async () => {
    const { store, state, white } = await boot();
    fake.files["/games/a.sgf"] = GAME;
    await store.startReview([white.id]);
    store.giveUp();
    const quizTab = state().activeTab;
    await store.openCardGame(white);
    const game = state().game!;
    expect(store.quizOf(game)).toBeUndefined();
    expect(game.sgfFilename).toBe("/games/a.sgf");
    expect(game.currentNode.depth).toBe(4);
    expect(game.currentNode.move!.gtp()).toBe(white.played);
    expect(state().tabs.map((t) => t.id)).toContain(quizTab); // the quiz stays open
    // a second time, the tab of the game is shown again
    store.switchTab(quizTab);
    await store.openCardGame(white);
    expect(state().tabs).toHaveLength(2);
    expect(state().game).toBe(game);
  });
});

describe("problems in the mistake deck", () => {
  it("judges a problem by the answers its record marks, without waiting for KataGo", async () => {
    const { store, state, puzzles } = await boot([PROBLEM]);
    const [problem] = puzzles;
    await store.startReview([problem.id]);
    const game = state().game!;
    const quiz = store.quizOf(game)!;
    expect(store.tabTitle(game)).toBe("Problem: p0.sgf");
    expect(game.currentNode).toBe(quiz.position);
    expect(game.currentNode.note).toBe("Black to live.");
    expect(game.stones).toHaveLength(11); // no tsumego frame: the answers judge
    expect(store.quizHidesAnalysis(game)).toBe(true);

    store.playAt([2, 8]); // C9, a wrong first move
    await vi.waitFor(() => expect(quiz.result).toMatchObject({ move: "C9", passed: false, pointsLost: null }));
    const { readDeck, RELEARN_DELAY } = await import("../src/core/deck");
    await vi.waitFor(() => expect(readDeck(fake.data["deck.json"]).cards[2].reviews).toHaveLength(1));
    expect(readDeck(fake.data["deck.json"]).cards[2]).toMatchObject({ reps: 0, due: quiz.result!.at + RELEARN_DELAY });

    await store.startReview([problem.id]);
    const again = store.quizOf(state().game)!;
    store.playAt([4, 8]); // E9, right
    await vi.waitFor(() => expect(again.result).toMatchObject({ move: "E9", passed: true }));
    await vi.waitFor(() => expect(readDeck(fake.data["deck.json"]).cards[2].reps).toBe(1));
  });

  it("frames a problem whose record marks no answers, for KataGo to judge it", async () => {
    const unmarked = "(;GM[1]SZ[19]AB[pd][qd][rd][oc]AW[pc][qc][rc][nc][od]PL[W](;W[sb])(;W[sd]))";
    const { store, state, puzzles } = await boot([unmarked]);
    expect(puzzles[0].answers).toEqual([]);
    await store.startReview([puzzles[0].id]);
    const game = state().game!;
    const quiz = store.quizOf(game)!;
    expect(quiz.position.parent!.isRoot).toBe(true);
    expect(quiz.position.placements.length).toBeGreaterThan(20); // the frame
    expect(quiz.position.nextPlayer).toBe("W");
    expect(game.regionOfInterest).not.toBeNull();

    answer(quiz.position, 0);
    store.playAt([18, 17]); // T18
    expect(game.currentNode.parent).toBe(quiz.position);
    expect(quiz.result).toBeNull(); // KataGo judges
    answer(game.currentNode, 5);
    await vi.waitFor(() => expect(quiz.result).toMatchObject({ move: "T18", passed: false }));
    expect(quiz.result!.pointsLost).toBeCloseTo(5);
  });

  it("imports the problems of a file, or of the SGF files of a folder, each once", async () => {
    const { store, state } = await boot();
    const collection = `${PROBLEM}\n(;GM[1]SZ[9]AB[ee]PL[W];W[ef]C[Correct])`;
    fake.picked.file = { contents: collection, name: "life.sgf", path: "/p/life.sgf" };
    await store.importProblems("file");
    expect(
      state()
        .deck!.cards.map((c) => c.source.name)
        .slice(2),
    ).toEqual(["life.sgf #1", "life.sgf #2"]);
    expect(state().status?.message).toBe("Problems added to the mistake deck: 2 (of 2 found)");
    await store.importProblems("file");
    expect(state().status?.message).toBe("Problems added to the mistake deck: 0 (of 2 found)");

    fake.picked.folder = "/books/easy";
    fake.files["/books/easy/a.sgf"] = "(;GM[1]SZ[9]AB[cc]PL[B];B[dc]C[RIGHT])";
    fake.files["/books/easy/sub/b.SGF"] = "(;GM[1]SZ[9]AW[cc]PL[B];B[cd]C[RIGHT])";
    fake.files["/books/easy/c.gib"] = "not a problem";
    fake.files["/books/easy/broken.sgf"] = "(;GM[1]SZ[9]AB[cc]";
    await store.importProblems("folder");
    expect(
      state()
        .deck!.cards.map((c) => c.source.name)
        .slice(4),
    ).toEqual(["easy/a.sgf", "easy/sub/b.SGF"]);
    expect(state().status).toMatchObject({
      message: "Problems added to the mistake deck: 2 (of 2 found) Unreadable: easy/broken.sgf",
      level: "error",
    });
  });

  it("plays opponent responses in multi-move problems until the line ends or fails", async () => {
    const multi =
      "(;GM[1]FF[4]SZ[9]AB[ba][bb][cb][db]AW[ab][ac][bc][cc][dc][ec][eb]PL[B]" +
      "(;B[ea];W[fa];B[ga]C[RIGHT])(;B[ca];W[ea]C[Black dies.]))";
    const { store, state, puzzles } = await boot([multi]);
    const [problem] = puzzles;
    await store.startReview([problem.id]);
    const game = state().game!;
    const quiz = store.quizOf(game)!;
    expect(quiz.solutionNode).not.toBeNull();

    // move 1: E9 -> opponent auto-replies F9, quiz stays open with hints hidden
    store.playAt([4, 8]); // E9
    await vi.waitFor(() => expect(quiz.lastReply?.move).toBe("F9"));
    expect(quiz.result).toBeNull();
    expect(store.quizHidesAnalysis(game)).toBe(true);
    expect(game.currentNode.move?.gtp()).toBe("F9");
    expect(game.currentNode.move?.player).toBe("W");

    // move 2: G9 -> solved!
    store.playAt([6, 8]); // G9
    await vi.waitFor(() => expect(quiz.result).toMatchObject({ move: "E9", passed: true }));
    expect(store.quizHidesAnalysis(game)).toBe(false);

    // wrong move 1: C9 -> refutation E9 is played on the board with its comment
    await store.startReview([problem.id]);
    const failGame = state().game!;
    const failQuiz = store.quizOf(failGame)!;
    store.playAt([2, 8]); // C9
    await vi.waitFor(() =>
      expect(failQuiz.result).toMatchObject({ move: "C9", passed: false, comment: "Black dies." }),
    );
    expect(failGame.currentNode.move?.gtp()).toBe("E9");
  });

  it("applies randomized orientation and color swaps while storing canonical moves, and resets cards", async () => {
    const { store, state, puzzles } = await boot([PROBLEM]);
    const [problem] = puzzles;
    await store.setDeckSettings({ randomizeOrientation: true, randomizeColors: true });
    // rand() = 0.25 -> rotation 1 (90° CW), flip = false (< 0.5 is true! wait: 0.25 < 0.5 -> flip true, swapColors true)
    const spy = vi.spyOn(Math, "random").mockReturnValue(0.25);
    try {
      await store.startReview([problem.id]);
      const game = state().game!;
      const quiz = store.quizOf(game)!;
      expect(quiz.transform).toEqual({ rotation: 1, flip: true, swapColors: true });
      expect(game.currentNode.nextPlayer).toBe("W"); // swapped from B to W

      const { transformCoords } = await import("../src/core/deck");
      const target = transformCoords([4, 8], [9, 9], quiz.transform); // transformed E9
      store.playAt(target);
      await vi.waitFor(() => expect(quiz.result?.passed).toBe(true));

      const { readDeck } = await import("../src/core/deck");
      await vi.waitFor(() => expect(readDeck(fake.data["deck.json"]).cards[2].reviews).toHaveLength(1));
      // review stores the canonical coordinate ("E9"), not the rotated one
      expect(readDeck(fake.data["deck.json"]).cards[2].reviews[0].move).toBe("E9");

      await store.resetCardSchedule(problem.id);
      const reset = readDeck(fake.data["deck.json"]).cards[2];
      expect(reset).toMatchObject({ reps: 0, interval: 0, reviews: [] });
    } finally {
      spy.mockRestore();
    }
  });

  it("opens an OGS-linked mistake card in a tab at the mistake's move", async () => {
    const { store, state, white } = await boot();
    const ogsLink = "https://online-go.com/game/42";
    fake.urls["https://online-go.com/api/v1/games/42/sgf"] = GAME;
    const ogsCard = { ...white, source: { ...white.source, path: null, link: ogsLink } };
    await store.openCardGame(ogsCard);
    const game = state().game!;
    expect(game.sourceUrl).toBe(ogsLink);
    expect(game.currentNode.depth).toBe(4);
    expect(game.currentNode.move!.gtp()).toBe(white.played);

    // opening again switches back to the same tab instead of downloading twice
    const tab = state().activeTab;
    store.newTab();
    expect(state().activeTab).not.toBe(tab);
    await store.openCardGame(ogsCard);
    expect(state().activeTab).toBe(tab);
  });
});
