// Editing the game info of the game on screen: the players, their ranks, the rules, the komi and the game's name.
import { describe, expect, it, vi } from "vitest";
import type { GameNode, KataGoResponse } from "../src/core/gameNode";

const fake = vi.hoisted(() => {
  const queries: { node: GameNode; callback: (r: KataGoResponse, partial: boolean) => void }[] = [];
  return {
    data: {} as Record<string, string>,
    saved: [] as string[],
    queries,
    terminated: [] as GameNode[],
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
      terminateQueries(node: GameNode) {
        fake.terminated.push(node);
      },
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
    saveTextFile: async (contents: string) => {
      fake.saved.push(contents);
      return "/games/saved.sgf";
    },
  },
}));

vi.mock("../src/state/engineState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/state/engineState")>()),
  getEngine: () => fake.engine,
}));

/** KataGo's analysis of a position: Black leads by `score`. */
const analysis = (score: number): KataGoResponse =>
  ({
    id: "x",
    rootInfo: { scoreLead: score, winrate: 0.5, visits: 500 },
    moveInfos: [{ move: "C3", order: 0, scoreLead: score, winrate: 0.5, visits: 400, pv: ["C3"] }],
  }) as unknown as KataGoResponse;

const GAME = "(;GM[1]FF[4]SZ[9]KM[6.5]RU[jp]PB[Alice]BR[3k]PW[Bob]GN[Club game];B[ee];W[cc];B[gc];W[gg])";

async function boot(deck?: (root: GameNode) => Promise<string>) {
  vi.resetModules();
  fake.data = {};
  fake.saved.length = 0;
  fake.queries.length = 0;
  fake.terminated.length = 0;
  const store = await import("../src/state/store");
  await store.init();
  if (deck) {
    const { parseSgf } = await import("../src/core/sgf");
    fake.data["deck.json"] = await deck(parseSgf(GAME));
  }
  store.loadGameFromString(GAME, "club.sgf", "/games/club.sgf");
  const state = () => store.useStore.getState();
  const game = state().game!;
  // the analysis that came in when the game was opened
  const line = [game.root, ...game.root.nodesInTree.slice(1)];
  [0, -2, 1, 1, 0].forEach((score, i) => line[i].setAnalysis(analysis(score), null));
  store.useStore.setState({ dirty: false });
  const gameInfo = await import("../src/state/gameInfo");
  return { store, state, game, line, ...gameInfo };
}

describe("the game info", () => {
  it("is read from the record, with its rules as the menu names them", async () => {
    const { game, gameInfoOf, normalizedRules } = await boot();
    expect(gameInfoOf(game)).toEqual({
      black: "Alice",
      white: "Bob",
      blackRank: "3k",
      whiteRank: "",
      rules: "japanese",
      komi: 6.5,
      name: "Club game",
    });
    expect(normalizedRules("Chinese")).toBe("chinese");
    expect(normalizedRules("NZ")).toBe("new zealand");
    expect(normalizedRules('{"ko":"POSITIONAL"}')).toBe('{"ko":"POSITIONAL"}');
  });

  it("writes the names, ranks and game name that changed, without analyzing the game again", async () => {
    const { game, state, editGameInfo, gameInfoOf, store } = await boot();
    const queries = fake.queries.length;
    const result = await editGameInfo({
      ...gameInfoOf(game),
      black: " Carol ",
      whiteRank: "2d",
      blackRank: "",
      name: "",
    });
    expect(result).toBe("info");
    const root = game.root;
    expect(root.getProperty("PB")).toBe("Carol");
    expect(root.getProperty("PW")).toBe("Bob");
    expect(root.getProperty("WR")).toBe("2d");
    expect(root.hasProperty("BR")).toBe(false);
    expect(root.hasProperty("GN")).toBe(false);
    // what did not change keeps the record's spelling
    expect(root.getProperty("RU")).toBe("jp");
    expect(state().dirty).toBe(true);
    expect(fake.queries.length).toBe(queries);
    expect(game.root.analysisExists).toBe(true);
    // the tab of a game without a file is named after its players
    game.sgfFilename = null;
    expect(store.tabTitle(game)).toBe("Carol – Bob");
  });

  it("changes nothing when nothing changed", async () => {
    const { game, state, editGameInfo, gameInfoOf } = await boot();
    expect(await editGameInfo(gameInfoOf(game))).toBe("none");
    expect(state().dirty).toBe(false);
  });

  it("analyzes the whole game again when the rules or the komi change", async () => {
    const { game, line, state, editGameInfo, gameInfoOf } = await boot();
    fake.queries.length = 0;
    expect(await editGameInfo({ ...gameInfoOf(game), komi: 7.5 })).toBe("analysis");
    expect(game.root.getProperty("KM")).toBe("7.5");
    expect(game.komi).toBe(7.5);
    expect(new Set(fake.terminated)).toEqual(new Set(line));
    expect(line.every((n) => !n.analysisExists)).toBe(true);
    expect(new Set(fake.queries.map((q) => q.node))).toEqual(new Set(line));
    expect(state().status?.message).toContain("analyzing the whole game again");

    fake.queries.length = 0;
    expect(await editGameInfo({ ...gameInfoOf(game), rules: "chinese" })).toBe("analysis");
    expect(game.root.getProperty("RU")).toBe("chinese");
    expect(game.rules).toBe("chinese");
    expect(fake.queries).toHaveLength(line.length);
  });

  it("keeps a name given to an AI player when the game is saved", async () => {
    const { game, store, editGameInfo, gameInfoOf } = await boot();
    // a game played here, against the AI
    game.externalGame = false;
    game.root.clearProperty("PW");
    store.setPlayer("W", { type: "player:ai" });
    await store.saveGame();
    expect(game.root.getProperty("PW")).toContain("ㅤ"); // Katraineo's name for its AI
    expect(gameInfoOf(game).white).not.toContain("ㅤ");
    await editGameInfo({ ...gameInfoOf(game), white: "Hal", whiteRank: "9d" });
    await store.saveGame();
    expect(game.root.getProperty("PW")).toBe("Hal");
    expect(game.root.getProperty("WR")).toBe("9d");
    expect(fake.saved[1]).toContain("PW[Hal]");
    // a player's own name stays too
    expect(game.root.getProperty("PB")).toBe("Alice");
  });

  it("takes the game's cards in the mistake deck along", async () => {
    let id = "";
    const { state, game, editGameInfo, gameInfoOf, store } = await boot(async (root) => {
      const { cardOf, emptyDeck, writeDeck } = await import("../src/core/deck");
      const node = root.nodesInTree[3]; // Black's third move
      const card = cardOf(node, { name: "club.sgf", path: "/games/club.sgf" }, Date.now());
      const other = { ...card, id: "other", sgf: "(;SZ[9])" };
      id = card.id;
      return writeDeck({ ...emptyDeck(), cards: [card, other] });
    });
    await store.loadDeck();
    expect(state().deck!.cards.map((c) => c.id)).toEqual([id, "other"]);
    await editGameInfo({ ...gameInfoOf(game), black: "Carol", komi: 7 });
    const [card, other] = state().deck!.cards;
    expect(card.id).not.toBe(id);
    expect(card.sgf).toContain("PB[Carol]");
    expect(card.sgf).toContain("KM[7]");
    expect(card.source).toMatchObject({ black: "Carol", white: "Bob" });
    expect(other.id).toBe("other");
    // saved
    expect(JSON.parse(fake.data["deck.json"]).cards[0].id).toBe(card.id);
  });
});
