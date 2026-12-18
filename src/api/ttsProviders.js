// ttsProviders.js — optional automatic Urdu speech. Each provider turns ONE text into ONE audio file.
// Nothing here runs unless you choose it in step 3; the manual route always stays available.
import { request } from "./http.js";
import { AppError } from "../utils/AppError.js";
import { assertNotOpenAi } from "./keys.js";

const xmlEscape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

function assertAudio(res, label) {
  const type = res.headers.get("content-type") || "";
  if (/json|text\//i.test(type) || res.buffer.length < 800) {
    throw new AppError(`${label}: the reply is not audio (${res.buffer.slice(0, 200).toString("utf8").replace(/\s+/g, " ")})`, "API_BAD_REPLY");
  }
  return res.buffer;
}

/** Model names the Fish Audio API documents. Anything else falls back to the paid s2.1-pro on their side. */
import { voiceFor } from "../pipeline/targets.js";
export const FISH_MODELS = ["s2.1-pro-free", "s2.1-pro", "s2-pro", "s1"];
export const isFishCloud = (url) => !url || /^https?:\/\/api\.fish\.audio\/?$/i.test(String(url).trim());

// ------------------------------------------------------------------------------------------
// Batch v0.9.0: ONE VOICE FOR EVERY SENTENCE. Every request of a run carries the SAME voice id and the SAME explicit parameters (nothing left to a server default
// that could change), and never an inline reference audio (the `references` field would create a throw-away voice per request). What is sent is also what
// tts/_voice.json records (see voiceLock.js), so a later run with other settings is caught before it makes sentences with a different voice.
// ------------------------------------------------------------------------------------------
export const FISH_FORMAT = "mp3";
export const FISH_BITRATE = 128;
/** Fish Audio's documented defaults, sent EXPLICITLY on the cloud so a change of their defaults cannot change the voice between two runs. */
export const FISH_CLOUD_PARAMS = Object.freeze({ temperature: 0.7, top_p: 0.7, latency: "balanced", prosody: { speed: 1, volume: 0 } });
export const ELEVEN_OUTPUT_FORMAT = "mp3_44100_128";
/** ElevenLabs documents `seed` as best-effort determinism (no guarantee). The same number on every request. */
export const ELEVEN_SEED = 1234;
export const AZURE_OUTPUT_FORMAT = "audio-24khz-96kbitrate-mono-mp3";

/**
 * Fish Audio voice-model ids: their docs show 32 hex characters (e.g. 9a9cf477…) but state no format rule — so this only WARNS, it never rejects.
 * @returns {{ok:boolean, warn:string|null}} ok=false only for an empty value
 */
export function checkFishReferenceId(id) {
  const v = String(id ?? "").trim();
  if (!v) return { ok: false, warn: null };
  if (/^[0-9a-f]{32}$/i.test(v)) return { ok: true, warn: null };
  return { ok: true, warn: "That does not look like a Fish Audio voice id (they usually are 32 letters/digits such as 9a9cf47702da476aa4629e2506d4a857, copied from the voice's page — not a name or a description)." };
}

/** The JSON body of one Fish Audio request. Pure; no `references` field, ever. */
export function fishBody(text, s) {
  const body = { text, format: FISH_FORMAT, mp3_bitrate: FISH_BITRATE };
  if (s.fishReferenceId) body.reference_id = String(s.fishReferenceId).trim();
  if (isFishCloud(s.fishBaseUrl)) Object.assign(body, FISH_CLOUD_PARAMS);
  return body;
}

