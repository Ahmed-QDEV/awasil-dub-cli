// latentSyncSetup.js — v1.2.1: LatentSync (github.com/bytedance/LatentSync, Apache-2.0), a newer lip-sync model that redraws the mouth at 256×256 (v1.5) or 512×512
// (v1.6) instead of Wav2Lip's 96×96. It is a diffusion model: it ONLY runs on an NVIDIA card (its inference script puts the model on "cuda" and has no processor
// fallback) and needs about 8 GB of video memory for v1.5 and about 18 GB for v1.6 (the project's own README). So this option is OFFERED ONLY when an NVIDIA card with
// enough memory was found (latentSyncVariant). The tool never ships its code or weights: git clone (pinned version) → its own Python environment (3.10 / 3.11) →
// `pip install -r requirements.txt` → the two weight files through the official huggingface_hub library (it checks sizes itself; this tool has no SHA-256 for them,
// because the digests could not be read from the build environment) → one `scripts.inference` run per clip.
// NOT run against the real program or the real downloads from here (no graphics card, no access to the weight host): the plan, the checks and the runner are tested with fakes.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { PROJECT_ROOT, resolveModelDir } from "../config.js";
import { envPythonOf, findCompatiblePython } from "./seedVcSetup.js";
import { pickPython } from "../utils/python.js";
import { digestFile, makeKey, restoreFinal, storeFinal } from "./resultCache.js";

export const LATENTSYNC_REPO = "https://github.com/bytedance/LatentSync";
/** The version the tool was made for (fresh downloads only), read from the project's main branch. Settings `latentSyncCommit` / `latentSyncRepo` override both. */
export const LATENTSYNC_COMMIT = "a229c3948406bc2cf6eaf4873e662e70c6a04746";
export const LATENTSYNC_MODULES = ["torch", "diffusers", "omegaconf", "cv2", "decord", "DeepCache", "mediapipe", "insightface"];
export const LATENTSYNC_PYTHON_OK = ["3.10", "3.11"]; // mediapipe 0.10.11 (pinned by the project) has no Python 3.12 build

/** The two model versions. `minVramGb` is the project's own figure for inference. */
export const LATENTSYNC_VARIANTS = {
  "1.6": { id: "1.6", label: "LatentSync 1.6 (512×512 — sharpest)", hfRepo: "ByteDance/LatentSync-1.6", config: path.join("configs", "unet", "stage2_512.yaml"), minVramGb: 18 },
  "1.5": { id: "1.5", label: "LatentSync 1.5 (256×256)", hfRepo: "ByteDance/LatentSync-1.5", config: path.join("configs", "unet", "stage2.yaml"), minVramGb: 8 },
};
/** The files taken from the Hugging Face repo of the chosen version into checkpoints/ (relative path, smallest believable size in bytes). */
export const LATENTSYNC_FILES = [
  { rel: path.join("checkpoints", "latentsync_unet.pt"), hf: "latentsync_unet.pt", minBytes: 1e9 },
  { rel: path.join("checkpoints", "whisper", "tiny.pt"), hf: "whisper/tiny.pt", minBytes: 30e6 },
];

/**
 * Which version this card can run, or null (the option is then not shown at all). Pure.
 * An NVIDIA card whose memory is unknown is NOT trusted (null): the tool never offers what it cannot be sure will start.
 */
export function latentSyncVariant(gpu = {}) {
  if (!gpu.nvidia || !Number.isFinite(gpu.vramGb)) return null;
  return gpu.vramGb >= LATENTSYNC_VARIANTS["1.6"].minVramGb - 0.5 ? LATENTSYNC_VARIANTS["1.6"] : gpu.vramGb >= LATENTSYNC_VARIANTS["1.5"].minVramGb - 0.5 ? LATENTSYNC_VARIANTS["1.5"] : null;
}
/** The menu of local engines for this card, or null when only Wav2Lip exists here (LatentSync is then not shown at all). Pure. */
export function localEngineChoices(gpu = {}) {
  const variant = latentSyncVariant(gpu);
  if (!variant) return null;
  return [
    { name: "Wav2Lip — small mouth area at 96×96 pixels; works with any computer", value: "wav2lip" },
    { name: `${variant.label} — much sharper mouth; runs on your ${gpu.name} (${gpu.vramGb} GB)`, value: "latentsync" },
    { name: "← Back", value: null },
  ];
}
export const latentSyncAvailable = (gpu) => latentSyncVariant(gpu) !== null;

