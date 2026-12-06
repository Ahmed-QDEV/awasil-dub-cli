// Batch 4: the "font entry" — every appearance setting (size, colors, shadow, outline, line height,
// position, number of words) lives inside one particular font entry; there are no direct global appearance settings.
//   • default entries (locked): the system font, the Amiri entry, and every font file in the fonts/ folder. Never modified.
//   • entries the user adds under a new name (kind "user"): saved as a <slug>.preset.json file next to the fonts; only these can be edited.
import fs from "node:fs/promises";
import path from "node:path";
import { FONT_PROFILES, PROFILE_PREFIX, DEFAULT_FONT_NAME, findFont, resolveFontChoice } from "./fontService.js";

export const PRESET_SUFFIX = ".preset.json";
const HEX = /^#[0-9A-Fa-f]{6}$/;

export class PresetError extends Error {
  /** code: locked | exists | empty | invalid_name | invalid | io */
  constructor(message, code) {
    super(message);
    this.name = "PresetError";
    this.code = code;
  }
}

/** The default appearance of every default (locked) entry and the starting point of any new font. */
export const DEFAULT_APPEARANCE = Object.freeze({
  size: 5.8, // a percentage of the shorter side of the video (≈ 4.6 small, 5.8 medium, 7.2 large)
  colors: { text: "#FFFFFF", active: "#FFD21F", outline: "#000000", marker: "#FFD21F", pillText: "#111111" },
  outlineWidth: 4,
  shadow: 2,
  box: null, // or { color, opacity, padX, padY, radius } (multiples of the font size)
  lineHeight: { caption: 1.2, quran: 1.8 },
  position: "bottom", // bottom | center | top
  maxWordsPerLine: 4,
});

export const POSITION_VALUES = ["bottom", "center", "top"];

export const DEFAULT_BOX = { color: "#000000", opacity: 0.6, padX: 0.5, padY: 0.18, radius: 0.35 };

export function normalizeHex(input) {
  let v = String(input ?? "").trim();
  if (/^[0-9A-Fa-f]{6}$/.test(v)) v = `#${v}`;
  return HEX.test(v) ? v.toUpperCase() : null;
}

const clone = (o) => structuredClone(o);

/** Merges a partial appearance over the default and validates every value. Throws PresetError with a clear message. */
export function validateAppearance(raw = {}) {
  const fail = (msg) => {
    throw new PresetError(msg, "invalid");
  };
  const a = { ...clone(DEFAULT_APPEARANCE), ...clone(raw) };
  a.colors = { ...DEFAULT_APPEARANCE.colors, ...(raw.colors ?? {}) };
  a.lineHeight = { ...DEFAULT_APPEARANCE.lineHeight, ...(raw.lineHeight ?? {}) };
  const num = (v, name, min, max) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) fail(`"${name}" must be a number between ${min} and ${max}`);
    return v;
  };
  a.size = num(a.size, "size", 2, 15);
  a.outlineWidth = num(a.outlineWidth, "outlineWidth", 0, 20);
  a.shadow = num(a.shadow, "shadow", 0, 10);
  a.lineHeight.caption = num(a.lineHeight.caption, "lineHeight.caption", 0.8, 3);
  a.lineHeight.quran = num(a.lineHeight.quran, "lineHeight.quran", 0.8, 3);
  a.maxWordsPerLine = Math.round(num(a.maxWordsPerLine, "maxWordsPerLine", 1, 10));
  if (!POSITION_VALUES.includes(a.position)) fail(`"position" must be one of ${POSITION_VALUES.join(", ")}`);
  for (const k of Object.keys(DEFAULT_APPEARANCE.colors)) {
    const hex = normalizeHex(a.colors[k]);
    if (!hex) fail(`"colors.${k}" must be #RRGGBB`);
    a.colors[k] = hex;
  }
  if (a.box) {
    const color = normalizeHex(a.box.color);
    if (!color) fail('"box.color" must be #RRGGBB');
    a.box = {
      color,
      opacity: num(a.box.opacity ?? 0.6, "box.opacity", 0, 1),
      padX: num(a.box.padX ?? 0.5, "box.padX", 0, 2),
      padY: num(a.box.padY ?? 0.18, "box.padY", 0, 1),
      radius: num(a.box.radius ?? 0.35, "box.radius", 0, 1),
    };
  } else a.box = null;
  return a;
}

