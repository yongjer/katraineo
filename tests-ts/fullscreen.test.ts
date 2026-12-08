// Full screen (src/state/uiState.ts toggleFullscreen), from the menu or F11.
import { describe, expect, it, vi } from "vitest";

const screen = vi.hoisted(() => ({ on: false, fail: false, calls: [] as boolean[] }));
vi.mock("../src/state/platform", () => ({
  platform: {
    saveConfig: async () => {},
    fullscreen: {
      isOn: async () => screen.on,
      async set(on: boolean) {
        screen.calls.push(on);
        if (screen.fail) throw new Error("not allowed");
        screen.on = on;
      },
    },
  },
}));

import { get } from "../src/state/appState";
import { toggleFullscreen } from "../src/state/store";
import { ACTIONS } from "../src/ui/shortcuts";

describe("full screen", () => {
  it("turns on and off", async () => {
    await toggleFullscreen();
    expect(screen.on).toBe(true);
    await toggleFullscreen();
    expect(screen.on).toBe(false);
    expect(screen.calls).toEqual([true, false]);
  });

  it("says so when it cannot", async () => {
    screen.fail = true;
    await toggleFullscreen();
    expect(get().status).toMatchObject({ level: "error" });
    expect(get().status?.message).toMatch(/not allowed/);
  });

  it("is F11, a view shortcut", () => {
    expect(ACTIONS.find((a) => a.id === "fullscreen")).toMatchObject({ group: "view", defaults: ["F11"] });
  });

  it("does nothing where the platform cannot (phones and tablets)", async () => {
    const { platform } = await import("../src/state/platform");
    const saved = platform.fullscreen;
    (platform as { fullscreen?: unknown }).fullscreen = undefined;
    await expect(toggleFullscreen()).resolves.toBeUndefined();
    (platform as { fullscreen?: unknown }).fullscreen = saved;
  });
});
