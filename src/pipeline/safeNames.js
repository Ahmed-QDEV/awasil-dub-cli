// safeNames.js — v1.3.0: the tool NEVER writes over a result and never deletes one. A new file whose name is taken gets " (2)", " (3)" … — the older file stays exactly as it was.
// Every function is pure apart from the injectable `exists` / `readdir` (tests pass fakes).
import fs from "node:fs";
import path from "node:path";

/** "dub_x.mp4" → { stem: "dub_x", ext: ".mp4" }. */
export function splitName(name) {
  const ext = path.extname(name);
  return { stem: name.slice(0, name.length - ext.length), ext };
}

/** `name` when no file of that name is in `dir`, otherwise "stem (2).ext", "stem (3).ext" … (the first free one). */
export function freeName(dir, name, { exists = fs.existsSync } = {}) {
  const { stem, ext } = splitName(name);
  let candidate = name;
  for (let n = 2; exists(path.join(dir, candidate)); n++) candidate = `${stem} (${n})${ext}`;
  return candidate;
}

/** The first stem (the name without extension) for which NONE of `exts` exists in `dir`: "dub_x", then "dub_x (2)" … — one dub is an .mp3 and, with a picture, an .mp4 of the same stem. */
export function freeStem(dir, stem, exts, { exists = fs.existsSync } = {}) {
  let candidate = stem;
  for (let n = 2; exts.some((e) => exists(path.join(dir, candidate + e))); n++) candidate = `${stem} (${n})`;
  return candidate;
}

/**
 * The newest lip-synced video of a dub in `dir`: "<base>_lipsync.mp4" is the first, "<base>_lipsync (2).mp4" the second … → { name, n } or null.
 * The number comes from the files that really exist, never from a counter that can be reset.
 */
export function latestLipVideo(dir, base, { readdir = fs.readdirSync } = {}) {
  let names = [];
  try { names = readdir(dir); } catch { return null; }
  const esc = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${esc}_lipsync(?: \\((\\d+)\\))?\\.mp4$`);
  let best = null;
  for (const name of names) {
    const m = re.exec(name);
    if (!m) continue;
    const n = m[1] ? Number(m[1]) : 1;
    if (!best || n > best.n) best = { name, n };
  }
  return best;
}

/** The name the NEXT lip-synced video of this dub gets: the first free "<base>_lipsync.mp4", "<base>_lipsync (2).mp4" … */
export const nextLipName = (dir, base, opts) => freeName(dir, `${base}_lipsync.mp4`, opts);
