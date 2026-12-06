// voiceLock.js — Batch v0.9.0: the voice fingerprint of the Urdu audio, tts/_voice.json.
//
// Why: a dub made of 120 sentences must sound like ONE person. If the voice id, the model or the request parameters change between two runs
// (a retry the next day, another provider, a typo fixed in Settings) the sentences made later would sound different from the earlier ones. The first run
// writes what it used; every later run compares and refuses to go on silently.
import fs from "node:fs";
import path from "node:path";
import { TTS_PROVIDERS } from "./ttsProviders.js";
import { findTtsAudio, AUDIO_EXTS } from "../pipeline/ttsExport.js";

export const VOICE_FILE = "_voice.json";
const voicePath = (ttsDir) => path.join(ttsDir, VOICE_FILE);

/** The identity of the voice for a provider + settings (exactly what is sent), without the date. */
export function voiceIdentity(providerId, settings) {
  const p = TTS_PROVIDERS[providerId];
  return p ? p.identity(settings) : { provider: providerId };
}

export function readVoiceLock(ttsDir) {
  try {
    const v = JSON.parse(fs.readFileSync(voicePath(ttsDir), "utf8"));
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

export function writeVoiceLock(ttsDir, identity) {
  fs.mkdirSync(ttsDir, { recursive: true });
  fs.writeFileSync(voicePath(ttsDir), JSON.stringify({ ...identity, createdAt: new Date().toISOString() }, null, 2), "utf8");
}

const show = (v) => (v === null || v === undefined || v === "" ? "(empty)" : typeof v === "object" ? JSON.stringify(v) : String(v));
/** Differences between two identities as readable lines ("model: s2-pro → s2.1-pro-free"). createdAt is ignored. Pure. */
export function diffVoice(saved, current) {
  const keys = [...new Set([...Object.keys(saved || {}), ...Object.keys(current || {})])].filter((k) => k !== "createdAt");
  return keys.filter((k) => JSON.stringify(saved?.[k] ?? null) !== JSON.stringify(current?.[k] ?? null)).map((k) => `${k}: ${show(saved?.[k])} → ${show(current?.[k])}`);
}

/**
 * Before a run. state: "new" (nothing recorded, or no audio from it exists any more) · "same" · "differs" (audio exists that was made with other settings).
 * `diffs` is filled for "differs"; `saved` is the recorded identity.
 */
export function checkVoiceLock({ ttsDir, providerId, settings, pieces }) {
  const saved = readVoiceLock(ttsDir);
  const current = voiceIdentity(providerId, settings);
  if (!saved) return { state: "new", saved: null, current, diffs: [] };
  const diffs = diffVoice(saved, current);
  if (!diffs.length) return { state: "same", saved, current, diffs };
  const hasAudio = findTtsAudio(pieces, ttsDir).found.size > 0;
  return { state: hasAudio ? "differs" : "new", saved, current, diffs: hasAudio ? diffs : [] };
}

/** Settings that bring the recorded voice back: { providerId, patch }. */
export function restoreVoice(saved) {
  const p = TTS_PROVIDERS[saved?.provider];
  if (!p) return null;
  return { providerId: saved.provider, patch: { ...p.restore(saved), ttsProvider: saved.provider } };
}

/** Moves ALL existing audio of the pieces to tts/_stale/ (the new voice will make them again). Returns the ids moved. */
export function staleAllAudio(pieces, ttsDir) {
  const moved = [];
  const stale = path.join(ttsDir, "_stale");
  for (const p of pieces.filter((x) => x.type === "ur")) {
    for (const ext of AUDIO_EXTS) {
      const a = path.join(ttsDir, p.ttsId + ext);
      if (!fs.existsSync(a)) continue;
      fs.mkdirSync(stale, { recursive: true });
      const dest = path.join(stale, p.ttsId + ext);
      if (fs.existsSync(dest)) fs.unlinkSync(dest); // a rename over an existing file fails on Windows
      fs.renameSync(a, dest);
      moved.push(p.ttsId);
    }
  }
  return moved;
}
