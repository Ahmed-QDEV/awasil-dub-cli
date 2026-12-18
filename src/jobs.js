// jobs.js — one folder per video under Jobs/. job.json records where the job stands, so each of
// the four steps can be run on a different day.
import { TARGET } from "./pipeline/languages.js";
import fs from "node:fs";
import path from "node:path";
import config from "./config.js";

export const STATUS_ORDER = ["created", "transcribed", "reviewed", "prompted", "dubbed"];
export const statusAtLeast = (job, status) => STATUS_ORDER.indexOf(job.status) >= STATUS_ORDER.indexOf(status);

const STATUS_NAMES = { created: "Created", transcribed: "Transcribed", reviewed: "Reviewed", prompted: "Prompted", dubbed: "Dubbed" };

/**
 * v1.0.0: the label shown for a job in the lists, e.g. "Dubbed · voice copied (Seed-VC) · National Geographic style · lip-sync".
 * A job that is only "dubbed" says so; the extras are shown only when they really happened (recorded by step 3 / found as a file).
 * `exists` is injectable for the test. Pure apart from that.
 */
export function statusLabel(job, { exists = fs.existsSync } = {}) {
  if (job.kind === "text") return "Text to voice"; // v1.5.3: a job made from a text, with no video
  const parts = [STATUS_NAMES[job.status] ?? String(job.status ?? "?")];
  if (job.status === "dubbed") {
    if (job.voiceCopy?.converted > 0) parts.push(`voice copied (${job.voiceCopy.engine === "meanvc2" ? "MeanVC2" : "Seed-VC"})`);
    if (job.mixStyle === "natgeo") parts.push("National Geographic style");
    if (job.slowed?.windows > 0) parts.push("picture slowed in places");
    try { if (exists(jobPath(job, "output", `${job.dubBase || "dub_fit"}_lipsync.mp4`))) parts.push("lip-sync"); } catch { /* unreadable folder: no extra */ }
  }
  return parts.join(" · ");
}

