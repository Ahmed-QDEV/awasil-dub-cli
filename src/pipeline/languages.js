// languages.js — the languages the tool can take AS THE SOURCE (v0.13.0): the one that is translated and dubbed, and the one that is left untouched ("ignored").
// The TARGET language is Urdu by default and can be changed (targets.js).
//
// WHICH LANGUAGES ARE LISTED, AND WHY
// The only engine that must understand the source is Whisper (it runs on this computer, on the CPU; the model size, not the language, decides the speed). So the list is
// Whisper's own languages that it handles with acceptable accuracy. The figures are the word error rates (%) of the multilingual Whisper "large-v2" model on the FLEURS
// test set, read from the Whisper paper (Radford et al. 2022, appendix D.2.4). For Chinese, Japanese and Thai the paper counts characters, not words (CER).
// v0.15.0 — the limit: a language whose error is ABOVE 10 % is NOT offered to translate and dub (a misheard word becomes a wrong sentence in Urdu), and no code can be
// typed by hand any more.
// v1.0.0 — the PRINCIPLE for the language to IGNORE: ignored speech is never translated, only recognised and kept exactly as recorded, so its accuracy does not
// matter; what matters is that its WORD is easy to tell apart from the dubbed language — i.e. that it is written in a different script (Arabic, Chinese, Korean, Hindi, Russian, Thai …
// next to Latin letters). Then the automatic hiding ("…") and the automatic split of mixed lines work from the letters alone. Two languages that share a script can still be ignored when
// the ignored one is within the 10 % limit (it cannot be told apart by letters, so Whisper's language identification has to be good enough).
// These are large-v2 numbers: the tool's default model is large-v3 — expected to be similar or better, NOT measured here.
// The numbers come from clean read speech; a lecture with noise or an accent will be worse.
// The translation step is done by an AI that reads almost any of these languages; nothing here depends on the graphics card.

import { targetFor } from "./targets.js";

/** [code, English name, WER/CER % of Whisper large-v2 on FLEURS, script] */
const TABLE = [
  ["es", "Spanish", 3.0, "latin"], ["it", "Italian", 4.0, "latin"], ["en", "English", 4.2, "latin"], ["pt", "Portuguese", 4.3, "latin"], ["de", "German", 4.5, "latin"],
  ["ja", "Japanese", 5.3, "han"], ["pl", "Polish", 5.4, "latin"], ["ru", "Russian", 5.6, "cyrillic"], ["nl", "Dutch", 6.7, "latin"], ["id", "Indonesian", 7.1, "latin"],
  ["ca", "Catalan", 7.3, "latin"], ["fr", "French", 8.3, "latin"], ["tr", "Turkish", 8.4, "latin"], ["sv", "Swedish", 8.5, "latin"], ["uk", "Ukrainian", 8.6, "cyrillic"],
  ["ms", "Malay", 8.7, "latin"], ["no", "Norwegian", 9.5, "latin"], ["fi", "Finnish", 9.7, "latin"], ["vi", "Vietnamese", 10.3, "latin"], ["th", "Thai", 11.5, "thai"],
  ["sk", "Slovak", 11.7, "latin"], ["el", "Greek", 12.5, "greek"], ["cs", "Czech", 13.3, "latin"], ["hr", "Croatian", 13.4, "latin"], ["da", "Danish", 13.8, "latin"],
  ["tl", "Tagalog", 13.8, "latin"], ["ko", "Korean", 14.3, "hangul"], ["ro", "Romanian", 14.4, "latin"], ["bg", "Bulgarian", 14.6, "cyrillic"], ["zh", "Chinese", 14.7, "han"],
  ["gl", "Galician", 15.4, "latin"], ["bs", "Bosnian", 15.7, "latin"], ["ar", "Arabic", 16.0, "arabic"], ["mk", "Macedonian", 16.5, "cyrillic"], ["hu", "Hungarian", 17.0, "latin"],
  ["ta", "Tamil", 17.5, "tamil"], ["hi", "Hindi", 21.5, "devanagari"], ["et", "Estonian", 21.9, "latin"], ["ur", "Urdu", 22.6, "arabic"], ["lv", "Latvian", 23.1, "latin"],
  ["sl", "Slovenian", 23.1, "latin"], ["az", "Azerbaijani", 23.4, "latin"], ["he", "Hebrew", 27.1, "hebrew"], ["lt", "Lithuanian", 28.1, "latin"],
];
export const LISTED_MAX_ERROR = 10;
/** v1.6.0: languages offered as the language to translate and dub although their error is above the limit, because they are needed (Arabic lectures). The label says so; step 2 is where the transcript is checked. */
export const DUB_EXCEPTIONS = new Set(["ar"]);
const ALL = TABLE.map(([code, name, wer, script]) => ({ code, name, wer, script })).sort((a, b) => a.name.localeCompare(b.name));
/** Languages offered to translate and dub: error at or under LISTED_MAX_ERROR, plus the exceptions. */
export const LANGUAGES = ALL.filter((l) => l.wer <= LISTED_MAX_ERROR || DUB_EXCEPTIONS.has(l.code));
const BY_CODE = new Map(ALL.map((l) => [l.code, l])); // names/scripts of every table language (also those not offered)
const DUBBABLE = new Set(LANGUAGES.map((l) => l.code));

