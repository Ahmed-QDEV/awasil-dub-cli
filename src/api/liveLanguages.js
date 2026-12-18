// liveLanguages.js — v1.5.3: asks a voice service which languages a model speaks, so the picker shows the service's own list instead of a documented one.
//   ElevenLabs: GET https://api.elevenlabs.io/v1/models (header xi-api-key) → [{ model_id, languages:[{ language_id, name }] }]
//   Azure:      GET https://<region>.tts.speech.microsoft.com/cognitiveservices/voices/list (header Ocp-Apim-Subscription-Key) → [{ ShortName, Locale }]
//   Fish Audio: no list endpoint is known — the documented list is used.
// Written from the public API descriptions and NOT run against the real services yet. A failure is never fatal: the caller falls back to the documented list and says why.
import { request as realRequest } from "./http.js";
import { parseElevenModels, parseAzureVoices } from "../pipeline/voiceCatalog.js";

const json = (res, label) => {
  try { return JSON.parse(res.text()); } catch { throw new Error(`${label} answered, but the list could not be read.`); }
};

/**
 * @param {{provider:string, model:string, key?:string, region?:string, request?:Function}} o
 * @returns {Promise<{codes:string[], voices?:Map<string,string[]>}|null>} null = this provider has no list to ask for
 * @throws Error with a readable message (no key inside it)
 */
export async function liveLanguages({ provider, model, key, region, request = realRequest }) {
  if (provider === "elevenlabs") {
    if (!key) throw new Error("No ElevenLabs key saved yet.");
    const res = await request("https://api.elevenlabs.io/v1/models", { method: "GET", headers: { "xi-api-key": key }, label: "ElevenLabs (model list)", retries: 1, timeoutMs: 20_000 });
    const map = parseElevenModels(json(res, "ElevenLabs"));
    const codes = map.get(model);
    if (!codes) throw new Error(`ElevenLabs does not list a model called ${model}.`);
    return { codes };
  }
  if (provider === "azure") {
    if (!key) throw new Error("No Azure Speech key saved yet.");
    if (!region) throw new Error("No Azure Speech region saved yet.");
    const res = await request(`https://${encodeURIComponent(region)}.tts.speech.microsoft.com/cognitiveservices/voices/list`, {
      method: "GET", headers: { "Ocp-Apim-Subscription-Key": key }, label: "Azure Speech (voice list)", retries: 1, timeoutMs: 20_000,
    });
    const { codes, voices } = parseAzureVoices(json(res, "Azure Speech"));
    if (!codes.length) throw new Error("Azure Speech returned no voices.");
    return { codes, voices };
  }
  return null;
}
