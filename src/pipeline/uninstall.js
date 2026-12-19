// uninstall.js — v1.2.0: "Destroy the tool completely" (Settings, last item). Erases EVERYTHING the tool put on this computer, and the tool itself.
// Two parts, so the dangerous one is small and tested:
//   planUninstall()    — pure-ish: lists what would be erased (with sizes) and REFUSES paths that are not clearly the tool's own.
//   executeUninstall() — erases the listed things one by one (a failure is reported, the rest continues), then hands the tool's own folder to a small
//                        helper that waits until this program has exited (a running program cannot delete its own files, above all on Windows) and removes it.
// Nothing here runs unless the person types the word DELETE in Settings and then confirms once more.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import config, { PROJECT_ROOT, userDataDir, modelsHome } from "../config.js";
import { listComponents, pathSize, hfHubDir, fmtSize } from "./downloads.js";

export const CONFIRM_WORD = "DELETE";

/** A path the tool may erase: absolute, deep enough, not a drive root, not the home folder or any folder above it. Pure. */
export function isSafeTarget(p, { home = os.homedir(), platform = process.platform } = {}) {
  if (!p || !path.isAbsolute(p)) return false;
  const norm = path.resolve(p);
  const parsed = path.parse(norm);
  if (norm === parsed.root) return false;
  const rel = path.relative(parsed.root, norm).split(path.sep).filter(Boolean);
  if (rel.length < 2) return false; // "C:\\Users", "/home", "/usr" …
  const h = path.resolve(home);
  const cmp = (x) => (platform === "win32" ? x.toLowerCase() : x);
  if (cmp(norm) === cmp(h) || cmp(h).startsWith(cmp(norm) + path.sep)) return false; // the home folder itself or something that contains it
  return true;
}

/** Is `dir` really the tool's own folder? (package.json named awasil-dub-cli + src/config.js) */
export function isToolFolder(dir, { exists = fs.existsSync, read = (f) => fs.readFileSync(f, "utf8") } = {}) {
  try {
    if (!exists(path.join(dir, "src", "config.js"))) return false;
    return JSON.parse(read(path.join(dir, "package.json"))).name === "awasil-dub-cli";
  } catch { return false; }
}

const inside = (child, parent) => { const r = path.relative(path.resolve(parent), path.resolve(child)); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };

/**
 * What would be erased. `skipped` lists things that exist but were left alone with the reason (a folder outside the tool's places that does not look like the tool's).
 * @returns {{items:{id,label,path,bytes}[], wingetUndo:string[], skipped:{path,why}[], root:string, totalBytes:number}}
 */
export function planUninstall(settings, {
  root = PROJECT_ROOT, env = process.env, platform = process.platform, home = os.homedir(), exists = fs.existsSync, sizeOf = pathSize, rootOk = isToolFolder(root),
} = {}) {
  const items = [], skipped = [];
  const seen = new Set();
  const dataDir = userDataDir({ env, platform, home });
  const hub = hfHubDir(env, home);
  const known = (p) => inside(p, root) || inside(p, dataDir) || inside(p, modelsHome({ env })) || (inside(p, hub) && /models--Systran--faster-whisper-/.test(p));
  const add = (id, label, p, { force = false } = {}) => {
    if (!p) return;
    const abs = path.resolve(p);
    if (seen.has(abs) || !exists(abs)) return;
    if (!isSafeTarget(abs, { home, platform })) { skipped.push({ path: abs, why: "too broad to erase safely" }); return; }
    if (!force && !known(abs)) { skipped.push({ path: abs, why: "outside the places the tool uses — erase it yourself if you want it gone" }); return; }
    seen.add(abs);
    items.push({ id, label, path: abs, bytes: sizeOf(abs) });
  };
  // 1. what the tool downloaded or installed (Seed-VC, Wav2Lip, MeanVC2, Fish, Whisper models …) — including a folder the person moved elsewhere only if it looks like the tool's
  const rows = listComponents(settings, { env, platform, home });
  for (const r of rows) for (const p of r.paths) add(r.id, r.label, p, { force: false });
  // 2. the per-user data folder (everything the tool keeps outside its own folder)
  add("data", "The tool's per-user data folder", dataDir);
  // 3. the saved keys and settings outside the tool's folder
  const sharedSettings = env.AWASIL_SETTINGS_PATH || path.join(home, ".awasil-cli-settings.json");
  add("keys", "Saved API keys and shared settings (your home folder)", sharedSettings, { force: true });
  // v1.5.4: the keys are kept encrypted next to it (the store and the record of its key); both go together or the leftover would be useless
  add("keys-store", "Saved API keys (encrypted, your home folder)", path.join(path.dirname(sharedSettings), ".awasil-cli-vault"), { force: true });
  add("keys-record", "The protection record of the saved keys (your home folder)", path.join(path.dirname(sharedSettings), ".awasil-cli-vault-key"), { force: true });
  // 4. work folders configured to live outside the tool's folder
  for (const [id, label, p] of [["jobs", "Your jobs (transcripts, translations, dubbed files)", config.jobs?.dir], ["voices", "Saved voices", config.voices?.dir]]) if (p && !inside(p, root)) add(id, label, p);
  // 5. the tool itself — LAST. Everything inside it (Jobs, voices, logs, settings, node_modules, the models of older versions) goes with it.
  const wingetUndo = settings?.installedByTool?.python310 ? rows.filter((r) => r.id === "python310").map((r) => r.remove).filter(Boolean) : [];
  const rootItem = rootOk && isSafeTarget(root, { home, platform }) && exists(root) ? { id: "tool", label: "The tool itself: its program, Jobs, voices, logs and settings (this whole folder)", path: path.resolve(root), bytes: sizeOf(root) } : null;
  if (!rootItem) skipped.push({ path: path.resolve(root), why: "this does not look like the tool's own folder, so it is NOT erased" });
  const list = items.filter((i) => !rootItem || !inside(i.path, rootItem.path)); // things inside the tool folder are covered by it
  if (rootItem) list.push(rootItem);
  return { items: list, wingetUndo, skipped, root: rootItem ? rootItem.path : "", totalBytes: list.reduce((a, i) => a + i.bytes, 0) };
}

