// Batch v0.10.0: new.
// voiceRef.js — picks the REFERENCE VOICE for Seed-VC: 15–25 s of the speaker's own clean English speech, cut out of the video's audio.
//   • pickReference()  — pure. Frame levels (levels.js) + the script's lines/keeps → which stretches to cut. Tested on synthetic frames.
//   • buildReference() — cuts those stretches (mono, short gaps between them) into work/voice_ref.wav with ffmpeg.
// What it can judge: loudness contrast (speech clearly above the pauses and above the sound around it), no Arabic/kept speech inside or touching
// the stretch. What it CANNOT judge: quiet background music or a second voice at the same loudness. That is why the tool always prints the path
// and asks the user to listen to the sample once, and why `voiceRefFile` lets the user give their own file instead.
import { ffmpeg } from "../utils/ffmpeg.js";

export const REF = { minTotal: 15, maxTotal: 25, floor: 5, minLine: 1.5, maxPieces: 3, gap: 0.2, rate: 24000 };

const pct = (arr, p) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : null; };
const inside = (frames, a, b) => frames.filter((f) => f.t >= a && f.t < b);

/** How clean is the speech of [start,end]? Higher = cleaner. null = unusable. */
export function scoreSpan(frames, start, end, others = []) {
  const own = inside(frames, start, end).map((f) => Math.max(-80, f.db)); // digital silence (-100) counts as a very quiet pause, not as 'no data'
  if (own.length < 10) return null; // under half a second of frames
  const loud = pct(own, 0.8);
  if (loud === null || loud < -45) return null; // too quiet to be a good reference
  let noise = pct(own, 0.1); // the quietest moments inside the line: gaps between words
  // the sound right around the line (0.4 s each side), where no other line/keep is: room noise, music
  const free = (a, b) => others.every((o) => b <= o.start || a >= o.end);
  const around = [...(free(start - 0.4, start) ? inside(frames, start - 0.4, start) : []), ...(free(end, end + 0.4) ? inside(frames, end, end + 0.4) : [])].map((f) => Math.max(-80, f.db));
  if (around.length >= 4) noise = Math.max(noise, pct(around, 0.5));
  return loud - noise;
}

/**
 * @param frames [{t,db}] 50 ms levels of the original audio
 * @param items  the script: { kind:"line"|"keep", start, end }
 * @returns {{ segments:{start:number,end:number}[], total:number, short:boolean, reason?:string }}
 *   segments are in time order; total counts the short gaps that buildReference puts between them.
 */
export function pickReference(frames, items, opts = {}) {
  const o = { ...REF, ...opts };
  const keeps = items.filter((i) => i.kind === "keep");
  const lines = items.filter((i) => i.kind === "line");
  const cands = [];
  for (const l of lines) {
    if (l.end - l.start < o.minLine) continue;
    if (keeps.some((k) => k.start < l.end + 0.15 && k.end > l.start - 0.15)) continue; // never near the Arabic / kept speech
    const others = items.filter((i) => i !== l);
    const score = scoreSpan(frames, l.start, l.end, others);
    if (score === null || score < 10) continue; // speech must stand clearly above its own pauses and its surroundings
    cands.push({ start: l.start, end: l.end, score });
  }
  if (!cands.length) return { segments: [], total: 0, short: true, reason: "no clean English line was found" };
  cands.sort((a, b) => b.score - a.score || a.start - b.start);

  const chosen = [];
  let total = 0;
  for (const c of cands) {
    if (chosen.length >= o.maxPieces || total >= o.minTotal) break;
    const gap = chosen.length ? o.gap : 0;
    const room = o.maxTotal - total - gap;
    if (room < 1) break;
    const take = Math.min(c.end - c.start, room);
    chosen.push({ start: c.start, end: c.start + take });
    total += gap + take;
  }
  chosen.sort((a, b) => a.start - b.start);
  total = chosen.reduce((s, x) => s + (x.end - x.start), 0) + o.gap * Math.max(0, chosen.length - 1);
  if (total < o.floor) return { segments: [], total, short: true, reason: `only ${total.toFixed(1)} s of clean speech was found` };
  return { segments: chosen.map((s) => ({ start: round3(s.start), end: round3(s.end) })), total: round3(total), short: total < o.minTotal };
}
const round3 = (x) => Math.round(x * 1000) / 1000;

/** The ffmpeg arguments that join the segments (mono, `rate` Hz, `gap` s of silence between). Pure: tests check it. */
export function referenceArgs(original, segments, out, { gap = REF.gap, rate = REF.rate } = {}) {
  const args = [];
  const parts = [];
  segments.forEach((s, i) => {
    args.push("-ss", String(s.start), "-t", String(s.end - s.start), "-i", original);
    parts.push(`[${i}:a]aformat=sample_rates=${rate}:channel_layouts=mono[a${i}]`);
    if (i) parts.push(`aevalsrc=0:d=${gap}:s=${rate}:c=mono[g${i}]`);
  });
  // order: a0 g1 a1 g2 a2 …
  const order = segments.flatMap((_, i) => (i ? [`[g${i}]`, `[a${i}]`] : [`[a0]`]));
  parts.push(`${order.join("")}concat=n=${order.length}:v=0:a=1[o]`);
  return [...args, "-filter_complex", parts.join(";"), "-map", "[o]", "-c:a", "pcm_s16le", out];
}

/** Cuts the picked segments into one WAV. */
export async function buildReference(original, segments, out, opts) {
  if (!segments.length) throw new Error("no segments to cut");
  await ffmpeg(referenceArgs(original, segments, out, opts));
  return out;
}
