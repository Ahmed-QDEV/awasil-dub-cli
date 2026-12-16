// resultCache.js — v1.3.0: finished work is kept and REUSED. When nothing that decides a result has changed, the same result is not computed again.
//
// A result is identified by a key made from the CONTENT of its inputs (a clip that was cut again with the same content has the same key, whatever its date) and from
// every setting that changes the output. Two kinds of entries live in lipsync/_cache/:
//   stage1/<key>/   the part of a job that does not depend on the later settings (Wav2Lip's face crops: the slow network) — see wav2lipSetup.js
//   final/<key>/    a finished clip result (the file that goes to done/)
// Nothing here is ever deleted by the tool. Every copy goes through a ".part" name, so an interrupted copy is never taken for a result.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** SHA-1 of a file's content; "missing" when there is no such file (so a missing input never throws and never matches a real one). */
export function digestFile(file) {
  return new Promise((resolve) => {
    let st;
    try { st = fs.statSync(file); } catch { return resolve("missing"); }
    if (!st.isFile()) return resolve("missing");
    const h = crypto.createHash("sha1");
    const s = fs.createReadStream(file);
    s.on("data", (d) => h.update(d));
    s.on("error", () => resolve("unreadable"));
    s.on("end", () => resolve(h.digest("hex")));
  });
}

/** A short key from any JSON-able list of facts. Pure. */
export const makeKey = (parts) => crypto.createHash("sha1").update(JSON.stringify(parts)).digest("hex").slice(0, 20);

export const stage1Dir = (root, key) => path.join(root, "stage1", key);
export const finalFile = (root, key, name) => path.join(root, "final", key, name);

function copyAtomic(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const part = `${to}.part`;
  fs.copyFileSync(from, part);
  fs.renameSync(part, to);
}

/** Copies a cached final result to `out`. @returns {boolean} true when there was one (never throws; a damaged cache entry simply counts as "none"). */
export function restoreFinal({ root, key, name, out }) {
  const src = finalFile(root, key, name);
  try {
    if (!fs.existsSync(src) || fs.statSync(src).size === 0) return false;
    copyAtomic(src, out);
    return true;
  } catch {
    return false;
  }
}

/** Keeps a copy of a finished result. @returns {boolean} (never throws: a full disk must not spoil a finished result) */
export function storeFinal({ root, key, name, from }) {
  try {
    if (!fs.existsSync(from)) return false;
    copyAtomic(from, finalFile(root, key, name));
    return true;
  } catch {
    return false;
  }
}

/** Size of a file or 0 — part of a key for a big model file whose content is checked once at install. */
export function sizeOf(file) {
  try { return fs.statSync(file).size; } catch { return 0; }
}
