// The pictures of themes: what a picture is, themes as a .zip, and KaTrain's themes translated.
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { translateKatrainTheme } from "../src/core/katrainTheme";
import { MAX_PICTURE_BYTES, pictureBytes, pictureInfo, pictureProblem, pictureUrl } from "../src/core/picture";
import { isArchive, readThemeArchive } from "../src/core/themeArchive";
import { parseThemeFile } from "../src/core/themeFile";
import { BOARD_STYLES, STONE_MARKS, STONE_STYLES, TERRITORY_STYLES } from "../src/state/config";

const STYLES = { board: BOARD_STYLES, stones: STONE_STYLES, territory: TERRITORY_STYLES, stoneMarks: STONE_MARKS };

// the starts of pictures, which is all that is read of them here
function png(width: number, height: number, length = 24): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}
function webp(kind: string, at: number, data: number[]): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set(strToU8("RIFF"), 0);
  bytes.set(strToU8(`WEBP${kind}`), 8);
  bytes.set(data, at);
  return bytes;
}
// an APP0 segment, a fill byte, and the start of the frame: 300 high and 400 wide
const JPEG = Uint8Array.from(
  [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xff, 0xc2, 0, 11, 8].concat(
    [300 >> 8, 300 & 255, 400 >> 8, 400 & 255, 1, 1, 0x11, 0], //
  ),
);

