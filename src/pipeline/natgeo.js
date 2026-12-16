// natgeo.js — v1.0.0: the "National Geographic" dubbing style (voice-over-voice).
//
//   STANDARD (the tool's normal mode): the English being replaced is muted; only the Urdu is heard there.
//   NATGEO   : the ORIGINAL sound stays under the Urdu, faint, and the Urdu is clearly on top of it. Outside the English stretches nothing changes
//              (the Arabic that is kept, pauses, music — as recorded). The whole mix is finally set to broadcast loudness with a true-peak ceiling.
//
// WHERE THE NUMBERS COME FROM (be honest about it):
//   • National Geographic's OWN dubbing document is not public — it was searched for and NOT found. Nothing here is "exactly their spec".
//   • Loudness −24 LKFS (±2 LU) and a true peak of at most −2 dBTP: the US broadcast standard ATSC A/85 (CALM Act) that the Disney group's published
//     delivery specifications for TV follow (National Geographic belongs to that group). Netflix/Paramount/ESPN documents quote the same numbers.
//   • A foreground voice at least 7 LU above the background voice: Geary et al., "Loudness Differences for Voice-over-Voice Audio in TV and Streaming"
//     (Fraunhofer IIS, J. AES 2020) — listeners over 50 preferred at least 7 LU. The default here is 12 LU (clearly "faint").  That 12 is OUR choice.
//   Every number is a setting (natgeoBackgroundLu, natgeoTargetLufs, natgeoTruePeakDb) so a real specification can be typed in.
import path from "node:path";
import fs from "node:fs/promises";
import { ffmpeg, measureLufs, mapLimit } from "../utils/ffmpeg.js";

export const MIX_STYLES = {
  standard: "Standard — the English is removed, only the Urdu is heard there",
  natgeo: "National Geographic style — the original sound stays faint under the Urdu; broadcast loudness (−24 LKFS, peaks ≤ −2 dBTP)",
  news: "News style — the original sound is pushed almost to silence under the Urdu (about 28 LU below it); broadcast loudness",
};
/** The styles that keep the original under the Urdu (ducked) instead of muting it. */
export const isUnderlayStyle = (v) => v === "natgeo" || v === "news";
/** Per-style defaults for the duck depth. A news channel keeps the original barely audible, so its duck is far deeper than the documentary one. */
export const STYLE_DUCK = { natgeo: {}, news: { backgroundLu: 28, maxDuckDb: 45, leadInSec: 0.4, fallbackDb: -24 } };
export const MIX_DEFAULT = "standard";
export const normaliseMixStyle = (v) => (Object.hasOwn(MIX_STYLES, String(v)) ? String(v) : MIX_DEFAULT);

export const NATGEO_DEFAULTS = {
  backgroundLu: 15, // how much quieter than the Urdu the original is while the Urdu speaks (research: at least 7 for speech over speech; about 15 for speech over ambience; non-experts like more)
  leadInSec: 0.8, // the original is heard at FULL level this long before the Urdu begins (UN-style voice-over practice: 1–2 s; never more than a quarter of the English stretch)
  fallbackDb: -14, // attenuation used where the original span is too short to measure
  maxDuckDb: 30, // never attenuate by more than this
  leadSec: 0.12, // the duck starts this long before the English (never into the previous event)
  releaseSec: 0.45, // …and ends this long after the Urdu/English, then the original is back (never into the next event)
  targetLufs: -24,
  truePeakDb: -2,
  attackSec: 0.3, // fade down (smoother than before: 0.12 s was heard as a jump)
};

/** Setting keys → options. Pure. */
export function natgeoOptions(settings = {}, style = "natgeo") {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== "" && v !== null && v !== undefined ? Number(v) : d);
  return {
    ...NATGEO_DEFAULTS,
    ...(STYLE_DUCK[style] || {}),
    backgroundLu: n(style === "news" ? settings.newsBackgroundLu : settings.natgeoBackgroundLu, (STYLE_DUCK[style] || {}).backgroundLu ?? NATGEO_DEFAULTS.backgroundLu),
    targetLufs: n(settings.natgeoTargetLufs, NATGEO_DEFAULTS.targetLufs),
    truePeakDb: n(settings.natgeoTruePeakDb, NATGEO_DEFAULTS.truePeakDb),
  };
}

