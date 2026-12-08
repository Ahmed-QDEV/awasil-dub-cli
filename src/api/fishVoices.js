// fishVoices.js — v1.1.0: finding a Fish Audio voice without knowing its id: list the user's own voices, search the public Voice Library, or CLONE a voice from an audio sample.
// Endpoints (docs.fish.audio): GET /model (query: self, title, language, page_size, page_number) → { total, items:[{ _id, title, state, visibility, languages, author:{nickname}, task_count }] }
//                              POST /model (multipart: type=tts, title, train_mode=fast, voices=<file>, texts?, visibility, enhance_audio_quality) → the new model ({ _id, state })
// Everything that touches the network takes an injectable `request` (like the other API modules), so it is tested without the service. NOT run against the real service yet.
import fs from "node:fs";
import path from "node:path";
import { request as realRequest } from "./http.js";
import { AppError } from "../utils/AppError.js";

const base = (u) => String(u || "https://api.fish.audio").replace(/\/+$/, "");
const auth = (key) => (key ? { Authorization: `Bearer ${key}` } : {});

/** The URL of a voice-model listing. Pure. */
export function fishListUrl(baseUrl, { self = false, title = "", language = "", page = 1, pageSize = 20 } = {}) {
  const q = new URLSearchParams();
  if (self) q.set("self", "true");
  if (title) q.set("title", title);
  if (language) q.set("language", language);
  q.set("page_size", String(pageSize));
  q.set("page_number", String(page));
  return `${base(baseUrl)}/model?${q}`;
}

/** The service's list reply → plain items. Pure. Anything unexpected gives an empty list, never a crash. */
export function parseFishList(json) {
  const items = Array.isArray(json?.items) ? json.items : [];
  return {
    total: Number.isFinite(Number(json?.total)) ? Number(json.total) : items.length,
    items: items.filter((m) => m && (m._id || m.id)).map((m) => ({
      id: String(m._id || m.id), title: String(m.title || "(no name)"), state: String(m.state || ""), visibility: String(m.visibility || ""),
      languages: Array.isArray(m.languages) ? m.languages.map(String) : [], author: String(m.author?.nickname || ""), uses: Number(m.task_count) || 0,
    })),
  };
}

/** One menu line for a voice: its name first (the first words must say what it is). Pure. */
export const describeFishVoice = (v) => `${v.title}${v.languages.length ? ` · ${v.languages.slice(0, 4).join(",")}` : ""}${v.state && v.state !== "trained" ? ` · ${v.state}` : ""}${v.author ? ` · by ${v.author}` : ""}`;

/** Lists voices: the user's own (self) or the public library. */
export async function listFishVoices({ key, baseUrl, request = realRequest, ...filters }) {
  const res = await request(fishListUrl(baseUrl, filters), { method: "GET", headers: auth(key), label: "Fish Audio (voice list)" });
  let json;
  try { json = JSON.parse(res.text()); } catch { throw new AppError("Fish Audio answered, but the voice list could not be read.", "API_BAD_REPLY"); }
  return parseFishList(json);
}

/** The form of a clone request, as plain pairs (the file is added separately). Pure. */
export function cloneFields({ title, text = "" }) {
  const f = [["type", "tts"], ["title", String(title).trim() || "My voice"], ["train_mode", "fast"], ["visibility", "private"], ["enhance_audio_quality", "true"]];
  if (String(text).trim()) f.push(["texts", String(text).trim()]);
  return f;
}

/**
 * Creates a PRIVATE voice model from one audio sample. Returns { id, state }. Fish's docs: the model is usable at once (train_mode fast).
 * @param file  path of the sample (a clean single voice, ~10–30 s works best)
 */
export async function cloneFishVoice({ key, baseUrl, title, file, text = "", request = realRequest, readFile = fs.readFileSync }) {
  const bytes = readFile(file);
  if (!bytes || !bytes.length) throw new AppError(`The sample file is empty: ${file}`, "VOICE_SAMPLE");
  const form = new FormData();
  for (const [k, v] of cloneFields({ title, text })) form.append(k, v);
  form.append("voices", new Blob([bytes]), path.basename(file));
  const res = await request(`${base(baseUrl)}/model`, { method: "POST", headers: auth(key), body: form, label: "Fish Audio (voice clone)" });
  let json;
  try { json = JSON.parse(res.text()); } catch { json = null; }
  const id = json?._id || json?.id;
  if (!id) throw new AppError("Fish Audio accepted the sample but sent no voice id back.", "API_BAD_REPLY");
  return { id: String(id), state: String(json.state || "") };
}