export function slugifyName(name) {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^\w\u0600-\u06FF]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ───────────── building the list of entries ─────────────
const sameName = (n) => ({ ar: n, en: n });

export function builtinEntries() {
  return [
    {
      id: "system",
      kind: "builtin",
      locked: true,
      name: { ar: `خط النظام (${DEFAULT_FONT_NAME})`, en: `System font (${DEFAULT_FONT_NAME})` },
      font: "",
      quranFont: "",
      appearance: clone(DEFAULT_APPEARANCE),
    },
    {
      id: "amiri",
      kind: "builtin",
      locked: true,
      name: FONT_PROFILES.amiri.name,
      font: `${PROFILE_PREFIX}amiri`,
      quranFont: "",
      // 1.2 for captions and 1.8 for verses from the font specification. Size 7%: the letters of Amiri look smaller than those of ordinary
      // fonts at the same size (measured with the actual rendering), so it needs a larger size to have the same presence.
      appearance: { ...clone(DEFAULT_APPEARANCE), size: 7 },
    },
  ];
}

export function fileEntries(fonts) {
  return fonts.map((f) => ({
    id: `file:${f.file}`,
    kind: "file",
    locked: true,
    name: sameName(`${f.family} ${f.style}`.trim()),
    font: f.file,
    quranFont: "",
    appearance: clone(DEFAULT_APPEARANCE),
  }));
}

function userEntry(raw, slug) {
  return {
    id: `user:${slug}`,
    kind: "user",
    locked: false,
    name: sameName(raw.name),
    font: raw.font ?? "",
    quranFont: raw.quranFont ?? "",
    appearance: validateAppearance(raw),
  };
}

/** Reads the *.preset.json files of the fonts folder. A damaged one is returned in warnings and does not stop the tool. */
export async function loadUserPresets(dir) {
  const entries = [];
  const warnings = [];
  let files = [];
  try {
    files = (await fs.readdir(dir)).filter((f) => f.endsWith(PRESET_SUFFIX)).sort();
  } catch {
    return { entries, warnings };
  }
  for (const file of files) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(dir, file), "utf8"));
      if (typeof raw.name !== "string" || !raw.name.trim()) throw new PresetError("missing name", "invalid");
      entries.push(userEntry(raw, file.slice(0, -PRESET_SUFFIX.length)));
    } catch (e) {
      warnings.push(`${file}: ${e.message}`);
    }
  }
  return { entries, warnings };
}

export async function buildEntries({ fonts, dir }) {
  const user = await loadUserPresets(dir);
  return { entries: [...builtinEntries(), ...fileEntries(fonts), ...user.entries], warnings: user.warnings };
}

/** Finds an entry by its id; also accepts the values of old versions ("", "@amiri", a file name). */
export function findEntry(entries, id) {
  const direct = entries.find((e) => e.id === id);
  if (direct) return direct;
  if (id === "" || id === undefined || id === null) return entries.find((e) => e.id === "system") ?? null;
  if (id === `${PROFILE_PREFIX}amiri`) return entries.find((e) => e.id === "amiri") ?? null;
  return entries.find((e) => e.id === `file:${id}`) ?? null;
}

// ───────────── naming, creating, editing and deleting ─────────────
/** Validates the name of a new font. Returns null if it is valid, or the error code: empty | invalid_name | exists */
export function checkNewName(name, entries) {
  const n = String(name ?? "").trim();
  if (!n) return "empty";
  const slug = slugifyName(n);
  if (!slug) return "invalid_name";
  const lower = n.toLowerCase();
  const taken = entries.some(
    (e) => e.id === `user:${slug}` || [e.name.ar, e.name.en].some((x) => String(x).toLowerCase() === lower)
  );
  return taken ? "exists" : null;
}

