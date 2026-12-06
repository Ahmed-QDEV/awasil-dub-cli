// keys.js — API keys.
//  • Environment variables win (ELEVENLABS_API_KEY, FISH_API_KEY, AZURE_SPEECH_KEY, ANTHROPIC_API_KEY, …).
//  • Otherwise the common Awasil settings file (~/.awasil-cli-settings.json → "apiKeys"), so keys saved there
//    (claude / deepseek / kimi …) are shared. Only "apiKeys" is touched; everything else in that file is preserved.
//    Stored in plain text (chmod 600 where supported).
//  • OpenAI / ChatGPT is blocked everywhere.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const keysPath = () => process.env.AWASIL_SETTINGS_PATH || path.join(os.homedir(), ".awasil-cli-settings.json");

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

export function getKey(name) {
  assertNotOpenAi(name);
  for (const e of ENV_NAMES[name] || []) if (process.env[e]) return process.env[e].trim();
  const k = readAll().apiKeys?.[name];
  return typeof k === "string" && k.trim() ? k.trim() : null;
}
export const hasKey = (name) => Boolean(getKey(name));

export function setKey(name, value) {
  assertNotOpenAi(name);
  if (!KEY_PROVIDERS.includes(name)) throw new Error(`Unknown provider "${name}".`);
  const v = String(value || "").trim();
  if (v.length < 8 || /\s/.test(v)) throw new Error("That doesn't look like a valid API key (at least 8 characters, no spaces).");
  const all = readAll();
  all.apiKeys = { ...(all.apiKeys || {}), [name]: v };
  fs.writeFileSync(keysPath(), JSON.stringify(all, null, 2), "utf8");
  try {
    fs.chmodSync(keysPath(), 0o600);
  } catch {
    /* Windows */
  }
}

export const maskKey = (k) => (k ? `${k.slice(0, 3)}…${k.slice(-3)}` : "(none)");
