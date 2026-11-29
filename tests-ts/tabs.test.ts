import { describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  autosave: null as string | null,
  files: {} as Record<string, string>,
  saved: [] as { path: string | null; contents: string }[],
  closed: false,
}));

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
    saveAutosave: async (text: string) => void (fake.autosave = text),
    loadAutosave: async () => fake.autosave,
    clearAutosave: async () => void (fake.autosave = null),
    setWindowTitle: async () => {},
    closeWindow: async () => void (fake.closed = true),
    readGameFile: async (path: string) => {
      if (!(path in fake.files)) throw new Error(`no such file: ${path}`);
      return { contents: fake.files[path], name: path.split("/").pop()!, path };
    },
    saveTextFile: async (contents: string, _name: string, path: string | null) => {
      fake.saved.push({ path, contents });
      return path ?? "/games/new.sgf";
    },
  },
}));

async function boot(autosave: string | null = null) {
  Object.assign(fake, {
    autosave,
    files: {
      "/games/a.sgf": "(;GM[1]SZ[9]PB[Alice]PW[Bob];B[ee];W[cc])",
      "/games/b.sgf": "(;GM[1]SZ[13];B[gg])",
    },
    saved: [],
    closed: false,
  });
  vi.resetModules();
  const store = await import("../src/state/store");
  await store.init();
  return store;
}

const state = (store: Awaited<ReturnType<typeof boot>>) => store.useStore.getState();

describe("tabs of the open games", () => {
  it("opens games in the empty tab, then in tabs of their own", async () => {
    const store = await boot();
    expect(state(store).tabs).toHaveLength(1);
    expect(store.tabTitle(state(store).game!)).toBe("New game");

    await store.openGamePath("/games/a.sgf");
    expect(state(store).tabs).toHaveLength(1); // took over the empty new game
    expect(store.tabTitle(state(store).game!)).toBe("a.sgf");

    await store.openGamePath("/games/b.sgf");
    const [a, b] = state(store).tabs;
    expect(state(store).tabs).toHaveLength(2);
    expect(state(store).activeTab).toBe(b.id);
    expect(state(store).game?.boardSize).toEqual([13, 13]);

    store.switchTab(a.id);
    expect(state(store).game?.sgfFilename).toBe("/games/a.sgf");
    expect(state(store).game?.active).toBe(true);
    expect(b.game.active).toBe(false);
  });

  it("switches to the tab of a file that is open already", async () => {
    const store = await boot();
    await store.openGamePath("/games/a.sgf");
    await store.openGamePath("/games/b.sgf");
    store.requestOpenGamePath("/games/a.sgf");
    expect(state(store).tabs).toHaveLength(2);
    expect(state(store).game?.sgfFilename).toBe("/games/a.sgf");
  });

  it("keeps the unsaved changes, mode and players of each tab", async () => {
    const store = await boot();
    store.playAt([2, 2]);
    expect(state(store).dirty).toBe(true);
    const players = structuredClone(state(store).config.ui.players);

    await store.openGamePath("/games/a.sgf"); // a new tab, reviewed by humans in analysis mode
    expect(state(store).tabs).toHaveLength(2);
    expect(state(store).dirty).toBe(false);
    expect(state(store).mode).toBe("analyze");
    expect(state(store).config.ui.players.B.type).toBe("player:human");

    store.cycleTab(-1);
    expect(state(store).dirty).toBe(true);
    expect(state(store).mode).toBe("play");
    expect(state(store).config.ui.players).toEqual(players);
    expect(state(store).game?.root.children).toHaveLength(1);

    store.cycleTab(1);
    expect(state(store).game?.sgfFilename).toBe("/games/a.sgf");
  });

  it("asks about unsaved changes only when a tab is closed", async () => {
    const store = await boot();
    store.playAt([2, 2]);
    store.newTab();
    expect(state(store).tabs).toHaveLength(2);
    expect(state(store).dialog).toBeNull();

    const [first, second] = state(store).tabs;
    store.requestCloseTab(second.id); // nothing in it: closes at once
    expect(state(store).tabs).toHaveLength(1);
    expect(state(store).activeTab).toBe(first.id);

    store.requestCloseActiveTab();
    expect(state(store).dialog).toBe("unsaved");
    await store.resolveUnsaved("cancel");
    expect(state(store).tabs).toHaveLength(1);

    store.requestCloseActiveTab();
    await store.resolveUnsaved("discard");
    // closing the last tab leaves a new game
    expect(state(store).tabs).toHaveLength(1);
    expect(state(store).activeTab).not.toBe(first.id);
    expect(state(store).game?.root.children).toHaveLength(0);
    expect(state(store).dirty).toBe(false);
    expect(fake.autosave).toBeNull();
  });

  it("autosaves every game with unsaved changes and recovers them all", async () => {
    let store = await boot();
    store.playAt([2, 2]);
    await store.openGamePath("/games/a.sgf");
    store.setNote("a tesuji");
    await store.flushAutosave();
    const autosave = JSON.parse(fake.autosave!);
    expect(autosave.games).toHaveLength(2);
    expect(autosave.games.map((g: { path: string | null }) => g.path)).toEqual([null, "/games/a.sgf"]);

    store = await boot(fake.autosave);
    expect(state(store).dialog).toBe("recovery");
    store.recoverAutosave();
    const tabs = state(store).tabs;
    expect(tabs).toHaveLength(2);
    expect(tabs.every((tab) => tab.id === state(store).activeTab || tab.dirty)).toBe(true);
    expect(state(store).dirty).toBe(true);
    expect(state(store).game?.sgfFilename).toBe("/games/a.sgf");
  });

  it("asks about each game with unsaved changes before closing the window", async () => {
    const store = await boot();
    store.playAt([2, 2]);
    await store.openGamePath("/games/a.sgf");
    store.setNote("a tesuji");
    store.newTab();
    expect(store.requestWindowClose()).toBe(true);
    // in the order of the tabs
    expect(state(store).dialog).toBe("unsaved");
    expect(state(store).game?.sgfFilename).toBeNull();

    await store.resolveUnsaved("save");
    expect(fake.saved.map((s) => s.path)).toEqual([null]);
    expect(state(store).dialog).toBe("unsaved"); // the next one
    expect(state(store).game?.sgfFilename).toBe("/games/a.sgf");
    expect(fake.closed).toBe(false);

    await store.resolveUnsaved("discard");
    expect(fake.closed).toBe(true);
  });

  it("closes the tab unused longest when there are too many", async () => {
    const store = await boot();
    for (let i = 0; i < store.MAX_TABS + 2; i++) {
      store.playAt([i % 9, 0]);
      store.newTab();
    }
    // every game but the one just opened has unsaved changes, so none was closed for it
    expect(state(store).tabs).toHaveLength(store.MAX_TABS + 3);
    expect(state(store).game?.root.children).toHaveLength(0);

    const store2 = await boot();
    for (let i = 0; i < store2.MAX_TABS + 2; i++) store2.newTab();
    expect(state(store2).tabs).toHaveLength(store2.MAX_TABS);
  });
});