/**
 * The stretches of the original that are ducked: each English ("ur") event, from a little before it until a little after the later of its end and the end of its
 * Urdu clip — never into the neighbouring events (kept speech stays exactly as recorded). Pure.
 * @param events  ordered events (any timeline: original or warped)
 * @param plan    clips from planSchedule on the SAME timeline
 */
export function duckSpans({ events, plan, leadSec = NATGEO_DEFAULTS.leadSec, leadInSec = 0, releaseSec = NATGEO_DEFAULTS.releaseSec, audioDuration = Infinity }) {
  const clipOf = new Map(plan.map((c) => [c.ttsId, c]));
  const spans = [];
  events.forEach((e, i) => {
    if (e.type !== "ur") return;
    const c = clipOf.get(e.ttsId);
    const prevEnd = i > 0 ? events[i - 1].end : 0;
    const nextStart = events[i + 1]?.start ?? audioDuration;
    const urEnd = c ? (c.maxEnd ?? c.end) : e.end;
    const start = leadInSec > 0 ? Math.min(Math.max(prevEnd, c ? c.start : e.start), e.end) : Math.max(prevEnd, e.start - leadSec); // lead-in: the original stays at full level until the Urdu clip begins (the clip already waits, see schedule.js)
    const end = Math.min(nextStart, Math.max(e.end, urEnd) + releaseSec);
    if (end - start > 0.01) spans.push({ ttsId: e.ttsId, start, end, speechStart: e.start, speechEnd: Math.max(e.end, urEnd) });
  });
  return spans;
}

/** dB of attenuation that puts the original `backgroundLu` below the Urdu: gain = (urduLufs − LD) − originalLufs, never a boost. Pure. */
export function duckDb({ originalLufs, urduLufs, backgroundLu = NATGEO_DEFAULTS.backgroundLu, fallbackDb = NATGEO_DEFAULTS.fallbackDb, maxDuckDb = NATGEO_DEFAULTS.maxDuckDb }) {
  if (originalLufs === null || originalLufs === undefined || !Number.isFinite(originalLufs)) return -Math.abs(fallbackDb);
  const g = urduLufs - backgroundLu - originalLufs;
  return Math.max(-Math.abs(maxDuckDb), Math.min(0, g));
}

/** dB → linear amplitude. */
export const dbToLinear = (db) => 10 ** (db / 20);

/** Measures the original in each span and returns the `mutes` list for mixTimeline (gain < 1 = a duck). */
export async function buildDucks({ spans, originalAudio, probeDir, urduLufs, opts = NATGEO_DEFAULTS, onProgress = () => {} }) {
  await fs.mkdir(probeDir, { recursive: true });
  let done = 0;
  const gains = new Array(spans.length);
  await mapLimit(spans.map((s, i) => [s, i]), 4, async ([s, i]) => {
    let lufs = null;
    if (s.speechEnd - s.speechStart >= 0.45) { // too short to measure below this
      const f = path.join(probeDir, `duck_${i}.wav`);
      await ffmpeg(["-ss", String(s.speechStart), "-t", String(s.speechEnd - s.speechStart), "-i", originalAudio, "-c:a", "pcm_s16le", f]);
      lufs = await measureLufs(f);
      await fs.rm(f, { force: true });
    }
    gains[i] = duckDb({ originalLufs: lufs, urduLufs, backgroundLu: opts.backgroundLu, fallbackDb: opts.fallbackDb, maxDuckDb: opts.maxDuckDb });
    onProgress(++done, spans.length);
  });
  return spans.map((s, i) => ({ start: s.start, end: s.end, gain: dbToLinear(gains[i]), fade: opts.attackSec, db: gains[i] }));
}

