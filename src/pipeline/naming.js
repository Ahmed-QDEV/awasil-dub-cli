// naming.js — v1.0.0 (update): the name of a dub file DESCRIBES what was done, so two dubs of one video (another voice, another style, with/without the slowed picture) never replace
// each other and nothing has to be guessed from "dub_fit". Pure.
//
//   dub_ur_<where the Urdu voice came from>[_<voice copy>]_<style>[_slowed]
//   e.g. dub_ur_local_seedvc_natgeo_slowed   ·  dub_ur_api_std   ·  dub_ur_own_std
//
// v1.3.0: the same settings give the same name, but a file is NEVER replaced: a name that is taken gets " (2)", " (3)" (safeNames.js); different choices make a different name.
import { TARGET } from "./languages.js";
import { langKnown, langName } from "./voiceCatalog.js";
export const SOURCE_TAGS = { local: "local", api: "api", blocks: "blocks", manual: "own" };
const CODES = ["ur", "fa", "ru", "en"];
const CODE_NAMES = { ur: "Urdu", fa: "Persian", ru: "Russian", en: "English" };
const COPY_TAGS = { seedvc: "seedvc", meanvc2: "meanvc2" };
const STYLE_TAGS = { natgeo: "natgeo", news: "news", standard: "std" };

/** @param {{source?:string, copy?:{converted?:number, engine?:string}|null, style?:string, slowed?:boolean}} o  @returns {string} the name without extension */
export function dubBaseName({ source, copy, style, slowed, tone, room } = {}) {
  const parts = ["dub", TARGET.code, SOURCE_TAGS[source] || "tts"];
  if (copy?.converted > 0) parts.push(COPY_TAGS[copy.engine] || "seedvc");
  if (tone) parts.push("eq");
  if (room) parts.push("room"); // v1.1.0: reverb and/or room tone matched // v1.1.0: the tone (equalisation) was matched to the original
  parts.push(STYLE_TAGS[style] || "std");
  if (slowed) parts.push("slowed");
  return parts.join("_");
}

const WORDS = { local: "local Urdu model", api: "API voice", blocks: "voice blocks", own: "your own audio", tts: "Urdu voice", eq: "tone matched", room: "room matched", seedvc: "voice copied with Seed-VC", meanvc2: "voice copied with MeanVC2", natgeo: "National Geographic style", news: "News style", std: "standard style", slowed: "picture slowed", lipsync: "lip-sync", fit: "" };

/** "dub_ur_local_seedvc_natgeo_slowed_lipsync" → "Urdu dub · local Urdu model · voice copied with Seed-VC · National Geographic style · picture slowed · lip-sync". */
export function describeDub(stem0) {
  // v1.3.0: a name that was already taken gets " (2)", " (3)" — anywhere in it ("dub_ur_api_std (2)_lipsync (3)"); the words are read without them and the numbers are shown at the end
  const nums = [...String(stem0).matchAll(/ \((\d+)\)/g)].map((m) => m[1]);
  const stem = String(stem0).replace(/ \(\d+\)/g, "");
  const bits = stem.split("_").slice(1).filter((b) => b !== "ur" && !CODES.includes(b)).map((b) => WORDS[b]).filter(Boolean);
  const code = stem.split("_")[1];
  return [`${CODE_NAMES[code] || (langKnown(code) ? langName(code) : "Urdu")} dub`, ...bits].join(" · ") + nums.map((n) => ` (${n})`).join("");
}
