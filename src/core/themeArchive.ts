// A theme as a .zip: its theme file and the pictures, sounds and font it uses, made for Katraineo or for KaTrain. Read
// into one theme file with those in it (as data: URLs), which is what the app keeps. Only the files that can be a theme's are
// unpacked, up to a limit; none is written anywhere, and their folders in the archive do not matter.

import { strFromU8, unzipSync } from "fflate";
import { isKatrainTheme, translateKatrainTheme } from "./katrainTheme";
import { MAX_PICTURE_BYTES, pictureProblem, pictureUrl } from "./picture";
import { THEME_IMAGES } from "./themeFile";
import { MAX_FONT_BYTES, fontProblem, fontUrl } from "./themeFont";
import { APP_SOUNDS, APP_SOUND_FILES, MAX_SOUND_BYTES, SOUND_EVENTS, readSounds } from "./themeSound";

/** The most that is unpacked of an archive: its files, each one, and all of them together. */
const MAX_FILES = 50;
const MAX_JSON_BYTES = 256 << 10;
const MAX_BYTES = 48 << 20;

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether `bytes` are a .zip, whatever the name of the file. */
export const isArchive = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

/**
 * The theme file in an archive, with its pictures in it, and what was left out. Throws when there is none, or when
 * none of it can be used here.
 */
export function readThemeArchive(bytes: Uint8Array, name: string): { contents: string; warnings: string[] } {
  const warnings: string[] = [];
  let count = 0;
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter(file) {
        const base = baseName(file.name);
        // (a Mac adds files of the same names, starting with "._", for what its file system knows of them)
        if (!/\.(json|png|jpe?g|webp|wav|mp3|ogg|ttf|otf|woff2?)$/i.test(base) || base.startsWith(".")) return false;
        const limit = /\.json$/i.test(base)
          ? MAX_JSON_BYTES
          : /\.(wav|mp3|ogg)$/i.test(base)
            ? MAX_SOUND_BYTES
            : /\.(ttf|otf|woff2?)$/i.test(base)
              ? MAX_FONT_BYTES
              : MAX_PICTURE_BYTES;
        if (file.originalSize > limit || ++count > MAX_FILES || (total += file.originalSize) > MAX_BYTES) {
          warnings.push(`${base}: too large, or too many files`);
          return false;
        }
        return true;
      },
    });
  } catch (e) {
    throw new Error(`not a .zip that can be read: ${e instanceof Error ? e.message : String(e)}`);
  }

  const themes: { name: string; json: Record<string, unknown> }[] = [];
  for (const path of Object.keys(files).sort()) {
    if (!/\.json$/i.test(path)) continue;
    try {
      const json: unknown = JSON.parse(strFromU8(files[path]).replace(/^﻿/, ""));
      if (isObject(json)) themes.push({ name: baseName(path).replace(/\.json$/i, ""), json });
    } catch {
      warnings.push(`${baseName(path)}: not JSON`);
    }
  }
  if (!themes.length) throw new Error("no theme file (.json) in it");
  if (themes.length > 1) warnings.push(`only the theme ${themes[0].name} was read, and not the others in it`);

  // the pictures and sounds, by the names the theme has for them
  const byName = new Map(Object.entries(files).map(([path, data]) => [baseName(path).toLowerCase(), data]));
  let [{ json }] = themes;
  let optional: string[] = [];
  const katrain = isKatrainTheme(json);
  if (katrain) {
    const translated = translateKatrainTheme(json, themes[0].name);
    json = translated.json;
    warnings.push(...translated.warnings);
    optional = THEME_IMAGES.filter((image) => !translated.named.includes(image));
  }
  const images: Record<string, unknown> = {};
  if (isObject(json.images))
    for (const [image, file] of Object.entries(json.images)) {
      if (typeof file !== "string" || file.startsWith("data:")) {
        images[image] = file;
        continue;
      }
      const data = byName.get(baseName(file).toLowerCase());
      const problem = data ? pictureProblem(data) : "not in the .zip";
      if (data && !problem) images[image] = pictureUrl(data);
      else if (data || !optional.includes(image)) warnings.push(`images.${image}: ${file}: ${problem}`);
    }

  // a sound of KaTrain's theme is the app's own, unless the .zip has a file of its name (as KaTrain looks for its sounds
  // in ~/.katrain first)
  const given = isObject(json.sounds) ? json.sounds : {};
  const implicit = katrain ? SOUND_EVENTS.filter((event) => !(event in given)) : [];
  const sounds: Record<string, unknown> = {};
  for (const [event, value] of Object.entries({
    ...given,
    ...Object.fromEntries(implicit.map((event) => [event, [...APP_SOUNDS[event]]])),
  })) {
    const read = readSounds(value, (name) => byName.get(baseName(name).toLowerCase()) ?? "not in the .zip");
    if (!read) {
      sounds[event] = value; // (reading the theme file says what is wrong with it)
      continue;
    }
    if ((implicit as string[]).includes(event)) {
      if (read.sounds.some((sound) => !APP_SOUND_FILES.has(sound))) sounds[event] = read.sounds;
      continue;
    }
    for (const problem of read.problems) warnings.push(`sounds.${event}: ${problem}`);
    if (read.sounds.length || (Array.isArray(value) && !value.length)) sounds[event] = read.sounds;
  }

  const { images: _, sounds: __, ...rest } = json;
  if (Object.keys(images).length) rest.images = images;
  if (Object.keys(sounds).length) rest.sounds = sounds;
  if (typeof rest.font === "string" && !rest.font.startsWith("data:")) {
    const data = byName.get(baseName(rest.font).toLowerCase());
    const problem = data ? fontProblem(data) : "not in the .zip";
    if (problem) warnings.push(`font: ${rest.font}: ${problem}`);
    if (data && !problem) rest.font = fontUrl(data);
    else delete rest.font;
  }
  if (katrain && Object.keys(rest).length === 1) throw new Error("none of this KaTrain theme can be used here");
  return { contents: JSON.stringify({ ...rest, name: rest.name ?? name }), warnings };
}
