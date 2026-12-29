// roomMatch.js — v1.1.0: "match the room": (1) ROOM TONE — where the original speech is muted, the room's own background sound is laid back (a real quiet stretch of the
// recording, looped), so the dub does not sit in a dead-silent hole; (2) REVERB — an estimate of how long the room rings (from how fast the sound dies after the speaker stops)
// and a light matching reverb on the dubbed voice (a few short echoes added to it with ffmpeg's aecho filter; the voice itself is passed through unchanged).
// HONEST LIMITS: both are APPROXIMATIONS from the recording itself. The reverb amount is a rule of thumb (not a measured wet/dry ratio), the room tone is a short loop of a real pause
// (so it can repeat audibly if the recording is very quiet/very noisy), and none of it can remove noise already inside the original speech. Not yet heard on a real video.
// Every function that touches ffmpeg takes an injectable `ffmpeg` (like toneMatch.js).
import path from "node:path";
import fs from "node:fs/promises";
import { ffmpeg as realFfmpeg } from "../utils/ffmpeg.js";
import { parseMeanVolume } from "./toneMatch.js";
import config from "../config.js";

export const MIN_TONE_SEC = 0.5;   // the shortest stretch that can serve as room tone
export const TONE_CLIP_SEC = 1.6;  // the loop is this long at most
export const RT_MIN = 0.2, RT_MAX = 1.5;
const T1 = [0.05, 0.2], T2 = [0.4, 0.55]; // the two windows (seconds after the speaker stops) between which the decay is measured

/** Stretches with no event at all (no speech in the transcript) of at least `minLen`. Pure. */
export function findGaps(events, duration, minLen = MIN_TONE_SEC + 0.2) {
  const ev = [...events].filter((e) => Number.isFinite(e.start) && Number.isFinite(e.end)).sort((a, b) => a.start - b.start);
  const gaps = [];
  let cursor = 0;
  for (const e of ev) {
    if (e.start - cursor >= minLen) gaps.push({ start: cursor, end: e.start, after: cursor > 0 ? cursor : null });
    cursor = Math.max(cursor, e.end);
  }
  if (duration - cursor >= minLen) gaps.push({ start: cursor, end: duration, after: cursor > 0 ? cursor : null });
  return gaps;
}

/** The quietest measured gap → { start, end, level } or null. `measures` = [{start,end,level}] (level in dB, null = unreadable). Pure. */
export function pickQuietest(measures) {
  const ok = measures.filter((m) => Number.isFinite(m.level) && m.end - m.start >= MIN_TONE_SEC);
  if (!ok.length) return null;
  return ok.reduce((a, b) => (b.level < a.level ? b : a));
}

/** Decay in dB per second between two level readings dt seconds apart; null when the sound did not die (or the floor was reached). Pure. */
export function decayRate(l1, l2, dt, floor = -Infinity) {
  if (![l1, l2, dt].every(Number.isFinite) || dt <= 0) return null;
  if (l2 <= floor + 3) return null; // the second reading is already the noise floor: the real decay is faster than this can show
  const r = (l1 - l2) / dt;
  return r > 0 ? r : null;
}

