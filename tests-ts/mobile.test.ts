// The app for phones and tablets: telling it from the desktop app, and starting it with a KataGo server only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isMobileDevice } from "../src/state/platform";

const fake = vi.hoisted(() => ({ config: null as string | null, started: [] as { remote_url?: string }[] }));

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

describe("the app for phones and tablets", () => {
  beforeEach(() => vi.resetModules());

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
});
