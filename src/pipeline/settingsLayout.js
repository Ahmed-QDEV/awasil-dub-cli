// settingsLayout.js — v1.5.5: how the Settings list is laid out. ONE open list (nothing hidden behind a group button), cut into sections with a text heading that says what the
// entries below it are about, and ordered by how likely a person is to change them: the languages first, then the online services, the voice and the dubbing style, the
// transcription details, lip-sync, and last the tool itself. Pure: the screen (index.js) supplies the text of every entry; this file decides where it stands.

export const SECTIONS = [
  { id: "languages", heading: "Languages — what is spoken, and what you want", values: ["dublang", "targetlang", "ignorelang", "modellangs"] },
  { id: "services", heading: "Online services (optional) — keys, translation and voice providers", values: ["api-key", "api-tp", "api-vp", "api-fishmodel", "api-fishlocal", "api-adv"] },
  {
    id: "voice", heading: "Voice and dubbing style — step 3",
    values: ["vc", "voices", "fit-style", "pauses", "cap", "fit-slow", "fit-borrow", "fit-join", "fit-squeeze", "fit-short", "fit-natgeo", "engine", "voice", "block", "blockasr"],
  },
  { id: "transcribe", heading: "Transcription — step 1", values: ["vocab", "keep", "db", "model", "detect"] },
  { id: "lipsync", heading: "Lip-sync — step 4", values: ["w2lq", "w2le"] },
  { id: "tool", heading: "The tool — checks, updates, disk, computer", values: ["check", "update", "disk", "specs"] },
];
export const MORE_HEADING = "More";

/** Every value that has a place in a section. */
export const KNOWN_VALUES = SECTIONS.flatMap((s) => s.values);

/**
 * @param {Record<string, {name:string, danger?:boolean}>} entries value → the entry (name and flags) as the screen made it
 * @param {object[]} tail items placed after the last section (the red "destroy" entry, "← Back"); they get a heading of their own only if `tailHeading` is given
 * @returns {object[]} `{heading}` items and `{name, value, …}` options, in order; a section with no entry has no heading; an entry nobody placed goes under "More" (never lost)
 */
export function layoutSettings(entries, { tail = [], tailHeading = null } = {}) {
  const out = [];
  const used = new Set();
  const section = (heading, values) => {
    const items = values.filter((v) => entries[v]).map((v) => { used.add(v); return { ...entries[v], value: v }; });
    if (items.length) out.push({ heading }, ...items);
  };
  for (const s of SECTIONS) section(s.heading, s.values);
  const rest = Object.keys(entries).filter((v) => !used.has(v));
  if (rest.length) section(MORE_HEADING, rest);
  if (tail.length) out.push(...(tailHeading ? [{ heading: tailHeading }] : []), ...tail);
  return out;
}
