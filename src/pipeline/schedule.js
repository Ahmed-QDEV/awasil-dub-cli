// schedule.js — where does each Urdu clip go, and how much must it be sped up?  (pure logic)
//
// The video's own audio is the timeline and it never moves:
//   • English spans are replaced by Urdu speech;  • Arabic/Urdu speech ("keep") is never touched;
//   • everything else (pauses, music, noise) stays as it is.
// An Urdu clip starts where its English started and may use the pause that FOLLOWS it. If that is not enough it is
// sped up (pitch kept) — only as much as needed, never beyond the cap. If it still does not fit, it may borrow from
// the next English stretch; it NEVER runs into kept speech: past that wall it is cut off (and reported).
// v0.15.0: and it keeps a natural SILENCE before/after kept speech and between sentences (see the options below).
// v1.0.0: LAST RESORT before a sentence is cut off (option borrowSilence): it may take up to HALF of the shorter silence next to it (the one before it, or the one before the
// kept speech), and if that is still not enough up to half of the other one too — never into another sentence, never past the end of the original audio.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** The wait before a clip starts when a lead-in is wanted: at most a quarter of the English it replaces. Pure. */
export const leadInOf = (englishSec, leadInSec) => Math.max(0, Math.min(leadInSec, 0.25 * englishSec));

/**
 * @param {object[]} events    from buildTimeline (ordered)
 * @param {Map<string,number>} durations  ttsId → seconds of Urdu at normal speed
 * @param {{mode:"test"|"fit"|"global", cap?:number, globalTempo?:number, guard?:number, minGap?:number, audioDuration:number,
 *          gapBetween?:number, gapBeforeKeep?:number, gapBeforeKeepMin?:number, gapAfterKeep?:number}} o
 *   test   — normal speed, nothing is cut (clips may run over kept speech: only for listening)
 *   fit    — each clip sped up just enough (≤ cap)
 *   global — every clip at the same speed
 *
 * v0.15.0 — PAUSES. Speech that runs straight into the next speech sounds bad (an Urdu sentence ending and the ayah starting at once), so the plan keeps silence:
 *   gapBetween       silence wanted between an Urdu clip and the NEXT Urdu clip (also the push distance when a clip had to borrow time)  [default = guard]
 *   gapBeforeKeep    silence wanted between an Urdu clip and the next KEPT speech (the recitation) — aimed at by speeding up, up to the cap   [default = guard]
 *   gapBeforeKeepMin the smallest pause before kept speech that is ever accepted: between the wanted pause and this floor the clip is "tight";
 *                    past the floor it is cut off (as before)                                                                         [default = gapBeforeKeep]
 *   gapAfterKeep     an Urdu clip never starts sooner than this after kept speech ended (it is delayed, using the time of what follows)   [default 0]
 * With none of them given the behaviour is exactly the old one (everything = guard).
 */
/**
 * How much room can be borrowed from the silences around a sentence that would be cut off. Pure.
 * before = the silence between what comes before and the sentence's own start: may be used up to HALF of it (the sentence starts earlier);
 * after  = the silence between the last English of the stretch and the kept speech: the wall may move closer by what is missing to HALF of that silence left
 *          (it is only ever more than the normal wall when the configured minimum pause is larger than half of the natural one).
 * The shorter silence is used first. Returns the seconds taken from each side (they add up to at most `need`).
 */
export function borrowRoom({ need, silenceBefore, startRoom, silenceAfter, afterRoom }) {
  const sides = [
    { k: "before", sil: silenceBefore, cap: Math.max(0, Math.min(silenceBefore / 2, startRoom)) },
    { k: "after", sil: silenceAfter, cap: Math.max(0, afterRoom) },
  ].sort((a, b) => a.sil - b.sil);
  const taken = { before: 0, after: 0 };
  let left = need;
  for (const side of sides) {
    const t = Math.min(left, side.cap);
    if (t > 0) { taken[side.k] += t; left -= t; }
  }
  return { ...taken, missing: Math.max(0, left) };
}

