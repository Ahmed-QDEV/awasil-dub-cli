// voiceCatalog.js — v1.5.3: which languages each voice engine can speak, so the target-language picker can show "free local" entries (no key) next to "API" entries
// (with a key) and the tool can tell, before anything is sent, whether a chosen model speaks the chosen language. Pure data + small helpers; nothing here prints or calls a service.
//
// WHERE THE LISTS COME FROM (read from the providers' own pages; the lists change, so the tool asks the service itself when a key is saved — liveLanguages.js):
//   • ElevenLabs — the help-center page of the model list: Eleven v3 (about 85 languages), Multilingual v2 (29), Flash v2.5 (32).
//   • Fish Audio — docs "models overview": s2.1-pro and s2.1-pro-free = 83 languages, s2-pro = 80+, s1 = 13 languages. Only s1's list and a PART of the others (the
//     codes printed in the s2-pro model card) are known here; `complete: false` marks such a list, and the real number is shown beside it.
//   • Azure Speech — one default neural voice for each language listed below (the voice names are the ones edge-tts also uses); the service has more, and the live list
//     (voices/list of the region) shows all of them.
//   • Local engine (Meta MMS-TTS on this computer) — the five languages the tool has a model name for. Only Urdu has been tried end to end.
// A language that is not in a list is NOT assumed to work.

/** [code, English name, script]. The script decides the wording of the translation request (targets.js) and is the same family name languages.js uses. */
const ROWS = [
  ["af", "Afrikaans"], ["am", "Amharic", "ethiopic"], ["ar", "Arabic", "arabic"], ["as", "Assamese", "bengali"], ["ast", "Asturian"], ["az", "Azerbaijani"], ["be", "Belarusian", "cyrillic"],
  ["bg", "Bulgarian", "cyrillic"], ["bn", "Bengali", "bengali"], ["bo", "Tibetan", "tibetan"], ["br", "Breton"], ["bs", "Bosnian"], ["ca", "Catalan"], ["ceb", "Cebuano"], ["cs", "Czech"],
  ["cy", "Welsh"], ["da", "Danish"], ["de", "German"], ["el", "Greek", "greek"], ["en", "English"], ["es", "Spanish"], ["et", "Estonian"], ["eu", "Basque"], ["fa", "Persian", "arabic"],
  ["fi", "Finnish"], ["fil", "Filipino"], ["fr", "French"], ["ga", "Irish"], ["gl", "Galician"], ["gu", "Gujarati", "gujarati"], ["ha", "Hausa"], ["he", "Hebrew", "hebrew"],
  ["hi", "Hindi", "devanagari"], ["hr", "Croatian"], ["hu", "Hungarian"], ["hy", "Armenian", "armenian"], ["id", "Indonesian"], ["is", "Icelandic"], ["it", "Italian"], ["ja", "Japanese", "han"],
  ["jv", "Javanese"], ["ka", "Georgian", "georgian"], ["kk", "Kazakh", "cyrillic"], ["km", "Khmer", "khmer"], ["kn", "Kannada", "kannada"], ["ko", "Korean", "hangul"], ["ky", "Kirghiz", "cyrillic"],
  ["la", "Latin"], ["lb", "Luxembourgish"], ["ln", "Lingala"], ["lt", "Lithuanian"], ["lv", "Latvian"], ["mi", "Māori"], ["mk", "Macedonian", "cyrillic"], ["ml", "Malayalam", "malayalam"],
  ["mn", "Mongolian", "cyrillic"], ["mr", "Marathi", "devanagari"], ["ms", "Malay"], ["mt", "Maltese"], ["my", "Burmese", "burmese"], ["ne", "Nepali", "devanagari"], ["nl", "Dutch"],
  ["no", "Norwegian"], ["ny", "Chichewa"], ["oc", "Occitan"], ["or", "Odia", "odia"], ["pa", "Punjabi", "gurmukhi"], ["pl", "Polish"], ["ps", "Pashto", "arabic"], ["pt", "Portuguese"],
  ["ro", "Romanian"], ["ru", "Russian", "cyrillic"], ["sd", "Sindhi", "arabic"], ["sk", "Slovak"], ["sl", "Slovenian"], ["sn", "Shona"], ["so", "Somali"], ["sq", "Albanian"],
  ["sr", "Serbian", "cyrillic"], ["sv", "Swedish"], ["sw", "Swahili"], ["ta", "Tamil", "tamil"], ["te", "Telugu", "telugu"], ["tg", "Tajik", "cyrillic"], ["th", "Thai", "thai"],
  ["tr", "Turkish"], ["uk", "Ukrainian", "cyrillic"], ["ur", "Urdu", "arabic"], ["uz", "Uzbek"], ["vi", "Vietnamese"], ["yi", "Yiddish", "hebrew"], ["yo", "Yoruba"],
  ["yue", "Cantonese", "han"], ["zh", "Mandarin Chinese", "han"],
];
/** code → { name, script } for every language any engine below speaks. */
export const LANGS = Object.freeze(Object.fromEntries(ROWS.map(([code, name, script = "latin"]) => [code, Object.freeze({ name, script })])));
export const langKnown = (code) => Object.hasOwn(LANGS, String(code || "").toLowerCase());
export const langName = (code) => LANGS[String(code || "").toLowerCase()]?.name || String(code || "").toUpperCase();
export const langScript = (code) => LANGS[String(code || "").toLowerCase()]?.script || "latin";
/** Languages written without spaces between words (the translation request and the checks treat them differently). */
export const NO_SPACE = Object.freeze(["zh", "yue", "ja", "th", "my", "km", "bo"]);

