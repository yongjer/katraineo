// Setting up KataGo's human-like model from where a human-like AI is chosen (src/state/humanModel.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  isDesktop: true,
  models: [] as { path: string; name: string; size: number }[],
  downloads: [] as string[],
  progress: null as ((p: object) => void) | null,
  restarts: 0,
}));

vi.mock("../src/state/platform", () => ({
  platform: {
    get isDesktop() {
      return fake.isDesktop;
    },
    saveConfig: async () => {},
    listModels: async () => fake.models,
    onDownloadProgress: async (cb: (p: object) => void) => {
      fake.progress = cb;
      return () => (fake.progress = null);
    },
    downloadModel: async (name: string, url: string) => {
      fake.downloads.push(url);
      fake.progress?.({ name, received: 50e6, total: 99e6, done: false });
      return "/data/models/b18c384nbt-humanv0.bin.gz";
    },
    cancelModelDownload: async () => {},
  },
}));

vi.mock("../src/state/engineState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/state/engineState")>()),
  getEngine: () => null,
  restartEngine: async () => void fake.restarts++,
}));

import { get, set } from "../src/state/appState";
import { HUMAN_MODEL, humanModelState, setUpHumanModel } from "../src/state/humanModel";
import { updateConfig } from "../src/state/store";

beforeEach(() => {
  fake.isDesktop = true;
  fake.models = [];
  fake.downloads = [];
  fake.restarts = 0;
  updateConfig((c) => {
    c.engine.humanlike_model = "";
    c.engine.backend = "local";
    c.engine.remote_url = "";
  });
  fake.restarts = 0;
});

describe("whether KataGo has the human-like model", () => {
  it("is missing only for the desktop app's own KataGo without one", () => {
    expect(humanModelState()).toBe("missing");
    updateConfig((c) => void (c.engine.humanlike_model = "/m/b18c384nbt-humanv0.bin.gz"));
    expect(humanModelState()).toBe("configured");
  });

  it("is unknown with a remote server, a custom command, or in the web version", () => {
    updateConfig((c) => {
      c.engine.backend = "remote";
      c.engine.remote_url = "ws://192.168.1.20:8766/";
    });
    expect(humanModelState()).toBe("unknown");
    updateConfig((c) => void (c.engine.backend = "custom"));
    expect(humanModelState()).toBe("unknown");
    updateConfig((c) => void (c.engine.backend = "local"));
    fake.isDesktop = false;
    expect(humanModelState()).toBe("unknown");
  });
});

describe("setting the human-like model up", () => {
  it("uses one already on this computer, without downloading", async () => {
    fake.models = [
      { path: "/data/models/kata1-b18c384nbt.bin.gz", name: "kata1-b18c384nbt.bin.gz", size: 1 },
      { path: "/home/u/.katrain/b18c384nbt-humanv0.bin.gz", name: "b18c384nbt-humanv0.bin.gz", size: 1 },
    ];
    await setUpHumanModel();
    expect(fake.downloads).toEqual([]);
    expect(get().config.engine.humanlike_model).toBe("/home/u/.katrain/b18c384nbt-humanv0.bin.gz");
    expect(fake.restarts).toBe(1);
    expect(get().status?.message).toMatch(/b18c384nbt-humanv0/);
    expect(humanModelState()).toBe("configured");
  });

  it("downloads KataGo's human-like model otherwise, with its progress, and restarts KataGo with it", async () => {
    const seen: unknown[] = [];
    const unsubscribe = (await import("../src/state/appState")).useStore.subscribe((s) => seen.push(s.humanModelSetup));
    await setUpHumanModel();
    unsubscribe();
    expect(fake.downloads).toEqual([HUMAN_MODEL.url]);
    expect(seen).toContainEqual({ received: 50e6, total: 99e6 });
    expect(get().humanModelSetup).toBeNull();
    expect(get().config.engine.humanlike_model).toBe("/data/models/b18c384nbt-humanv0.bin.gz");
    expect(fake.restarts).toBe(1);
  });

  it("says so when it fails, and leaves the settings alone", async () => {
    fake.models = [];
    const { platform } = await import("../src/state/platform");
    const download = vi.spyOn(platform, "downloadModel").mockRejectedValueOnce("HTTP 404");
    await setUpHumanModel();
    expect(get().status).toMatchObject({ level: "error" });
    expect(get().status?.message).toMatch(/HTTP 404/);
    expect(get().config.engine.humanlike_model).toBe("");
    expect(fake.restarts).toBe(0);
    download.mockRestore();
  });

  it("runs once at a time", async () => {
    set({ humanModelSetup: { received: 1, total: 2 } });
    await setUpHumanModel();
    expect(fake.downloads).toEqual([]);
    set({ humanModelSetup: null });
  });
});