export const latentSyncDirOf = (settings = {}) => resolveModelDir(settings.latentSyncDir, "latentsync");
export const latentSyncEnvDirOf = (dir) => path.join(path.dirname(dir), "latentsync-env");
export const latentSyncEntry = (dir) => path.join(dir, "scripts", "inference.py");

/** A Python 3.10 or 3.11 (3.10 preferred), or null. */
export function findLatentSyncPython(opts = {}) {
  const c = findCompatiblePython(opts);
  return c && LATENTSYNC_PYTHON_OK.includes(c.version) ? c : null;
}

/** The commands that install it, in order. Pure. `variant` decides which weights are fetched (the last command). */
export function setupCommands({ dir, base, variant, envExists = false, haveRepo = false, commit = "", pin = "", repo = LATENTSYNC_REPO, platform = process.platform }) {
  const cmds = [];
  if (!haveRepo) cmds.push({ label: "download the LatentSync code", cmd: "git", args: ["clone", repo || LATENTSYNC_REPO, dir], cwd: PROJECT_ROOT });
  const want = commit || (haveRepo ? "" : pin);
  if (want) cmds.push({ label: `use the pinned version (${want.slice(0, 10)})`, cmd: "git", args: ["checkout", want], cwd: dir });
  const env = latentSyncEnvDirOf(dir);
  const py = envPythonOf(env, platform);
  if (!envExists) cmds.push({ label: "make a separate Python environment for LatentSync", cmd: base.cmd, args: [...base.args, "-m", "venv", env], cwd: PROJECT_ROOT });
  cmds.push({ label: "install its Python packages (about 5 GB; on Windows some of them are built on your computer and need the Microsoft C++ Build Tools)", cmd: py, args: ["-m", "pip", "install", "-r", "requirements.txt"], cwd: dir });
  cmds.push(weightsCommand({ dir, variant, py }));
  return cmds;
}

/** The download of the two weight files with the official library (resumes by itself, checks sizes). Pure. */
export function weightsCommand({ dir, variant, py }) {
  const files = LATENTSYNC_FILES.map((f) => f.hf);
  const code = `from huggingface_hub import hf_hub_download as d\nfor f in ${JSON.stringify(files)}:\n    d(${JSON.stringify(variant.hfRepo)}, f, local_dir="checkpoints")`;
  return { label: `download the ${variant.id} weights (about 5 GB) from Hugging Face (${variant.hfRepo})`, cmd: py || envPythonOf(latentSyncEnvDirOf(dir)), args: ["-c", code], cwd: dir };
}

/** What is missing. Never starts anything. */
export function checkLatentSync({ dir, run = spawnSync, platform = process.platform, files = LATENTSYNC_FILES } = {}) {
  const problems = [];
  if (!fs.existsSync(latentSyncEntry(dir))) problems.push(`scripts/inference.py was not found in ${dir}`);
  const weights = files.filter((f) => {
    const p = path.join(dir, f.rel);
    return !fs.existsSync(p) || fs.statSync(p).size < f.minBytes;
  });
  weights.forEach((f) => problems.push(`missing weights: ${f.rel}`));
  const py = envPythonOf(latentSyncEnvDirOf(dir), platform);
  let python = null;
  if (!fs.existsSync(py)) problems.push("the LatentSync Python environment is not there");
  else {
    const pick = pickPython(LATENTSYNC_MODULES, { candidates: [{ cmd: py, args: [] }], run });
    if (pick.ok) python = pick.python;
    else problems.push(`the environment lacks packages: ${(pick.found[0]?.missing || ["?"]).join(", ")}`);
  }
  return { ok: !problems.length, problems, weights, python, envPython: py };
}

