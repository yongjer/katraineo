import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeEngine, sgf } from "./fakeEngine";

const fake = vi.hoisted(() => ({
  data: {} as Record<string, string>,
  /** OGS: what each address answers, and the addresses asked for */
  web: {} as Record<string, string>,
  fetched: [] as string[],
  files: {} as Record<string, string>,
  written: [] as { path: string | null; contents: string }[],
  listed: [] as { folder: string; recursive: boolean }[],
  engine: null as unknown,
}));

vi.mock("../src/state/platform", () => ({
  platform: {
    isDesktop: true,
    listGameFiles: async (folder: string, recursive: boolean) => {
      fake.listed.push({ folder, recursive });
      return Object.keys(fake.files)
        .filter((p) => p.startsWith(`${folder}/`) && (recursive || !p.slice(folder.length + 1).includes("/")))
        .sort();
    },
    readGameFile: async (path: string) => {
      const contents = fake.files[path];
      if (contents === "unreadable") throw new Error(`Could not read ${path}`);
      return { contents, name: path.split("/").pop()!, path };
    },
    loadData: async (name: string) => fake.data[name] ?? null,
    saveData: async (name: string, contents: string) => void (fake.data[name] = contents),
    saveTextFile: async (contents: string, _name: string, path: string | null) => {
      fake.written.push({ path, contents });
      return path;
    },
    setWindowTitle: async () => {},
    fetchText: async (url: string) => {
      fake.fetched.push(url);
      if (!(url in fake.web)) throw new Error(`${url} returned 404 Not Found`);
      return fake.web[url];
    },
  },
}));

// no waiting between the requests to OGS
vi.mock("../src/core/ogs", async (importOriginal) => {
  const ogs = await importOriginal<typeof import("../src/core/ogs")>();
  class OgsClient extends ogs.OgsClient {
    constructor(fetchText: (url: string) => Promise<string>) {
      super(fetchText, { interval: 0, backoff: 0, sleep: async () => {}, now: () => 0 });
    }
  }
  return { ...ogs, OgsClient };
});

vi.mock("../src/state/engineState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/state/engineState")>()),
  getEngine: () => fake.engine,
}));

async function setup() {
  vi.resetModules();
  Object.assign(fake, {
    data: {},
    files: {
      "/games/a.sgf": sgf,
      "/games/2026/b.sgf": sgf.replace("PB[", "PB[Me"),
      "/games/broken.sgf": "unreadable",
      "/elsewhere/c.sgf": sgf,
    },
    written: [],
    listed: [],
    web: {},
    fetched: [],
    engine: fakeEngine().engine,
  });
  const i18n = await import("../src/core/i18n");
  const english = i18n.parsePo(readFileSync(join(__dirname, "../src/i18n/en.po"), "utf-8"));
  i18n.setCatalogs(english, english);
  const library = await import("../src/state/library");
  const { useStore } = await import("../src/state/appState");
  const { readLibrary } = await import("../src/core/library");
  return { ...library, state: () => useStore.getState(), saved: () => readLibrary(fake.data["library.json"]) };
}

const SETTINGS = {
  source: "folder" as const,
  ogsRecent: 50,
  folder: "/games",
  recursive: true,
  visits: 200,
  skipAnalyzed: true,
  outputFolder: "",
  addToDeck: false,
  estimateRank: true,
};

