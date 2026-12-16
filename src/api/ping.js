// ping.js — v1.3.0. A LIVE check of an API service: is the key accepted, are the chosen model / voice / region real? Used by Settings → Check everything and by the
// automatic mode ("Do everything automatically"), which only runs when every service it needs answers "ok".
//
// Only calls that cost nothing are used (listing models or voices, reading one voice, asking Azure for a token). Nothing is generated, nothing is billed.
// A check returns { status, text, fix }:
//   "ok"          the service answered and accepted the key and the choices (model / voice / region) made in Settings
//   "bad"         it answered "no", or could not be reached
//   "unverified"  the key is saved but this service has no free call that proves it — never good enough for the automatic mode
//   "missing"     nothing saved yet (a key, a voice, a region …)
//   "todo"        a local model has to be downloaded first (the automatic mode does it)
// Every function takes `request` and `getKeyFn` so tests run without the network. The key is never part of any text returned.
import { request as httpRequest } from "./http.js";
import { getKey as realGetKey } from "./keys.js";
import { TRANSLATE_PROVIDERS } from "./aiProviders.js";
import { TTS_PROVIDERS, FISH_MODELS, isFishCloud } from "./ttsProviders.js";
import { LIPSYNC_PROVIDERS } from "./lipsyncProviders.js";
import { listFishVoices } from "./fishVoices.js";

/** A quick call: one try after the first, 20 s each — a check must not hang for minutes when the service is down. */
const realRequest = (url, o = {}) => httpRequest(url, { retries: 1, timeoutMs: 20_000, ...o });
const ok = (text) => ({ status: "ok", text, fix: "" });
const bad = (text, fix) => ({ status: "bad", text, fix });
const unverified = (text, fix) => ({ status: "unverified", text, fix });
const missing = (text, fix) => ({ status: "missing", text, fix });
/** "todo": everything is right except a local model that is not on this computer yet — the automatic mode downloads it (`auto` says how). */
const todo = (text, fix, auto) => ({ status: "todo", text, fix, auto });
const trim = (u) => String(u || "").replace(/\/+$/, "");

/** An error thrown by http.js → a "bad" result that says what to do. Pure. */
export function failFromError(e, label) {
  const code = e?.code;
  const status = e?.status;
  if (code === "API_AUTH" || status === 401 || status === 403) {
    return bad(`${label} did not accept the key (${status || "refused"}).`, `Open Settings → API keys and enter the ${label} key again — a restricted key may lack the permission to read; a full key works.`);
  }
  if (status === 404) return bad(`${label}: not found (404).`, "Check the model / voice / address in Settings → API.");
  if (code === "API_UNAVAILABLE") return bad(`${label} could not be reached.`, "Check the internet connection (or the address in Settings) and check again.");
  return bad(`${label}: ${String(e?.message || e).slice(0, 160)}`, "Check the settings of this service and check again.");
}

const jsonOf = (r) => {
  try { return JSON.parse(r.text()); } catch { return null; }
};
/** The model ids in a "list models" reply of the OpenAI-style shape { data:[{id}] }. Pure. */
export const modelIds = (j) => (Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : []).map((m) => String(m?.id ?? m?.name ?? "")).filter(Boolean);

