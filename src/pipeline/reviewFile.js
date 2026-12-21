// reviewFile.js — the human-editable transcript.
//
//   [00:05.120 - 00:09.800] EN  | Welcome to this lesson on tajweed.
//   [00:10.300 - 00:12.050] AR? | الحمد لله
//   [00:12.800 - 00:31.200] QR  | ٱللَّهُ لَآ إِلَٰهَ إِلَّا هُوَ ٱلْحَىُّ ٱلْقَيُّومُ      (a recognised Quranic recitation — only the words that are spoken, in the exact text, kept as recorded)
//
// EN = English → REPLACED by Urdu speech. AR / UR = Arabic or Urdu speech → KEPT untouched from the original audio
// (the text is only for you and for the AI's context).  "?" = the tool is unsure.
import { formatTime, parseTime } from "../utils/time.js";
import { scriptRegex } from "./languages.js";
import { stripVerseNumber, QURAN_CREDIT } from "./quran.js";

export const LANG_LABEL = { en: "EN", ar: "AR", ur: "UR" };
/** v1.5.5: the tag of a recognised Quranic recitation. It is the "kept" role (never dubbed, never touched); its text is the exact Quran text of the words that are spoken (v1.6.0: never the whole verse, never a verse number). */
export const QURAN_TAG = "QR";
// v0.13.0: the tag is the language code (EN, ES, AR …); `L` (resolveLangs) says which code is the dubbed language ("en" role) and which the ignored one ("ar" role). Without `L` it is EN / AR / UR as before.
const LINE_RE = /^\[\s*([\d:.]+)\s*[-–—]\s*([\d:.]+)\s*\]\s*([A-Za-z]{2,3})\s*(\?)?\s*\|\s?(.*)$/i;
const labelsOf = (L) => (L ? { en: L.labels.en, ar: L.labels.ar, ur: "UR" } : LANG_LABEL);
const roleOfTag = (tag, L) => {
  const t = tag.toUpperCase();
  const map = { UR: "ur", [QURAN_TAG]: "ar" }; // "already Urdu" stays accepted: kept like the ignored language; a Quranic verse is kept too
  const lab = labelsOf(L);
  map[lab.en] = "en";
  if (!L || !L.off) map[lab.ar] = "ar"; // set last: if the ignored language IS Urdu, UR means the ignored role
  return map[t] ?? null;
};

// Arabic text is not needed for the dubbing (only WHERE the Arabic is). v1.0.0: text written in the IGNORED language's own letters (Arabic letters for the usual pair) is
// NEVER shown in the review file, whatever the line: every run of such letters becomes "…" — in confident lines, in lines marked "?" and inside a line of the dubbed
// language. (You can still hear what it is; the "?" says you should.) What is written in Latin letters (a transliteration) stays, because it is readable.
const HIDDEN = "…";
const PUNCT = "\\s\\u200c\\u200e\\u200f،؛؟.,!?'\"()\\-–—\\u3000-\\u303f\\uff00-\\uff0f\\uff1a-\\uff20\\u0964\\u0965\\u00ab\\u00bb";  // + CJK / full-width punctuation, Devanagari danda, « »
const runRegexOf = (script) => {
  const re = scriptRegex(script);
  return re ? new RegExp(`(?:${re.source})(?:[${PUNCT}]*(?:${re.source}))*`, "g") : null;
};
/** Replaces every run of letters of the ignored language's script by "…". Without a language pair (older callers) the ignored script is Arabic. Pure. */
export function maskIgnoredScript(text, L = null) {
  const script = L ? (L.scriptsDiffer ? L.ignoreScript : null) : "arabic";
  const re = script && runRegexOf(script);
  if (!re) return String(text ?? "");
  return String(text ?? "").replace(re, HIDDEN).replace(/…(?:\s*…)+/g, HIDDEN).replace(/\s+/g, " ").trim();
}

export function renderReview(units, meta = {}) {
  const L = meta.L || null;
  const lab = labelsOf(L);
  const dubName = L ? L.dubName : "English";
  const ignName = L ? L.ignoreName : "Arabic";
  const head = [
    "# AWASIL DUB — transcript review file",
    `# Source: ${meta.source || "?"}   Length: ${meta.duration ? formatTime(meta.duration) : "?"}`,
    "#",
    "# Format of every line:   [start - end] LANG | text        (times: mm:ss.mmm)",
    `#   ${lab.en} = ${dubName} → this part of the ORIGINAL audio is replaced by Urdu speech (the times below = what is muted)`,
    ...(L && L.off ? [] : [`#   ${lab.ar} = ${ignName}  → kept exactly as in the original audio (never touched). Its text is always hidden (…): it is never translated and you can hear what it is.`]),
    ...(L && L.ignore === "ur" ? [] : ["#   UR = already Urdu → kept exactly as in the original audio (never touched)"]),
    ...(units.some((u) => u.quran) || (L && L.quran) ? [`#   ${QURAN_TAG} = Quranic recitation (recognised from its words) → kept exactly as in the original audio; its text is the exact text of the Quran for the words that are spoken.`] : []),
    `#   Everything outside the ${lab.en} lines (pauses, music, any other sound) is also kept as it is.`,
    `#   A '?' after the language (e.g. ${lab.ar}?) means the tool was not sure — check it, then remove the '?'.`,
    "#",
    "# You may: fix words · change a language tag · move a start/end time · delete a line ·",
    "#          split a line by copying it and giving each copy its own times.",
    `# The TIMES of ${lab.en} lines decide exactly which part of the original is replaced: keep them on the speech only,`,
    "# so pauses and background around it stay untouched.",
    "# Lines starting with # are ignored. Keep the  |  between the tag and the text.",
    "",
  ];
  const body = units.map((u) => {
    if (u.quran) return `[${formatTime(u.start)} - ${formatTime(u.end)}] ${QURAN_TAG}${u.uncertain ? "?" : " "} | ${String(u.text || "").replace(/\s+/g, " ").trim()}`.trimEnd();
    const plain = String(u.text || "").replace(/\s+/g, " ").trim();
    const t = u.lang === "ur" ? plain : maskIgnoredScript(plain, L); // already-Urdu lines (Urdu is written in Arabic letters) are not hidden
    // with no ignored language only the verses are kept: a kept passage that is not a recognised verse (no words to look up) carries the same tag, with its text hidden
    const tag = u.lang === "ar" && L && L.off ? QURAN_TAG : lab[u.lang] ?? lab.ar;
    return `[${formatTime(u.start)} - ${formatTime(u.end)}] ${tag}${u.uncertain ? "?" : " "} | ${u.lang === "ar" && (!t || t === HIDDEN) ? HIDDEN : t || HIDDEN}`;
  });
  const credit = units.some((u) => u.quran) ? ["", `# ${QURAN_CREDIT}`] : [];
  return head.concat(body, credit).join("\n") + "\n";
}

