// Batch v0.10.0: new.
// seedVcSetup.js — where Seed-VC lives and how to install / check it. The tool NEVER ships Seed-VC code or weights (GPL-3.0 as listed by a mirror
// of the project; the repository is archived): it only runs `git clone` + `pip install` on the user's machine, after the user agrees.
//   • setupCommands() — pure: the exact commands (also printed so the user can run them themselves).
//   • checkSeedVc()   — is inference.py there, does Python have the modules, which device would run it (cuda / mps / cpu)?
// Commit pinning: a FRESH download is checked out at SEEDVC_COMMIT (an existing folder is left at the version it has unless `seedVcCommit` names one) (the repository's last commit when this release was made — read from GitHub, not
// tested here); a different one can be set in `seedVcCommit`. `seedVcRepo` can point to the user's own copy (fork), so nothing depends on the upstream staying.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PROJECT_ROOT, resolveModelDir } from "../config.js";
import { pickPython, pythonCandidates } from "../utils/python.js";

export const SEEDVC_REPO = "https://github.com/Plachtaa/seed-vc";
export const SEEDVC_COMMIT = "51383efd921027683c89e5348211d93ff12ac2a8";
// the packages seen in the project's requirements (import names)
export const SEEDVC_MODULES = ["torch", "torchaudio", "librosa", "scipy", "huggingface_hub", "munch", "einops"];
// Python 3.10 is what the project suggests
export const SEEDVC_PYTHON_HINT = "3.10";
// v0.14.0: the project pins torch==2.4.0, which has wheels for Python 3.8–3.12 only (a Python 3.13 failed with "ResolutionImpossible").
// So Seed-VC gets its OWN environment (a venv) made from one of these, in this order of preference — and Python 3.10 is what the tool installs when none is there.
export const SEEDVC_PYTHON_OK = ["3.10", "3.11", "3.12"];
export const SEEDVC_PYTHON_AUTO = { version: "3.10", wingetId: "Python.Python.3.10", downloadPage: "https://www.python.org/downloads/release/python-31011/" };

// v0.15.0: packages of the project's requirements.txt that are NOT installed. resemblyzer is imported only by the project's evaluation script (eval.py, which
// scores speaker similarity) — never by inference.py. Its dependency webrtcvad has no ready-made Windows build on PyPI, so pip compiles it, and that needs the
// Windows SDK: on a real computer it stopped the whole installation with "fatal error C1083: Cannot open include file: 'io.h'".
export const SEEDVC_SKIP_PACKAGES = ["resemblyzer"];
export const SEEDVC_REQUIREMENTS_FILE = "requirements-awasil.txt"; // a copy of requirements.txt without those packages; the project's own file is never changed

