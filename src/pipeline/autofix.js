// autofix.js — repairs the review file AFTER step 1, with NO new listening and no transcription engine involved.
//
//   find     : a line whose words use both scripts (Arabic letters + Latin letters) — read from the text itself.
//   split    : by the script of its words → runs (English / Arabic / …).
//   place    : where in time does the switch happen? ESTIMATED from the text: how long each run should take at THIS speaker's
//              own speed (letters per second of SOUND, measured on the clean English and clean Arabic lines of the same file; pauses do not
//              count as speech); then snapped to the nearest real
//              pause found in the original audio (ffmpeg only — fractions of a second per line). With no pause nearby, the estimate
//              is used and shifted a little toward the English side so the Arabic is not clipped.
//   result   : every new line is marked "?" — it is an estimate, listen to it. Lines that are not mixed are never touched.
// It works on any review file, including one made by an older run.
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, mapLimit } from "../utils/ffmpeg.js";
import { parseSilences } from "./chunker.js";
import { scriptRuns, DEFAULT_SCRIPTS } from "./mixed.js";
import { scriptRegex } from "./languages.js";
import { findKeepPhrases, parseCustomPhrases } from "./keepPhrases.js";
import { jobPath } from "../jobs.js";

// Arabic BASE letters only: diacritics (tashkeel) and tatweel are not letters — the text of one line may have them and another not.
const AR_RE = /[\u0621-\u063F\u0641-\u064A\u066E-\u06D3\u06FA-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LAT_RE = /[A-Za-z]/g;
/** The letters that COUNT for the pace of a script (Arabic: base letters only, as above). v1.0.0: any script pair. */
const countRe = (script) => (script === "arabic" ? AR_RE : script === "latin" ? LAT_RE : scriptRegex(script) || /$^/g);
const regexesOf = (sc) => ({ dubRe: countRe(sc.dub), ignoreRe: countRe(sc.ignore) });
const letters = (s, re) => (String(s).match(re) || []).length;
const asWords = (text) => String(text).split(/\s+/).filter(Boolean).map((word) => ({ word, start: 0, end: 0 }));
const r3 = (x) => Math.round(x * 1000) / 1000;
const DEFAULT_ARABIC_SLOWER = 2; // recited Arabic: about half as many letters per second of SOUND as the speaker's English

/**
 * The stretches of a line, in order: English / kept speech. Kept = Arabic script, or an Arabic phrase Whisper spelled in Latin letters
 * (the Salam greeting, plus the phrases the user listed). `pace` says which speed the text is spoken at (Latin letters → speech pace,
 * Arabic script → recitation pace), because a Latin-spelled greeting is spoken like speech, not like a recitation.
 * v0.8.0: the greeting was missing here, so it was translated and replaced by Urdu.
 */
export function buildRuns(text, custom = [], sc = DEFAULT_SCRIPTS) {
  const runs = [];
  const salam = sc.dub === "latin" && sc.ignore === "arabic"; // the Latin-spelled Salam greeting only exists for this pair
  for (const r of scriptRuns(asWords(text), { scripts: sc })) {
    if (r.lang !== "en") { runs.push({ lang: "ar", parts: [{ words: r.words, pace: "ar" }] }); continue; }
    const ranges = salam ? findKeepPhrases(r.words.map((w) => w.word), custom) : [];
    let pos = 0;
    for (const { from, to } of ranges) {
      if (from > pos) runs.push({ lang: "en", parts: [{ words: r.words.slice(pos, from), pace: "en" }] });
      runs.push({ lang: "ar", parts: [{ words: r.words.slice(from, to), pace: "en" }] });
      pos = to;
    }
    if (pos < r.words.length) runs.push({ lang: "en", parts: [{ words: r.words.slice(pos), pace: "en" }] });
  }
  const merged = []; // neighbours with the same language are one stretch
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && last.lang === r.lang) last.parts.push(...r.parts);
    else merged.push({ lang: r.lang, parts: [...r.parts] });
  }
  return merged;
}
const runWords = (r) => r.parts.flatMap((p) => p.words);
const runText = (r) => runWords(r).map((w) => w.word).join(" ").replace(/\s+/g, " ").trim();

/** Lines that need splitting (English + Arabic mixed) or relabelling (a line that is only the greeting). */
export function findMixedLines(units, custom = [], sc = DEFAULT_SCRIPTS) {
  return units.filter((u) => {
    if ((u.lang !== "en" && u.lang !== "ar") || !u.text) return false;
    const runs = buildRuns(u.text, custom, sc);
    return runs.length > 1 || (runs.length === 1 && runs[0].lang !== u.lang);
  });
}

