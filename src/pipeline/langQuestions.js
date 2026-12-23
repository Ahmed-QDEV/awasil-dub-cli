// langQuestions.js — v1.5.5: the three questions that start the tool and head the Settings list:
//   1. which language is spoken in the recordings (translated and dubbed),
//   2. which language the dub should reach (the target picker, targetScreen.js),
//   3. what is kept exactly as recorded: nothing, the Quranic verses, or a language.
// This file holds the choices, the wording and the mapping to the settings (pure, no printing); workflow/languageScreens.js asks.
import { LANGUAGES, ignoreLanguagesFor, OFF, shortAccuracy, langName, checkPair } from "./languages.js";

export const KEEP_NOTHING = "none";
export const KEEP_QURAN = "quran";

export const Q1_TEXT = "Which language is spoken in the videos or audio you will upload? (This is the language that is translated and dubbed.)";
export const Q3_TEXT = "Is there anything you want to leave exactly as it is, not dubbed?";
/** Why the Quranic verses are kept (shown with question 3 and when the option is chosen). */
export const QURAN_EXPLAIN = [
  "Quranic verses: in this tool we found that verses are dubbed badly — the wording comes out stiff and the pronunciation is not correct.",
  "So the voice that recites the verses correctly is left exactly as it is, and the rest of the speech is cut out and dubbed.",
  "The verses are recognised from their words and checked against the text of the Quran; the review file then shows their exact text.",
];

/** v1.6.0: an Arabic recording holds the verses INSIDE the speech, so they are found there and split from the words around them. */
export const QURAN_EXPLAIN_ARABIC = "In an Arabic recording a verse said inside a sentence is split from the words around it; the cut times are an estimate (marked \"?\"): listen to those lines in step 2.";
/** The explanation shown with question 3 for the dubbed language `dub`. */
export const quranExplain = (dub = "en") => (String(dub) === "ar" ? [...QURAN_EXPLAIN, QURAN_EXPLAIN_ARABIC] : QURAN_EXPLAIN);
/** What replaces "kept as recorded" when the dubbed language changes to the very language that was kept: for Arabic, the Quranic verses (the natural choice for an Arabic lecture); otherwise nothing. */
export const keepAfterClash = (newDub) => (String(newDub) === "ar" ? KEEP_QURAN : KEEP_NOTHING);

/** The menu of question 1: every language that can be translated and dubbed. A language over the accuracy limit says so, with what it means. */
export const audioLanguageChoices = () => LANGUAGES.map((l) => {
  const a = shortAccuracy(l.code);
  return { name: `${l.name} (${l.code}) — ${a.label}`, value: l.code, ...(a.hint ? { hint: a.hint } : {}) };
});

/** The menu of question 3 for the dubbed language `dub`. A language that is the target can never be kept (the caller passes the target code in `exclude`). */
export function keepChoices(dub = "en", exclude = []) {
  return [
    { name: "Quranic verses", value: KEEP_QURAN, hint: "The recitation stays exactly as recorded; everything else is dubbed" },
    { name: "Nothing — dub the whole recording", value: KEEP_NOTHING },
    ...ignoreLanguagesFor(dub).filter((l) => !exclude.includes(l.code)).map((l, i) => ({ name: `${l.name} (${l.code})`, value: l.code, ...(i === 0 ? { heading: "A whole language — every word of it stays as recorded" } : {}) })),
  ];
}

/** The settings behind a choice of question 3. */
export function keepPatch(value) {
  if (value === KEEP_QURAN) return { ignoreLang: OFF, ignoreQuran: true };
  if (value === KEEP_NOTHING) return { ignoreLang: OFF, ignoreQuran: false };
  return { ignoreLang: String(value), ignoreQuran: false };
}
/** The choice that the settings hold now (what question 3 starts on). */
export function keepValueOf(s) {
  const lang = String(s?.ignoreLang ?? "ar").toLowerCase();
  if (lang === OFF || lang === "") return s?.ignoreQuran ? KEEP_QURAN : KEEP_NOTHING;
  return lang;
}
/** The line of the Settings list. */
export function keepSummary(s) {
  const lang = String(s?.ignoreLang ?? "ar").toLowerCase();
  const quran = Boolean(s?.ignoreQuran);
  if (lang === OFF || lang === "") return quran ? "Quranic verses (the rest is dubbed)" : "nothing — the whole recording is dubbed";
  return `${langName(lang)} [${lang}]${quran ? " + Quranic verses" : ""}`;
}
/** A problem with the pair of the dubbed language and the choice of question 3, or null. */
export const keepProblem = (dub, value) => checkPair(dub, keepPatch(value).ignoreLang);
