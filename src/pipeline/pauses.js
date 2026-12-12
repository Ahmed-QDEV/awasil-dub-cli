// pauses.js — v1.2.2: the pauses INSIDE a spoken Urdu clip (the voice model's own silence at a comma ، or a full stop ۔) used as room.
// When an Urdu sentence is longer than the time it has, the old way was to speed the voice up. A pause that the model made at a comma or a full stop can instead be
// SHORTENED — nobody hears a pause of 0.5 s that became 0.3 s, but a faster voice is heard at once. So every clip's inner pauses are measured once (`measurePauses`),
// the schedule (schedule.js, option `elastic`) takes from them only what is needed to fit at the normal speed (`squeeze`), and renderDub cuts exactly that much out of the
// MIDDLE of the longest pauses (`squeezeGraph`) before any speed-up. Pauses never go below `floor` (0.18 s), so a comma stays a comma. Cuts are made inside silence only.
import { parseSilences } from "./chunker.js";
import { ffmpeg } from "../utils/ffmpeg.js";

export const PAUSE_FLOOR_SEC = 0.18; // a pause is never shortened below this
export const PAUSE_MIN_SEC = 0.15; // silences shorter than this are not pauses (breath gaps between words)
export const PAUSE_DB = -42; // below this level it is silence (the clips were trimmed at -50 dB at both ends)
const EDGE = 0.06; // a silence this close to the start or the end of the clip is its edge, not an inner pause

/** Pure: the inner pauses [{start,end}] of a clip of `duration` seconds from its silences. */
export const innerPauses = (silences, duration, { minLen = PAUSE_MIN_SEC, edge = EDGE } = {}) =>
  silences.filter((s) => s.end - s.start >= minLen && s.start > edge && s.end < duration - edge).map((s) => ({ start: s.start, end: s.end }));

/** Pure: how many seconds could be taken out of these pauses without any of them falling below `floor`. */
export const elasticOf = (pauses, floor = PAUSE_FLOOR_SEC) => pauses.reduce((a, p) => a + Math.max(0, p.end - p.start - floor), 0);

/**
 * Pure: the length each long pause is cut down to, so that exactly `squeeze` seconds are removed in total (the longest pauses lose the most, short ones stay).
 * `squeeze` ≥ everything that can be taken → every pause goes down to `floor`.
 */
export function keepFor(pauses, squeeze, floor = PAUSE_FLOOR_SEC) {
  if (squeeze >= elasticOf(pauses, floor) - 1e-9) return floor;
  let lo = floor;
  let hi = Math.max(floor, ...pauses.map((p) => p.end - p.start));
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const removed = pauses.reduce((a, p) => a + Math.max(0, p.end - p.start - mid), 0);
    if (removed > squeeze) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Pure: the ffmpeg filter graph (`-filter_complex`, output label [out]) that removes `squeeze` seconds from the middle of the longest pauses, or null when nothing is to be cut.
 * Each pause longer than the kept length K loses its middle (the first K/2 and the last K/2 stay); the joins get a 4 ms fade so nothing clicks.
 * @returns {{graph:string, saved:number, keep:number}|null}
 */
export function squeezeGraph(pauses, squeeze, duration, floor = PAUSE_FLOOR_SEC) {
  if (!(squeeze > 0.005) || !pauses.length) return null;
  const keep = keepFor(pauses, squeeze, floor);
  const cuts = pauses.filter((p) => p.end - p.start > keep + 1e-6).map((p) => ({ a: p.start + keep / 2, b: p.end - keep / 2 }));
  if (!cuts.length) return null;
  const segs = [];
  let from = 0;
  for (const c of cuts) { segs.push([from, c.a]); from = c.b; }
  segs.push([from, duration]);
  const F = 0.004;
  const parts = segs.map(([a, b], i) => {
    const len = b - a;
    const fades = [i > 0 ? `afade=t=in:d=${F}` : null, i < segs.length - 1 ? `afade=t=out:st=${Math.max(0, len - F).toFixed(4)}:d=${F}` : null].filter(Boolean);
    return `[0:a]atrim=start=${a.toFixed(4)}:end=${b.toFixed(4)},asetpts=PTS-STARTPTS${fades.length ? `,${fades.join(",")}` : ""}[s${i}]`;
  });
  const saved = cuts.reduce((x, c) => x + (c.b - c.a), 0);
  return { graph: `${parts.join(";")};${segs.map((_, i) => `[s${i}]`).join("")}concat=n=${segs.length}:v=0:a=1[out]`, saved: pauses.reduce((x, p) => x + Math.max(0, p.end - p.start - keep), 0) || saved, keep };
}

/** The inner pauses of one WAV file (silencedetect). */
export async function measurePauses(file, duration, { db = PAUSE_DB } = {}) {
  const sd = await ffmpeg(["-i", file, "-af", `silencedetect=noise=${db}dB:d=${PAUSE_MIN_SEC}`, "-f", "null", "-"]);
  return innerPauses(parseSilences(sd.stderr, duration), duration);
}
