// settings.js — persisted user settings (settings.json beside the tool), merged over defaults.
import fs from "node:fs";
import { setTarget } from "./pipeline/languages.js";
import config, { SETTINGS_VERSION, OLD_MODEL_DEFAULTS, OLD_TEMPO_CAP_DEFAULT, DEFAULT_WHISPER_MODEL, REMOVED_MODELS, SMALLEST_MODEL } from "./config.js";

/**
 * Batch v0.9.0: the defaults changed (medium/small → large-v3) but a settings.json written by v0.8.0 holds the OLD defaults as if the user had chosen them,
 * so the new defaults would never reach the user. A saved value that equals the old default EXACTLY is replaced; any other value is an explicit choice and stays.
 * Runs once per file (settingsVersion). Pure: returns { settings, changed }.
 */
export function migrateSettings(saved) {
  if (!saved || typeof saved !== "object") return { settings: {}, changed: false };
  const from = Number(saved.settingsVersion) || 0;
  if (from >= SETTINGS_VERSION) return { settings: saved, changed: false };
  const next = { ...saved, settingsVersion: SETTINGS_VERSION };
  if (from < 2) for (const [key, old] of Object.entries(OLD_MODEL_DEFAULTS)) if (next[key] === old) next[key] = DEFAULT_WHISPER_MODEL;
  // v0.14.0 (version 3): a cap saved as exactly 1.35 is the old default, not a choice → the new default 1.5 (any other value stays)
  if (from < 3 && next.tempoCap === OLD_TEMPO_CAP_DEFAULT) next.tempoCap = config.defaults.tempoCap;
  // v0.15.0 (version 4): the old minGapSec is replaced by the new pause settings (its saved value is dropped: 0.12 was only the default)
  if (from < 4) delete next.minGapSec;
  // v1.0.0 (version 5): models below "medium" are gone from the menus → a saved tiny/base/small becomes medium
  if (from < 5) for (const key of ["whisperModel", "detectModel", "blockSplitModel"]) if (REMOVED_MODELS.includes(next[key])) next[key] = SMALLEST_MODEL;
  // v1.3.0 (version 6): the face enhancement (GFPGAN) made human faces waxy → OFF; the lip-sync picture quality default is the highest. Only the OLD DEFAULTS ("high" / "high") are
  // replaced; anything else was an explicit choice and stays.
  if (from < 6) {
    if (next.wav2lipEnhance === "high") next.wav2lipEnhance = "off";
    if (next.wav2lipQuality === "high") next.wav2lipQuality = "maximum";
  }
  return { settings: next, changed: true };
}

export function getSettings() {
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(config.settingsFile, "utf8"));
  } catch {
    /* first run or unreadable → defaults */
  }
  const { settings, changed } = migrateSettings(saved);
  const merged = { ...config.defaults, ...settings };
  if (saved && changed) {
    try { fs.writeFileSync(config.settingsFile, JSON.stringify(merged, null, 2), "utf8"); } catch { /* read-only folder: the migration simply runs again next time */ }
  }
  setTarget(merged.targetLang); // every reader of the settings sees the same target language (Urdu unless changed)
  return merged;
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  fs.writeFileSync(config.settingsFile, JSON.stringify(next, null, 2), "utf8");
  return next;
}
