import os from "node:os";
import path from "node:path";

const RTL_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/g;
const LATIN_RE = /[A-Za-z\u00C0-\u024F\u0400-\u04FF]/g;

/** Is the text written right to left (Arabic/Persian/Hebrew...)? By majority. */
export function isRtlText(text) {
  const rtl = (String(text).match(RTL_RE) || []).length;
  const latin = (String(text).match(LATIN_RE) || []).length;
  return rtl > 0 && rtl >= latin;
}

/** Cleans a path the user pasted: removes the quotation marks (drag and drop in Windows) and expands ~ */
export function cleanPath(input) {
  let p = String(input ?? "").trim();
  if (
    (p.startsWith('"') && p.endsWith('"')) ||
    (p.startsWith("'") && p.endsWith("'"))
  ) {
    p = p.slice(1, -1).trim();
  }
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** The file name without the extension */
export function baseNameNoExt(p) {
  return path.basename(p, path.extname(p));
}

/** A safe file name (keeps Arabic letters) */
export function slugify(title, index) {
  const base = String(title ?? "")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^\w\u0600-\u06FF_-]/g, "");
  return `clip_${index + 1}_${base || "untitled"}`;
}

export function formatSeconds(seconds) {
  return `${Number(seconds).toFixed(2)}s`;
}

/** H:MM:SS for display on the screen */
export function formatClock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function round3(n) {
  return Math.round(n * 1000) / 1000;
}