describe("a picture", () => {
  it("is a PNG, JPEG or WebP by its contents", () => {
    expect(pictureInfo(png(640, 480))).toEqual({ type: "image/png", width: 640, height: 480 });
    expect(pictureInfo(JPEG)).toEqual({ type: "image/jpeg", width: 400, height: 300 });
    const size = { type: "image/webp", width: 400, height: 300 };
    expect(pictureInfo(webp("VP8X", 24, [399 & 255, 399 >> 8, 0, 299 & 255, 299 >> 8, 0]))).toEqual(size);
    expect(pictureInfo(webp("VP8 ", 26, [400 & 255, 400 >> 8, 300 & 255, 300 >> 8]))).toEqual(size);
    const bits = 399 | (299 << 14);
    expect(pictureInfo(webp("VP8L", 21, [bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, bits >>> 24]))).toEqual(
      size,
    );
    for (const other of ["", "<svg xmlns='http://www.w3.org/2000/svg'/>", "GIF89a--------------------------"])
      expect(pictureInfo(strToU8(other))).toBeNull();
    // cut off, or a segment that says it has no length: neither read past the end nor forever
    expect(pictureInfo(JPEG.subarray(0, 12))).toBeNull();
    expect(pictureInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  it("is not used when it is too large", () => {
    expect(pictureProblem(png(4096, 4096))).toBeNull();
    expect(pictureProblem(png(4097, 10))).toBe("4097×10 pixels, more than 4096");
    expect(pictureProblem(png(0, 10))).toBe("an empty picture");
    expect(pictureProblem(png(10, 10, MAX_PICTURE_BYTES + 1))).toBe("larger than 8 MB");
    expect(pictureProblem(strToU8("hello"))).toBe("not a PNG, JPEG or WebP picture");
  });

  it("goes into a data: URL and back", () => {
    const bytes = png(10, 10, 100_000);
    bytes[99_999] = 200;
    expect(pictureUrl(bytes)).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    expect(pictureBytes(pictureUrl(bytes))).toEqual(bytes);
    for (const bad of ["https://example.com/a.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png,x", ""])
      expect(pictureBytes(bad)).toBeNull();
  });
});

describe("a theme file with pictures", () => {
  const parse = (theme: object) => parseThemeFile(JSON.stringify(theme), "x", STYLES);

  it("has them in it, and the size of the stones", () => {
    const images = { board: pictureUrl(png(9, 9)), black: pictureUrl(JPEG), white: pictureUrl(png(5, 5)) };
    const { theme, warnings } = parse({ images, stoneSize: 1.05 });
    expect(warnings).toEqual([]);
    expect(theme.images).toEqual(images);
    expect(theme.stoneSize).toBe(1.05);
  });

  it("leaves out what is no picture, and one stone without the other", () => {
    const { theme, warnings } = parse({
      images: {
        board: "https://example.com/board.png",
        black: pictureUrl(png(5, 5)),
        white: pictureUrl(png(5000, 5)),
        cat: pictureUrl(png(5, 5)),
      },
      stoneSize: 3,
    });
    expect(theme.images).toBeUndefined();
    expect(theme.stoneSize).toBeUndefined();
    expect(warnings).toEqual([
      "images.board: not a picture: files come in a .zip with the theme",
      "images.white: 5000×5 pixels, more than 4096",
      "images.cat: unknown",
      "images.white: missing, so the other stones' picture is not used",
      "stoneSize: 3 is not a number from 0.5 to 1.5",
    ]);
    expect(parse({ images: "board.png" }).warnings).toEqual(["images: not an object"]);
  });
});

describe("a theme as a .zip", () => {
  const json = (value: unknown) => strToU8(JSON.stringify(value));
  const read = (files: Record<string, Uint8Array>) => {
    const zip = zipSync(files);
    expect(isArchive(zip)).toBe(true);
    const { contents, warnings } = readThemeArchive(zip, "the-zip");
    const parsed = parseThemeFile(contents, "the-zip", STYLES);
    return { theme: parsed.theme, warnings: [...warnings, ...parsed.warnings] };
  };

  it("gives the theme with its pictures in it, wherever in the .zip they are", () => {
    const { theme, warnings } = read({
      "Oak/theme.json": json({ name: "Oak", images: { board: "pictures/Board.PNG", black: "b.jpg", white: "w.png" } }),
      "Oak/pictures/board.png": png(9, 9),
      "Oak/b.jpg": JPEG,
      "Oak/w.png": png(5, 5),
      "Oak/readme.txt": strToU8("hello"),
      // what a Mac adds
      "__MACOSX/Oak/._theme.json": strToU8("binary"),
      "__MACOSX/Oak/._w.png": strToU8("binary"),
    });
    expect(warnings).toEqual([]);
    expect(theme.name).toBe("Oak");
    expect(theme.images).toEqual({
      board: pictureUrl(png(9, 9)),
      black: pictureUrl(JPEG),
      white: pictureUrl(png(5, 5)),
    });
  });

  it("says what it could not use", () => {
    const { theme, warnings } = read({
      "a.json": json({ images: { board: "gone.png", black: "b.png", white: "w.png" } }),
      "b.json": json({}),
      "c.json": strToU8("{"),
      "b.png": strToU8("no picture"),
      "w.png": png(5, 5),
      "huge.png": new Uint8Array(MAX_PICTURE_BYTES + 1),
    });
    // without a name of its own, it has the .zip's
    expect(theme).toEqual({ name: "the-zip", base: "dark", colors: {} });
    expect(warnings).toEqual([
      "huge.png: too large, or too many files",
      "c.json: not JSON",
      "only the theme a was read, and not the others in it",
      "images.board: gone.png: not in the .zip",
      "images.black: b.png: not a PNG, JPEG or WebP picture",
      "images.black: missing, so the other stones' picture is not used",
    ]);
  });

  it("is not unpacked beyond its limits", () => {
    // 60 pictures of 2 MB that pack to almost nothing: at most 48 MB is unpacked
    const files: Record<string, Uint8Array> = { "a.json": json({ images: { board: "59.png" } }) };
    for (let i = 10; i < 70; i++) files[`${i}.png`] = png(9, 9, 2 << 20);
    const { theme, warnings } = read(files);
    expect(theme.images).toBeUndefined();
    expect(warnings.filter((w) => w.endsWith("too large, or too many files")).length).toBeGreaterThan(30);
  });

  it("is none without a theme file, or when it is damaged", () => {
    expect(() => readThemeArchive(zipSync({ "a.png": png(5, 5) }), "x")).toThrow("no theme file (.json) in it");
    expect(() => readThemeArchive(strToU8("PK\x03\x04 and no more"), "x")).toThrow(/^not a \.zip that can be read/);
  });

  it("can be one of KaTrain's, with the pictures that have the names of its own", () => {
    const theme = {
      BACKGROUND_COLOR: [0, 0.5, 1, 1],
      BOARD_TEXTURE: "wood.png",
      STONE_SIZE: 0.5,
      GHOST_ALPHA: 0.6,
    };
    const files = { "theme-x.json": json(theme), "wood.png": png(9, 9), "board.png": png(1, 1) };
    const stones = { "B_stone.png": png(5, 5), "W_stone.png": png(6, 6) };
    const read1 = read({ ...files, ...stones });
    expect(read1.theme).toEqual({
      name: "x",
      base: "dark",
      colors: { bg: "#0080ff" },
      stoneSize: 1,
      images: { board: pictureUrl(png(9, 9)), black: pictureUrl(png(5, 5)), white: pictureUrl(png(6, 6)) },
    });
    expect(read1.warnings).toEqual(["GHOST_ALPHA: KaTrain's, with no counterpart here"]);
    // without those, the stones are KaTrain's own, which are not here
    expect(read(files).theme.images).toEqual({ board: pictureUrl(png(9, 9)) });
    expect(read(files).warnings).toEqual(read1.warnings);
    // named, but missing
    expect(read({ "theme-x.json": json(theme) }).warnings).toContain("images.board: wood.png: not in the .zip");
  });

  it("is refused when nothing of a KaTrain theme can be used here", () => {
    // a sound that is no sound
    const sounds = zipSync({ "theme-sounds.json": json({ STONE_SOUNDS: ["a.wav"] }), "a.wav": strToU8("RIFF") });
    expect(() => readThemeArchive(sounds, "x")).toThrow("none of this KaTrain theme can be used here");
    const other = zipSync({ "theme-other.json": json({ GHOST_ALPHA: 0.6 }) });
    expect(() => readThemeArchive(other, "x")).toThrow("none of this KaTrain theme can be used here");
  });
});

describe("a theme file of KaTrain's", () => {
  const eval6 = [0, 1, 2, 3, 4, 5].map((i) => [i / 5, 0, 0, 1]);

  it("is translated as far as there is a counterpart", () => {
    const { theme, warnings } = parseThemeFile(
      JSON.stringify({
        TEXT_COLOR: [1, 1, 1, 0.5],
        APPROX_BOARD_COLOR: [0.95, 0.75, 0.47, 1],
        EVAL_COLORS: { "theme:normal": eval6, "theme:red-green-colourblind": eval6 },
        TERRITORY_DISPLAY: "blocks",
        STONE_MARKS: "all",
        LINE_COLOR: "black",
        BOARD_TEXTURE: "wood.png",
      }),
      "theme-mine",
      STYLES,
    );
    expect(theme).toEqual({
      name: "mine",
      base: "dark",
      territory: "blocks",
      stoneMarks: "all",
      colors: { text: "#ffffff80", board: "#f2bf78", "board-approx": "#f2bf78" },
      eval: ["#000000", "#330000", "#660000", "#990000", "#cc0000", "#ff0000"],
    });
    expect(warnings).toEqual([
      'LINE_COLOR: cannot be used: "black"',
      "wood.png: pictures come in a .zip with the theme",
    ]);
  });

  it("takes nothing that has the wrong form", () => {
    const { json, warnings } = translateKatrainTheme(
      {
        TEXT_COLOR: [1, 2, 3],
        BACKGROUND_COLOR: [1, 1],
        EVAL_COLORS: null,
        STONE_TEXTURE: null,
        BOARD_TEXTURE: "",
        STONE_SIZE: "big",
      },
      "x",
    );
    expect(json).toEqual({ name: "x", images: { board: "board.png", black: "B_stone.png", white: "W_stone.png" } });
    expect(warnings).toHaveLength(7);
  });
});
