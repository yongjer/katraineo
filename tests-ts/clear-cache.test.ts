// Clearing KataGo's cache when a new game starts (game/clear_cache), so that the AI does not replay the last game.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { EngineTransport } from "../src/core/engine";

type Handlers = Parameters<EngineTransport["setHandlers"]>[0];

const fake = vi.hoisted(() => {
  const t = {
    handlers: null as unknown as Parameters<EngineTransport["setHandlers"]>[0],
    sent: [] as string[],
    setHandlers(h: Handlers) {
      t.handlers = h;
    },
    async start() {
      return { ready: true };
    },
    async send(line: string) {
      t.sent.push(line);
    },
    async stop() {},
  };
  return t;
});

vi.mock("../src/state/platform", () => ({
  platform: {
    isDesktop: true,
    loadConfig: async () => JSON.stringify({ game: { clear_cache: true } }),
    saveConfig: async () => {},
    makeTransport: () => fake,
    transportKind: () => "fake",
    appVersion: async () => "0.0.0",
    checkForUpdate: async () => null,
  },
}));

import { init, requestNewGame, updateConfig, useStore } from "../src/state/store";

const clears = () => fake.sent.filter((line) => JSON.parse(line).action === "clear_cache");

describe("clearing KataGo's cache", () => {
  beforeAll(async () => {
    await init();
  });

  it("does not happen when the app starts", () => {
    expect(useStore.getState().config.game.clear_cache).toBe(true);
    expect(clears()).toEqual([]);
  });

  it("happens when a new game starts, before its analysis", () => {
    fake.sent.length = 0;
    requestNewGame({ size: "19", komi: 6.5, handicap: 0, rules: "japanese" });
    expect(clears()).toHaveLength(1);
    expect(JSON.parse(fake.sent[0]).action).toBe("clear_cache");
    // KataGo's answer is no query result
    const logs = useStore.getState().logs.length;
    fake.handlers.onStdout(JSON.stringify({ id: JSON.parse(clears()[0]).id, action: "clear_cache" }));
    expect(
      useStore
        .getState()
        .logs.slice(logs)
        .filter((l) => l.level === "error"),
    ).toEqual([]);
  });

  it("is off unless asked for", () => {
    updateConfig((c) => void (c.game.clear_cache = false));
    fake.sent.length = 0;
    requestNewGame({ size: "19", komi: 6.5, handicap: 0, rules: "japanese" });
    expect(clears()).toEqual([]);
  });
});
