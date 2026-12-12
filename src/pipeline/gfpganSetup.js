// gfpganSetup.js — v1.2.1: GFPGAN (github.com/TencentARC/GFPGAN, Apache-2.0), an optional FACE RESTORATION step for Wav2Lip. Wav2Lip draws the face at 96×96 pixels, which
// looks soft on HD video; GFPGAN redraws a sharp 512×512 face from it. It is installed INTO Wav2Lip's own Python environment (no second environment) and used by the
// helper wav2lip_io.py (enhance()). It is slow on a processor — seconds per frame — and fast on an NVIDIA card. Because it redraws every frame on its own, fine detail
// can flicker a little between frames.
// The weight file (GFPGANv1.4.pth, 348,632,874 bytes) is accepted only when its SHA-256 matches (read from the official release file). The packages come from PyPI.
// NOT run against the real packages from here: the plan, the patch of basicsr and the checks are tested with fakes; the Python helper was syntax-checked only.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { envPythonOf } from "./seedVcSetup.js";
import { wav2lipEnvDirOf, TORCH_CPU_INDEX } from "./wav2lipSetup.js";
import { pickPython } from "../utils/python.js";

export const GFPGAN_MODULES = ["gfpgan", "basicsr", "facexlib", "torchvision"];
/** torchvision must match the torch that Wav2Lip's environment already has (torch >=2.1,<2.6), otherwise pip would replace torch. */
export const GFPGAN_TORCH_PINS = ["torch>=2.1,<2.6", "torchvision>=0.16,<0.21"];
export const GFPGAN_PACKAGES = ["basicsr", "facexlib", "gfpgan", "numpy<2"];

export const GFPGAN_FILE = {
  id: "gfpgan_v14", rel: path.join("checkpoints", "GFPGANv1.4.pth"), approx: 348632874, size: 348632874,
  sha256: "e2cd4703ab14f4d01fd1383a8a8b266f9a5833dacee8e6a79d3bf21a1b6be5ad",
  urls: ["https://github.com/TencentARC/GFPGAN/releases/download/v1.3.0/GFPGANv1.4.pth"],
};
/**
 * The strength levels = how much of the restored face is used (weight 0 = the lip-synced face as it is, 1 = entirely the restored face; GFPGAN's own default is 0.5).
 * The default is the SECOND highest: weight 1.0 throws the original face away completely, which is where GFPGAN is known to change the person's look and to give a
 * smooth, waxy skin (its own notes say the model can alter identity slightly), so "maximum" is offered but not chosen for you.
 */
export const ENHANCE = {
  off: { label: "OFF — Wav2Lip's own face (fastest)", weight: null },
  standard: { label: "Standard — half restored (GFPGAN's own default; most natural)", weight: 0.5 },
  high: { label: "High — mostly restored (default: sharp, face still recognisable)", weight: 0.7 },
  maximum: { label: "Maximum — fully restored (sharpest; may look waxy and can change the face)", weight: 1.0 },
};
export const DEFAULT_ENHANCE = "high";
export const GFPGAN_WEIGHT = ENHANCE[DEFAULT_ENHANCE].weight;

/** The chosen level's key. The first 1.2.1 builds saved "on" (= half) — it now means the default level. Anything unknown = the default. */
export const enhanceLevelOf = (settings = {}) => (Object.hasOwn(ENHANCE, settings.wav2lipEnhance) ? settings.wav2lipEnhance : DEFAULT_ENHANCE);
export const enhanceOn = (settings = {}) => enhanceLevelOf(settings) !== "off";
export const enhanceWeight = (settings = {}) => ENHANCE[enhanceLevelOf(settings)].weight;
export const gfpganModelPath = (wdir) => path.join(wdir, GFPGAN_FILE.rel);

/** Environment variables the helper reads. Pure. */
export function enhanceEnv(wdir, weight = GFPGAN_WEIGHT) {
  return { AWASIL_GFPGAN: gfpganModelPath(wdir), AWASIL_GFPGAN_WEIGHT: String(weight) };
}

/** The install commands (into Wav2Lip's environment), in order. Pure. */
export function setupCommands({ dir, nvidia = false, platform = process.platform }) {
  const py = envPythonOf(wav2lipEnvDirOf(dir), platform);
  const index = nvidia ? [] : ["--extra-index-url", TORCH_CPU_INDEX];
  return [
    { label: "install the build tools pip needs for GFPGAN's packages", cmd: py, args: ["-m", "pip", "install", "setuptools", "wheel"], cwd: dir },
    { label: "install GFPGAN (about 0.5 GB with its packages)", cmd: py, args: ["-m", "pip", "install", "--no-build-isolation", ...index, ...GFPGAN_TORCH_PINS, ...GFPGAN_PACKAGES], cwd: dir },
  ];
}

const BAD_IMPORT = "from torchvision.transforms.functional_tensor import rgb_to_grayscale";
const GOOD_IMPORT = "from torchvision.transforms.functional import rgb_to_grayscale";

/** Where basicsr's degradations.py is inside the environment (Windows: Lib/site-packages; others: lib/python3.x/site-packages), or "". */
export function findBasicsrDegradations(envDir) {
  const roots = [path.join(envDir, "Lib", "site-packages")];
  try {
    const lib = path.join(envDir, "lib");
    for (const d of fs.readdirSync(lib)) roots.push(path.join(lib, d, "site-packages"));
  } catch { /* no posix layout */ }
  for (const r of roots) {
    const f = path.join(r, "basicsr", "data", "degradations.py");
    if (fs.existsSync(f)) return f;
  }
  return "";
}

/**
 * basicsr (GFPGAN's base) still imports a torchvision module that newer torchvision removed (torchvision.transforms.functional_tensor), so it would not start.
 * The one-line fix everybody uses: import the same function from its new place. Idempotent. @returns {{ok:boolean, changed:boolean, reason?:string}}
 */
export function patchBasicsr(envDir) {
  const f = findBasicsrDegradations(envDir);
  if (!f) return { ok: false, changed: false, reason: "basicsr's degradations.py was not found in the environment" };
  const text = fs.readFileSync(f, "utf8");
  if (!text.includes(BAD_IMPORT)) return { ok: true, changed: false };
  fs.writeFileSync(f, text.replace(BAD_IMPORT, GOOD_IMPORT), "utf8");
  return { ok: true, changed: true };
}

/** What is missing for the enhancement. Never starts anything heavy. */
export function checkGfpgan({ dir, run = spawnSync, platform = process.platform } = {}) {
  const problems = [];
  const model = gfpganModelPath(dir);
  if (!fs.existsSync(model) || fs.statSync(model).size !== GFPGAN_FILE.size) problems.push("the GFPGAN weights are missing");
  const py = envPythonOf(wav2lipEnvDirOf(dir), platform);
  if (!fs.existsSync(py)) problems.push("the Wav2Lip Python environment is not there (install Wav2Lip first)");
  else {
    const pick = pickPython(GFPGAN_MODULES, { candidates: [{ cmd: py, args: [] }], run });
    if (!pick.ok) problems.push(`the environment lacks packages: ${(pick.found[0]?.missing || ["?"]).join(", ")}`);
  }
  return { ok: !problems.length, problems, model };
}
