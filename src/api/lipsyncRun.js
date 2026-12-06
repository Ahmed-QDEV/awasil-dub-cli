// Batch v0.11.0: new.
// lipsyncRun.js — sends the exported clips (lipsync/seg_NNN.mp4 + seg_NNN_audio.mp3) to a lip-sync service, waits, and saves each result as
// lipsync/done/seg_NNN.mp4 — exactly where the manual route puts them, so "Put the lip-synced clips back" works unchanged.
//   • State lives in lipsync/_jobs.json: { provider, model, jobs: { seg_001: { jobId, status, submittedAt, finishedAt?, error? } } }.
//   • Resume: a clip that already has a result is skipped; a clip that was sent but not finished is NOT sent again (its job id is polled).
//   • A failing clip is recorded and the others go on. 401/403 and 402 (plan/payment) stop the whole run at once.
//   • Nothing here asks the maintainer anything: consent, the estimate and the one-clip trial are the caller's job (stages.js).
import fs from "node:fs";
import path from "node:path";
import { mapLimit, probeDuration } from "../utils/ffmpeg.js";
import { DONE_EXTS } from "../pipeline/lipsync.js";
import { AppError } from "../utils/AppError.js";
import { LIPSYNC_PROVIDERS } from "./lipsyncProviders.js";

export const jobsPath = (dir) => path.join(dir, "_jobs.json");
const stemOf = (seg) => seg.file.replace(/\.mp4$/, "");
const TERMINAL = new Set(["completed", "failed", "noop"]);

export function readJobs(dir) {
  try { return JSON.parse(fs.readFileSync(jobsPath(dir), "utf8")); } catch { return { provider: null, model: null, jobs: {} }; }
}
function writeJobs(dir, state) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(jobsPath(dir), JSON.stringify(state, null, 2));
}
const hasDone = (dir, stem) => DONE_EXTS.some((e) => fs.existsSync(path.join(dir, "done", stem + e)));

/** Which clips still need the service: no result yet. `only` = a list of segment numbers (the one-clip trial). */
export function pendingSegments(manifest, dir, only = null) {
  return manifest.segments.filter((s) => (!only || only.includes(s.n)) && !hasDone(dir, stemOf(s)));
}

/** Totals for the consent screen: how many clips, how many seconds are billed, how many bytes are uploaded. */
export function describeUpload(segments, dir) {
  const bytes = segments.reduce((a, s) => a + [s.file, s.audio].reduce((b, f) => b + (fs.existsSync(path.join(dir, f)) ? fs.statSync(path.join(dir, f)).size : 0), 0), 0);
  return { clips: segments.length, seconds: segments.reduce((a, s) => a + s.duration, 0), bytes, longest: segments.reduce((m, s) => Math.max(m, s.duration), 0) };
}

/**
 * @param manifest   lipsync/segments.json
 * @param opts.only  segment numbers to handle (default all that have no result)
 * @param opts.sleep injectable (tests)
 * @returns {{done:number[], failed:{n:number,error:string}[], warnings:string[], pending:number[], stopped:string|null}}
 */
export async function runLipsyncApi({ manifest, dir, providerId, settings, key, model, only = null, concurrency = 2, pollMs, maxWaitMs, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), onProgress = () => {} }) {
  const provider = LIPSYNC_PROVIDERS[providerId];
  if (!provider?.api) throw new AppError(`"${providerId}" has no API route.`, "NO_API");
  if (!key) throw new AppError(`No ${provider.label} key.`, "API_AUTH");
  const interval = pollMs ?? provider.pollMs ?? 10_000;
  const limit = maxWaitMs ?? (Number(settings.lipsyncMaxWaitMin) || 30) * 60_000;

  let state = readJobs(dir);
  if (state.provider !== providerId) state = { provider: providerId, model, jobs: {} }; // job ids of another service mean nothing here
  state.model = model;
  const save = () => writeJobs(dir, state);

  const todo = pendingSegments(manifest, dir, only);
  const result = { done: [], failed: [], warnings: [], pending: [], stopped: null };
  let finished = 0;
  let sameErr = { msg: "", n: 0 }; // the service rejecting EVERYTHING with one message (no credits, bad account …): stop instead of trying every clip
  const tick = () => onProgress({ done: finished, total: todo.length });
  tick();

  const handle = async (seg) => {
    if (result.stopped) { result.pending.push(seg.n); return; }
    const stem = stemOf(seg);
    let job = state.jobs[stem];
    try {
      if (!job?.jobId || job.status === "failed" || job.status === "noop") {
        const sent = await provider.submit({ key, settings, model, videoFile: path.join(dir, seg.file), audioFile: path.join(dir, seg.audio) });
        job = state.jobs[stem] = { jobId: sent.id, status: "pending", submittedAt: new Date(now()).toISOString() };
        save();
      }
      const t0 = now();
      let wait = interval;
      let last;
      for (;;) {
        last = await provider.poll({ key, settings, id: job.jobId });
        job.status = last.status;
        if (TERMINAL.has(last.status)) break;
        save();
        if (now() - t0 > limit) {
          result.pending.push(seg.n);
          result.warnings.push(`clip ${seg.n}: still not finished after ${Math.round(limit / 60000)} min — its job is kept; run this again later to keep waiting`);
          return;
        }
        await sleep(wait);
        wait = Math.min(Math.round(wait * 1.25), 30_000);
        if (result.stopped) { result.pending.push(seg.n); return; }
      }
      if (last.status !== "completed") {
        job.error = last.error || (last.status === "noop" ? "the service changed nothing (no face found?)" : "the service reported a failure");
        save();
        result.failed.push({ n: seg.n, error: job.error });
        return;
      }
      const dest = path.join(dir, "done", `${stem}.mp4`);
      try {
        await provider.download({ key, settings, url: last.url, dest });
      } catch (e) {
        // the result address is temporary: ask once more for a fresh one
        const again = await provider.poll({ key, settings, id: job.jobId });
        if (!again.url) throw e;
        await provider.download({ key, settings, url: again.url, dest });
      }
      job.finishedAt = new Date(now()).toISOString();
      save();
      const got = await probeDuration(dest).catch(() => 0);
      if (Math.abs(got - seg.duration) > 0.3) result.warnings.push(`clip ${seg.n}: the returned clip lasts ${got.toFixed(2)} s, the original ${seg.duration.toFixed(2)} s — check where it ends`);
      result.done.push(seg.n);
    } catch (e) {
      if (job) { job.error = e.message; save(); }
      if (e.code === "API_AUTH" || e.status === 402) {
        result.stopped = e.status === 402
          ? `The service asks for a plan or payment (402): ${e.message}`
          : `The service refused the key or the plan (${e.status || "401/403"}): ${e.message}`;
        result.pending.push(seg.n);
        return;
      }
      result.failed.push({ n: seg.n, error: e.message });
      const first = String(e.message).split("\n")[0];
      sameErr = sameErr.msg === first ? { msg: first, n: sameErr.n + 1 } : { msg: first, n: 1 };
      if (sameErr.n >= 3 && !result.done.length && !result.stopped) result.stopped = `Every clip so far was refused with the same message, so the run was stopped: ${first}`;
    } finally {
      finished++;
      tick();
    }
  };

  await mapLimit(todo, concurrency, handle);
  result.pending.sort((a, b) => a - b);
  result.done.sort((a, b) => a - b);
  return result;
}
