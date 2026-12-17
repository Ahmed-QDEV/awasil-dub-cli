// updateRun.js — v1.5.2: the partial update — asks GitHub which files of the newest release differ from this copy, downloads only those, checks every one against the
// hash GitHub lists, and only then (when the person agreed) puts them in place. The decisions are in updatePlan.js; this file does the network and file work.
//   • Nothing is changed before EVERY file is downloaded and verified (a lost connection leaves the folder exactly as it was).
//   • A file that is replaced is first MOVED to _backup/<from>-to-<to>/ (the same folder layout); a file that cannot be put in place undoes the steps already done.
//   • Nothing is deleted except the tool's own temporary download folder (_update_tmp/). The person's data is never part of an update (updatePlan.PROTECTED).
//   • .awasil-update.json records the hashes of the installed release, so the next update knows which files the person edited.
// Only talks to github.com (api.github.com and raw.githubusercontent.com) over HTTPS, for the repository named in updateCheck.js.
import fs from "node:fs";
import path from "node:path";
import { REPO, parseVersion, compareVersions } from "./updateCheck.js";
import { gitBlobSha, localShas, planUpdate, toFetch, newName, describePlan, backupName, isSafePath, isProtected } from "./updatePlan.js";
import { freeName } from "../pipeline/safeNames.js";

export const RECORD = ".awasil-update.json";
const API = `https://api.github.com/repos/${REPO}`;
const RAW = `https://raw.githubusercontent.com/${REPO}`;
const LIMITS = { files: 3000, fileBytes: 50 * 1024 * 1024 };

async function http(url, { fetchFn = globalThis.fetch, timeoutMs = 20000, json = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { headers: { Accept: json ? "application/vnd.github+json" : "*/*", "User-Agent": "awasil-dub-cli" }, signal: controller.signal });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} for ${url.replace(/^https:\/\//, "").slice(0, 80)}`), { status: res.status });
    return json ? await res.json() : Buffer.from(await res.arrayBuffer());
  } finally { clearTimeout(timer); }
}

/** The newest release: its tag (or "main" when there is no release yet), its commit and the version inside. @returns {Promise<{ref:string, commit:string, tree:string, version:string}>} */
export async function resolveRelease(o = {}) {
  let ref = "main";
  try { const j = await http(`${API}/releases/latest`, { ...o, json: true }); if (parseVersion(j.tag_name)) ref = String(j.tag_name); } catch (e) { if (e.status !== 404) throw e; }
  const c = await http(`${API}/commits/${encodeURIComponent(ref)}`, { ...o, json: true });
  const commit = String(c.sha); const tree = String(c.commit?.tree?.sha || "");
  if (!/^[0-9a-f]{40}$/.test(commit) || !/^[0-9a-f]{40}$/.test(tree)) throw new Error("GitHub gave an unexpected answer for the newest release.");
  let version = String(ref).replace(/^v/i, "");
  if (!parseVersion(version)) { const pkg = JSON.parse((await http(`${RAW}/${commit}/package.json`, o)).toString("utf8")); version = String(pkg.version); }
  if (!parseVersion(version)) throw new Error("The newest release has no readable version.");
  return { ref, commit, tree, version };
}

/** path → hash of every file of a tree. */
export async function fetchTree(treeSha, o = {}) {
  const j = await http(`${API}/git/trees/${treeSha}?recursive=1`, { ...o, json: true });
  if (j.truncated) throw new Error("The file list of the release is too long to read in one piece.");
  const map = new Map();
  for (const e of j.tree || []) if (e.type === "blob" && /^[0-9a-f]{40}$/.test(e.sha)) map.set(String(e.path), String(e.sha));
  if (map.size > LIMITS.files) throw new Error("The release lists an unexpected number of files.");
  return map;
}

/** The files of the installed release: from the update record, or from the release tag of the installed version; null when neither is available. */
export async function loadBase({ root, current, ...o }) {
  try {
    const rec = JSON.parse(fs.readFileSync(path.join(root, RECORD), "utf8"));
    if (rec && rec.version === current && rec.files && typeof rec.files === "object") return new Map(Object.entries(rec.files));
  } catch { /* no record yet */ }
  for (const tag of [`v${current}`, current]) {
    try { const c = await http(`${API}/commits/${encodeURIComponent(tag)}`, { ...o, json: true }); return await fetchTree(String(c.commit.tree.sha), o); } catch { /* try the next name */ }
  }
  return null;
}

