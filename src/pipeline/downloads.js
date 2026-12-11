// v1.0.0: new.
// downloads.js — everything the tool downloads or installs (models, Python environments, programs): how much room it takes, and how to remove it.
//   • a size is MEASURED on the disk when the thing is there, and an ESTIMATE when it is not (the estimates come from the projects' own pages — see ESTIMATES
//     for where each number comes from; the tool never pretends an estimate is a measurement: estimates are always shown with "≈" and the word "estimate");
//   • removeCommand() is the command the user can copy from Settings → Downloads and disk space to remove an installed thing (the tool never deletes by itself);
//   • listComponents() / totals() feed that Settings screen; sizeText() feeds the questions that offer to install something.
// Sizes are decimal (1 GB = 1,000,000,000 bytes) like the model pages use.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { seedVcDirOf, seedVcEnvDir, envPythonOf, entryScript, SEEDVC_PYTHON_AUTO } from "./seedVcSetup.js";
import { meanVcDirOf, findRunner, modelPathOf } from "./meanVcSetup.js";
import { wav2lipDirOf, wav2lipEnvDirOf, wav2lipEntry } from "./wav2lipSetup.js";
import { resolveDir as fishDirOf } from "../utils/fishLocal.js";

export const MB = 1e6;
export const GB = 1e9;

/** "3.1 GB" · "380 MB" · "12 KB". Pure. */
export function fmtSize(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b >= 1e10) return `${Math.round(b / GB)} GB`;
  if (b >= GB) return `${(b / GB).toFixed(1)} GB`;
  if (b >= MB) return `${Math.round(b / MB)} MB`;
  if (b >= 1e3) return `${Math.round(b / 1e3)} KB`;
  return `${b} B`;
}

/**
 * Expected download sizes of what is NOT installed. Every number is an estimate and says where it comes from. (Real sizes appear once the thing is installed,
 * and MeanVC2's two downloads are asked from the servers at install time, so that question shows the real figures.)
 */
export const ESTIMATES = {
  "whisper-large-v3": { bytes: 3.1 * GB, source: "faster-whisper-large-v3 weights (model.bin about 3.1 GB)" },
  "whisper-medium": { bytes: 1.5 * GB, source: "faster-whisper-medium weights (about 1.5 GB)" },
  seedvc: {
    bytes: 5.6 * GB,
    parts: [["Seed-VC code", 0.1 * GB], ["Python packages (PyTorch is most of it — about 2.4 GB if pip picks the NVIDIA build, as the project's requirements suggest)", 3.5 * GB], ["its models, downloaded on the first run", 2 * GB]],
    source: "PyTorch 2.4 wheels + the project's requirements + its checkpoints (Whisper-small, BigVGAN, DiT); not measured here",
  },
  meanvc2: {
    bytes: 0.4 * GB,
    parts: [["the audio.cpp program (Windows CPU package)", 0.05 * GB], ["the MeanVC2 model (F32)", 0.35 * GB]],
    source: "the same model published as F16 is 175 MB, so F32 is about twice that; the program's size is a guess. The install question shows the real sizes from the servers",
  },
  fish: { bytes: 11 * GB, source: "fishaudio/s2-pro weights: about 9–12 GB depending on the copy (bf16 weights + codec)" },
  wav2lip: { bytes: 1.6 * GB, source: "Wav2Lip code + CPU PyTorch and packages (≈ 1 GB) + wav2lip_gan.pth (≈ 436 MB) + the face detector (≈ 90 MB); not measured here" },
  python310: { bytes: 25 * MB, source: "the Python 3.10 installer (about 25 MB)" },
};

/** "about 5.6 GB (Seed-VC code ≈ 0.1 GB · Python packages … ≈ 3.5 GB · …) — an estimate" for the questions that offer to install `id`. Pure. */
export function sizeText(id) {
  const e = ESTIMATES[id];
  if (!e) return "";
  const parts = e.parts ? ` (${e.parts.map(([n, b]) => `${n} ≈ ${fmtSize(b)}`).join(" · ")})` : "";
  return `about ${fmtSize(e.bytes)}${parts} — an estimate, not measured`;
}