/** The `scripts.inference` arguments for one clip (the project's own inference.sh, with the version's config). Pure. */
export function inferenceArgs({ variant, clip, audio, out, tempDir, steps = 20, guidance = 1.5 }) {
  return ["-m", "scripts.inference", "--unet_config_path", variant.config, "--inference_ckpt_path", path.join("checkpoints", "latentsync_unet.pt"),
    "--inference_steps", String(steps), "--guidance_scale", String(guidance), "--enable_deepcache",
    "--video_path", clip, "--audio_path", audio, "--video_out_path", out, "--temp_dir", tempDir];
}

/**
 * Runs LatentSync over the clips one after another (result saved as done/<same name>); a clip that already has a result is skipped.
 * `clips` = [{n, file, audio}] relative to `clipsDir`. @returns {Promise<{done:number[], skipped:number[], failed:{n,error}[]}>}
 */
export async function runLatentSync({ dir, python, variant, clipsDir, clips, onProgress = () => {}, spawnFn = spawn, ffmpegDir = "", shouldStop = () => false, cacheRoot = path.join(clipsDir, "_cache") }) {
  const done = [], skipped = [], reused = [], failed = [];
  fs.mkdirSync(path.join(clipsDir, "done"), { recursive: true });
  const env = { ...process.env, ...(ffmpegDir ? { PATH: `${ffmpegDir}${path.delimiter}${process.env.PATH || ""}` } : {}), PYTHONIOENCODING: "utf-8" };
  let i = 0;
  for (const c of clips) {
    if (shouldStop()) break;
    i++;
    const out = path.join(clipsDir, "done", c.file);
    if (fs.existsSync(out)) { skipped.push(c.n); continue; }
    // v1.3.0: the same clip + audio + version + settings as a result made before → that result is copied, nothing runs (resultCache.js)
    const key = makeKey(["latentsync", variant.id, await digestFile(path.join(clipsDir, c.file)), await digestFile(path.join(clipsDir, c.audio)), 20, 1.5]);
    if (restoreFinal({ root: cacheRoot, key, name: c.file, out })) { skipped.push(c.n); reused.push(c.n); continue; }
    onProgress({ i, total: clips.length, n: c.n });
    const tempDir = path.join(dir, "temp", `clip_${c.n}`);
    fs.mkdirSync(tempDir, { recursive: true });
    const args = inferenceArgs({ variant, clip: path.join(clipsDir, c.file), audio: path.join(clipsDir, c.audio), out, tempDir });
    const r = await new Promise((ok) => {
      let tail = "";
      const p = spawnFn(python.cmd, [...python.args, ...args], { cwd: dir, env });
      const keep = (d) => { tail = (tail + String(d)).slice(-2000); };
      p.stdout?.on("data", keep); p.stderr?.on("data", keep);
      p.on("error", (e) => ok({ code: -1, tail: e.message }));
      p.on("close", (code) => ok({ code, tail }));
    });
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (r.code === 0 && fs.existsSync(out)) { storeFinal({ root: cacheRoot, key, name: c.file, from: out }); done.push(c.n); }
    else {
      fs.rmSync(out, { force: true });
      const why = /out of memory/i.test(r.tail) ? "the graphics card ran out of memory (try LatentSync 1.5 or Wav2Lip)" : /face|detect/i.test(r.tail) && /not|no|fail/i.test(r.tail) ? "no face was found in this clip" : (r.tail.trim().split(/\r?\n/).pop() || `exit ${r.code}`);
      try { fs.writeFileSync(path.join(clipsDir, `_error_latentsync_${c.n}.log`), r.tail, "utf8"); } catch { /* the message below is enough */ }
      failed.push({ n: c.n, error: why });
    }
  }
  return { done, skipped, reused, failed };
}
