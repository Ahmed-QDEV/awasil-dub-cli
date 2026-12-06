// chunker.js — turns "where is silence" into speech chunks that are cut INSIDE pauses.
// That keeps every chunk (and so every Arabic clip) from starting or ending mid-word.
import { round3 } from "../utils/time.js";

/** Parses ffmpeg silencedetect output → [{start,end}]. */
export function parseSilences(stderr, duration) {
  const out = [];
  let open = null;
  for (const line of String(stderr).split(/\r?\n/)) {
    let m = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (m) {
      open = Math.max(0, parseFloat(m[1]));
      continue;
    }
    m = line.match(/silence_end:\s*(-?[\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);
    if (m) {
      const end = parseFloat(m[1]);
      out.push({ start: open ?? Math.max(0, end - parseFloat(m[2])), end });
      open = null;
    }
  }
  if (open !== null && duration > open) out.push({ start: open, end: duration });
  return out;
}

/**
 * @param {{start:number,end:number}[]} silences  all silences ≥ ~0.12 s
 * @param {number} duration total audio length (s)
 * @returns {{id:number,start:number,end:number,speechStart:number,speechEnd:number}[]}
 */
export function buildChunks(silences, duration, opts = {}) {
  const { minPause = 0.35, maxChunk = 28, minChunk = 0.25, pad = 0.12 } = opts;
  const sil = silences.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  const primary = sil.filter((s) => s.end - s.start >= minPause);
  const secondary = sil.filter((s) => s.end - s.start < minPause);

  let regions = [];
  let cursor = 0;
  for (const s of primary) {
    if (s.start - cursor > 1e-3) regions.push({ start: cursor, end: s.start });
    cursor = Math.max(cursor, s.end);
  }
  if (duration - cursor > 1e-3) regions.push({ start: cursor, end: duration });

  // Over-long regions are split at their longest short pause near the middle (else the exact middle).
  const split = (r) => {
    const span = r.end - r.start;
    if (span <= maxChunk) return [r];
    const mid = (r.start + r.end) / 2;
    const cands = secondary.filter((s) => {
      const c = (s.start + s.end) / 2;
      return s.start > r.start && s.end < r.end && c > r.start + span * 0.25 && c < r.end - span * 0.25;
    });
    let a;
    let b;
    if (cands.length) {
      const best = cands.reduce((x, y) => (y.end - y.start > x.end - x.start ? y : x));
      a = { start: r.start, end: best.start };
      b = { start: best.end, end: r.end };
    } else {
      a = { start: r.start, end: mid };
      b = { start: mid, end: r.end };
    }
    return [...split(a), ...split(b)];
  };
  regions = regions.flatMap(split).filter((r) => r.end - r.start >= minChunk);

  // A little pre/post-roll, never more than half of the neighbouring pause.
  return regions.map((r, i) => {
    const prevEnd = i > 0 ? regions[i - 1].end : 0;
    const nextStart = i < regions.length - 1 ? regions[i + 1].start : duration;
    const before = Math.max(0, r.start - prevEnd);
    const after = Math.max(0, nextStart - r.end);
    return {
      id: i + 1,
      start: round3(r.start - Math.min(pad, before / 2)),
      end: round3(Math.min(duration, r.end + Math.min(pad, after / 2))),
      speechStart: round3(r.start),
      speechEnd: round3(r.end),
    };
  });
}
