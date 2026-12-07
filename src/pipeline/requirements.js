// requirements.js — v1.0.0: what computer the tool needs to be PRACTICAL (maintainer request 2026-12-05), shown in Settings, at the start of step 1, and written in README / USER_GUIDE.
//
// EVERYTHING HERE IS AN ESTIMATE. It was not measured on the maintainer's computer. Where it comes from:
//   • Whisper large-v3 / medium through faster-whisper (CTranslate2, int8): published benchmarks of the faster-whisper project and community reports. They DISAGREE on the CPU speed of
//     large-v3 (from about 0.5× up to about 2.5× the length of the audio, depending on the processor), so a range is given. On a GPU the same model is roughly 10–15× faster and needs
//     about 3 GB of video memory (int8) to 4.5–6 GB (fp16).
//   • Seed-VC: its README recommends a GPU (diffusion, 25 steps by default); no CPU speed is published; the only measurement is the maintainer's: about 12 h for 10 min of speech on a CPU-only Windows PC (2026-12-05).
//   • MeanVC2 and the local Urdu voice (Meta MMS-TTS): small models; not measured here.
// The tool also measures its own speed in step 1 and prints "time left" — trust that number over these.
import os from "node:os";
import fs from "node:fs";

/** The three levels. `ramGb` / `freeDiskGb` are what the computer should have; `cores` = logical processors. */
export const PROFILES = {
  minimum: { name: "Minimum (works, slowly)", cores: 4, ramGb: 8, freeDiskGb: 15, gpu: "none", note: "use the medium text model, close other programs, expect hours for a long video" },
  recommended: { name: "Recommended (practical, NO graphics card needed)", cores: 8, ramGb: 16, freeDiskGb: 30, gpu: "none", note: "an SSD; large-v3 is comfortable; MeanVC2 and the local Urdu voice run well" },
  comfortable: { name: "Comfortable (fast)", cores: 12, ramGb: 32, freeDiskGb: 60, gpu: "NVIDIA with 8 GB video memory or more", note: "Whisper about 10× faster and Seed-VC practical; this is the level where Seed-VC is recommended" },
};

/** Sizes (GB) that make up the disk figure. Estimates; the real measured sizes are in Settings → Downloads and disk space. */
export const DISK_PARTS = [
  ["Whisper large-v3 (default text model)", "≈ 3 GB"],
  ["Whisper medium (the faster option)", "≈ 1.5 GB"],
  ["Local Urdu voice (MMS-TTS + PyTorch)", "≈ 2–3 GB"],
  ["MeanVC2 voice copy", "≈ 0.4 GB"],
  ["Seed-VC voice copy (its own Python environment)", "≈ 5.6 GB"],
  ["Each job: working files", "≈ 0.5 GB per hour of the source"],
  ["Each job: results", "about the size of the source video (more if the picture is slowed)"],
];

/** Time for a 10-minute video on the RECOMMENDED computer without a graphics card. Multiply for longer videos. */
export const TIMES = [
  ["Step 1 — text, large-v3", "measured by the maintainer: a 70-second video took 7 min on a 12-core PC without a graphics card (about 6× the audio length), so a 10-minute video ≈ 1 hour. The estimates this tool printed before (10–40 min) were too optimistic"],
  ["Step 1 — text, medium", "roughly half of large-v3 (not measured here)"],
  ["Step 3 — local Urdu voice", "≈ 1–5 min"],
  ["Step 3 — copy the speaker's voice, MeanVC2", "minutes (not tested on real Urdu)"],
  ["Step 3 — copy the speaker's voice, Seed-VC", "very slow without a graphics card: the maintainer measured about 12 hours for 10 minutes of speech on his CPU-only PC; an NVIDIA card is strongly recommended"],
  ["Step 3 — fitting + mixing + the video", "≈ 2–8 min; if the picture is slowed it is re-encoded as a whole (adds roughly 0.5–2× the video's length)"],
  ["Step 4 — captions: text", "none for a video this tool dubbed (the Urdu text is reused); otherwise as step 1"],
  ["Step 4 — captions: burned into the video", "≈ 0.5–2× the video's length"],
];

export const ALWAYS = [
  "The computer must stay ON and awake for the whole run: switch off sleep, hibernation and any automatic shutdown in the operating system's power settings, and keep a laptop plugged in.",
  "Internet is needed only to download models/programs once and for the optional API services.",
  "These numbers are estimates, not measured on your computer. Step 1 prints its own \"time left\" while it works — trust that.",
];

const GB = 1024 ** 3;

