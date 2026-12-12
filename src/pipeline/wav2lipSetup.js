// wav2lipSetup.js — v1.2.0: Wav2Lip (github.com/Rudrabha/Wav2Lip, open source) installed and run BY THE TOOL, on this computer.
// The tool never ships its code or weights. It does: git clone → its own Python environment (venv, Python 3.10–3.12) → pip packages → two weight files
// downloaded from public mirrors and CHECKED against a SHA-256 (the digests were read from the mirrors' own file pages; two independent repositories show the
// same digest for wav2lip_gan.pth) → runs `inference.py` once per clip.
// NOT run against the real program or the real downloads from here (no network access in the build environment): the plan, the checks and the runner are tested with fakes.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { PROJECT_ROOT, resolveModelDir } from "../config.js";
import { downloadFile } from "./meanVcSetup.js";
import { envPythonOf, findCompatiblePython, gitHead } from "./seedVcSetup.js";
import { applyPatch, qualityEnv, qualityOf } from "./wav2lipPatch.js";
import { pickPython } from "../utils/python.js";

export const WAV2LIP_REPO = "https://github.com/Rudrabha/Wav2Lip";
/** The version the tool was made for (fresh downloads only) (the picture-quality patch looks for exact lines in its inference.py). Settings `wav2lipCommit` / `wav2lipRepo` override both. */
export const WAV2LIP_COMMIT = "bac9a81e63ecc153202353372e5724b83d9e6322";
// A modern set that Wav2Lip's own code runs with: its requirements.txt pins 2020 versions that do not install on a current Python.
// librosa 0.9.2 keeps the positional filters.mel(...) call the project's audio.py uses (librosa 0.10 removed it); torch < 2.6 keeps torch.load's old default;
// numpy < 2 for librosa 0.9. (The same combination is used by OpenVINO's own Wav2Lip notebook.)
export const WAV2LIP_PACKAGES = ["torch>=2.1,<2.6", "librosa==0.9.2", "numpy<2", "numba", "scipy", "opencv-python", "scikit-image", "tqdm"];
export const WAV2LIP_MODULES = ["torch", "librosa", "numpy", "numba", "scipy", "cv2", "skimage", "tqdm"];
export const TORCH_CPU_INDEX = "https://download.pytorch.org/whl/cpu";
const HF = "https://huggingface.co";

/** Weight files: where inside the Wav2Lip folder, the SHA-256 they must have, and mirrors to try in order. */
export const WAV2LIP_FILES = [
  {
    id: "wav2lip_gan", rel: path.join("checkpoints", "wav2lip_gan.pth"), approx: 436e6, minBytes: 400e6,
    sha256: "ca9ab7b7b812c0e80a6e70a5977c545a1e8a365a6c49d5e533023c034d7ac3d8",
    urls: [`${HF}/rippertnt/wav2lip/resolve/main/checkpoints/wav2lip_gan.pth`, `${HF}/numz/wav2lip_studio-0.2/resolve/main/Wav2lip/wav2lip_gan.pth`, `${HF}/Non-playing-Character/Wave2lip/resolve/main/wav2lip_gan.pth`],
  },
  {
    id: "s3fd", rel: path.join("face_detection", "detection", "sfd", "s3fd.pth"), approx: 89843225, size: 89843225,
    sha256: "619a31681264d3f7f7fc7a16a42cbbe8b23f31a256f75a366e5a1bcd59b33543",
    urls: ["https://www.adrianbulat.com/downloads/python-fan/s3fd-619a316812.pth", `${HF}/camenduru/Wav2Lip/resolve/main/checkpoints/s3fd-619a316812.pth`, `${HF}/chunyu-li/face-alignment/resolve/main/s3fd-619a316812.pth`, `${HF}/jbilcke-hf/model-cocktail/resolve/main/face-detector/s3fd-619a316812.pth`],
  },
];

export const wav2lipDirOf = (settings = {}) => resolveModelDir(settings.wav2lipDir, "wav2lip");
export const wav2lipEnvDirOf = (dir) => path.join(path.dirname(dir), "wav2lip-env");
export const wav2lipEntry = (dir) => path.join(dir, "inference.py");