export function planSchedule(events, durations, {
  mode = "fit", cap = 1.35, globalTempo = 1, guard = 0.06, minGap = 0.12, audioDuration,
  gapBetween = guard, gapBeforeKeep = guard, gapBeforeKeepMin = gapBeforeKeep, gapAfterKeep = 0, borrowSilence = false,
  fillMin = 1, startDelay = 0, // v1.1.0: fillMin < 1 = a clip shorter than its English is slowed down (not below this) to fill it, so the lips are not left moving in silence; startDelay = seconds the clip waits after the English begins (the National Geographic lead-in)
  elastic = null, // v1.2.2: Map ttsId → seconds of inner pauses that may be shortened (pauses.js); used before any speed-up
  caps = null, borrowShares = null, startDelays = null, minTempos = null, forceBorrows = null, // v1.0.0: minTempos / forceBorrows = the FORCED part of the balanced fitting (fitting.js): a sentence that needs help always uses at least this speed and starts this share of half its silence earlier, instead of one lever doing all the work.
  // v1.0.0: per-event speed cap and per-event share (0..1) of the "half of the silence" that may be borrowed — arrays aligned with `events` (balanced fitting, fitting.js)
}) {
  const floorGap = Math.min(gapBeforeKeepMin, gapBeforeKeep);
  const clips = [];
  let prevEnd = -Infinity;
  let lastKeepEnd = -Infinity;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.type === "keep") { lastKeepEnd = e.end; continue; }
    if (e.type !== "ur") continue;
    let raw = durations.get(e.ttsId) ?? 0;
    const next = events[i + 1];
    const nextStart = next?.start ?? audioDuration;
    const margin = !next ? guard : next.type === "keep" ? gapBeforeKeep : gapBetween; // silence wanted after this clip
    let j = i + 1;
    while (j < events.length && events[j].type !== "keep") j++;
    const hasKeep = j < events.length;
    const keepStart = events[j]?.start ?? audioDuration;
    const wallSoft = keepStart - (hasKeep ? gapBeforeKeep : guard); // the pause before kept speech that we aim at
    const wallHard = keepStart - (hasKeep ? floorGap : guard); // never past this: beyond it the Urdu is cut off
    const enLen = e.end - e.start;
    const wantDelay = startDelays?.[i] ?? startDelay; // per sentence (balanced fitting gives it up when the sentence needs the room) or one value for all
    const delay = mode === "fit" && wantDelay > 0 ? leadInOf(enLen, wantDelay) : 0;
    let start = Math.max(e.start + delay, prevEnd + minGap, lastKeepEnd + gapAfterKeep);
    const prevOrigEnd = i > 0 ? events[i - 1].end : 0;
    const freeFrom = Math.max(prevOrigEnd, Number.isFinite(prevEnd) ? prevEnd : 0);
    const silenceBefore = Math.max(0, e.start - freeFrom);
    let forcedSec = 0; // the silence before it, used on purpose as one of the three shared levers
    const forced = clamp(forceBorrows?.[i] ?? 0, 0, 1);
    if (mode === "fit" && forced > 0) {
      const target = Math.max(freeFrom + minGap, e.start - (forced * silenceBefore) / 2);
      if (target < start - 1e-9) { forcedSec = start - target; start = target; }
    }
    const slot = Math.max(0.05, nextStart - margin - start); // own time + the pause after it, minus the silence we want to keep
    // v1.2.2: what is missing at the normal speed is taken from the voice's own pauses first (only in "fit"; never more than they can give)
    const squeeze = mode === "fit" ? clamp(raw - slot, 0, Math.max(0, elastic?.get(e.ttsId) ?? 0)) : 0;
    const rawFull = raw;
    raw -= squeeze;
    const needTempo = Math.max(1, raw / Math.max(0.05, nextStart - margin - e.start - delay)); // if it started on time
    const capI = caps?.[i] ?? cap;
    const share = clamp(borrowShares?.[i] ?? 1, 0, 1);
    const minT = mode === "fit" ? Math.max(1, minTempos?.[i] ?? 1) : 1;
    const tempo = mode === "test" ? 1 : mode === "global" ? clamp(globalTempo, 1, 2) : clamp(Math.max(raw / slot, minT), 1, Math.max(capI, minT));
    let tempoUsed = tempo;
    if (mode === "fit" && fillMin < 1 && minT <= 1 && raw > 0) { // shorter than the English it replaces → slow it a little so it covers the speaker's mouth movement
      const target = Math.min(enLen - delay, slot);
      if (raw < target * 0.97) tempoUsed = Math.max(clamp(fillMin, 0.5, 1), raw / target);
    }
    const dur = raw / tempoUsed;
    let end = start + dur;
    let status = tempoUsed > 1.0005 ? "sped" : "ok";
    let cutSec = 0;
    let maxEnd = null;
    let overlapSec = 0;
    let borrowedSec = forcedSec;
    let wallHardUsed = wallHard;
    if (mode === "fit" && borrowSilence && end > wallHard + 1e-6) { // last resort: the silences around it (see borrowRoom)
      const lowerBound = Math.max(freeFrom + minGap, e.start - (silenceBefore * share) / 2);
      const lastUr = events[Math.max(i, j - 1)];
      const silenceAfter = hasKeep ? Math.max(0, keepStart - lastUr.end) : 0;
      const b = borrowRoom({
        need: end - wallHard, silenceBefore, startRoom: Math.max(0, start - lowerBound),
        silenceAfter, afterRoom: hasKeep ? floorGap - silenceAfter * (1 - share / 2) : 0,
      });
      if (b.before > 0 || b.after > 0) {
        start -= b.before;
        wallHardUsed = wallHard + b.after;
        end = start + dur;
        borrowedSec = forcedSec + b.before + b.after;
      }
    }
    if (mode === "test") {
      overlapSec = Math.max(0, end - wallHard);
      if (overlapSec > 0) status = "overlap";
      else if (end > wallSoft + 1e-6 && hasKeep && wallSoft < wallHard) status = "tight";
      else if (end > nextStart - margin + 1e-6) status = "spill";
    } else if (end > wallHardUsed + 1e-6) {
      cutSec = end - wallHardUsed;
      end = Math.max(start, wallHardUsed);
      maxEnd = end;
      status = "cut";
    } else if (borrowedSec > 0) {
      status = "borrowed"; // fits only because it took part of the silence around it
    } else if (end > wallSoft + 1e-6) {
      status = "tight"; // the pause before the recitation is shorter than wanted (but not below the floor)
    } else if (end > nextStart - margin + 1e-6) {
      status = "spill";
    }
    clips.push({
      ttsId: e.ttsId, lineId: e.lineId, origStart: e.start, origEnd: e.end, nextStart, start, end, maxEnd,
      tempo: tempoUsed, status, cutSec, overlapSec, needTempo, rawDur: rawFull, squeezeSec: squeeze, enSec: e.end - e.start, slot, borrowedSec,
    });
    prevEnd = end;
  }
  return clips;
}

/** Smallest value in [lo, hi] (step 0.01) for which `ok(value)` holds, assuming ok is monotone; null if none. */
function smallest(lo, hi, ok) {
  if (ok(lo)) return lo;
  if (!ok(hi)) return null;
  let a = lo;
  let b = hi;
  for (let n = 0; n < 24 && b - a > 0.0025; n++) {
    const m = (a + b) / 2;
    if (ok(m)) b = m;
    else a = m;
  }
  return Math.ceil(b * 100) / 100;
}

/** What it would take for nothing to be cut: the smallest single speed, and the smallest cap for "fit". */
export function recommend(events, durations, opts) {
  const noCut = (clips) => clips.every((c) => c.status !== "cut");
  return {
    globalTempo: smallest(1, 2, (t) => noCut(planSchedule(events, durations, { ...opts, mode: "global", globalTempo: t }))),
    cap: smallest(1, 2, (c) => noCut(planSchedule(events, durations, { ...opts, mode: "fit", cap: c }))),
  };
}
