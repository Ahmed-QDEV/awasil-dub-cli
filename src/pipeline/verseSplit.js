// verseSplit.js — v1.6.0: a recited verse INSIDE a sentence (a lecture: "Allah says: <verse>. This means …") is split from the words around it, so that the verse stays in the
// original voice and the rest is dubbed.
//
// The speech engine gives one line for the whole breath; quran.js says which words of it are the verse (mode "embedded"). This file turns that into separate lines and puts the cuts
// in time, from the text alone (no new listening): how long each stretch should take at THIS speaker's own pace (letters per second of sound: ordinary speech is faster than a recitation),
// then snapped to the nearest real pause found in the audio (ffmpeg silencedetect). With no pause nearby the estimate is used, shifted toward the speech so that the verse is not clipped.
// Every new line is marked "?": the cut is an estimate — listen to it in step 2.
// Same idea as autofix.js (mixed English/Arabic lines); the pure functions are tested directly, only `splitEmbedded` touches ffmpeg.
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, mapLimit } from "../utils/ffmpeg.js";
import { parseSilences } from "./chunker.js";
import { soundIntervals, timeAtSound } from "./autofix.js";
import { reduceWord } from "./quran.js";
import { jobPath } from "../jobs.js";

const MIN_PAUSE = 0.15;
const r3 = (x) => Math.round(x * 1000) / 1000;
/** Letters of a written word (no marks). */
const lettersOf = (word) => reduceWord(word).length;
/** Recited Arabic: about half as many letters per second of SOUND as ordinary speech (the default when too few lines are available to measure). */
export const RECITATION_SLOWER = 2;
export const DEFAULT_SPEECH_RATE = 13;

/**
 * The stretches of a unit, in order: speech (dubbed) and verse (kept). Pure.
 * @param {{text:string}} unit
 * @param {{tokens:string[], pieces:{text:string, partial:boolean, matched:number, sim:number, tokFrom:number, tokTo:number}[]}} match  from matchQuran(), mode "embedded"
 * @returns {{kind:"speech"|"verse", text:string, letters:number, partial?:boolean, matched?:number, sim?:number}[]}
 */
export function partsOf(unit, match) {
  const tokens = match.tokens ?? String(unit.text ?? "").split(/\s+/).filter(Boolean);
  const pieces = [...match.pieces].sort((a, b) => a.tokFrom - b.tokFrom);
  const runs = [];
  const speech = (from, to) => {
    if (to < from) return;
    const words = tokens.slice(from, to + 1);
    runs.push({ kind: "speech", text: words.join(" "), letters: words.reduce((a, w) => a + lettersOf(w), 0) });
  };
  let at = 0;
  for (const p of pieces) {
    speech(at, p.tokFrom - 1);
    const words = tokens.slice(p.tokFrom, p.tokTo + 1);
    const last = runs[runs.length - 1];
    const part = { kind: "verse", text: p.text, letters: words.reduce((a, w) => a + lettersOf(w), 0), partial: p.partial, matched: p.matched, sim: p.sim };
    if (last && last.kind === "verse") { // verses recited one after the other are one kept stretch
      last.text = `${last.text} ${part.text}`; last.letters += part.letters; last.partial = last.partial || part.partial;
      last.sim = (last.sim * last.matched + part.sim * part.matched) / (last.matched + part.matched); last.matched += part.matched;
    } else runs.push(part);
    at = p.tokTo + 1;
  }
  speech(at, tokens.length - 1);
  return runs;
}

/**
 * Where the cuts fall, in seconds from the start of the unit. Pure.
 * @param {{kind:string, letters:number}[]} runs  from partsOf()
 * @param {{start:number, end:number}[]} silences  silences INSIDE the unit, relative to its start (fine ones: ≥ 0.05 s)
 * @param {number} dur  length of the unit
 * @param {{speech:number, verse:number}} rates  letters per second of sound
 * @returns {{cuts:number[], how:("pause"|"estimate")[], tol:number}}
 */
export function placeCuts(runs, silences, dur, rates) {
  const iv = soundIntervals(silences, dur, MIN_PAUSE);
  const sound = iv.length ? iv : [[0, dur]];
  const S = sound.reduce((a, [x, y]) => a + (y - x), 0) || dur;
  const expect = runs.map((r) => r.letters / (r.kind === "verse" ? rates.verse : rates.speech));
  const total = expect.reduce((a, b) => a + b, 0) || 1;
  const s0 = sound[0][0];
  const s1 = sound[sound.length - 1][1];
  const inner = silences.filter((x) => x.end - x.start >= 0.05 && x.start > s0 + 0.05 && x.end < s1 - 0.05);
  const tol = Math.max(0.5, 0.12 * (s1 - s0)); // how far from the estimate a pause may be and still be taken as the cut
  const MARGIN = Math.min(0.8, Math.max(0.15, 0.04 * (s1 - s0))); // no pause found: lean toward the speech, so the verse is not clipped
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
      t = est + (runs[i].kind === "verse" ? MARGIN : -MARGIN); // verse → speech: the verse may run a little longer; speech → verse: it may start a little earlier
      how.push("estimate");
    }
    cuts.push(Math.min(dur - 0.05, Math.max((cuts[cuts.length - 1] ?? 0) + 0.05, t)));
  }
  return { cuts, how, tol };
}

