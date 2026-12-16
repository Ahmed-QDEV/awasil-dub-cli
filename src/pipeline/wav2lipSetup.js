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
import { digestFile, makeKey, restoreFinal, storeFinal, stage1Dir, sizeOf } from "./resultCache.js";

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

/** Runs one child process and collects the tail of its output. */
function runChild(spawnFn, cmd, args, opts, tailLen = 1500) {
  return new Promise((ok) => {
    let tail = "";
    const p = spawnFn(cmd, args, opts);
    const keep = (d) => { tail = (tail + String(d)).slice(-tailLen); };
    p.stdout?.on("data", keep); p.stderr?.on("data", keep);
    p.on("error", (e) => ok({ code: -1, tail: e.message }));
    p.on("close", (code) => ok({ code, tail }));
  });
}

/**
 * Runs Wav2Lip over the clips, one after another (output saved as done/<same name>). A clip that already has a result is skipped.
 * `clips` = [{n, file, audio}] relative to `clipsDir`. `extraEnv` (v1.2.1) = environment for the helper, e.g. the GFPGAN enhancement (only used when the picture patch is in). `spawnFn` is injectable.
 *
 * v1.3.0 — TWO STAGES, and nothing is done twice:
 *   final cache   the same clip + audio + settings as a result made before → that result is copied, nothing runs (`reused`);
 *   stage 1       Wav2Lip itself (the slow network): its face crops are kept in lipsync/_cache/stage1/<key> — the key holds only what the NETWORK depends on;
 *   stage 2       the optional GFPGAN enhancement + the soft blend + the encode, from the kept crops (awasil_stage2.py). Changing the enhancement (on / off / level)
 *                 or the picture quality repeats only this stage; with the enhancement off, stage 1's own picture is already the result.
 * Without the picture patch (another Wav2Lip version) it runs as one process, as before; then only the final cache applies.
 * @returns {Promise<{done:number[], skipped:number[], reused:number[], stage1Reused:number[], failed:{n,error}[], patched:boolean, patchReason?:string}>} `reused` = finished results copied from the cache; `stage1Reused` = clips whose network stage was not run again
 */
