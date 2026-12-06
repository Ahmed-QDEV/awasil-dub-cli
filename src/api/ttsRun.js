// ttsRun.js — generates the missing Urdu audio files through a provider, politely:
// two at a time, retries inside http.js, never overwrites existing audio, stops at once on a bad key.
import fs from "node:fs";
import path from "node:path";
import { TTS_PROVIDERS } from "./ttsProviders.js";
import { getKey, assertNotOpenAi } from "./keys.js";
import { AppError } from "../utils/AppError.js";
import { mapLimit } from "../utils/ffmpeg.js";
import { findTtsAudio } from "../pipeline/ttsExport.js";

/** What a run would cost, before anything is sent. */
export function planTts(pieces, ttsDir, { only = null } = {}) {
  const { missing } = findTtsAudio(pieces, ttsDir);
  const todo = (only ? missing.slice(0, only) : missing).map((id) => pieces.find((p) => p.ttsId === id));
  return { todo, pieces: todo.length, characters: todo.reduce((a, p) => a + [...p.text].length, 0) };
}

/** Generic runner: items = [{ id, text, file }] — one provider call each, written to `file`. */
export async function generateItems({ items, providerId, settings, concurrency = 2, onProgress = () => {} }) {
  assertNotOpenAi(providerId);
  const provider = TTS_PROVIDERS[providerId];
  if (!provider) throw new AppError(`Unknown voice provider "${providerId}".`, "API_CONFIG");
  // Batch v0.9.0: ONE snapshot of the settings for the whole run (never re-read per sentence), and the provider's own checks BEFORE any request is made.
  const snapshot = Object.freeze({ ...settings });
  provider.check?.(snapshot);
  const key = getKey(provider.keyName) || "";
  if (!key && !provider.keyOptional?.(snapshot)) throw new AppError(`No API key for ${provider.label}. Add it in Settings → API.`, "API_AUTH");
  const failed = [];
  let done = 0;
  let fatal = null;
  await mapLimit(items, concurrency, async (it) => {
    if (fatal) return;
    try {
      const audio = await provider.synth(it.text, snapshot, key);
      fs.writeFileSync(`${it.file}.part`, audio);
      fs.renameSync(`${it.file}.part`, it.file);
    } catch (e) {
      if (e.code === "API_AUTH" || e.code === "API_CONFIG") fatal = e;
      else failed.push({ id: it.id, error: e.message });
    }
    onProgress(++done, items.length);
  });
  if (fatal) throw fatal;
  return { requested: items.length, generated: items.length - failed.length, failed };
}

export async function generateTts({ pieces, ttsDir, providerId, settings, only = null, concurrency = 2, onProgress }) {
  const { todo } = planTts(pieces, ttsDir, { only });
  return generateItems({ items: todo.map((p) => ({ id: p.ttsId, text: p.text, file: path.join(ttsDir, `${p.ttsId}.mp3`) })), providerId, settings, concurrency, onProgress });
}
