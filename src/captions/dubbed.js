// The videos that steps 1–3 (and the lip-sync flow) made, so STEP 4 "Video editing" can offer them first — no typing of paths.
import fs from "node:fs";
import { listJobs, jobPath } from "../jobs.js";

/** Newest first within a job: the lip-synced version, then the plain dub. `suffix` becomes part of the output file name. */
export const DUBBED_FILES = [
  { file: "dub_fit_lipsync.mp4", suffix: "urdu_lipsync", what: "Urdu dub + lip-sync" },
  { file: "dub_fit.mp4", suffix: "urdu", what: "Urdu dub" },
];

/** → [{ path, jobId, base, label }] for every finished video in the Jobs folder (newest job first). Never throws: a broken job folder is skipped. */
export function listDubbedVideos({ jobs, exists = fs.existsSync, pathOf = jobPath } = {}) {
  let list = jobs;
  if (!list) {
    try { list = listJobs(); } catch { list = []; }
  }
  const out = [];
  for (const job of list) {
    for (const f of DUBBED_FILES) {
      const p = pathOf(job, "output", f.file);
      if (exists(p)) out.push({ path: p, jobId: job.id, base: `${job.id}_${f.suffix}`, label: `${job.id}  —  ${f.what}` });
    }
  }
  return out;
}
