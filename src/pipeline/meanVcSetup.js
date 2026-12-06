// v1.0.0: new.
// meanVcSetup.js — MeanVC2, the second "make the Urdu sound like the speaker" engine (the first is Seed-VC).
// What it is (from the project's own pages, checked on 2026-12-02): a small zero-shot voice-conversion model (Apache-2.0) run by audio.cpp's `audiocpp_cli`
// (a C++ program, Apache-2.0, no Python). It takes the speech to convert (--audio) and a SHORT recording of the target voice (--voice-ref) — no training.
//   audiocpp_cli --task vc --family meanvc2 --model <file>.gguf --backend cpu --audio source.wav --voice-ref ref.wav --out converted.wav
// The tool never ships either program or model: after the maintainer agrees it downloads (1) audio.cpp's Windows CPU package from the project's latest release
// (the file is found through GitHub's release list, so its name and real size come from the server, not from a guess) and (2) the model file, then unpacks.
// If a server answers differently (renamed file, no network) the tool says so plainly and prints the manual route; nothing is half-installed
// (downloads go to a .part file that is renamed only when complete).
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { PROJECT_ROOT } from "../config.js";

export const MEANVC_RELEASE_API = "https://api.github.com/repos/0xShug0/audio.cpp/releases/latest";
export const MEANVC_RELEASES_PAGE = "https://github.com/0xShug0/audio.cpp/releases";
export const MEANVC_MODEL_PAGE = "https://huggingface.co/audio-cpp/audio.cpp-gguf";
export const MEANVC_MODEL_SUBDIR = "MeanVC2-GGUF";
export const MEANVC_MODEL_FILE = "meanvc2-120ms-40ms-fp32.gguf"; // the project's documented example path: models/MeanVC2-GGUF/meanvc2-120ms-40ms-fp32.gguf
export const MEANVC_MODEL_URL = `${MEANVC_MODEL_PAGE}/resolve/main/${MEANVC_MODEL_SUBDIR}/${MEANVC_MODEL_FILE}`;
export const MEANVC_BACKENDS = ["cpu", "vulkan", "cuda", "best"];
export const MEANVC_PROJECT_DOC = "https://github.com/0xShug0/audio.cpp/blob/main/docs/audio_tools.md";

export const meanVcDirOf = (settings) => path.resolve(PROJECT_ROOT, settings.meanvcDir || path.join("models", "meanvc2"));
export const backendOf = (settings) => (MEANVC_BACKENDS.includes(settings.meanvcBackend) ? settings.meanvcBackend : "cpu");

/** The model file: the maintainer's own path (Settings) or the default place inside meanvcDir. */
export function modelPathOf(settings) {
  const own = String(settings.meanvcModel || "").trim();
  return own ? path.resolve(PROJECT_ROOT, own) : path.join(meanVcDirOf(settings), MEANVC_MODEL_SUBDIR, MEANVC_MODEL_FILE);
}

function search(dir, names, depth) {
  if (depth < 0) return "";
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return ""; }
  for (const e of entries) if (e.isFile() && names.includes(e.name)) return path.join(dir, e.name);
  for (const e of entries) if (e.isDirectory()) { const f = search(path.join(dir, e.name), names, depth - 1); if (f) return f; }
  return "";
}

/** The audiocpp_cli program: the maintainer's own path (Settings), or the first one found inside meanvcDir (a downloaded package unpacks into a folder). "" when none. */
export function findRunner(settings, { platform = process.platform } = {}) {
  const own = String(settings.meanvcExe || "").trim();
  if (own) { const f = path.resolve(PROJECT_ROOT, own); return fs.existsSync(f) ? f : ""; }
  return search(meanVcDirOf(settings), platform === "win32" ? ["audiocpp_cli.exe"] : ["audiocpp_cli"], 5);
}

/**
 * Is MeanVC2 ready? Looks at the files, and starts the program once with --help (nothing is converted) to catch a missing DLL.
 * @returns {{ok:boolean, exe:string, model:string, backend:string, problems:string[]}}
 */
