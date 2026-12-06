// mixed.js — a line that holds BOTH English and Arabic with no pause between them.
//
// Whisper writes Arabic words in Arabic letters and English words in Latin letters even inside one line
// ("فَسَجَدُوا إِلَّا إِبْلِيسَ So with regards to meaning …"), so the TEXT already says which words are which.
// This file only reads the script of words; autofix.js decides where the switch happens in time.

import { scriptRegex } from "./languages.js";

const AR_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LAT_RE = /[A-Za-z]/g;
const count = (s, re) => (String(s).match(re) || []).length;
// v1.0.0: the same reading works for ANY two scripts that differ (Latin+Arabic by default; Cyrillic+Han, Latin+Hangul …). Role tags stay "en" (= the dubbed language) and "ar" (= the ignored one).
export const DEFAULT_SCRIPTS = { dub: "latin", ignore: "arabic" };
const reOf = (script) => (script === "arabic" ? AR_RE : script === "latin" ? LAT_RE : scriptRegex(script) || /$^/g);
/** The two regexes of a script pair: { dubRe, ignoreRe }. */
export const regexesOf = (sc = DEFAULT_SCRIPTS) => ({ dubRe: reOf(sc.dub), ignoreRe: reOf(sc.ignore) });

/** "ar" | "en" | null (digits / punctuation only) */
export function wordScript(word, sc = DEFAULT_SCRIPTS) {
  const { dubRe, ignoreRe } = regexesOf(sc);
  const a = count(word, ignoreRe);
  const l = count(word, dubRe);
  if (!a && !l) return null;
  return a >= l ? "ar" : "en";
}

/**
 * Runs of consecutive same-script words. A run that is too small to be real (a stray Latin syllable inside Arabic, a lone
 * Arabic letter inside English) is absorbed into the dominant script of the chunk.
 * @param {{word:string,start:number,end:number}[]} words
 * @returns {{lang:"en"|"ar", words:object[]}[]}  (length 1 ⇒ not mixed)
 */
export function scriptRuns(words, { minLatinLetters = 3, minArabicLetters = 2, scripts = DEFAULT_SCRIPTS } = {}) {
  const { dubRe, ignoreRe } = regexesOf(scripts);
  const AR = ignoreRe, LAT = dubRe;
  const tagged = [];
  let pending = [];
  for (const w of words) {
    const s = wordScript(w.word, scripts);
    if (s === null) {
      if (tagged.length) tagged[tagged.length - 1].w.push(w); // neutral word joins the previous one
      else pending.push(w);
      continue;
    }
    tagged.push({ s, w: [...pending, w] });
    pending = [];
  }
  if (!tagged.length) return [];

  const letters = { ar: 0, en: 0 };
  for (const t of tagged) letters[t.s] += count(t.w.map((x) => x.word).join(""), t.s === "ar" ? AR : LAT);
  const dominant = letters.ar >= letters.en ? "ar" : "en";

  let runs = [];
  for (const t of tagged) {
    const last = runs[runs.length - 1];
    if (last && last.lang === t.s) last.words.push(...t.w);
    else runs.push({ lang: t.s, words: [...t.w] });
  }
  const tiny = (r) => (r.lang === "en" ? count(r.words.map((x) => x.word).join(""), LAT) < minLatinLetters : count(r.words.map((x) => x.word).join(""), AR) < minArabicLetters);
  for (const r of runs) if (r.lang !== dominant && tiny(r)) r.lang = dominant;
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last.lang === r.lang) last.words.push(...r.words);
    else merged.push(r);
  }
  return merged;
}
