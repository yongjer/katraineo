// Estimating the rank the game on screen was played at, from the Human tab (src/state/rank.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { GameNode } from "../src/core/gameNode";
import { fakeEngine } from "./fakeEngine";

const fake = vi.hoisted(() => ({ engine: null as unknown }));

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
    loadData: async () => null,
    saveData: async () => {},
  },
}));

vi.mock("../src/state/engineState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/state/engineState")>()),
  getEngine: () => fake.engine,
}));

async function boot(withModel: boolean) {
  vi.resetModules();
  const { rankValue } = await import("../src/core/rankEstimate");
  // Black's moves are likeliest for players of 1d, White's for 8k
  const humanPolicy = (node: GameNode, profile: string) => {
    const next = node.children[0].move!;
    const target = rankValue(next.player === "B" ? "1d" : "8k");
    const share = 0.5 * Math.exp(-((rankValue(profile.slice(5)) - target) ** 2) / 18);
    const policy = new Array<number>(19 * 19 + 1).fill((1 - share) / 361);
    policy[(18 - next.coords![1]) * 19 + next.coords![0]] = share;
    return policy;
  };
  const engine = fakeEngine({ humanPolicy });
  const human = engine.engine;
  // the queries of the human-like model are answered; the analysis of the game on screen is left waiting
  fake.engine = {
    isAlive: true,
    state: "ready",
    lastError: null,
    requestAnalysis: (node: GameNode, req: { extraSettings?: { humanSLProfile?: string } }) => {
      if (req.extraSettings?.humanSLProfile) human.requestAnalysis(node, req as never);
    },
    pendingNodes: () => human.pendingNodes(),
    forgetGame: (root: GameNode) => human.forgetGame(root),
    focusGame() {},
    stopPondering() {},
    terminateQueries() {},
  };
  const i18n = await import("../src/core/i18n");
  const english = i18n.parsePo(readFileSync(join(__dirname, "../src/i18n/en.po"), "utf-8"));
  const store = await import("../src/state/store");
  await store.init();
  i18n.setCatalogs(english, english);
  if (withModel)
    store.useStore.setState((s) => ({
      config: { ...s.config, engine: { ...s.config.engine, humanlike_model: "h.bin.gz" } },
    }));
  store.loadGameFromString(readFileSync(join(__dirname, "data/panda1.sgf"), "utf-8"), "panda1.sgf", null);
  return { store, engine, state: () => store.useStore.getState() };
}

describe("estimating the rank of the game on screen", () => {
  it("asks the human-like model about every position, then shows the rank of each player", async () => {
    const { store, state, engine } = await boot(true);
    const game = state().game!;
    const run = store.estimateRanks();
    expect(store.rankRunOf(game)?.running).toBe(true);
    await run;
    const result = store.rankRunOf(game)!;
    expect(result).toMatchObject({ running: false, error: null });
    expect(result.progress[0]).toBe(result.progress[1]);
    const { rankValue } = await import("../src/core/rankEstimate");
    expect(result.result!.B.game!.rank).toBeCloseTo(rankValue("1d"), 0);
    expect(result.result!.W.game!.rank).toBeCloseTo(rankValue("8k"), 0);
    // another game has its own estimate
    store.newTab();
    expect(store.rankRunOf(state().game)).toBeUndefined();
    store.switchTab(state().tabs[0].id);
    expect(store.rankRunOf(state().game)).toBe(result);
    // asked again, the policies the positions have are not asked for again
    const asked = engine.humanQueries.length;
    await store.estimateRanks();
    expect(engine.humanQueries).toHaveLength(asked);
  });

  it("needs the human-like model", async () => {
    const { store, state, engine } = await boot(false);
    await store.estimateRanks();
    expect(store.rankRunOf(state().game)).toBeUndefined();
    expect(state().status?.message).toMatch(/human-like model/);
    expect(engine.humanQueries).toEqual([]);
  });
});
