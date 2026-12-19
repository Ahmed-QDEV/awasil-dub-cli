// keys.js — API keys.
//  • Environment variables win (ELEVENLABS_API_KEY, FISH_API_KEY, AZURE_SPEECH_KEY, ANTHROPIC_API_KEY, …).
//  • Otherwise the keys are kept ENCRYPTED (utils/vault.js: AES-256-GCM; on Windows the key is protected by the Windows account). They are shared by every copy of the tool and
//    live outside the tool's folder, so updating or re-extracting the tool never touches them.
//  • v1.5.4: keys an older version saved as readable text in the shared settings file (~/.awasil-cli-settings.json → "apiKeys") are moved into the encrypted store the first time
//    they are seen, checked by reading them back, and only then removed from that file (everything else in it is preserved).
//  • OpenAI / ChatGPT is blocked everywhere.
import fs from "node:fs";
import { keysPath, keyStore } from "../utils/secretStore.js";
import { VaultError } from "../utils/vault.js";

export { keysPath };

const ENV_NAMES = {
  elevenlabs: ["ELEVENLABS_API_KEY"],
  fishaudio: ["FISH_API_KEY", "FISH_AUDIO_API_KEY"],
  azure: ["AZURE_SPEECH_KEY"],
  syncso: ["SYNC_API_KEY"], // Batch v0.11.0: Sync Labs (lip-sync API)
  heygen: ["HEYGEN_API_KEY"], // Batch v0.11.0: HeyGen (lip-sync API)
  claude: ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  kimi: ["KIMI_API_KEY", "MOONSHOT_API_KEY"],
};
export const KEY_PROVIDERS = Object.keys(ENV_NAMES);

export class BlockedProviderError extends Error {}
const BLOCKED = [/openai/i, /chatgpt/i, /\bgpt\b/i, /\bgpt-?\d/i, /chatgpt\.com/i];
/** Throws if any given provider / model / URL string points at OpenAI/ChatGPT. */
export function assertNotOpenAi(...values) {
  for (const v of values) {
    if (BLOCKED.some((re) => re.test(String(v ?? "")))) throw new BlockedProviderError("Refused: ChatGPT/OpenAI models are blocked in this system");
  }
}

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(keysPath(), "utf8"));
  } catch {
    return {};
  }
}

/** Moves keys that an older version saved as readable text into the encrypted store. Never loses a key: the plain copy is removed only after the stored copy was read back. */
function migrateLegacy() {
  const all = readAll();
  const legacy = all.apiKeys;
  if (!legacy || typeof legacy !== "object") return;
  const names = Object.keys(legacy).filter((n) => typeof legacy[n] === "string" && legacy[n].trim());
  const store = keyStore();
  try {
    const current = store.read();
    const keys = { ...(current.keys || {}) };
    for (const n of names) keys[n] ||= legacy[n].trim();
    if (names.length) {
      store.write({ ...current, keys });
      const back = store.read().keys || {};
      if (!names.every((n) => back[n])) return;
    }
    delete all.apiKeys;
    fs.writeFileSync(keysPath(), JSON.stringify(all, null, 2), "utf8");
  } catch {
    /* the store cannot be opened or written: the readable copy stays where it is and keeps working */
  }
}

function storedKeys() {
  try {
    return keyStore().read().keys || {};
  } catch (e) {
    if (e instanceof VaultError) return {};
    throw e;
  }
}

export function getKey(name) {
  assertNotOpenAi(name);
  for (const e of ENV_NAMES[name] || []) if (process.env[e]) return process.env[e].trim();
  migrateLegacy();
  const k = storedKeys()[name] ?? readAll().apiKeys?.[name];
  return typeof k === "string" && k.trim() ? k.trim() : null;
}
export const hasKey = (name) => Boolean(getKey(name));

export function setKey(name, value) {
  assertNotOpenAi(name);
  if (!KEY_PROVIDERS.includes(name)) throw new Error(`Unknown provider "${name}".`);
  const v = String(value || "").trim();
  if (v.length < 8 || /\s/.test(v)) throw new Error("That doesn't look like a valid API key (at least 8 characters, no spaces).");
  migrateLegacy();
  const store = keyStore();
  try {
    store.write({ ...store.read(), keys: { ...(storedKeys()), [name]: v } });
  } catch (e) {
    if (e instanceof VaultError) { // an unopenable store was moved aside by write(); a second try starts a fresh one
      store.write({ keys: { [name]: v } });
    } else throw e;
  }
}

/** One line for the screen after a key was saved. */
export const protectionNote = () => {
  try { return keyStore().method() === "windows-account" ? "encrypted — the key is protected by your Windows account" : "encrypted"; } catch { return "encrypted"; }
};

export const maskKey = (k) => (k ? `${k.slice(0, 3)}…${k.slice(-3)}` : "(none)");
