// slowdown.js — v1.0.0: when speeding the Urdu up to the cap (×1.5) is still not enough, the PICTURE may be slowed down (never below ×0.85) around those sentences.
//
//   • Only where a sentence would otherwise be cut off, and only as much as needed (a factor between 0.85 and 1).
//   • Only when the source has a picture and the result is a video — an audio-only source cannot be slowed this way (and the tool does not slow plain audio).
//   • Everything after a slowed stretch moves later: the whole timeline is "warped". The original audio is warped with it (the English being replaced is muted anyway;
//     the Arabic that is kept is moved as it is — not stretched — because it lies OUTSIDE the slowed windows).
//   • The picture has to be re-encoded (a slowed stretch cannot be stream-copied) — that is the price, and the tool says so.
//
// Pure logic first (warp, plan), then the two FFmpeg builders. The windows are the stretches of the ORIGINAL timeline [start, end] with a factor.
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg } from "../utils/ffmpeg.js";
import { planSchedule } from "./schedule.js";

export const SLOW_MIN_FACTOR = 0.85;
const EPS = 1e-6;

/** Original time → time in the warped timeline. `windows` = [{start, end, factor}] sorted and not overlapping. Pure. */
export function warpTime(t, windows) {
  let add = 0;
  for (const w of windows) {
    if (t <= w.start) break;
    add += (Math.min(t, w.end) - w.start) * (1 / w.factor - 1);
  }
  return t + add;
}

/** Every event moved to the warped timeline. Pure. */
export function warpEvents(events, windows) {
  return events.map((e) => ({ ...e, start: warpTime(e.start, windows), end: warpTime(e.end, windows) }));
}

/** Windows from per-event factors: event i owns [its start, the start of the next event (or the end of the audio)]. Pure. */
export function windowsFromFactors(events, factors, audioDuration) {
  const out = [];
  events.forEach((e, i) => {
    const f = factors[i] ?? 1;
    if (f >= 1 - 1e-4) return;
    const end = events[i + 1]?.start ?? audioDuration;
    if (end - e.start > EPS) out.push({ start: e.start, end, factor: f, eventId: e.id });
  });
  return out;
}

/**
 * Plan the schedule, and where a sentence still gets cut off at the cap, slow the picture around it (only as much as needed, never below `minFactor`).
 * The room is taken from the sentence's own window first, then from the windows of the Urdu events that follow it before the next kept speech
 * (extending a window BEFORE the sentence only moves the sentence and its wall together — it would not help).
 *
 * @param {object[]} events    from buildTimeline
 * @param {Map<string,number>} durations ttsId → seconds of Urdu at normal speed
 * @param {object} sched       the options of planSchedule (without mode / audioDuration)
 * @param {number} audioDuration  duration of the ORIGINAL audio
 * @returns {{plan:object[], events:object[], audioDuration:number, windows:object[], addedSec:number, minFactorUsed:number, cutBefore:number, cutAfterSlowdown:number, cutAfter:number}}
 */
export function planWithSlowdown({ events, durations, sched, audioDuration, minFactor = SLOW_MIN_FACTOR, maxRounds = 8, perEvent = null }) {
  // v1.0.0 `perEvent` = { caps, borrowShares, minFactors }: arrays aligned with `events` (the balanced fitting of fitting.js gives every sentence its own limits)
  const lo = Math.min(1, Math.max(0.5, minFactor));
  const factors = events.map((_, i) => Math.min(1, Math.max(0.5, perEvent?.initFactors?.[i] ?? 1))); // v1.0.0: the picture's FORCED share (balanced fitting) is there from the start
  const idxOfTts = new Map(events.map((e, i) => [e.ttsId, i]).filter(([k]) => k));
  const lenOf = (i) => (events[i + 1]?.start ?? audioDuration) - events[i].start; // original length of window i
  // The order of the maintainer: speed-up to the cap → slow the picture (down to minFactor) → only then borrow silences (planSchedule's borrowSilence). So the rounds below
  // are planned WITHOUT borrowing; the last plan is made with it.
  const build = (borrow = false) => {
    const windows = windowsFromFactors(events, factors, audioDuration);
    const events2 = warpEvents(events, windows);
    const dur2 = warpTime(audioDuration, windows);
    return { windows, events2, dur2, plan: planSchedule(events2, durations, { ...sched, caps: perEvent?.caps ?? null, borrowShares: perEvent?.borrowShares ?? null, minTempos: perEvent?.minTempos ?? null, startDelays: perEvent?.startDelays ?? null, forceBorrows: perEvent?.forceBorrows ?? null, borrowSilence: borrow && !!sched.borrowSilence, mode: "fit", audioDuration: dur2 }) };
  };
  let cur = build();
  const cutBefore = cur.plan.filter((c) => c.status === "cut").length;
  for (let round = 0; round < maxRounds; round++) {
    const cuts = cur.plan.filter((c) => c.status === "cut" && c.cutSec > 0.004);
    if (!cuts.length) break;
    let changed = false;
    for (const c of cuts) {
      let need = c.cutSec + 0.01; // seconds of room still missing in the warped timeline
      const i = idxOfTts.get(c.ttsId);
      if (i === undefined) continue;
      const loI = Math.min(1, Math.max(0.5, perEvent?.minFactors?.[i] ?? lo)); // the limit of THIS sentence's tier
      for (let j = i; j < events.length && need > 0.004; j++) {
        if (j > i && events[j].type === "keep") break; // the wall: nothing after it helps this sentence
        if (events[j].type !== "ur") continue;
        const len = lenOf(j);
        if (len <= EPS) continue;
        const room = len / loI - len / factors[j]; // how much longer this window may still become
        const take = Math.min(need, room);
        if (take <= 0.002) continue;
        factors[j] = len / (len / factors[j] + take);
        need -= take;
        changed = true;
      }
    }
    if (!changed) break;
    cur = build();
  }
  const cutNoBorrow = cur.plan.filter((c) => c.status === "cut").length;
  cur = build(true); // the silences are the last resort, after the picture
  const used = cur.windows.length ? Math.min(...cur.windows.map((w) => w.factor)) : 1;
  return {
    plan: cur.plan, events: cur.events2, audioDuration: cur.dur2, windows: cur.windows,
    addedSec: cur.dur2 - audioDuration, minFactorUsed: used,
    cutBefore, cutAfterSlowdown: cutNoBorrow, cutAfter: cur.plan.filter((c) => c.status === "cut").length,
  };
}