export async function runWav2Lip({ dir, python, clipsDir, clips, resize = 1, cpu = true, quality = qualityOf(), extraEnv = {}, onProgress = () => {}, spawnFn = spawn, ffmpegDir = "", shouldStop = () => false, cacheRoot = path.join(clipsDir, "_cache") }) {
  const done = [], skipped = [], reused = [], stage1Reused = [], failed = [];
  fs.mkdirSync(path.join(dir, "temp"), { recursive: true }); // inference.py writes temp/result.avi and does not always create the folder
  fs.mkdirSync(path.join(clipsDir, "done"), { recursive: true });
  const patch = applyPatch(dir); // better picture: see wav2lipPatch.js; if it cannot be applied Wav2Lip runs as it is and the result says so
  const base = { ...process.env, ...(ffmpegDir ? { PATH: `${ffmpegDir}${path.delimiter}${process.env.PATH || ""}` } : {}), PYTHONIOENCODING: "utf-8" };
  const qEnv = patch.ok ? qualityEnv(quality) : {};
  const enhEnv = patch.ok ? extraEnv : {};
  const enhanced = !!enhEnv.AWASIL_GFPGAN;
  const checkpoint = sizeOf(path.join(dir, "checkpoints", "wav2lip_gan.pth"));
  let i = 0;
  for (const c of clips) {
    if (shouldStop()) break;
    i++;
    const out = path.join(clipsDir, "done", c.file);
    if (fs.existsSync(out)) { skipped.push(c.n); continue; }
    const clip = path.join(clipsDir, c.file);
    const audio = path.join(clipsDir, c.audio);
    // what the NETWORK depends on / what the finished picture depends on
    const key1 = makeKey(["wav2lip-stage1", await digestFile(clip), await digestFile(audio), resize, quality.pads, cpu, checkpoint, patch.ok ? "patched-v2" : "unpatched"]);
    const key2 = makeKey(["wav2lip-final", key1, qEnv, enhanced ? [enhEnv.AWASIL_GFPGAN && sizeOf(enhEnv.AWASIL_GFPGAN), enhEnv.AWASIL_GFPGAN_WEIGHT] : "no-enhancement"]);
    if (restoreFinal({ root: cacheRoot, key: key2, name: c.file, out })) { skipped.push(c.n); reused.push(c.n); continue; } // the same result was made before
    onProgress({ i, total: clips.length, n: c.n });
    const fail = (r, what = "wav2lip") => {
      fs.rmSync(out, { force: true });
      const why = /face not detected|Face not detected/i.test(r.tail) ? "no face was found in this clip" : (r.tail.trim().split(/\r?\n/).pop() || `exit ${r.code}`);
      try { fs.writeFileSync(path.join(clipsDir, `_error_${what}_${c.n}.log`), r.tail, "utf8"); } catch { /* the message below is enough */ }
      failed.push({ n: c.n, error: why });
    };
    const finish = () => { storeFinal({ root: cacheRoot, key: key2, name: c.file, from: out }); done.push(c.n); };

    if (!patch.ok) { // as before: one process, the result goes straight to done/
      const args = inferenceArgs({ dir, clip, audio, out, resize, cpu, pads: quality.pads });
      const r = await runChild(spawnFn, python.cmd, [...python.args, ...args], { cwd: dir, env: base });
      if (r.code === 0 && fs.existsSync(out)) finish(); else fail(r);
      continue;
    }

    // ---- stage 1: the network (skipped when its crops from an earlier run are complete)
    const s1 = stage1Dir(cacheRoot, key1);
    const plain = path.join(s1, "plain.mp4");
    const complete = () => fs.existsSync(path.join(s1, "boxes.json")) && fs.existsSync(plain);
    if (complete()) stage1Reused.push(c.n); // the network already ran for exactly this clip, audio and quality: not again
    else {
      fs.rmSync(s1, { recursive: true, force: true }); // an interrupted stage 1 is cleared: its crops are incomplete
      fs.mkdirSync(s1, { recursive: true });
      const args = inferenceArgs({ dir, clip, audio, out: plain, resize, cpu, pads: quality.pads });
      const r = await runChild(spawnFn, python.cmd, [...python.args, ...args], { cwd: dir, env: { ...base, ...qEnv, AWASIL_STAGE1: s1 } }); // NO enhancement here: the crops are the raw network output
      if (!(r.code === 0 && fs.existsSync(plain))) { fs.rmSync(s1, { recursive: true, force: true }); fail(r); continue; }
    }
    // ---- stage 2: the enhancement (when on) + blend + encode, from the crops
    if (!enhanced) {
      try { fs.copyFileSync(plain, `${out}.part`); fs.renameSync(`${out}.part`, out); finish(); } catch (e) { fail({ code: 1, tail: e.message }); }
      continue;
    }
    if (complete() && fs.existsSync(path.join(s1, "000000.png"))) {
      const r = await runChild(spawnFn, python.cmd, [...python.args, "awasil_stage2.py", "--face", clip, "--audio", audio, "--outfile", out, "--stage1", s1], { cwd: dir, env: { ...base, ...qEnv, ...enhEnv } });
      if (r.code === 0 && fs.existsSync(out)) { finish(); continue; }
      fs.rmSync(out, { force: true });
      if (/Face not detected/i.test(r.tail)) { fail(r, "wav2lip_stage2"); continue; }
    }
    // no usable crops (stage 1 saved none): the enhancement runs inside one process, as in v1.2.x
    const args = inferenceArgs({ dir, clip, audio, out, resize, cpu, pads: quality.pads });
    const r = await runChild(spawnFn, python.cmd, [...python.args, ...args], { cwd: dir, env: { ...base, ...qEnv, ...enhEnv } });
    if (r.code === 0 && fs.existsSync(out)) finish(); else fail(r);
  }
  return { done, skipped, reused, stage1Reused, failed, patched: patch.ok, ...(patch.ok ? {} : { patchReason: patch.reason }) };
}

export { findCompatiblePython, gitHead, envPythonOf };