/** Total bytes of a folder or file (0 when it is not there). Symbolic links are not followed. Never throws. */
export function pathSize(p, { maxEntries = 400000 } = {}) {
  let total = 0;
  let seen = 0;
  const walk = (x) => {
    if (seen++ > maxEntries) return;
    let st;
    try { st = fs.lstatSync(x); } catch { return; }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      let names = [];
      try { names = fs.readdirSync(x); } catch { return; }
      for (const n of names) walk(path.join(x, n));
    } else total += st.size;
  };
  walk(p);
  return total;
}

/** The Hugging Face cache folder (where the Whisper engine stores its models). Honours HUGGINGFACE_HUB_CACHE / HF_HOME / XDG_CACHE_HOME. Pure. */
export function hfHubDir(env = process.env, home = os.homedir()) {
  if (env.HUGGINGFACE_HUB_CACHE) return env.HUGGINGFACE_HUB_CACHE;
  if (env.HF_HOME) return path.join(env.HF_HOME, "hub");
  if (env.XDG_CACHE_HOME) return path.join(env.XDG_CACHE_HOME, "huggingface", "hub");
  return path.join(home, ".cache", "huggingface", "hub");
}

/** The command that removes `paths` (only those that exist). PowerShell on Windows, rm elsewhere. "" when there is nothing to remove. Pure. */
export function removeCommand(paths, platform = process.platform) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return "";
  if (platform === "win32") return `Remove-Item -Recurse -Force ${list.map((p) => `"${p}"`).join(", ")}`;
  return `rm -rf ${list.map((p) => `"${p}"`).join(" ")}`;
}

const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const nonEmptyDir = (p) => { try { return fs.statSync(p).isDirectory() && fs.readdirSync(p).length > 0; } catch { return false; } };

/**
 * One entry per thing the tool can download/install. `needed` = the current settings use it. Nothing here changes the computer.
 * @returns {{id,label,group,needed,paths,installed,complete,bytes,measured,estBytes,remaining,note,how,remove}[]}
 */
