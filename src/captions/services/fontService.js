// The fonts folder: the user puts .ttf/.otf files in it and the tool finds them and shows them as choices.
// We read the font name from the name table inside the file itself (no dependencies) because libass matches the font by name, not by file name.
import fs from "node:fs/promises";
import path from "node:path";
import { TOOL_ROOT } from "./themeService.js";

export const DEFAULT_FONT_NAME = "Arial";
const FONT_EXT = new Set([".ttf", ".otf", ".ttc"]);

function decodeName(raw, platform) {
  if (platform === 1) return raw.toString("latin1");
  const even = raw.length - (raw.length % 2);
  return Buffer.from(raw.subarray(0, even)).swap16().toString("utf16le");
}

/** Reads the font names from the name table of an sfnt file. Returns null if it is not a valid font. */
export function parseFontNames(buf) {
  try {
    let base = 0;
    if (buf.toString("latin1", 0, 4) === "ttcf") base = buf.readUInt32BE(12); // the first font in the collection
    const numTables = buf.readUInt16BE(base + 4);
    let nameOff = -1;
    for (let i = 0; i < numTables; i++) {
      const rec = base + 12 + i * 16;
      if (buf.toString("latin1", rec, rec + 4) === "name") nameOff = buf.readUInt32BE(rec + 8);
    }
    if (nameOff < 0) return null;
    const count = buf.readUInt16BE(nameOff + 2);
    const strOff = nameOff + buf.readUInt16BE(nameOff + 4);
    const best = new Map(); // nameID -> {score, value}
    for (let i = 0; i < count; i++) {
      const r = nameOff + 6 + i * 12;
      const platform = buf.readUInt16BE(r);
      const lang = buf.readUInt16BE(r + 4);
      const id = buf.readUInt16BE(r + 6);
      const len = buf.readUInt16BE(r + 8);
      const off = buf.readUInt16BE(r + 10);
      if (platform !== 0 && platform !== 1 && platform !== 3) continue;
      const value = decodeName(buf.subarray(strOff + off, strOff + off + len), platform).trim();
      if (!value) continue;
      const score = platform === 3 ? (lang === 0x409 ? 4 : 3) : platform === 0 ? 2 : 1;
      if (!best.has(id) || best.get(id).score < score) best.set(id, { score, value });
    }
    const get = (id) => best.get(id)?.value;
    const family = get(16) ?? get(1);
    if (!family) return null;
    return {
      family,
      subfamily: get(17) ?? get(2) ?? "",
      full: get(4) ?? family,
      postscript: get(6) ?? "",
    };
  } catch {
    return null;
  }
}

export function resolveFontsDir(settings) {
  return settings.fontsDir ? path.resolve(settings.fontsDir) : path.join(TOOL_ROOT, "fonts");
}

/** Scans the folder (and one level below it) and returns the list of valid fonts + warnings. */
export async function scanFonts(dir) {
  const fonts = [];
  const warnings = [];
  const walk = async (d, depth) => {
    let entries;
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, e.name);
      if (e.isDirectory() && depth < 1) {
        await walk(full, depth + 1);
      } else if (e.isFile() && FONT_EXT.has(path.extname(e.name).toLowerCase())) {
        const names = parseFontNames(await fs.readFile(full));
        if (!names) {
          warnings.push(`unreadable font file: ${path.relative(dir, full)}`);
          continue;
        }
        fonts.push({
          file: path.relative(dir, full).split(path.sep).join("/"),
          path: full,
          family: names.family,
          style: names.subfamily,
          // libass matches the full name (such as "Tajawal Bold"), so it picks the right file precisely.
          fontName: names.full,
        });
      }
    }
  };
  await walk(dir, 0);
  return { fonts, warnings };
}

export function findFont(fonts, file) {
  return fonts.find((f) => f.file === file) ?? null;
}

// ───────────── font profile files (Batch 3) ─────────────
// A profile = a set of fonts with fixed specifications. It is chosen in the font menu by the id "@amiri".
// The specifications (from the Reels setup): captions in Amiri Bold (700) with a line height of 1.2,
// and Quran verses in Amiri Quran regular (400) with a line height of 1.8, direction right to left.
export const LINE_HEIGHT = { caption: 1.2, quran: 1.8 };

export const FONT_PROFILES = {
  amiri: {
    id: "amiri",
    name: {
      ar: "Amiri عريض للكابشن + Amiri Quran للآيات",
      en: "Amiri Bold for captions + Amiri Quran for verses",
    },
    caption: { family: "Amiri", bold: true },
    quran: { family: "Amiri Quran", bold: false },
    files: "Amiri-Bold.ttf, AmiriQuran-Regular.ttf",
  },
};

export const PROFILE_PREFIX = "@";

const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();

function pickFont(fonts, { family, bold }) {
  const candidates = fonts.filter((f) => norm(f.family) === norm(family));
  const wanted = candidates.filter((f) => /bold/i.test(f.style) === bold && !/italic|oblique/i.test(f.style));
  return wanted[0] ?? (bold ? null : candidates.find((f) => !/italic|oblique/i.test(f.style)) ?? null);
}

/** Looks for the profile's fonts among the scanned fonts. missing = what was not found. */
export function resolveProfile(profileId, fonts) {
  const profile = FONT_PROFILES[profileId];
  if (!profile) return null;
  const caption = pickFont(fonts, profile.caption);
  const quran = pickFont(fonts, profile.quran);
  const missing = [];
  if (!caption) missing.push("caption");
  if (!quran) missing.push("quran");
  return { profile, caption, quran, missing };
}

/**
 * Determines the two fonts actually used (captions and verses) and the line height of each, from the value of design.font:
 *  "" = the system font, "@amiri" = a profile, anything else = a file name inside the fonts folder.
 * warnings: codes translated in the interface (fontMissing / profileCaptionMissing / profileQuranMissing).
 */
export function resolveFontChoice(choice, fonts) {
  const warnings = [];
  let caption = null;
  let quran = null;
  if (choice?.startsWith(PROFILE_PREFIX)) {
    const r = resolveProfile(choice.slice(1), fonts);
    if (!r) warnings.push("fontMissing");
    else {
      caption = r.caption;
      quran = r.quran;
      if (!caption) warnings.push("profileCaptionMissing");
      if (!quran) warnings.push("profileQuranMissing");
    }
  } else if (choice) {
    caption = findFont(fonts, choice);
    if (!caption) warnings.push("fontMissing");
  }
  return {
    caption: { name: caption?.fontName ?? DEFAULT_FONT_NAME, lineHeight: LINE_HEIGHT.caption },
    // without a Quran font we use the caption font itself but with the line height of verses.
    quran: { name: quran?.fontName ?? caption?.fontName ?? DEFAULT_FONT_NAME, lineHeight: LINE_HEIGHT.quran },
    warnings,
  };
}