function toFile(entry) {
  return {
    version: 1,
    name: entry.name.en,
    font: entry.font,
    quranFont: entry.quranFont,
    ...entry.appearance,
  };
}

async function writeEntry(dir, slug, entry, { overwrite }) {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${slug}${PRESET_SUFFIX}`);
  try {
    await fs.writeFile(file, JSON.stringify(toFile(entry), null, 2), { encoding: "utf8", flag: overwrite ? "w" : "wx" });
  } catch (e) {
    throw new PresetError(e.code === "EEXIST" ? "a preset file with this name already exists" : e.message, e.code === "EEXIST" ? "exists" : "io");
  }
}

/**
 * Adds a new font under a new name, copied from a base entry (its font and its appearance).
 * seedColors (optional): theme colors used instead of the colors of the base.
 */
export async function createPreset({ dir, name, base, seedColors, entries }) {
  const err = checkNewName(name, entries);
  if (err) throw new PresetError(`invalid font name (${err})`, err);
  const n = name.trim();
  const slug = slugifyName(n);
  const appearance = validateAppearance({
    ...clone(base.appearance),
    // seedColors = a theme (text, active, outline, marker, pillText, outlineWidth, shadow, box) converted into the appearance fields
    ...(seedColors
      ? {
          colors: {
            text: seedColors.text, active: seedColors.active, outline: seedColors.outline,
            marker: seedColors.marker ?? seedColors.active, pillText: seedColors.pillText,
          },
          outlineWidth: seedColors.outlineWidth,
          shadow: seedColors.shadow,
          box: seedColors.box ?? null,
        }
      : {}),
  });
  const entry = { id: `user:${slug}`, kind: "user", locked: false, name: sameName(n), font: base.font, quranFont: base.quranFont ?? "", appearance };
  await writeEntry(dir, slug, entry, { overwrite: false });
  return entry;
}

/** Edits an entry the user added. The default entries are locked: throws PresetError(locked). */
export async function updatePreset({ dir, entry, changes }) {
  if (entry.locked || entry.kind !== "user") throw new PresetError("default fonts are locked; add a new font to customize", "locked");
  const next = {
    ...entry,
    font: changes.font !== undefined ? changes.font : entry.font,
    quranFont: changes.quranFont !== undefined ? changes.quranFont : entry.quranFont,
    appearance: validateAppearance({
      ...entry.appearance,
      ...changes.appearance,
      colors: { ...entry.appearance.colors, ...(changes.appearance?.colors ?? {}) },
      lineHeight: { ...entry.appearance.lineHeight, ...(changes.appearance?.lineHeight ?? {}) },
    }),
  };
  await writeEntry(dir, entry.id.slice("user:".length), next, { overwrite: true });
  return next;
}

export async function deletePreset({ dir, entry }) {
  if (entry.locked || entry.kind !== "user") throw new PresetError("default fonts are locked and cannot be deleted", "locked");
  await fs.rm(path.join(dir, `${entry.id.slice("user:".length)}${PRESET_SUFFIX}`), { force: true });
}

// ───────────── conversion to what the drawing needs ─────────────
/** The "theme" shape the ASS builder expects, built from the settings of the entry */
export function entryToTheme(entry) {
  const a = entry.appearance;
  return {
    id: entry.id,
    text: a.colors.text,
    active: a.colors.active,
    outline: a.colors.outline,
    outlineWidth: a.outlineWidth,
    shadow: a.shadow,
    pillText: a.colors.pillText,
    marker: a.colors.marker,
    box: a.box,
  };
}

/** The two actual fonts (caption/verses) with the line height from the settings of the entry */
export function resolveEntryFonts(entry, fonts) {
  const r = resolveFontChoice(entry.font, fonts);
  if (entry.quranFont) {
    const q = findFont(fonts, entry.quranFont);
    if (q) r.quran.name = q.fontName;
    else r.warnings.push("fontMissing");
  }
  r.caption.lineHeight = entry.appearance.lineHeight.caption;
  r.quran.lineHeight = entry.appearance.lineHeight.quran;
  return r;
}