/** What this computer has: cores, RAM (GB), free disk (GB) of the folder the tool lives in (null when the system cannot say). Injectable for tests. */
export function machineInfo({ cpus = os.cpus, totalmem = os.totalmem, statfs = fs.statfsSync, dir = process.cwd(), platform = process.platform } = {}) {
  let freeDiskGb = null;
  try {
    const st = statfs(dir);
    freeDiskGb = Math.round(((Number(st.bavail) * Number(st.bsize)) / GB) * 10) / 10;
  } catch { /* an older Node, or an unusual file system: leave it unknown */ }
  const list = (() => { try { return cpus() || []; } catch { return []; } })();
  return { cores: list.length || null, cpu: list[0]?.model ? String(list[0].model).replace(/\s+/g, " ").trim() : "", ramGb: Math.round((totalmem() / GB) * 10) / 10, freeDiskGb, platform };
}

/** Which level does this computer reach? "below" | "minimum" | "recommended" | "comfortable" (the weakest of cores / RAM / disk decides; an unknown figure is not held against it). */
export function levelOf(info) {
  const reach = (p) => (info.cores == null || info.cores >= p.cores) && info.ramGb >= p.ramGb * 0.9 && (info.freeDiskGb == null || info.freeDiskGb >= p.freeDiskGb);
  if (reach(PROFILES.comfortable)) return "comfortable";
  if (reach(PROFILES.recommended)) return "recommended";
  if (reach(PROFILES.minimum)) return "minimum";
  return "below";
}

/** One line per figure with a mark: ✓ meets RECOMMENDED, ~ meets the minimum only, ! below the minimum. */
export function assessLines(info) {
  const mark = (v, min, rec) => (v == null ? "?" : v >= rec * 0.9 ? "✓" : v >= min * 0.9 ? "~" : "!");
  const m = PROFILES.minimum;
  const r = PROFILES.recommended;
  return [
    `${mark(info.cores, m.cores, r.cores)}  Processor: ${info.cores ?? "unknown"} logical cores${info.cpu ? ` (${info.cpu})` : ""} — recommended ${r.cores}+, minimum ${m.cores}`,
    `${mark(info.ramGb, m.ramGb, r.ramGb)}  Memory: ${info.ramGb} GB — recommended ${r.ramGb} GB, minimum ${m.ramGb} GB`,
    `${mark(info.freeDiskGb, m.freeDiskGb, r.freeDiskGb)}  Free disk here: ${info.freeDiskGb == null ? "unknown" : `${info.freeDiskGb} GB`} — recommended ${r.freeDiskGb} GB, minimum ${m.freeDiskGb} GB`,
  ];
}

/** The full screen (Settings → Recommended computer). */
export function requirementsLines(info) {
  const out = ["RECOMMENDED COMPUTER — all figures are ESTIMATES (see the end).", ""];
  for (const p of Object.values(PROFILES)) out.push(`• ${p.name}: ${p.cores}+ cores · ${p.ramGb} GB memory · ${p.freeDiskGb} GB free disk · graphics card: ${p.gpu} — ${p.note}`);
  out.push("", "Disk space:", ...DISK_PARTS.map(([a, b]) => `   ${a}: ${b}`));
  out.push("", "Time for a 10-minute video on the recommended computer without a graphics card (a 1-hour video: about 6 times as long):", ...TIMES.map(([a, b]) => `   ${a}: ${b}`));
  out.push("", ...ALWAYS.map((x) => `• ${x}`));
  if (info) out.push("", "THIS COMPUTER:", ...assessLines(info).map((x) => `   ${x}`), `   → level reached: ${{ below: "BELOW the minimum", minimum: "minimum", recommended: "recommended", comfortable: "comfortable" }[levelOf(info)]}`);
  return out;
}

/** A few lines for the start of step 1 (always shown: the maintainer wants the figures in the interface). */
export function compactLines(info) {
  const lv = levelOf(info);
  const r = PROFILES.recommended;
  return [
    `Recommended computer (estimate): ${r.cores}+ cores · ${r.ramGb} GB memory · ${r.freeDiskGb} GB free disk · no graphics card needed · it must stay on and awake — EXCEPT copying the speaker's voice with Seed-VC, which needs an NVIDIA card in practice (about 2 hours for 1 minute of speech on a CPU, measured). Details: Settings → Recommended computer.`,
    `This computer: ${info.cores ?? "?"} cores · ${info.ramGb} GB memory · ${info.freeDiskGb == null ? "?" : info.freeDiskGb} GB free — ${lv === "below" ? "BELOW the minimum: expect failures or very long waits; use the medium text model" : lv === "minimum" ? "enough to work, slowly (use the medium text model)" : "meets the recommended level"}.`,
  ];
}
