#!/usr/bin/env node
// What each UI language still lacks: the msgids of en.po (which every feature adds its text to, with tw.po) that its
// .po file has no translation for, and how many of its translations are drafts awaiting review (marked "#, fuzzy").
// CI prints it, so that a new feature shows what is left to translate; it never fails a build.
//
//   node scripts/i18n-missing.mjs           a line per language
//   node scripts/i18n-missing.mjs --list    and the msgids missing, and the drafts
//   node scripts/i18n-missing.mjs de fr     only these languages

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const I18N = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "i18n");

/** The entries of a .po file (the header aside): msgid, msgstr, and whether it is marked fuzzy (a draft). */
export function readPo(source) {
  const entries = [];
  let entry = null;
  let target = null;
  let fuzzy = false;
  const unquote = (s) => JSON.parse(s.replace(/\t/g, "\\t"));
  const flush = () => {
    if (entry && entry.msgid !== "") entries.push(entry);
    entry = null;
    target = null;
  };
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") {
      flush();
      fuzzy = false;
    } else if (line.startsWith("#,")) fuzzy ||= line.includes("fuzzy");
    else if (line.startsWith("#")) continue;
    else if (line.startsWith("msgid ")) {
      flush();
      entry = { msgid: unquote(line.slice(6)), msgstr: "", fuzzy };
      fuzzy = false;
      target = "msgid";
    } else if (line.startsWith("msgstr ") && entry) {
      entry.msgstr = unquote(line.slice(7));
      target = "msgstr";
    } else if (line.startsWith('"') && entry && target) entry[target] += unquote(line);
  }
  flush();
  return entries;
}

/** The placeholders of a text, as tf fills them: {name} or {name:.1f}. */
export const placeholders = (text) => [...text.matchAll(/\{(\w+)(?::[^}]*)?\}/g)].map((m) => m[1]).sort();

/** What a language lacks against English: msgids with no translation, and those translated as a draft. */
export function untranslated(english, language) {
  const translated = new Map(language.filter((e) => e.msgstr).map((e) => [e.msgid, e]));
  const missing = english.filter((e) => e.msgstr && !translated.has(e.msgid)).map((e) => e.msgid);
  const drafts = [...translated.values()].filter((e) => e.fuzzy).map((e) => e.msgid);
  return { missing, drafts };
}

export const languages = () =>
  readdirSync(I18N)
    .filter((f) => f.endsWith(".po") && f !== "en.po")
    .map((f) => f.slice(0, -3))
    .sort();

export const readLanguage = (lang) => readPo(readFileSync(join(I18N, `${lang}.po`), "utf8"));

function main(args) {
  const list = args.includes("--list");
  const wanted = args.filter((a) => !a.startsWith("--"));
  const english = readLanguage("en");
  const total = english.filter((e) => e.msgstr).length;
  console.log(`UI text to translate (of ${total} strings in en.po):`);
  for (const lang of wanted.length ? wanted : languages()) {
    const { missing, drafts } = untranslated(english, readLanguage(lang));
    const state =
      missing.length || drafts.length ? `${missing.length} missing, ${drafts.length} drafts to review` : "done";
    console.log(`  ${lang}  ${state}`);
    if (list) {
      for (const id of missing) console.log(`      missing  ${id}`);
      for (const id of drafts) console.log(`      draft    ${id}`);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main(process.argv.slice(2));