export const OFF = "off";
/** The language the speech is dubbed INTO. A live object: setTarget() changes it (Urdu by default; see targets.js). */
export const TARGET = { code: "ur", name: "Urdu" };
/** Switch the target language (any code of targets.js; unknown → Urdu). @returns {object} TARGET */
export function setTarget(code) {
  const t = targetFor(code);
  TARGET.code = t.code;
  TARGET.name = t.name;
  return TARGET;
}

/** May this language be translated and dubbed? (error ≤ the limit) */
export const isListed = (code) => DUBBABLE.has(String(code));
/** v1.0.0: May this language be ignored (kept as recorded) next to the dubbed language `dub`? Yes when its letters differ from the dubbed language's (any accuracy), or when it is within the 10 % limit. Urdu (the target) never. */
export function isIgnorable(code, dub = "en") {
  const c = String(code);
  const l = BY_CODE.get(c);
  if (!l || c === TARGET.code) return false;
  if (l.wer <= LISTED_MAX_ERROR) return true;
  const d = BY_CODE.get(String(dub));
  return !!d && d.script !== l.script;
}
/** Languages offered to ignore when `dub` is the dubbed language. */
export const ignoreLanguagesFor = (dub = "en") => ALL.filter((l) => isIgnorable(l.code, dub) && l.code !== String(dub));
/** The list for the default dubbed language (English). */
export const IGNORE_LANGUAGES = ignoreLanguagesFor("en");
export const langName = (code) => (code === OFF ? "nothing" : BY_CODE.get(code)?.name || String(code).toUpperCase());
export const scriptOf = (code) => BY_CODE.get(code)?.script || "unknown";
/** Whisper large-v2 error on clean read speech for ANY table language: { wer, unit:"WER"|"CER" } or null (not in the table). Used by the Captions tool, which has no 10% limit. */
export function languageError(code) {
  const l = BY_CODE.get(code);
  if (!l) return null;
  return { wer: l.wer, unit: l.script === "han" || l.script === "thai" ? "CER" : "WER" };
}

/** The share of words (characters for Chinese, Japanese, Thai) Whisper large-v2 gets right on clean read speech: 100 − error. */
export const successRate = (code) => { const l = BY_CODE.get(code); return l ? Math.round((100 - l.wer) * 10) / 10 : null; };
/** How to read the number: shown next to the name in the menus (v1.0.0: the SUCCESS rate comes first). `ignore` = the menu of the language that stays as recorded; `dub` = the dubbed language of that menu. */
export function accuracyLabel(code, { ignore = false, dub = "en" } = {}) {
  const l = BY_CODE.get(code);
  if (!l) return "not in the tested list — accuracy unknown";
  const unit = l.script === "han" || l.script === "thai" ? "CER" : "WER";
  const ok = `${successRate(code).toFixed(1)}% transcribed correctly`;
  if (l.wer > LISTED_MAX_ERROR) {
    if (!ignore && DUB_EXCEPTIONS.has(code)) return `${ok} (${unit} ${l.wer}%) — offered although above the ${LISTED_MAX_ERROR}% limit, because it is needed: check the transcript in step 2 carefully`;
    if (ignore && isIgnorable(code, dub)) return `${ok} (${unit} ${l.wer}%) — fine here: it is never translated and its letters differ from ${langName(dub)}'s`;
    return `${ok} (${unit} ${l.wer}%) — above the ${LISTED_MAX_ERROR}% limit`;
  }
  return `${ok} — ${l.wer <= 5 ? "excellent" : "good"} (${unit} ${l.wer}%)`;
}

/** v1.6.1: the accuracy in plain words for the question "which language is spoken"; a hint only where it can change the decision. */
export function shortAccuracy(code) {
  const l = BY_CODE.get(code);
  if (!l) return { label: "accuracy unknown", hint: "" };
  if (l.wer > LISTED_MAX_ERROR) return { label: "check the text carefully", hint: `About ${Math.round(l.wer)} of every 100 words may be wrong: correct them in step 2` };
  return { label: l.wer <= 5 ? "excellent accuracy" : "good accuracy", hint: "" };
}

