// The videos that steps 1–3 (and the lip-sync flow) made, so STEP 4 "Video editing" can offer them first — no typing of paths.
// v1.0.0 (update): the dub files are named after what was done (dub_ur_local_seedvc_natgeo_slowed.mp4 …), so a job can hold several; every one is offered, lip-synced ones first.
import fs from "node:fs";
import path from "node:path";
import { listJobs, jobPath } from "../jobs.js";
import { describeDub } from "../pipeline/naming.js";

const isDub = (f) => /^dub_.+\.mp4$/i.test(f); // not preview.mp4

/** → [{ path, jobId, base, label }] for every finished video in the Jobs folder (newest job first; in a job: lip-synced first, then A–Z). Never throws: a broken job folder is skipped. */
export function listDubbedVideos({ jobs, readdir = fs.readdirSync, pathOf = jobPath } = {}) {
  let list = jobs;
  if (!list) {
    try { list = listJobs(); } catch { list = []; }
  }
  const out = [];
  for (const job of list) {
    let files = [];
    try { files = readdir(pathOf(job, "output")).filter(isDub); } catch { continue; }
    files.sort((a, b) => Number(b.includes("_lipsync")) - Number(a.includes("_lipsync")) || a.localeCompare(b));
    for (const f of files) {
      const stem = path.basename(f, path.extname(f));
      out.push({ path: pathOf(job, "output", f), jobId: job.id, base: `${job.id}_${stem}`, label: `${job.id}  —  ${describeDub(stem)}`, ...(job.targetLang ? { lang: job.targetLang } : {}) });
    }
  }
  return out;
}