export function listComponents(settings, { env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const rows = [];
  const hub = hfHubDir(env, home);
  const usedModels = new Set([settings.whisperModel, settings.detectModel, ...(settings.blockUseAsr ? [settings.blockSplitModel] : [])]);
  const add = (r) => {
    const present = r.paths.filter(exists);
    const installed = r.forceInstalled === true || present.length > 0;
    const measured = installed ? (r.fixedBytes ?? present.reduce((a, p) => a + pathSize(p), 0)) : 0;
    const est = ESTIMATES[r.estId]?.bytes || 0;
    const complete = installed && (r.isComplete ? r.isComplete() : true);
    const remaining = complete ? 0 : installed ? Math.max(0, est - measured) : est;
    rows.push({ ...r, installed, complete, bytes: installed ? measured : est, measured: installed, estBytes: est, remaining, remove: r.removeText ?? removeCommand(present, platform) });
  };

  // v1.0.0: models below "medium" are no longer offered. A "small" that an older version downloaded is still listed (only when it is on the disk) so its removal command stays available.
  const legacySmall = path.join(hub, "models--Systran--faster-whisper-small");
  for (const m of ["large-v3", "medium", ...(exists(legacySmall) ? ["small"] : [])]) {
    add({
      id: `whisper-${m}`, estId: `whisper-${m}`, label: `Whisper model "${m}" (transcription)${m === "small" ? " — no longer used by the tool" : ""}`, group: "core", needed: usedModels.has(m),
      paths: [path.join(hub, `models--Systran--faster-whisper-${m}`)],
      how: "The transcription engine downloads it itself the first time a step uses it.",
      note: "It lives in the shared Hugging Face cache; other programs that use the same model will download it again if you remove it.",
    });
  }

  const svDir = seedVcDirOf(settings);
  const svEnv = seedVcEnvDir(svDir);
  const vcOn = settings.voiceConvert === "on";
  add({
    id: "seedvc", estId: "seedvc", label: "Seed-VC (voice copy: code + its own Python environment)", group: "voice", needed: vcOn && settings.voiceEngine !== "meanvc2",
    paths: [svDir, svEnv], isComplete: () => exists(entryScript(svDir)) && exists(envPythonOf(svEnv, platform)),
    how: "Step 3 → \"Make the Urdu sound like the speaker\" → Seed-VC → Install it now.",
    note: "Its model files are downloaded on its first run, into its own folder or the Hugging Face cache — the measured size may not include all of them.",
  });

  const mvDir = meanVcDirOf(settings);
  const mvExe = findRunner(settings);
  const mvModel = modelPathOf(settings);
  add({
    id: "meanvc2", estId: "meanvc2", label: "MeanVC2 (voice copy: small and fast, runs on the CPU)", group: "voice", needed: vcOn && settings.voiceEngine === "meanvc2",
    paths: [mvDir], isComplete: () => !!mvExe && exists(mvModel),
    how: "Settings → Voice-copy engine → MeanVC2, then step 3 → Install it now.",
    note: "Only the folder the tool made is listed; a program or model you put somewhere else yourself is not counted.",
  });

  const wlDir = wav2lipDirOf(settings);
  add({
    id: "wav2lip", estId: "wav2lip", label: "Wav2Lip (free lip-sync on this computer: code + its own Python environment + weights)", group: "voice", needed: false,
    paths: [wlDir, wav2lipEnvDirOf(wlDir)], isComplete: () => exists(wav2lipEntry(wlDir)) && exists(path.join(wlDir, "checkpoints", "wav2lip_gan.pth")) && exists(envPythonOf(wav2lipEnvDirOf(wlDir), platform)),
    how: "Step 4 → Lip-sync a dubbed video → Lip-sync on THIS computer → install.",
    note: "Needs a graphics card to be practical.",
  });

  add({
    id: "fish", estId: "fish", label: "Fish Audio S2-Pro model files (a voice on this computer, optional)", group: "voice", needed: false,
    paths: [fishDirOf(settings.fishLocalDir)], isComplete: () => nonEmptyDir(fishDirOf(settings.fishLocalDir)),
    how: "Settings → API automation → Fish Audio on THIS computer → download. Running it also needs the Fish Speech project (the tool does not install that).",
    note: "",
  });

  if (settings.installedByTool?.python310) {
    add({
      id: "python310", estId: "python310", label: `Python ${SEEDVC_PYTHON_AUTO.version} (installed by the tool with winget, for Seed-VC)`, group: "voice", needed: false,
      paths: [], forceInstalled: true, fixedBytes: ESTIMATES.python310.bytes, isComplete: () => true,
      removeText: `winget uninstall -e --id ${SEEDVC_PYTHON_AUTO.wingetId}`,
      how: "", note: "Its size is the installer's (about 25 MB); it does not change your other Pythons.",
    });
  }
  return rows;
}

/** The one-line description of a row for the Settings list. Pure. */
export function rowLine(r) {
  if (!r.installed) return `✖ ${r.label} — not installed · to download ≈ ${fmtSize(r.estBytes)} (estimate)${r.needed ? " · YOUR SETTINGS USE IT" : ""}`;
  if (!r.complete) return `◐ ${r.label} — partly installed · ${fmtSize(r.bytes)} on disk · still to download ≈ ${fmtSize(r.remaining)} (estimate)`;
  return `✔ ${r.label} — installed · ${fmtSize(r.bytes)} on disk`;
}

/** The totals shown in gray: what is on the disk (measured), and what is still to download (estimates) — for what the settings use, and for everything. Pure. */
export function totals(rows) {
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  return {
    installedBytes: sum(rows.filter((r) => r.installed).map((r) => r.bytes)),
    installedCount: rows.filter((r) => r.installed).length,
    neededRemaining: sum(rows.filter((r) => r.needed).map((r) => r.remaining)),
    allRemaining: sum(rows.map((r) => r.remaining)),
    missingCount: rows.filter((r) => r.remaining > 0).length,
  };
}

/** The gray summary lines. Pure. */
export function totalsLines(t) {
  return [
    `Total on this computer (measured): ${fmtSize(t.installedBytes)} in ${t.installedCount} installed item(s).`,
    `Still to download for what your settings use: ${t.neededRemaining ? `≈ ${fmtSize(t.neededRemaining)} (estimate)` : "nothing"}.`,
    `If you also install every optional item not installed yet: ≈ ${fmtSize(t.allRemaining)} (estimate) in ${t.missingCount} item(s).`,
  ];
}

/** A short gray tail for the Settings menu line. Pure. */
export function totalsShort(t) {
  return `${fmtSize(t.installedBytes)} installed · ≈ ${fmtSize(t.allRemaining)} not downloaded yet`;
}