export function checkMeanVc(settings, { run = spawnSync, platform = process.platform } = {}) {
  const problems = [];
  const exe = findRunner(settings, { platform });
  const model = modelPathOf(settings);
  if (!exe) problems.push(`the audio.cpp program (audiocpp_cli) was not found${String(settings.meanvcExe || "").trim() ? ` at ${settings.meanvcExe}` : ` inside ${meanVcDirOf(settings)}`}`);
  if (!fs.existsSync(model)) problems.push(`the MeanVC2 model file was not found: ${model}`);
  else if (fs.statSync(model).size < 1e6) problems.push(`the MeanVC2 model file looks incomplete (${fs.statSync(model).size} bytes): ${model}`);
  if (exe && !problems.length) {
    const r = run(exe, ["--help"], { encoding: "utf8", cwd: path.dirname(exe) });
    if (r.error) problems.push(`the audio.cpp program could not be started: ${r.error.message}`);
    else if (r.status !== 0 && !String(r.stdout || r.stderr || "").trim()) problems.push(`the audio.cpp program started but printed nothing (exit ${r.status}) — a missing system file (DLL)?`);
  }
  return { ok: !problems.length, exe, model, backend: backendOf(settings), problems };
}

/** The Windows CPU package among a release's files (names looked like audiocpp-windows-cpu-balance.zip; "balance" is preferred, then "portable"). Pure. */
export function pickRunnerAsset(assets, platform = process.platform) {
  if (platform !== "win32") return null;
  const rank = (n) => (/balance/i.test(n) ? 0 : /portable/i.test(n) ? 1 : 2);
  const zips = (assets || []).filter((a) => a && /\.zip$/i.test(a.name) && /win/i.test(a.name) && /cpu/i.test(a.name) && !/cuda|vulkan|hip/i.test(a.name));
  zips.sort((a, b) => rank(a.name) - rank(b.name));
  const a = zips[0];
  return a ? { name: a.name, url: a.browser_download_url, size: Number(a.size) || 0 } : null;
}

const withTimeout = (ms) => AbortSignal.timeout(ms);

/**
 * What would be downloaded, with the REAL sizes from the servers. Nothing is written.
 * @returns {Promise<{items:{kind:"runner"|"model", name:string, url:string, size:number}[], problems:string[], totalBytes:number}>}
 */