/** @returns {{units:object[], issues:{line:number, level:"error"|"warn", message:string}[]}} */
/** `mask:false` reads the text exactly as written (the repair of mixed lines must SEE the Arabic letters inside a dubbed-language line; everything else gets them as "…"). */
export function parseReview(text, { duration, L = null, mask = true } = {}) {
  const issues = [];
  const units = [];
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/);
  lines.forEach((raw, i) => {
    const ln = i + 1;
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const m = line.match(LINE_RE);
    if (!m) {
      issues.push({ line: ln, level: "error", message: `Cannot read this line (expected "[mm:ss.mmm - mm:ss.mmm] ${labelsOf(L).en} | text"): ${line.slice(0, 60)}` });
      return;
    }
    const start = parseTime(m[1]);
    const end = parseTime(m[2]);
    let lang = roleOfTag(m[3], L);
    if (!lang) {
      const lab = labelsOf(L);
      issues.push({ line: ln, level: "error", message: `Unknown language tag "${m[3]}" — use ${lab.en}${L && L.off ? "" : ` or ${lab.ar}`}${L && L.ignore === "ur" ? "" : " or UR"}.` });
      return;
    }
    const isQuran = m[3].toUpperCase() === QURAN_TAG;
    let body = isQuran ? stripVerseNumber(m[5]).trim() : mask && lang !== "ur" ? maskIgnoredScript(m[5].trim(), L) : m[5].trim(); // letters of the ignored language typed or pasted here become "…" too (a recognised recitation keeps its text: it is the exact text)
    if (lang !== "ar" && (!L || !L.off) && body === HIDDEN) {
      // a line of the dubbed language that holds nothing but ignored-language letters is really ignored speech → kept, not dubbed
      issues.push({ line: ln, level: "warn", message: "Only Arabic letters under the dubbed-language tag — treated as the ignored language (kept in the original voice)." });
      lang = "ar";
    }
    if (lang === "ar" && body === HIDDEN) body = "";
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      issues.push({ line: ln, level: "error", message: "Invalid time." });
      return;
    }
    if (end <= start) {
      issues.push({ line: ln, level: "error", message: "End time must be after start time." });
      return;
    }
    if (duration && end > duration + 0.5) issues.push({ line: ln, level: "warn", message: `Ends after the audio (${formatTime(duration)}); it will be clamped.` });
    if (lang === "ar" && end - start < 0.15) issues.push({ line: ln, level: "warn", message: "Arabic clip shorter than 0.15 s — probably a mistake." });
    if (lang === "ar" && end - start > 60) issues.push({ line: ln, level: "warn", message: "Arabic clip longer than 60 s." });
    // Batch v0.8.0: lines added for uncovered sound carry "???" so a forgotten one cannot slip through as a translated "???".
    if (lang !== "ar" && body === "???") {
      issues.push({ line: ln, level: "error", message: "Type what is said here (an English word the tool missed) — or delete the line if it is only noise." });
      return;
    }
    if (lang !== "ar" && !body) {
      issues.push({ line: ln, level: "warn", message: "Empty text on a non-Arabic line — line ignored." });
      return;
    }
    units.push({ lang, start, end: duration ? Math.min(end, duration) : end, text: body, _line: ln, _unsure: Boolean(m[4]), ...(isQuran && body && body !== HIDDEN ? { quran: {} } : {}) });
  });

  units.sort((a, b) => a.start - b.start);
  for (let i = 1; i < units.length; i++) {
    const prev = units[i - 1];
    const cur = units[i];
    if (cur.start < prev.end - 0.05) {
      issues.push({ line: cur._line, level: units[i].lang === "ar" || prev.lang === "ar" ? "error" : "warn", message: `Overlaps the previous line (line ${prev._line}) by ${(prev.end - cur.start).toFixed(2)} s.` });
    }
  }
  if (!units.length) issues.push({ line: 0, level: "error", message: "The file contains no usable lines." });
  const clean = units.map(({ _line, _unsure, ...u }, i) => ({ id: `u${String(i + 1).padStart(3, "0")}`, ...u, uncertain: _unsure }));
  return { units: clean, issues };
}
