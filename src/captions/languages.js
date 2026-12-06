// Languages of the speech (Whisper) and of the translation. aiName is what the AI is told (always English).
// v0.15.0: the interface is English only. NOTE: the 10% error limit of the dubbing menus does NOT apply here — this tool's main use is Arabic (16% in Whisper's own table);
// the menu shows each language's measured error instead, so the choice is an informed one.
import { languageError } from "../pipeline/languages.js";
export const LANGUAGES = [
  { code: "ar", en: "Arabic", aiName: "Arabic" },
  { code: "en", en: "English", aiName: "English" },
  { code: "fr", en: "French", aiName: "French" },
  { code: "es", en: "Spanish", aiName: "Spanish" },
  { code: "de", en: "German", aiName: "German" },
  { code: "tr", en: "Turkish", aiName: "Turkish" },
  { code: "ru", en: "Russian", aiName: "Russian" },
  { code: "fa", en: "Persian", aiName: "Persian" },
  { code: "ur", en: "Urdu", aiName: "Urdu" },
  { code: "hi", en: "Hindi", aiName: "Hindi" },
  { code: "zh", en: "Chinese", aiName: "Chinese (Simplified)" },
  { code: "ja", en: "Japanese", aiName: "Japanese" },
  { code: "ko", en: "Korean", aiName: "Korean" },
  { code: "pt", en: "Portuguese", aiName: "Portuguese" },
  { code: "id", en: "Indonesian", aiName: "Indonesian" },
  { code: "it", en: "Italian", aiName: "Italian" },
];

export function findLanguage(code) {
  return LANGUAGES.find((l) => l.code === code);
}

/** The English name (the second argument is ignored: kept so old callers still work). */
export function languageLabel(code) {
  return findLanguage(code)?.en ?? code;
}

/** Name + how well Whisper hears it ("Arabic — 84.0% transcribed correctly (about 16% word errors …)"), for the menu of the language SPOKEN in the video. */
export function spokenLanguageLabel(code) {
  const name = languageLabel(code);
  const e = languageError(code);
  if (!e) return `${name} — accuracy not measured`;
  return `${name} — ${(Math.round((100 - e.wer) * 10) / 10).toFixed(1)}% transcribed correctly (about ${e.wer}% ${e.unit === "CER" ? "character" : "word"} errors on clean speech)`; // v1.0.0: the success rate first
}

export function languageAiName(code) {
  if (code === "auto") return "the original language";
  return findLanguage(code)?.aiName ?? code;
}

/** Languages written without spaces between words */
export const NO_SPACE_LANGS = new Set(["zh", "ja"]);