/**
 * One unit → its lines. Speech keeps the unit's role; a verse becomes a kept line ("ar") with the exact text and `quran`. All are marked uncertain (the cuts are estimates). Pure.
 * @returns {object[]}
 */
export function splitUnit(unit, match, silences, rates) {
  const runs = partsOf(unit, match);
  const dur = unit.end - unit.start;
  if (runs.length < 2 && runs[0]?.kind !== "verse") return [{ ...unit }];
  const { cuts, how, tol } = placeCuts(runs, silences, dur, rates);
  return runs.map((r, i) => {
    const start = r3(unit.start + (i === 0 ? 0 : cuts[i - 1]));
    const end = r3(i === runs.length - 1 ? unit.end : unit.start + cuts[i]);
    const snapped = i < runs.length - 1 ? how[i] === "pause" : i > 0 && how[i - 1] === "pause";
    const base = { start, end, text: r.text, uncertain: true, snapped, uncertainty: r3(tol) };
    return r.kind === "verse"
      ? { ...base, lang: "ar", quran: { partial: Boolean(r.partial), coverage: 1, sim: Math.round(r.sim * 100) / 100, embedded: true } }
      : { ...base, lang: unit.lang };
  });
}

/** The speaker's pace from measurements [{kind, letters, soundSec}] → letters per second of sound. Pure. */
export function ratesFromMeasurements(ms) {
  const sum = { speech: { l: 0, t: 0, n: 0 }, verse: { l: 0, t: 0, n: 0 } };
  for (const m of ms) { sum[m.kind].l += m.letters; sum[m.kind].t += m.soundSec; sum[m.kind].n++; }
  const speech = sum.speech.n >= 3 && sum.speech.t > 0 ? sum.speech.l / sum.speech.t : DEFAULT_SPEECH_RATE;
  const verse = sum.verse.n >= 2 && sum.verse.t > 0 ? sum.verse.l / sum.verse.t : speech / RECITATION_SLOWER;
  return { speech, verse, measured: { speech: sum.speech.n, verse: sum.verse.n } };
}

/**
 * Splits the units that hold a verse inside a sentence. `embedded` = markVerses().embedded. Uses the original audio of the job (ffmpeg only).
 * @returns {Promise<{units:object[], split:number, verses:number, rates:object}>}
 */
export async function splitEmbedded({ job, units, embedded, settings, onStatus = () => {}, measureMax = 10 }) {
  if (!embedded.length) return { units, split: 0, verses: 0, rates: ratesFromMeasurements([]) };
  const dir = jobPath(job, "work", "versesplit");
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const original = jobPath(job, "original_audio.wav");
  const cut = async (u, name) => {
    const f = path.join(dir, name);
    await ffmpeg(["-ss", String(u.start), "-t", String(u.end - u.start), "-i", original, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", f]);
    return f;
  };
  const silencesOf = async (u, name, d) => {
    const f = await cut(u, name);
    const r = await ffmpeg(["-i", f, "-af", `silencedetect=noise=${settings.silenceDb}dB:d=${d}`, "-f", "null", "-"]);
    return parseSilences(r.stderr, u.end - u.start);
  };
  // the speaker's pace: lines that are only speech, lines that are only a verse
  const ids = new Set(embedded.map((e) => e.id));
  const spread = (list) => (list.length <= measureMax ? list : Array.from({ length: measureMax }, (_, i) => list[Math.floor((i * list.length) / measureMax)]));
  const speechOnly = spread(units.filter((u) => u.lang !== "ar" && !ids.has(u.id) && u.end - u.start >= 1.2 && lettersTotal(u.text) >= 8));
  const verseOnly = spread(units.filter((u) => u.quran && !u.quran.embedded && u.end - u.start >= 1.2 && lettersTotal(u.text) >= 8));
  onStatus("Measuring this speaker's pace …");
  const ms = await mapLimit([...speechOnly.map((u) => ({ u, kind: "speech" })), ...verseOnly.map((u) => ({ u, kind: "verse" }))], 4, async ({ u, kind }, i) => {
    const sil = await silencesOf(u, `pace${i}.wav`, MIN_PAUSE);
    const sound = soundIntervals(sil, u.end - u.start, MIN_PAUSE).reduce((a, [x, y]) => a + (y - x), 0);
    return { kind, letters: lettersTotal(u.text), soundSec: Math.max(0.3, sound) };
  });
  const rates = ratesFromMeasurements(ms);
  onStatus(`Looking for pauses inside ${embedded.length} line(s) that hold a verse …`);
  const byId = new Map(embedded.map((e) => [e.id, e.match]));
  const targets = units.filter((u) => byId.has(u.id));
  const silences = await mapLimit(targets, 4, (u, i) => silencesOf(u, `v${i}.wav`, 0.05));
  const replace = new Map();
  let verses = 0;
  targets.forEach((u, i) => {
    const parts = splitUnit(u, byId.get(u.id), silences[i], rates);
    verses += parts.filter((p) => p.quran).length;
    replace.set(u, parts);
  });
  const out = units.flatMap((u) => replace.get(u) || [u]).map((u, i) => ({ ...u, id: `u${String(i + 1).padStart(3, "0")}` }));
  return { units: out, split: targets.length, verses, rates };
}
const lettersTotal = (text) => String(text ?? "").split(/\s+/).reduce((a, w) => a + lettersOf(w), 0);
