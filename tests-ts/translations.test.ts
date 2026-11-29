import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePo } from "../src/core/i18n";
import { languages, placeholders, readLanguage, readPo, untranslated } from "../scripts/i18n-missing.mjs";

const english = readLanguage("en");
const englishText = new Map(english.map((e) => [e.msgid, e.msgstr]));

describe("the UI languages", () => {
  it.each(languages())("%s has no text that English lacks, and fills in the same values", (lang) => {
    const entries = readLanguage(lang);
    // the report reads a file as the app does
    const app = parsePo(readFileSync(`src/i18n/${lang}.po`, "utf8"));
    expect(Object.keys(app).sort()).toEqual(
      entries
        .filter((e) => e.msgstr)
        .map((e) => e.msgid)
        .sort(),
    );
    expect(entries.map((e) => e.msgid).filter((id) => !englishText.has(id))).toEqual([]);
    const differ = entries
      .filter((e) => e.msgstr && placeholders(e.msgstr).join() !== placeholders(englishText.get(e.msgid)!).join())
      .map((e) => `${e.msgid}: ${e.msgstr}`);
    expect(differ).toEqual([]);
  });

  it("reports the text a language lacks, and its drafts", () => {
    const po = (text: string) => readPo(`msgid ""\nmsgstr "header"\n\n${text}`);
    const en = po('msgid "a"\nmsgstr "A {x}"\n\nmsgid "b"\nmsgstr "B"\n\nmsgid "c"\nmsgstr "C"\n');
    const other = po('#, fuzzy\nmsgid "a"\nmsgstr "Ä {x}"\n\n#. a note\nmsgid "b"\nmsgstr ""\n');
    expect(untranslated(en, other)).toEqual({ missing: ["b", "c"], drafts: ["a"] });
    expect(placeholders("{b} and {a:.1f}")).toEqual(["a", "b"]);
  });
});
