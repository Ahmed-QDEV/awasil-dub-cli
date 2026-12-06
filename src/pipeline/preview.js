// preview.js — v1.0.0: which stretch of the video makes a good PREVIEW of the dub (pure). The maintainer is asked at the start of step 3 whether to hear a short preview first.
//
// A window is a run of consecutive events that lies completely inside it: every Urdu sentence in it is whole (an English stretch cut in half at an edge would be heard), and kept speech
// (the recitation) may come along. The best window is the one with the most Urdu sentences, plus a bonus when it also holds kept speech (that is where the pauses and borrowing matter).

const MARGIN_BEFORE = 0.5;
const MARGIN_AFTER = 0.8;

/**
 * @param {object[]} events from buildTimeline (ordered)
 * @param {{sec?:number, duration:number}} o  `sec` = the wanted length (the window may be a little longer, never cutting a sentence)
 * @returns {null | {a:number, b:number, length:number, events:object[], ttsIds:Set<string>, urCount:number, keepCount:number}}  events are shifted so the window starts at 0
 */
export function pickPreviewWindow(events, { sec = 30, duration }) {
  const sorted = [...events];
  let best = null;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].type !== "ur") continue;
    const t0 = sorted[i].start;
    let k = i;
    while (k + 1 < sorted.length && sorted[k + 1].end - t0 <= sec) k++;
    const slice = sorted.slice(i, k + 1);
    const urCount = slice.filter((e) => e.type === "ur").length;
    const keepCount = slice.length - urCount;
    const score = urCount + (keepCount ? 2 : 0);
    if (best && score <= best.score) continue;
    let a = Math.max(0, t0 - MARGIN_BEFORE);
    const prev = sorted[i - 1];
    if (prev && prev.type === "ur") a = Math.max(a, prev.end); // never include a piece of a sentence that is not part of the preview
    let b = Math.min(duration, sorted[k].end + MARGIN_AFTER);
    const next = sorted[k + 1];
    if (next && next.type === "ur") b = Math.min(b, next.start);
    best = { score, a, b, slice, urCount, keepCount };
  }
  if (!best) return null;
  const shift = (e) => ({ ...e, start: e.start - best.a, end: e.end - best.a });
  const evs = best.slice.map(shift);
  return { a: best.a, b: best.b, length: best.b - best.a, events: evs, ttsIds: new Set(best.slice.filter((e) => e.type === "ur").map((e) => e.ttsId)), urCount: best.urCount, keepCount: best.keepCount };
}
