// languageScreens.js — v1.5.5: the screens of the three language questions (the first three entries of Settings, and the welcome questions asked once at the start).
// What each choice means lives in pipeline/langQuestions.js (pure); this file only asks and prints.
import { say, askMenu } from "../utils/ui.js";
import { getSettings, saveSettings } from "../settings.js";
import { settingsLangs, checkPair, langName } from "../pipeline/languages.js";
import { Q1_TEXT, Q3_TEXT, quranExplain, keepAfterClash, KEEP_QURAN, audioLanguageChoices, keepChoices, keepPatch, keepValueOf, keepProblem } from "../pipeline/langQuestions.js";
import { chooseTarget } from "./targetScreen.js";

/** What the saved pair means, in one sentence after a change. */
function saidPair(s) {
  const L = settingsLangs(s);
  const kept = L.off ? (L.quran ? "only the Quranic verses are kept exactly as recorded" : "nothing is kept as recorded (the whole recording is dubbed)") : `${L.ignoreName} is kept exactly as recorded${L.quran ? ", and so are the Quranic verses" : ""}`;
  say.ok(`Saved: ${L.dubName} is translated and dubbed; ${kept}. Applies to videos you transcribe from now on.`);
  if (!L.mixedSplit && !L.off) say.info(`Note: ${L.dubName} and ${L.ignoreName} are written in the same letters, so lines that mix them are not split automatically — you split them by hand in step 2.`);
}

/** Question 1 — the language of the recordings. @returns {Promise<boolean>} true when something was saved */
export async function askAudioLanguage({ welcome = false } = {}) {
  const s = getSettings();
  const code = await askMenu(`${welcome ? "1 of 3 — " : ""}${Q1_TEXT}`, [...audioLanguageChoices(), { name: welcome ? "Skip — keep the current setting" : "← Cancel", value: null }], s.dubLang);
  if (!code) return false;
  const keep = keepValueOf(s);
  const problem = keep === code ? `${langName(code)} is now the language that is dubbed, so it can no longer also be kept as recorded.` : checkPair(code, keepPatch(keep).ignoreLang);
  if (problem) {
    // the language kept as recorded does not fit the new one (same letters, or it is the new language itself): it is replaced, and the person is told
    const instead = keepAfterClash(code);
    saveSettings({ dubLang: code, ...keepPatch(instead) });
    say.warn(`${problem} "Kept as recorded" was changed to ${instead === KEEP_QURAN ? "the Quranic verses" : "nothing"} — change it below if you want something else.`);
  } else saveSettings({ dubLang: code });
  saidPair(getSettings());
  return true;
}

/** Question 3 — what is kept exactly as recorded. */
export async function askKeep({ welcome = false } = {}) {
  const s = getSettings(); // (getSettings also sets the live target, which decides which languages can be kept)
  quranExplain(s.dubLang).forEach((l, i) => (i === 0 ? say.info(l) : say.plain(`  ${l}`)));
  const choices = keepChoices(s.dubLang, [s.targetLang]);
  const v = await askMenu(`${welcome ? "3 of 3 — " : ""}${Q3_TEXT}`, [...choices, { name: welcome ? "Skip — keep the current setting" : "← Cancel", value: null }], keepValueOf(s));
  if (v === null || v === undefined) return false;
  const problem = keepProblem(s.dubLang, v);
  if (problem) { say.err(`${problem} Nothing was changed.`); return false; }
  saveSettings(keepPatch(v));
  saidPair(getSettings());
  if (v === KEEP_QURAN) say.info("The verses are looked up in the text of the Quran in step 1; a passage that is not recognised as a verse is dubbed like the rest and marked \"?\" in the review file.");
  return true;
}

/** Question 2 — the language the dub should reach (the existing target picker). */
export const askTargetLanguage = () => chooseTarget();

/**
 * The questions that start the tool, once. Each can be skipped, and all of them can be asked again from Settings (they are its first three entries).
 * @returns {Promise<void>}
 */
export async function welcomeQuestions() {
  say.title("Welcome — three quick questions");
  say.plain("They set the languages for every video. You can change any of them later: they are the first three entries of Settings.");
  await askAudioLanguage({ welcome: true });
  say.plain("2 of 3 — the language you want to reach:");
  await askTargetLanguage();
  const s = getSettings();
  const problem = checkPair(s.dubLang, s.ignoreLang);
  if (problem) { // for example the same language as recording and as target
    say.warn(`${problem} Choose the language of the recordings again.`);
    await askAudioLanguage({ welcome: true });
  }
  await askKeep({ welcome: true });
  saveSettings({ welcomeDone: true });
  say.ok("Done. The main menu is next.");
}
