// Batch v0.8.0: new. Lip-sync services bill by the minute and re-draw the mouth; only Urdu-over-English stretches need that, so Arabic and
// pauses keep their original frames (cheaper, and the real recitation lips stay real).
// lipsync.js — optional: only the stretches where Urdu REPLACES English need a new mouth. Arabic and pauses keep their original frames.
//   planSegments   : which pieces of the video to send to a lip-sync service (pure)
//   exportSegments : cut them (video + the dubbed audio) into lipsync/seg_001.mp4 … + manifest
//   composeLipsync : put the returned, lip-synced clips back into the original video; the audio is OUR dubbed mix
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, mapLimit } from "../utils/ffmpeg.js";
import { AppError } from "../utils/AppError.js";

const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * @param plan   clips of the FINAL (fit) schedule: { ttsId, start, end }
 * @param events timeline events (to know where kept speech is)
 * @returns {{n:number,start:number,end:number,clips:string[]}[]}
 */
// Batch v0.11.0: maxLen (seconds, 0 = no limit) — a service may refuse long clips. Two neighbouring clips are NOT merged when the result would be longer, so a
// split always falls in the pause between two sentences. A single sentence longer than maxLen cannot be split without cutting a word: it stays whole and carries `long: true`.
export function planSegments({ plan, events, audioDuration, pad = 0.25, mergeGap = 1.5, guard = 0.03, minLen = 1.0, maxLen = 0 }) {
  const keeps = events.filter((e) => e.type === "keep").map((e) => [e.start, e.end]).sort((a, b) => a[0] - b[0]);
  const clips = [...plan].sort((a, b) => a.start - b.start);
  const segs = [];
  for (const c of clips) {
    const a = Math.max(0, c.start - pad);
    const b = Math.min(audioDuration, c.end + pad);
    const last = segs[segs.length - 1];
    // merge when close AND no kept speech lies between
    const between = last && keeps.some(([ks, ke]) => ke > last.end - pad && ks < c.start);
    const tooLong = maxLen > 0 && last && b - last.start > maxLen;
    if (last && a - last.end <= mergeGap && !between && !tooLong) { last.end = Math.max(last.end, b); last.clips.push(c.ttsId); }
    else segs.push({ start: a, end: b, clips: [c.ttsId] });
  }
  // never touch the frames of kept speech
  for (const s of segs) {
    for (const [ks, ke] of keeps) {
      if (ke <= s.start || ks >= s.end) continue;
      if (ks <= s.start) s.start = ke + guard;
      else s.end = ks - guard;
    }
  }
  // a very short stretch is hard for lip-sync models: widen it into the free room around it
  segs.forEach((s, i) => {
    if (s.end - s.start >= minLen) return;
    const lo = Math.max(i > 0 ? segs[i - 1].end : 0, ...keeps.filter(([, ke]) => ke <= s.start).map(([, ke]) => ke + guard));
    const hi = Math.min(i < segs.length - 1 ? segs[i + 1].start : audioDuration, ...keeps.filter(([ks]) => ks >= s.end).map(([ks]) => ks - guard));
    const need = minLen - (s.end - s.start);
    s.start = Math.max(lo, s.start - need / 2);
    s.end = Math.min(hi, s.end + need / 2);
  });
  return segs.filter((s) => s.end - s.start > 0.2).map((s, i) => ({ n: i + 1, start: r3(s.start), end: r3(s.end), clips: s.clips, ...(maxLen > 0 && s.end - s.start > maxLen + 1e-9 ? { long: true } : {}) }));
}

const name = (n) => `seg_${String(n).padStart(3, "0")}`;

export async function exportSegments({ segments, sourceVideo, dubWav, outDir, video, onProgress = () => {} }) {
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(path.join(outDir, "done"), { recursive: true });
  let done = 0;
  await mapLimit(segments, 2, async (s) => {
    const d = s.end - s.start;
    const audio = path.join(outDir, `${name(s.n)}_audio.mp3`);
    await ffmpeg(["-ss", String(s.start), "-t", String(d), "-i", dubWav, "-c:a", "libmp3lame", "-q:a", "2", audio]);
    await ffmpeg([
      "-ss", String(s.start), "-t", String(d), "-i", sourceVideo, "-ss", String(s.start), "-t", String(d), "-i", dubWav,
      "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-crf", "17", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest",
      path.join(outDir, `${name(s.n)}.mp4`),
    ]);
    onProgress(++done, segments.length);
  });
  const manifest = { source: path.basename(sourceVideo), width: video.width, height: video.height, fps: video.fps, segments: segments.map((s) => ({ ...s, file: `${name(s.n)}.mp4`, audio: `${name(s.n)}_audio.mp3`, duration: r3(s.end - s.start) })) };
  await fs.writeFile(path.join(outDir, "segments.json"), JSON.stringify(manifest, null, 2));
  const total = segments.reduce((a, s) => a + s.end - s.start, 0);
  await fs.writeFile(path.join(outDir, "run_wav2lip.py"), wav2lipScript(), "utf8");
  await fs.writeFile(path.join(outDir, "README.txt"), [
    `${segments.length} clips, ${total.toFixed(0)} s in total — ONLY the stretches where the Urdu replaces English. Arabic and pauses are not here: they keep their original lips.`,
    "",
    "For each clip:",
    "  seg_001.mp4        the original picture with the dubbed audio already on it",
    "  seg_001_audio.mp3  the same audio alone (for services that take video + audio separately)",
    "",
    "1. Send each clip to a lip-sync service (video + audio → video with the mouth matched to the audio).",
    "2. Save every result in the folder  done/  under the SAME name:  done/seg_001.mp4, done/seg_002.mp4 …",
    "   Missing ones are simply left as they are in the original video.",
    "3. In the tool: menu 4 → “Put the lip-synced clips back”.",
    "",
    "Free option on your own computer / Kaggle: run_wav2lip.py (see menu 4 → Wav2Lip).",
    "The sound of the final video is always the tool's own dubbed audio, not the service's.",
    "",
  ].join("\n"), "utf8");
  return { manifest, total };
}

