// setupPlan.js — v1.4.0: the pure part of the Windows installer (what is missing, what to run, the start files, the desktop shortcut).
// scripts/setup.mjs runs the plan; install.ps1 only prepares what Node itself needs (winget packages) and hands over to it.
// Nothing here deletes or replaces anything: existing files are kept, a start file that exists is not rewritten.

/** The programs the tool needs and the winget package that provides each (used by install.ps1 and shown in the plan). */
export const WINGET = Object.freeze({
  node: "OpenJS.NodeJS.LTS",
  python: "Python.Python.3.12",
  ffmpeg: "Gyan.FFmpeg",
  git: "Git.Git",
});

/** Pip packages that setup installs into the chosen Python. */
export const PIP_PACKAGES = Object.freeze(["whisper-ctranslate2"]);

/**
 * What still has to be done, from facts about this computer. Pure.
 * @param {{node:boolean, nodeModules:boolean, python:boolean, pythonModules:string[], ffmpeg:boolean, git:boolean}} f  pythonModules = the missing pip modules
 * @returns {{id:string, text:string, kind:"program"|"npm"|"pip", pkg?:string}[]}
 */
export function planSteps(f) {
  const out = [];
  for (const [id, label] of [["node", "Node.js"], ["python", "Python"], ["ffmpeg", "FFmpeg"], ["git", "Git"]]) {
    if (!f[id]) out.push({ id, text: `${label} is not installed`, kind: "program", pkg: WINGET[id] });
  }
  if (f.node && !f.nodeModules) out.push({ id: "npm", text: "the tool's own packages are not installed (npm install)", kind: "npm" });
  if (f.python && f.pythonModules.length) out.push({ id: "pip", text: `the transcription engine is missing (${f.pythonModules.join(", ")})`, kind: "pip" });
  return out;
}

/**
 * How to start npm. On Windows npm is a ".cmd" file, and current Node versions refuse to start a ".cmd" file without a shell (error EINVAL, nothing printed):
 * that was the reason "npm install failed" with no explanation. The arguments are fixed text, so using the shell is safe. Pure.
 */
export const npmInvocation = (platform = process.platform) => (platform === "win32" ? { cmd: "npm", shell: true } : { cmd: "npm", shell: false });

/** One short sentence for a failed child process: its own error, or its exit code. Pure. */
export const describeFailure = (r) => (r?.error ? `${r.error.code ? r.error.code + ": " : ""}${r.error.message}` : `exit code ${r?.status}`);

/**
 * The text of the double-click start file (CRLF; the folder of the file is the working folder). It installs what is missing BY ITSELF the first time
 * (so nobody has to type "npm install"), then starts the tool. Pure.
 */
export const startBatContent = (args = "") => [
  "@echo off",
  "cd /d \"%~dp0\"",
  "if not exist \"node_modules\\chalk\" goto setup",
  "where node >nul 2>nul",
  "if errorlevel 1 goto setup",
  "goto run",
  ":setup",
  "echo First start: installing what is missing. This can take several minutes ...",
  "set AWASIL_FROM_START=1",
  "call \"%~dp0Install.bat\"",
  ":run",
  "where node >nul 2>nul",
  "if errorlevel 1 goto closeandretry",
  "if not exist \"node_modules\\chalk\" goto failed",
  `node bin\\dub-cli.js${args ? " " + args : ""}`,
  "echo.",
  "pause",
  "goto :eof",
  ":closeandretry",
  "echo.",
  "echo Node.js was just installed. Close this window and open Awasil Dub again.",
  "pause",
  "goto :eof",
  ":failed",
  "echo.",
  "echo The installation did not finish (see the lines above). Fix that, then open Awasil Dub again.",
  "pause",
  "",
].join("\r\n");

/** A PowerShell one-liner script that makes a desktop shortcut to the start file; the shortcut is NOT made when one with this name exists. Pure. */
export function shortcutScript({ target, workDir, name = "Awasil Dub", icon = null }) {
  const q = (t) => `'${String(t).replace(/'/g, "''")}'`;
  return [
    "$ErrorActionPreference = 'Stop'",
    "$desktop = [Environment]::GetFolderPath('Desktop')",
    `$lnk = Join-Path $desktop ${q(name + ".lnk")}`,
    "if (Test-Path $lnk) { Write-Output 'EXISTS'; exit 0 }",
    "$sh = New-Object -ComObject WScript.Shell",
    "$s = $sh.CreateShortcut($lnk)",
    `$s.TargetPath = ${q(target)}`,
    `$s.WorkingDirectory = ${q(workDir)}`,
    ...(icon ? [`if (Test-Path ${q(icon)}) { $s.IconLocation = ${q(icon)} }`] : []),
    "$s.Save()",
    "Write-Output 'CREATED'",
  ].join("\r\n");
}

/** The single final line of the setup. Pure. @param {{failed:string[], remaining:{text:string}[]}} r */
export function setupFinal({ failed, remaining }) {
  if (!failed.length && !remaining.length) return { ok: true, text: "Installed. Start the tool with the “Awasil Dub” shortcut on the desktop (or the “Awasil Dub.bat” file in this folder). First, run Settings → The tool → Check everything." };
  const todo = [...failed, ...remaining.map((r) => r.text)];
  return { ok: false, text: `Not finished: ${todo.join("; ")}. Fix these, then run Install.bat again — it only does what is still missing.` };
}
