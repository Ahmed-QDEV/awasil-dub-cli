import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// v0.15.0: the project folder (fonts/ and themes/ sit beside src/): this file is src/captions/services/themeService.js
export const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** Checks a theme and fills in the defaults. Throws an error with a clear message if it is not valid. */
export function validateTheme(raw, fileName = "theme") {
  const fail = (msg) => {
    throw new Error(`${fileName}: ${msg}`);
  };
  if (!raw || typeof raw !== "object") fail("not an object");
  if (typeof raw.id !== "string" || !/^[a-z0-9_-]+$/i.test(raw.id)) fail("invalid or missing id");
  for (const k of ["text", "active"]) if (!HEX.test(raw[k] ?? "")) fail(`"${k}" must be #RRGGBB`);
  for (const k of ["outline", "pillText", "marker"]) {
    if (raw[k] !== undefined && !HEX.test(raw[k])) fail(`"${k}" must be #RRGGBB`);
  }
  const num = (k, def, min, max) => {
    const v = raw[k] ?? def;
    if (typeof v !== "number" || v < min || v > max) fail(`"${k}" must be a number in [${min}, ${max}]`);
    return v;
  };
  let box = null;
  if (raw.box) {
    if (!HEX.test(raw.box.color ?? "")) fail('"box.color" must be #RRGGBB');
    box = {
      color: raw.box.color,
      opacity: Math.min(1, Math.max(0, raw.box.opacity ?? 0.6)),
      padX: raw.box.padX ?? 0.5,
      padY: raw.box.padY ?? 0.2,
      radius: raw.box.radius ?? 0.3,
    };
  }
  const name = raw.name && typeof raw.name === "object" ? raw.name : {};
  return {
    id: raw.id,
    name: { ar: name.ar ?? raw.id, en: name.en ?? raw.id },
    text: raw.text,
    active: raw.active,
    outline: raw.outline ?? "#000000",
    outlineWidth: num("outlineWidth", 4, 0, 20),
    shadow: num("shadow", 0, 0, 10),
    pillText: raw.pillText ?? "#111111",
    marker: raw.marker ?? raw.active,
    box,
  };
}

/** Reads all the *.json files of the themes folder. A broken one is returned in warnings and does not stop the tool. */
export async function loadThemes(dir = path.join(TOOL_ROOT, "themes")) {
  let files = [];
  try {
    files = (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith(".json")).sort();
  } catch {
    return { themes: [], warnings: [`themes folder not found: ${dir}`] };
  }
  const themes = [];
  const warnings = [];
  const seen = new Set();
  for (const file of files) {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(dir, file), "utf8"));
      const theme = validateTheme(raw, file);
      if (seen.has(theme.id)) throw new Error(`${file}: duplicate id "${theme.id}"`);
      seen.add(theme.id);
      themes.push(theme);
    } catch (err) {
      warnings.push(err.message);
    }
  }
  return { themes, warnings };
}
