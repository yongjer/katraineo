// Theme files (THEMES.md): reading and checking them, the themes folder and imported themes, and applying one.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pictureUrl } from "../src/core/picture";
import { isThemeColor, parseThemeFile, themeId } from "../src/core/themeFile";
import { BOARD_STYLES, STONE_MARKS, STONE_STYLES, TERRITORY_STYLES } from "../src/state/config";

const STYLES = { board: BOARD_STYLES, stones: STONE_STYLES, territory: TERRITORY_STYLES, stoneMarks: STONE_MARKS };

const fake = vi.hoisted(() => ({
  data: {} as Record<string, string>,
  folder: [] as { name: string; contents: string | null; error: string | null }[],
  zips: {} as Record<string, Uint8Array>,
  picked: null as { name: string; bytes: Uint8Array } | null,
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
    loadData: async (name: string) => fake.data[name] ?? null,
    saveData: async (name: string, contents: string) => void (fake.data[name] = contents),
    listThemeFiles: async () => ({
      folder: "/data/themes",
      files: fake.folder.map((f) => ({ ...f, path: `/data/themes/${f.name}` })),
    }),
    readThemeFile: async (path: string) => fake.zips[path],
    openThemeFile: async () => fake.picked,
  },
}));

/** The start of a PNG, which is all that is read of one here. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}
const url = pictureUrl;

const FOREST = readFileSync(join(__dirname, "../themes/forest.json"), "utf-8");

describe("a theme file", () => {
  it("names a theme and gives its colors, board and stones, and evaluation colors", () => {
    const { theme, warnings } = parseThemeFile(FOREST, "forest", STYLES);
    expect(warnings).toEqual([]);
    expect(theme.name).toBe("Forest");
    expect(theme.base).toBe("dark");
    expect(theme.board).toBe("wood");
    expect(theme.colors.bg).toMatch(/^#/);
    expect(theme.eval).toHaveLength(6);
  });

  it("leaves out what is not understood, or not a color, and keeps the rest", () => {
    const text = JSON.stringify({
      name: "  Mine  ",
      base: "sepia",
      board: "marble",
      stones: "flat",
      territory: "marks",
      stoneMarks: "some",
      colors: {
        bg: "#123",
        box: "rgb(10, 20, 30)",
        text: "hsl(200deg 10% 90% / 0.9)",
        muted: "url(https://example.com/x.png)",
        accent: "red; background: url(x)",
        danger: "tomato",
        "my-token": "#fff",
        score: 5,
      },
      eval: ["#000", "#111"],
      fonts: "Comic Sans",
    });
    const { theme, warnings } = parseThemeFile(text, "mine", STYLES);
    expect(theme).toEqual({
      name: "Mine",
      base: "dark",
      stones: "flat",
      territory: "marks",
      colors: { bg: "#123", box: "rgb(10, 20, 30)", text: "hsl(200deg 10% 90% / 0.9)" },
    });
    expect(warnings).toEqual([
      'base: "sepia" is not one of dark, light',
      'board: "marble" is not one of classic, wood, light, gray',
      'stoneMarks: "some" is not one of weak, all, none',
      'colors.muted: "url(https://example.com/x.png)" is not a color',
      'colors.accent: "red; background: url(x)" is not a color',
      'colors.danger: "tomato" is not a color',
      "colors.my-token: unknown",
      "colors.score: 5 is not a color",
      "eval: not a list of 6 colors",
      "fonts: unknown",
    ]);
  });

  it("is named after its file when it has no name", () => {
    expect(parseThemeFile("{}", "night", STYLES).theme).toEqual({ name: "night", base: "dark", colors: {} });
    expect(parseThemeFile('{"name": 3}', "night", STYLES).warnings).toEqual(["name: not a text"]);
  });

  it("is no theme when it is not a JSON object", () => {
    expect(() => parseThemeFile("{colors: }", "x", STYLES)).toThrow(/not JSON/);
    expect(() => parseThemeFile("[1, 2]", "x", STYLES)).toThrow("not a JSON object");
    expect(() => parseThemeFile("null", "x", STYLES)).toThrow("not a JSON object");
  });

  it("takes colors as hex, rgb() or hsl() only", () => {
    for (const good of [
      "#abc",
      "#abcd",
      "#a1b2c3",
      "#a1b2c3d4",
      "rgba(0,0,0,0.5)",
      "rgb(0 0 0 / 50%)",
      "hsl(0.5turn 10% 10%)",
    ])
      expect([good, isThemeColor(good)]).toEqual([good, true]);
    for (const bad of ["abc", "#ab", "#abcde", "red", "var(--bg)", "rgb(calc(1))", "url(x)", "", 7, null])
      expect([bad, isThemeColor(bad)]).toEqual([bad, false]);
  });

  it("has an id from its name", () => {
    expect(themeId("Forest")).toBe("forest");
    expect(themeId("  Night & Day 2 ")).toBe("night-day-2");
    expect(themeId("夜")).toBe("夜");
    expect(themeId("!!!")).toBe("theme");
  });
});

describe("the theme files", () => {
  beforeEach(() => {
    vi.resetModules();
    fake.data = {};
    fake.folder = [];
    fake.zips = {};
    fake.picked = null;
  });

  const picked = (name: string, text: string) => ({ name, bytes: strToU8(text) });

  const boot = async () => {
    const store = await import("../src/state/store");
    const themes = await import("../src/state/themes");
    const state = () => store.useStore.getState();
    const logged = (level: string) =>
      state()
        .logs.filter((l) => l.level === level)
        .map((l) => l.message);
    return { store, themes, state, logged };
  };

  it("come from the themes folder and from those imported, each name once", async () => {
    fake.folder = [
      { name: "forest.json", contents: FOREST, error: null },
      { name: "broken.json", contents: "{", error: null },
      { name: "huge.json", contents: null, error: "larger than 256 KB" },
      { name: "again.json", contents: JSON.stringify({ name: "FOREST" }), error: null },
      { name: "odd.json", contents: JSON.stringify({ colors: { bg: "blue" } }), error: null },
    ];
    fake.data["themes.json"] = JSON.stringify({
      katraineo: "themes",
      version: 1,
      themes: [{ id: "paper", file: "paper.json", contents: JSON.stringify({ name: "Paper", base: "light" }) }],
    });
    const { themes, state, logged } = await boot();
    await themes.loadThemes();
    expect(state().themes.folder).toBe("/data/themes");
    expect(state().themes.list.map((t) => [t.id, t.source, t.file])).toEqual([
      ["forest", "folder", "forest.json"],
      ["odd", "folder", "odd.json"],
      ["paper", "imported", "paper.json"],
    ]);
    expect(logged("error")).toEqual([
      expect.stringMatching(/^Theme broken\.json: not JSON/),
      "Theme huge.json: larger than 256 KB",
      'Theme again.json: there is a theme named "FOREST" already',
    ]);
    expect(logged("info")).toContain('Theme odd.json: colors.bg: "blue" is not a color');
  });

  it("can be imported, replacing an imported theme of the same name, and removed", async () => {
    fake.folder = [{ name: "forest.json", contents: FOREST, error: null }];
    const { themes, state } = await boot();
    await themes.loadThemes();
    fake.picked = picked("paper.json", JSON.stringify({ name: "Paper", base: "light" }));
    expect(await themes.importTheme()).toBe("paper");
    expect(state().status?.message).toBe("Imported the theme Paper.");
    fake.picked = picked("paper2.json", JSON.stringify({ name: "paper", colors: { bg: "#fff" } }));
    expect(await themes.importTheme()).toBe("paper");
    const stored = JSON.parse(fake.data["themes.json"]);
    expect(stored.themes.map((t: { file: string }) => t.file)).toEqual(["paper2.json"]);
    expect(themes.customTheme("custom:paper")?.colors).toEqual({ bg: "#fff" });
    // a name the folder has
    fake.picked = picked("f.json", JSON.stringify({ name: "Forest" }));
    expect(await themes.importTheme()).toBeNull();
    expect(state().status?.message).toBe("A theme in the themes folder is named Forest already.");
    // not a theme
    fake.picked = picked("notes.json", "hello");
    expect(await themes.importTheme()).toBeNull();
    expect(state().status?.message).toMatch(/^Cannot read the theme notes\.json: not JSON/);
    // cancelled
    fake.picked = null;
    expect(await themes.importTheme()).toBeNull();

    await themes.removeTheme("paper");
    expect(state().themes.list.map((t) => t.id)).toEqual(["forest"]);
    expect(JSON.parse(fake.data["themes.json"]).themes).toEqual([]);
  });

  it("can be a .zip with pictures, in the folder and imported", async () => {
    const zip = (theme: object) =>
      zipSync({ "x/theme.json": strToU8(JSON.stringify(theme)), "x/wood.png": png(40, 40) });
    fake.folder = [
      { name: "oak.zip", contents: null, error: null },
      { name: "empty.zip", contents: null, error: null },
    ];
    fake.zips["/data/themes/oak.zip"] = zip({ name: "Oak", images: { board: "wood.png" } });
    fake.zips["/data/themes/empty.zip"] = zipSync({ "readme.txt": strToU8("?") });
    const { themes, state, logged } = await boot();
    await themes.loadThemes();
    expect(themes.customTheme("custom:oak")?.images?.board).toMatch(/^data:image\/png;base64,/);
    expect(logged("error")).toEqual(["Theme empty.zip: no theme file (.json) in it"]);

    fake.picked = { name: "elm.zip", bytes: zip({ name: "Elm", images: { board: "wood.png", black: "b.png" } }) };
    expect(await themes.importTheme()).toBe("elm");
    expect(themes.customTheme("custom:elm")?.images).toEqual(themes.customTheme("custom:oak")?.images);
    expect(state().status?.message).toBe("Imported the theme Elm. Left out: 1 (see KataGo log).");
    expect(logged("info")).toContain("Theme elm.zip: images.black: b.png: not in the .zip");
  });

  it("show their pictures where those are chosen, and the classic look without", async () => {
    const images = { board: url(png(40, 40)), black: url(png(9, 9)), white: url(png(8, 8)) };
    fake.folder = [
      { name: "oak.json", contents: JSON.stringify({ name: "Oak", images, stoneSize: 1.1 }), error: null },
      { name: "plain.json", contents: "{}", error: null },
    ];
    const { themes, state } = await boot();
    await themes.loadThemes();
    const { appearanceOf, boardLook } = await import("../src/ui/theme");
    const look = (appearance: object) => boardLook(appearanceOf(appearance), state().themes.list);
    expect(look({ theme: "custom:oak", board: "theme", stones: "theme" })).toMatchObject({
      boardPicture: images.board,
      stonePictures: { B: images.black, W: images.white },
      stoneSize: 1.1,
    });
    expect(look({ theme: "custom:oak", board: "wood", stones: "flat" })).toMatchObject({
      board: "wood",
      stones: "flat",
      boardPicture: null,
      stonePictures: null,
    });
    for (const theme of ["custom:plain", "custom:gone", "dark"])
      expect(look({ theme, board: "theme", stones: "theme" })).toMatchObject({
        board: "classic",
        stones: "classic",
        boardPicture: null,
        stonePictures: null,
      });
  });

  it("apply their base, colors and evaluation colors when chosen", async () => {
    fake.folder = [{ name: "forest.json", contents: FOREST, error: null }];
    const { themes, store, state } = await boot();
    const { appearanceOf, evalPalette, themeStyle, EVAL_COLORS } = await import("../src/ui/theme");
    // kept in the settings before it is loaded
    expect(appearanceOf({ theme: "custom:forest" }).theme).toBe("custom:forest");
    expect(appearanceOf({ theme: "custom:" as never }).theme).toBe("dark");
    expect(themeStyle("custom:forest", [])).toEqual({ base: "dark", colors: {} });

    await themes.loadThemes();
    const forest = themes.customTheme("custom:forest")!;
    expect(themeStyle("custom:forest", state().themes.list)).toEqual({ base: "dark", colors: forest.colors });
    expect(themeStyle("light", state().themes.list)).toEqual({ base: "light", colors: {} });

    expect(evalPalette("theme:normal")).toEqual(EVAL_COLORS["theme:normal"]);
    store.updateConfig((c) => void (c.ui.appearance.theme = "custom:forest"));
    expect(evalPalette("theme:normal")).toEqual(forest.eval);
    // the colourblind palette stays what it is
    expect(evalPalette("theme:red-green-colourblind")).toEqual(EVAL_COLORS["theme:red-green-colourblind"]);
    // the settings' choice before it is applied
    expect(evalPalette("theme:normal", "dark")).toEqual(EVAL_COLORS["theme:normal"]);
  });
});