const requirementName = (line) => line.trim().split(/[\s=<>!~;[#@]/)[0].toLowerCase().replace(/[_.]/g, "-");
/** requirements.txt text without the lines of `skip` (comments, options such as --extra-index-url, and every other package stay as they are). Pure. */
export function filterRequirements(text, skip = SEEDVC_SKIP_PACKAGES) {
  const drop = new Set(skip.map((n) => n.toLowerCase().replace(/[_.]/g, "-")));
  const kept = String(text).split(/\r?\n/).filter((line) => {
    const t = line.trim();
    return !t || t.startsWith("#") || t.startsWith("-") || !drop.has(requirementName(t));
  });
  return kept.join("\n");
}

/** Does what a command's `prepare` says: writes requirements-awasil.txt next to requirements.txt. @returns {number} how many lines were left out */
export function applyPrepare(c) {
  if (!c.prepare) return 0;
  const from = path.join(c.cwd, c.prepare.from);
  const text = fs.readFileSync(from, "utf8");
  const out = filterRequirements(text, c.prepare.skip);
  fs.writeFileSync(path.join(c.cwd, c.prepare.to), out.endsWith("\n") ? out : `${out}\n`);
  return text.split(/\r?\n/).length - out.split(/\r?\n/).length;
}
const PREPARE = { from: "requirements.txt", to: SEEDVC_REQUIREMENTS_FILE, skip: SEEDVC_SKIP_PACKAGES };

export const seedVcDirOf = (settings) => resolveModelDir(settings.seedVcDir, "seed-vc");
export const entryScript = (dir) => path.join(dir, "inference.py");

/** v0.14.0: where Seed-VC's own Python environment lives (beside the code folder: models/seed-vc-env) and its python executable. */
export const seedVcEnvDir = (dir) => path.join(path.dirname(dir), "seed-vc-env");
export const envPythonOf = (envDir, platform = process.platform) => (platform === "win32" ? path.join(envDir, "Scripts", "python.exe") : path.join(envDir, "bin", "python"));

/**
 * The commands to install. `have` = the folder already holds inference.py (then no clone).
 * v0.14.0: with `env = { dir, base, exists }` the packages go into a separate environment: `base -m venv <dir>` (skipped when it exists) then that environment's own pip.
 * (This also keeps the pinned PyTorch 2.4.0 away from the PyTorch the local Urdu voice model uses.) Without `env` it is the old behaviour.
 * v0.15.0: pip installs from requirements-awasil.txt (the project's list without resemblyzer, see SEEDVC_SKIP_PACKAGES); the pip command carries `prepare`, which
 * says how to make that file (applyPrepare) — commandText() shows the same step as a command a person can paste.
 */
export function setupCommands({ dir, python, commit = "", pin = "", repo = SEEDVC_REPO, have = false, env = null, platform = process.platform }) {
  const py = python || { cmd: "python", args: [] };
  const cmds = [];
  if (!have) cmds.push({ label: "download the Seed-VC code", cmd: "git", args: ["clone", repo || SEEDVC_REPO, dir], cwd: PROJECT_ROOT });
  const want = commit || (have ? "" : pin);
  if (want) cmds.push({ label: `use the pinned version (${want.slice(0, 10)})`, cmd: "git", args: ["checkout", want], cwd: dir });
  if (env) {
    const base = env.base || py;
    if (!env.exists) cmds.push({ label: "make a separate Python environment for Seed-VC", cmd: base.cmd, args: [...base.args, "-m", "venv", env.dir], cwd: PROJECT_ROOT });
    cmds.push({ label: "install its Python packages into that environment (PyTorch is large)", cmd: envPythonOf(env.dir, platform), args: ["-m", "pip", "install", "-r", SEEDVC_REQUIREMENTS_FILE], cwd: dir, prepare: PREPARE });
    return cmds;
  }
  cmds.push({ label: "install its Python packages (PyTorch is large)", cmd: py.cmd, args: [...py.args, "-m", "pip", "install", "-r", SEEDVC_REQUIREMENTS_FILE], cwd: dir, prepare: PREPARE });
  return cmds;
}

const VERSION_PROBE = "import sys;print('%d.%d'%sys.version_info[:2])";
/** "3.13" for a candidate interpreter, or "" when it cannot run. */
export function pythonVersionOf(c, run = spawnSync) {
  const r = run(c.cmd, [...c.args, "-c", VERSION_PROBE], { encoding: "utf8" });
  return r.status === 0 && !r.error ? String(r.stdout || "").trim().split(/\r?\n/).pop() : "";
}

/** Candidates that may be a specific version: the py launcher / python3.x names first, then whatever the tool already tries (DUB_PYTHON, python …). */
export function versionedCandidates(platform = process.platform) {
  const named = platform === "win32"
    ? SEEDVC_PYTHON_OK.map((v) => ({ cmd: "py", args: [`-${v}`] }))
    : SEEDVC_PYTHON_OK.map((v) => ({ cmd: `python${v}`, args: [] }));
  return [...(process.env.DUB_PYTHON ? [{ cmd: process.env.DUB_PYTHON, args: [] }] : []), ...named, ...pythonCandidates()];
}

/**
 * The Python to build Seed-VC's environment from: the first interpreter whose version is in SEEDVC_PYTHON_OK (3.10 preferred, then 3.11, then 3.12).
 * @returns {{cmd:string,args:string[],version:string}|null}
 */
export function findCompatiblePython({ run = spawnSync, candidates = versionedCandidates() } = {}) {
  const ok = [];
  for (const c of candidates) {
    const version = pythonVersionOf(c, run);
    if (SEEDVC_PYTHON_OK.includes(version)) ok.push({ ...c, version });
  }
  ok.sort((a, b) => SEEDVC_PYTHON_OK.indexOf(a.version) - SEEDVC_PYTHON_OK.indexOf(b.version));
  return ok[0] || null;
}

/** Is winget (Windows' own package installer) there? */
export function hasWinget(run = spawnSync) {
  const r = run("winget", ["--version"], { encoding: "utf8" });
  return !r.error && r.status === 0;
}

/** The command that installs Python 3.10 (Windows only), as {cmd,args}. */
export function pythonInstallCommand() {
  return { label: `install Python ${SEEDVC_PYTHON_AUTO.version} (about 25 MB; it does not change your other Pythons)`, cmd: "winget", args: ["install", "-e", "--id", SEEDVC_PYTHON_AUTO.wingetId, "--accept-package-agreements", "--accept-source-agreements"], cwd: PROJECT_ROOT };
}

/**
 * v0.14.0: everything the installer needs to know, without running anything that changes the computer.
 * @returns {{envDir:string, envExists:boolean, base:object|null, needPython:boolean, cmds:object[]}}
 *   needPython = there is no environment yet AND no Python 3.10–3.12 to make one from (the caller then offers to install Python 3.10).
 */
export function planSetup({ dir, commit = "", pin = "", repo = "", run = spawnSync, candidates = versionedCandidates(), platform = process.platform } = {}) {
  const envDir = seedVcEnvDir(dir);
  const envExists = fs.existsSync(envPythonOf(envDir, platform));
  const base = envExists ? null : findCompatiblePython({ run, candidates });
  const shown = base || { cmd: platform === "win32" ? "py" : `python${SEEDVC_PYTHON_AUTO.version}`, args: platform === "win32" ? [`-${SEEDVC_PYTHON_AUTO.version}`] : [] };
  const cmds = setupCommands({ dir, commit, pin, repo, have: fs.existsSync(entryScript(dir)), env: { dir: envDir, base: shown, exists: envExists }, platform });
  return { envDir, envExists, base, needPython: !envExists && !base, cmds };
}

/** Seed-VC's own environment first, if it exists; then the usual candidates. */
export function seedVcCandidates(dir, platform = process.platform) {
  const py = envPythonOf(seedVcEnvDir(dir), platform);
  return [...(fs.existsSync(py) ? [{ cmd: py, args: [] }] : []), ...pythonCandidates()];
}

/** One command as text a person can paste in PowerShell. A command with `prepare` first makes its requirements file (the same thing applyPrepare does). */
export function commandText({ cmd, args, cwd, prepare }) {
  const q = (a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  const names = prepare ? prepare.skip.map((n) => `^\\s*${n}`).join("|") : "";
  const make = prepare ? `(Get-Content ${prepare.from}) | Where-Object { $_ -notmatch '${names}' } | Set-Content ${prepare.to}; ` : "";
  return `${cwd ? `cd ${q(cwd)}; ` : ""}${make}${[cmd, ...args].map(q).join(" ")}`;
}

export function gitHead(dir, run = spawnSync) {
  const r = run("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" });
  return r.status === 0 ? String(r.stdout).trim() : "";
}

const DEVICE_PROBE = "import torch;print('cuda' if torch.cuda.is_available() else ('mps' if getattr(torch.backends,'mps',None) and torch.backends.mps.is_available() else 'cpu'))";

/**
 * @returns {{ok:boolean, python?:object, device?:"cuda"|"mps"|"cpu", problems:string[], pythonVersion?:string}}
 *   `ok` = inference.py exists AND some Python has every module. Nothing here starts the model.
 */
export function checkSeedVc({ dir, run = spawnSync, candidates = seedVcCandidates(dir) } = {}) {
  const problems = [];
  if (!fs.existsSync(entryScript(dir))) problems.push(`inference.py was not found in ${dir}`);
  const pick = pickPython(SEEDVC_MODULES, { candidates, run });
  if (!pick.ok) {
    if (!pick.found.length) problems.push("Python was not found");
    else problems.push(`no Python has all the packages (missing in ${pick.found[0].exe}: ${pick.found[0].missing.join(", ")})`);
    return { ok: false, problems };
  }
  const py = pick.python;
  const dev = run(py.cmd, [...py.args, "-c", DEVICE_PROBE], { encoding: "utf8" });
  const device = dev.status === 0 ? String(dev.stdout).trim().split(/\r?\n/).pop() : "cpu";
  const ver = run(py.cmd, [...py.args, "-c", "import sys;print('%d.%d'%sys.version_info[:2])"], { encoding: "utf8" });
  const pythonVersion = ver.status === 0 ? String(ver.stdout).trim() : undefined;
  return { ok: !problems.length, python: py, device: ["cuda", "mps", "cpu"].includes(device) ? device : "cpu", problems, pythonVersion };
}

/** What to tell the user when Python has no GPU build of PyTorch. The version numbers are an EXAMPLE taken from copies of the project's requirements. */
export const CUDA_TORCH_EXAMPLE = "pip install torch==2.4.0 torchvision==0.19.0 torchaudio==2.4.0 --extra-index-url https://download.pytorch.org/whl/cu121";
