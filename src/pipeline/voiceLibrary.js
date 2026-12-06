// voiceLibrary.js — saved voices for Seed-VC (v0.13.0).
// Seed-VC does not train anything and makes no "voice model": it copies a voice from a short reference recording each time it runs. So "keeping a voice" means keeping
// that recording. A saved voice is a folder  voices/<name>/  holding  reference.wav  (mono 24 kHz, 15–25 s) and  voice.json  (name, seconds, createdAt, note).
// Nothing here talks to a network; nothing is ever deleted except a folder this module made itself.
import fs from "node:fs";
import path from "node:path";
import { AppError } from "../utils/AppError.js";

export const VOICE_REF = "reference.wav";
export const VOICE_META = "voice.json";
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i; // names Windows refuses for a folder

/** A name that is safe as a folder name on Windows, Linux and macOS: letters (any script), digits, spaces, "-" and "_"; at most 40 characters. "" when nothing usable is left. */
export function sanitizeName(raw) {
  let n = String(raw ?? "").normalize("NFC").replace(/[^\p{L}\p{N} _-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  if (RESERVED.test(n)) n += "_";
  return n;
}

const dirOfVoice = (dir, name) => path.join(dir, name);

/** @returns {{name:string, file:string, seconds:number, createdAt:string, note:string}[]} sorted by name; folders without a reference are ignored */
export function listVoices(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const file = path.join(dir, d.name, VOICE_REF);
    if (!fs.existsSync(file)) continue;
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, d.name, VOICE_META), "utf8")); } catch { /* a missing or damaged note does not hide the voice */ }
    out.push({ name: d.name, file, seconds: Number(meta.seconds) || 0, createdAt: String(meta.createdAt || ""), note: String(meta.note || "") });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The reference recording of a saved voice, or null. */
export function voiceFile(dir, name) {
  const n = sanitizeName(name);
  if (!n || n !== String(name).trim()) return null;
  const f = path.join(dirOfVoice(dir, n), VOICE_REF);
  return fs.existsSync(f) ? f : null;
}

/**
 * Copies a reference recording into the library. Never replaces an existing voice unless `replace` is true.
 * @param {{dir:string, name:string, from:string, seconds?:number, note?:string, replace?:boolean, now?:Date}} o
 */
export function saveVoice({ dir, name, from, seconds = 0, note = "", replace = false, now = new Date() }) {
  const n = sanitizeName(name);
  if (!n) throw new AppError("That name has no usable letters or digits. Use letters, digits, spaces, - or _ .", "VOICE_NAME");
  if (!fs.existsSync(from)) throw new AppError(`The recording was not found: ${from}`, "VOICE_SOURCE");
  const target = dirOfVoice(dir, n);
  if (fs.existsSync(path.join(target, VOICE_REF)) && !replace) throw new AppError(`A saved voice named "${n}" already exists.`, "VOICE_EXISTS");
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(from, path.join(target, VOICE_REF));
  fs.writeFileSync(path.join(target, VOICE_META), JSON.stringify({ name: n, seconds: Math.round(seconds * 10) / 10, createdAt: now.toISOString(), note: String(note).slice(0, 200) }, null, 2), "utf8");
  return { name: n, file: path.join(target, VOICE_REF) };
}

/** Deletes ONE saved voice: only a folder inside `dir` that holds a reference.wav and a voice.json written by this module. @returns {boolean} */
export function removeVoice(dir, name) {
  const n = sanitizeName(name);
  if (!n || n !== String(name).trim()) return false;
  const target = path.resolve(dirOfVoice(dir, n));
  if (path.dirname(target) !== path.resolve(dir)) return false;
  if (!fs.existsSync(path.join(target, VOICE_REF)) || !fs.existsSync(path.join(target, VOICE_META))) return false;
  fs.rmSync(target, { recursive: true, force: true });
  return true;
}
