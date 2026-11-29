import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeEngine, sgf } from "./fakeEngine";

const fake = vi.hoisted(() => ({
  data: {} as Record<string, string>,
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
  },
}));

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
  folder: "/games",
  recursive: true,
  visits: 200,
  skipAnalyzed: true,
  outputFolder: "",
  addToDeck: false,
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

  it("needs KataGo", async () => {
    const lib = await setup();
    fake.engine = null;
    await lib.startBatch(SETTINGS);
    expect(lib.state().batch).toBeNull();
    expect(lib.state().status?.message).toBe("KataGo is not running");
  });
});
