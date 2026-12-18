// targets.js — v1.1.0: the language the speech is dubbed INTO (the TARGET). Urdu is the default and the only one tested end to end;
// Persian, Russian, English and (v1.5.3) Arabic are added by design and NOT tested yet. Everything that differs per target language lives in this table:
// the words of the translation prompt, the written form checks, and the default voices. Pure data + a few tiny helpers.
// v1.5.3: any other language that an API voice model can speak (voiceCatalog.js) is a target too: its table entry is made from the catalog (genericTarget), with the same
// translation-request wording and no free local model (those languages are API-only).
//
// `spaced`    — words are separated by spaces (all current targets are spaced; the field is kept so a no-space language can be added later)
// `latinOk`   — Latin letters are normal in the written text (English only); otherwise Latin words left in a line are warned about
// `script`    — the writing system (same names as languages.js); `edge` — free edge-tts voices (first = default); `mms` — Meta MMS-TTS model for the local offline helper (null = none known)
// `asr`       — Whisper language code used to listen to the finished speech; `terms`/`punct`/`numbers`/`spacing` fill the translation prompt.
import { langKnown, langName, langScript, azureVoiceFor, NO_SPACE } from "./voiceCatalog.js";

export const TARGETS = {
  ur: {
    code: "ur", name: "Urdu", script: "arabic", spaced: true, latinOk: false, asr: "ur",
    scriptLabel: "Urdu script", terms: "اخفاء، ادغام، غنّہ، مد، قلقلہ، نون ساکن …", punct: "(۔ ، ؟)", numbers: "Urdu words",
    spacing: "a normal space between EVERY pair of words. Never join words together and never remove spaces",
    edge: ["ur-PK-AsadNeural", "ur-PK-UzmaNeural", "ur-IN-SalmanNeural", "ur-IN-GulNeural"], mms: "facebook/mms-tts-urd-script_arabic",
  },
  fa: {
    code: "fa", name: "Persian", script: "arabic", spaced: true, latinOk: false, asr: "fa",
    scriptLabel: "Persian letters, including پ چ ژ گ and ی ک", terms: "اخفاء، ادغام، غنّه، مد، قلقله، نون ساکن …", punct: "(. ، ؟)", numbers: "Persian words",
    spacing: "a normal space between EVERY pair of words (use the half-space only where Persian spelling needs it). Never join words together and never remove spaces",
    edge: ["fa-IR-FaridNeural", "fa-IR-DilaraNeural"], mms: "facebook/mms-tts-fas",
  },
  ru: {
    code: "ru", name: "Russian", script: "cyrillic", spaced: true, latinOk: false, asr: "ru",
    scriptLabel: "Cyrillic letters", terms: "ихфа, идгам, гунна, мадд, калькаля, нун сакина …", punct: "(. , ? !)", numbers: "Russian words",
    spacing: "a normal space between EVERY pair of words. Never join words together and never remove spaces",
    edge: ["ru-RU-DmitryNeural", "ru-RU-SvetlanaNeural"], mms: "facebook/mms-tts-rus",
  },
  en: {
    code: "en", name: "English", script: "latin", spaced: true, latinOk: true, asr: "en",
    scriptLabel: "the Latin alphabet", terms: "ikhfa, idgham, ghunnah, madd, qalqalah, noon sakinah …", punct: "(. , ? !)", numbers: "English words",
    spacing: "a normal space between EVERY pair of words. Never join words together and never remove spaces",
    edge: ["en-US-GuyNeural", "en-US-JennyNeural", "en-GB-RyanNeural", "en-GB-SoniaNeural"], mms: "facebook/mms-tts-eng",
  },
  // v1.5.3: Arabic as a target. Not tested yet; the local model name is the one Meta publishes for Arabic (facebook/mms-tts-ara).
  ar: {
    code: "ar", name: "Arabic", script: "arabic", spaced: true, latinOk: false, asr: "ar",
    scriptLabel: "Arabic letters (standard spelling; vowel marks only where they prevent a misreading)", terms: "الإخفاء، الإدغام، الغنّة، المدّ، القلقلة، النون الساكنة …", punct: "(. ، ؟)", numbers: "Arabic words",
    spacing: "a normal space between EVERY pair of words. Never join words together and never remove spaces",
    edge: ["ar-SA-HamedNeural", "ar-SA-ZariyahNeural", "ar-EG-ShakirNeural", "ar-EG-SalmaNeural"], mms: "facebook/mms-tts-ara",
  },
};
export const DEFAULT_TARGET = "ur";
export const targetCodes = () => Object.keys(TARGETS);

// v1.5.3: Whisper's language codes where they differ from the catalog's; a language Whisper does not know listens in "auto" mode (asr = null)
const WHISPER_CODE = { fil: "tl", jv: "jw" };
const WHISPER_OK = new Set("af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu ha he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh yue".split(" "));
const SCRIPT_WORDS = { latin: "the Latin alphabet", cyrillic: "Cyrillic letters", han: "the usual written characters", arabic: "Arabic-script letters", devanagari: "Devanagari letters" };
const genericCache = new Map();
/** The table entry of a language that only the catalog knows (an API-only target). Null for a code the catalog does not know. */
export function genericTarget(code) {
  const c = String(code || "").toLowerCase();
  if (!langKnown(c)) return null;
  if (genericCache.has(c)) return genericCache.get(c);
  const name = langName(c);
  const script = langScript(c);
  const spaced = !NO_SPACE.includes(c);
  const voice = azureVoiceFor(c);
  const w = WHISPER_CODE[c] || c;
  const t = {
    code: c, name, script, spaced, latinOk: script === "latin", asr: WHISPER_OK.has(w) ? w : null,
    scriptLabel: SCRIPT_WORDS[script] ? `${name} written in ${SCRIPT_WORDS[script]}` : `${name} in its own usual script`,
    terms: `the usual ${name} form of the Quran-recitation terms (ikhfa, idgham, ghunnah, madd, qalqalah, noon sakinah …)`, punct: "(. , ? !)", numbers: `${name} words`,
    spacing: spaced ? "a normal space between EVERY pair of words. Never join words together and never remove spaces" : "the way a native writer types it (this language does not separate words with spaces; use its own punctuation)",
    edge: voice ? [voice] : [], mms: null,
  };
  genericCache.set(c, t);
  return t;
}
/** The table entry for `code` (a catalog language that is not in the table gets a generated one; Urdu for an unknown or empty code). */
export const targetFor = (code) => TARGETS[String(code || "").toLowerCase()] || genericTarget(code) || TARGETS[DEFAULT_TARGET];
/** Default edge-tts / Azure voice of a target ("" when none is known). */
export const defaultVoice = (code) => targetFor(code).edge[0] || "";
/** The voice to really use: the saved one when it belongs to the target's language (its prefix, e.g. "fa-"), else the target's default. */
export const voiceFor = (code, saved) => {
  const t = targetFor(code);
  const v = String(saved || "");
  return t.edge.includes(v) || v.toLowerCase().startsWith(`${t.code}-`) ? v : t.edge[0] || "";
};
