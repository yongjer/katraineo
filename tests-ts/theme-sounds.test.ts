// The sounds of themes: what a sound is, themes with sounds (by themselves and as a .zip), KaTrain's sounds translated,
// and the sound the app plays.
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translateKatrainTheme } from "../src/core/katrainTheme";
import { readThemeArchive } from "../src/core/themeArchive";
import { parseThemeFile } from "../src/core/themeFile";
import { MAX_SOUND_BYTES, soundBytes, soundProblem, soundType, soundUrl } from "../src/core/themeSound";
import { set } from "../src/state/appState";
import { BOARD_STYLES, STONE_MARKS, STONE_STYLES, TERRITORY_STYLES } from "../src/state/config";
import { soundFor } from "../src/ui/sounds";

const STYLES = { board: BOARD_STYLES, stones: STONE_STYLES, territory: TERRITORY_STYLES, stoneMarks: STONE_MARKS };

// the starts of sound files, which is all that is read of them here
function wav(length = 44): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(strToU8("RIFF"), 0);
  bytes.set(strToU8("WAVEfmt "), 8);
  return bytes;
}
const OGG = strToU8("OggS\0\x02\0\0\0\0\0\0\0\0");
const MP3 = strToU8("ID3\x04\0\0\0\0\0\0");
const MP3_FRAME = Uint8Array.from([0xff, 0xfb, 0x90, 0x64, 0, 0]);

describe("a sound", () => {
  it("is a WAV, MP3 or Ogg by its contents", () => {
    expect(soundType(wav())).toBe("audio/wav");
    expect(soundType(OGG)).toBe("audio/ogg");
    expect(soundType(MP3)).toBe("audio/mpeg");
    expect(soundType(MP3_FRAME)).toBe("audio/mpeg");
    for (const other of ["", "RIFF----AVI ", "fLaC", "<html>", "\x89PNG\r\n\x1a\n"])
      expect(soundType(strToU8(other))).toBeNull();
    // the sync bits without a layer are no MPEG audio
    expect(soundType(Uint8Array.from([0xff, 0xe0, 0, 0]))).toBeNull();
  });

  it("is not used when it is too large", () => {
    expect(soundProblem(wav(MAX_SOUND_BYTES))).toBeNull();
    expect(soundProblem(wav(MAX_SOUND_BYTES + 1))).toBe("larger than 2 MB");
    expect(soundProblem(strToU8("hello"))).toBe("not a WAV, MP3 or Ogg sound");
  });

  it("goes into a data: URL and back", () => {
    expect(soundUrl(wav())).toMatch(/^data:audio\/wav;base64,UklGR/);
    expect(soundBytes(soundUrl(OGG))).toEqual(OGG);
    for (const bad of ["https://example.com/a.wav", "data:audio/flac;base64,AAAA", "data:image/png;base64,AAAA", ""])
      expect(soundBytes(bad)).toBeNull();
  });
});

describe("a theme file with sounds", () => {
  const parse = (theme: object) => parseThemeFile(JSON.stringify(theme), "x", STYLES);

  it("has them in it, or names the app's own, or is silent", () => {
    const sounds = { stone: [soundUrl(wav()), "stone3.wav"], capture: soundUrl(MP3), mistake: [] };
    const { theme, warnings } = parse({ sounds });
    expect(warnings).toEqual([]);
    expect(theme.sounds).toEqual({ ...sounds, capture: [soundUrl(MP3)] });
  });

  it("leaves out what is no sound, and an event whose sounds all are", () => {
    const { theme, warnings } = parse({
      sounds: {
        stone: ["click.wav", soundUrl(OGG), "data:audio/wav;base64,aGVsbG8="],
        capture: ["gone.wav"],
        countdown: 3,
        win: [],
      },
    });
    expect(theme.sounds).toEqual({ stone: [soundUrl(OGG)] });
    expect(warnings).toEqual([
      "sounds.stone: click.wav: not a sound: files come in a .zip with the theme",
      "sounds.stone: data:audio/wav;base64,aGVsbG8=: not a WAV, MP3 or Ogg sound",
      "sounds.capture: gone.wav: not a sound: files come in a .zip with the theme",
      "sounds.countdown: not a sound or a list of them",
      "sounds.win: unknown",
    ]);
    expect(parse({ sounds: "loud" }).warnings).toEqual(["sounds: not an object"]);
  });

  it("uses at most ten sounds for an event", () => {
    const { theme, warnings } = parse({ sounds: { stone: Array(12).fill("stone1.wav") } });
    expect(theme.sounds?.stone).toHaveLength(10);
    expect(warnings).toEqual(["sounds.stone: only the first 10 are used"]);
  });
});