export const sha256Of = (file) => new Promise((ok, bad) => {
  const h = crypto.createHash("sha256");
  fs.createReadStream(file).on("data", (d) => h.update(d)).on("error", bad).on("end", () => ok(h.digest("hex")));
});

/** Is there an NVIDIA card the packages could use? (decides CPU-only or default PyTorch wheels) */
export function hasNvidia(run = spawnSync) {
  const r = run("nvidia-smi", ["-L"], { encoding: "utf8" });
  return !r.error && r.status === 0 && /GPU/i.test(String(r.stdout || ""));
}

export function hasGit(run = spawnSync) {
  const r = run("git", ["--version"], { encoding: "utf8" });
  return !r.error && r.status === 0;
}

/** The commands that install it, in order. Pure. `base` = the Python the venv is made from. */
export function setupCommands({ dir, base, envExists = false, haveRepo = false, commit = "", pin = "", repo = WAV2LIP_REPO, nvidia = false, platform = process.platform }) {
  const cmds = [];
  if (!haveRepo) cmds.push({ label: "download the Wav2Lip code", cmd: "git", args: ["clone", repo || WAV2LIP_REPO, dir], cwd: PROJECT_ROOT });
  const want = commit || (haveRepo ? "" : pin); // a fresh download goes to the pinned version; an existing folder is left alone unless a version is set
  if (want) cmds.push({ label: `use the pinned version (${want.slice(0, 10)})`, cmd: "git", args: ["checkout", want], cwd: dir });
  const env = wav2lipEnvDirOf(dir);
  if (!envExists) cmds.push({ label: "make a separate Python environment for Wav2Lip", cmd: base.cmd, args: [...base.args, "-m", "venv", env], cwd: PROJECT_ROOT });
  cmds.push({
    label: `install its Python packages (${nvidia ? "PyTorch with graphics-card support" : "CPU-only PyTorch, smaller"})`,
    cmd: envPythonOf(env, platform), cwd: dir,
    args: ["-m", "pip", "install", ...(nvidia ? [] : ["--extra-index-url", TORCH_CPU_INDEX]), ...WAV2LIP_PACKAGES],
  });
  return cmds;
}

/** What is missing. `weights` lists the files that are absent or too small. Never starts anything. */
export function checkWav2Lip({ dir, run = spawnSync, platform = process.platform, files = WAV2LIP_FILES } = {}) {
  const problems = [];
  if (!fs.existsSync(wav2lipEntry(dir))) problems.push(`inference.py was not found in ${dir}`);
  const weights = files.filter((f) => {
    const p = path.join(dir, f.rel);
    if (!fs.existsSync(p)) return true;
    const n = fs.statSync(p).size;
    return f.size ? n !== f.size : n < f.minBytes;
  });
  weights.forEach((f) => problems.push(`missing weights: ${f.rel}`));
  const py = envPythonOf(wav2lipEnvDirOf(dir), platform);
  let python = null;
  if (!fs.existsSync(py)) problems.push("the Wav2Lip Python environment is not there");
  else {
    const pick = pickPython(WAV2LIP_MODULES, { candidates: [{ cmd: py, args: [] }], run });
    if (pick.ok) python = pick.python;
    else problems.push(`the environment lacks packages: ${(pick.found[0]?.missing || ["?"]).join(", ")}`);
  }
  return { ok: !problems.length, problems, weights, python, envPython: py };
}

/**
 * Downloads the weight files that are missing or wrong. Each download goes to a temporary name and is renamed ONLY when its SHA-256 matches;
 * the mirrors are tried in order. @returns {Promise<{got:string[], failed:{id,errors:string[]}[]}>}
 */
