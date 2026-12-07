// The keyboard shortcuts of themes: in a theme file, KaTrain's KEY_ variables translated, and the keys of the theme
// chosen applied under the user's own.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/state/platform", () => ({
  platform: { saveConfig: async () => {} },
}));

import { translateKatrainKeys } from "../src/core/katrainKeys";
import { translateKatrainTheme } from "../src/core/katrainTheme";
import { parseThemeFile } from "../src/core/themeFile";
import { BOARD_STYLES, STONE_MARKS, STONE_STYLES, TERRITORY_STYLES } from "../src/state/config";
import { set } from "../src/state/appState";
import { updateConfig, useStore } from "../src/state/store";
import {
  ACTIONS,
  assignKeys,
  defaultBindings,
  handleKeyDown,
  resolveBindings,
  themeShortcuts,
} from "../src/ui/shortcuts";

const STYLES = { board: BOARD_STYLES, stones: STONE_STYLES, territory: TERRITORY_STYLES, stoneMarks: STONE_MARKS };
const IDS = ACTIONS.map((a) => a.id);

describe("a theme file with shortcuts", () => {
  const parse = (theme: object) => parseThemeFile(JSON.stringify(theme), "x", STYLES, IDS);

  it("gives actions keys", () => {
    const { theme, warnings } = parse({ shortcuts: { eval: "V", undo: ["J", " Mod+ArrowLeft "], pass: [] } });
    expect(warnings).toEqual([]);
    expect(theme.shortcuts).toEqual({ eval: ["V"], undo: ["J", "Mod+ArrowLeft"], pass: [] });
  });

  it("leaves out what is no action, or no key", () => {
    const { theme, warnings } = parse({ shortcuts: { fly: "F", eval: 3, hints: ["E", ""], policy: "R" } });
    expect(theme.shortcuts).toEqual({ policy: ["R"] });
    expect(warnings).toEqual([
      "shortcuts.fly: no such action",
      "shortcuts.eval: not a key or a list of them",
      "shortcuts.hints: not a key or a list of them",
    ]);
    expect(parse({ shortcuts: ["V"] }).warnings).toEqual(["shortcuts: not an object"]);
  });
});

describe("THEMES.md", () => {
  it("lists every action, with its default keys", () => {
    const doc = readFileSync(new URL("../THEMES.md", import.meta.url), "utf8");
    for (const a of ACTIONS) {
      const keys = a.defaults.map((k) => (k === "`" ? "`` ` ``" : `\`${k}\``)).join(", ") || "—";
      expect(doc).toContain(`| \`${a.id}\` |`);
      expect(doc).toMatch(
        new RegExp(`\\| \`${a.id}\` \\| [^|]+ \\| ${keys.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\|`),
      );
    }
  });
});

describe("KaTrain's keys", () => {
  it("are translated with what KaTrain does with Ctrl and Shift", () => {
    const { shortcuts, warnings } = translateKatrainKeys({
      KEY_NAV_PREV: ["left", "j"],
      KEY_SAVE_GAME: "w",
      KEY_ANALYSIS_CONTROLS_EVAL: "v",
      KEY_TOGGLE_CONTINUOUS_ANALYSIS: "f4",
      KEY_ZEN: ["~"],
    });
    expect(warnings).toEqual([]);
    expect(shortcuts).toEqual({
      undo: ["ArrowLeft", "J"],
      "undo-10": ["Shift+ArrowLeft", "Shift+J"],
      // KaTrain goes to the start with Ctrl and the keys back, and with its own key for it
      start: ["Mod+ArrowLeft", "Mod+J", "Home"],
      save: ["Mod+W"],
      eval: ["V"],
      ponder: ["F4"],
      focus: ["Shift+`"],
    });
  });

  it("change nothing when they are KaTrain's defaults", () => {
    const { shortcuts, warnings } = translateKatrainKeys({
      KEY_NAV_NEXT: ["right", "x"],
      KEY_PAUSE_TIMER: ["pause", "break", "f15"],
      KEY_TOGGLE_CONTINUOUS_ANALYSIS: "spacebar",
    });
    expect(shortcuts).toEqual({});
    expect(warnings).toEqual([]);
  });

  it("say what has no counterpart, or is no key", () => {
    const { shortcuts, warnings } = translateKatrainKeys({
      KEY_TEACHER_POPUP: "f6",
      KEY_PASS: ["numpad0", "kp_weird"],
      KEY_COPY: 3,
    });
    expect(shortcuts).toEqual({ pass: ["0"] });
    expect(warnings).toEqual([
      "KEY_TEACHER_POPUP: KaTrain's, with no counterpart here",
      'KEY_PASS: "kp_weird" is no key here',
      "KEY_COPY: cannot be used: 3",
    ]);
  });

  it("go into the theme with the rest of it", () => {
    const { json, warnings } = translateKatrainTheme({ KEY_INSERT_MODE: "j", TEXT_COLOR: [1, 1, 1, 1] }, "x");
    expect(json.shortcuts).toEqual({ insert: ["J"] });
    expect(warnings).toEqual([]);
    const { theme } = parseThemeFile(JSON.stringify({ KEY_SELECT_BOX: "f9" }), "theme-x", STYLES, IDS);
    expect(theme.shortcuts).toEqual({ region: ["F9"] });
  });
});

