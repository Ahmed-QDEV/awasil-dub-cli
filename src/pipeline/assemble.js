// assemble.js — Step 3b (menu 3 since v0.9.0; it was step 4): Urdu audio + the ORIGINAL audio → the dubbed audio, on the original timeline.
//   Urdu: edge silence trimmed → speed-up if the schedule says so (pitch kept) → loudness matched (LUFS) to the Arabic that is kept.
//   Original: copied untouched everywhere except the English spans (see mixer.js).
import { reverbFilter, makeToneFill } from "./roomMatch.js";
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, probeDuration, measureLufs, mapLimit } from "../utils/ffmpeg.js";
import { AppError } from "../utils/AppError.js";
import { mixTimeline, clipPeak } from "./mixer.js";
import { measurePauses, elasticOf, squeezeGraph, PAUSE_FLOOR_SEC } from "./pauses.js";
import { duckSpans, buildDucks, broadcastNormalize, NATGEO_DEFAULTS, isUnderlayStyle } from "./natgeo.js";
import config from "../config.js";
import { freeName } from "./safeNames.js";

const FMT = `aformat=sample_fmts=s16:sample_rates=${config.audio.mixRate}:channel_layouts=stereo`;
const TRIM = "silenceremove=start_periods=1:start_duration=0:start_threshold=-50dB";

/** Normalises every Urdu audio file (trim, 48 kHz stereo) and measures it. */
export async function prepareUrdu({ ttsFiles, rawDir, onProgress = () => {}, pauses = false, pauseFloor = PAUSE_FLOOR_SEC }) {
  await fs.mkdir(rawDir, { recursive: true });
  const ids = [...ttsFiles.keys()];
  let done = 0;
  const out = new Map();
  await mapLimit(ids, 4, async (id) => {
    const rawPath = path.join(rawDir, `${id}.wav`);
    await ffmpeg(["-i", ttsFiles.get(id), "-af", `${TRIM},areverse,${TRIM},areverse,${FMT}`, "-c:a", "pcm_s16le", rawPath]);
    const duration = await probeDuration(rawPath).catch(() => 0); // an all-silent file trims to nothing
    if (duration < 0.05) throw new AppError(`The audio for ${id} is silent or empty.`, "TTS_SILENT");
    // v1.2.2 (`pauses`): the voice's own inner pauses, measured once — the schedule may shorten them instead of speeding the voice up
    const inner = pauses ? await measurePauses(rawPath, duration).catch(() => []) : [];
    out.set(id, { rawPath, duration, lufs: await measureLufs(rawPath), pauses: inner, elastic: elasticOf(inner, pauseFloor) }); // lufs: null for a clip too short to measure
    onProgress(++done, ids.length);
  });
  return out;
}

const energyMean = (ls) => 10 * Math.log10(ls.reduce((a, l) => a + 10 ** (l / 10), 0) / ls.length);

/**
 * The loudness the Urdu is matched to: that of the speech the listener hears right next to it and that is KEPT (the Arabic /
 * original Urdu), so there is no jump in volume at every switch. If the video keeps nothing, the English being replaced is the reference.
 * @returns {{lufs:number, basis:"kept"|"replaced"|"default", n:number}}
 */
export async function speechTargetLufs({ events, originalAudio, probeDir }) {
  await fs.mkdir(probeDir, { recursive: true });
  const spread = (arr, max) => (arr.length <= max ? arr : Array.from({ length: max }, (_, i) => arr[Math.floor((i * arr.length) / max)]));
  const measure = async (spans, tag) => {
    const levels = [];
    for (const [i, e] of spans.entries()) {
      const f = path.join(probeDir, `${tag}_${i}.wav`);
      await ffmpeg(["-ss", String(e.start), "-t", String(e.end - e.start), "-i", originalAudio, "-c:a", "pcm_s16le", f]);
      const l = await measureLufs(f);
      if (l !== null) levels.push(l);
    }
    return levels;
  };
  const kept = await measure(spread(events.filter((e) => e.type === "keep" && e.end - e.start >= 1.0), 16), "kept");
  // Batch v0.8.0: ONE kept stretch is enough — the Arabic is the reference (it used to need two, and fell back to the English)
  if (kept.length >= 1) return { lufs: energyMean(kept), basis: "kept", n: kept.length };
  const replaced = await measure(spread(events.filter((e) => e.type === "ur" && e.end - e.start >= 0.8), 16), "repl");
  if (replaced.length) return { lufs: energyMean(replaced), basis: "replaced", n: replaced.length };
  return { lufs: -20, basis: "default", n: 0 };
}

const atempo = (t) => (Math.abs(t - 1) < 0.005 ? null : `atempo=${t.toFixed(4)}`); // 0.5–2.0, capped upstream

/**
 * @param plan clips from planSchedule
 * @param events from buildTimeline (the "ur" ones define which original spans are muted)
 * @param outPath .mp3 or .wav
 * @param mix      v1.0.0: null = the standard mix (the English is muted). {style:"natgeo", opts, audioDuration} = the National Geographic style (see natgeo.js):
 *                 the original stays under the Urdu, ducked; the whole mix is then set to broadcast loudness. Only the "fit" render should use it.
 */
/** Below this peak (16-bit sample value, about -60 dBFS) a sentence counts as silent. */
const SILENT_PEAK = 33;