const SCRIPT_RE = {
  latin: /[A-Za-zÀ-ɏ]/g,
  arabic: /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g,
  cyrillic: /[Ѐ-ӿ]/g,
  greek: /[Ͱ-Ͽ]/g,
  hebrew: /[֐-׿]/g,
  devanagari: /[ऀ-ॿ]/g,
  tamil: /[஀-௿]/g,
  thai: /[฀-๿]/g,
  hangul: /[가-힯ᄀ-ᇿ]/g,
  han: /[぀-ヿ一-鿿]/g, // Japanese kana + Han: one family for Chinese and Japanese
};
export const scriptRegex = (script) => SCRIPT_RE[script] || null;
export const countScript = (text, script) => (String(text || "").match(SCRIPT_RE[script] || /$^/g) || []).length;

/** The pair of languages one job works with. Unit tags inside the tool stay "en" (= the language that is dubbed) and "ar" (= the one that is ignored) — ROLE tags kept for
 *  compatibility; only the edges (Whisper, the review file, the AI request, messages) use the real languages. */
export function resolveLangs(dub = "en", ignore = "ar", quran = false) {
  const d = String(dub || "en").toLowerCase();
  const i = String(ignore ?? "ar").toLowerCase();
  const off = i === OFF || i === "" || i === d; // v1.6.0: a language cannot be ignored next to itself (Arabic dubbed from an Arabic recording) → nothing is ignored
  const ign = off ? OFF : i;
  return {
    dub: d, ignore: ign, off,
    /** v1.5.5: Quranic verses are kept as recorded too (recognised from their text, quran.js), whatever the ignored language is */
    quran: Boolean(quran),
    dubName: langName(d), ignoreName: off ? "" : langName(ign),
    dubScript: scriptOf(d), ignoreScript: off ? "unknown" : scriptOf(ign),
    labels: { en: d.toUpperCase(), ar: off ? "AR" : ign.toUpperCase() }, // role → tag shown in review.txt
    codes: { en: d, ar: off ? null : ign }, // role → Whisper language code
    roles: off ? ["en"] : ["en", "ar"],
    /** Do the two scripts differ AND are both known? Only then can a mixed line be told apart by the letters it is written in. */
    scriptsDiffer: !off && scriptOf(d) !== "unknown" && scriptOf(ign) !== "unknown" && scriptOf(d) !== scriptOf(ign),
    /** v1.0.0: the automatic split of mixed lines (autofix.js) reads the letters of the two scripts, so it fits ANY pair whose scripts differ (the Latin-spelled Salam greeting is only for Latin + Arabic). */
    mixedSplit: !off && scriptOf(d) !== "unknown" && scriptOf(ign) !== "unknown" && scriptOf(d) !== scriptOf(ign),
    /** The two scripts, as autofix.js / mixed.js want them. */
    scripts: { dub: scriptOf(d), ignore: off ? "unknown" : scriptOf(ign) },
  };
}
export const jobLangs = (job) => resolveLangs(job?.langs?.dub ?? "en", job?.langs?.ignore ?? "ar", job?.langs?.quran);
export const settingsLangs = (s) => resolveLangs(s?.dubLang ?? "en", s?.ignoreLang ?? "ar", s?.ignoreQuran);
/**
 * v1.5.5: the pair the SPEECH ENGINE works with. When only the Quranic verses are to be kept (no ignored language), Arabic recitation still has to be found and transcribed in Arabic, so the
 * engine works with the pair (dubbed language, Arabic); afterwards the Arabic that is not a verse goes back to the dubbed role (transcribe.js). Otherwise it is the pair of the settings.
 */
export const engineLangs = (L) => (L.quran && L.off && L.dub !== "ar" ? { ...resolveLangs(L.dub, "ar", true) } : L);

/** A problem with a chosen pair, or null. */
export function checkPair(dub, ignore) {
  const d = String(dub || "").toLowerCase();
  const i = String(ignore ?? "").toLowerCase();
  if (!/^[a-z]{2,3}$/.test(d)) return "The language to dub must be a language code such as en or es.";
  if (d !== TARGET.code && !isListed(d)) return `${langName(d)} is not offered: its speech-recognition error is above ${LISTED_MAX_ERROR}% (or it is not in the tested table). Pick one from the list in Settings.`;
  if (d === TARGET.code) return `${TARGET.name} is the target language (the speech is dubbed INTO ${TARGET.name}), so it cannot also be the language to translate. Pick another language.`;
  if (i !== OFF && i !== "" && !/^[a-z]{2,3}$/.test(i)) return "The language to ignore must be a language code such as ar, or off.";
  if (i !== OFF && i !== "" && !isIgnorable(i, d)) return `${langName(i)} cannot be the language to ignore next to ${langName(d)}: ${i === TARGET.code ? "it is the target language" : `it is written in the same letters and its error is above ${LISTED_MAX_ERROR}%, so it cannot be told apart reliably`}. Pick one from the list in Settings, or off.`;
  if (i === d) return "The language to dub and the language to ignore must be different (the ignore setting can be off).";
  return null;
}