// --------------------------------------------------------------------------------------------- translation
/** @param {string} id translation provider id (claude | deepseek | kimi | ollama) */
export async function pingTranslate(id, s, { request = realRequest, getKeyFn = realGetKey } = {}) {
  const p = TRANSLATE_PROVIDERS[id];
  if (!p) return missing("No translation service is chosen.", "Choose one in Settings → API.");
  const label = p.label;
  if (id === "ollama") {
    const base = trim(s.ollamaUrl || "http://localhost:11434");
    try {
      const j = jsonOf(await request(`${base}/api/tags`, { method: "GET", label: "Ollama" }));
      const names = (j?.models || []).map((m) => String(m.name || m.model || ""));
      const want = String(s.ollamaModel || "");
      if (!want) return missing("No Ollama model is chosen.", "Choose one in Settings → API.");
      if (names.some((n) => n === want || n.startsWith(`${want}:`))) return ok(`${label}: running, model "${want}" is installed.`);
      return todo(`${label} is running, but the model "${want}" is not downloaded yet.`, `Download it:\n  ollama pull ${want}`, { kind: "ollama-pull", model: want });
    } catch (e) {
      return bad(`${label} did not answer at ${base}.`, "Start Ollama (open the Ollama app), then check again.");
    }
  }
  const key = getKeyFn(p.keyName);
  if (!key) return missing(`${label}: no API key is saved.`, "Add it in Settings → API keys.");
  try {
    if (id === "claude") {
      const model = s.claudeModel;
      await request(`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, { method: "GET", headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, label });
      return ok(`${label}: key accepted, model "${model}" exists.`);
    }
    const [url, model] = id === "deepseek" ? ["https://api.deepseek.com/models", s.deepseekModel] : ["https://api.moonshot.cn/v1/models", s.kimiModel];
    const ids = modelIds(jsonOf(await request(url, { method: "GET", headers: { Authorization: `Bearer ${key}` }, label })));
    if (ids.length && !ids.includes(model)) return bad(`${label}: key accepted, but the model "${model}" is not offered.`, `Choose one of: ${ids.slice(0, 6).join(", ")} (Settings → API).`);
    return ok(`${label}: key accepted${ids.length ? `, model "${model}" is offered` : ""}.`);
  } catch (e) {
    if (id === "claude" && e?.status === 404) return bad(`${label}: key accepted, but the model "${s.claudeModel}" does not exist.`, "Choose a model that exists (Settings → API).");
    return failFromError(e, label);
  }
}

// --------------------------------------------------------------------------------------------- voice (text to speech)
/** @param {string} id voice provider id (elevenlabs | fishaudio | azure) */
export async function pingTts(id, s, { request = realRequest, getKeyFn = realGetKey } = {}) {
  const p = TTS_PROVIDERS[id];
  if (!p) return missing("No voice service is chosen.", "Choose one in Settings → API.");
  const label = p.label;
  const key = getKeyFn(p.keyName);
  if (!key && !p.keyOptional?.(s)) return missing(`${label}: no API key is saved.`, "Add it in Settings → API keys.");
  try {
    p.check(s); // the same rules the real run applies (model name, voice id, region)
  } catch (e) {
    return missing(`${label}: ${e.message}`, "Fix it in Settings → API.");
  }
  try {
    if (id === "elevenlabs") {
      if (!s.elevenlabsVoiceChosen) return missing("ElevenLabs: no voice has been chosen yet (the built-in one is only a placeholder).", "Choose or clone a voice once: step 3 → API → ElevenLabs.");
      const headers = { "xi-api-key": key };
      await request(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(s.elevenlabsVoiceId)}`, { method: "GET", headers, label });
      let ids = [];
      try {
        const list = jsonOf(await request("https://api.elevenlabs.io/v1/models", { method: "GET", headers, label })); // an array of { model_id, name, … }
        ids = (Array.isArray(list) ? list : []).map((m) => String(m?.model_id || "")).filter(Boolean);
      } catch { /* the model list needs a permission some restricted keys lack — the voice itself was verified above */ }
      if (ids.length && !ids.includes(s.elevenlabsModel)) return bad(`ElevenLabs: the model "${s.elevenlabsModel}" is not offered to this account.`, `Choose one of: ${ids.slice(0, 6).join(", ")} (Settings → API).`);
      return ok(`ElevenLabs: key accepted, voice "${s.elevenlabsVoiceId}" exists.`);
    }
    if (id === "fishaudio") {
      const base = trim(s.fishBaseUrl || "https://api.fish.audio");
      if (!isFishCloud(s.fishBaseUrl)) {
        await request(`${base}/v1/health`, { method: "GET", label: "Fish Audio (local server)" });
        return ok(`Fish Audio: the local server at ${base} answers.`);
      }
      if (!FISH_MODELS.includes(s.fishModel)) return bad(`Fish Audio: unknown model "${s.fishModel}".`, `Choose one of: ${FISH_MODELS.join(", ")}.`);
      await listFishVoices({ key, baseUrl: base, request, self: true, pageSize: 1 });
      try {
        await request(`${base}/model/${encodeURIComponent(String(s.fishReferenceId).trim())}`, { method: "GET", headers: { Authorization: `Bearer ${key}` }, label });
      } catch (e) {
        if (e?.status === 404) return bad(`Fish Audio: the voice id "${s.fishReferenceId}" was not found.`, "Copy the id of your voice again (Settings → API).");
        if (e?.code === "API_AUTH") return failFromError(e, label);
        return unverified(`Fish Audio: key accepted, but the voice id could not be verified (${String(e?.message || e).slice(0, 80)}).`, "Check again later, or make one test sentence by hand in step 3.");
      }
      return ok(`Fish Audio: key accepted, voice "${s.fishReferenceId}" exists.`);
    }
    if (id === "azure") {
      await request(`https://${encodeURIComponent(s.azureRegion)}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, { method: "POST", headers: { "Ocp-Apim-Subscription-Key": key, "Content-Length": "0" }, label });
      return ok(`Azure Speech: key accepted in region ${s.azureRegion}.`);
    }
  } catch (e) {
    return failFromError(e, label);
  }
  return unverified(`${label}: no free check exists for this service.`, "Make one test sentence in step 3.");
}

// --------------------------------------------------------------------------------------------- lip-sync service
/** @param {string} id lip-sync provider id (syncso | heygen) */
export async function pingLipsync(id, s, { request = realRequest, getKeyFn = realGetKey } = {}) {
  const p = LIPSYNC_PROVIDERS[id];
  if (!p || !p.api) return missing("No lip-sync service with an API is chosen.", "Choose one in the lip-sync menu.");
  const label = p.label;
  const key = getKeyFn(p.keyName);
  if (!key) return missing(`${label}: no API key is saved.`, "Add it in Settings → API keys.");
  try {
    if (id === "syncso") {
      const models = await p.listModels({ key, settings: s });
      if (models.length && s.lipsyncModel && !models.some((m) => m.id === s.lipsyncModel || m.name === s.lipsyncModel)) {
        return bad(`${label}: key accepted, but the model "${s.lipsyncModel}" is not offered.`, `Choose one of: ${models.slice(0, 6).map((m) => m.name).join(", ")} (lip-sync menu).`);
      }
      return ok(`${label}: key accepted${models.length ? `, ${models.length} models offered` : ""}.`);
    }
    if (id === "heygen") {
      const base = trim(s.heygenBaseUrl || "https://api.heygen.com");
      try {
        await request(`${base}/v3/lipsyncs?limit=1`, { method: "GET", headers: { "X-Api-Key": key }, label });
        return ok(`${label}: key accepted.`);
      } catch (e) {
        if (e?.code === "API_AUTH") return failFromError(e, label);
        return unverified(`${label}: the key is saved, but HeyGen has no free call that proves it works.`, "The automatic mode does not use it. Lip-sync it from the lip-sync menu (it asks before sending anything).");
      }
    }
  } catch (e) {
    return failFromError(e, label);
  }
  return unverified(`${label}: no free check exists for this service.`, "Use it from the lip-sync menu.");
}
