// toneMatch.js — v1.1.0: "match the tone": the dubbed voice gets the same broad spectral balance (bass / warmth / presence / air) as the speaker's recording.
// How: the average level in 7 octave bands is measured on a sample of the ORIGINAL speech (the English being replaced) and on the dubbed clips; the difference
// (limited to ±MAX_DB, and with its average removed so the loudness does not change) becomes a chain of `equalizer` filters applied to every dubbed clip.
// HONEST LIMITS: this matches the tone (equalisation) ONLY. It does not copy the room (reverb), the microphone's character, or the noise; those are not done.
// Measuring uses ffmpeg (bandpass + volumedetect); every function that touches ffmpeg takes an injectable `run`.
import path from "node:path";
import fs from "node:fs/promises";
import { ffmpeg as realFfmpeg } from "../utils/ffmpeg.js";

export const BANDS = [125, 250, 500, 1000, 2000, 4000, 8000]; // centre frequencies, one octave wide each
export const MAX_DB = 6;
export const MIN_USEFUL_DB = 1; // if no band needs more than this, nothing is applied

/** mean_volume (dB) from ffmpeg's volumedetect output; null when the band is silent or unreadable. Pure. */
export function parseMeanVolume(stderr) {
  const m = /mean_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/.exec(String(stderr || ""));
  return !m || m[1] === "-inf" ? null : parseFloat(m[1]);
}

/**
 * Gains (dB per band) that bring `urdu` to the balance of `original`. Both are arrays of band levels (dB or null). Pure.
 * Bands with no measurement stay at 0. The average is removed (the tone changes, the loudness does not) and each gain is clamped to ±MAX_DB.
 */
export function toneGains(original, urdu, { maxDb = MAX_DB } = {}) {
  const raw = BANDS.map((_, i) => (Number.isFinite(original?.[i]) && Number.isFinite(urdu?.[i]) ? original[i] - urdu[i] : null));
  const known = raw.filter((v) => v !== null);
  if (known.length < 4) return BANDS.map(() => 0); // too little to trust
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  const clamped = raw.map((v) => (v === null ? null : Math.max(-maxDb, Math.min(maxDb, v - mean))));
  const mean2 = clamped.filter((v) => v !== null).reduce((a, b) => a + b, 0) / known.length; // clamping moved the average: centre again, so the loudness stays
  return clamped.map((v) => (v === null ? 0 : Math.max(-maxDb, Math.min(maxDb, +(v - mean2).toFixed(1)))));
}

/** The ffmpeg filter for those gains ("" when nothing is worth applying). Pure. */
export function eqFilter(gains) {
  if (!gains.some((g) => Math.abs(g) >= MIN_USEFUL_DB)) return "";
  return BANDS.map((f, i) => (Math.abs(gains[i]) >= 0.3 ? `equalizer=f=${f}:width_type=o:w=1:g=${gains[i]}` : null)).filter(Boolean).join(",");
}

/** Average level of each band of one audio file. */
export async function bandLevels(file, { ffmpeg = realFfmpeg } = {}) {
  const out = [];
  for (const f of BANDS) {
    const r = await ffmpeg(["-i", file, "-af", `bandpass=f=${f}:width_type=o:w=1,volumedetect`, "-f", "null", "-"]);
    out.push(parseMeanVolume(r.stderr));
  }
  return out;
}

/** Joins up to `max` pieces (files) into one probe file. */
async function joinProbe(files, out, { ffmpeg }) {
  const list = out.replace(/\.wav$/, ".txt");
  await fs.writeFile(list, files.map((f) => `file '${path.resolve(f).replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
  await ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out]);
  await fs.rm(list, { force: true });
  return out;
}

/**
 * Measures and returns { filter, gains, original, urdu } for a job. `spans` = the English stretches [{start,end}] (the longest are used), `clips` = the dubbed audio files.
 * Returns filter "" when nothing worth applying (or too little audio to judge).
 */
export async function matchTone({ originalAudio, spans, clips, workDir, ffmpeg = realFfmpeg, maxSpans = 8 }) {
  await fs.mkdir(workDir, { recursive: true });
  const longest = [...spans].filter((s) => s.end - s.start >= 0.8).sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, maxSpans);
  if (!longest.length || !clips.length) return { filter: "", gains: BANDS.map(() => 0), original: [], urdu: [], reason: "too little speech to compare" };
  const cuts = [];
  for (const [i, s] of longest.entries()) {
    const f = path.join(workDir, `tone_o${i}.wav`);
    await ffmpeg(["-ss", String(s.start), "-t", String(Math.min(8, s.end - s.start)), "-i", originalAudio, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", f]);
    cuts.push(f);
  }
  const o = await joinProbe(cuts, path.join(workDir, "tone_original.wav"), { ffmpeg });
  const u = await joinProbe(clips.slice(0, maxSpans), path.join(workDir, "tone_urdu.wav"), { ffmpeg });
  const original = await bandLevels(o, { ffmpeg });
  const urdu = await bandLevels(u, { ffmpeg });
  const gains = toneGains(original, urdu);
  return { filter: eqFilter(gains), gains, original, urdu };
}

/** One line for the report. Pure. */
export function toneSummary(r) {
  if (!r || !r.filter) return "Tone: the dubbed voice already had about the same balance as the original — nothing changed.";
  const parts = BANDS.map((f, i) => (Math.abs(r.gains[i]) >= MIN_USEFUL_DB ? `${f >= 1000 ? f / 1000 + "k" : f}Hz ${r.gains[i] > 0 ? "+" : ""}${r.gains[i]}dB` : null)).filter(Boolean);
  return `Tone matched to the original (equalisation only, not the room): ${parts.join(" · ")}.`;
}