export const TTS_PROVIDERS = {
  elevenlabs: {
    label: "ElevenLabs",
    note: "Urdu works with the Eleven v3 model only (v2/Flash do not support Urdu). Paid plan needed for API use.",
    keyName: "elevenlabs",
    // Batch v0.9.0: checked BEFORE the first request (generateItems), identity = what tts/_voice.json records, restore = how to go back to it
    check(s) {
      assertNotOpenAi(s.elevenlabsModel);
      if (!s.elevenlabsVoiceId) throw new AppError("Set an ElevenLabs voice id in Settings → API.", "API_CONFIG");
    },
    identity: (s) => ({ provider: "elevenlabs", model: s.elevenlabsModel, voiceId: s.elevenlabsVoiceId, format: ELEVEN_OUTPUT_FORMAT, seed: ELEVEN_SEED }),
    voiceLabel: (s) => `Voice: ${s.elevenlabsVoiceId || "(none)"} · model: ${s.elevenlabsModel}`,
    restore: (id) => ({ elevenlabsModel: id.model, elevenlabsVoiceId: id.voiceId }),
    async synth(text, s, key) {
      this.check(s);
      const res = await request(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(s.elevenlabsVoiceId)}?output_format=${ELEVEN_OUTPUT_FORMAT}`, {
        headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: s.elevenlabsModel, seed: ELEVEN_SEED }),
        label: "ElevenLabs",
      });
      return assertAudio(res, "ElevenLabs");
    },
  },
  fishaudio: {
    label: "Fish Audio",
    note: "Free model s2.1-pro-free (every developer; free tier credits) — or a local/self-hosted Fish server (set its address in Settings → API). Check its Urdu quality on one piece first.",
    keyName: "fishaudio",
    // Batch v0.8.0: a local server needs no key
    keyOptional: (s) => !isFishCloud(s.fishBaseUrl),
    check(s) {
      assertNotOpenAi(s.fishModel);
      // Batch v0.8.0: the server silently falls back to the PAID s2.1-pro for any model name it does not know — never send a typo.
      if (isFishCloud(s.fishBaseUrl) && !FISH_MODELS.includes(s.fishModel)) {
        throw new AppError(`Unknown Fish Audio model "${s.fishModel}". The server would fall back to the PAID model s2.1-pro. Choose one of: ${FISH_MODELS.join(", ")} (Settings → API).`, "API_CONFIG");
      }
      // Batch v0.9.0: without a voice id the cloud may use a different voice for every sentence. Refused BEFORE anything is sent. A local server may run without one.
      if (isFishCloud(s.fishBaseUrl) && !String(s.fishReferenceId || "").trim()) {
        throw new AppError("No Fish Audio voice id is set. Without one the server can use a different voice for each sentence, so the dub would sound like several people. Copy the id of your cloned voice (the voice's page in your Fish Audio dashboard) into Settings → API → “Fish Audio voice id”.", "API_CONFIG");
      }
    },
    identity: (s) => ({
      provider: "fishaudio", model: s.fishModel, referenceId: String(s.fishReferenceId || "").trim(),
      baseUrl: String(s.fishBaseUrl || "https://api.fish.audio").replace(/\/+$/, ""), format: FISH_FORMAT, bitrate: FISH_BITRATE,
      params: isFishCloud(s.fishBaseUrl) ? FISH_CLOUD_PARAMS : null,
    }),
    voiceLabel: (s) => `Voice: ${String(s.fishReferenceId || "").trim() || "(the local server's default)"} · model: ${s.fishModel}`,
    restore: (id) => ({ fishModel: id.model, fishReferenceId: id.referenceId, fishBaseUrl: id.baseUrl }),
    async synth(text, s, key) {
      this.check(s);
      const headers = { "Content-Type": "application/json", model: s.fishModel };
      if (key) headers.Authorization = `Bearer ${key}`;
      const res = await request(`${String(s.fishBaseUrl || "https://api.fish.audio").replace(/\/+$/, "")}/v1/tts`, { headers, body: JSON.stringify(fishBody(text, s)), label: "Fish Audio" });
      return assertAudio(res, "Fish Audio");
    },
  },
  azure: {
    label: "Azure Speech",
    note: "Neural voices ur-PK-AsadNeural / ur-PK-UzmaNeural (and ur-IN-*). Needs a key and the region of your Speech resource.",
    keyName: "azure",
    check(s) {
      if (!s.azureRegion) throw new AppError("Set your Azure Speech region (e.g. westeurope) in Settings → API.", "API_CONFIG");
      if (!voiceFor(s.targetLang, s.azureVoice)) throw new AppError("No Azure voice is known for this target language. Choose the language again in Settings (Step 2) so the tool can ask Azure for a voice.", "API_CONFIG");
    },
    identity: (s) => ({ provider: "azure", voice: voiceFor(s.targetLang, s.azureVoice), rate: s.azureRate, region: s.azureRegion, format: AZURE_OUTPUT_FORMAT }),
    voiceLabel: (s) => `Voice: ${voiceFor(s.targetLang, s.azureVoice)} · rate ${s.azureRate} · region ${s.azureRegion || "(none)"}`,
    restore: (id) => ({ azureVoice: id.voice, azureRate: id.rate, azureRegion: id.region }),
    async synth(text, s, key) {
      this.check(s);
      const azVoice = voiceFor(s.targetLang, s.azureVoice);
      const lang = azVoice.slice(0, 5);
      const ssml = `<speak version="1.0" xml:lang="${lang}"><voice name="${xmlEscape(azVoice)}"><prosody rate="${xmlEscape(s.azureRate)}">${xmlEscape(text)}</prosody></voice></speak>`;
      const res = await request(`https://${encodeURIComponent(s.azureRegion)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        headers: {
          "Ocp-Apim-Subscription-Key": key,
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": AZURE_OUTPUT_FORMAT,
          "User-Agent": "awasil-dub-cli",
        },
        body: ssml,
        label: "Azure Speech",
      });
      return assertAudio(res, "Azure Speech");
    },
  },
};