export async function fetchWeights({ dir, files = WAV2LIP_FILES, fetchFn = fetch, onProgress = () => {} }) {
  const got = [], failed = [];
  for (const f of files) {
    const dest = path.join(dir, f.rel);
    if (fs.existsSync(dest) && (await sha256Of(dest)) === f.sha256) continue;
    const errors = [];
    let ok = false;
    for (const url of f.urls) {
      const tmp = `${dest}.dl`;
      try {
        await downloadFile({ url, dest: tmp, fetchFn, expectedSize: f.size || 0, onProgress: (p) => onProgress({ ...p, file: f, url }) });
        const sum = await sha256Of(tmp);
        if (sum !== f.sha256) { fs.rmSync(tmp, { force: true }); errors.push(`${new URL(url).host}: the file is not the expected one (checksum differs)`); continue; }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.renameSync(tmp, dest);
        ok = true; got.push(f.id); break;
      } catch (e) { fs.rmSync(tmp, { force: true }); errors.push(`${new URL(url).host}: ${e.message}`); }
    }
    if (!ok) failed.push({ id: f.id, errors });
  }
  return { got, failed };
}

/** The inference.py command for one clip. Pure. */
export function inferenceArgs({ dir, clip, audio, out, resize = 1, cpu = true, pads = null }) {
  return ["inference.py", "--checkpoint_path", path.join("checkpoints", "wav2lip_gan.pth"), "--face", clip, "--audio", audio, "--outfile", out, "--resize_factor", String(resize), ...(cpu ? ["--face_det_batch_size", "4"] : []), ...(pads ? ["--pads", ...pads.map(String)] : [])];
}

/**
 * Runs Wav2Lip over the clips, one after another (output saved as done/<same name>). A clip that already has a result is skipped.
 * `clips` = [{n, file, audio}] relative to `clipsDir`. `extraEnv` (v1.2.1) = environment for the helper, e.g. the GFPGAN enhancement (only used when the picture patch is in). `spawnFn` is injectable. @returns {Promise<{done:number[], skipped:number[], failed:{n,error}[], patched:boolean, patchReason?:string}>}
 */
export async function runWav2Lip({ dir, python, clipsDir, clips, resize = 1, cpu = true, quality = qualityOf(), extraEnv = {}, onProgress = () => {}, spawnFn = spawn, ffmpegDir = "", shouldStop = () => false }) {
  const done = [], skipped = [], failed = [];
  fs.mkdirSync(path.join(dir, "temp"), { recursive: true }); // inference.py writes temp/result.avi and does not always create the folder
  fs.mkdirSync(path.join(clipsDir, "done"), { recursive: true });
  const patch = applyPatch(dir); // better picture: see wav2lipPatch.js; if it cannot be applied Wav2Lip runs as it is and the result says so
  const env = { ...process.env, ...(patch.ok ? qualityEnv(quality) : {}), ...(patch.ok ? extraEnv : {}), ...(ffmpegDir ? { PATH: `${ffmpegDir}${path.delimiter}${process.env.PATH || ""}` } : {}), PYTHONIOENCODING: "utf-8" };
  let i = 0;
  for (const c of clips) {
    if (shouldStop()) break;
    i++;
    const out = path.join(clipsDir, "done", c.file);
    if (fs.existsSync(out)) { skipped.push(c.n); continue; }
    onProgress({ i, total: clips.length, n: c.n });
    const args = inferenceArgs({ dir, clip: path.join(clipsDir, c.file), audio: path.join(clipsDir, c.audio), out, resize, cpu, pads: quality.pads });
    const r = await new Promise((ok) => {
      let tail = "";
      const p = spawnFn(python.cmd, [...python.args, ...args], { cwd: dir, env });
      const keep = (d) => { tail = (tail + String(d)).slice(-1500); };
      p.stdout?.on("data", keep); p.stderr?.on("data", keep);
      p.on("error", (e) => ok({ code: -1, tail: e.message }));
      p.on("close", (code) => ok({ code, tail }));
    });
    if (r.code === 0 && fs.existsSync(out)) done.push(c.n);
    else {
      fs.rmSync(out, { force: true });
      const why = /face not detected|Face not detected/i.test(r.tail) ? "no face was found in this clip" : (r.tail.trim().split(/\r?\n/).pop() || `exit ${r.code}`);
      try { fs.writeFileSync(path.join(clipsDir, `_error_wav2lip_${c.n}.log`), r.tail, "utf8"); } catch { /* the message below is enough */ }
      failed.push({ n: c.n, error: why });
    }
  }
  return { done, skipped, failed, patched: patch.ok, ...(patch.ok ? {} : { patchReason: patch.reason }) };
}

export { findCompatiblePython, gitHead, envPythonOf };