export async function renderDub({ plan, events, prepared, originalAudio, workDir, outPath, target, keepMix = null, mix = null, toneEq = "", room = null, pauseFloor = PAUSE_FLOOR_SEC, onProgress = () => {} }) {
  await fs.rm(workDir, { recursive: true, force: true });
  await fs.mkdir(workDir, { recursive: true });
  let done = 0;
  await mapLimit(plan, 4, async (c) => {
    const info = prepared.get(c.ttsId);
    const gain = info.lufs === null ? 0 : Math.max(-15, Math.min(15, target - info.lufs)); // same loudness as the kept speech
    const pre = [atempo(c.tempo), toneEq || null].filter(Boolean);
    const post = [`volume=${gain.toFixed(2)}dB`, "alimiter=limit=0.97", FMT];
    const dest = path.join(workDir, `${c.ttsId}.wav`);
    let source = info.rawPath;
    const sq = c.squeezeSec > 0.005 ? squeezeGraph(info.pauses || [], c.squeezeSec, info.duration, pauseFloor) : null;
    if (sq) { // v1.2.2: the missing time is cut out of the middle of the longest pauses FIRST (the speed-up, if any is still needed, comes after)
      source = path.join(workDir, `${c.ttsId}_sq.wav`);
      await ffmpeg(["-i", info.rawPath, "-filter_complex", sq.graph, "-map", "[out]", "-c:a", "pcm_s16le", source]);
    }
    const echo = room?.reverb ? reverbFilter(room.reverb.rt60, room.reverb.wet) : null; // v1.1.0: the room's reverb on the dubbed voice
    await ffmpeg(["-i", source, "-af", [...pre, echo, ...post].filter(Boolean).join(","), "-c:a", "pcm_s16le", dest]);
    // v1.6.2: a sentence that cannot be heard is never mixed in: the speech would be muted and nothing put in its place
    if (clipPeak(dest) < SILENT_PEAK) throw new AppError(`The voice of ${c.ttsId} came out silent (${clipPeak(info.rawPath) < SILENT_PEAK ? "its audio file holds no sound" : "it was lost while being processed"}: ${info.rawPath}). No dub was written.`, "DUB_SILENT");
    onProgress(++done, plan.length);
  });
  let mixed = path.join(workDir, "mix.wav");
  let mutes = events.filter((e) => e.type === "ur").map((e) => ({ start: e.start, end: e.end }));
  const natgeo = isUnderlayStyle(mix?.style);
  const opts = { ...NATGEO_DEFAULTS, ...(mix?.opts || {}) };
  let ducks = null;
  if (natgeo) { // the original stays, faint, under the Urdu (instead of being muted)
    const spans = duckSpans({ events, plan, leadSec: opts.leadSec, leadInSec: opts.leadInSec, releaseSec: opts.releaseSec, audioDuration: mix.audioDuration ?? Infinity });
    ducks = await buildDucks({ spans, originalAudio, probeDir: path.join(workDir, "duck_probe"), urduLufs: target, opts });
    mutes = ducks.map((d) => ({ start: d.start, end: d.end, gain: d.gain, fade: d.fade }));
  }
  const fillClips = [];
  if (room?.tone && !natgeo) { // v1.1.0: room tone under every muted stretch, so the dub does not sit in a silent hole
    let k = 0;
    for (const m of mutes) {
      if (m.end - m.start < 0.2) continue;
      const f = await makeToneFill(room.tone, m.end - m.start, path.join(workDir, `tone_fill_${k++}.wav`));
      fillClips.push({ file: f, start: m.start, maxEnd: m.end });
    }
  }
  mixTimeline({
    originalWav: originalAudio,
    outWav: mixed,
    clips: [...fillClips, ...plan.map((c) => ({ file: path.join(workDir, `${c.ttsId}.wav`), start: c.start, maxEnd: c.maxEnd }))],
    mutes,
    limitToOriginal: true, // v1.0.0: never longer than the original (an audio-only result must not outlast the video either)
  });
  let norm = null;
  if (natgeo) { // broadcast loudness + true-peak ceiling for the whole mix
    const leveled = path.join(workDir, "mix_leveled.wav");
    norm = await broadcastNormalize({ inWav: mixed, outWav: leveled, opts });
    mixed = leveled;
  }
  if (keepMix) await fs.copyFile(mixed, keepMix); // the lossless mix: used to put the audio on the video and to cut lip-sync clips
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const codec = outPath.toLowerCase().endsWith(".mp3") ? ["-c:a", "libmp3lame", "-q:a", "2"] : ["-c:a", "pcm_s16le"];
  await ffmpeg(["-i", mixed, ...codec, outPath]);
  const duration = await probeDuration(outPath);
  await fs.rm(workDir, { recursive: true, force: true });
  return { duration, ducks, norm, opts };
}

/** v1.0.0: files that only older versions made as a listening draft of the dub (test_dub.mp3). Called ONLY after step 3 succeeded; never touches anything else. v1.3.0: kept, not deleted. */
export const DRAFT_FILES = ["test_dub.mp3"];

/** v1.3.0: the draft files that exist in `outDir` are MOVED to output/old_drafts/ (never deleted). @returns {Promise<string[]>} the names that were moved (a file that cannot be moved is left and not reported). */
export async function removeDraftFiles(outDir, names = DRAFT_FILES) {
  const moved = [];
  for (const n of names) {
    const p = path.join(outDir, n);
    try {
      await fs.stat(p);
      const dir = path.join(outDir, "old_drafts");
      await fs.mkdir(dir, { recursive: true });
      await fs.rename(p, path.join(dir, freeName(dir, n)));
      moved.push(n);
    } catch { /* not there, or in use (Windows): leave it */ }
  }
  return moved;
}