/**
 * v1.1.0: the helper that runs Wav2Lip (github.com/Rudrabha/Wav2Lip — open source, runs on YOUR computer or on Kaggle/Colab) over every clip.
 * Written from Wav2Lip's documented command line (inference.py --checkpoint_path --face --audio --outfile) and NOT run against the real program.
 * Clips already in done/ are skipped, so a stopped run can simply be started again; a clip where it finds no face is reported and left out.
 */
export function wav2lipScript() {
  return [
    "# run_wav2lip.py — runs Wav2Lip over every clip in this folder and saves the results in done/.",
    "# Usage:  python run_wav2lip.py PATH_TO_Wav2Lip_FOLDER [--checkpoint PATH_TO_wav2lip_gan.pth] [--resize 1]",
    "#   The Wav2Lip folder is the one you cloned (it contains inference.py). The checkpoint defaults to <folder>/checkpoints/wav2lip_gan.pth.",
    "#   Without a graphics card (GPU) this is very slow; Kaggle/Colab give a free one. Wav2Lip is for research/personal use — read its licence before commercial use.",
    "import sys, subprocess, glob, os, argparse",
    "ap = argparse.ArgumentParser()",
    "ap.add_argument('wav2lip')",
    "ap.add_argument('--checkpoint', default='')",
    "ap.add_argument('--resize', default='1', help='resize_factor: 2 = half the size (faster)')",
    "a = ap.parse_args()",
    "here = os.path.dirname(os.path.abspath(__file__))",
    "ck = a.checkpoint or os.path.join(a.wav2lip, 'checkpoints', 'wav2lip_gan.pth')",
    "if not os.path.exists(os.path.join(a.wav2lip, 'inference.py')): sys.exit('inference.py not found in ' + a.wav2lip)",
    "if not os.path.exists(ck): sys.exit('checkpoint not found: ' + ck)",
    "os.makedirs(os.path.join(here, 'done'), exist_ok=True)",
    "clips = sorted(c for c in glob.glob(os.path.join(here, 'seg_*.mp4')))",
    "bad = []",
    "for i, clip in enumerate(clips, 1):",
    "    stem = os.path.basename(clip)[:-4]",
    "    out = os.path.join(here, 'done', stem + '.mp4')",
    "    if os.path.exists(out): print(f'[{i}/{len(clips)}] {stem}: already done'); continue",
    "    print(f'[{i}/{len(clips)}] {stem} ...', flush=True)",
    "    r = subprocess.run([sys.executable, 'inference.py', '--checkpoint_path', ck, '--face', clip, '--audio', os.path.join(here, stem + '_audio.mp3'), '--outfile', out, '--resize_factor', a.resize], cwd=a.wav2lip)",
    "    if r.returncode != 0 or not os.path.exists(out): bad.append(stem); print(f'   {stem}: failed (often: no face found) — left as the original picture')",
    "print(f'Done. {len(clips) - len(bad)} of {len(clips)} clips. Failed: ' + (', '.join(bad) or 'none'))",
    "print('Next, in the tool: menu 4 → Put the lip-synced clips back.')",
    "",
  ].join("\n");
}

export const DONE_EXTS = [".mp4", ".mov", ".mkv", ".webm"];
export function findDone(manifest, outDir, fsSync) {
  const found = [];
  const missing = [];
  for (const s of manifest.segments) {
    const stem = s.file.replace(/\.mp4$/, "");
    const ext = DONE_EXTS.find((e) => fsSync.existsSync(path.join(outDir, "done", stem + e)));
    if (ext) found.push({ ...s, doneFile: path.join(outDir, "done", stem + ext) });
    else missing.push(s.n);
  }
  return { found, missing };
}

/** Original video with the returned clips laid over their stretches; audio = the dubbed mix. */
export async function composeLipsync({ sourceVideo, dubWav, clips, video, workDir, outPath, onProgress = () => {} }) {
  if (!clips.length) throw new AppError("No lip-synced clips were found in done/.", "NO_CLIPS");
  await fs.mkdir(workDir, { recursive: true });
  const { width: W, height: H, fps } = video;
  const parts = [];
  let last = "[0:v]";
  clips.forEach((c, i) => {
    const k = i + 1;
    parts.push(`[${k}:v]fps=${fps},scale=${W}:${H}:flags=lanczos,setsar=1,trim=duration=${(c.end - c.start).toFixed(3)},setpts=PTS-STARTPTS+${c.start.toFixed(3)}/TB[o${k}]`);
    parts.push(`${last}[o${k}]overlay=enable='between(t,${c.start.toFixed(3)},${c.end.toFixed(3)})':eof_action=pass[v${k}]`);
    last = `[v${k}]`;
  });
  const script = path.join(workDir, "compose.txt");
  await fs.writeFile(script, parts.join(";\n"), "utf8");
  onProgress("Re-encoding the video …");
  await ffmpeg([
    "-i", sourceVideo, ...clips.flatMap((c) => ["-i", c.doneFile]), "-i", dubWav,
    "-filter_complex_script", script, "-map", last, "-map", `${clips.length + 1}:a:0`,
    "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", outPath,
  ]);
  await fs.rm(workDir, { recursive: true, force: true });
}
