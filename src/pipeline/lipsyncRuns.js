// lipsyncRuns.js — v1.2.3: doing the lip-sync of a video AGAIN without losing the first result.
// Run 1 = "<dub>_lipsync.mp4" and the clips' results in lipsync/done/. A new run keeps run 1 as it is and the new files get "(2)", "(3)" …:
// the earlier results move to "done (1)" (and the list of service jobs to "_jobs (1).json"), the new video is "<dub>_lipsync (2).mp4".
import fs from "node:fs";
import path from "node:path";

/** The file name of the lip-synced video of run `n`: "dub_x_lipsync.mp4", "dub_x_lipsync (2).mp4", … Pure. */
export const lipName = (base, n = 1) => `${base}_lipsync${n > 1 ? ` (${n})` : ""}.mp4`;

/** Which run the clips in `dir/done` belong to: 1 + the highest k of the archived "done (k)" folders. */
export function runNumber(dir, fsImpl = fs) {
  let names = [];
  try { names = fsImpl.readdirSync(dir); } catch { return 1; }
  const ks = names.map((n) => /^done \((\d+)\)$/.exec(n)).filter(Boolean).map((m) => Number(m[1]));
  return ks.length ? Math.max(...ks) + 1 : 1;
}

/**
 * Closes the current run: lipsync/done → "done (n)", _jobs.json → "_jobs (n).json" (only what exists and holds something), and makes an empty done/ for the next run.
 * Nothing is deleted. → { run, moved: [names] }
 */
export function archiveResults(dir, fsImpl = fs) {
  const run = runNumber(dir, fsImpl);
  const moved = [];
  const done = path.join(dir, "done");
  try {
    if (fsImpl.existsSync(done) && fsImpl.readdirSync(done).length) {
      fsImpl.renameSync(done, path.join(dir, `done (${run})`));
      moved.push(`done (${run})`);
    }
  } catch (e) { throw new Error(`could not keep the first results (${e.message}) — close the files that are open in lipsync/done and try again`); }
  const jobs = path.join(dir, "_jobs.json");
  if (fsImpl.existsSync(jobs)) {
    fsImpl.renameSync(jobs, path.join(dir, `_jobs (${run}).json`));
    moved.push(`_jobs (${run}).json`);
  }
  fsImpl.mkdirSync(done, { recursive: true });
  return { run, moved };
}