/** Some services use another code for the same language. */
const ALIASES = { tl: "fil", jw: "jv", nb: "no", nn: "no", iw: "he", in: "id", ji: "yi" };
/** "pt-BR" / "ZH" / "jw" → the catalog code ("pt" / "zh" / "jv"); "" for nothing. */
export const normalizeCode = (raw) => {
  const base = String(raw || "").trim().toLowerCase().split(/[-_]/)[0];
  return ALIASES[base] || base;
};

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Local engine
// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** Languages the free local engine can speak (a model name for each is in targets.js). */
export const LOCAL_LANGS = Object.freeze(["ur", "fa", "ru", "en", "ar"]);
/** The ones tried end to end. */
export const TESTED_LANGS = Object.freeze(["ur"]);
export const isLocal = (code) => LOCAL_LANGS.includes(normalizeCode(code));
export const isTested = (code) => TESTED_LANGS.includes(normalizeCode(code));

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
// API engines
// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
const split = (s) => Object.freeze(s.trim().split(/\s+/));
const V3 = split(`af ar hy as ast az be bn bs bg my yue ca ceb ny hr cs da nl en et fil fi fr gl ka de el gu ha he hi hu is id ga it ja jv kn kk ky ko lv ln lt lb mk ms ml mt zh mi mr mn ne no oc or ps fa pl pt pa ro ru sr sd sk sl so es sw sv tg ta te th tr uk ur uz vi cy yo`);
const V2 = split("en ja zh de hi fr ko pt it es id nl tr fil pl sv bg ro ar cs el fi hr ms sk da ta uk ru");
const FLASH = Object.freeze([...V2, "hu", "no", "vi"]);
const S1 = split("en zh ja de fr es ko ar ru nl it pl pt");
// Fish s2-pro: the codes its model card prints (the card says "80+" and cuts the list; s2.1-pro says 83). A PART of the real list.
const FISH_PART = split(`ja en zh ko es pt ar ru fr de sv it tr no nl cy eu ca da gl ta hu fi pl et hi la ur th vi jv bn yo cs sw he ms uk id kk bg lv my fil sk ne fa af el bo hr ro sn mi yi am be km is az sd br sq`);

/**
 * One entry per (provider, model). `count` is what the provider states; `langs` is what this tool knows; `complete` = langs is the whole list.
 * `setting` = the saved setting that holds the model (null = the provider has no model choice here).
 */