/** path → the hashes of the file in the folder (a path with no file is left out). */
export function scanLocal(root, paths) {
  const local = new Map();
  for (const p of paths) {
    try { const f = path.join(root, ...p.split("/")); if (fs.statSync(f).isFile()) local.set(p, localShas(fs.readFileSync(f))); } catch { /* not there / unreadable */ }
  }
  return local;
}

/**
 * Looks at the newest release and compares it with this folder. Changes nothing.
 * @returns {Promise<{state:"newer"|"current"|"ahead", current:string, release:{ref:string,commit:string,tree:string,version:string}, remote:Map<string,string>, plan:ReturnType<typeof planUpdate>|null}>}
 */
export async function preparePlan({ root, current, fetchFn, timeoutMs } = {}) {
  const o = { fetchFn, timeoutMs };
  const release = await resolveRelease(o);
  const cmp = compareVersions(release.version, current);
  const remote = await fetchTree(release.tree, o);
  const state = cmp === null ? "ahead" : cmp > 0 ? "newer" : cmp === 0 ? "current" : "ahead";
  if (state !== "newer") return { state, current, release, remote, plan: null };
  const base = await loadBase({ root, current, ...o });
  const plan = planUpdate({ remote, base, local: scanLocal(root, [...remote.keys()].filter((p) => isSafePath(p) && !isProtected(p))) });
  return { state, current, release, remote, plan };
}

/** Downloads every file the plan needs into a new folder under _update_tmp/ and checks its hash. Nothing else is touched. @returns {Promise<string>} the folder */
export async function downloadAll({ root, release, plan, fetchFn, timeoutMs, onProgress = () => {} }) {
  const stage = path.join(root, "_update_tmp", `${release.version}-${Date.now()}`);
  fs.mkdirSync(stage, { recursive: true });
  const need = toFetch(plan); let done = 0;
  let failure = null; let next = 0;
  const worker = async () => {
    while (next < need.length && !failure) {
      const it = need[next++];
      try {
        const buf = await http(`${RAW}/${release.commit}/${it.path.split("/").map(encodeURIComponent).join("/")}`, { fetchFn, timeoutMs });
        if (buf.length > LIMITS.fileBytes) throw new Error(`${it.path} is larger than expected.`);
        if (gitBlobSha(buf) !== it.sha) throw new Error(`${it.path} did not arrive intact (its hash is not the one GitHub lists).`);
        const f = path.join(stage, ...it.path.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf);
        onProgress(++done, need.length, it.path);
      } catch (e) { failure = failure || e; }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]); // every worker ends before anything is cleaned up
  if (failure) { removeStage(root, stage); throw failure; }
  return stage;
}

/** Removes the tool's own temporary download folder (and only that). */
export function removeStage(root, stage) {
  const base = path.join(root, "_update_tmp") + path.sep;
  if (stage.startsWith(base)) { try { fs.rmSync(stage, { recursive: true, force: true }); fs.rmdirSync(path.join(root, "_update_tmp")); } catch { /* not empty / in use: harmless */ } }
}

/**
 * Puts the downloaded files in place. Replaced files are moved to the backup folder first; any failure undoes what was already done.
 * @returns {{replaced:string[], added:string[], savedNext:string[], backupDir:string}}
 */
