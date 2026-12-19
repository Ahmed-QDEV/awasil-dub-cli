// settings.js — persisted user settings (settings.json beside the tool), merged over defaults.
import fs from "node:fs";
import { setTarget } from "./pipeline/languages.js";
import config, { SETTINGS_VERSION, OLD_MODEL_DEFAULTS, OLD_TEMPO_CAP_DEFAULT, DEFAULT_WHISPER_MODEL, REMOVED_MODELS, SMALLEST_MODEL } from "./config.js";
import { textStore } from "./utils/secretStore.js";
import { VaultError } from "./utils/vault.js";

// v1.5.4 — the text settings are split in two lists and every text default must be in exactly one of them (a test enforces it, so a new setting forces a decision):
//   PRIVATE_TEXT: text the person typed or pasted (identifiers, addresses, regions, folders and files, own phrases): kept encrypted, never in settings.json.
//   PLAIN_TEXT:   values chosen from a fixed list, and the commits the tool pinned itself: kept in settings.json as before.
export const PRIVATE_TEXT = Object.freeze([
  "vocabulary", "keepPhrases", "ollamaUrl", "elevenlabsVoiceId", "fishBaseUrl", "fishLocalDir", "fishReferenceId", "azureRegion", "voiceRefFile", "voiceProfile",
  "seedVcDir", "seedVcRepo", "wav2lipDir", "wav2lipRepo", "latentSyncDir", "latentSyncRepo", "meanvcDir", "meanvcExe", "meanvcModel", "lipsyncBaseUrl", "heygenBaseUrl",
]);
export const PLAIN_TEXT = Object.freeze([
  "whisperModel", "detectModel", "analysisClean", "targetLang", "targetEngine", "dubLang", "ignoreLang", "lastResult", "voiceCheck", "mixStyle", "ttsVoice", "ttsRate",
  "blockSplitModel", "claudeModel", "deepseekModel", "kimiModel", "ollamaModel", "elevenlabsModel", "fishModel", "azureVoice", "azureRate", "voiceConvert", "seedVcCommit",
  "wav2lipCommit", "latentSyncCommit", "wav2lipQuality", "wav2lipEnhance", "voiceEngine", "meanvcBackend", "lipsyncProvider", "lipsyncModel", "spinner",
]);
const isPrivate = (k) => PRIVATE_TEXT.includes(k);

/** v1.5.4: a copy of the settings that is safe to write into a file an assistant or a log can read: every private text value is replaced by a mark. Pure. */
export function redactSettings(all, defaults = config.defaults) {
  return Object.fromEntries(Object.entries(all || {}).map(([k, v]) => [k, isPrivate(k) && typeof v === "string" && v !== "" && v !== defaults[k] ? "(set — kept encrypted)" : v]));
}

/** { plain, priv } — the private text values (those that differ from the default) are separated from the rest. Pure. */
export function splitSettings(all, defaults = config.defaults) {
  const plain = {};
  const priv = {};
  for (const [k, v] of Object.entries(all || {})) {
    if (!isPrivate(k)) plain[k] = v;
    else if (typeof v === "string" && v !== defaults[k]) priv[k] = v;
  }
  return { plain, priv };
}

function readTexts() {
  try {
    return textStore().read().texts || {};
  } catch (e) {
    if (e instanceof VaultError) return {}; // an unopenable store is kept aside by the next write; the defaults apply until the values are entered again
    throw e;
  }
}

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

/** Writes the settings: the private text values go (encrypted) to the text store, everything else to settings.json. */
function writeSettings(all) {
  const { plain, priv } = splitSettings(all);
  try {
    const store = textStore();
    let current = null;
    try { current = store.read().texts || {}; } catch { /* unopenable → written fresh below (the old one is moved aside by the store) */ }
    if (JSON.stringify(current) !== JSON.stringify(priv) && (current !== null || Object.keys(priv).length)) store.write({ texts: priv });
  } catch (e) {
    // the values could not be stored encrypted: they must not end up as readable text, so say so instead of saving them
    throw new Error(`The private settings could not be saved safely (${e.message}).`);
  }
  fs.writeFileSync(config.settingsFile, JSON.stringify(plain, null, 2), "utf8");
}

export function getSettings() {
  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(config.settingsFile, "utf8"));
  } catch {
    /* first run or unreadable → defaults */
  }
  const texts = readTexts();
  // text values an older version saved as readable text in settings.json → into the encrypted store, checked by reading them back, then removed from settings.json
  if (saved && Object.keys(saved).some(isPrivate)) {
    const { priv } = splitSettings(saved);
    const moved = { ...priv, ...texts };
    try {
      const store = textStore();
      if (Object.keys(priv).length) {
        store.write({ texts: moved });
        const back = store.read().texts || {};
        if (!Object.keys(priv).every((k) => back[k] === moved[k])) throw new Error("not stored");
      }
      Object.assign(texts, moved);
      saved = Object.fromEntries(Object.entries(saved).filter(([k]) => !isPrivate(k)));
      fs.writeFileSync(config.settingsFile, JSON.stringify(saved, null, 2), "utf8");
    } catch {
      /* the values stay where they were (still used) and the move is tried again next time */
    }
  }
  const { settings, changed } = migrateSettings(saved);
  const merged = { ...config.defaults, ...settings, ...texts };
  if (saved && changed) {
    try { writeSettings(merged); } catch { /* read-only folder: the migration simply runs again next time */ }
  }
  setTarget(merged.targetLang); // every reader of the settings sees the same target language (Urdu unless changed)
  return merged;
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  writeSettings(next);
  return next;
}