export const API_MODELS = Object.freeze([
  { provider: "elevenlabs", providerLabel: "ElevenLabs", keyName: "elevenlabs", model: "eleven_v3", label: "Eleven v3", setting: "elevenlabsModel", count: V3.length, langs: V3, complete: true, note: "the only ElevenLabs model that speaks Urdu · paid plan for API use" },
  { provider: "elevenlabs", providerLabel: "ElevenLabs", keyName: "elevenlabs", model: "eleven_multilingual_v2", label: "Multilingual v2", setting: "elevenlabsModel", count: V2.length, langs: V2, complete: true, note: "29 languages (no Urdu, no Persian)" },
  { provider: "elevenlabs", providerLabel: "ElevenLabs", keyName: "elevenlabs", model: "eleven_flash_v2_5", label: "Flash v2.5", setting: "elevenlabsModel", count: FLASH.length, langs: FLASH, complete: true, note: "fast and cheaper · 32 languages (no Urdu, no Persian)" },
  { provider: "fishaudio", providerLabel: "Fish Audio", keyName: "fishaudio", model: "s2.1-pro-free", label: "s2.1-pro-free", setting: "fishModel", count: 83, langs: FISH_PART, complete: false, note: "free developer model (fair use) · 83 languages" },
  { provider: "fishaudio", providerLabel: "Fish Audio", keyName: "fishaudio", model: "s2.1-pro", label: "s2.1-pro", setting: "fishModel", count: 83, langs: FISH_PART, complete: false, note: "paid production model · 83 languages" },
  { provider: "fishaudio", providerLabel: "Fish Audio", keyName: "fishaudio", model: "s2-pro", label: "s2-pro", setting: "fishModel", count: 80, langs: FISH_PART, complete: false, note: "previous generation · 80+ languages" },
  { provider: "fishaudio", providerLabel: "Fish Audio", keyName: "fishaudio", model: "s1", label: "s1", setting: "fishModel", count: S1.length, langs: S1, complete: true, note: "retired at the end of 2026 · 13 languages" },
  { provider: "azure", providerLabel: "Azure Speech", keyName: "azure", model: "neural", label: "Neural voices", setting: null, count: 0, langs: null, complete: false, note: "needs the region of your Speech resource" },
]);

/** Default Azure neural voice per language (documented voice names; the live list of the region confirms them). */
export const AZURE_VOICE = Object.freeze({
  af: "af-ZA-WillemNeural", am: "am-ET-AmehaNeural", ar: "ar-SA-HamedNeural", az: "az-AZ-BabekNeural", bg: "bg-BG-BorislavNeural", bn: "bn-BD-PradeepNeural", bs: "bs-BA-GoranNeural",
  ca: "ca-ES-EnricNeural", cs: "cs-CZ-AntoninNeural", cy: "cy-GB-AledNeural", da: "da-DK-JeppeNeural", de: "de-DE-ConradNeural", el: "el-GR-NestorasNeural", en: "en-US-GuyNeural",
  es: "es-ES-AlvaroNeural", et: "et-EE-KertNeural", fa: "fa-IR-FaridNeural", fi: "fi-FI-HarriNeural", fil: "fil-PH-AngeloNeural", fr: "fr-FR-HenriNeural", ga: "ga-IE-ColmNeural",
  gl: "gl-ES-RoiNeural", gu: "gu-IN-NiranjanNeural", he: "he-IL-AvriNeural", hi: "hi-IN-MadhurNeural", hr: "hr-HR-SreckoNeural", hu: "hu-HU-TamasNeural", hy: "hy-AM-HaykNeural",
  id: "id-ID-ArdiNeural", is: "is-IS-GunnarNeural", it: "it-IT-DiegoNeural", ja: "ja-JP-KeitaNeural", jv: "jv-ID-DimasNeural", ka: "ka-GE-GiorgiNeural", kk: "kk-KZ-DauletNeural",
  km: "km-KH-PisethNeural", kn: "kn-IN-GaganNeural", ko: "ko-KR-InJoonNeural", lt: "lt-LT-LeonasNeural", lv: "lv-LV-NilsNeural", mk: "mk-MK-AleksandarNeural", ml: "ml-IN-MidhunNeural",
  mn: "mn-MN-BataaNeural", mr: "mr-IN-ManoharNeural", ms: "ms-MY-OsmanNeural", mt: "mt-MT-JosephNeural", my: "my-MM-ThihaNeural", ne: "ne-NP-SagarNeural", nl: "nl-NL-MaartenNeural",
  no: "nb-NO-FinnNeural", pl: "pl-PL-MarekNeural", ps: "ps-AF-GulNawazNeural", pt: "pt-BR-AntonioNeural", ro: "ro-RO-EmilNeural", ru: "ru-RU-DmitryNeural", sk: "sk-SK-LukasNeural",
  sl: "sl-SI-RokNeural", so: "so-SO-MuuseNeural", sq: "sq-AL-IlirNeural", sr: "sr-RS-NicholasNeural", sv: "sv-SE-MattiasNeural", sw: "sw-KE-RafikiNeural", ta: "ta-IN-ValluvarNeural",
  te: "te-IN-MohanNeural", th: "th-TH-NiwatNeural", tr: "tr-TR-AhmetNeural", uk: "uk-UA-OstapNeural", ur: "ur-PK-AsadNeural", uz: "uz-UZ-SardorNeural", vi: "vi-VN-NamMinhNeural",
  zh: "zh-CN-YunxiNeural",
});
/** The default Azure / edge-tts voice of a language ("" when none is known). */
export const azureVoiceFor = (code) => AZURE_VOICE[normalizeCode(code)] || "";
const AZURE_LANGS = Object.freeze(Object.keys(AZURE_VOICE));