describe("a theme with sounds as a .zip", () => {
  const json = (value: unknown) => strToU8(JSON.stringify(value));
  const read = (files: Record<string, Uint8Array>) => {
    const { contents, warnings } = readThemeArchive(zipSync(files), "the-zip");
    const parsed = parseThemeFile(contents, "the-zip", STYLES);
    return { theme: parsed.theme, warnings: [...warnings, ...parsed.warnings] };
  };

  it("has the sounds it names in it, wherever in the .zip they are", () => {
    const { theme, warnings } = read({
      "Rain/theme.json": json({ name: "Rain", sounds: { stone: ["sounds/Drop.WAV", "stone2.wav"], capture: "c.mp3" } }),
      "Rain/sounds/drop.wav": wav(),
      "Rain/c.mp3": MP3,
      // a file with the name of one of the app's sounds replaces it only in KaTrain's themes
      "Rain/capturing.wav": wav(50),
    });
    expect(warnings).toEqual([]);
    expect(theme.sounds).toEqual({ stone: [soundUrl(wav()), "stone2.wav"], capture: [soundUrl(MP3)] });
  });

  it("says what it could not use", () => {
    const { theme, warnings } = read({
      "a.json": json({ sounds: { stone: ["gone.wav", "bad.ogg"], capture: ["huge.wav"] } }),
      "bad.ogg": strToU8("not a sound"),
      "huge.wav": wav(MAX_SOUND_BYTES + 1),
    });
    expect(theme.sounds).toBeUndefined();
    expect(warnings).toEqual([
      "huge.wav: too large, or too many files",
      "sounds.stone: gone.wav: not in the .zip",
      "sounds.stone: bad.ogg: not a WAV, MP3 or Ogg sound",
      "sounds.capture: huge.wav: not in the .zip",
    ]);
  });

  it("can be one of KaTrain's, whose files with the names of its sounds replace them", () => {
    const theme = { MISTAKE_SOUNDS: ["jeff.wav", "what.wav"], COUNTDOWN_SOUND: "beep.ogg", TEXT_COLOR: [1, 1, 1, 1] };
    const { theme: read1, warnings } = read({
      "theme-loud.json": json(theme),
      "jeff.wav": wav(),
      "what.wav": wav(46),
      "beep.ogg": OGG,
      "stone2.wav": wav(48),
      "boing.wav": wav(50),
    });
    expect(warnings).toEqual([]);
    expect(read1.sounds).toEqual({
      mistake: [soundUrl(wav()), soundUrl(wav(46))],
      countdown: [soundUrl(OGG)],
      // the stones that are not in the .zip stay the app's
      stone: ["stone1.wav", soundUrl(wav(48)), "stone3.wav", "stone4.wav", "stone5.wav"],
      // (KaTrain plays boing.wav when the minimum time has passed; it is the app's sound for a mistake too, but the
      // theme has its own for that)
      minimumTime: [soundUrl(wav(50))],
    });
    // without any of the files: only the colors
    const bare = read({ "theme-loud.json": json(theme) });
    expect(bare.theme.sounds).toBeUndefined();
    expect(bare.warnings).toEqual([
      "sounds.mistake: jeff.wav: not in the .zip",
      "sounds.mistake: what.wav: not in the .zip",
      "sounds.countdown: beep.ogg: not in the .zip",
    ]);
  });
});

describe("KaTrain's sounds", () => {
  it("are translated when they are not KaTrain's own", () => {
    const { json, warnings } = translateKatrainTheme(
      {
        STONE_SOUNDS: [1, 2, 3, 4, 5].map((i) => `stone${i}.wav`),
        CAPTURING_SOUND: "capturing.wav",
        COUNTDOWN_SOUND: "tick.wav",
        MINIMUM_TIME_PASSED_SOUND: ["a.wav"],
        MISTAKE_SOUNDS: [],
      },
      "x",
    );
    expect(json.sounds).toEqual({ countdown: ["tick.wav"], minimumTime: ["a.wav"] });
    expect(warnings).toEqual([]);
    expect(translateKatrainTheme({ STONE_SOUNDS: [3], CAPTURING_SOUND: "" }, "x").warnings).toHaveLength(2);
  });

  it("come in a .zip, unless they are the app's own", () => {
    const { theme, warnings } = parseThemeFile(
      JSON.stringify({ MISTAKE_SOUNDS: ["jeff.wav"], CAPTURING_SOUND: "stone1.wav" }),
      "theme-x",
      STYLES,
    );
    expect(theme.sounds).toEqual({ capture: ["stone1.wav"] });
    expect(warnings).toEqual(["sounds.mistake: jeff.wav: not a sound: files come in a .zip with the theme"]);
  });
});

describe("the sound played", () => {
  afterEach(() => vi.restoreAllMocks());
  const choose = (sounds: object | undefined) =>
    set((s) => ({
      config: { ...s.config, ui: { ...s.config.ui, appearance: { ...s.config.ui.appearance, theme: "custom:t" } } },
      themes: {
        list: [{ id: "t", name: "T", base: "dark", colors: {}, source: "imported", file: "t.json", sounds }],
        folder: null,
      },
    }));

  it("is the theme's, else the app's", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    choose({ stone: [soundUrl(wav())], mistake: [], capture: ["stone2.wav"] });
    expect(soundFor("stone")).toBe(soundUrl(wav()));
    expect(soundFor("mistake")).toBeNull();
    expect(soundFor("capture")).toMatch(/stone2/);
    expect(soundFor("countdown")).toMatch(/countdownbeep/);
    choose(undefined);
    expect(soundFor("stone")).toMatch(/stone5/);
    expect(soundFor("mistake")).toMatch(/boing/);
  });
});