/** The lines shown before asking. Pure. */
export function planLines(plan) {
  const out = ["This will ERASE, permanently and without a recycle bin:"];
  plan.items.forEach((i, n) => out.push(`  ${n + 1}. ${i.label} — ${fmtSize(i.bytes)}\n       ${i.path}`));
  if (plan.wingetUndo.length) out.push(`  ·  Python installed by the tool (removed with Windows' own uninstaller): ${plan.wingetUndo.join(" ; ")}`);
  out.push(`Total about ${fmtSize(plan.totalBytes)}.`);
  if (plan.skipped.length) { out.push("Left alone:"); plan.skipped.forEach((s) => out.push(`  ·  ${s.path} — ${s.why}`)); }
  out.push("Not touched: FFmpeg, Node.js, Git and any other program you installed yourself; the Hugging Face models other programs use are erased only if they are Whisper models of this tool.");
  return out;
}

/** The helper command that removes the tool's folder AFTER this program has exited. Pure. */
export function selfRemoveCommand(root, platform = process.platform) {
  if (platform === "win32") return { cmd: "cmd.exe", args: ["/d", "/s", "/c", `ping -n 4 127.0.0.1 >nul & rmdir /s /q "${root}"`] };
  return { cmd: "sh", args: ["-c", 'sleep 2; rm -rf -- "$1"', "sh", root] };
}

/**
 * Erases the plan. Items are removed one by one; an error does not stop the others. The tool's own folder is NOT removed here: a detached helper does it once
 * this program has exited. @returns {{removed:string[], failed:{path,error}[], wingetOk:boolean|null, helperStarted:boolean}}
 */
export function executeUninstall(plan, { rm = fs.rmSync, run = spawnSync, launch = spawn, platform = process.platform, tmp = os.tmpdir(), onStep = () => {} } = {}) {
  const removed = [], failed = [];
  let wingetOk = null;
  if (plan.wingetUndo.length && platform === "win32") {
    onStep("Removing Python with Windows' uninstaller …");
    const r = run("winget", ["uninstall", "-e", "--id", plan.wingetUndo[0].split("--id ")[1] || "Python.Python.3.10"], { stdio: "inherit" });
    wingetOk = !r.error && r.status === 0;
  }
  for (const it of plan.items) {
    if (it.id === "tool") continue;
    onStep(`Erasing ${it.path} …`);
    try { rm(it.path, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); removed.push(it.path); } catch (e) { failed.push({ path: it.path, error: e.message }); }
  }
  let helperStarted = false;
  if (plan.root) {
    try {
      const h = selfRemoveCommand(plan.root, platform);
      const child = launch(h.cmd, h.args, { cwd: tmp, detached: true, stdio: "ignore", windowsHide: true });
      child.unref();
      helperStarted = true;
    } catch (e) { failed.push({ path: plan.root, error: `could not start the helper: ${e.message}` }); }
  }
  return { removed, failed, wingetOk, helperStarted };
}
