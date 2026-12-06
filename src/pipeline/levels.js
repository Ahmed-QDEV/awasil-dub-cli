// Batch v0.8.0: new. A fixed -35 dB silence level treated quiet words (≈ -40 dB) as silence, so they stayed in English; this file lets the
// level follow each recording, and finds sound that no line covers.
// levels.js — how loud is the audio, moment by moment (50 ms frames, from ffmpeg `astats`)?
// Two uses:
//   • a silence threshold that fits THIS recording (a quiet speaker's last words are not mistaken for silence);
//   • finding sound that no line of the review file covers (English words that slipped through).
import { ffmpeg } from "../utils/ffmpeg.js";

/** ffmpeg `ametadata` print → [{ t, db }]  (db = -100 for digital silence) */
export function parseFrameLevels(out) {
  const frames = [];
  let t = null;
  for (const line of String(out).split(/\r?\n/)) {
    const a = line.match(/pts_time:\s*([\d.]+)/);
    if (a) { t = parseFloat(a[1]); continue; }
    const b = line.match(/RMS_level=(-?[\d.]+|-inf|nan)/);
    if (b && t !== null) { frames.push({ t, db: /inf|nan/.test(b[1]) ? -100 : parseFloat(b[1]) }); t = null; }
  }
  return frames;
}

/** @param wav 16 kHz mono (800 samples = 50 ms) */
export async function frameLevels(wav) {
  const r = await ffmpeg(["-nostats", "-i", wav, "-af", "asetnsamples=n=800:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-", "-f", "null", "-"]);
  return parseFrameLevels(r.stdout);
}

const percentile = (arr, p) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : null; };

/**
 * A silence threshold between this file's noise floor and its speech level.
 * @returns {{db:number, noise:number|null, speech:number|null, auto:boolean}}
 */
export function autoThreshold(frames, fallback = -35) {
  const live = frames.map((f) => f.db).filter((d) => d > -90);
  const noise = percentile(live, 0.1);
  const speech = percentile(live, 0.9);
  if (noise === null || speech === null || speech - noise < 10) return { db: fallback, noise, speech, auto: false };
  const db = Math.round(Math.min(-28, Math.max(-55, noise + 0.3 * (speech - noise))));
  return { db, noise, speech, auto: true };
}

/** Stretches of sound: consecutive frames above `thr`; gaps shorter than minPause are bridged; shorter sounds are dropped. */
export function soundRegions(frames, thr, { minPause = 0.12, minSound = 0.12, step = 0.05 } = {}) {
  const regs = [];
  for (const f of frames) {
    if (f.db <= thr) continue;
    const last = regs[regs.length - 1];
    if (last && f.t - last.end <= minPause + step + 1e-6) { last.end = f.t + step; last.sum += f.db; last.n++; }
    else regs.push({ start: f.t, end: f.t + step, sum: f.db, n: 1 });
  }
  return regs.filter((r) => r.end - r.start >= minSound).map((r) => ({ start: r.start, end: r.end, mean: r.sum / r.n }));
}

/**
 * Sound that no line covers. Looks at a slightly MORE sensitive threshold than the one used to cut the chunks (quiet words),
 * ignores what is far quieter than the speaker's usual speech (room noise), and subtracts every line's span.
 * @returns {{start:number,end:number,mean:number}[]}
 */
export function uncoveredSound(frames, units, { thr, minLen = 0.15, margin = 0.04, maxItems = 40 } = {}) {
  const live = frames.filter((f) => f.db > thr).map((f) => f.db);
  const typical = percentile(live, 0.5);
  const regs = soundRegions(frames, thr - 4, { minPause: 0.1, minSound: minLen }).filter((r) => typical === null || r.mean >= typical - 20);
  const spans = units.map((u) => [u.start - margin, u.end + margin]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of regs) {
    let pieces = [[r.start, r.end]];
    for (const [a, b] of spans) {
      pieces = pieces.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, Math.min(y, a)], [Math.max(x, b), y]].filter(([p, q]) => q - p > 1e-6)));
    }
    for (const [x, y] of pieces) if (y - x >= minLen) out.push({ start: Math.round(x * 1000) / 1000, end: Math.round(y * 1000) / 1000, mean: r.mean });
  }
  return out.sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, maxItems).sort((a, b) => a.start - b.start);
}
