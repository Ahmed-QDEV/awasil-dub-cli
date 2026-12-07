// targets.js — v1.1.0: the language the speech is dubbed INTO (the TARGET). Urdu is the default and the only one tested end to end;
// Persian, Russian, English and Chinese are added by design and NOT tested yet. Everything that differs per target language lives in this table:
// the words of the translation prompt, the written form checks, and the default voices. Pure data + two tiny helpers.
//
// `spaced`    — words are separated by spaces (false for Chinese: the "no spaces" check and the word-by-word caption split need another rule)
// `latinOk`   — Latin letters are normal in the written text (English only); otherwise Latin words left in a line are warned about
// `script`    — the writing system (same names as languages.js); `edge` — free edge-tts voices (first = default); `mms` — Meta MMS-TTS model for the local offline helper (null = none known)
// `asr`       — Whisper language code used to listen to the finished speech; `terms`/`punct`/`numbers`/`spacing` fill the translation prompt.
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
  zh: {
    code: "zh", name: "Chinese", script: "han", spaced: false, latinOk: false, asr: "zh",
    scriptLabel: "Simplified Chinese characters", terms: "its usual Chinese rendering (for example 伊赫法, 伊德嘎姆 …) — never Latin letters", punct: "(。，？！)", numbers: "Chinese characters",
    spacing: "no spaces between Chinese characters (Chinese is written without spaces); use Chinese punctuation to separate phrases",
    edge: ["zh-CN-YunxiNeural", "zh-CN-XiaoxiaoNeural", "zh-CN-YunjianNeural"], mms: null,
  },
};
export const DEFAULT_TARGET = "ur";
export const targetCodes = () => Object.keys(TARGETS);
/** The table entry for `code` (Urdu for an unknown or empty code). */
export const targetFor = (code) => TARGETS[String(code || "").toLowerCase()] || TARGETS[DEFAULT_TARGET];
/** Default edge-tts / Azure voice of a target. */
export const defaultVoice = (code) => targetFor(code).edge[0];
/** The voice to really use: the saved one when it belongs to the target's language (its prefix, e.g. "fa-"), else the target's default. */
export const voiceFor = (code, saved) => {
  const t = targetFor(code);
  const v = String(saved || "");
  return t.edge.includes(v) || v.toLowerCase().startsWith(`${t.code}-`) ? v : t.edge[0];
};