export function applyPlan({ root, stage, plan, current, release }) {
  const backupDir = path.join(root, ...backupName(current, release.version).split("/"));
  const journal = []; // {kind:"update", target, saved} | {kind:"add", target} | {kind:"new", target}
  const replaced = []; const added = []; const savedNext = [];
  const abs = (p) => path.join(root, ...p.split("/"));
  try {
    for (const it of toFetch(plan)) {
      const from = path.join(stage, ...it.path.split("/")); const target = abs(it.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (it.action === "add") {
        if (fs.existsSync(target)) { const n = path.join(path.dirname(target), freeName(path.dirname(target), path.basename(newName(it.path)))); fs.renameSync(from, n); journal.push({ kind: "new", target: n }); savedNext.push(path.relative(root, n).split(path.sep).join("/")); continue; }
        fs.renameSync(from, target); journal.push({ kind: "add", target }); added.push(it.path);
      } else if (it.action === "update") {
        const saved = path.join(backupDir, ...it.path.split("/")); const sdir = path.dirname(saved); fs.mkdirSync(sdir, { recursive: true });
        const savedFree = path.join(sdir, freeName(sdir, path.basename(saved)));
        let mode = null; try { mode = fs.statSync(target).mode; } catch { /* gone */ }
        fs.renameSync(target, savedFree); journal.push({ kind: "update", target, saved: savedFree });
        fs.renameSync(from, target); if (mode !== null && process.platform !== "win32") { try { fs.chmodSync(target, mode); } catch { /* keep the default */ } }
        replaced.push(it.path);
      } else if (it.action === "edited") {
        const dir = path.dirname(target); const n = path.join(dir, freeName(dir, path.basename(newName(it.path))));
        fs.renameSync(from, n); journal.push({ kind: "new", target: n }); savedNext.push(path.relative(root, n).split(path.sep).join("/"));
      }
    }
  } catch (e) {
    for (const j of journal.reverse()) {
      try {
        if (j.kind === "update") { try { fs.rmSync(j.target, { force: true }); } catch { /* not written yet */ } fs.renameSync(j.saved, j.target); } // our own half-done copy goes, the original comes back
        else fs.rmSync(j.target, { force: true }); // a file this update itself had just added
      } catch { /* best effort: the original is still in the backup folder */ }
    }
    throw Object.assign(new Error(`The update was not applied (${e.code || e.message}); the earlier files were put back. Close every other window of the tool and try again.`), { cause: e });
  }
  return { replaced, added, savedNext, backupDir };
}

/** The record the next update starts from. */
export function writeRecord({ root, release, remote }) {
  const files = {}; for (const [p, sha] of remote) if (isSafePath(p) && !isProtected(p)) files[p] = sha;
  const tmp = path.join(root, `${RECORD}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ version: release.version, commit: release.commit, updatedAt: new Date().toISOString(), files }, null, 2), "utf8");
  fs.renameSync(tmp, path.join(root, RECORD));
}

/**
 * The whole update. apply=false only looks and returns the plan. Never throws: a failure is {ok:false, text}.
 * @returns {Promise<{ok:boolean, state:string, text:string, lines:string[], current:string, latest:string|null, plan?:any, replaced?:string[], added?:string[], savedNext?:string[], backupDir?:string, packagesChanged?:boolean, restart?:boolean}>}
 */
export async function runUpdate({ root, current, apply = false, fetchFn, timeoutMs, onProgress } = {}) {
  let prep;
  try { prep = await preparePlan({ root, current, fetchFn, timeoutMs }); } catch (e) { return { ok: false, state: "error", text: `Could not look up the newest release (${String(e.message).slice(0, 120)}). Nothing was changed.`, lines: [], current, latest: null }; }
  const latest = prep.release.version;
  if (prep.state === "current") return { ok: true, state: "current", text: `You have the newest version (${current}).`, lines: [], current, latest };
  if (prep.state === "ahead") return { ok: true, state: "ahead", text: `This copy (${current}) is newer than the newest release (${latest}).`, lines: [], current, latest };
  const plan = /** @type {ReturnType<typeof planUpdate>} */ (prep.plan);
  const lines = describePlan(plan, { current, latest });
  if (!apply) return { ok: true, state: "plan", text: `Version ${latest} is available (installed: ${current}).`, lines, current, latest, plan, packagesChanged: plan.packagesChanged };
  let stage;
  try {
    stage = await downloadAll({ root, release: prep.release, plan, fetchFn, timeoutMs, onProgress });
    const r = applyPlan({ root, stage, plan, current, release: prep.release });
    try { writeRecord({ root, release: prep.release, remote: prep.remote }); } catch { /* only the next update loses its starting point: it then treats differing files as changed (with backups) */ }
    removeStage(root, stage);
    const text = `Updated ${current} → ${latest}: ${r.replaced.length} file(s) replaced, ${r.added.length} added${r.savedNext.length ? `, ${r.savedNext.length} saved next to your edited copy (…new)` : ""}. Close the tool and open it again to use the new version.`;
    return { ok: true, state: "updated", text, lines, current, latest, plan, ...r, packagesChanged: plan.packagesChanged, restart: true };
  } catch (e) {
    if (stage) removeStage(root, stage);
    return { ok: false, state: "failed", text: `${String(e.message).slice(0, 220)} Nothing was changed.`, lines, current, latest };
  }
}
