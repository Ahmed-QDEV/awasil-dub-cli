// readiness.js — v1.3.0: "is everything the tool needs really ready?" — tools, models on this computer, and every API service CHECKED LIVE (ping.js).
// Used by Settings → "Check everything" (shows the list) and by the automatic mode (runs only when every part it needs is ready, downloads the local models it is missing first).
//
// A row is { id, group, status, text, fix, auto? }: status "ok" | "bad" | "missing" | "unverified" | "todo" | "info". Only "ok" lets the automatic mode go on;
// "todo" = a local model that the automatic mode downloads by itself (`auto` says which).
// Everything that touches the computer or the network is injectable (`deps`), so tests run without a network, a GPU or any model.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import config from "../config.js";
import { hasKey } from "../api/keys.js";
import { TRANSLATE_PROVIDERS } from "../api/aiProviders.js";
import { TTS_PROVIDERS } from "../api/ttsProviders.js";
import { pingTranslate, pingTts, pingLipsync } from "../api/ping.js";
import { resolveWhisperInvocation } from "../utils/whisperLocator.js";
import { listComponents } from "./downloads.js";
import { checkWav2Lip, wav2lipDirOf } from "./wav2lipSetup.js";
import { checkGfpgan, enhanceOn } from "./gfpganSetup.js";

export const MIN_FREE_GB = 3;
const row = (id, group, status, text, fix = "", auto = null) => ({ id, group, status, text, fix, ...(auto ? { auto } : {}) });
export const isReady = (r) => r.status === "ok" || r.status === "info";

const realDeps = () => ({
  ffmpeg: (bin) => !spawnSync(bin, ["-version"], { encoding: "utf8" }).error,
  whisperFound: () => resolveWhisperInvocation().found,
  components: (s) => listComponents(s),
  ping: { translate: pingTranslate, tts: pingTts, lipsync: pingLipsync },
  hasKey,
  wav2lip: (s) => checkWav2Lip({ dir: wav2lipDirOf(s) }),
  gfpgan: (s) => checkGfpgan({ dir: wav2lipDirOf(s) }),
  freeGb: (dir) => {
    try { const st = fs.statfsSync(fs.existsSync(dir) ? dir : "."); return (st.bavail * st.bsize) / 1024 ** 3; } catch { return null; }
  },
});

/** The first provider of `ids` whose live check is "ok", else the first result (so the person sees why). */
async function firstOk(ids, pingOne) {
  let first = null;
  for (const id of ids) {
    const r = await pingOne(id);
    if (!first) first = { id, ...r };
    if (r.status === "ok") return { id, ...r };
  }
  return first;
}

/**
 * Checks everything. Never throws.
 * @returns {Promise<{rows:object[], translate:{id:string}|null, voice:{id:string}|null, lipsync:{engine:"wav2lip"|"service", providerId?:string, label:string}[], ready:boolean}>}
 *   `ready` = every row that the automatic mode needs is "ok" (lip-sync is optional: its options are listed in `lipsync` only when ready).
 */