const num = (n) => Number(n).toFixed(6);

/** The FFmpeg filter graph for one stream kind. Pure: segments = the pieces between the windows, slowed ones carry their factor. */
export function warpSegments(windows, duration) {
  const segs = [];
  let t = 0;
  for (const w of windows) {
    if (w.start - t > EPS) segs.push({ start: t, end: w.start, factor: 1 });
    segs.push({ start: w.start, end: w.end, factor: w.factor });
    t = w.end;
  }
  if (duration - t > EPS) segs.push({ start: t, end: duration, factor: 1 });
  return segs;
}

export function audioWarpGraph(segs) {
  const parts = segs.map((s, i) => `[0:a]atrim=start=${num(s.start)}:end=${num(s.end)},asetpts=PTS-STARTPTS${s.factor < 1 ? `,atempo=${s.factor.toFixed(5)}` : ""}[a${i}]`);
  return `${parts.join(";")};${segs.map((_, i) => `[a${i}]`).join("")}concat=n=${segs.length}:v=0:a=1[out]`;
}

export function videoWarpGraph(segs, fps) {
  const parts = segs.map((s, i) => `[0:v]trim=start=${num(s.start)}:end=${num(s.end)},setpts=(PTS-STARTPTS)${s.factor < 1 ? `/${s.factor.toFixed(5)}` : ""}[v${i}]`);
  return `${parts.join(";")};${segs.map((_, i) => `[v${i}]`).join("")}concat=n=${segs.length}:v=1:a=0,fps=fps=${fps}[out]`;
}

/** The original audio, warped: the slowed windows are stretched (pitch kept), everything else is copied sample for sample. */
export async function buildWarpedAudio({ originalWav, windows, duration, workDir, outWav }) {
  await fs.mkdir(workDir, { recursive: true });
  const script = path.join(workDir, "warp_audio.txt");
  await fs.writeFile(script, audioWarpGraph(warpSegments(windows, duration)), "utf8");
  await ffmpeg(["-i", originalWav, "-filter_complex_script", script, "-map", "[out]", "-c:a", "pcm_s16le", outWav]);
  return outWav;
}

/** The picture, warped (re-encoded, no sound): the slowed windows play at their factor. */
export async function buildWarpedVideo({ video, windows, duration, fps, workDir, outVideo, quality = { crf: 18, preset: "veryfast" } }) {
  await fs.mkdir(workDir, { recursive: true });
  const script = path.join(workDir, "warp_video.txt");
  await fs.writeFile(script, videoWarpGraph(warpSegments(windows, duration), fps || "30"), "utf8");
  await ffmpeg(["-i", video, "-filter_complex_script", script, "-map", "[out]", "-an", "-c:v", "libx264", "-crf", String(quality.crf), "-preset", quality.preset, "-pix_fmt", "yuv420p", "-movflags", "+faststart", outVideo]);
  return outVideo;
}

/** One line for the screen. Pure. */
export function slowdownSummary(r) {
  if (!r.windows.length) return "No picture had to be slowed down.";
  return `The picture is slowed in ${r.windows.length} place(s), at most to ×${r.minFactorUsed.toFixed(2)}, which makes the video ${r.addedSec.toFixed(1)} s longer. Sentences that were cut off: ${r.cutBefore} → ${r.cutAfter}.`;
}
