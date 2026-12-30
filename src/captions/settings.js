// Captions settings. v0.15.0: inside Awasil Dub CLI they live in the tool's own settings.json under "captionsTool", and the API keys are NOT stored there:
// they use the tool's shared key store (environment variables first, then the encrypted keys store of src/api/keys.js), so a key entered once works everywhere.
// (createSettingsStore — a stand-alone file — is kept for tests and for running the module alone.)
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_SETTINGS = {
  version: 1,
  provider: "anthropic", // AI provider: anthropic | deepseek | ollama
  providers: {
    anthropic: { apiKey: "", model: "claude-sonnet-5-5" },
    deepseek: { apiKey: "", model: "deepseek-chat" },
    ollama: { baseUrl: "http://localhost:11434", model: "llama3.1" },
  },
  llmMaxRetries: 3,
  // command "" = the tool finds whisper-ctranslate2 itself (same locator as steps 1–3); model = the tool-wide Whisper model (Settings → "Whisper model"), not stored here
  whisper: { command: "", model: "large-v3", device: "cpu", language: "ar" },
  captions: {
    // No direct look settings (size / shadow / colour / position…): they all live inside the chosen font entry.
    style: "highlight", // how the words appear (not a font setting)
    font: "system", // font entry id: system | amiri | file:<file name> | user:<name>
    frame: "original", // original | vertical
    safeMargin: 0.2, // no text inside this fraction of the left, right and bottom edges
    manualArabicShaping: false,
  },
  export: {
    outputDir: "Captions", // relative to the tool's folder (v0.15.0; was ./output)
    quality: "high", // high | fast
    clipsCount: 3,
    clipMin: 30,
    clipMax: 60,
    saveSrt: true,
    clipsVertical: true, // short clips are made 9:16
  },
  fontsDir: "", // empty = the fonts folder inside the tool
  themesDir: "", // empty = the themes folder inside the tool
  ffmpeg: "ffmpeg",
  ffprobe: "ffprobe",
};

export class SettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = "SettingsError";
  }
}

const isPlainObject = (v) => v && typeof v === "object" && !Array.isArray(v);

/** Deep merge: stored values win over the defaults, unknown keys are dropped. */
export function mergeSettings(defaults, stored) {
  const out = {};
  for (const key of Object.keys(defaults)) {
    const d = defaults[key];
    const s = stored?.[key];
    if (isPlainObject(d)) out[key] = mergeSettings(d, isPlainObject(s) ? s : {});
    else out[key] = s !== undefined && typeof s === typeof d ? s : d;
  }
  return out;
}

export function defaultSettingsPath(env = process.env, home = os.homedir()) {
  return env.AWASIL_CAPTIONS_SETTINGS || path.join(home, ".awasil-captions-settings.json");
}

/** Settings file of the tool's old name (before it was renamed Awasil Captions) */
export function legacySettingsPath(home = os.homedir()) {
  return path.join(home, ".ai-shorts-settings.json");
}

export function createSettingsStore({ filePath = defaultSettingsPath(), legacyPath } = {}) {
  return {
    path: filePath,
    async load() {
      let raw;
      try {
        raw = await fs.readFile(filePath, "utf8");
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
        // Batch 3: quiet migration from the old file name if it exists (saved under the new name on the first save).
        try {
          raw = legacyPath ? await fs.readFile(legacyPath, "utf8") : undefined;
        } catch {
          raw = undefined;
        }
        if (raw === undefined) return structuredClone(DEFAULT_SETTINGS);
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // No silent repair: tell the user clearly instead of overwriting their file.
        throw new SettingsError(`settings file is not valid JSON: ${filePath}`);
      }
      return mergeSettings(DEFAULT_SETTINGS, parsed);
    },
    async save(settings) {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(settings, null, 2), "utf8");
      await fs.rename(tmp, filePath);
      try {
        await fs.chmod(filePath, 0o600); // protects the keys on Linux/Mac (ignored on Windows)
      } catch {
        /* ignore */
      }
    },
  };
}

export function maskKey(key) {
  if (!key) return "—";
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}••••${key.slice(-3)}`;
}


/**
 * v0.15.0 — the store used inside Awasil Dub CLI. Everything is injected, so it is testable without touching disk:
 *   get()/save(patch)  the tool's settings.json (this tool's settings are the object under "captionsTool")
 *   getKey/setKey      the shared API-key store (provider names there: claude, deepseek)
 *   whisperModel()     the tool-wide Whisper model · binaries {ffmpeg, ffprobe} the tool-wide paths
 * load(): defaults ← stored ← shared keys (so a Claude / DeepSeek key entered anywhere is already here) · save(): keys go to the key store, never into settings.json.
 */
export const KEY_NAMES = { anthropic: "claude", deepseek: "deepseek" };
export function createIntegratedStore({ get, save, getKey, setKey, whisperModel, binaries = {}, filePath = "settings.json" }) {
  return {
    path: filePath,
    async load() {
      const merged = mergeSettings(DEFAULT_SETTINGS, get().captionsTool);
      merged.whisper.model = whisperModel() || merged.whisper.model;
      merged.ffmpeg = binaries.ffmpeg || merged.ffmpeg; // the same ffmpeg / ffprobe as steps 1–3 (FFMPEG_BIN / FFPROBE_BIN)
      merged.ffprobe = binaries.ffprobe || merged.ffprobe;
      for (const [provider, name] of Object.entries(KEY_NAMES)) merged.providers[provider].apiKey = getKey(name) || "";
      return merged;
    },
    async save(settings) {
      const copy = structuredClone(settings);
      for (const [provider, name] of Object.entries(KEY_NAMES)) {
        const key = copy.providers[provider].apiKey;
        if (key && key !== getKey(name)) {
          try { setKey(name, key); } catch (e) { throw new SettingsError(e.message); }
        }
        copy.providers[provider].apiKey = ""; // never stored in settings.json
      }
      delete copy.whisper.model; // tool-wide setting, not stored twice
      delete copy.ffmpeg; // from FFMPEG_BIN / FFPROBE_BIN, not stored here
      delete copy.ffprobe;
      save({ captionsTool: copy });
    },
  };
}
