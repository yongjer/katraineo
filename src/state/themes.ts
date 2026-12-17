// Theme files (THEMES.md), by themselves or in a .zip with their pictures: those in the themes folder of the app's data
// folder (the desktop app), and those imported in Settings, which the app keeps in its data (themes.json; the browser's
// local storage on the web version).
// Appearance → Theme lists them after the built-in themes; src/ui/theme.ts applies the one chosen.

import { isArchive, readThemeArchive } from "../core/themeArchive";
import { parseThemeFile, themeId } from "../core/themeFile";
import { shrinkPictures } from "../ui/shrinkPicture";
import { tf } from "../core/i18n";
import { get, log, set, setStatus, type CustomTheme } from "./appState";
import { BOARD_STYLES, STONE_MARKS, STONE_STYLES, TERRITORY_STYLES } from "./config";
import { platform } from "./platform";

const THEMES_FILE = "themes.json";
const STYLES = { board: BOARD_STYLES, stones: STONE_STYLES, territory: TERRITORY_STYLES, stoneMarks: STONE_MARKS };

/** The ids of the actions that have shortcuts, which a theme can give keys (imported when needed: the shortcuts import
 * the store, which imports this). */
const shortcutActions = async () => (await import("../ui/shortcuts")).ACTIONS.map((action) => action.id);

/** An imported theme file, as the app keeps it: its id (from its name), file name and text (with its pictures). */
interface StoredTheme {
  id: string;
  file: string;
  contents: string;
}

function readStored(text: string | null): StoredTheme[] {
  if (!text) return [];
  try {
    const json = JSON.parse(text) as { themes?: unknown };
    if (!Array.isArray(json.themes)) return [];
    return json.themes.filter(
      (t): t is StoredTheme =>
        typeof t?.id === "string" && typeof t?.file === "string" && typeof t?.contents === "string",
    );
  } catch {
    log("Cannot read the imported themes (themes.json)", "error");
    return [];
  }
}

async function loadStored(): Promise<StoredTheme[]> {
  if (typeof platform.loadData !== "function") return []; // a test's platform
  try {
    return readStored(await platform.loadData(THEMES_FILE));
  } catch (e) {
    log(`Cannot read the imported themes: ${e}`, "error");
    return [];
  }
}

const fileStem = (file: string) => file.replace(/\.(json|zip)$/i, "");

/** The text of a theme file, or of the one in a .zip with its pictures in it; and what of the .zip was left out. */
function themeText(file: string, bytes: Uint8Array): { contents: string; warnings: string[] } {
  if (isArchive(bytes)) return readThemeArchive(bytes, fileStem(file));
  return { contents: new TextDecoder().decode(bytes), warnings: [] };
}

/**
 * Load the theme files: the themes folder's (in the order of their names), then the imported ones. What a file has
 * that is no use goes to the log; so does a theme whose name another one has already.
 */
export async function loadThemes(): Promise<void> {
  const list: CustomTheme[] = [];
  const actions = await shortcutActions();
  const add = (file: string, contents: string, source: CustomTheme["source"], left: string[] = []) => {
    try {
      const { theme, warnings } = parseThemeFile(contents, fileStem(file), STYLES, actions);
      for (const warning of [...left, ...warnings]) log(`Theme ${file}: ${warning}`, "info");
      const id = themeId(theme.name);
      if (list.some((t) => t.id === id)) log(`Theme ${file}: there is a theme named "${theme.name}" already`, "error");
      else list.push({ ...theme, id, source, file });
    } catch (e) {
      log(`Theme ${file}: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  };
  let folder: string | null = null;
  if (platform.listThemeFiles) {
    try {
      const listed = await platform.listThemeFiles();
      folder = listed.folder;
      for (const f of listed.files) {
        try {
          if (f.error !== null) throw new Error(f.error);
          const text =
            f.contents !== null
              ? { contents: f.contents, warnings: [] }
              : themeText(f.name, await platform.readThemeFile!(f.path));
          add(f.name, text.contents, "folder", text.warnings);
        } catch (e) {
          log(`Theme ${f.name}: ${e instanceof Error ? e.message : String(e)}`, "error");
        }
      }
    } catch (e) {
      log(`Cannot read the themes folder: ${e}`, "error");
    }
  }
  for (const stored of await loadStored()) add(stored.file, stored.contents, "imported");
  set({ themes: { list, folder } });
}

/**
 * Pick a theme file, or a .zip with one and its pictures, and keep it, in place of an imported one of the same name;
 * its id, or null.
 */
export async function importTheme(): Promise<string | null> {
  let file: { name: string; bytes: Uint8Array } | null;
  try {
    file = await platform.openThemeFile();
  } catch (e) {
    setStatus(tf("theme:failed", { file: "", error: String(e) }), "error");
    return null;
  }
  if (!file) return null;
  let name: string;
  let text: { contents: string; warnings: string[] };
  let warnings: number;
  try {
    text = themeText(file.name, file.bytes);
    const parsed = parseThemeFile(text.contents, fileStem(file.name), STYLES, await shortcutActions());
    name = parsed.theme.name;
    warnings = parsed.warnings.length;
    if (parsed.theme.images) text.contents = await shrinkPictures(text.contents);
  } catch (e) {
    setStatus(tf("theme:failed", { file: file.name, error: e instanceof Error ? e.message : String(e) }), "error");
    return null;
  }
  const id = themeId(name);
  if (get().themes.list.some((t) => t.id === id && t.source === "folder")) {
    setStatus(tf("theme:taken", { name }), "error");
    return null;
  }
  const stored = (await loadStored()).filter((t) => t.id !== id);
  if (!(await saveStored([...stored, { id, file: file.name, contents: text.contents }]))) return null;
  await loadThemes();
  // (loading it has logged what is wrong with the theme file itself)
  for (const warning of text.warnings) log(`Theme ${file.name}: ${warning}`, "info");
  const left = text.warnings.length + warnings;
  setStatus(tf(left ? "theme:imported-partly" : "theme:imported", { name, count: left }), "info");
  return id;
}

/** Forget an imported theme. */
export async function removeTheme(id: string): Promise<void> {
  await saveStored((await loadStored()).filter((t) => t.id !== id));
  await loadThemes();
}

async function saveStored(themes: StoredTheme[]): Promise<boolean> {
  try {
    await platform.saveData(THEMES_FILE, JSON.stringify({ katraineo: "themes", version: 1, themes }));
    return true;
  } catch (e) {
    // (a browser keeps about 5 MB)
    setStatus(tf("theme:failed", { file: THEMES_FILE, error: String(e) }), "error");
    return false;
  }
}

/** The theme chosen in the settings, when it is a theme file that is loaded. */
export function customTheme(theme: string, list: CustomTheme[] = get().themes.list): CustomTheme | null {
  if (!theme.startsWith("custom:")) return null;
  return list.find((t) => `custom:${t.id}` === theme) ?? null;
}