export const apiModel = (provider, model) => API_MODELS.find((m) => m.provider === provider && m.model === model) || null;
export const apiModelsOf = (provider) => API_MODELS.filter((m) => m.provider === provider);
export const PROVIDER_IDS = Object.freeze([...new Set(API_MODELS.map((m) => m.provider))]);

/** The language codes of one model: `live` (from the service itself, see liveLanguages.js) wins over the documented list. */
export function languagesOf(provider, model, live = null) {
  const m = apiModel(provider, model);
  if (!m) return { codes: [], source: "unknown", complete: false, count: 0 };
  if (live?.codes?.length) return { codes: [...new Set(live.codes)], source: "live", complete: true, count: new Set(live.codes).size };
  if (provider === "azure") return { codes: [...AZURE_LANGS], source: "documented", complete: false, count: AZURE_LANGS.length };
  return { codes: [...m.langs], source: "documented", complete: m.complete, count: m.complete ? m.langs.length : Math.max(m.count, m.langs.length) };
}

/**
 * Does the model speak the language?  true / false, or null when the list is only partial and the language is not on it (cannot tell).
 * @param {{codes:string[], complete:boolean}} [list] pass a live list to check against it
 */
export function supports(provider, model, code, list = null) {
  const c = normalizeCode(code);
  const l = list || languagesOf(provider, model);
  if (l.codes.includes(c)) return true;
  return l.complete ? false : null;
}

/** The API models that speak `code` (a partially known list counts only for the codes it holds). Azure speaks it when a default voice is known. */
export const modelsForLanguage = (code) => API_MODELS.filter((m) => supports(m.provider, m.model, code) === true);

/** Every language at least one API model speaks, by name. */
export const apiLanguageCodes = () => [...new Set(API_MODELS.flatMap((m) => languagesOf(m.provider, m.model).codes))].filter(langKnown).sort((a, b) => langName(a).localeCompare(langName(b)));

/**
 * The entries of the target-language menu: the free local ones first (no key), then every language an API can speak (marked with a key).
 * A language may be in both groups.
 * @returns {{kind:"local"|"api", code:string, name:string, tested?:boolean, models?:number}[]}
 */
export function pickerEntries() {
  const local = LOCAL_LANGS.map((code) => ({ kind: "local", code, name: langName(code), tested: isTested(code) })).sort((a, b) => (b.tested - a.tested) || a.name.localeCompare(b.name));
  const api = apiLanguageCodes().map((code) => ({ kind: "api", code, name: langName(code), models: modelsForLanguage(code).length }));
  return [...local, ...api];
}

/** Text of the menu line of one entry. A key sign stands next to the API languages only. */
export const entryLabel = (e) => (e.kind === "local"
  ? `${e.name} [${e.code}] — free, on this computer${e.tested ? "  (tested)" : "  (not tested yet)"}`
  : `🔑 ${e.name} [${e.code}] — API · ${e.models} model${e.models === 1 ? "" : "s"}`);