// ----- sound time -----------------------------------------------------------------------------------------------------
// Pauses and breaths inside a line must not count as speech: recited Arabic in particular is full of them. Both the pace and the
// placement of the switch are therefore reckoned on SOUND time (the span minus its pauses of 0.15 s or more).
const MIN_PAUSE = 0.15;
/** Intervals of sound inside [0, dur], given the silences found in it. */
export function soundIntervals(silences, dur, minPause = MIN_PAUSE) {
  const pauses = [...silences].filter((x) => x.end - x.start >= minPause).sort((a, b) => a.start - b.start);
  const out = [];
  let cur = 0;
  for (const p of pauses) {
    if (p.start > cur + 1e-6) out.push([cur, Math.min(p.start, dur)]);
    cur = Math.max(cur, p.end);
  }
  if (cur < dur - 1e-6) out.push([cur, dur]);
  return out;
}
const soundTotal = (iv) => iv.reduce((a, [x, y]) => a + (y - x), 0);
/** Time at which `target` seconds of sound have gone by. */
export function timeAtSound(iv, target) {
  let left = target;
  for (const [x, y] of iv) {
    if (left <= y - x) return x + left;
    left -= y - x;
  }
  return iv.length ? iv[iv.length - 1][1] : 0;
}

/** Pure: pace from measurements [{lang, letters, soundSec}] — letters per second of sound, per language. */
export function paceFromMeasurements(ms) {
  const sum = { en: { l: 0, t: 0, n: 0 }, ar: { l: 0, t: 0, n: 0 } };
  for (const m of ms) { sum[m.lang].l += m.letters; sum[m.lang].t += m.soundSec; sum[m.lang].n++; }
  const en = sum.en.n >= 3 && sum.en.t > 0 ? sum.en.l / sum.en.t : 14;
  const ar = sum.ar.n >= 3 && sum.ar.t > 0 ? sum.ar.l / sum.ar.t : en / DEFAULT_ARABIC_SLOWER;
  return { en, ar, measured: { en: sum.en.n, ar: sum.ar.n } };
}

/**
 * This speaker's pace, measured on lines that are NOT mixed: letters per second of SOUND, for English and for Arabic.
 * Up to `max` lines per language, spread over the file; each costs one short ffmpeg call.
 * @param rawUnits optional: the original transcript (its Arabic lines still have their text when the review file hides it)
 */
