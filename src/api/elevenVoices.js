// elevenVoices.js — v1.1.0: choosing an ElevenLabs voice without knowing its id: list the voices of the account (premade, cloned, library additions) or CLONE a voice from a sample.
// Endpoints (ElevenLabs API): GET /v1/voices (header xi-api-key) → { voices:[{ voice_id, name, category, labels }] }
//                             POST /v1/voices/add (multipart: name, files=<audio>, description?, remove_background_noise?) → { voice_id }
// Written from the public API description and NOT run against the real service yet. Network calls take an injectable `request`.
import fs from "node:fs";
import path from "node:path";
import { request as realRequest } from "./http.js";
import { AppError } from "../utils/AppError.js";

const base = (u) => String(u || "https://api.elevenlabs.io").replace(/\/+$/, "");
const auth = (key) => ({ "xi-api-key": key });

/** The service's voice list → plain items. Pure and lenient. */
export function parseVoices(json) {
  const list = Array.isArray(json?.voices) ? json.voices : [];
  return list.filter((v) => v && v.voice_id).map((v) => ({
    id: String(v.voice_id), name: String(v.name || "(no name)"), category: String(v.category || ""),
    detail: [v.labels?.accent, v.labels?.gender, v.labels?.age, v.labels?.use_case].filter(Boolean).map(String).join(", "),
  }));
}

/** One menu line: the name first. Pure. */
export const describeVoice = (v) => `${v.name}${v.category ? ` · ${v.category}` : ""}${v.detail ? ` · ${v.detail}` : ""}`;

export async function listVoices({ key, baseUrl, request = realRequest }) {
  const res = await request(`${base(baseUrl)}/v1/voices`, { method: "GET", headers: auth(key), label: "ElevenLabs (voice list)" });
  let json;
  try { json = JSON.parse(res.text()); } catch { throw new AppError("ElevenLabs answered, but the voice list could not be read.", "API_BAD_REPLY"); }
  return parseVoices(json);
}

/** Creates a voice of the account from one sample. Returns { id }. */
export async function cloneVoice({ key, baseUrl, name, file, request = realRequest, readFile = fs.readFileSync }) {
  const bytes = readFile(file);
  if (!bytes || !bytes.length) throw new AppError(`The sample file is empty: ${file}`, "VOICE_SAMPLE");
  const form = new FormData();
  form.append("name", String(name).trim() || "My voice");
  form.append("remove_background_noise", "true");
  form.append("files", new Blob([bytes]), path.basename(file));
  const res = await request(`${base(baseUrl)}/v1/voices/add`, { method: "POST", headers: auth(key), body: form, label: "ElevenLabs (voice clone)" });
  let json;
  try { json = JSON.parse(res.text()); } catch { json = null; }
  if (!json?.voice_id) throw new AppError("ElevenLabs accepted the sample but sent no voice id back (instant cloning may need a paid plan).", "API_BAD_REPLY");
  return { id: String(json.voice_id) };
}
