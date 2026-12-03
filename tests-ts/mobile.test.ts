// The app for phones and tablets: telling it from the desktop app, and starting it with a KataGo server only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isMobileDevice } from "../src/state/platform";

const fake = vi.hoisted(() => ({
  config: null as string | null,
  started: [] as { remote_url?: string }[],
  autosave: null as string | null,
  /** what another app opened or shared, and the files of that */
  pending: null as string | null,
  files: {} as Record<string, { name: string; contents: string }>,
  links: {} as Record<string, string>,
  shared: [] as { name: string; contents: string }[],
}));

vi.mock("../src/state/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/state/platform")>()),
  platform: {
    isDesktop: false,
    isMobile: true,
    remoteEngineOnly: () => true,
    loadConfig: async () => fake.config,
    saveConfig: async () => {},
    makeTransport: () => ({
      setHandlers() {},
      async start(settings: { remote_url?: string }) {
        fake.started.push(settings);
        return { ready: true };
      },
      async send() {},
      async stop() {},
    }),
    transportKind: () => "fake",
    appVersion: async () => "2.3.0",
    checkForUpdate: async () => null,
    loadAutosave: async () => fake.autosave,
    saveAutosave: async (contents: string) => void (fake.autosave = contents),
    clearAutosave: async () => void (fake.autosave = null),
    setWindowTitle: async () => {},
    takePendingOpenFile: async () => {
      const uri = fake.pending;
      fake.pending = null;
      return uri;
    },
    readGameFile: async (uri: string) => {
      if (!fake.files[uri]) throw new Error(`Could not open ${uri}`);
      return { ...fake.files[uri], path: null };
    },
    fetchText: async (url: string) => fake.links[url],
    shareTextFile: async (contents: string, name: string) => void fake.shared.push({ name, contents }),
  },
}));

/** A fresh app, started with the saved config `config`. */
async function start(config: object | null) {
  fake.config = config && JSON.stringify(config);
  fake.started = [];
  const store = await import("../src/state/store");
  await store.init();
  return store.useStore.getState();
}

const SERVER = { engine: { remote_url: "ws://192.168.1.20:8766/?token=abc" } };

describe("the app for phones and tablets", () => {
  beforeEach(() => {
    vi.resetModules();
    fake.autosave = null;
    fake.pending = null;
    fake.files = {};
    fake.links = {};
    fake.shared = [];
  });

  it("is told apart by the webview's user agent", () => {
    const ipad = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
    const android =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile";
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
    expect(isMobileDevice(android, 5)).toBe(true);
    expect(isMobileDevice(iphone, 5)).toBe(true);
    expect(isMobileDevice(ipad, 5)).toBe(true);
    // a Mac, a touch-screen Windows laptop and Linux
    expect(isMobileDevice(ipad, 0)).toBe(false);
    expect(isMobileDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/126.0", 10)).toBe(false);
    expect(isMobileDevice("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)", 0)).toBe(false);
  });

  it("asks for a KataGo server on its first start", async () => {
    const state = await start(null);
    expect(state.config.engine.backend).toBe("remote");
    expect(state.dialog).toBe("settings");
    expect(fake.started).toEqual([]);
  });

  it("connects to the server it knows, even if a desktop config says to run KataGo", async () => {
    const url = "ws://192.168.1.20:8766/?token=abc";
    const state = await start({ engine: { backend: "local", remote_url: url } });
    expect(state.config.engine.backend).toBe("remote");
    expect(state.dialog).toBeNull();
    expect(fake.started.map((s) => s.remote_url)).toEqual([url]);
  });

  it("opens the game record that another app starts it with", async () => {
    const uri = "content://com.android.providers.downloads.documents/document/msf%3A12";
    fake.files[uri] = { name: "final.sgf", contents: "(;SZ[9]PB[A]PW[B];B[ee];W[cc])" };
    fake.pending = uri;
    const state = await start(null);
    expect(state.game?.root.getProperty("PB")).toBe("A");
    expect(state.game?.sgfFilename).toBeNull();
    // also before a server is set
    expect(state.dialog).toBeNull();
  });

  it("opens what another app shares while it runs, each in a tab", async () => {
    await start(SERVER);
    const store = await import("../src/state/store");
    const state = () => store.useStore.getState();
    fake.files["content://mail/1"] = { name: "a.sgf", contents: "(;SZ[9]PB[Mail];B[ee])" };
    await store.openGamePath("content://mail/1");
    expect(state().game?.root.getProperty("PB")).toBe("Mail");
    // a text with a game record, a message with a link to one, and a link by itself
    await store.openGamePath(`data:text/plain,${encodeURIComponent("(;SZ[9]PB[李];B[ee]C[100%])")}`);
    expect(state().game?.root.getProperty("PB")).toBe("李");
    fake.links["https://online-go.com/api/v1/games/123/sgf"] = "(;SZ[9]PB[Ogs];B[ee])";
    await store.openGamePath(`data:text/plain,${encodeURIComponent("Look: https://online-go.com/game/123!")}`);
    expect(state().game?.root.getProperty("PB")).toBe("Ogs");
    fake.links["https://example.com/b.sgf"] = "(;SZ[9]PB[Link];B[ee])";
    await store.openGamePath("https://example.com/b.sgf");
    expect(state().game?.root.getProperty("PB")).toBe("Link");
    const tabs = state().tabs.length;
    expect(tabs).toBeGreaterThanOrEqual(4);

    // anything else is no game record
    await store.openGamePath("data:text/plain,hello%20there");
    expect(state().status).toMatchObject({
      message: "Not a game record, or a link to one: hello there",
      level: "error",
    });
    await store.openGamePath("content://gone");
    expect(state().status?.level).toBe("error");
    expect(state().tabs).toHaveLength(tabs);
  });

  it("offers the games of the last session next to the game record it starts with", async () => {
    fake.autosave = "(;SZ[9]PB[Unsaved];B[ee])";
    fake.files["content://mail/1"] = { name: "a.sgf", contents: "(;SZ[9]PB[Mail];B[ee])" };
    fake.pending = "content://mail/1";
    const state = await start(SERVER);
    expect(state.game?.root.getProperty("PB")).toBe("Mail");
    expect(state.dialog).toBe("recovery");
    const store = await import("../src/state/store");
    store.recoverAutosave();
    expect(store.useStore.getState().game?.root.getProperty("PB")).toBe("Unsaved");
    expect(store.useStore.getState().tabs.length).toBeGreaterThanOrEqual(2);
  });

  it("shares the game as a file, which does not save it", async () => {
    fake.files["content://mail/1"] = { name: "a.sgf", contents: "(;SZ[9]PB[A]PW[B];B[ee])" };
    fake.pending = "content://mail/1";
    await start(SERVER);
    const store = await import("../src/state/store");
    store.playAt([2, 2]);
    expect(store.useStore.getState().dirty).toBe(true);
    await store.shareGame();
    expect(fake.shared).toHaveLength(1);
    expect(fake.shared[0].name).toMatch(/A vs B .*\.sgf$/);
    expect(fake.shared[0].contents).toMatch(/;[BW]\[cg\]/);
    expect(store.useStore.getState().dirty).toBe(true);
  });
});