export async function planDownloads(settings, { fetchFn = fetch, platform = process.platform } = {}) {
  const items = [];
  const problems = [];
  if (!findRunner(settings, { platform })) {
    if (platform !== "win32") problems.push("on this system the audio.cpp program has to be installed or built by you (macOS: brew install audio-cpp, after brew tap 0xShug0/audio-cpp; Linux: build it from the project)");
    else {
      try {
        const res = await fetchFn(MEANVC_RELEASE_API, { headers: { "User-Agent": "awasil-dub-cli", Accept: "application/vnd.github+json" }, signal: withTimeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const a = pickRunnerAsset((await res.json()).assets, platform);
        if (a) items.push({ kind: "runner", ...a });
        else problems.push("the latest audio.cpp release has no Windows CPU package with the name the tool expects (the project may have renamed it)");
      } catch (e) { problems.push(`could not ask GitHub for the audio.cpp release (${e.message})`); }
    }
  }
  const model = modelPathOf(settings);
  if (!fs.existsSync(model)) {
    if (String(settings.meanvcModel || "").trim()) problems.push(`the model file you set was not found: ${model}`);
    else {
      try {
        const res = await fetchFn(MEANVC_MODEL_URL, { method: "HEAD", headers: { "User-Agent": "awasil-dub-cli" }, signal: withTimeout(20000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        items.push({ kind: "model", name: MEANVC_MODEL_FILE, url: MEANVC_MODEL_URL, size: Number(res.headers.get("content-length")) || 0 });
      } catch (e) { problems.push(`could not reach the model file (${e.message})`); }
    }
  }
  return { items, problems, totalBytes: items.reduce((a, i) => a + i.size, 0) };
}

/**
 * Downloads `url` to `dest` through a .part file (renamed only when complete; a failed or short download leaves nothing behind).
 * `onProgress({got,total})`. @returns {Promise<number>} bytes written
 */
export async function downloadFile({ url, dest, fetchFn = fetch, onProgress = () => {}, expectedSize = 0 }) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const res = await fetchFn(url, { headers: { "User-Agent": "awasil-dub-cli" }, redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  const total = Number(res.headers.get("content-length")) || expectedSize || 0;
  let got = 0;
  const out = fs.createWriteStream(part);
  try {
    for await (const chunk of res.body) {
      got += chunk.length;
      if (!out.write(chunk)) await once(out, "drain");
      onProgress({ got, total });
    }
    await new Promise((ok, bad) => out.end((e) => (e ? bad(e) : ok())));
  } catch (e) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw e;
  }
  if (total && got !== total) { fs.rmSync(part, { force: true }); throw new Error(`incomplete download (${got} of ${total} bytes)`); }
  fs.renameSync(part, dest);
  return got;
}

/** Unpacks a .zip with the system's own tool (PowerShell's Expand-Archive on Windows, unzip elsewhere). @returns {{ok:boolean, message:string}} */
export function extractZip(zip, destDir, { run = spawnSync, platform = process.platform } = {}) {
  fs.mkdirSync(destDir, { recursive: true });
  const q = (s) => String(s).replace(/'/g, "''");
  const r = platform === "win32"
    ? run("powershell", ["-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath '${q(zip)}' -DestinationPath '${q(destDir)}' -Force`], { encoding: "utf8" })
    : run("unzip", ["-o", zip, "-d", destDir], { encoding: "utf8" });
  const ok = !r.error && r.status === 0;
  return { ok, message: ok ? "" : String(r.error?.message || r.stderr || r.stdout || `exit ${r.status}`).trim().split(/\r?\n/).slice(-3).join(" ") };
}

/**
 * Does the downloads from `plan.items` and unpacks the program. Stops at the first failure and says which step failed.
 * @returns {Promise<{ok:boolean, reason?:string}>}
 */
export async function installMeanVc(settings, plan, { fetchFn = fetch, run = spawnSync, platform = process.platform, onProgress = () => {} } = {}) {
  const dir = meanVcDirOf(settings);
  for (const item of plan.items) {
    try {
      if (item.kind === "runner") {
        const zip = path.join(dir, item.name);
        await downloadFile({ url: item.url, dest: zip, fetchFn, expectedSize: item.size, onProgress: (p) => onProgress({ ...p, item }) });
        const x = extractZip(zip, path.join(dir, "audiocpp"), { run, platform });
        if (!x.ok) return { ok: false, reason: `the package was downloaded but could not be unpacked (${x.message}). It is at ${zip}` };
        fs.rmSync(zip, { force: true });
        if (!findRunner(settings, { platform })) return { ok: false, reason: "the package was unpacked but audiocpp_cli was not inside it (the package layout may have changed)" };
      } else {
        await downloadFile({ url: item.url, dest: modelPathOf(settings), fetchFn, expectedSize: item.size, onProgress: (p) => onProgress({ ...p, item }) });
      }
    } catch (e) {
      return { ok: false, reason: `${item.kind === "runner" ? "the audio.cpp program" : "the MeanVC2 model"} could not be downloaded (${e.message})` };
    }
  }
  return { ok: true };
}

/** What to do by hand when the automatic route cannot (printed in yellow where they are commands). */
export function manualRoute(settings, platform = process.platform) {
  const dir = meanVcDirOf(settings);
  return {
    steps: [
      `1. The program: download the Windows CPU package (audiocpp-windows-cpu-balance.zip, or the nearest name) from ${MEANVC_RELEASES_PAGE} and unzip it anywhere inside ${dir} (any sub-folder works; the tool finds audiocpp_cli.exe).`,
      `2. The model: the file ${MEANVC_MODEL_FILE} from ${MEANVC_MODEL_PAGE} (folder ${MEANVC_MODEL_SUBDIR}); put it at ${modelPathOf(settings)} — or set its path in Settings → Voice-copy engine.`,
      `3. The project's own guide for this model: ${MEANVC_PROJECT_DOC}`,
    ],
    platform,
  };
}