describe("the keys of the theme chosen", () => {
  it("replace the defaults of the actions it names, which take them from the others", () => {
    const bindings = defaultBindings({ eval: ["v"], fly: ["F"] });
    expect(bindings.get("eval")).toEqual(["V"]);
    expect(bindings.get("rotate")).toEqual([]);
    expect(bindings.get("hints")).toEqual(["E"]);
    expect(bindings.has("fly")).toBe(false);
  });

  it("give way to the user's own", () => {
    const bindings = resolveBindings({ rotate: ["V"] }, { eval: ["V", "W"] });
    expect(bindings.get("rotate")).toEqual(["V"]);
    expect(bindings.get("eval")).toEqual(["W"]);
  });

  it("are what the user's changes are kept against", () => {
    const theme = { eval: ["V"] };
    // giving rotate a new key: eval keeps the theme's, and only rotate is kept
    expect(assignKeys({}, "rotate", ["J"], theme).overrides).toEqual({ rotate: ["J"] });
    // resetting eval to the theme's keys forgets it
    expect(assignKeys({ eval: ["J"] }, "eval", ["V"], theme).overrides).toEqual({});
    // without the theme, eval's V is a change, and rotate lost it
    expect(assignKeys({}, "eval", ["V"]).overrides).toEqual({ eval: ["V"], rotate: [] });
  });

  it("run their actions", () => {
    const press = (code: string, k: string) => {
      let prevented = false;
      handleKeyDown({
        code,
        key: k,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        target: { closest: () => null },
        preventDefault: () => void (prevented = true),
      } as unknown as KeyboardEvent);
      return prevented;
    };
    updateConfig((c) => {
      c.shortcuts = {};
      c.ui.appearance.theme = "custom:keys";
    });
    set({
      themes: {
        list: [
          {
            id: "keys",
            name: "Keys",
            base: "dark",
            colors: {},
            source: "imported",
            file: "k.json",
            shortcuts: { coordinates: ["J"] },
          },
        ],
        folder: null,
      },
    });
    expect(themeShortcuts(useStore.getState())).toEqual({ coordinates: ["J"] });
    // a store selector: the same object while nothing changes, or React renders again and again
    expect(themeShortcuts(useStore.getState())).toBe(themeShortcuts(useStore.getState()));
    const before = useStore.getState().showCoords;
    expect(press("KeyK", "k")).toBe(false);
    expect(press("KeyJ", "j")).toBe(true);
    expect(useStore.getState().showCoords).toBe(!before);
    // the user's own key wins
    updateConfig((c) => void (c.shortcuts = { coordinates: ["L"] }));
    expect(press("KeyJ", "j")).toBe(false);
    updateConfig((c) => {
      c.shortcuts = {};
      c.ui.appearance.theme = "dark";
    });
    expect(press("KeyK", "k")).toBe(true);
    expect(useStore.getState().showCoords).toBe(before);
    expect(themeShortcuts(useStore.getState())).toBe(themeShortcuts(useStore.getState()));
  });
});
