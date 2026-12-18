// media.js — v1.5.2: what the web page may show of the results: the finished dubs of every job and the original of the video, to play and to compare.
// The only files that can ever be served are
//   • the audio/video files directly inside <jobs>/<job>/output/ (the results the tool made), and
//   • the original video/audio of that job exactly as job.json records it ("@original").
// Every name is checked (no path parts, no hidden files, an allowed extension, the real path stays inside output/), so the page can never read any other file.
// Nothing here prints, deletes or changes a file. Pure apart from the file reads.
import fs from "node:fs";
import path from "node:path";
import { describeDub } from "../pipeline/naming.js";

export const ORIGINAL = "@original";
export const VIDEO_EXT = [".mp4", ".mkv", ".webm", ".mov", ".m4v"];
export const AUDIO_EXT = [".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"];
const TYPES = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mkv": "video/x-matroska", ".webm": "video/webm", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac" };

export const mediaKind = (name) => { const e = path.extname(String(name)).toLowerCase(); return VIDEO_EXT.includes(e) ? "video" : AUDIO_EXT.includes(e) ? "audio" : null; };
export const mimeOf = (name) => TYPES[path.extname(String(name)).toLowerCase()] || "application/octet-stream";

/** A job id or a file name is one plain name: no separators, no "..", not hidden, not empty. */
export const isPlainName = (s) => typeof s === "string" && s.length > 0 && s.length < 260 && !/[\\/\0]/.test(s) && s !== "." && s !== ".." && !s.startsWith(".");

/** The recorded job file (operations/job.json, or the old place). null when unreadable. */
function readJob(jobsDir, id) {
  for (const f of [path.join(jobsDir, id, "operations", "job.json"), path.join(jobsDir, id, "job.json")]) {
    try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { /* try the next place */ }
  }
  return null;
}

/** "dub_ur_api_std_lipsync (2).mp4" → "Urdu dub · API voice · standard style · lip-sync (2)"; any other name is shown as it is. */
export function resultLabel(name) {
  const stem = path.basename(name, path.extname(name));
  return /^dub_/.test(stem) ? describeDub(stem) : stem;
}

/**
 * Every job that has at least one result, newest first.
 * @returns {{id:string, title:string, original:{name:string, kind:string, size:number}|null, results:{name:string, label:string, kind:string, size:number, mtimeMs:number}[]}[]}
 */
export function listResults(jobsDir) {
  let dirs = [];
  try { dirs = fs.readdirSync(jobsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && isPlainName(d.name)); } catch { return []; }
  const jobs = [];
  for (const d of dirs) {
    const results = [];
    try {
      for (const f of fs.readdirSync(path.join(jobsDir, d.name, "output"), { withFileTypes: true })) {
        if (!f.isFile() || !isPlainName(f.name)) continue;
        const kind = mediaKind(f.name); if (!kind) continue;
        const st = fs.statSync(path.join(jobsDir, d.name, "output", f.name));
        results.push({ name: f.name, label: resultLabel(f.name), kind, size: st.size, mtimeMs: st.mtimeMs });
      }
    } catch { /* no output folder yet */ }
    if (!results.length) continue;
    const nat = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    const stemOf = (n) => path.basename(n, path.extname(n));
    results.sort((a, b) => nat(stemOf(a.name), stemOf(b.name)) || nat(a.name, b.name)); // a dub, then its lip-synced versions
    let original = null;
    const o = resolveMedia(jobsDir, d.name, ORIGINAL);
    if (o) original = { name: path.basename(o.file), kind: mediaKind(o.file) || "video", size: o.size };
    jobs.push({ newest: Math.max(...results.map((r) => r.mtimeMs)), job: { id: d.name, title: d.name, original, results } });
  }
  jobs.sort((a, b) => b.newest - a.newest);
  return jobs.map((j) => j.job);
}

/**
 * The real file behind (job id, name), or null when it is not one the page may see.
 * @returns {{file:string, size:number, type:string}|null}
 */
export function resolveMedia(jobsDir, id, name) {
  if (!isPlainName(id)) return null;
  let file;
  if (name === ORIGINAL) {
    const job = readJob(jobsDir, id);
    if (!job || typeof job.sourcePath !== "string" || !mediaKind(job.sourcePath)) return null;
    file = job.sourcePath;
  } else {
    if (!isPlainName(name) || !mediaKind(name)) return null;
    file = path.join(jobsDir, id, "output", name);
  }
  try {
    const real = fs.realpathSync(file);
    if (name !== ORIGINAL) {
      const root = fs.realpathSync(path.join(jobsDir, id, "output"));
      if (path.dirname(real) !== root) return null; // a link that leads out of the folder
    }
    const st = fs.statSync(real);
    if (!st.isFile()) return null;
    return { file: real, size: st.size, type: mimeOf(real) };
  } catch { return null; }
}

/**
 * v1.5.3: the files to show for a result, as the page needs them. specs: { path?:string, original?:true, label:string }. A path counts only when it is a media file directly
 * inside <jobs>/<jobId>/output/ (checked with resolveMedia, the same strict rule as for serving); `original` is the job's recorded source. Anything else is left out.
 * @returns {{label:string, job:string, file:string, kind:string, name:string, path:string}[]}
 */
export function mediaItems(jobsDir, jobId, specs) {
  const out = [];
  for (const sp of specs || []) {
    let file = null;
    if (sp.original) file = ORIGINAL;
    else if (typeof sp.path === "string") {
      let real; try { real = fs.realpathSync(sp.path); } catch { continue; }
      const out1 = path.join(jobsDir, jobId, "output");
      let root; try { root = fs.realpathSync(out1); } catch { continue; }
      if (path.dirname(real) !== root) continue;
      file = path.basename(real);
    }
    if (!file) continue;
    const m = resolveMedia(jobsDir, jobId, file);
    if (!m) continue;
    out.push({ label: String(sp.label || path.basename(m.file)), job: jobId, file, kind: mediaKind(m.file) || "video", name: path.basename(m.file), path: m.file });
  }
  return out;
}

/**
 * The HTTP Range header (browsers ask for pieces of a video to play and to jump around).
 * @returns {null | "invalid" | {start:number, end:number}}  null = no usable header (send everything)
 */
export function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start; let end;
  if (m[1] === "") { const n = Number(m[2]); if (!n) return "invalid"; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (!(start <= end) || start >= size) return "invalid";
  return { start, end };
}