export async function collectReadiness(s, deps = {}) {
  const d = { ...realDeps(), ...deps, ping: { ...realDeps().ping, ...(deps.ping || {}) } };
  const rows = [];

  // ---- tools
  rows.push(d.ffmpeg(config.audio.ffmpegBin) ? row("ffmpeg", "tools", "ok", "FFmpeg is installed.") : row("ffmpeg", "tools", "bad", "FFmpeg is not installed (or not on PATH).", "Install FFmpeg and open a new terminal (Windows: winget install Gyan.FFmpeg)."));
  rows.push(d.whisperFound() ? row("whisper", "tools", "ok", "The transcription engine (Whisper) is installed.") : row("whisper", "tools", "bad", "The transcription engine is missing.", "pip install -U whisper-ctranslate2"));

  // ---- models on this computer
  const comps = d.components(s);
  for (const m of [...new Set([s.whisperModel, s.detectModel].filter(Boolean))]) {
    const c = comps.find((x) => x.id === `whisper-${m}`);
    rows.push(!c || c.installed
      ? row(`model-${m}`, "models", "ok", `Whisper model "${m}" is on this computer.`)
      : row(`model-${m}`, "models", "todo", `Whisper model "${m}" is not downloaded yet.`, "The automatic mode downloads it first.", { kind: "whisper", model: m }));
  }

  // ---- translation (live)
  const tIds = s.translateProvider ? [s.translateProvider] : Object.keys(TRANSLATE_PROVIDERS).filter((id) => id !== "ollama" && d.hasKey(TRANSLATE_PROVIDERS[id].keyName));
  let translate = null;
  if (!tIds.length) rows.push(row("translate", "translate", "missing", "No translation service is set up.", "Settings → API: save a key (Claude, DeepSeek or Kimi) or choose Ollama."));
  else {
    const r = await firstOk(tIds, (id) => d.ping.translate(id, s));
    rows.push(row("translate", "translate", r.status, r.text, r.fix, r.auto));
    if (r.status === "ok") translate = { id: r.id };
    else if (r.status === "todo") translate = null;
  }

  // ---- voice (live): the automatic mode uses an API voice only — a local voice model cannot be verified without generating
  const vIds = s.ttsProvider ? [s.ttsProvider] : Object.keys(TTS_PROVIDERS).filter((id) => d.hasKey(TTS_PROVIDERS[id].keyName));
  let voice = null;
  if (!vIds.length) rows.push(row("voice", "voice", "missing", "No voice service is set up.", "Settings → API: save a key and choose a voice (ElevenLabs, Fish Audio or Azure)."));
  else {
    const r = await firstOk(vIds, (id) => d.ping.tts(id, s));
    rows.push(row("voice", "voice", r.status, r.text, r.fix));
    if (r.status === "ok") voice = { id: r.id };
  }

  // ---- lip-sync options (optional; listed only when really ready)
  const lipsync = [];
  const w = d.wav2lip(s);
  if (w.ok) {
    const g = enhanceOn(s) ? d.gfpgan(s) : { ok: true };
    if (g.ok) { lipsync.push({ engine: "wav2lip", label: "Wav2Lip on this computer (free; slow on a processor)" }); rows.push(row("lip-wav2lip", "lipsync", "ok", "Wav2Lip is installed and checked.")); }
    else rows.push(row("lip-wav2lip", "lipsync", "bad", "Face enhancement is on but GFPGAN is not ready.", "Settings → Step 4: turn the face enhancement OFF (recommended), or install it from Video editing → Lip-sync."));
  } else rows.push(row("lip-wav2lip", "lipsync", "info", "Wav2Lip is not installed (needed only for lip-sync on this computer).", "Video editing → Lip-sync → on THIS computer installs it once."));
  if (d.hasKey("syncso")) {
    const r = await d.ping.lipsync("syncso", s);
    rows.push(row("lip-syncso", "lipsync", r.status === "ok" ? "ok" : r.status, r.text, r.fix));
    if (r.status === "ok") lipsync.push({ engine: "service", providerId: "syncso", label: "sync.so (billed per second; the faces are uploaded)" });
  }

  // ---- disk
  const free = d.freeGb(config.jobs.dir);
  if (free != null) rows.push(free >= MIN_FREE_GB ? row("disk", "disk", "ok", `${free.toFixed(1)} GB free where the jobs are saved.`) : row("disk", "disk", "bad", `Only ${free.toFixed(1)} GB free where the jobs are saved.`, `Free at least ${MIN_FREE_GB} GB (a dub of a few minutes needs about 1 GB).`));

  const needed = rows.filter((r) => ["tools", "models", "translate", "voice", "disk"].includes(r.group));
  return { rows, translate, voice, lipsync, ready: needed.every((r) => r.status === "ok" || r.status === "todo") && !!translate && !!voice };
}

/** What a row looks like on screen, without colour: "✔ text" / "⚠ text" + an indented "→ fix". Pure. */
export function rowLines(r) {
  const mark = r.status === "ok" ? "✔" : r.status === "info" ? "•" : r.status === "todo" ? "⬇" : "⚠";
  return [`${mark} ${r.text}`, ...(r.fix && r.status !== "ok" ? [`    → ${r.fix}`] : [])];
}

/** The ONE closing line of the check: everything ready, or how many things need attention. Pure. */
export function readinessFinal(res) {
  const bad = res.rows.filter((r) => !["ok", "info", "todo"].includes(r.status) && ["tools", "models", "translate", "voice", "disk"].includes(r.group));
  if (res.ready) return { ok: true, text: "Everything is ready — the automatic mode can run on its own." };
  return { ok: false, text: `${bad.length} thing(s) are not ready for the automatic mode — fix the ⚠ lines above (the rest of the tool works as before).` };
}