describe("analyzing a folder of games", () => {
  it("adds each game record of the folder to the library, and says what went wrong", async () => {
    const lib = await setup();
    await lib.startBatch(SETTINGS);
    expect(fake.listed).toEqual([{ folder: "/games", recursive: true }]);
    const batch = lib.state().batch!;
    expect(batch).toMatchObject({ running: false, total: 3, done: 3, analyzed: 2, skipped: 0 });
    expect(batch.failed).toEqual(["broken.sgf: Could not read /games/broken.sgf"]);
    expect(lib.state().status?.message).toMatch(/2 analyzed, 0 skipped, 1 failed/);

    const saved = lib.saved();
    expect(saved.batch).toEqual(SETTINGS);
    expect(saved.games.map((g) => g.id).sort()).toEqual(["/games/2026/b.sgf", "/games/a.sgf"]);
    const b = saved.games.find((g) => g.id === "/games/2026/b.sgf")!;
    expect(b.players.B.name).toMatch(/^Me/);
    expect(b.visits).toBe(200);
    expect(b.stats.B.game!.moves).toBeGreaterThan(50);
    expect(b.stats.W.opening!.accuracy).toBeGreaterThan(0);
    expect(fake.written).toEqual([]); // no output folder
  });

  it("leaves out the games analyzed before, unless they changed or need more visits", async () => {
    const lib = await setup();
    await lib.startBatch(SETTINGS);
    fake.files["/games/a.sgf"] = sgf.replace("PW[", "PW[Changed");
    await lib.startBatch(SETTINGS);
    expect(lib.state().batch).toMatchObject({ analyzed: 1, skipped: 1 });
    await lib.startBatch({ ...SETTINGS, visits: 400 });
    expect(lib.state().batch).toMatchObject({ analyzed: 2, skipped: 0 });
    await lib.startBatch({ ...SETTINGS, visits: 400, skipAnalyzed: false });
    expect(lib.state().batch).toMatchObject({ analyzed: 2, skipped: 0 });
    expect(lib.saved().games).toHaveLength(2);
  });

  it("saves the games with their analysis to the output folder, where they are within the folder", async () => {
    const lib = await setup();
    await lib.startBatch({ ...SETTINGS, outputFolder: "/analyzed/" });
    expect(fake.written.map((w) => w.path).sort()).toEqual(["/analyzed/2026/b.sgf", "/analyzed/a.sgf"]);
    expect(fake.written[0].contents).toContain("KT[");
    expect(lib.outputPath("C:\\games\\x.gib", "C:\\games", "D:\\out")).toBe("D:\\out\\x.sgf");
    expect(lib.outputPath("/games/x.sgf", "/games", "/games")).toBe("/games/x-analyzed.sgf");
  });

  it("adds the user's mistakes to the mistake deck", async () => {
    const lib = await setup();
    await lib.startBatch({ ...SETTINGS, addToDeck: true });
    expect(fake.data["deck.json"]).toBeUndefined(); // whose games are they?
    const me = lib.saved().games.find((g) => g.id === "/games/2026/b.sgf")!.players.B.name;
    await lib.setMyNames([me]);
    await lib.startBatch({ ...SETTINGS, addToDeck: true, skipAnalyzed: false });
    const { readDeck } = await import("../src/core/deck");
    const deck = readDeck(fake.data["deck.json"]);
    expect(deck.cards).toHaveLength(deck.settings.perGame);
    expect(deck.cards.every((c) => c.player === "B" && c.source.path === "/games/2026/b.sgf")).toBe(true);
    expect(deck.cards.every((c) => c.pointsLost >= deck.settings.minLoss)).toBe(true);
  });

  it("estimates the rank each game was played at, with the human-like model", async () => {
    const lib = await setup();
    const { rankValue } = await import("../src/core/rankEstimate");
    // the moves of the game are likeliest for players of 5k
    const humanPolicy = (node: import("../src/core/gameNode").GameNode, profile: string) => {
      const next = node.children[0].move!;
      const share = 0.5 * Math.exp(-((rankValue(profile.slice(5)) - rankValue("5k")) ** 2) / 18);
      const policy = new Array<number>(19 * 19 + 1).fill((1 - share) / 361);
      policy[(18 - next.coords![1]) * 19 + next.coords![0]] = share;
      return policy;
    };
    const engine = fakeEngine({ humanPolicy });
    fake.engine = engine.engine;
    await lib.startBatch(SETTINGS);
    expect(engine.humanQueries).toEqual([]); // no human-like model
    expect(lib.saved().games[0].ranks).toBeUndefined();

    const { useStore } = await import("../src/state/appState");
    useStore.setState((s) => ({
      config: { ...s.config, engine: { ...s.config.engine, humanlike_model: "h.bin.gz" } },
    }));
    await lib.startBatch(SETTINGS); // analyzed again, for the rank
    expect(lib.state().batch).toMatchObject({ analyzed: 2, skipped: 0 });
    expect(engine.humanQueries.length).toBeGreaterThan(2 * 9 * 100);
    for (const game of lib.saved().games) {
      expect(game.ranks!.B.game!.rank).toBeCloseTo(rankValue("5k"), 0);
      expect(game.ranks!.W.opening!.moves).toBeGreaterThanOrEqual(10);
    }
    const asked = engine.humanQueries.length;
    await lib.startBatch(SETTINGS);
    expect(lib.state().batch).toMatchObject({ analyzed: 0, skipped: 2 });
    expect(engine.humanQueries).toHaveLength(asked);

    // the user's games show it in Progress
    const me = lib.saved().games[0].players.W.name;
    await lib.setMyNames([me]);
    const { myGames } = await import("../src/core/library");
    expect(myGames(lib.state().library!).every((g) => g.rank && Math.abs(g.rank.rank + 4) < 0.5)).toBe(true);

    await lib.startBatch({ ...SETTINGS, estimateRank: false, skipAnalyzed: false });
    expect(engine.humanQueries).toHaveLength(asked);
    expect(lib.saved().games[0].ranks).toBeUndefined();
  });

  it("only looks in the folder itself without subfolders", async () => {
    const lib = await setup();
    await lib.startBatch({ ...SETTINGS, recursive: false });
    expect(lib.state().batch).toMatchObject({ total: 2, analyzed: 1 });
  });

  it("stops when cancelled", async () => {
    const lib = await setup();
    fake.engine = fakeEngine({ silent: true }).engine;
    const run = lib.startBatch(SETTINGS);
    await vi.waitFor(() => expect(lib.state().batch?.current).toBe("b.sgf"));
    lib.cancelBatch();
    await run;
    expect(lib.state().batch).toMatchObject({ running: false, analyzed: 0, done: 0 });
    expect(lib.saved().games).toEqual([]);
  });

  it("keeps the names set as a batch starts", async () => {
    const lib = await setup();
    await lib.loadLibrary();
    const names = lib.setMyNames(["Me"]);
    await Promise.all([names, lib.startBatch({ ...SETTINGS, recursive: false })]);
    expect(lib.saved()).toMatchObject({ myNames: ["Me"], batch: { recursive: false } });
  });

  it("imports the new games of OGS accounts", async () => {
    const lib = await setup();
    const api = "https://online-go.com/api/v1";
    const game = (id: number, black: string, white: string) => ({
      id,
      ended: "2026-03-06T17:49:51Z",
      outcome: "Resignation",
      players: { black: { username: black }, white: { username: white } },
    });
    fake.web = {
      [`${api}/players?username=let%20it%20go`]: JSON.stringify({ results: [{ id: 7, username: "Let it go" }] }),
      [`${api}/players?username=Rival`]: JSON.stringify({ results: [{ id: 8, username: "Rival" }] }),
      [`${api}/players?username=nobody`]: JSON.stringify({ results: [] }),
      [`${api}/players/7/games?ordering=-ended&ended__isnull=false&page_size=50`]: JSON.stringify({
        next: null,
        results: [game(3, "Let it go", "Rival"), game(2, "Someone", "Let it go"), game(1, "Let it go", "x")],
      }),
      [`${api}/players/8/games?ordering=-ended&ended__isnull=false&page_size=50`]: JSON.stringify({
        next: null,
        results: [game(3, "Let it go", "Rival")],
      }),
    };
    for (const id of [1, 2, 3]) fake.web[`${api}/games/${id}/sgf`] = sgf.replace("PB[", `PB[Let it go${id}`);
    delete fake.web[`${api}/games/1/sgf`]; // one OGS cannot give

    expect(await lib.setOgsAccounts(["let it go", "nobody"])).toEqual(["nobody"]);
    expect(lib.saved().ogsAccounts).toEqual([]);
    expect(await lib.setOgsAccounts(["let it go", "Rival"])).toEqual([]);
    expect(lib.saved()).toMatchObject({
      ogsAccounts: [
        { username: "Let it go", id: 7 },
        { username: "Rival", id: 8 },
      ],
      myNames: ["Let it go", "Rival"],
    });

    fake.fetched = [];
    await lib.startBatch({ ...SETTINGS, source: "ogs" });
    expect(lib.state().batch).toMatchObject({ total: 3, analyzed: 2, failed: [expect.stringContaining("OGS 1")] });
    const games = lib.saved().games;
    expect(games.map((g) => g.id).sort()).toEqual(["https://online-go.com/game/2", "https://online-go.com/game/3"]);
    expect(games.every((g) => g.link === g.id && g.path === null)).toBe(true);
    expect(fake.fetched.filter((u) => u.endsWith("/sgf"))).toHaveLength(3); // the game of both accounts once

    // only what is not in the library is downloaded again; the accounts are looked up once
    fake.fetched = [];
    fake.web[`${api}/games/1/sgf`] = sgf;
    await lib.startBatch({ ...SETTINGS, source: "ogs" });
    expect(lib.state().batch).toMatchObject({ total: 1, analyzed: 1 });
    expect(fake.fetched.filter((u) => u.endsWith("/sgf"))).toEqual([`${api}/games/1/sgf`]);
    expect(await lib.setOgsAccounts(["Let it go"])).toEqual([]);
    expect(fake.fetched.some((u) => u.includes("username="))).toBe(false);
    expect(lib.saved().ogsAccounts).toEqual([{ username: "Let it go", id: 7 }]);
    await lib.startBatch({ ...SETTINGS, source: "ogs" });
    expect(lib.state().status?.message).toBe("No new games on OGS.");
  });

  it("says when OGS cannot be reached", async () => {
    const lib = await setup();
    await lib.loadLibrary();
    const { useStore } = await import("../src/state/appState");
    useStore.setState((s) => ({ library: { ...s.library!, ogsAccounts: [{ username: "a", id: 1 }] } }));
    await lib.startBatch({ ...SETTINGS, source: "ogs" });
    expect(lib.state().batch).toBeNull();
    expect(lib.state().status?.message).toContain("returned 404");
  });

  it("needs KataGo", async () => {
    const lib = await setup();
    fake.engine = null;
    await lib.startBatch(SETTINGS);
    expect(lib.state().batch).toBeNull();
    expect(lib.state().status?.message).toBe("KataGo is not running");
  });
});