export function slugify(name) {
  const s = String(name).toLowerCase().replace(/\.[^.]+$/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || "video";
}

// Batch v0.12.0: what the user never touches lives in Jobs/<id>/operations/. At the top of the job folder stays only what a person reads, edits, pastes into or takes away:
// review.txt · translation_request*.txt · translation_ur.txt · tts/ · output/.   v1.0.0: lipsync/ went inside operations/ too (the tool always prints its full path when
// the by-hand route of step 4 needs it). tts/ deliberately STAYS at the top: the person works in it (puts audio files there, listens to tts/_vc to compare the copied voice with the original).
// Jobs made by older versions are tidied at start, and a folder that cannot be moved (open in Explorer) is still found at its old place.
export const OPS_DIR = "operations";
export const INTERNAL_NAMES = ["job.json", "original_audio.wav", "units.raw.json", "units.json", "lines.json", "timeline.json", "plan_fit.json", "work", "lipsync"];
const isInternal = (rel) => INTERNAL_NAMES.includes(String(rel ?? "").split(/[\\/]/)[0]);

/** Moves the internal files of a job made by an older version into operations/. Never overwrites: a name already there stays, the old copy is left where it is. @returns {string[]} what was moved */
export function tidyJob(dir) {
  const moved = [];
  const ops = path.join(dir, OPS_DIR);
  for (const name of INTERNAL_NAMES) {
    const from = path.join(dir, name);
    const to = path.join(ops, name);
    if (!fs.existsSync(from) || fs.existsSync(to)) continue;
    try {
      fs.mkdirSync(ops, { recursive: true });
      fs.renameSync(from, to);
      moved.push(name);
    } catch { /* in use or locked (Windows): jobPath() still finds the file at its old place */ }
  }
  return moved;
}

/** Tidies every job folder of an older version. @returns {number} how many job folders were changed */
export function tidyAllJobs() {
  if (!fs.existsSync(config.jobs.dir)) return 0;
  let n = 0;
  for (const d of fs.readdirSync(config.jobs.dir, { withFileTypes: true })) {
    if (d.isDirectory() && tidyJob(path.join(config.jobs.dir, d.name)).length) n++;
  }
  return n;
}

export function createJob(sourcePath) {
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${stamp}_${slugify(path.basename(sourcePath))}`;
  let id = base;
  for (let n = 2; fs.existsSync(path.join(config.jobs.dir, id)); n++) id = `${base}-${n}`;
  const dir = path.join(config.jobs.dir, id);
  fs.mkdirSync(path.join(dir, OPS_DIR, "work"), { recursive: true });
  const job = { id, sourcePath: path.resolve(sourcePath), status: "created", createdAt: new Date().toISOString(), targetLang: TARGET.code }; // v1.1.0: the language this job is dubbed INTO
  saveJob(job);
  return job;
}

export const jobDir = (job) => path.join(config.jobs.dir, job.id);
/** Internal names go to operations/ (or to their old place when only an old, not yet tidied copy exists); everything else is at the top of the job folder. */
export const jobPath = (job, ...p) => {
  const dir = jobDir(job);
  if (!isInternal(p[0])) return path.join(dir, ...p);
  const inOps = path.join(dir, OPS_DIR, ...p);
  const old = path.join(dir, ...p);
  return !fs.existsSync(inOps) && fs.existsSync(old) ? old : inOps;
};
const jobFile = (id) => {
  const dir = path.join(config.jobs.dir, id);
  const inOps = path.join(dir, OPS_DIR, "job.json");
  return fs.existsSync(inOps) || !fs.existsSync(path.join(dir, "job.json")) ? inOps : path.join(dir, "job.json");
};

export function saveJob(job) {
  const dir = path.join(config.jobs.dir, job.id);
  fs.mkdirSync(dir, { recursive: true });
  job.updatedAt = new Date().toISOString();
  const file = jobFile(job.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(job, null, 2), "utf8");
  return job;
}

export function loadJob(id) {
  const job = JSON.parse(fs.readFileSync(jobFile(id), "utf8"));
  // v1.0.0: the FOLDER NAME is the job's name. When the user renames the folder by hand, job.json still carries the old name — the tool follows the folder
  // (every path is built from job.id) and corrects the file, so the new name shows everywhere and nothing is written back under the old name.
  if (job.id !== id) {
    job.renamedFrom = job.id;
    job.id = id;
    try { saveJob(job); } catch { /* read-only folder: the corrected id still holds for this run */ }
  }
  return job;
}

/** Newest first. */
export function listJobs() {
  if (!fs.existsSync(config.jobs.dir)) return [];
  return fs
    .readdirSync(config.jobs.dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(config.jobs.dir, d.name, OPS_DIR, "job.json")) || fs.existsSync(path.join(config.jobs.dir, d.name, "job.json")))
    .map((d) => loadJob(d.name))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function readJson(job, name) {
  return JSON.parse(fs.readFileSync(jobPath(job, name), "utf8"));
}
export function writeJson(job, name, data) {
  fs.mkdirSync(path.dirname(jobPath(job, name)), { recursive: true });
  fs.writeFileSync(jobPath(job, name), JSON.stringify(data, null, 2), "utf8");
}

/**
 * v1.3.0: automatic resume of step 1. An earlier, interrupted transcription of the SAME file (same path, the job never got past "created") is continued instead of starting
 * a second job: its finished chunks are reused (transcribe.js checks that nothing they depend on has changed). Newest first; null when there is none.
 * @param {string} sourcePath  @param {object[]} [jobs] injectable list (tests)
 */
export function findResumableJob(sourcePath, jobs = listJobs()) {
  const want = path.resolve(sourcePath);
  return jobs.find((j) => j.status === "created" && j.kind !== "text" && path.resolve(j.sourcePath) === want) || null;
}
