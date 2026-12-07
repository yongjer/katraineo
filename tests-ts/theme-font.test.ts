// The font of themes: what a font is, themes with a font (by themselves and as a .zip), and KaTrain's DEFAULT_FONT.
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { translateKatrainTheme } from "../src/core/katrainTheme";
import { readThemeArchive } from "../src/core/themeArchive";
import { parseThemeFile } from "../src/core/themeFile";
import { MAX_FONT_BYTES, fontBytes, fontProblem, fontType, fontUrl } from "../src/core/themeFont";
import { BOARD_STYLES, STONE_MARKS, STONE_STYLES, TERRITORY_STYLES } from "../src/state/config";

const STYLES = { board: BOARD_STYLES, stones: STONE_STYLES, territory: TERRITORY_STYLES, stoneMarks: STONE_MARKS };

// the starts of font files, which is all that is read of them here
const font = (tag: string, length = 16) => {
  const bytes = new Uint8Array(length);
  bytes.set(strToU8(tag));
  return bytes;
};
const TTF = font("\0\x01\0\0");
const OTF = font("OTTO");

describe("a font", () => {
  it("is a TrueType, OpenType, WOFF or WOFF2 font by its contents", () => {
    expect(fontType(TTF)).toBe("font/ttf");
    expect(fontType(font("true"))).toBe("font/ttf");
    expect(fontType(OTF)).toBe("font/otf");
    expect(fontType(font("wOFF"))).toBe("font/woff");
    expect(fontType(font("wOF2"))).toBe("font/woff2");
    for (const other of ["", "OTTO", "ttcf------------", "<svg>-----------", "PK\x03\x04------------"])
      expect(fontType(strToU8(other))).toBeNull();
  });

  it("is not used when it is too large, or a collection", () => {
    expect(fontProblem(font("OTTO", MAX_FONT_BYTES))).toBeNull();
    expect(fontProblem(font("OTTO", MAX_FONT_BYTES + 1))).toBe("larger than 20 MB");
    expect(fontProblem(font("ttcf"))).toBe("a font collection (.ttc), not one font");
    expect(fontProblem(strToU8("hello, world"))).toBe("not a TrueType, OpenType, WOFF or WOFF2 font");
  });

  it("goes into a data: URL and back", () => {
    expect(fontUrl(OTF)).toMatch(/^data:font\/otf;base64,T1RUTw/);
    expect(fontBytes(fontUrl(TTF))).toEqual(TTF);
    for (const bad of ["https://example.com/a.ttf", "data:font/ttc;base64,AAAA", "data:text/css;base64,AAAA", ""])
      expect(fontBytes(bad)).toBeNull();
  });
});

describe("a theme file with a font", () => {
  const parse = (theme: object) => parseThemeFile(JSON.stringify(theme), "x", STYLES);

  it("has it in it", () => {
    const { theme, warnings } = parse({ font: fontUrl(OTF) });
    expect(warnings).toEqual([]);
    expect(theme.font).toBe(fontUrl(OTF));
  });

  it("leaves out what is no font", () => {
    for (const bad of ["Brush.ttf", 3, "data:font/ttf;base64,aGVsbG8gd29ybGQh"]) {
      const { theme, warnings } = parse({ font: bad });
      expect(theme.font).toBeUndefined();
      expect(warnings).toHaveLength(1);
    }
    expect(parse({ font: "Brush.ttf" }).warnings).toEqual(["font: not a font: files come in a .zip with the theme"]);
  });
});

describe("a theme with a font as a .zip", () => {
  const json = (value: unknown) => strToU8(JSON.stringify(value));
  const read = (files: Record<string, Uint8Array>) => {
    const { contents, warnings } = readThemeArchive(zipSync(files), "the-zip");
    const parsed = parseThemeFile(contents, "the-zip", STYLES);
    return { theme: parsed.theme, warnings: [...warnings, ...parsed.warnings] };
  };

  it("has the font it names in it", () => {
    const { theme, warnings } = read({
      "Ink/theme.json": json({ font: "fonts/Brush.OTF" }),
      "Ink/fonts/brush.otf": OTF,
    });
    expect(warnings).toEqual([]);
    expect(theme.font).toBe(fontUrl(OTF));
  });

  it("says what it could not use", () => {
    expect(read({ "a.json": json({ font: "gone.ttf" }) }).warnings).toEqual(["font: gone.ttf: not in the .zip"]);
    const bad = read({ "a.json": json({ font: "bad.woff" }), "bad.woff": strToU8("not a font at all") });
    expect(bad.theme.font).toBeUndefined();
    expect(bad.warnings).toEqual(["font: bad.woff: not a TrueType, OpenType, WOFF or WOFF2 font"]);
  });

  it("can be one of KaTrain's, with DEFAULT_FONT", () => {
    const { theme, warnings } = read({ "theme-ink.json": json({ DEFAULT_FONT: "Brush.ttf" }), "Brush.ttf": TTF });
    expect(warnings).toEqual([]);
    expect(theme).toEqual({ name: "ink", base: "dark", colors: {}, font: fontUrl(TTF) });
  });
});

describe("KaTrain's DEFAULT_FONT", () => {
  it("is translated unless it is KaTrain's own", () => {
    expect(translateKatrainTheme({ DEFAULT_FONT: "Brush.ttf" }, "x").json.font).toBe("Brush.ttf");
    const own = translateKatrainTheme({ DEFAULT_FONT: "NotoSansCJKsc-Regular.otf" }, "x");
    expect(own.json.font).toBeUndefined();
    expect(own.warnings).toEqual([]);
    expect(translateKatrainTheme({ DEFAULT_FONT: 12 }, "x").warnings).toEqual(["DEFAULT_FONT: cannot be used: 12"]);
  });
});
