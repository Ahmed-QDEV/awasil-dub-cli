// workflow/preview.js — v1.0.0: the optional PREVIEW of step 3. It makes the same dub as the whole
// run — voice copy, loudness, the same balanced fitting, the same style, the picture slowed if allowed — but only for one stretch of about 30 s, into output/preview.mp3 (and
// preview.mp4 for a video result). Everything it makes that is useful for the whole run (the copied voices in tts/_vc) is reused afterwards: nothing is done twice.
import fs from "node:fs";
import path from "node:path";
import { jobPath } from "../jobs.js";
import { ffmpeg } from "../utils/ffmpeg.js";
import { formatTime } from "../utils/time.js";
import { prepareUrdu, renderDub } from "../pipeline/assemble.js";
import { planBalanced, tierSummary } from "../pipeline/fitting.js";
import { slowdownSummary, buildWarpedAudio, buildWarpedVideo } from "../pipeline/slowdown.js";
import { natgeoOptions } from "../pipeline/natgeo.js";
import { matchTone } from "../pipeline/toneMatch.js";
import { matchRoom } from "../pipeline/roomMatch.js";
import { pickPreviewWindow } from "../pipeline/preview.js";
import { muxDub } from "../pipeline/video.js";

/**
 * @param ctx  (an object) job, events, found:Map, plan:{want,slow,mixStyle}, s, sched, vid, out, getTarget(), voiceConvert(foundSubset), say, status, T(label, fn), ask(question)
 * @returns {Promise<boolean>} true = go on with the whole dub
 */
export async function runPreview(ctx) {
  const { job, events, found, plan, s, sched, vid, out, getTarget, voiceConvert, say, status, T, ask } = ctx;
  const win = pickPreviewWindow(events, { sec: s.previewSec, duration: job.duration });
  if (!win) { say.info("There is nothing to preview (no Urdu sentence)."); return true; }
  say.plain(`\nPREVIEW: ${formatTime(win.a)} – ${formatTime(win.b)} of the video (${win.urCount} Urdu sentence${win.urCount === 1 ? "" : "s"}${win.keepCount ? `, ${win.keepCount} kept stretch${win.keepCount === 1 ? "" : "es"}` : ""}).`);
  const dir = jobPath(job, "work", "preview");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(out, { recursive: true });

  const subset = new Map([...found].filter(([id]) => win.ttsIds.has(id)));
  const voice = await T("The voice copy (preview sentences)", () => voiceConvert(subset));
  status("Preparing the preview …");
  const prepared = await prepareUrdu({ ttsFiles: voice.files, rawDir: path.join(dir, "ur_raw"), pauses: s.squeezePauses !== false, pauseFloor: s.pauseFloorSec });
  const urDur = new Map([...prepared].map(([id, v]) => [id, v.duration]));
  const L = win.length;
  const origCut = path.join(dir, "orig.wav");
  await ffmpeg(["-ss", String(win.a), "-t", String(L), "-i", jobPath(job, "original_audio.wav"), "-c:a", "pcm_s16le", origCut]);
  const target = await getTarget();
  const wantVideo = plan.want === "video" && vid.hasVideo;
  const bal = planBalanced({ events: win.events, durations: urDur, sched: s.squeezePauses === false ? sched : { ...sched, elastic: new Map([...prepared].map(([id, v]) => [id, v.elastic || 0])) }, audioDuration: L, minFactor: s.videoSlowMin, allowSlow: wantVideo && plan.slow });

  let orig = origCut;
  let dur = L;
  let videoFor = null;
  if (wantVideo) {
    const cutV = path.join(dir, "src.mp4");
    await ffmpeg(["-ss", String(win.a), "-t", String(L), "-i", job.sourcePath, "-an", "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", cutV]);
    videoFor = cutV;
    if (bal.windows.length) {
      const warped = path.join(dir, "orig_warped.wav");
      const warpedV = path.join(dir, "src_warped.mp4");
      await buildWarpedAudio({ originalWav: origCut, windows: bal.windows, duration: L, workDir: path.join(dir, "warp"), outWav: warped });
      await buildWarpedVideo({ video: cutV, windows: bal.windows, duration: L, fps: vid.fps, workDir: path.join(dir, "warp"), outVideo: warpedV });
      orig = warped; dur = bal.audioDuration; videoFor = warpedV;
      say.info(`Preview: ${slowdownSummary(bal)}`);
    }
  }
  const mixWav = path.join(dir, "mix.wav");
  const mix = plan.mixStyle === "natgeo" ? { style: "natgeo", opts: natgeoOptions(s), audioDuration: dur } : null;
  let toneEq = ""; // the same tone matching as the whole dub (equalisation only)
  if (plan.tone && s.toneMatch !== false) {
    try { toneEq = (await matchTone({ originalAudio: orig, spans: bal.events.filter((e) => e.type === "ur").map((e) => ({ start: e.start, end: e.end })), clips: [...prepared.values()].map((v) => v.rawPath), workDir: path.join(dir, "tone") })).filter; } catch { toneEq = ""; }
  }
  let room = null;
  if (plan.tone && (s.roomMatch !== false || s.noiseMatch !== false)) {
    try { room = await matchRoom({ originalAudio: orig, events: bal.events, duration: dur, workDir: path.join(dir, "room"), wantReverb: s.roomMatch !== false, wantTone: s.noiseMatch !== false }); if (!room.tone && !room.reverb) room = null; } catch { room = null; }
  }
  status("Building preview.mp3 …");
  await T("Building preview.mp3", () => renderDub({ plan: bal.plan, events: bal.events, prepared, originalAudio: orig, workDir: path.join(dir, "build"), outPath: path.join(out, "preview.mp3"), target: target.lufs, keepMix: mixWav, mix, toneEq, room, pauseFloor: s.pauseFloorSec }));
  status(null);
  say.ok(`preview.mp3  →  ${say.path(path.join(out, "preview.mp3"))}`);
  if (videoFor) {
    await T("Putting the preview audio on the picture", () => muxDub({ video: videoFor, audio: mixWav, outPath: path.join(out, "preview.mp4") }));
    say.ok(`preview.mp4  →  ${say.path(path.join(out, "preview.mp4"))}`);
    say.media(job.id, [{ path: path.join(out, "preview.mp4"), label: "Preview of the dub" }]); // v1.5.3: listen/watch right here, then answer the question below
  }
  const cut = bal.plan.filter((c) => c.status === "cut").length;
  const t = tierSummary(bal);
  if (t) say.info(t);
  say.info(cut ? `${cut} preview sentence(s) are cut off at the end: shorten their translation, or let the AI merge short lines.` : "Every sentence of the preview fits.");
  fs.rmSync(dir, { recursive: true, force: true });
  return ask("Listen to the preview. Go on and make the WHOLE dub now?");
}
