// assemble.js — Step 3b (menu 3 since v0.9.0; it was step 4): Urdu audio + the ORIGINAL audio → the dubbed audio, on the original timeline.
//   Urdu: edge silence trimmed → speed-up if the schedule says so (pitch kept) → loudness matched (LUFS) to the Arabic that is kept.
//   Original: copied untouched everywhere except the English spans (see mixer.js).
import { reverbGraph, makeToneFill } from "./roomMatch.js";
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, probeDuration, measureLufs, mapLimit } from "../utils/ffmpeg.js";
import { AppError } from "../utils/AppError.js";
import { mixTimeline } from "./mixer.js";
import { duckSpans, buildDucks, broadcastNormalize, NATGEO_DEFAULTS } from "./natgeo.js";
import config from "../config.js";

const FMT = `aformat=sample_fmts=s16:sample_rates=${config.audio.mixRate}:channel_layouts=stereo`;
const TRIM = "silenceremove=start_periods=1:start_duration=0:start_threshold=-50dB";

/** Normalises every Urdu audio file (trim, 48 kHz stereo) and measures it. */
export async function prepareUrdu({ ttsFiles, rawDir, onProgress = () => {} }) {
  await fs.mkdir(rawDir, { recursive: true });
  const ids = [...ttsFiles.keys()];
  let done = 0;
  const out = new Map();
  await mapLimit(ids, 4, async (id) => {
    const rawPath = path.join(rawDir, `${id}.wav`);
    await ffmpeg(["-i", ttsFiles.get(id), "-af", `${TRIM},areverse,${TRIM},areverse,${FMT}`, "-c:a", "pcm_s16le", rawPath]);
    const duration = await probeDuration(rawPath).catch(() => 0); // an all-silent file trims to nothing
    if (duration < 0.05) throw new AppError(`The audio for ${id} is silent or empty.`, "TTS_SILENT");
    out.set(id, { rawPath, duration, lufs: await measureLufs(rawPath) }); // null for a clip too short to measure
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
export async function renderDub({ plan, events, prepared, originalAudio, workDir, outPath, target, keepMix = null, mix = null, toneEq = "", room = null, onProgress = () => {} }) {
  await fs.rm(workDir, { recursive: true, force: true });
  await fs.mkdir(workDir, { recursive: true });
  let done = 0;
  await mapLimit(plan, 4, async (c) => {
    const info = prepared.get(c.ttsId);
    const gain = info.lufs === null ? 0 : Math.max(-15, Math.min(15, target - info.lufs)); // same loudness as the kept speech
    const pre = [atempo(c.tempo), toneEq || null].filter(Boolean);
    const post = [`volume=${gain.toFixed(2)}dB`, "alimiter=limit=0.97", FMT];
    const dest = path.join(workDir, `${c.ttsId}.wav`);
    if (room?.reverb) { // v1.1.0: the room's reverb on the dubbed voice (afir with a synthetic impulse response)
      await ffmpeg(["-i", info.rawPath, "-i", room.reverb.irFile, "-filter_complex", reverbGraph({ pre, post, rt60: room.reverb.rt60, wet: room.reverb.wet }), "-c:a", "pcm_s16le", dest]);
    } else await ffmpeg(["-i", info.rawPath, "-af", [...pre, ...post].join(","), "-c:a", "pcm_s16le", dest]);
    onProgress(++done, plan.length);
  });
  let mixed = path.join(workDir, "mix.wav");
  let mutes = events.filter((e) => e.type === "ur").map((e) => ({ start: e.start, end: e.end }));
  const natgeo = mix?.style === "natgeo";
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

/** v1.0.0: files that only older versions made as a listening draft of the dub (test_dub.mp3). Called ONLY after step 3 succeeded; never touches anything else. */
export const DRAFT_FILES = ["test_dub.mp3"];

/** Removes the draft files that exist in `outDir`. @returns {Promise<string[]>} the names that were removed (a file that cannot be removed is left and not reported). */
export async function removeDraftFiles(outDir, names = DRAFT_FILES) {
  const removed = [];
  for (const n of names) {
    const p = path.join(outDir, n);
    try {
      await fs.stat(p);
      await fs.rm(p);
      removed.push(n);
    } catch { /* not there, or in use (Windows): leave it */ }
  }
  return removed;
}