/** ffmpeg filter that sets the integrated loudness with a peak ceiling: a plain gain, then a limiter. Pure. */
export function normaliseFilter({ gainDb, truePeakDb }) {
  const ceiling = dbToLinear(truePeakDb - 0.3); // 0.3 dB of room for the inter-sample peaks the limiter cannot see
  return `volume=${gainDb.toFixed(3)}dB,alimiter=limit=${ceiling.toFixed(4)}:level=disabled:attack=3:release=60`;
}

/** Loudness and true peak of a file (ebur128 with peak=true). null when it cannot be measured. */
export async function measureLoudness(file) {
  const r = await ffmpeg(["-nostats", "-i", file, "-af", "ebur128=framelog=quiet:peak=true", "-f", "null", "-"]);
  const i = [...r.stderr.matchAll(/\bI:\s+(-?\d+(?:\.\d+)?|-inf)\s+LUFS/g)].pop();
  const p = [...r.stderr.matchAll(/\bPeak:\s+(-?\d+(?:\.\d+)?|-inf)\s+dBFS/g)].pop();
  const num = (m) => (!m || m[1] === "-inf" ? null : parseFloat(m[1]));
  return { lufs: num(i), truePeak: num(p) };
}

/**
 * Sets the whole mix to the target loudness and keeps its true peak under the ceiling (a gain + a limiter, checked afterwards).
 * @returns {{before:object, after:object, gainDb:number, ok:boolean, tolerance:number}}
 */
export async function broadcastNormalize({ inWav, outWav, opts = NATGEO_DEFAULTS, tolerance = 1 }) {
  const before = await measureLoudness(inWav);
  if (before.lufs === null) { await fs.copyFile(inWav, outWav); return { before, after: before, gainDb: 0, ok: false, tolerance, reason: "too quiet or too short to measure" }; }
  let gainDb = opts.targetLufs - before.lufs;
  await ffmpeg(["-i", inWav, "-af", normaliseFilter({ gainDb, truePeakDb: opts.truePeakDb }), "-c:a", "pcm_s16le", outWav]);
  let after = await measureLoudness(outWav);
  // the limiter may have taken some loudness away: one correction, then it is reported as it is
  if (after.lufs !== null && Math.abs(after.lufs - opts.targetLufs) > 0.3 && gainDb < 24) {
    gainDb += opts.targetLufs - after.lufs;
    await ffmpeg(["-i", inWav, "-af", normaliseFilter({ gainDb, truePeakDb: opts.truePeakDb }), "-c:a", "pcm_s16le", outWav]);
    after = await measureLoudness(outWav);
  }
  const ok = after.lufs !== null && Math.abs(after.lufs - opts.targetLufs) <= tolerance && (after.truePeak === null || after.truePeak <= opts.truePeakDb + 0.05);
  return { before, after, gainDb, ok, tolerance };
}

/** The sentence shown to the user after the mix. Pure. */
export function natgeoSummary({ ducks, norm, opts }) {
  const dbs = ducks.map((d) => d.db);
  const avg = dbs.length ? dbs.reduce((a, b) => a + b, 0) / dbs.length : 0;
  const lines = [`${opts.backgroundLu >= 25 ? "News style" : "National Geographic style"}: the original sound sits about ${Math.abs(avg).toFixed(0)} dB lower under ${ducks.length} Urdu stretch(es) (target: ${opts.backgroundLu} LU below the Urdu).`];
  if (norm?.after?.lufs != null) {
    lines.push(`Final mix: ${norm.after.lufs.toFixed(1)} LUFS (target ${opts.targetLufs} ±${norm.tolerance}), true peak ${norm.after.truePeak == null ? "not measured" : `${norm.after.truePeak.toFixed(1)} dBTP`} (ceiling ${opts.truePeakDb}).`);
    if (!norm.ok) lines.push("The final mix is outside the target — measured honestly above.");
  } else lines.push("The final loudness could not be measured (the mix is too short or silent).");
  return lines;
}
