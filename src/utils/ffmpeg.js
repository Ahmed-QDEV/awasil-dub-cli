// ffmpeg.js — thin wrappers around the ffmpeg / ffprobe binaries (no fluent-ffmpeg needed).
import { spawn } from "node:child_process";
import config from "../config.js";
import { AppError } from "./AppError.js";

export function run(bin, args, { cwd, env, onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => {
      const t = d.toString();
      stderr += t;
      if (stderr.length > 3_000_000) stderr = stderr.slice(-1_500_000);
      onStderr?.(t);
    });
    child.on("error", (err) =>
      reject(err.code === "ENOENT" ? new AppError(`"${bin}" was not found on PATH. Install FFmpeg and try again.`, "TOOL_NOT_FOUND") : err)
    );
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

export async function ffmpeg(args, opts) {
  const r = await run(config.audio.ffmpegBin, ["-hide_banner", "-nostdin", "-y", ...args], opts);
  if (r.code !== 0) throw new AppError(`ffmpeg failed (exit ${r.code}):\n${r.stderr.slice(-700)}`, "FFMPEG_FAILED");
  return r;
}

export async function probeDuration(file) {
  const r = await run(config.audio.ffprobeBin, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]);
  const d = parseFloat(r.stdout.trim());
  if (r.code !== 0 || !Number.isFinite(d)) throw new AppError(`Could not read the duration of: ${file}`, "PROBE_FAILED");
  return d;
}

/** Mean level in dB of a file (volumedetect). -91 for digital silence. */
export async function meanVolume(file) {
  const r = await ffmpeg(["-i", file, "-af", "volumedetect", "-f", "null", "-"]);
  const m = r.stderr.match(/mean_volume:\s*(-?[\d.]+|-inf)\s*dB/);
  if (!m || m[1] === "-inf") return -91;
  return parseFloat(m[1]);
}

/**
 * Integrated loudness (EBU R128) in LUFS — perceptual and gated, so silence inside the file does not drag it down.
 * null when the file is too short / silent to measure.
 */
export async function measureLufs(file) {
  const r = await ffmpeg(["-nostats", "-i", file, "-af", "ebur128=framelog=quiet", "-f", "null", "-"]);
  const m = [...r.stderr.matchAll(/\bI:\s+(-?\d+(?:\.\d+)?|-inf)\s+LUFS/g)].pop();
  if (!m || m[1] === "-inf") return null;
  const v = parseFloat(m[1]);
  return v <= -69 ? null : v; // -70 = "nothing to measure"
}

/** Runs fn over items with at most `limit` in flight. Keeps result order. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
