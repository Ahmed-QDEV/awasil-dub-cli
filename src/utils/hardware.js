// hardware.js — v1.2.1: what this computer has (processor, memory, graphics card), for the three lines printed when the tool starts and for the
// features that need a card (LatentSync). Nothing here changes the computer; every probe is a short read-only command, injectable for tests.
import os from "node:os";
import { spawnSync } from "node:child_process";

const GB = 1024 ** 3;
const sh = (run, cmd, args) => {
  try {
    const r = run(cmd, args, { encoding: "utf8", timeout: 8000, windowsHide: true });
    return !r.error && r.status === 0 ? String(r.stdout || "") : "";
  } catch { return ""; }
};

/** Pure: the text of `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits` → [{name, vramGb}] (memory in MiB). */
export function parseNvidiaSmi(text) {
  return String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.lastIndexOf(",");
    const name = (i > 0 ? l.slice(0, i) : l).trim();
    const mib = i > 0 ? Number(l.slice(i + 1).trim()) : NaN;
    return { name, vramGb: Number.isFinite(mib) && mib > 0 ? Math.round((mib / 1024) * 10) / 10 : null };
  }).filter((g) => g.name && !/^(no devices|nvidia-smi has failed|failed)/i.test(g.name));
}

/** Pure: names of display adapters from the other probes (Windows PowerShell list, Linux `lspci`, macOS `system_profiler`). */
export function parseOtherGpus(text, platform) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (platform === "linux") return lines.filter((l) => /VGA compatible|3D controller|Display controller/i.test(l)).map((l) => l.replace(/^.*?(VGA compatible controller|3D controller|Display controller):\s*/i, "").replace(/\s*\(rev [0-9a-f]+\)\s*$/i, "").trim());
  if (platform === "darwin") return lines.map((l) => /^Chipset Model:\s*(.+)$/i.exec(l)?.[1]).filter(Boolean);
  return lines.filter((l) => !/^(microsoft basic|remote display)/i.test(l));
}

/**
 * The graphics card(s). `nvidia` = an NVIDIA card with a working driver (nvidia-smi answers). `vramGb` = the largest card's memory (null = unknown).
 * @returns {{nvidia:boolean, name:string, vramGb:number|null, others:string[]}}
 */
export function gpuInfo({ run = spawnSync, platform = process.platform } = {}) {
  const smi = parseNvidiaSmi(sh(run, "nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]));
  if (smi.length) {
    const best = [...smi].sort((a, b) => (b.vramGb || 0) - (a.vramGb || 0))[0];
    return { nvidia: true, name: best.name, vramGb: best.vramGb, others: [] };
  }
  let text = "";
  if (platform === "win32") text = sh(run, "powershell", ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join \"`n\""]);
  else if (platform === "linux") text = sh(run, "lspci", []);
  else if (platform === "darwin") text = sh(run, "system_profiler", ["SPDisplaysDataType"]);
  const others = parseOtherGpus(text, platform);
  return { nvidia: false, name: others[0] || "", vramGb: null, others };
}

let cached = null;
/** The card, looked up once per run (the probes can take a second on some computers). `refresh` forces a new look. */
export function cachedGpu(opts = {}, refresh = false) {
  if (!cached || refresh) cached = gpuInfo(opts);
  return cached;
}

/** Pure: the three lines for the start of the tool: [{kind:"cpu"|"ram"|"gpu", text}]. */
export function hardwareLines({ cpus = os.cpus, totalmem = os.totalmem, gpu = cachedGpu() } = {}) {
  const list = (() => { try { return cpus() || []; } catch { return []; } })();
  const model = list[0]?.model ? String(list[0].model).replace(/\s+/g, " ").trim() : "unknown processor";
  const ram = Math.round((totalmem() / GB) * 10) / 10;
  let g;
  if (gpu.nvidia) g = `${gpu.name}${gpu.vramGb ? ` — ${gpu.vramGb} GB video memory` : ""}`;
  else if (gpu.name) g = `${gpu.name}${gpu.others.length > 1 ? ` (+${gpu.others.length - 1} more)` : ""} — not NVIDIA, so no CUDA features`;
  else g = "none found";
  return [
    { kind: "cpu", text: `Processor:  ${model} — ${list.length || "?"} logical cores` },
    { kind: "ram", text: `Memory:     ${ram} GB` },
    { kind: "gpu", text: `Graphics:   ${g}` },
  ];
}