/** Short lines that list the languages of one model. `max` names are shown, the rest is counted. */
export function languageLines(provider, model, live = null, { max = 40 } = {}) {
  const l = languagesOf(provider, model, live);
  const m = apiModel(provider, model);
  const names = l.codes.map((c) => langName(c)).sort((a, b) => a.localeCompare(b));
  const head = `${m ? `${m.providerLabel} ${m.label}` : model}: ${l.complete ? l.count : `${names.length} listed here (the provider says ${m && m.count ? m.count : "more"}${provider === "azure" ? " voices in many more languages" : ""})`} language${l.count === 1 ? "" : "s"} — ${l.source === "live" ? "list asked from the service just now" : "documented list"}`;
  const shown = names.slice(0, max).join(", ") + (names.length > max ? ` … (+${names.length - max} more)` : "");
  const lines = [head, shown];
  if (!l.complete && l.source !== "live") lines.push("This list may be shorter than the real one: save the key and the tool asks the service itself.");
  return lines;
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Live lists (the reply of the services, parsed leniently)
// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
/** ElevenLabs GET /v1/models → Map(model_id → codes). Lenient: unknown shapes give an empty map. */
export function parseElevenModels(json) {
  const out = new Map();
  const list = Array.isArray(json) ? json : Array.isArray(json?.models) ? json.models : [];
  for (const m of list) {
    const id = m?.model_id;
    if (!id) continue;
    const codes = (Array.isArray(m.languages) ? m.languages : []).map((l) => normalizeCode(typeof l === "string" ? l : l?.language_id)).filter(Boolean);
    if (codes.length) out.set(String(id), [...new Set(codes)]);
  }
  return out;
}

/** Azure GET cognitiveservices/voices/list → { codes, voices: Map(code → ShortName[]) }. */
export function parseAzureVoices(json) {
  const voices = new Map();
  for (const v of Array.isArray(json) ? json : []) {
    const short = String(v?.ShortName || "");
    const code = normalizeCode(v?.Locale || short);
    if (!short || !code) continue;
    voices.set(code, [...(voices.get(code) || []), short]);
  }
  return { codes: [...voices.keys()], voices };
}

// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
// What choosing an entry changes in the settings
// ------------------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * The settings patch (and notices) for choosing a target language with an engine. Pure.
 * @param {object} s current settings
 * @param {{kind:"local"|"api", code:string, provider?:string, model?:string}} choice
 * @returns {{ok:boolean, problem?:string, patch?:object, notices:string[]}}
 */
export function planTargetChange(s, choice) {
  const code = normalizeCode(choice?.code);
  const notices = [];
  if (!langKnown(code)) return { ok: false, problem: `${choice?.code} is not a language this tool knows.`, notices };
  if (code === String(s.dubLang || "").toLowerCase()) {
    return { ok: false, problem: `${langName(code)} is also the language to translate. Change that one first (Step 1 settings), or pick another target.`, notices };
  }
  const patch = { targetLang: code, targetEngine: choice.kind === "api" ? "api" : "local" };
  const voice = azureVoiceFor(code);
  patch.azureVoice = voice;
  if (choice.kind === "local") {
    patch.ttsVoice = voice;
  } else {
    if (!choice.provider || !apiModel(choice.provider, choice.model)) return { ok: false, problem: "Choose a voice model.", notices };
    const m = apiModel(choice.provider, choice.model);
    patch.ttsProvider = choice.provider;
    if (m.setting) patch[m.setting] = choice.model;
    patch.ttsVoice = voice;
    const has = supports(choice.provider, choice.model, code);
    if (has === null) notices.push(`${m.providerLabel} ${m.label} is not confirmed for ${langName(code)} in this tool's list. The service decides; listen to the first piece before the rest.`);
  }
  // The language that is left as recorded cannot be the target: Arabic is ignored by default, so choosing Arabic as the target switches "ignore" off.
  if (String(s.ignoreLang || "").toLowerCase() === code) {
    patch.ignoreLang = "off";
    notices.push(`${langName(code)} was the language kept as recorded. Now that it is the target, nothing is kept as recorded (the whole recording is dubbed). Change it in Step 1 settings if you want another language kept.`);
  }
  return { ok: true, patch, notices };
}

/** One line that says what the settings hold now: "Arabic [ar] — 🔑 ElevenLabs · Eleven v3" or "Urdu [ur] — free local engine". */
export function targetSummary(s) {
  const code = normalizeCode(s.targetLang || "ur");
  if (s.targetEngine === "api") {
    const m = apiModel(s.ttsProvider, s.ttsProvider === "elevenlabs" ? s.elevenlabsModel : s.ttsProvider === "fishaudio" ? s.fishModel : "neural");
    return `${langName(code)} [${code}] — 🔑 ${m ? `${m.providerLabel} · ${m.label}` : String(s.ttsProvider || "API")}`;
  }
  return `${langName(code)} [${code}] — free local engine${isTested(code) ? "" : " (not tested yet)"}`;
}