export async function measurePace({ job, units, rawUnits = [], settings, max = 14, onStatus = () => {}, scripts = DEFAULT_SCRIPTS }) {
  const { dubRe: LAT_RE, ignoreRe: AR_RE } = regexesOf(scripts);
  const custom = parseCustomPhrases(settings.keepPhrases);
  const textOf = (u) => u.text || rawUnits.find((r) => Math.abs(r.start - u.start) < 0.02 && Math.abs(r.end - u.end) < 0.02)?.text || "";
  const pick = (lang) => {
    const ok = units.map((u) => ({ u, text: textOf(u) })).filter(({ u, text }) => u.lang === lang && u.end - u.start >= 1.2 && buildRuns(text, custom, scripts).length <= 1 && letters(text, lang === "en" ? LAT_RE : AR_RE) >= 8);
    if (ok.length <= max) return ok;
    return Array.from({ length: max }, (_, i) => ok[Math.floor((i * ok.length) / max)]);
  };
  const chosen = [...pick("en").map((x) => ({ ...x, lang: "en" })), ...pick("ar").map((x) => ({ ...x, lang: "ar" }))];
  if (!chosen.length) return paceFromMeasurements([]);
  const dir = jobPath(job, "work", "autofix");
  await fs.mkdir(dir, { recursive: true });
  const original = jobPath(job, "original_audio.wav");
  onStatus("Measuring this speaker's pace …");
  const ms = await mapLimit(chosen, 4, async ({ u, text, lang }, i) => {
    const f = path.join(dir, `pace${i}.wav`);
    await ffmpeg(["-ss", String(u.start), "-t", String(u.end - u.start), "-i", original, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", f]);
    const r = await ffmpeg(["-i", f, "-af", `silencedetect=noise=${settings.silenceDb}dB:d=${MIN_PAUSE}`, "-f", "null", "-"]);
    const sound = soundTotal(soundIntervals(parseSilences(r.stderr, u.end - u.start), u.end - u.start));
    return { lang, letters: letters(text, lang === "en" ? LAT_RE : AR_RE), soundSec: Math.max(0.3, sound) };
  });
  return paceFromMeasurements(ms);
}

/**
 * Splits one mixed line into runs and places the cuts (see the header). Returns null if the line is not mixed.
 * @param silences silences inside the span, RELATIVE to its start (fine: ≥ 0.05 s)
 * @param rates    from calibrate()
 */
export function splitByText(unit, silences = [], rates = { en: 14, ar: 7 }, custom = [], sc = DEFAULT_SCRIPTS) {
  const { dubRe: LAT_RE, ignoreRe: AR_RE } = regexesOf(sc);
  const runs = buildRuns(unit.text, custom, sc);
  if (!runs.length) return null;
  if (runs.length === 1) { // the whole line is the greeting (or all English words in a line tagged Arabic): just relabel it
    if (runs[0].lang === unit.lang) return null;
    return [{ lang: runs[0].lang, approx: false, start: unit.start, end: unit.end, text: runText(runs[0]), snapped: true, uncertainty: 0 }];
  }
  const dur = unit.end - unit.start;
  const iv = soundIntervals(silences, dur);
  const S = soundTotal(iv) || dur;
  const sound = iv.length ? iv : [[0, dur]];
  // expected sound time of each run at this speaker's pace, scaled to the sound the span really holds
  const expect = runs.map((r) => r.parts.reduce((a, p) => a + letters(p.words.map((w) => w.word).join(""), p.pace === "ar" ? AR_RE : LAT_RE) / rates[p.pace], 0));
  const total = expect.reduce((a, b) => a + b, 0) || 1;
  const s0 = sound[0][0];
  const s1 = sound[sound.length - 1][1];
  const inner = silences.filter((x) => x.end - x.start >= 0.05 && x.start > s0 + 0.05 && x.end < s1 - 0.05);
  const tol = Math.max(0.5, 0.12 * (s1 - s0)); // how far from the estimate a pause may be and still be taken as the switch
  const MARGIN = Math.min(0.8, Math.max(0.15, 0.04 * (s1 - s0))); // no pause found: lean toward the English side (longer span → less sure)
  const cuts = [];
  const how = [];
  let acc = 0;
  for (let i = 0; i < runs.length - 1; i++) {
    acc += expect[i];
    const est = timeAtSound(sound, (S * acc) / total);
    const score = (x) => Math.abs((x.start + x.end) / 2 - est) - 0.5 * (x.end - x.start); // nearest, longer pauses preferred
    const near = inner.filter((x) => Math.abs((x.start + x.end) / 2 - est) <= tol + (x.end - x.start) / 2).sort((a, b) => score(a) - score(b))[0];
    let t;
    if (near) { t = (near.start + near.end) / 2; how.push("pause"); }
    else {
      t = est + (runs[i].lang === "ar" ? MARGIN : runs[i + 1].lang === "ar" ? -MARGIN : 0);
      how.push("estimate");
    }
    cuts.push(Math.min(dur - 0.05, Math.max((cuts[cuts.length - 1] ?? 0) + 0.05, t)));
  }
  return runs.map((r, i) => ({
    lang: r.lang, approx: true,
    start: r3(unit.start + (i === 0 ? 0 : cuts[i - 1])),
    end: r3(i === runs.length - 1 ? unit.end : unit.start + cuts[i]),
    text: runText(r),
    snapped: i < runs.length - 1 ? how[i] === "pause" : how[i - 1] === "pause",
    uncertainty: r3(tol),
  }));
}

/**
 * @returns {{units:object[], fixed:{before:object, after:object[]}[], failed:object[], rates:object}}
 */
export async function repairMixed({ job, units, rawUnits = [], settings, onStatus = () => {}, scripts = DEFAULT_SCRIPTS }) {
  const custom = parseCustomPhrases(settings.keepPhrases);
  const cands = findMixedLines(units, custom, scripts);
  if (!cands.length) return { units, fixed: [], failed: [], rates: paceFromMeasurements([]) };
  const rates = await measurePace({ job, units, rawUnits, settings, onStatus, scripts });

  const dir = jobPath(job, "work", "autofix");
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const original = jobPath(job, "original_audio.wav");
  onStatus(`Looking for pauses inside ${cands.length} mixed line(s) …`);
  const silences = await mapLimit(cands, 4, async (u, i) => {
    const f = path.join(dir, `m${i}.wav`);
    await ffmpeg(["-ss", String(u.start), "-t", String(u.end - u.start), "-i", original, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", f]);
    const r = await ffmpeg(["-i", f, "-af", `silencedetect=noise=${settings.silenceDb}dB:d=0.05`, "-f", "null", "-"]);
    return parseSilences(r.stderr, u.end - u.start);
  });

  const fixed = [];
  const failed = [];
  const replace = new Map();
  cands.forEach((u, i) => {
    const parts = splitByText(u, silences[i], rates, custom, scripts);
    if (!parts) { failed.push(u); return; }
    const after = parts.map((p) => ({ lang: p.lang, start: p.start, end: p.end, text: p.text, uncertain: true, snapped: p.snapped, uncertainty: p.uncertainty }));
    replace.set(u, after);
    fixed.push({ before: u, after });
  });
  const out = units.flatMap((u) => replace.get(u) || [u]).map((u, i) => ({ ...u, id: `u${String(i + 1).padStart(3, "0")}` }));
  return { units: out, fixed, failed, rates };
}