/** Median of numbers (null for none). Pure. */
export const median = (a) => {
  const v = a.filter(Number.isFinite).sort((x, y) => x - y);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** Time to fall 60 dB for a measured decay rate, limited to what is plausible. Null = a dry room (nothing to add). Pure. */
export function rt60From(rate) {
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const rt = 60 / rate;
  return rt < RT_MIN ? null : Math.min(RT_MAX, rt);
}

/** How much reverb to add (0–1 wet gain) for a room that rings `rt60` seconds. A rule of thumb, kept light on purpose. Pure. */
export const wetFor = (rt60) => (rt60 ? +Math.min(0.35, 0.08 + 0.22 * rt60).toFixed(2) : 0);

// v1.6.2: the reverb is plain echoes ADDED to the voice. The earlier convolution filter (afir) returned only the processed sound, scaled down to
// near silence, so a whole dub could be inaudible. aecho keeps the direct voice by construction and behaves the same in every ffmpeg version.
const ECHO_MS = [23, 37, 53, 71, 97, 127];

/** The ffmpeg filter that puts a room of `rt60` seconds around the voice. The echoes together carry `wet`² of the voice's energy. Pure. */
export function reverbFilter(rt60, wet) {
  const delays = ECHO_MS.filter((ms) => ms < rt60 * 1000);
  const shape = delays.map((ms) => Math.exp((-6.9078 * ms) / 1000 / rt60));
  const norm = Math.sqrt(shape.reduce((a, g) => a + g * g, 0));
  const gains = shape.map((g) => Math.max(0.001, (g / norm) * wet).toFixed(3));
  return `aformat=sample_fmts=fltp,aecho=1:1:${delays.join("|")}:${gains.join("|")}`;
}

async function levelOf(file, start, dur, ffmpeg) {
  const r = await ffmpeg(["-ss", String(Math.max(0, start)), "-t", String(dur), "-i", file, "-af", "volumedetect", "-f", "null", "-"]);
  return parseMeanVolume(r.stderr);
}

/**
 * Looks at the original recording and returns { tone, reverb, notes }.
 *  tone   = { file, level, length } a quiet stretch cut out as a mono-to-stereo wav (null when none is usable)
 *  reverb = { rt60, wet } or null (dry room, or too little to judge)
 * @param events all events of the timeline (speech anywhere: used to find real pauses); duration in seconds of the original audio
 */
export async function matchRoom({ originalAudio, events, duration, workDir, ffmpeg = realFfmpeg, wantTone = true, wantReverb = true, maxProbes = 12 }) {
  await fs.mkdir(workDir, { recursive: true });
  const notes = [];
  const gaps = findGaps(events, duration);
  let tone = null;
  if (wantTone) {
    const probes = gaps.slice(0, maxProbes);
    const measured = [];
    for (const g of probes) measured.push({ ...g, level: await levelOf(originalAudio, g.start + 0.1, Math.min(2, g.end - g.start - 0.2), ffmpeg), end: g.end });
    const q = pickQuietest(measured);
    if (q) {
      const len = Math.min(TONE_CLIP_SEC, q.end - q.start - 0.2);
      const file = path.join(workDir, "roomtone.wav");
      await ffmpeg(["-ss", String(q.start + 0.1), "-t", String(len), "-i", originalAudio, "-af", `aformat=sample_fmts=s16:sample_rates=${config.audio.mixRate}:channel_layouts=stereo`, "-c:a", "pcm_s16le", file]);
      tone = { file, level: q.level, length: len };
      notes.push(`Room tone: a ${len.toFixed(1)} s quiet stretch of the original (${q.level.toFixed(0)} dB) fills the muted speech.`);
    } else notes.push("Room tone: no quiet stretch long enough in the original — skipped.");
  }
  let reverb = null;
  if (wantReverb) {
    const floor = tone?.level ?? -Infinity;
    const rates = [];
    const after = gaps.filter((g) => g.after !== null && g.end - g.start >= T2[1] + 0.1).slice(0, maxProbes);
    for (const g of after) {
      const l1 = await levelOf(originalAudio, g.start + T1[0], T1[1] - T1[0], ffmpeg);
      const l2 = await levelOf(originalAudio, g.start + T2[0], T2[1] - T2[0], ffmpeg);
      const r = decayRate(l1, l2, (T2[0] + T2[1] - T1[0] - T1[1]) / 2, floor);
      if (r !== null) rates.push(r);
    }
    const rate = rates.length >= 3 ? median(rates) : null;
    const rt60 = rate === null ? null : rt60From(rate);
    if (rt60) {
      reverb = { rt60, wet: wetFor(rt60) };
      notes.push(`Reverb: the room rings about ${rt60.toFixed(2)} s (from ${rates.length} pauses); a light matching reverb (${Math.round(reverb.wet * 100)} %) is added to the dubbed voice.`);
    } else notes.push(rate === null ? "Reverb: too few clean pauses to judge the room — none added." : "Reverb: the room is dry — none added.");
  }
  return { tone, reverb, notes };
}

/** One clip of room tone that covers [start,end] (looped, with short fades). Returns the wav path. */
export async function makeToneFill(tone, dur, out, { ffmpeg = realFfmpeg } = {}) {
  const f = Math.min(0.05, dur / 4);
  await ffmpeg(["-stream_loop", "-1", "-i", tone.file, "-t", dur.toFixed(3), "-af", `afade=t=in:d=${f.toFixed(3)},afade=t=out:st=${Math.max(0, dur - f).toFixed(3)}:d=${f.toFixed(3)}`, "-c:a", "pcm_s16le", out]);
  return out;
}

/** One line per result for the report. Pure. */
export const roomSummary = (r) => (r?.notes?.length ? r.notes : ["Room: nothing matched."]);
