// stages.js — the menu steps. Numbering: 1 Transcribe · 2 Review (also builds the translation request) · 3 Urdu audio + assembly · 4 Video editing (src/captions/).
// Lip-sync lives here (lipSync) but since v0.15.0 it is opened from inside STEP 4 "Video editing" → part 4 (export); it used to be menu item 4 itself.
import { voiceFor, targetFor } from "../pipeline/targets.js";
import { supports } from "../pipeline/voiceCatalog.js";
import { runPreview } from "./preview.js";
import { dubBaseName, describeDub } from "../pipeline/naming.js";
import { stepReport, step3Facts } from "../pipeline/summary.js";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import config from "../config.js";
import { getSettings, saveSettings } from "../settings.js";
import { log } from "../utils/logger.js";
import { say, status, askMenu, askConfirm, askFile, askText, askSecret, pause, runInstall } from "../utils/ui.js";
import { resolveWhisperInvocation } from "../utils/whisperLocator.js";
import { formatDuration, formatTime } from "../utils/time.js";
import { createJob, findResumableJob, jobPath, listJobs, loadJob, readJson, writeJson, saveJob, statusAtLeast, statusLabel, tidyAllJobs } from "../jobs.js";
import { transcribeJob } from "../pipeline/transcribe.js";
import { cleanChoices, normaliseCleanMode } from "../pipeline/analysisFilter.js";
import { timedOp } from "../utils/opClock.js";
import { slowdownSummary, buildWarpedAudio, buildWarpedVideo } from "../pipeline/slowdown.js";
import { planBalanced, tierSummary } from "../pipeline/fitting.js";
import { MIX_STYLES, normaliseMixStyle, natgeoOptions, natgeoSummary, isUnderlayStyle } from "../pipeline/natgeo.js";
import { parseReview, renderReview } from "../pipeline/reviewFile.js";
import { findMixedLines, repairMixed } from "../pipeline/autofix.js";
import { jobLangs, settingsLangs, checkPair } from "../pipeline/languages.js";
import { parseCustomPhrases } from "../pipeline/keepPhrases.js";
import { pickPython } from "../utils/python.js";
import { frameLevels, uncoveredSound } from "../pipeline/levels.js";
import { buildScript, linesOf, splitParts, renderRequest, parseTranslation, checkMerges, isUnfilled, scriptChanges, PLACEHOLDER } from "../pipeline/promptBuilder.js";
import { buildTimeline } from "../pipeline/timeline.js";
import { exportTtsTexts, findTtsAudio, writeReadme, writeHelperScripts } from "../pipeline/ttsExport.js";
import { prepareUrdu, speechTargetLufs, renderDub, removeDraftFiles } from "../pipeline/assemble.js";
import { pickReference, buildReference } from "../pipeline/voiceRef.js";
import { SEEDVC_COMMIT, seedVcDirOf, checkSeedVc, applyPrepare, planSetup, hasWinget, pythonInstallCommand, commandText, gitHead, CUDA_TORCH_EXAMPLE, SEEDVC_PYTHON_HINT, SEEDVC_PYTHON_OK, SEEDVC_PYTHON_AUTO, findCompatiblePython, envPythonOf } from "../pipeline/seedVcSetup.js";
import { VC_PARAMS, ENGINES, engineOf, vcDirOf, referencePath, applyConverted, staleOutdated, convertAll, discardConverted } from "../pipeline/voiceConvert.js";
import { checkMeanVc, planDownloads, installMeanVc, manualRoute } from "../pipeline/meanVcSetup.js";
import { fmtSize, sizeText, listComponents } from "../pipeline/downloads.js";
import { formatEta } from "../pipeline/eta.js";
import { ffmpeg } from "../utils/ffmpeg.js";
import { matchTone, toneSummary } from "../pipeline/toneMatch.js";
import { matchRoom, roomSummary } from "../pipeline/roomMatch.js";
import { listVoices, saveVoice } from "../pipeline/voiceLibrary.js";
import { probeVideo, muxDub, colorWarning } from "../pipeline/video.js";
import { planSegments, exportSegments, findDone, composeLipsync } from "../pipeline/lipsync.js";
import { wav2lipDirOf, wav2lipEnvDirOf, checkWav2Lip, setupCommands as wav2lipCommands, fetchWeights, runWav2Lip, hasNvidia, hasGit, WAV2LIP_FILES, WAV2LIP_COMMIT } from "../pipeline/wav2lipSetup.js";
import { qualityOf } from "../pipeline/wav2lipPatch.js";
import { enhanceOn, enhanceWeight, enhanceLevelOf, enhanceEnv, checkGfpgan, setupCommands as gfpganCommands, patchBasicsr, GFPGAN_FILE } from "../pipeline/gfpganSetup.js";
import { latentSyncVariant, localEngineChoices, latentSyncDirOf, latentSyncEnvDirOf, checkLatentSync, setupCommands as latentSyncCommands, runLatentSync, findLatentSyncPython, LATENTSYNC_COMMIT, LATENTSYNC_PYTHON_OK } from "../pipeline/latentSyncSetup.js";
import { cachedGpu } from "../utils/hardware.js";
import { LIPSYNC_PROVIDERS, SYNC_FALLBACK_MODELS, HEYGEN_RATES } from "../api/lipsyncProviders.js";
import { archiveResults } from "../pipeline/lipsyncRuns.js";
import { freeStem, latestLipVideo, nextLipName } from "../pipeline/safeNames.js";
import { wav2lipTag, latentSyncTag, serviceTag, sameTag, describeTagChange } from "../pipeline/lipsyncTag.js";
import { runLipsyncApi, pendingSegments, describeUpload } from "../api/lipsyncRun.js";
import { planSchedule } from "../pipeline/schedule.js";
import { analyzeTiming, formatReport } from "../pipeline/report.js";
import { hasKey, setKey, getKey } from "../api/keys.js";
import { listVoices as listElevenVoices, cloneVoice, describeVoice } from "../api/elevenVoices.js";
import { listFishVoices, cloneFishVoice, describeFishVoice } from "../api/fishVoices.js";
import { TRANSLATE_PROVIDERS } from "../api/aiProviders.js";
import { translateWithApi } from "../api/translateRun.js";
import { TTS_PROVIDERS, isFishCloud, checkFishReferenceId } from "../api/ttsProviders.js";
import { checkVoiceLock, writeVoiceLock, restoreVoice, staleAllAudio, voiceIdentity } from "../api/voiceLock.js";
import { createLineSplitter } from "../utils/lineSplit.js";
import * as FL from "../pipeline/finalLine.js";
import { QURAN_CREDIT } from "../pipeline/quran.js";
import { generateTts, planTts } from "../api/ttsRun.js";
import { buildBlocks } from "../pipeline/blocks.js";
import { exportBlocks, findBlockAudio, splitBlock } from "../pipeline/blockRun.js";

// ------------------------------------------------------------------------------------------
async function pickJob(minStatus, what) {
  const tidied = tidyAllJobs(); // Batch v0.12.0: jobs made by an older version get their internal files moved into operations/
  if (tidied) say.info(`${tidied} job folder(s) from an older version were tidied: the files you never touch were moved into their "operations" folder. Nothing was deleted or changed.`);
  const jobs = listJobs().filter((j) => j.kind !== "text" && statusAtLeast(j, minStatus));
  if (!jobs.length) return offerEarlier(minStatus, what);
  if (jobs.length === 1) { // v1.2.3: one video only → no question with a single answer
    say.info(`Video: ${jobs[0].id}   [${statusLabel(jobs[0])}]`);
    return jobs[0];
  }
  const id = await askMenu("Which video?", [
    ...jobs.map((j) => ({ name: `${j.id}   [${statusLabel(j)}]`, value: j.id })),
    { name: "← Back", value: null },
  ]);
  return id ? jobs.find((j) => j.id === id) : null;
}

/**
 * v1.5.3: the steps can be started in any order. A step that finds nothing ready does not stop: it offers to do what is missing — continue a video at the step it needs, start
 * from a new video, or (step 3) speak a text with no video at all. Returns the job to go on with, or null.
 */
async function offerEarlier(minStatus, what) {
  say.warn(`Nothing is ready for this step yet (${what}).`);
  const needsStep2 = ["prompted", "dubbed"].includes(minStatus);
  const resume = needsStep2 ? listJobs().filter((j) => j.kind !== "text" && ["transcribed", "reviewed"].includes(j.status)) : [];
  const c = await askMenu("What now?", [
    ...resume.map((j) => ({ name: `Continue ${j.id}  [${statusLabel(j)}]  with step 2 (review and translation request)`, value: `job:${j.id}` })),
    { name: "Start with a new video: step 1 (transcribe)", value: "step1" },
    ...(minStatus === "prompted" ? [{ name: "Speak a text instead (no video, no transcription)", value: "text" }] : []),
    { name: "← Back", value: null },
  ]);
  if (!c) return null;
  if (c === "text") { const { textToVoice } = await import("./textVoice.js"); await textToVoice(); return null; }
  let job = null;
  if (c === "step1") {
    job = await step1();
    if (job && needsStep2) { await step2(job); job = loadJob(job.id); }
  } else {
    await step2(loadJob(c.slice(4)));
    job = loadJob(c.slice(4));
  }
  // a step that already went on to the later steps (its own "continue?" question) has done the work: nothing is run twice
  if (!job || !statusAtLeast(job, minStatus) || (job.status === "dubbed" && minStatus === "prompted")) return null;
  return job;
}

function openInEditor(file) {
  try {
    const cmd = process.platform === "win32" ? ["cmd", ["/c", "start", "", file]] : process.platform === "darwin" ? ["open", [file]] : ["xdg-open", [file]];
    spawn(cmd[0], cmd[1], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
  } catch { /* the path is printed anyway */ }
}

// ------------------------------------------------------------------------------------------
// STEP 1 — transcribe (English + Arabic, each word in its own language)
// ------------------------------------------------------------------------------------------
// v1.0.0: a long operation reports the machine's clock when it took more than a minute; the picture slowed by the timeline warp is kept here
/** v1.2.0: runs a processing/download operation and prints ONE line at its end: 🕐 label — started HH:MM:SS · ended HH:MM:SS (took …). */
const T = (label, fn) => timedOp(label, fn, { print: say.clock });
const SLOWED_VIDEO = "video_slowed.mp4";
/** The picture the dub's timeline belongs to: the slowed copy when step 3 had to slow the picture, otherwise the source video. */
export const timelineVideoOf = (job) => (job.slowed?.windows > 0 && fs.existsSync(jobPath(job, "work", SLOWED_VIDEO)) ? jobPath(job, "work", SLOWED_VIDEO) : job.sourcePath);

/**
 * `auto` (v1.3.0, the automatic mode): { file } — no questions: the file is given, the cleaning is the setting's. Returns the finished job, or null when nothing was made.
 * An interrupted transcription of the same file is continued automatically (no option for it): finished chunks are not transcribed again.
 */
export async function step1(auto = null) {
  say.title("STEP 1 — Transcribe the video or the audio");
  if (spawnSync(config.audio.ffmpegBin, ["-version"]).error) { say.err("FFmpeg is not installed / not on PATH."); return null; }
  if (!resolveWhisperInvocation().found) { say.err("Transcription engine missing. Install it with:"); say.cmd("pip install -U whisper-ctranslate2"); return null; }

  const file = auto ? auto.file : await askFile("Video or audio path? (drag the file here, empty = back):", { extensions: config.audio.extensions });
  if (!file) return null;
  const s = getSettings();
  // v1.0.0: wind and rumble are mistaken for speech by the silence detector and by Whisper. Only the copy used for FINDING the words is cleaned; the original sound is never changed.
  s.analysisClean = auto ? normaliseCleanMode(s.analysisClean) : await askMenu(
    "Clean the recording before the words are extracted? (only the copy used for finding the words — your original sound is never changed)",
    cleanChoices(), normaliseCleanMode(s.analysisClean),
  );
  try { saveSettings({ analysisClean: s.analysisClean }); } catch (e) { log(`could not save analysisClean: ${e.message}`); } // the last answer is the next default
  const L1 = settingsLangs(s);
  const pairProblem = checkPair(s.dubLang, s.ignoreLang);
  if (pairProblem) { say.err(`${pairProblem} Fix it in Settings.`); return null; }
  say.info(`Models: text = ${s.whisperModel}, language detection = ${L1.off ? "not needed" : s.detectModel} · dubbed: ${L1.dubName} · ignored: ${L1.off ? "nothing (the whole recording is dubbed)" : L1.ignoreName} · silence ${s.silenceDb} dB  (change in Settings)`);
  // Batch v0.9.0: no "Start?" question any more (it is not needed) — the time left is shown while it works. A model never used before is downloaded first.
  // v1.0.0: say how big the download is, and only when the model is really not on this computer yet
  const rowsNow = listComponents(s);
  for (const m of [...new Set([s.whisperModel, s.detectModel])]) {
    const row = rowsNow.find((r) => r.id === `whisper-${m}`);
    if (row && !row.installed) say.info(`The Whisper model "${m}" is not on this computer yet: it is downloaded the first time (${sizeText(row.id)}) and that can take a while.`);
  }

  // v1.3.0: the same file was started before and stopped → continue that job (its finished passes are kept when nothing they depend on changed)
  const resumable = findResumableJob(file);
  if (resumable) say.info(`Resuming the interrupted transcription of this file (${resumable.id}): the chunks that were already transcribed are not done again.`);
  const job = resumable || createJob(file);
  try {
    const { stats, warnings, speeds } = await T("Transcription", () => transcribeJob({ job, settings: s, onStatus: (t) => { status(null); say.info(t); }, onLine: status, log }));
    status(null);
    try { saveSettings({ speedHints: speeds }); } catch (e) { log(`could not save speedHints: ${e.message}`); } // a first estimate for the next run
    for (const w of warnings) say.warn(w);
    if (stats.quran) {
      say.info(`Quranic recitation recognised in ${stats.quran} place${stats.quran === 1 ? "" : "s"}${stats.quranSplit ? ` (${stats.quranSplit} cut out of a longer sentence)` : ""}. In the review file only the words that are spoken are shown, as the exact text of the Quran, and they stay in the original voice. Lines marked "?" are estimates — listen to them.`);
      say.info(QURAN_CREDIT);
    }
    say.plain(`Review file: ${say.path(jobPath(job, "review.txt"))}`);
    say.final(FL.transcribeDone({ units: stats.units, en: stats.en, ar: stats.ar, uncertain: stats.uncertain, dubName: L1.dubName, ignoreName: L1.ignoreName, off: L1.off, quran: stats.quran || 0 }));
    return job;
  } catch (e) {
    status(null);
    say.err(e.message);
    log(`step1 failed: ${e.stack}`);
    say.info(`Nothing is lost: the job folder is ${jobPath(job, "")} — run step 1 again on the same file and it continues from where it stopped.`);
    return null;
  }
}

// ------------------------------------------------------------------------------------------
// STEP 2 — human review
// ------------------------------------------------------------------------------------------
export async function step2(preset) {
  say.title("STEP 2 — Review the transcript");
  const job = preset || (await pickJob("transcribed", "run step 1 first"));
  if (!job) return;
  const file = jobPath(job, "review.txt");
  const L = jobLangs(job); // the languages THIS job was transcribed with (not necessarily today's settings)
  const backup = jobPath(job, "work", "review.original.txt");
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);

  await offerRepair(job, file);
  await offerCoverage(job, file);

  say.plain(`Open and edit this file in any text editor (Notepad works):\n  ${say.path(file)}`);
  say.info(`Fix wrong words, fix the ${L.labels.ar}/${L.labels.en} tags, adjust the times of the ${L.off ? L.dubName : L.ignoreName} lines, then remove the "?" marks you have checked.`);
  if (await askConfirm("Open it now in your default editor?")) openInEditor(file);

  for (;;) {
    await pause("Press Enter when you have saved your edits");
    const { units, issues } = parseReview(fs.readFileSync(file, "utf8"), { duration: job.duration, L });
    const errors = issues.filter((i) => i.level === "error");
    for (const i of issues) (i.level === "error" ? say.err : say.warn)(`line ${i.line}: ${i.message}`);
    const unsure = fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => /\]\s*[A-Za-z]{2,3}\?/.test(l)).length;
    if (errors.length) {
      say.info("Fix the errors above, save the file, and press Enter again.");
      continue;
    }
    if (unsure) say.warn(`${unsure} line(s) still have a "?" — fine if you checked them.`);
    writeJson(job, "units.json", units);
    job.status = "reviewed";
    saveJob(job);
    const en = units.filter((u) => u.lang === "en");
    const kept = units.filter((u) => u.lang !== "en");
    say.ok(`Saved ${units.length} segments: ${en.length} ${L.dubName} (${formatDuration(en.reduce((a, u) => a + u.end - u.start, 0))}) will be replaced by Urdu; ${kept.length} ${L.off ? "kept" : `${L.ignoreName}/Urdu`} (${formatDuration(kept.reduce((a, u) => a + u.end - u.start, 0))}) stay untouched.`);
    break;
  }
  // Batch v0.9.0: the request is built right away, no question (it only writes files; the user's translation file is never touched).
  const built = buildRequest(job);
  const translated = await offerAutoTranslate(job, built.items, getSettings());
  if (translated && (await askConfirm("Continue to step 3 (the Urdu audio) now?"))) return step3(job);
  say.final(FL.requestReady({ lines: linesOf(built.items).length, translated, replyFile: "translation_ur.txt", stale: !translated && !built.created && !!built.stale }));
}

/**
 * v1.3.0 — step 2 for the automatic mode: nobody edits the review file. The mixed lines are split from their text (the same default the question has), the review is accepted as it
 * is, the request is built and translated through the verified service. Uncovered sound is only counted (adding "???" lines would need a person). Marked lines stay marked.
 * @returns {Promise<{ok:boolean, reason?:string, uncertain:number, lines:number}>}
 */
export async function autoReview(job, { providerId }) {
  say.title("STEP 2 — Review (automatic: the review file is accepted as it is)");
  const file = jobPath(job, "review.txt");
  const L = jobLangs(job);
  const backup = jobPath(job, "work", "review.original.txt");
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
  await offerRepair(job, file, true);
  const text = fs.readFileSync(file, "utf8");
  const { units, issues } = parseReview(text, { duration: job.duration, L });
  const errors = issues.filter((i) => i.level === "error");
  if (errors.length) {
    errors.slice(0, 5).forEach((i) => say.err(`line ${i.line}: ${i.message}`));
    return { ok: false, reason: `the review file has ${errors.length} error(s) that need a person (see above)`, uncertain: 0, lines: 0 };
  }
  const uncertain = text.split(/\r?\n/).filter((l) => /\]\s*[A-Za-z]{2,3}\?/.test(l)).length;
  writeJson(job, "units.json", units);
  job.status = "reviewed";
  saveJob(job);
  const built = buildRequest(job);
  const translated = await offerAutoTranslate(job, built.items, getSettings(), { providerId });
  if (!translated) return { ok: false, reason: "the translation was not completed (see above); run step 2 again to retry", uncertain, lines: linesOf(built.items).length };
  return { ok: true, uncertain, lines: linesOf(built.items).length };
}

/** Lines that hold English AND Arabic are found from their text and split — no new listening, only the original audio's pauses. */
async function offerRepair(job, file, auto = false) {
  const L = jobLangs(job);
  if (!L.mixedSplit) return; // v1.0.0: the automatic split works from the letters, so it fits every pair whose scripts differ (see languages.js)
  const cur = parseReview(fs.readFileSync(file, "utf8"), { duration: job.duration, L, mask: false }); // unmasked: the mixed lines are found BY their Arabic letters
  if (cur.issues.some((i) => i.level === "error")) return;
  const mixed = findMixedLines(cur.units, parseCustomPhrases(getSettings().keepPhrases), L.scripts);
  if (!mixed.length) return;
  say.warn(`${mixed.length} line(s) hold ${L.dubName} AND ${L.ignoreName} with no pause between them. As they are, the ${L.ignoreName} in them would be muted and replaced:`);
  mixed.slice(0, 10).forEach((u) => say.plain(`   ${formatTime(u.start)} – ${formatTime(u.end)}  ${u.text.replace(/\s+/g, " ").slice(0, 70)}`));
  if (mixed.length > 10) say.plain(`   … and ${mixed.length - 10} more`);
  say.info("They can be split automatically from their text and the pauses in the original audio (an estimate — the new lines are marked ? so you can listen and adjust).");
  if (!auto && !(await askConfirm("Split them now?", true))) return; // the automatic mode takes the default (yes): the split is an estimate and the new lines stay marked ?
  let rawUnits = [];
  try { rawUnits = readJson(job, "units.raw.json"); } catch { /* optional: only used to measure the speaker's Arabic pace */ }
  try {
    const r = await T("Splitting the mixed lines", () => repairMixed({ job, units: cur.units, rawUnits, settings: { ...getSettings(), silenceDb: job.silenceDb ?? getSettings().silenceDb }, onStatus: status, scripts: L.scripts }));
    status(null);
    fs.copyFileSync(file, jobPath(job, "work", "review.before_autofix.txt"));
    fs.writeFileSync(file, renderReview(r.units, { source: path.basename(job.sourcePath), duration: job.duration, L }), "utf8");
    say.ok(`${r.fixed.length} line(s) split (backup: work/review.before_autofix.txt). Pace of this speaker (letters per second of sound): English ${r.rates.en.toFixed(1)}${r.rates.measured.en >= 3 ? ` (${r.rates.measured.en} lines)` : " (default)"}, Arabic ${r.rates.ar.toFixed(1)}${r.rates.measured.ar >= 3 ? ` (${r.rates.measured.ar} lines)` : " (default)"}.`);
    for (const f of r.fixed) {
      say.plain(`   ${formatTime(f.before.start)} – ${formatTime(f.before.end)}  →  ` + f.after.map((p) => `${p.lang.toUpperCase()} ${formatTime(p.start)}–${formatTime(p.end)}${p.snapped ? " (at a pause)" : ` (estimated, ±${(p.uncertainty || 0.5).toFixed(1)} s)`}`).join("  |  "));
    }
    say.info("Listen to the new lines (marked ?) and adjust their times if a cut is off.");
    r.failed.forEach((u) => say.warn(`Could not split ${formatTime(u.start)} – ${formatTime(u.end)} — do it by hand.`));
  } catch (e) {
    status(null);
    say.err(`Automatic split failed: ${e.message}. Your file was not changed.`);
    log(`repairMixed failed: ${e.stack}`);
  }
}

/** Sound that no line covers: English words that slipped through would stay in English. Listed, and optionally added as lines to fill in. */
async function offerCoverage(job, file) {
  const wav = jobPath(job, "work", "analysis_16k.wav");
  if (!fs.existsSync(wav)) return;
  const L = jobLangs(job);
  const cur = parseReview(fs.readFileSync(file, "utf8"), { duration: job.duration, L });
  if (cur.issues.some((i) => i.level === "error")) return;
  let miss;
  try {
    miss = uncoveredSound(await frameLevels(wav), cur.units, { thr: job.silenceDb ?? getSettings().silenceDb });
  } catch (e) {
    return log(`coverage check failed: ${e.message}`);
  }
  if (!miss.length) return;
  say.warn(`${miss.length} stretch(es) of sound are not covered by any line. If one is a ${L.dubName} word, it would stay in ${L.dubName}:`);
  miss.slice(0, 15).forEach((m) => say.plain(`   ${formatTime(m.start)} – ${formatTime(m.end)}   (${(m.end - m.start).toFixed(2)} s)`));
  if (miss.length > 15) say.plain(`   … and ${miss.length - 15} more`);
  const c = await askMenu("What do you want to do with them?", [
    { name: `Add them to the review file as ${L.labels.en}? lines — I will type the word, or delete a line if it is only noise`, value: "add" },
    { name: "Ignore them", value: "ignore" },
  ]);
  if (c !== "add") return;
  const units = [...cur.units, ...miss.map((m) => ({ lang: "en", start: m.start, end: m.end, text: "???", uncertain: true }))].sort((a, b) => a.start - b.start).map((u, i) => ({ ...u, id: `u${String(i + 1).padStart(3, "0")}` }));
  fs.copyFileSync(file, jobPath(job, "work", "review.before_coverage.txt"));
  fs.writeFileSync(file, renderReview(units, { source: path.basename(job.sourcePath), duration: job.duration, L }), "utf8");
  say.ok(`${miss.length} line(s) added with the text ???  — type the ${L.dubName} word on each (listen at that time), or delete the line. The tool will not accept ??? when you finish.`);
}

// ------------------------------------------------------------------------------------------
// The translation request — built at the end of step 2 (Batch v0.9.0: it used to be its own step 3, with a question before it)
// ------------------------------------------------------------------------------------------
/** Writes lines.json and the request file(s), and creates translation_ur.txt with "past here" if there is none. No questions. */
export function buildRequest(job) {
  const s = getSettings();
  const L = jobLangs(job);
  let before = null;
  try { before = readJson(job, "lines.json").items; } catch { /* first build */ }
  const items = buildScript(readJson(job, "units.json"), { joinGapSec: getSettings().joinGapSec, joinMaxSec: getSettings().joinMaxSec, joinMaxLines: getSettings().joinMaxLines });
  writeJson(job, "lines.json", { items });
  for (const f of fs.readdirSync(jobPath(job, ""))) if (/^translation_request.*\.txt$/.test(f)) fs.unlinkSync(jobPath(job, f));
  const parts = splitParts(items, s.promptPartChars);
  const names = parts.map((p, i) => {
    const name = parts.length === 1 ? "translation_request.txt" : `translation_request_part${i + 1}.txt`;
    fs.writeFileSync(jobPath(job, name), renderRequest(p, { partIndex: i + 1, partCount: parts.length, L, shortSec: getSettings().shortLineSec }), "utf8");
    return name;
  });
  // Batch v0.9.0: the file the AI's reply goes into exists from now on, holding "past here". NEVER written over an existing file (empty or full).
  const replyFile = jobPath(job, "translation_ur.txt");
  const existed = fs.existsSync(replyFile);
  if (!existed) fs.writeFileSync(replyFile, `${PLACEHOLDER}\n`, "utf8");
  job.status = "prompted";
  saveJob(job);

  say.ok(`Translation request built: ${linesOf(items).length} ${L.dubName} lines to translate; ${items.filter((i) => i.kind === "keep").length} ${L.off ? "" : `${L.ignoreName}/Urdu `}recordings stay untouched (shown to the AI as context).`);
  { const joined = linesOf(items).filter((l) => (l.joined || 1) > 1); if (joined.length) say.info(`${joined.length} line(s) were made of stretches that follow each other with at most ${getSettings().joinGapSec} s between them (one translation and one voice take each, so the dub does not sound chopped). Settings → Fitting → Join.`); }
  for (const n of names) say.plain(`  ${say.path(jobPath(job, n))}`);
  say.info(parts.length > 1 ? "Send each part to your AI in a separate message, and paste ALL the replies, one after another, into this ONE file:" : "Send it to your AI, then paste its reply into this file:");
  say.plain(`  ${say.path(replyFile)}`);
  const stale = existed && !isUnfilled(fs.readFileSync(replyFile, "utf8")) ? scriptChanges(before, items) : null;
  if (!existed) say.info(`The file contains the words “${PLACEHOLDER}” — replace them with the reply (or paste the reply under them; that works too).`);
  else if (!stale) say.info("The translation file already exists and was left as it is.");
  else {
    say.info("The translation file already exists and was left as it is (nothing was written over it).");
    if (stale.countChanged) say.warn(`The review changed the number of ${L.dubName} lines (${stale.oldCount} → ${stale.newCount}). The translation in that file was made for the old lines — ask the AI again for the changed part.`);
    else if (stale.textChanged) say.warn(`${stale.textChanged} ${L.dubName} line(s) changed since the previous request. Their translation in that file may no longer match.`);
  }
  return { items, names, replyFile, created: !existed, stale: !!(stale && (stale.countChanged || stale.textChanged)) };
}

/** Optional: translate through an API instead of pasting by hand. Returns true if a translation file was written. */
async function offerAutoTranslate(job, items, s, auto = null) {
  const usable = Object.entries(TRANSLATE_PROVIDERS)
    .filter(([id, p]) => (p.keyName ? hasKey(p.keyName) : id === s.translateProvider))
    .sort(([a], [b]) => (a === s.translateProvider ? -1 : b === s.translateProvider ? 1 : 0));
  if (!usable.length && !auto) {
    say.info("Tip: save an API key in Settings → API to translate automatically instead of pasting by hand.");
    return false;
  }
  const choice = auto ? auto.providerId : await askMenu("Translate automatically with an API?", [
    ...usable.map(([id, p]) => ({ name: `Yes — ${p.label}`, value: id })),
    { name: "No — I will paste it into my AI myself", value: null },
  ]);
  if (!choice) return false;
  say.info(`Note: the ${jobLangs(job).dubName} text of the video is sent to that provider.`);
  try {
    const r = await T("Translation by the API", () => translateWithApi({ items, providerId: choice, settings: s, L: jobLangs(job), onProgress: (t) => status(t) }));
    status(null);
    const out = jobPath(job, "translation_ur.txt");
    if (r.accepted === 0) {
      say.err("No line came back in a usable form, so your existing translation file (if any) was left untouched.");
      r.failed.slice(0, 5).forEach((f) => say.warn(f));
      return false;
    }
    if (fs.existsSync(out) && !isUnfilled(fs.readFileSync(out, "utf8"))) fs.copyFileSync(out, jobPath(job, "translation_ur.prev.txt")); // Batch v0.9.0: a file that only holds "past here" is not worth a backup
    fs.writeFileSync(out, r.text, "utf8");
    saveSettings({ translateProvider: choice });
    say.ok(`${r.accepted} of ${r.total} lines translated and checked → ${say.path(out)}`);
    r.failed.slice(0, 10).forEach((f) => say.warn(f));
    if (r.failed.length) say.info("Run step 2 again to retry, or add the missing lines by hand — step 3 will list exactly what is missing.");
    return r.accepted > 0;
  } catch (e) {
    status(null);
    say.err(e.message);
    log(`auto-translate failed: ${e.stack}`);
    return false;
  }
}

// ------------------------------------------------------------------------------------------
// STEP 3 — Urdu audio + assembly (test mix first, with the speed-up report)   [was step 4 before v0.9.0]
// ------------------------------------------------------------------------------------------
/**
 * `auto` (v1.3.0, the automatic mode): { voiceSource: "api", providerId } — nothing is asked: the voice service is the verified one, the other choices are the settings' own
 * (result video when there is a picture, tone matching as set, voice copy only when Settings turned it on, no preview). A situation that needs a person ends the step with a ⚠ line.
 */
export async function step3(preset, auto = null) {
  const stepStart = Date.now();
  const job = preset || (await pickJob("prompted", "finish step 2 first"));
  if (!job) return;
  const s = getSettings();
  say.title(`STEP 3 — ${targetFor(s.targetLang).name} audio and assembly`);
  if (job.targetLang && job.targetLang !== s.targetLang) return say.err(`This video was prepared for ${targetFor(job.targetLang).name}, but Settings now say ${targetFor(s.targetLang).name}. Set the target language back to ${targetFor(job.targetLang).name} in Settings (or prepare the video again), then run step 3 again.`);
  const items = readJson(job, "lines.json").items;
  const lines = linesOf(items);

  // 3a — read the translation
  const def = jobPath(job, "translation_ur.txt");
  let file = def;
  if (!fs.existsSync(def)) {
    say.warn(`Expected the AI's reply in:\n  ${def}`);
    if (auto) { say.final({ ok: false, text: "Step 3 stopped: there is no translation file to work from." }); return; }
    file = await askFile("Translated file path? (empty = back):");
    if (!file) return;
  }
  const reply = fs.readFileSync(file, "utf8");
  // Batch v0.9.0: ONE clear message when the file was never filled (it still holds "past here"), instead of a list of every missing line
  if (isUnfilled(reply)) {
    say.err("The translation file is not filled in yet: paste the AI's reply into it, then run this step again.");
    return say.plain(`  ${say.path(file)}`);
  }
  const { byId, errors, warnings } = parseTranslation(reply, lines);
  // v1.0.0: lines the AI merged ("=") must be short neighbours — otherwise it is reported like any other mistake in the reply
  const merges = checkMerges(items, byId, { shortSec: s.shortLineSec, maxGapSec: s.mergeMaxGapSec });
  errors.push(...merges.errors);
  warnings.push(...merges.warnings);
  if (merges.groups.length && !merges.errors.length) say.info(`${merges.groups.length} group(s) of short lines were merged by the AI into one sentence each (${merges.groups.map((g) => g.join("+")).slice(0, 6).join(", ")}${merges.groups.length > 6 ? " …" : ""}).`);
  if (!byId.size) {
    say.err("No line in the form [L001] … was found in the translation file. It must hold the AI's reply, one line per [L…] line.");
    return say.plain(`  ${say.path(file)}`);
  }
  warnings.slice(0, 15).forEach((w) => say.warn(w));
  if (warnings.length > 15) say.warn(`… and ${warnings.length - 15} more warnings.`);
  if (errors.length) {
    errors.slice(0, 25).forEach((e) => say.err(e));
    if (errors.length > 25) say.err(`… and ${errors.length - 25} more.`);
    say.info("Fix the translation file (ask the AI to redo only those lines) and run step 3 again. Nothing was changed.");
    return;
  }
  const events = buildTimeline(items, byId);
  const pieces = events; // the "ur" events are the pieces that need speech
  writeJson(job, "timeline.json", events);

  // 3b — Urdu texts for speech, produced BY YOU
  const ttsDir = jobPath(job, "tts");
  const { count, staled } = exportTtsTexts(pieces, ttsDir);
  writeReadme(ttsDir, count);
  writeHelperScripts(ttsDir, { voice: voiceFor(s.targetLang, s.ttsVoice), rate: s.ttsRate, mms: targetFor(s.targetLang).mms, langName: targetFor(s.targetLang).name });
  if (staled.length) say.warn(`${staled.length} text(s) changed since their audio was made — that audio was moved to tts/_stale/: ${staled.join(", ")}`);

  const vid = fs.existsSync(job.sourcePath) ? await probeVideo(job.sourcePath).catch(() => ({ hasVideo: false })) : { hasVideo: false };
  // v1.0.0: ONE stop. Every question of this step is asked once, before the work (the audio source first — it decides whether there is anything to do — then the rest).
  // After it the tool runs on its own until everything is written, so the computer can be left (and, if you chose so, shut down by itself).
  let plan = null;
  const askOnce = async (how = job.ttsSource || "local", apiVoiceChosen = false) => (plan ??= await askBeforeWork({ s, vid, how, apiVoiceChosen, auto }));

  let { missing } = findTtsAudio(pieces, ttsDir);
  say.ok(`${count} Urdu texts are in:  ${say.path(ttsDir)}`);
  let announced = false; // the last line of the audio operation already said everything is made ("tried" = the automatic mode went through the loop once)
  while (missing.length) {
    const need = missing.length;
    say.plain(`\nAudio still needed for ${missing.length} of ${count} texts (u0001.txt → u0001.mp3 …).`);
    if (auto && announced === "tried") { say.final({ ok: false, text: `Step 3 stopped: ${missing.length} of ${count} Urdu audio file(s) could not be made (see above) — run the automatic mode again; the finished ones are kept.` }); return; }
    const how = auto ? auto.voiceSource : await askMenu(`Where does the ${targetFor(s.targetLang).name} audio come from?`, await audioSourceChoices(s, { announce: true }));
    if (how === "back") return say.info("Your progress is kept. Run step 3 again when the audio is ready.");
    if (how === "manual") {
      say.plain(`\n1. Open the folder:  ${say.path(ttsDir)}`);
      say.plain("2. Make one audio file per text, same base name (u0001.txt → u0001.mp3/.wav/.m4a …).");
      say.plain(`   • Use any ${targetFor(s.targetLang).name} text-to-speech you like, one text at a time; or`);
      say.plain("   • run make_audio.bat (Windows) / make_audio.sh (Mac/Linux) — free edge-tts voices, needs internet and, once:");
      say.cmd("pip install edge-tts");
      if (targetFor(s.targetLang).mms) say.plain("   • or make_audio_local.py — free local model, offline after first download.");
      say.plain("3. Come back here and choose “check again”.");
    }
    if (["manual", "local", "api", "blocks"].includes(how)) job.ttsSource = how; // v1.0.0: the name of the dub files says where the Urdu voice came from
    if (["local", "api", "blocks"].includes(how)) {
      const pre = how === "api" ? await apiPreflight(pieces, ttsDir, { sample: jobPath(job, "work", "voice_ref.wav"), video: job.sourcePath, auto }) : null; // v1.0.0: the provider, key, voice and "go?" are asked here, inside the single stop
      if (how === "api" && !pre) { if (auto) { say.final({ ok: false, text: "Step 3 stopped: the voice service could not be started (see above)." }); return; } continue; }
      await askOnce(how, !!pre?.voiceChosen); // the other questions come now, before anything is processed
      status("Starting …"); // opening a model/provider takes a moment — the animation runs from the choice until the real work prints something
      let apiRes = null;
      if (how === "local") await T(`The local ${targetFor(s.targetLang).name} model`, () => runLocalScript(path.join(ttsDir, "make_audio_local.py")));
      if (how === "api") apiRes = await T("The Urdu audio from the API", () => runApiTts(pieces, ttsDir, pre));
      if (how === "blocks") await T("The Urdu audio blocks", () => runBlocksFlow(job, pieces, ttsDir));
      status(null);
      ({ missing } = findTtsAudio(pieces, ttsDir));
      if (missing.length && !apiRes?.firstOnly) say.warn(`Missing: ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? ` … (+${missing.length - 12})` : ""}`);
      // v1.2.3: the LAST line of the operation, after its clock line: what happened and what to do
      say.final(FL.audioMade({ generated: need - missing.length, requested: need, failed: apiRes?.firstOnly ? 0 : missing.length, reason: FL.commonReason(apiRes?.failed), firstOnly: !!apiRes?.firstOnly && missing.length > 0 }));
      announced = !missing.length || (auto ? "tried" : false);
      continue;
    }
    ({ missing } = findTtsAudio(pieces, ttsDir));
    if (missing.length) say.warn(`Missing: ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? ` … (+${missing.length - 12})` : ""}`);
  }
  if (!announced) say.ok("All Urdu audio found.");
  await askOnce();
  say.plain("\nFrom here the tool works on its own. Leave the computer ON and awake (no sleep, no automatic shutdown in the system's power settings) until it says the step is finished.");

  const sched = {
    cap: s.tempoCap, guard: s.guardSec, minGap: s.pauseBetweenSec, audioDuration: job.duration, borrowSilence: s.silenceBorrow !== false,
    gapBetween: s.pauseBetweenSec, gapBeforeKeep: s.pauseBeforeRecitationSec, gapBeforeKeepMin: s.pauseBeforeRecitationMinSec, gapAfterKeep: s.pauseAfterRecitationSec,
    fillMin: s.fillShort === false ? 1 : 0.88, // v1.1.0: a sentence shorter than its English is slowed (at most to ×0.88) so no silence is left while the lips move
    startDelay: isUnderlayStyle(plan.mixStyle) ? natgeoOptions(s, plan.mixStyle).leadInSec : 0, // v1.1.0: National Geographic lead-in
  };
  const originalAudio = jobPath(job, "original_audio.wav");
  let targetCache = null;
  const getTarget = async () => (targetCache ??= await speechTargetLufs({ events, originalAudio, probeDir: jobPath(job, "work", "probe") }));

  // v1.0.0: optional PREVIEW (asked in the single stop at the start): about 30 s, same voice/fit/style; its voice copies are reused by the whole run
  if (plan.preview) {
    const goOn = await runPreview({
      job, events, found: findTtsAudio(pieces, ttsDir).found, plan, s, sched, vid, out: jobPath(job, "output"), getTarget, say, status, T,
      voiceConvert: (subset) => voiceConvertStep({ job, items, ttsDir, found: subset, pre: plan.voice }),
      ask: (message) => askConfirm(message, true),
    });
    if (!goOn) { say.info("Stopped after the preview. Run step 3 again to make the whole dub; the voice copies already made are reused."); return; }
  }

  // 3b2 — optional: make the Urdu sound like the speaker. The originals in tts/ are never touched.
  const voice = await T("The voice copy", () => voiceConvertStep({ job, items, ttsDir, found: findTtsAudio(pieces, ttsDir).found, pre: plan.voice }));
  const found = voice.files;
  job.voiceCopy = voice.converted > 0 ? { engine: voice.engine, converted: voice.converted, total: found.size } : null;

  // 3c — test audio + timing report (the video's own audio is the timeline; only the English is replaced)
  status("Preparing Urdu audio …");
  const prepared = await T("Preparing the Urdu audio", () => prepareUrdu({ ttsFiles: found, rawDir: jobPath(job, "work", "ur_raw"), pauses: s.squeezePauses !== false, pauseFloor: s.pauseFloorSec, onProgress: (d, t) => status(`Preparing Urdu audio ${d}/${t}`) }));
  status(null);
  // Batch v0.8.0: the Urdu is matched to the loudness of the Arabic that stays in the video (LUFS), not to a raw average level
  const target = await getTarget();
  say.info(target.basis === "kept"
    ? `Urdu loudness matched to the Arabic/Urdu kept from the video: ${target.lufs.toFixed(1)} LUFS (measured on ${target.n} stretches).`
    : target.basis === "replaced" ? `Nothing is kept in this video, so the Urdu is matched to the English it replaces: ${target.lufs.toFixed(1)} LUFS.` : "No reference speech found; Urdu loudness set to -20 LUFS.");
  // v1.0.0: after the voice copy the level of every sentence is measured AGAIN (above: prepareUrdu measures the files that are really used) and brought to that target — automatically, no question
  if (job.voiceCopy) say.info(`Loudness after the voice copy: the ${job.voiceCopy.converted} copied sentence(s) were measured again and set to the same level as the rest (automatic).`);
  const urDur = new Map([...prepared].map(([id, v]) => [id, v.duration]));
  if (s.squeezePauses !== false) sched.elastic = new Map([...prepared].map(([id, v]) => [id, v.elastic || 0])); // v1.2.2: the voice's own pauses may be shortened before any speed-up
  const urText = new Map(events.filter((e) => e.type === "ur").map((e) => [e.ttsId, e.text]));
  // v1.1.0: tone matching (equalisation only) — measured once, applied to every dubbed clip in the renders below
  let toneEq = "";
  const toneNote = [];
  if (plan.tone && s.toneMatch !== false) {
    try {
      const t = await T("Matching the tone", () => matchTone({ originalAudio, spans: events.filter((e) => e.type === "ur").map((e) => ({ start: e.start, end: e.end })), clips: [...prepared.values()].map((v) => v.rawPath), workDir: jobPath(job, "work", "tone") }));
      toneEq = t.filter;
      toneNote.push(toneSummary(t));
      say.info(toneNote[0]);
    } catch (e) { say.warn(`Tone matching was skipped: ${e.message}`); }
  }
  // v1.1.0: the room (reverb + room tone) is measured once on the original recording
  let room = null;
  if (plan.tone && (s.roomMatch !== false || s.noiseMatch !== false)) {
    try {
      room = await T("Matching the room", () => matchRoom({ originalAudio, events, duration: job.duration, workDir: jobPath(job, "work", "room"), wantReverb: s.roomMatch !== false, wantTone: s.noiseMatch !== false }));
      for (const n of roomSummary(room)) { toneNote.push(n); say.info(n); }
      if (!room.tone && !room.reverb) room = null;
    } catch (e) { say.warn(`Room matching was skipped: ${e.message}`); }
  }
  const analysis = analyzeTiming({ events, urDur, ...sched });
  const reportText = formatReport(analysis);
  const out = jobPath(job, "output");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "timing_report.txt"), reportText, "utf8");

  const mixWav = jobPath(job, "work", "dub_fit.wav");
  const render = async (name, mode, { keepMix = null, ev = events, orig = originalAudio, dur = job.duration, mix = null, givenPlan = null } = {}) => {
    status(`Building ${name} …`);
    const sp = givenPlan || planSchedule(ev, urDur, { ...sched, mode, audioDuration: dur });
    const r = await T(`Building ${name}`, () => renderDub({
      plan: sp, events: ev, prepared, originalAudio: orig, workDir: jobPath(job, "work", "build"), outPath: path.join(out, name), target: target.lufs, keepMix, mix, toneEq, room, pauseFloor: s.pauseFloorSec,
      onProgress: (d, t) => status(`Building ${name} ${d}/${t}`),
    }));
    status(null);
    say.ok(`${name}  (${formatDuration(r.duration)})  →  ${say.path(path.join(out, name))}`);
    return { ...r, plan: sp };
  };
  // v1.0.0: no separate "test_dub.mp3" any more — it was a second full render that could overlap the Arabic, and nobody listens to it in a run that works unattended.
  // The numbers it served are in timing_report.txt; a leftover one from an older version is removed when this step has finished (removeDraftFiles, below).
  say.plain("\n" + reportText);
  say.info(`Saved: ${path.join(out, "timing_report.txt")}`);

  // v1.0.0: BALANCED fitting (fitting.js): each sentence that needs help gets the smallest EFFORT: speed-up and borrowed silence together, the slowed picture joining after 40 % — none of the three is pushed to its limit
  // while the others are untouched. The picture is slowed only for a video result and with the user's consent.
  const extra = [...toneNote];
  let fitEv = events;
  let fitOrig = originalAudio;
  let fitDur = job.duration;
  let slowed = null;
  const allowSlow = plan.want === "video" && plan.slow && vid.hasVideo;
  const bal = planBalanced({ events, durations: urDur, sched, audioDuration: job.duration, minFactor: s.videoSlowMin, allowSlow });
  const tierLine = tierSummary(bal);
  if (tierLine) { say.info(tierLine); extra.push(`BALANCE: ${tierLine}`); }
  if (allowSlow) {
    if (bal.windows.length) {
      say.info(slowdownSummary(bal));
      const dir = jobPath(job, "work", "warp");
      const warpedWav = path.join(dir, "original_warped.wav");
      status("Slowing the picture where the Urdu does not fit (the picture is re-encoded) …");
      await T("Slowing the picture", async () => {
        await buildWarpedAudio({ originalWav: originalAudio, windows: bal.windows, duration: job.duration, workDir: dir, outWav: warpedWav });
        await buildWarpedVideo({ video: job.sourcePath, windows: bal.windows, duration: Math.max(job.duration, vid.duration || 0), fps: vid.fps, workDir: dir, outVideo: jobPath(job, "work", SLOWED_VIDEO) });
      });
      status(null);
      fitOrig = warpedWav; fitDur = bal.audioDuration; slowed = bal;
      extra.push(`PICTURE SLOWDOWN: ${slowdownSummary(bal)}`);
    } else extra.push("PICTURE SLOWDOWN: not needed.");
  }
  fitEv = bal.events;
  job.slowed = slowed ? { windows: slowed.windows.length, minFactor: slowed.minFactorUsed, addedSec: slowed.addedSec } : null;
  job.mixStyle = plan.mixStyle;
  // v1.0.0 (update): the file names say what was done (voice source · voice copy · style · slowed picture), so different choices never overwrite each other
  // v1.3.0: a dub that is already in output/ is NEVER replaced — the new one gets " (2)", " (3)" (safeNames.js)
  const base = freeStem(out, dubBaseName({ source: job.ttsSource, copy: job.voiceCopy, style: plan.mixStyle, slowed: !!slowed, tone: !!toneEq, room: !!room }), [".mp3", ".mp4"]);
  const mp3 = `${base}.mp3`;
  const mp4 = `${base}.mp4`;
  job.dubBase = base;

  // Batch v0.8.0: the final version is ALWAYS "speed up each stretch only as much as needed" — nothing is asked.
  const natgeo = isUnderlayStyle(plan.mixStyle) ? { style: plan.mixStyle, opts: natgeoOptions(s, plan.mixStyle), audioDuration: fitDur } : null;
  const fit = await render(mp3, "fit", { keepMix: mixWav, ev: fitEv, orig: fitOrig, dur: fitDur, mix: natgeo, givenPlan: bal.plan });
  if (natgeo) {
    const lines = natgeoSummary({ ducks: fit.ducks, norm: fit.norm, opts: fit.opts });
    lines.forEach((l) => say.info(l));
    extra.push(...lines.map((l) => `STYLE: ${l}`));
  }
  writeJson(job, "plan_fit.json", { audioDuration: fitDur, plan: fit.plan, slowed: slowed ? slowed.windows : [], mixStyle: plan.mixStyle });
  if (slowed) writeJson(job, "timeline.json", fitEv); // the lip-sync flow cuts its clips on the timeline the dub (and the slowed picture) really have
  job.status = "dubbed";
  saveJob(job);
  const cutRows = fit.plan.filter((c) => c.status === "cut");
  { const sq = fit.plan.filter((c) => c.squeezeSec > 0.005); if (sq.length) say.info(`Pauses: ${sq.length} sentence(s) were made to fit by shortening the voice's own pauses (${sq.reduce((a, c) => a + c.squeezeSec, 0).toFixed(1)} s in all) instead of speeding the voice up.`); }
  const borrowed = fit.plan.filter((c) => c.status === "borrowed").length;
  if (borrowed) say.info(`${borrowed} sentence(s) took part of the silence around them (at most half of it) because even the speed-up${slowed ? " and the slowed picture" : ""} were not enough.`);
  if (cutRows.length) {
    say.warn(`${cutRows.length} sentence(s) do not fit even at ×${s.tempoCap}${slowed ? ", with the slowed picture" : ""} and the silences — their ending is cut off in ${mp3}. Best fix: shorten their Urdu translation (or let the AI merge short lines), then run step 3 again (only those sentences need new audio):`);
    cutRows.slice(0, 12).forEach((c) => say.plain(`   ${c.lineId}  at ${formatTime(c.origStart)}  needs ×${c.needTempo.toFixed(2)}  ${(urText.get(c.ttsId) || "").slice(0, 48)}`));
    if (cutRows.length > 12) say.plain(`   … and ${cutRows.length - 12} more (see timing_report.txt)`);
  } else say.ok("Every sentence fits: nothing is cut off.");
  extra.push(`FINAL: ${cutRows.length} cut off · ${borrowed} used part of a silence · dub length ${fitDur.toFixed(1)} s (the original audio: ${job.duration.toFixed(1)} s; the dub is never longer than the picture it belongs to).`);
  fs.writeFileSync(path.join(out, "timing_report.txt"), `${reportText}\n${extra.join("\n")}\n`, "utf8");

  // the result the user chose at the start
  if (!vid.hasVideo) { say.info(`The source has no picture (or it was moved), so the result is audio only: ${mp3}.`); say.media(job.id, [{ path: path.join(out, mp3), label: `Dub — ${describeDub(path.basename(mp3, ".mp3"))}` }]); }
  else if (plan.want !== "video") { say.info(`The result is audio only, as chosen: ${mp3}.`); say.media(job.id, [{ original: true, label: "Original" }, { path: path.join(out, mp3), label: `Dub — ${describeDub(path.basename(mp3, ".mp3"))}` }]); }
  else {
    status("Putting the dubbed audio on the video …");
    const r = await T("Putting the audio on the video", () => muxDub({ video: slowed ? jobPath(job, "work", SLOWED_VIDEO) : job.sourcePath, audio: mixWav, outPath: path.join(out, mp4) }));
    status(null);
    say.ok(`${mp4}  →  ${say.path(path.join(out, mp4))}${r.reencoded || slowed ? "  (the picture was re-encoded)" : "  (the picture is untouched)"}`);
    say.media(job.id, [{ original: true, label: "Original" }, { path: path.join(out, mp4), label: `Dub — ${describeDub(path.basename(mp4, ".mp4"))}` }]); // v1.5.3: the player right here (web page), the original beside it to compare
    say.info("For matching lips to the Urdu: step 4 (Video editing) → Lip-sync (the first entry).");
  }
  // v1.0.0: the step succeeded (every file above is written): a draft left by an older version is of no use any more — removed, and said so
  const gone = await removeDraftFiles(out);
  if (gone.length) say.info(`The old draft file${gone.length > 1 ? "s" : ""} ${gone.join(", ")} ${gone.length > 1 ? "were" : "was"} moved to output/old_drafts/ (replaced by ${mp3}); nothing was deleted.`);
  // v1.0.0: the simple report (terminal + end of timing_report.txt), 
  const rep = stepReport({
    title: "step 3 (the Urdu dub)", files: [mp3, mp4, "preview.mp3", "preview.mp4", "timing_report.txt"].map((f) => path.join(out, f)),
    lengths: { [mp3]: fit.duration, [mp4]: fit.duration },
    facts: step3Facts({ plan: fit.plan, slowed, voiceCopy: job.voiceCopy, tierLine, cap: s.tempoCap, preview: plan.preview }).concat(fs.existsSync(path.join(out, `${base}_lipsync.mp4`)) ? [`${base}_lipsync.mp4 (lip-sync) is also in output/.`] : []),
    tookSec: (Date.now() - stepStart) / 1000
  });
  say.plain("\n" + rep.join("\n"));
  fs.appendFileSync(path.join(out, "timing_report.txt"), "\n" + rep.join("\n") + "\n", "utf8");
  if (!auto) await offerSaveVoice(plan.voice);
  say.final(FL.dubDone({ file: vid.hasVideo && plan.want === "video" ? mp4 : mp3, cut: cutRows.length, duration: formatDuration(fit.duration) })); // v1.2.3: the last line of the step
}

/** v1.1.0: after the work — keep the speaker's voice sample for the next videos? (asked once, at the end, only when a sample cut from this video was really used). */
async function offerSaveVoice(voice) {
  if (!voice?.sample || !fs.existsSync(voice.sample)) return;
  if (!(await askConfirm("Save this voice for next videos? (Settings → Saved voices)", false))) return;
  say.warn("Use only voices you have the right to use.");
  let name = await askText("A name for this voice:", "");
  if (!name) return;
  let replace = false;
  if (listVoices(config.voices.dir).some((v) => String(v.name).toLowerCase() === name.trim().toLowerCase())) {
    replace = await askConfirm(`A voice named "${name}" already exists. Replace it?`, false);
    if (!replace) return;
  }
  saveVoiceAs(voice.sample, name, replace);
}

/** The audio-source menu. The free local model is FIRST; the install hint is shown only while it is not installed. v1.0.0 */
export async function audioSourceChoices(s, { check = checkLocalTts, announce = false } = {}) {
  let installed = false;
  if (announce) status("Checking whether the local model is installed …");
  try { installed = !!(await check(s)); } catch { installed = false; }
  if (announce) status(null);
  // v1.5.3: a language the free local model cannot speak (API-only targets) has no local entry; when the target was chosen with an API voice (Settings), that route is listed first
  const localOk = !!targetFor(s.targetLang).mms;
  const local = { name: `Free local model, runs here${installed ? "" : "  (needs once: pip install transformers torch scipy)"}`, value: "local" };
  const api = { name: s.targetEngine === "api" && TTS_PROVIDERS[s.ttsProvider] ? `🔑 API voice: ${TTS_PROVIDERS[s.ttsProvider].label} (automatic) — the one chosen with the target language` : "API voice: ElevenLabs / Fish Audio / Azure (automatic)", value: "api" };
  return [
    ...(s.targetEngine === "api" || !localOk ? [api, ...(localOk ? [local] : [])] : [local, api]),
    { name: "A few big audio blocks (you make 3–7 files; the tool cuts them)", value: "blocks" },
    { name: "One audio file per piece (you make them yourself)", value: "manual" },
    { name: "Files are ready, check again", value: "check" },
    { name: "← Back (come back later)", value: "back" },
  ];
}

/**
 * v1.0.0 — the ONE stop: everything that has to be decided for this step, asked together. After it nothing is asked again (the trial sentence of the voice copy included,
 * unless "pause to listen" or "preview first" is chosen here), so the user can leave the computer working. It must stay ON and awake: the tool tells the user so.
 * @returns {Promise<{voice:object, want:"video"|"audio", slow:boolean, mixStyle:string, preview:boolean}>}
 */
async function askBeforeWork({ s, vid, how = "local", apiVoiceChosen = false, auto = null }) {
  if (auto) { // v1.3.0: the automatic mode asks nothing — the defaults of the questions below are taken from the settings
    const voice = s.voiceConvert === "on" ? await askVoiceCopy({ s, ownRef: !!String(s.voiceRefFile || "").trim(), auto: true }) : { on: false };
    if (voice.on) voice.check = "auto";
    const want = vid.hasVideo && s.lastResult !== "audio" ? "video" : "audio";
    return { voice, want, slow: want === "video" && s.videoSlow !== false, mixStyle: normaliseMixStyle(s.mixStyle), preview: false, tone: how === "api" ? s.toneMatchApi !== false : true };
  }
  say.plain("\nThe last questions of this step — then the tool works on its own.");
  // v1.2.3: an API voice the person just chose or cloned IS the voice to use: asking "copy the speaker's voice?" again would be the same question twice (Settings → "Make the Urdu sound like the speaker: ON" still applies it)
  const skipCopy = how === "api" && apiVoiceChosen && s.voiceConvert !== "on";
  if (skipCopy) say.info("Voice copy not asked: the voice you chose at the provider is the one used.");
  const voice = skipCopy ? { on: false } : await askVoiceCopy({ s, ownRef: !!String(s.voiceRefFile || "").trim() });
  if (voice.on) voice.check = s.voiceCheck === "listen" ? "listen" : "auto"; // v1.1.0: no question — converted without stopping unless Settings say "listen"; the preview below is the way to listen first
  let want = "audio";
  let slow = false;
  if (vid.hasVideo) {
    want = await askMenu("Result: video or audio?", [
      { name: "Video with the dubbed audio on it", value: "video" },
      { name: "Audio only (an .mp3 named after the choices)", value: "audio" },
    ], s.lastResult === "audio" ? "audio" : "video");
    slow = want === "video" && s.videoSlow !== false; // v1.1.0: a setting (Settings → picture slow-down), no question
  } else say.info("The source has no picture (or it was moved), so the result is audio only.");
  // v1.1.0: match the tone (equalisation) of the original — automatic for a local/own voice, asked for an API voice
  const tone = how === "api" ? (await askMenu("Match tone and room? (EQ, reverb, room tone)", [
    { name: "Yes, match tone and room", value: "yes" },
    { name: "No, leave the API voice as it is", value: "no" },
  ], s.toneMatchApi === false ? "no" : "yes")) === "yes" : true;
  const mixStyle = await askMenu("Dubbing style?", Object.entries(MIX_STYLES).map(([value, name]) => ({ name, value })), normaliseMixStyle(s.mixStyle));
  // v1.0.0: asked HERE, at the start — a short preview to listen to first, or not. "Yes" makes the one place where the tool stops later: after the preview it asks whether to go on.
  const preview = (await askMenu(`Preview first? (about ${s.previewSec} seconds to listen to)`, [
    { name: "No, make the whole dub now (nothing more is asked)", value: "no" },
    { name: "Yes, preview first (it stops once to ask)", value: "yes" },
  ], "no")) === "yes";
  try { saveSettings({ voiceCheck: voice.check || s.voiceCheck, lastResult: vid.hasVideo ? want : s.lastResult, videoSlow: vid.hasVideo && want === "video" ? slow : s.videoSlow, mixStyle }); } catch (e) { log(`could not save the answers: ${e.message}`); }
  return { voice, want, slow, mixStyle, preview, tone };
}

/**
 * v1.2.3: an install / download ends with ONE ✔ or ⚠ line (what happened and what to do). `st.declined` is set by the flow when the person chose not to install:
 * that is an answer, not a failure, so no ⚠ line is printed then.
 */
async function endsWithSummary(name, flow, next = "") {
  const st = { declined: false };
  const r = await flow(st);
  if (r) say.final(FL.installDone({ name, ok: true, next }));
  else if (!st.declined) say.final(FL.installDone({ name, ok: false, next: "read the message above, fix it and choose the option again — what was already downloaded is kept." }));
  return r;
}

// ------------------------------------------------------------------------------------------
// Batch v0.10.0 — optional: the Urdu in the speaker's voice (Seed-VC, local). Returns the files to use (converted where valid, the original elsewhere).
// It never blocks the core path: every problem is reported and the original voice is kept.
// ------------------------------------------------------------------------------------------
export const offerSeedVcSetup = (dir, chk, s) => endsWithSummary("Seed-VC", (st) => seedVcSetupSteps(dir, chk, s, st), "going on with the voice copy.");
async function seedVcSetupSteps(dir, chk, s, st) {
  say.plain("\nSeed-VC is not ready on this computer:");
  chk.problems.forEach((p) => say.plain(`  • ${p}`));
  say.warn(`Installing it downloads ${sizeText("seedvc")}. An NVIDIA graphics card is strongly recommended; on the CPU it can be very slow.`);
  say.info("Use only voices you have the right to use. Seed-VC is a separate project (GPL-3.0 as listed by a mirror; its repository is archived) — the tool does not include it.");
  // v0.14.0: Seed-VC pins PyTorch 2.4.0, which exists only for Python 3.10–3.12 (3.13 fails). So it gets its OWN environment, made from a suitable Python that the tool finds — or installs.
  let plan = planSetup({ dir, commit: s.seedVcCommit, pin: SEEDVC_COMMIT, repo: s.seedVcRepo });
  say.info(plan.envExists
    ? "Seed-VC's own Python environment already exists; the tool will use it."
    : plan.base
      ? `Seed-VC will get its own Python environment, made from Python ${plan.base.version} (your other Pythons are not touched).`
      : `No Python ${SEEDVC_PYTHON_OK.join(" / ")} was found on this computer (Seed-VC does not work with newer ones such as 3.13). The tool can install Python ${SEEDVC_PYTHON_AUTO.version} for it.`);
  const what = await askMenu("Seed-VC", [
    { name: "Install it now (the tool fixes the Python part by itself — you can watch the output)", value: "install" },
    { name: "Show me the commands; I will run them myself", value: "show" },
    { name: "Skip the voice conversion this time", value: "skip" },
  ]);
  if (what === "skip") { st.declined = true; return null; }
  if (what === "show") {
    st.declined = true;
    say.plain("\nRun these in PowerShell (one line at a time), then run step 3 again:");
    if (plan.needPython) { say.cmd(commandText(pythonInstallCommand())); say.info("   (then close and reopen PowerShell)"); }
    plan.cmds.forEach((c) => say.cmd(commandText(c)));
    return null;
  }
  if (plan.needPython) {
    const win = process.platform === "win32";
    if (!win || !hasWinget()) {
      say.err(`Python ${SEEDVC_PYTHON_AUTO.version} is needed and could not be installed automatically here. Install it yourself from ${SEEDVC_PYTHON_AUTO.downloadPage}, then run step 3 again; the tool will find it.`);
      return null;
    }
    const inst = pythonInstallCommand();
    if (!(await askConfirm(`Install Python ${SEEDVC_PYTHON_AUTO.version} now with Windows' own installer (winget; ${sizeText("python310")})? Your other Pythons stay as they are.`, true))) { st.declined = true; return null; }
    say.info(`→ ${inst.label}`);
    const r = await T("Installing Python", async () => runInstall(inst.cmd, inst.args));
    if (r.status !== 0) { say.err("Python could not be installed. You can run it yourself:"); say.cmd(commandText(inst)); return null; }
    saveSettings({ installedByTool: { ...(getSettings().installedByTool || {}), python310: true } }); // so Settings → Downloads can show how to remove it
    plan = planSetup({ dir, commit: s.seedVcCommit, pin: SEEDVC_COMMIT, repo: s.seedVcRepo });
    if (plan.needPython) { say.err("Python was installed, but this window cannot see it yet. Close PowerShell, open it again, and run step 3 again — nothing is lost."); return null; }
  }
  for (const c of plan.cmds) {
    say.info(`→ ${c.label}`);
    try {
      const left = applyPrepare(c);
      if (left > 0) log(`seed-vc: ${left} line(s) of requirements.txt were left out (evaluation-only packages)`);
    } catch (e) {
      say.err(`This step failed (${c.label}): ${e.message}\n  Is the Seed-VC download complete? Delete the folder ${dir} and run step 3 again.`);
      return null;
    }
    const r = await T(`Seed-VC: ${c.label}`, async () => runInstall(c.cmd, c.args, { cwd: c.cwd }));
    if (r.status !== 0) {
      say.err(`This step failed (${c.label}). You can run it yourself:`);
      say.cmd(commandText(c));
      say.info("Scroll up to the first line that says \"error\": it names the package that failed. Nothing already downloaded is lost — running step 3 again continues from here.");
      return null;
    }
  }
  const head = gitHead(dir);
  if (head && !s.seedVcCommit) saveSettings({ seedVcCommit: head });
  const again = checkSeedVc({ dir });
  if (!again.ok) { again.problems.forEach((p) => say.err(p)); return null; }
  return again;
}

/**
 * v1.0.0: MeanVC2 is not ready → show the REAL sizes (asked from the servers), then install it, show the steps, or skip. Returns the check result, or null.
 * `deps` (tests): fetchFn, run, platform.
 */
export const offerMeanVcSetup = (s, chk, deps = {}) => endsWithSummary("MeanVC2", (st) => meanVcSetupSteps(s, chk, deps, st), "going on with the voice copy.");
async function meanVcSetupSteps(s, chk, deps, st) {
  const { fetchFn = fetch, run = spawnSync, platform = process.platform } = deps;
  say.plain("\nMeanVC2 is not ready on this computer:");
  chk.problems.forEach((p) => say.plain(`  • ${p}`));
  say.info("MeanVC2 (Apache-2.0) is a small model that copies a voice from a short recording and runs on the processor through audio.cpp (Apache-2.0). The tool does not include either.");
  say.info("Use only voices you have the right to use. How well it does with Urdu has not been tested here — listen to the trial sentence before you accept it.");
  status("Asking the servers for the real file sizes …");
  const plan = await planDownloads(s, { fetchFn, platform });
  status(null);
  for (const i of plan.items) say.plain(`  • ${i.kind === "runner" ? "the audio.cpp program" : "the MeanVC2 model"}: ${i.name} — ${i.size ? fmtSize(i.size) : "size unknown"} (from the server)`);
  if (plan.items.length) say.info(`To download now: ${fmtSize(plan.totalBytes)} in total (the servers' own figures).`);
  else say.warn(`If you install it, the download is ${sizeText("meanvc2")}.`);
  plan.problems.forEach((p) => say.warn(p));
  const what = await askMenu("MeanVC2", [
    ...(plan.items.length ? [{ name: "Install it now (the tool downloads and unpacks it; you can watch the progress)", value: "install" }] : []),
    { name: "Show me the steps; I will do them myself", value: "show" },
    { name: "Skip the voice conversion this time", value: "skip" },
  ]);
  if (what === "skip") { st.declined = true; return null; }
  if (what === "show") {
    st.declined = true;
    say.plain("\nDo these, then run step 3 again:");
    manualRoute(s, platform).steps.forEach((x) => say.plain(`  ${x}`));
    return null;
  }
  const r = await T("Downloading MeanVC2", () => installMeanVc(s, plan, { fetchFn, run, platform, onProgress: ({ got, total, item }) => status(`Downloading ${item.name}: ${fmtSize(got)}${total ? ` of ${fmtSize(total)}` : ""}`) }));
  status(null);
  if (!r.ok) {
    say.err(r.reason);
    say.info("Nothing half-downloaded is kept. The manual steps:");
    manualRoute(s, platform).steps.forEach((x) => say.plain(`  ${x}`));
    return null;
  }
  const again = checkMeanVc(s, { run, platform });
  if (!again.ok) { again.problems.forEach((p) => say.err(p)); return null; }
  return again;
}

/** Keeps the reference recording as a named voice for later videos (the name and the "replace?" answer were asked BEFORE the work). Never throws. */
function saveVoiceAs(file, name, replace) {
  try {
    const r = saveVoice({ dir: config.voices.dir, name, from: file, seconds: 0, note: "saved from a video", replace });
    say.ok(`Saved the voice "${r.name}"  (${say.path(r.file)}).`);
  } catch (e) {
    say.warn(`The voice was not saved: ${e.message}`);
  }
}

/** Is the local Urdu model usable (Python + torch + transformers + scipy found)? Used only to decide whether the install hint is shown. */
export function checkLocalTts(_s, { pick = pickPython } = {}) {
  return !!pick(["torch", "transformers", "scipy"]).ok;
}

/**
 * v1.0.0 — the voice-copy questions that must be asked BEFORE the work starts (one stop): on/off (and which engine), whose voice, whether to keep the sample.
 * Also makes sure the engine is installed (that has its own questions only when something is missing). Nothing is converted here.
 * @returns {Promise<{on:boolean, engine?:string, profile?:string, saveName?:string, ready?:object}>}
 */
async function askVoiceCopy({ job, s, ownRef, auto = false }) {
  const off = { on: false };
  if (s.voiceConvert === "off") return off;
  let engine = engineOf(s); // "seedvc" (the default) or "meanvc2"
  if (s.voiceConvert !== "on") {
    const other = engine === "seedvc" ? "meanvc2" : "seedvc";
    const a = await askMenu("Copy the speaker's voice?", [
      { name: `Yes, with ${ENGINES[engine].label} on this computer${engine === "seedvc" ? " (needs an NVIDIA card)" : ""}`, value: "yes" },
      { name: `Yes, with ${ENGINES[other].label} instead`, value: "other" },
      { name: "No, not now", value: "no" },
      { name: "No, never (change it in Settings)", value: "never" },
    ]);
    if (a === "never") { saveSettings({ voiceConvert: "off" }); return off; }
    if (a === "no") return off;
    saveSettings({ voiceConvert: "on" });
    if (a === "other") { engine = other; saveSettings({ voiceEngine: other }); }
  }
  const sNow = { ...getSettings(), voiceEngine: engine };
  // whose voice (saved voices): order — the user's own file (Settings) → the voice set as the default → a choice now when voices are saved → a sample cut from this video
  let profile = sNow.voiceProfile || "";
  if (!ownRef && !profile && !auto) {
    const saved = listVoices(config.voices.dir);
    if (saved.length) {
      profile = await askMenu("Whose voice to copy?", [
        { name: "The speaker in THIS video (a sample is cut from it)", value: "" },
        ...saved.map((v) => ({ name: `Saved voice: ${v.name}${v.seconds ? `  (${v.seconds}s)` : ""}`, value: v.name })),
      ]);
    }
  }
  // a sample cut from THIS video can be kept for the next videos — decided now, saved only after the trial sentence is approved by ear
  const ready = await prepareVoiceEngine(sNow, engine, auto);
  if (!ready) return off;
  return { on: true, engine, profile, ready };
}

/** Checks (and, if the user agrees, installs) the chosen voice-copy engine. null = continue with the original Urdu voice. */
async function prepareVoiceEngine(s, engine, auto = false) {
  const params = { ...VC_PARAMS, steps: Number(s.vcSteps) || VC_PARAMS.steps };
  if (engine === "meanvc2") {
    status("Checking MeanVC2 …");
    let mv = checkMeanVc(s);
    status(null);
    if (!mv.ok && auto) { say.warn(`MeanVC2 is not ready (${mv.problems[0]}) — the original Urdu voice is used.`); return null; }
    if (!mv.ok) {
      mv = await offerMeanVcSetup(s, mv);
      if (!mv) { say.info("Continuing with the original Urdu voice."); return null; }
    }
    say.ok(`MeanVC2 will run on: ${mv.backend}${mv.backend === "cpu" ? " (the processor)" : ""}`);
    Object.assign(params, { engine: "meanvc2", model: path.basename(mv.model), backend: mv.backend }); // part of every sentence's fingerprint
    return { params, ctxBase: { engine: "meanvc2", exe: mv.exe, model: mv.model, backend: mv.backend } };
  }
  const dir = seedVcDirOf(s);
  status("Checking Seed-VC …");
  let chk = checkSeedVc({ dir });
  status(null);
  if (!chk.ok && auto) { say.warn(`Seed-VC is not ready (${chk.problems[0]}) — the original Urdu voice is used.`); return null; }
  if (!chk.ok) {
    chk = await offerSeedVcSetup(dir, chk, s);
    if (!chk) { say.info("Continuing with the original Urdu voice."); return null; }
  }
  const head = gitHead(dir);
  if (s.seedVcCommit && head && head !== s.seedVcCommit) say.warn(`The Seed-VC folder is at version ${head.slice(0, 10)}, not ${s.seedVcCommit.slice(0, 10)} (the one first used).`);
  if (chk.pythonVersion && !SEEDVC_PYTHON_OK.includes(chk.pythonVersion)) say.warn(`Python ${chk.pythonVersion} is in use; Seed-VC is made for ${SEEDVC_PYTHON_OK.join(" / ")} (the project suggests ${SEEDVC_PYTHON_HINT}) and may fail.`);
  if (chk.device === "cpu") say.warn(`PyTorch found no graphics card to use, so conversion would run on the CPU — possibly VERY slow (measured on one CPU-only PC: about 2 hours for 1 minute of speech). An API voice such as Fish Audio is the practical choice without a graphics card. With an NVIDIA card, PyTorch usually needs its CUDA build, e.g.:\n  ${CUDA_TORCH_EXAMPLE}\n(an example — check pytorch.org for the exact command for your card).`);
  else say.ok(`Seed-VC will run on: ${chk.device}`);
  return { params, ctxBase: { engine: "seedvc", python: chk.python, dir, device: chk.device } };
}

/**
 * `pre` = the answers of askVoiceCopy / askBeforeWork (asked before the work). Converts with the engine that was prepared there.
 * @returns {{files:Map<string,string>, converted:number, engine?:string}}  the files to use (converted where valid, the original elsewhere)
 */
async function voiceConvertStep({ job, items, ttsDir, found, pre }) {
  const none = { files: found, converted: 0 };
  if (!pre?.on) return none;
  const s = getSettings();
  const engine = pre.engine;
  const E = ENGINES[engine];
  const { params, ctxBase } = pre.ready;

  // the reference sample (whose voice was chosen at the start; the user's own file in Settings still comes first)
  const original = jobPath(job, "original_audio.wav");
  const sRun = { ...s, voiceProfile: s.voiceProfile || pre.profile || "" };
  const ref = referencePath(sRun, jobPath(job, "work"), config.voices.dir);
  if (ref.missingProfile) say.warn(`The saved voice "${ref.missingProfile}" was not found any more; a sample is cut from this video instead.`);
  if (ref.profile) say.info(`Using the saved voice "${ref.profile}".`);
  if (ref.own && !fs.existsSync(ref.file)) { say.warn(`Your reference file was not found: ${ref.file}`); return none; }
  if (!ref.own && !fs.existsSync(ref.file)) {
    status("Choosing a clean sample of the speaker's voice …");
    const a16 = jobPath(job, "work", "ref_analysis_16k.wav");
    fs.mkdirSync(path.dirname(a16), { recursive: true });
    await ffmpeg(["-i", original, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", a16]);
    const pick = pickReference(await frameLevels(a16), items);
    fs.rmSync(a16, { force: true });
    status(null);
    if (!pick.segments.length) {
      say.warn(`No reference sample could be cut from the video (${pick.reason}). Record 15–25 s of the speaker alone and give its path in Settings → Make the Urdu sound like the speaker, then run step 3 again.`);
      return none;
    }
    await buildReference(original, pick.segments, ref.file);
    if (pick.short) say.warn(`Only ${pick.total.toFixed(1)} s of clean speech was found (15–25 s is best).`);
  }
  say.ok(`Reference sample (the voice to copy):  ${say.path(ref.file)}`);
  say.info("It must be ONE clean voice — no music, no Arabic. Listen to it afterwards; if it is wrong, delete it (or set your own file in Settings) and run step 3 again.");

  const ctx = { ...ctxBase, refFile: ref.file, params };
  const staled = staleOutdated(found, ttsDir, ref.file, params);
  if (staled.length) say.warn(`${staled.length} converted sentence(s) no longer matched their source/reference/settings — moved to tts/_vc/_stale/ and converted again.`);
  const ids = [...found.keys()];
  // v1.0.0 (update): the line is refreshed every second with the time spent on the CURRENT sentence and in total, so a slow CPU never looks frozen
  const vcStart = Date.now();
  let cur = { done: 0, total: ids.length, etaSec: 0, id: ids[0], at: Date.now() };
  const fmt = (ms) => formatEta(ms / 1000);
  const showVc = () => status(`Converting the voice: sentence ${Math.min(cur.done + 1, cur.total)}/${cur.total} (${cur.id}) · ${fmt(Date.now() - cur.at)} on this one · ${fmt(Date.now() - vcStart)} in total${cur.etaSec ? ` · ≈ ${formatEta(cur.etaSec)} left` : ""} — working, not frozen`);
  const progress = (p) => { cur = { ...p, at: Date.now() }; showVc(); };

  // The user chose at the start: "listen" = stop after ONE sentence (the only question that can still come); "auto" = no stop at all.
  if (pre.check === "listen" && !applyConverted(found, ttsDir, ref.file, params).used.length) {
    const first = ids[0];
    say.info(`Trying ONE sentence first (${first}) …`);
    status(`Converting ${first} (the first run ${engine === "seedvc" ? "also downloads" : "loads"} the model) …`);
    const t0 = Date.now();
    const trial = await convertAll({ ids: [first], found, ttsDir, ctx, maxFailRun: 1 });
    status(null);
    if (trial.failed.length) {
      say.err(trial.failed[0].error);
      say.info("Continuing with the original Urdu voice.");
      return none;
    }
    const sec = (Date.now() - t0) / 1000;
    const out = path.join(vcDirOf(ttsDir), `${first}.wav`);
    say.ok(`Converted in ${formatEta(sec)}:  ${say.path(out)}`);
    say.plain(`  Original for comparison:  ${say.path(found.get(first))}`);
    if (ids.length > 1) say.info(`All ${ids.length} sentences would take at most about ${formatEta(sec * ids.length)} (the first run is slower: it loads the model).`);
    const go = await askMenu("Convert the rest like this? (listen to the converted sentence first)", [
      { name: "Yes — convert all", value: "all" },
      { name: "No — keep the original Urdu voice (this time)", value: "no" },
    ]);
    if (go !== "all") { discardConverted(ttsDir, [first]); return none; }
  } else say.info(`Converting all ${ids.length} sentences with ${E.label} without stopping. Listen afterwards: the copies are in tts/_vc/ (the originals stay in tts/).`);
  let res;
  cur = { done: 0, total: ids.length, etaSec: 0, id: ids[0], at: Date.now() };
  const beat = setInterval(showVc, 1000); // only while the conversion runs (not while a question is on the screen)
  beat.unref?.();
  try { res = await convertAll({ ids, found, ttsDir, ctx, onProgress: progress }); } finally { clearInterval(beat); }
  status(null);
  res.failed.slice(0, 8).forEach((f) => say.warn(`${f.id}: ${f.error.split("\n")[0]} — kept its original voice.`));
  if (res.failed.length > 8) say.warn(`… and ${res.failed.length - 8} more sentences kept their original voice.`);
  if (res.stopped) say.err(`${E.label} kept failing, so the conversion was stopped. Continuing with the original voice.`);
  const { files, used } = applyConverted(found, ttsDir, ref.file, params);
  say.ok(`${used.length} of ${ids.length} sentences are now in the speaker's voice (tts/_vc/); the rest keep the original voice.`);
  // v1.0.0: the voice was chosen to be kept at the start (a sample cut from THIS video; a saved voice or your own file is already kept)
  if (used.length && !ref.own && !ref.profile) pre.sample = ref.file; // v1.1.0: offered for saving at the very end (offerSaveVoice), not at the start
  return { files, converted: used.length, engine };
}

// ------------------------------------------------------------------------------------------
// Optional lip-sync: only the stretches where Urdu replaced English need a new mouth   [step 5 before v0.9.0, step 4 until v0.14.0, now inside STEP 4 "Video editing"]
// ------------------------------------------------------------------------------------------
/** `jobId` (from the video picked in Video editing) skips the question "which video?". */
export async function lipSync({ jobId } = {}) {
  say.title("Lip-sync (optional)");
  const job = jobId ? loadJob(jobId) : await pickJob("dubbed", "finish step 3 first");
  if (!job) return;
  const s = getSettings();
  const mixWav = jobPath(job, "work", "dub_fit.wav");
  if (!fs.existsSync(jobPath(job, "plan_fit.json")) || !fs.existsSync(mixWav)) return say.err("Run step 3 again first: it makes the final audio that the clips are cut from.");
  const vid = fs.existsSync(timelineVideoOf(job)) ? await probeVideo(timelineVideoOf(job)).catch(() => ({ hasVideo: false })) : { hasVideo: false };
  if (!vid.hasVideo) return say.err("The source file has no picture (or it was moved), so there is nothing to lip-sync.");
  const dir = jobPath(job, "lipsync");
  if (colorWarning(vid)) say.warn(colorWarning(vid));
  const c = await askMenu("Lip-sync — which way?", [
    { name: "Lip-sync on THIS computer, free (the tool installs and runs it; nothing is uploaded)", value: "local" },
    { name: "Send the clips to a lip-sync service AUTOMATICALLY (API: asks which models exist, shows the price, you approve)", value: "api" },
    { name: "Export the clips to send to a lip-sync service BY HAND (only where Urdu replaced English)", value: "export" },
    { name: "Put the lip-synced clips back into the video", value: "compose" },
    { name: "← Back", value: null },
  ]);
  if (!c) return;
  const ctx = { job, s, vid, mixWav, dir };
  try {
    if ((c === "local" || c === "api") && (await askRedo(ctx, c === "local" && !localEngineChoices(cachedGpu()) ? wav2lipTag(s) : null)) === "stop") return;
    if (c === "export") {
      // v1.3.0: cutting again never deletes anything — the earlier results and the list of service jobs are kept under a new name (done (1), _jobs (1).json …)
      await cutClips(ctx, { confirm: true });
    } else if (c === "local") {
      if (!fs.existsSync(path.join(dir, "segments.json"))) {
        say.info("The clips are not cut yet — cutting them now (local only).");
        status("Cutting clips …");
        await cutClips(ctx, { confirm: false });
      }
      await localLipSyncFlow(ctx, s);
    } else if (c === "api") {
      await lipsyncApiFlow(ctx);
    } else {
      await composeBack(ctx);
    }
  } catch (e) {
    status(null);
    say.err(e.message);
    log(`lip-sync failed: ${e.stack}`);
  }
}

/**
 * v1.3.0 — the lip-sync of the automatic mode. `plan` = { engine: "wav2lip" | "latentsync" | "service", providerId? } was chosen when the mode was set up. No question is asked;
 * the clips are cut again when the dub is newer than they are; a service is used only with a known price under the limit.
 * @returns {Promise<{ok:boolean, file?:string, reason?:string}>}
 */
export async function lipSyncAuto(job, plan) {
  say.title("Lip-sync (automatic)");
  const s = getSettings();
  const mixWav = jobPath(job, "work", "dub_fit.wav");
  if (!fs.existsSync(jobPath(job, "plan_fit.json")) || !fs.existsSync(mixWav)) return { ok: false, reason: "the dub's final audio is missing" };
  const vid = fs.existsSync(timelineVideoOf(job)) ? await probeVideo(timelineVideoOf(job)).catch(() => ({ hasVideo: false })) : { hasVideo: false };
  if (!vid.hasVideo) return { ok: false, reason: "the source has no picture" };
  const dir = jobPath(job, "lipsync");
  const ctx = { job, s, vid, mixWav, dir, auto: plan };
  const seg = path.join(dir, "segments.json");
  const before = latestLipVideo(jobPath(job, "output"), job.dubBase || "dub_fit")?.name || null;
  try {
    if (colorWarning(vid)) say.warn(colorWarning(vid));
    let stale = false;
    try { stale = fs.statSync(seg).mtimeMs < fs.statSync(mixWav).mtimeMs; } catch { /* no clips yet */ }
    if (!fs.existsSync(seg) || stale) { // new dub → new clips; the results of the old clips are kept aside (exportSegments), never deleted
      if (stale) say.info("The dub is newer than the clips that were cut before: cutting them again (the earlier results are kept aside).");
      await cutClips(ctx, { confirm: false });
    }
    if (plan.engine === "service") await lipsyncApiFlow(ctx); else await localLipSyncFlow(ctx, s);
  } catch (e) {
    status(null);
    say.err(e.message);
    log(`lip-sync (automatic) failed: ${e.stack}`);
    return { ok: false, reason: e.message.split("\n")[0] };
  }
  const after = latestLipVideo(jobPath(job, "output"), job.dubBase || "dub_fit")?.name || null;
  return after && after !== before ? { ok: true, file: after } : after ? { ok: true, file: after, kept: true } : { ok: false, reason: "no lip-synced video was made (see above)" };
}

/** Cuts lipsync/seg_NNN.mp4 + audio (local only; nothing is sent anywhere). */
async function cutClips({ job, s, vid, mixWav, dir }, { confirm }) {
  const { plan, audioDuration } = readJson(job, "plan_fit.json");
  const maxLen = Number(s.lipsyncMaxSegSec) || 0;
  const segments = planSegments({ plan, events: readJson(job, "timeline.json"), audioDuration, pad: s.lipsyncPadSec, mergeGap: s.lipsyncMergeGapSec, maxLen });
  const total = segments.reduce((a, g) => a + g.end - g.start, 0);
  say.plain(`${segments.length} clip(s), ${formatDuration(total)} in total, out of ${formatDuration(audioDuration)} of video (${((100 * total) / audioDuration).toFixed(0)}%). Arabic and pauses keep their original lips and are not included — services bill by the minute, so this is also cheaper.`);
  const long = segments.filter((g) => g.long);
  if (long.length) say.warn(`${long.length} clip(s) are longer than your limit (${maxLen} s) because ONE sentence is that long — a sentence is never cut in the middle: ${long.map((g) => g.n).join(", ")}`);
  if (confirm && !(await askConfirm("Cut the clips now?", true))) return false;
  const r = await T("Cutting the lip-sync clips", () => exportSegments({ segments, sourceVideo: timelineVideoOf(job), dubWav: mixWav, outDir: dir, video: vid, onProgress: (d, t) => status(`Cutting clips ${d}/${t}`) }));
  status(null);
  say.ok(`${r.manifest.segments.length} clips in:  ${say.path(dir)}`);
  if (r.kept?.length) say.info(`Nothing was deleted: the earlier results were kept as ${r.kept.map((k) => `lipsync/${k}`).join(" and ")}.`);
  if (confirm) say.info("Read lipsync/README.txt: send each clip to a lip-sync service, save every result in lipsync/done/ with the SAME name, then choose “Put the lip-synced clips back”.");
  return true;
}

async function composeBack({ job, vid, mixWav, dir, tag }) {
  const manifest = readJson(job, "lipsync/segments.json");
  const { found, missing } = findDone(manifest, dir, fs);
  if (!found.length) return say.warn(`No returned clips found. Put them in:  ${say.path(path.join(dir, "done"))}  (same names: seg_001.mp4 …).`);
  if (missing.length) say.warn(`${missing.length} clip(s) have no lip-synced version yet (${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}): they keep their original frames.`);
  const base = job.dubBase || "dub_fit";
  const outDir = jobPath(job, "output");
  // v1.3.0: the lip-synced video is NEVER written over an earlier one: the first is "<dub>_lipsync.mp4", the next "(2)", "(3)" …; the same clips and dub give the same video, so nothing is built twice
  const same = lipVideoUpToDate({ job, mixWav, dir }, manifest);
  if (same) return say.final({ ok: true, text: `${path.basename(same)} in output/ is already built from these clips — nothing was changed.` });
  const outName = nextLipName(outDir, base);
  const out = path.join(outDir, outName);
  await T("Putting the lip-synced clips back", () => composeLipsync({ sourceVideo: timelineVideoOf(job), dubWav: mixWav, clips: found, video: vid, workDir: jobPath(job, "work", "compose"), outPath: out, onProgress: status }));
  status(null);
  job.lipsyncRuns = { ...(job.lipsyncRuns || {}), [outName]: tag || { engine: "by hand" } }; // v1.3.0: what this video was made with (lipsyncTag.js)
  saveJob(job);
  say.media(job.id, [{ path: path.join(outDir, `${base}.mp4`), label: "Dub (before lip-sync)" }, { path: out, label: `Lip-synced — ${outName}` }]); // v1.5.3: both here, side by side
  say.plain("\n" + stepReport({ title: "lip-sync (step 4)", files: [out], facts: [`${found.length} clip(s) lip-synced${missing.length ? `, ${missing.length} kept their original frames` : ""}. The file is in output/ next to its dub.`] }).join("\n"));
  say.final(FL.composeDone({ file: outName, lipsynced: found.length, kept: missing.length }));
}

/** the NEWEST lip-synced video of this dub is already there and newer than every clip result and the dub → its path, else null. */
function lipVideoUpToDate({ job, mixWav, dir }, manifest) {
  try {
    const latest = latestLipVideo(jobPath(job, "output"), job.dubBase || "dub_fit");
    if (!latest) return null;
    const out = jobPath(job, "output", latest.name);
    const t = fs.statSync(out).mtimeMs;
    const inputs = [mixWav, ...findDone(manifest, dir, fs).found.map((f) => f.doneFile)].filter(Boolean);
    const newest = Math.max(...inputs.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }));
    return t >= newest ? out : null;
  } catch { return null; }
}

/**
 * v1.2.3: the lip-synced video of this dub is already made and up to date → ask whether to do it all again (a new run). Nothing is deleted: the first video and its
 * clips' results stay; the new video is "… (2).mp4". "stop" = the person kept the existing one. The results are moved only when the new run really starts (`ctx.redo`).
 */
async function askRedo(ctx, tag = null) {
  const { job, dir } = ctx;
  if (!fs.existsSync(path.join(dir, "segments.json"))) return "go";
  const manifest = readJson(job, "lipsync/segments.json");
  if (pendingSegments(manifest, dir).length) return "go";
  const ready = lipVideoUpToDate(ctx, manifest);
  if (!ready) return "go"; // the video is missing or older than its clips: it is built again by the normal flow
  const next = nextLipName(jobPath(job, "output"), job.dubBase || "dub_fit");
  const before = job.lipsyncRuns?.[path.basename(ready)];
  // v1.3.0: the settings decide. Another engine / enhancement / quality than the existing video was made with → a NEW version is expected: it is made at once (no question), saved
  // as the next "(n)", and every finished stage that still applies is reused. The same settings → the same result: only a deliberate "again" repeats it.
  if (tag && before && !sameTag(before, tag)) {
    say.info(`The settings changed since ${path.basename(ready)} was made (${describeTagChange(before, tag)}): a new version is made now and saved as ${next}. The stages that are already done are reused.`);
    ctx.redo = true;
    return "go";
  }
  if (!(await askConfirm(`${path.basename(ready)} was already made${tag && before ? " with exactly these settings, so the same result is expected" : ""}. Do the lip-sync again from the start anyway? (the first result stays untouched; the new one is saved as ${next}; finished stages are reused)`, false))) {
    say.final({ ok: true, text: `Kept: ${path.basename(ready)} in output/ — nothing was changed.` });
    return "stop";
  }
  ctx.redo = true;
  return "go";
}

/** v1.2.3: at the moment a new run really starts: the first run's results are kept aside, the new run starts with an empty lipsync/done/. */
function startRedo(ctx) {
  if (!ctx.redo) return;
  ctx.redo = false;
  const r = archiveResults(ctx.dir);
  say.info(`Starting again. The first results are kept in lipsync/${r.moved.join(" and lipsync/") || "done"}; the new video will be ${nextLipName(jobPath(ctx.job, "output"), ctx.job.dubBase || "dub_fit")}.`);
}

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

/**
 * Batch v0.11.0 — the automatic route. Order, every time: which service → key → which models EXIST (asked of the service) → the service's own price estimate →
 * explicit consent that shows what leaves this computer → ONE clip first → the rest. Any refusal (key, plan, payment) stops and says what to do by hand instead.
 */
async function lipsyncApiFlow(ctx) {
  const { job, vid, dir } = ctx;
  let s = ctx.s;
  const ORDER = ["heygen", "syncso", "elevenlabs"];
  const pid = ctx.auto ? ctx.auto.providerId : await askMenu("Which lip-sync service?", [
    ...Object.entries(LIPSYNC_PROVIDERS).sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b)).map(([k, p]) => ({ name: `${p.label}${p.api && !hasKey(p.keyName) ? "   (no key saved yet)" : ""} — ${p.note}`, value: k })),
    { name: "← Back", value: null },
  ]);
  if (!pid) return;
  const provider = LIPSYNC_PROVIDERS[pid];
  if (!fs.existsSync(path.join(dir, "segments.json"))) {
    say.info("The clips are not cut yet — cutting them now (local only, nothing is sent).");
    status("Cutting clips …");
    await cutClips(ctx, { confirm: false });
  }
  if (!provider.api) {
    say.plain(`\n${provider.label}\n`);
    provider.manual.forEach((l, i) => say.plain(`  ${i + 1}. ${l}`));
    say.plain(`\nThe clips are here:  ${say.path(dir)}`);
    return;
  }
  const manifest = readJson(job, "lipsync/segments.json");
  const maxLen = Number(s.lipsyncMaxSegSec) || 0;
  if (maxLen && manifest.segments.some((g) => g.duration > maxLen + 0.01 && !g.long)) say.warn(`Some clips are longer than your limit (${maxLen} s): cut the clips again (“by hand” option) to apply it.`);
  if (!hasKey(provider.keyName) && ctx.auto) return say.final({ ok: false, text: `${provider.label} lip-sync stopped: no API key is saved.` });
  if (!hasKey(provider.keyName)) {
    try { setKey(provider.keyName, await askSecret(`Paste your ${provider.label} API key (saved on this computer only):`)); } catch (e) { return say.err(e.message); }
  }
  const key = getKey(provider.keyName);
  s = saveSettings({ lipsyncProvider: pid });

  // which models EXIST — ask the service itself
  status(`Asking ${provider.label} which models it offers …`);
  let models = [];
  let fromService = provider.modelsFromService !== false; // HeyGen has no list to ask: its two modes come from its documentation
  try {
    models = await provider.listModels({ key, settings: s });
  } catch (e) {
    status(null);
    if (e.code === "API_AUTH") return say.err(`${e.message}\nThe key or the plan was refused. You can still do the lip-sync by hand (“by hand” option).`);
    say.warn(`Could not ask the service which models it has (${e.message}). Using the names from its documentation.`);
    fromService = false;
  }
  status(null);
  if (!models.length) { models = SYNC_FALLBACK_MODELS; fromService = false; }
  const ordered = [...models].sort((a, b) => (b.name === s.lipsyncModel) - (a.name === s.lipsyncModel));
  const model = ctx.auto ? (ordered.find((m) => m.name === s.lipsyncModel)?.name || ordered[0].name) : await askMenu(fromService ? "Models this service offers" : "Modes / models (from the service's documentation — it has no list to ask)", ordered.map((m) => ({ name: `${m.name}${m.version ? ` ${m.version}` : ""}${m.description ? ` — ${m.description}` : ""}${m.name === s.lipsyncModel ? "   (last used)" : ""}`, value: m.name })));
  s = saveSettings({ lipsyncModel: model });
  ctx.tag = serviceTag(pid, model);

  startRedo(ctx);
  const todo = pendingSegments(manifest, dir);
  if (!todo.length) return composeBack(ctx); // every clip has its result: the video is only built again (it was missing or older than they are)
  const up = describeUpload(todo, dir);
  const oversize = todo.filter((g) => fs.statSync(path.join(dir, g.file)).size >= (provider.directLimit ?? Infinity));
  if (oversize.length) say.warn(`${oversize.length} clip(s) are too big for ${provider.label}'s direct upload (${mb(provider.directLimit)}): ${oversize.slice(0, 10).map((g) => g.n).join(", ")}. They will fail. Set a shorter “lipsyncMaxSegSec” in settings.json (e.g. 20) and cut the clips again.`);

  // the service's own price estimate (and whether the plan allows the longest clip). A missing estimate never blocks anything.
  status("Asking for a price estimate …");
  let est = null;
  let longCheck = null;
  try {
    est = await provider.estimate({ key, settings: s, model, duration: up.seconds, fps: vid.fps });
    longCheck = await provider.estimate({ key, settings: s, model, duration: up.longest, fps: vid.fps });
  } catch (e) {
    status(null);
    if (e.code === "API_AUTH") return say.err(`${e.message}\nThe key or the plan was refused. You can still do the lip-sync by hand (“by hand” option).`);
    say.warn(`No price estimate (${e.message}).`);
  }
  status(null);
  say.plain(`\n${up.clips} clip(s) with no result yet · ${formatDuration(up.seconds)} of video (billed by the second) · the longest ${up.longest.toFixed(1)} s · ${mb(up.bytes)} to upload`);
  if (est?.source === "published rates") {
    say.plain(`Rough estimate: ≈ $${est.usd.toFixed(2)} for ${formatDuration(up.seconds)} (${provider.label}'s developer pricing page: $${HEYGEN_RATES[model]}/second in "${model}" mode). The service has no price endpoint and its own pages quote different rates ($0.84 or $2.00 per minute for speed) — check the price in your account before you agree.`);
  } else {
    say.plain(est
      ? `Estimated price: ${est.usd !== null ? `≈ $${est.usd.toFixed(2)}` : "?"}${est.credits !== null ? ` (${est.credits} credits)` : ""} — the service's own estimate; its real price is what counts.`
      : "No estimate from the service: check its pricing page before you agree.");
  }
  if (longCheck && longCheck.allowed === false) {
    say.warn(`Your plan does not allow a clip as long as the longest one (${up.longest.toFixed(1)} s)${longCheck.limit ? `; the limit it reports is ${longCheck.limit}` : ""}${longCheck.requiredPlan ? `; a “${longCheck.requiredPlan}” plan would` : ""}. Those clips will be refused. Set “lipsyncMaxSegSec” in settings.json, cut the clips again, or do it by hand.`);
  }
  say.warn(`This sends the PICTURE (the faces) of those clips and the dubbed audio to ${provider.label}. Only the stretches where Urdu replaced English — never the Arabic and never the pauses.`);
  if (ctx.auto) { // v1.3.0: the automatic mode was set up knowing this service bills; it sends only when the price is KNOWN and under the limit (Settings: autoMaxUsd, default 10)
    const cap = Number(s.autoMaxUsd) > 0 ? Number(s.autoMaxUsd) : 10;
    if (est?.usd == null) return say.final({ ok: false, text: `${provider.label} lip-sync was not started: it gave no price, and the automatic mode never sends without one — use the lip-sync menu to decide by hand.` });
    if (est.usd > cap) return say.final({ ok: false, text: `${provider.label} lip-sync was not started: the estimate (≈ $${est.usd.toFixed(2)}) is above your limit ($${cap}) — raise "autoMaxUsd" in settings.json or use the lip-sync menu.` });
  } else if (!(await askConfirm(`Send them to ${provider.label} now?`, false))) return say.info("Nothing was sent.");

  const run = (only) => T(`Lip-sync by ${provider.label}`, () => runLipsyncApi({ manifest, dir, providerId: pid, settings: s, key, model, only, onProgress: ({ done, total }) => status(`Lip-sync ${done}/${total} — waiting for the service (this takes minutes) …`) }));
  const report = (r, total, next, overall = false) => {
    status(null);
    const have = overall ? findDone(manifest, dir, fs).found.length : r.done.length; // a full run counts every clip that has its result, also the first one made before
    if (overall) total = manifest.segments.length;
    if (r.done.length) say.plain(`  Results: ${say.path(path.join(dir, "done"))}`);
    r.warnings.forEach((w) => say.warn(w));
    FL.groupFailures(r.failed.map((f) => ({ n: f.n, error: f.error }))).slice(0, 8).forEach((g) => { say.warn(`clip${g.ns.length > 1 ? "s" : ""} ${FL.rangeText(g.ns)} failed: ${g.error}`); say.hint(g.error); });
    if (r.stopped) say.err(`${r.stopped}\nNothing more was sent. Clips that were already accepted keep their job ids (lipsync/_jobs.json). You can do the rest by hand (“by hand” option).`);
    // v1.2.3: the LAST line: what happened and what to do
    if (r.stopped) say.final({ ok: false, text: `${provider.label} lip-sync stopped: ${have} of ${total} clips done — the rest was not sent; do it later by this option or by hand.` });
    else if (r.pending.length) say.final({ ok: false, text: `${provider.label}: ${have} of ${total} clips done, ${r.pending.length} still being made (${FL.rangeText(r.pending)}) — choose this option again later; they are not sent twice.` });
    else say.final(FL.lipSyncRun({ engine: provider.label, done: have, failed: r.failed.length, total, reason: FL.commonReason(r.failed), next }));
  };

  if (!ctx.auto && todo.length > 1 && (await askConfirm("Try only the FIRST clip first? (recommended — you see the result before paying for the rest)", true))) {
    const r = await run([todo[0].n]);
    report(r, 1, "look at the result, then decide about the other clips.");
    if (!r.done.length) return;
    say.plain(`  Result:    ${say.path(path.join(dir, "done", todo[0].file))}\n  Original:  ${say.path(path.join(dir, todo[0].file))}`);
    if (!(await askConfirm("Look at the result. Send the remaining clips?", true))) return;
  }
  report(await run(null), todo.length, undefined, true);
  if (findDone(manifest, dir, fs).found.length) await composeBack(ctx); // v1.3.0: no question — the clips are put back right away, into a NEW file (an earlier video is never replaced)
}

/**
 * v1.2.0: Wav2Lip, installed and run by the tool. Not ready → offer to install it (git clone, own Python environment, packages, weights checked by SHA-256);
 * ready → run it clip by clip (first clip first), then offer to put the results back. Nothing is uploaded anywhere.
 */
async function wav2lipFlow(ctx, s) {
  const wdir = wav2lipDirOf(s);
  let chk = checkWav2Lip({ dir: wdir });
  if (!chk.ok && ctx.auto) { say.final({ ok: false, text: `Wav2Lip is not ready (${chk.problems[0]}) — install it once from Video editing → Lip-sync, then run the automatic mode again.` }); return; }
  if (!chk.ok) {
    chk = await offerWav2LipSetup(wdir, chk);
    if (!chk) return;
  }
  // v1.2.1: optional GFPGAN face restoration (Settings → Wav2Lip face enhancement)
  let extraEnv = {};
  ctx.tag = { ...wav2lipTag(s), enhance: "off" }; // what the video is recorded as made with (lipsyncTag.js); the enhancement is added below when it really runs
  if (enhanceOn(s)) {
    const g = checkGfpgan({ dir: wdir });
    const ready = g.ok || (!ctx.auto && (await offerGfpganSetup(wdir, g)));
    if (ready) {
      ctx.tag = wav2lipTag(s);
      extraEnv = enhanceEnv(wdir, enhanceWeight(s));
      say.warn(`Face enhancement (GFPGAN, ${enhanceLevelOf(s)}) is ON: the face is redrawn sharp on every frame. On a processor expect SECONDS per frame (a 10-second clip can take 10+ minutes); with an NVIDIA card it is fast. The first clip tells the real speed. To switch it off: Settings → Wav2Lip face enhancement.`);
    } else say.info("Going on without the face enhancement.");
  }
  const nvidia = hasNvidia();
  await runLocalClips(ctx, {
    name: "Wav2Lip", key: "wav2lip",
    note: `${nvidia ? "NVIDIA card found" : "no NVIDIA card: processor only — slow; the speed has not been measured, so the first clip is also the test"}`,
    hint: "Wav2Lip redraws a small mouth region at low resolution, so the mouth can look soft on HD video. Its licence limits commercial use.",
    run: async (list, onProgress) => {
      const exe = config.audio.ffmpegBin;
      const ffmpegDir = path.isAbsolute(exe) ? path.dirname(exe) : "";
      const r = await runWav2Lip({ dir: wdir, python: chk.python, clipsDir: ctx.dir, clips: list, resize: 1, cpu: !nvidia, quality: qualityOf(getSettings()), extraEnv, ffmpegDir, onProgress });
      if (r.patched === false) say.warn(`The picture-quality improvement could not be applied (${r.patchReason}). Wav2Lip ran as it is, so the picture may be softer and its colours may differ a little.`);
      return r;
    },
  });
}

/**
 * v1.2.1: the clip-by-clip part shared by every local engine: lists what is left, offers to try the FIRST clip first (result + speed), then runs the rest,
 * then offers to put the results back. `run(list, onProgress)` returns {done, failed}.
 */
async function runLocalClips(ctx, { name, key, note, hint, run }) {
  const { job, dir } = ctx;
  const manifest = readJson(job, "lipsync/segments.json");
  startRedo(ctx);
  const todo = pendingSegments(manifest, dir);
  if (!todo.length) return composeBack(ctx); // every clip has its result: the video is only built again (it was missing or older than they are)
  const secs = todo.reduce((a, g) => a + g.duration, 0);
  say.plain(`\n${todo.length} clip(s), ${formatDuration(secs)} of video to lip-sync on this computer (${note}). Nothing is uploaded.`);
  if (hint) say.info(hint);
  const go = async (only) => {
    const list = only ? todo.filter((g) => only.includes(g.n)) : todo;
    const r = await T(`${name} lip-sync`, () => run(list, ({ i, total, n }) => status(`${name}: clip ${n} (${i}/${total}) …`)));
    status(null);
    if (r.done.length || r.reused?.length) say.plain(`  Results: ${say.path(path.join(dir, "done"))}`);
    if (r.reused?.length) say.info(`${r.reused.length} clip(s) were NOT processed again: the same result (same clip, audio and settings) was made before and was copied.`);
    if (r.stage1Reused?.length) say.info(`${r.stage1Reused.length} clip(s) kept their Wav2Lip stage from before — only the face-enhancement stage ran for them.`);
    // the same message for several clips is ONE line ("clips 1–6: …"), not one line per clip
    FL.groupFailures(r.failed).slice(0, 8).forEach((g) => { say.warn(`clip${g.ns.length > 1 ? "s" : ""} ${FL.rangeText(g.ns)}: ${g.error} — ${g.ns.length > 1 ? "they keep" : "it keeps"} the original picture${g.error.startsWith("no face") ? "" : ` (details: _error_${key}_${g.ns[0]}.log in the lipsync folder)`}`); say.hint(g.error); });
    return { r, line: FL.lipSyncRun({ engine: name, done: r.done.length + (r.skipped?.length || 0), failed: r.failed.length, total: list.length, reason: FL.commonReason(r.failed) }) };
  };
  if (!ctx.auto && todo.length > 1 && (await askConfirm("Try only the FIRST clip first? (recommended — you see the result and the speed before the rest)", true))) {
    const t0 = Date.now();
    const { r, line } = await go([todo[0].n]);
    if (!r.done.length) return say.final(line);
    const took = (Date.now() - t0) / 1000;
    say.plain(`  Result:    ${say.path(path.join(dir, "done", todo[0].file))}\n  Original:  ${say.path(path.join(dir, todo[0].file))}`);
    say.info(`The first clip (${todo[0].duration.toFixed(1)} s of video) took ${formatDuration(took)}: the rest ≈ ${formatDuration(took * (secs - todo[0].duration) / Math.max(todo[0].duration, 0.5))} if the speed is similar.`);
    say.final(FL.lipSyncRun({ engine: name, done: 1, failed: 0, total: 1, next: "look at the result, then decide about the other clips." }));
    if (!(await askConfirm("Look at the result. Do the remaining clips?", true))) return;
  }
  const { line } = await go(null);
  say.final(line);
  if (findDone(manifest, dir, fs).found.length) await composeBack(ctx); // v1.3.0: no question — the clips are put back right away, into a NEW file (an earlier video is never replaced)
}

/** v1.2.1: which local engine? LatentSync is listed ONLY when an NVIDIA card with enough video memory was found; otherwise Wav2Lip is used directly. */
async function localLipSyncFlow(ctx, s) {
  const gpu = cachedGpu();
  const choices = localEngineChoices(gpu);
  if (!choices) return wav2lipFlow(ctx, s);
  if (ctx.auto) return ctx.auto.engine === "latentsync" ? latentSyncFlow(ctx, s, latentSyncVariant(gpu)) : wav2lipFlow(ctx, s); // v1.3.0: the automatic mode uses the engine it was set up with
  const e = await askMenu("Which lip-sync on this computer?", choices);
  if (!e) return;
  return e === "latentsync" ? latentSyncFlow(ctx, s, latentSyncVariant(gpu)) : wav2lipFlow(ctx, s);
}

/** LatentSync (NVIDIA card only): not ready → offer to install it; ready → the shared clip-by-clip flow. */
async function latentSyncFlow(ctx, s, variant) {
  const ldir = latentSyncDirOf(s);
  let chk = checkLatentSync({ dir: ldir });
  if (!chk.ok && ctx.auto) { say.final({ ok: false, text: `LatentSync is not ready (${chk.problems[0]}) — install it once from Video editing → Lip-sync, then run the automatic mode again.` }); return; }
  if (!chk.ok) {
    chk = await offerLatentSyncSetup(ldir, chk, variant);
    if (!chk) return;
  }
  ctx.tag = latentSyncTag(variant);
  await runLocalClips(ctx, {
    name: "LatentSync", key: "latentsync",
    note: `NVIDIA ${cachedGpu().name}; slow even so: expect roughly a minute or more per second of video — the first clip tells the real speed`,
    hint: "LatentSync redraws the mouth area with a diffusion model (sharper than Wav2Lip). It works at 25 frames per second. Not tested on real Urdu speech or on this tool's clips.",
    run: async (list, onProgress) => {
      const exe = config.audio.ffmpegBin;
      return runLatentSync({ dir: ldir, python: chk.python, variant, clipsDir: ctx.dir, clips: list, ffmpegDir: path.isAbsolute(exe) ? path.dirname(exe) : "", onProgress });
    },
  });
}

/** Installs LatentSync step by step (asks once). Returns a fresh check result when ready, otherwise null. */
const offerLatentSyncSetup = (ldir, chk, variant) => endsWithSummary("LatentSync", (st) => latentSyncSetupSteps(ldir, chk, variant, st), "continuing with the lip-sync.");
async function latentSyncSetupSteps(ldir, chk, variant, st) {
  say.plain("\nLatentSync is not ready on this computer:");
  chk.problems.forEach((p) => say.plain(`  • ${p}`));
  say.warn("Installing it downloads about 10 GB (PyTorch with CUDA, the packages and about 5 GB of weights). On Windows some packages are built on your computer and need the Microsoft C++ Build Tools — if one fails, the message says so.");
  say.info("LatentSync is a separate open-source project (Apache-2.0); the tool does not include it. It gets its own Python environment. The weights come from Hugging Face through its official library.");
  const what = await askMenu("LatentSync", [{ name: "Install it now (everything is done by the tool; you can watch the output)", value: "install" }, { name: "Not now", value: "skip" }]);
  if (what !== "install") { st.declined = true; return null; }
  if (!hasGit()) { say.err("Git is needed to download the code. Install it (https://git-scm.com/downloads), reopen the window and choose this option again."); return null; }
  const base = findLatentSyncPython();
  const envExists = fs.existsSync(envPythonOf(latentSyncEnvDirOf(ldir)));
  if (!base && !envExists) { say.err(`No Python ${LATENTSYNC_PYTHON_OK.join(" / ")} was found (3.12 does not work with LatentSync). Install Python 3.10 (https://www.python.org/downloads/release/python-31011/) and choose this option again.`); return null; }
  const cmds = latentSyncCommands({ dir: ldir, base: base || { cmd: "python", args: [] }, variant, envExists, haveRepo: fs.existsSync(path.join(ldir, "scripts", "inference.py")), commit: getSettings().latentSyncCommit, pin: LATENTSYNC_COMMIT, repo: getSettings().latentSyncRepo || "" });
  for (const c of cmds) {
    say.info(`→ ${c.label}`);
    const r = await T(`LatentSync: ${c.label}`, async () => runInstall(c.cmd, c.args, { cwd: c.cwd }));
    if (r.status !== 0) {
      say.err(`This step failed (${c.label}). You can run it yourself:`);
      say.cmd(commandText(c));
      say.info("Scroll up to the first line that says \"error\". Nothing already downloaded is lost — choosing this option again continues from here.");
      return null;
    }
  }
  const again = checkLatentSync({ dir: ldir });
  if (!again.ok) { again.problems.forEach((p) => say.err(p)); return null; }
  return again;
}

/** GFPGAN into Wav2Lip's environment (packages, a one-line fix in basicsr, the weights checked by SHA-256). true = ready. */
const offerGfpganSetup = (wdir, chk) => endsWithSummary("Face enhancement (GFPGAN)", (st) => gfpganSetupSteps(wdir, chk, st), "the lip-sync goes on with it.");
async function gfpganSetupSteps(wdir, chk, st) {
  say.plain("\nFace enhancement (GFPGAN) is not ready:");
  chk.problems.forEach((p) => say.plain(`  • ${p}`));
  if (chk.problems.some((p) => /Wav2Lip Python environment/.test(p))) { st.declined = true; say.info("It needs Wav2Lip's own Python environment, which is made when Wav2Lip is installed."); return false; }
  say.warn(`Installing it downloads about 1 GB (packages ≈ 0.5 GB and the weights ≈ ${Math.round(GFPGAN_FILE.approx / 1e6)} MB, accepted only when their SHA-256 matches). It goes into Wav2Lip's own environment.`);
  const what = await askMenu("Face enhancement", [{ name: "Install it now", value: "install" }, { name: "Not now (lip-sync without it)", value: "skip" }]);
  if (what !== "install") { st.declined = true; return false; }
  const nvidia = hasNvidia();
  if (chk.problems.some((p) => /lacks packages/.test(p))) {
    for (const c of gfpganCommands({ dir: wdir, nvidia })) {
      say.info(`→ ${c.label}`);
      const r = await T(`GFPGAN: ${c.label}`, async () => runInstall(c.cmd, c.args, { cwd: c.cwd }));
      if (r.status !== 0) { say.err(`This step failed (${c.label}). You can run it yourself:`); say.cmd(commandText(c)); return false; }
    }
    const fix = patchBasicsr(wav2lipEnvDirOf(wdir));
    if (!fix.ok) say.warn(`${fix.reason} — GFPGAN may fail to start.`);
  }
  if (chk.problems.some((p) => /weights/.test(p))) {
    const w = await T("Downloading the GFPGAN weights", () => fetchWeights({ dir: wdir, files: [GFPGAN_FILE], onProgress: ({ got, total }) => status(`GFPGAN weights: ${(got / 1e6).toFixed(0)}${total ? ` / ${(total / 1e6).toFixed(0)}` : ""} MB`) }));
    status(null);
    if (w.failed.length) { w.failed[0].errors.forEach((e) => say.plain(`    ${e}`)); say.info(`Put the file by hand at ${path.join(wdir, GFPGAN_FILE.rel)} and try again.`); return false; }
  }
  const again = checkGfpgan({ dir: wdir });
  if (!again.ok) { again.problems.forEach((p) => say.err(p)); return false; }
  return true;
}

/** Installs Wav2Lip step by step (asks once). Returns a fresh check result when it is ready, otherwise null. */
const offerWav2LipSetup = (wdir, chk) => endsWithSummary("Wav2Lip", (st) => wav2lipSetupSteps(wdir, chk, st), "continuing with the lip-sync.");
async function wav2lipSetupSteps(wdir, chk, st) {
  say.plain("\nWav2Lip is not ready on this computer:");
  chk.problems.forEach((p) => say.plain(`  • ${p}`));
  const nvidia = hasNvidia();
  say.warn(`Installing it downloads about ${nvidia ? "2.5 GB" : "1 GB"} (PyTorch ${nvidia ? "" : "CPU build, "}and the packages) plus two weight files: ${WAV2LIP_FILES.map((f) => `${f.id} ≈ ${Math.round(f.approx / 1e6)} MB`).join(", ")}. The weights are public mirrors, accepted only when their SHA-256 matches.`);
  say.info("Wav2Lip is a separate open-source project; the tool does not include it. It gets its own Python environment: your other Pythons are not touched.");
  const what = await askMenu("Wav2Lip", [
    { name: "Install it now (everything is done by the tool; you can watch the output)", value: "install" },
    { name: "Not now", value: "skip" },
  ]);
  if (what !== "install") { st.declined = true; return null; }
  if (!hasGit()) {
    if (process.platform === "win32" && hasWinget() && (await askConfirm("Git (needed to download the code) is not installed. Install it now with Windows' own installer (winget)?", true))) {
      const r = await T("Installing Git", async () => runInstall("winget", ["install", "-e", "--id", "Git.Git", "--accept-package-agreements", "--accept-source-agreements"]));
      if (r.status !== 0) { say.err("Git could not be installed. Install it from https://git-scm.com/download/win and run this again."); return null; }
      say.err("Git was installed, but this window cannot see it yet. Close PowerShell, open it again and choose this option again — nothing is lost.");
      return null;
    }
    say.err("Git is needed to download the code. Install it (https://git-scm.com/downloads), reopen the window and choose this option again.");
    return null;
  }
  let base = findCompatiblePython();
  if (!base && !fs.existsSync(envPythonOf(wav2lipEnvDirOf(wdir)))) {
    const win = process.platform === "win32";
    if (!win || !hasWinget()) { say.err(`No Python ${SEEDVC_PYTHON_OK.join(" / ")} was found. Install Python ${SEEDVC_PYTHON_AUTO.version} from ${SEEDVC_PYTHON_AUTO.downloadPage} and choose this option again.`); return null; }
    if (!(await askConfirm(`No Python ${SEEDVC_PYTHON_OK.join(" / ")} found. Install Python ${SEEDVC_PYTHON_AUTO.version} now with winget (${sizeText("python310")})? Your other Pythons stay as they are.`, true))) { st.declined = true; return null; }
    const inst = pythonInstallCommand();
    const r = await T("Installing Python", async () => runInstall(inst.cmd, inst.args));
    if (r.status !== 0) { say.err("Python could not be installed. You can run it yourself:"); say.cmd(commandText(inst)); return null; }
    saveSettings({ installedByTool: { ...(getSettings().installedByTool || {}), python310: true } });
    base = findCompatiblePython();
    if (!base) { say.err("Python was installed, but this window cannot see it yet. Close PowerShell, open it again and choose this option again — nothing is lost."); return null; }
  }
  const envExists = fs.existsSync(envPythonOf(wav2lipEnvDirOf(wdir)));
  const cmds = wav2lipCommands({ dir: wdir, base: base || { cmd: "python", args: [] }, envExists, haveRepo: fs.existsSync(path.join(wdir, "inference.py")), commit: getSettings().wav2lipCommit, pin: WAV2LIP_COMMIT, repo: getSettings().wav2lipRepo || "", nvidia });
  for (const c of cmds) {
    say.info(`→ ${c.label}`);
    const r = await T(`Wav2Lip: ${c.label}`, async () => runInstall(c.cmd, c.args, { cwd: c.cwd }));
    if (r.status !== 0) {
      say.err(`This step failed (${c.label}). You can run it yourself:`);
      say.cmd(commandText(c));
      say.info("Scroll up to the first line that says \"error\". Nothing already downloaded is lost — choosing this option again continues from here.");
      return null;
    }
  }
  const head = gitHead(wdir);
  if (head && !getSettings().wav2lipCommit) saveSettings({ wav2lipCommit: head });
  say.info("→ download the weight files (checked by SHA-256)");
  const w = await T("Downloading the Wav2Lip weights", () => fetchWeights({ dir: wdir, onProgress: ({ got, total, file }) => status(`${file.id}: ${(got / 1e6).toFixed(0)}${total ? ` / ${(total / 1e6).toFixed(0)}` : ""} MB`) }));
  status(null);
  if (w.failed.length) {
    w.failed.forEach((f) => { say.err(`${f.id} could not be downloaded:`); f.errors.forEach((e) => say.plain(`    ${e}`)); });
    say.info(`Put the file by hand at ${path.join(wdir, WAV2LIP_FILES.find((f) => f.id === w.failed[0].id).rel)} and choose this option again.`);
    return null;
  }
  const again = checkWav2Lip({ dir: wdir });
  if (!again.ok) { again.problems.forEach((p) => say.err(p)); return null; }
  return again;
}

export async function runLocalScript(script) {
  const pick = pickPython(["torch", "transformers", "scipy"]);
  if (!pick.ok) {
    if (!pick.found.length) return say.err("Python was not found. Install Python 3 from python.org (tick “Add python.exe to PATH”), then try again.");
    say.err("None of the Python installations found has torch, transformers and scipy together:");
    for (const f of pick.found) say.plain(`   ${f.exe}   missing: ${f.missing.join(", ")}`);
    const f = pick.found[0];
    say.plain("Install them into the one the tool tries first:");
    say.cmd(`${[f.cmd, ...f.args].join(" ")} -m pip install transformers torch scipy`);
    say.info("Already installed them with another Python? Pin it: set DUB_PYTHON to its full python.exe path (PowerShell) and open a NEW terminal:");
    return say.cmd('setx DUB_PYTHON "C:\\...\\python.exe"');
  }
  say.info(`Using Python: ${pick.python.exe}`);
  say.info("Running the local model (the first run downloads it) …");
  // Batch v0.9.0: the program's output is PIPED (it used to go straight to the terminal and tore the loading animation apart). Real lines are printed as they come;
  // progress-bar redraws (tqdm "\r") only update the animated status line.
  let tail = [];
  const keep = (l) => { tail = [...tail, l].slice(-8); };
  status("Loading the local model …");
  await new Promise((resolve) => {
    const out = createLineSplitter({ onLine: (l) => { keep(l); say.plain(l); }, onProgress: (l) => status(l) });
    const err = createLineSplitter({ onLine: (l) => { keep(l); say.plain(l); }, onProgress: (l) => status(l) });
    const ch = spawn(pick.python.cmd, [...pick.python.args, script], { stdio: ["inherit", "pipe", "pipe"], env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" } });
    ch.stdout.on("data", (c) => out.feed(c.toString("utf8")));
    ch.stderr.on("data", (c) => err.feed(c.toString("utf8")));
    ch.on("error", (e) => { status(null); say.err(`Could not run Python: ${e.message}`); resolve(); });
    ch.on("close", (code) => {
      out.flush();
      err.flush();
      status(null);
      if (code) say.err(`The script stopped (exit ${code}). The messages above say why.`);
      resolve();
    });
  });
}

/**
 * v1.2.3: the sample to clone a voice from. The tool already knows the speaker: the sample cut from this video, or else the video itself (its first minute is used) — so the
 * path is typed only when the person says no. "" = back out.
 */
async function askVoiceSample(sample, video) {
  const own = sample && fs.existsSync(sample);
  const offer = own ? { file: sample, text: "Use the speaker sample already cut from this video?" }
    : video && fs.existsSync(video) ? { file: video, text: `Use the first minute of this video (${path.basename(video)}) as the sample? (it should be ONE clean voice — no music, no Arabic)` } : null;
  if (offer && (await askConfirm(offer.text, true))) return offer.file;
  return askFile("Sample file path? (audio/video with ONE clean voice, 10–30 s is best; empty = back):");
}

/**
 * v1.1.0: which ElevenLabs voice? — one of the account's voices, a NEW clone from a sample, a typed id, or the stock one. Returns the id, "" (keep the current one) or undefined (back out).
 */
async function pickElevenVoice(s, sample = "", video = "") {
  const key = getKey("elevenlabs");
  for (;;) {
    const how = await askMenu("ElevenLabs voice: how to choose?", [
      { name: "One of my voices (list)", value: "mine" },
      { name: "Clone a voice from an audio sample", value: "clone" },
      { name: "I have the voice id (type it)", value: "id" },
      { name: "Keep the stock voice", value: "keep" },
      { name: "← Back", value: "back" },
    ]);
    if (how === "back") return undefined;
    if (how === "keep") return "";
    try {
      if (how === "id") { const v = (await askText("ElevenLabs voice id:", "")).trim(); if (v) return v; continue; }
      if (how === "mine") {
        status("Asking ElevenLabs for the voices …");
        const list = await listElevenVoices({ key, baseUrl: s.elevenlabsBaseUrl });
        status(null);
        if (!list.length) { say.warn("No voices found in the account."); continue; }
        const v = await askMenu("Which voice?", [...list.map((m) => ({ name: describeVoice(m), value: m.id })), { name: "← Back", value: "" }]);
        if (v) return v;
        continue;
      }
      if (how === "clone") {
        say.warn("Use only voices you have the right to use. The sample is uploaded to ElevenLabs and kept as a voice of your account (instant cloning may need a paid plan).");
        const file = await askVoiceSample(sample, video);
        if (!file) continue;
        const clip = path.join(path.dirname(file), `.eleven_sample_${Date.now()}.mp3`);
        await ffmpeg(["-i", file, "-t", "60", "-vn", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k", clip]);
        const name = await askText("A name for this voice:", "My voice");
        status("Sending the sample to ElevenLabs …");
        try {
          const r = await cloneVoice({ key, baseUrl: s.elevenlabsBaseUrl, name, file: clip });
          status(null);
          say.ok(`Voice created: ${name}  (id ${r.id}). It is saved in Settings.`);
          return r.id;
        } finally { status(null); fs.rmSync(clip, { force: true }); }
      }
    } catch (e) { status(null); say.err(e.message); }
  }
}

/**
 * v1.1.0: which Fish Audio voice? — no need to know an id: the user's own voices, the public library, a NEW clone from a sample, or a typed id.
 * One voice is used for every sentence (else the dub would sound like several people). Returns the id, or null.
 */
async function pickFishVoice(s, sample = "", video = "") {
  const key = getKey("fishaudio");
  const target = targetFor(s.targetLang);
  for (;;) {
    const how = await askMenu("Fish Audio voice: how to choose?", [
      { name: "One of my own voices (list)", value: "mine" },
      { name: `Search the public library (${target.name} first)`, value: "public" },
      { name: "Clone a voice from an audio sample", value: "clone" },
      { name: "I have the voice id (type it)", value: "id" },
      { name: "← Back", value: "back" },
    ]);
    if (how === "back") return null;
    try {
      if (how === "id") {
        const v = await askText("Fish Audio voice id:");
        const chk = checkFishReferenceId(v);
        if (!chk.ok) { say.warn("No voice id given."); continue; }
        if (chk.warn) { say.warn(chk.warn); if (!(await askConfirm("Use it anyway?", false))) continue; }
        return v.trim();
      }
      if (how === "mine" || how === "public") {
        const title = how === "public" ? await askText("Search word? (a word in voice names; empty = all):", "") : "";
        status("Asking Fish Audio for the voices …");
        let page = await listFishVoices({ key, baseUrl: s.fishBaseUrl, self: how === "mine", title, language: how === "public" ? target.code : "" });
        if (how === "public" && !page.items.length) page = await listFishVoices({ key, baseUrl: s.fishBaseUrl, self: false, title });
        status(null);
        if (!page.items.length) { say.warn(how === "mine" ? "You have no voices on Fish Audio yet. Clone one from a sample." : "No voice found. Try another word, or clone one."); continue; }
        say.info(`${page.total} voice(s); showing ${page.items.length}. Listen to a voice on its page at fish.audio before relying on it — its quality in ${target.name} is not guaranteed.`);
        const v = await askMenu("Which voice?", [...page.items.map((m) => ({ name: describeFishVoice(m), value: m.id })), { name: "← Back", value: "" }]);
        if (v) return v;
        continue;
      }
      if (how === "clone") {
        say.warn("Use only voices you have the right to use. The sample is uploaded to Fish Audio and kept there as a PRIVATE voice of yours.");
        const file = await askVoiceSample(sample, video);
        if (!file) continue;
        const clip = path.join(path.dirname(file), `.fish_sample_${Date.now()}.mp3`);
        await ffmpeg(["-i", file, "-t", "60", "-vn", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "128k", clip]);
        const name = await askText("A name for this voice:", "My voice");
        status("Sending the sample to Fish Audio …");
        try {
          const r = await cloneFishVoice({ key, baseUrl: s.fishBaseUrl, title: name, file: clip });
          status(null);
          say.ok(`Voice created: ${name}  (id ${r.id}${r.state ? `, ${r.state}` : ""}). It is saved in Settings, so the next videos use it too.`);
          return r.id;
        } finally { status(null); fs.rmSync(clip, { force: true }); }
      }
    } catch (e) { status(null); say.err(e.message); }
  }
}

/**
 * v1.0.0: everything the API route has to ASK (provider, key, region, voice id, a clash of voice settings, "first piece only?", "go?") — done inside the single stop, before the
 * tool starts working on its own. Returns what runApiTts needs, or null (nothing is sent).
 */
export async function apiPreflight(pieces, ttsDir, { sample = "", video = "", auto = null } = {}) {
  let s = getSettings();
  if (auto) return apiPreflightAuto(pieces, ttsDir, s, auto.providerId); // v1.3.0: the verified service, the saved voice — no question
  const order = Object.entries(TTS_PROVIDERS).sort(([a], [b]) => (a === s.ttsProvider ? -1 : b === s.ttsProvider ? 1 : 0));
  let id = await askMenu("Voice provider", [
    ...order.map(([k, p]) => ({ name: `${p.label}${hasKey(p.keyName) ? "" : "   (no key saved yet)"} — ${p.note}`, value: k })),
    { name: "← Back", value: null },
  ]);
  if (!id) return null;
  status("Starting …"); // Batch v0.9.0: the animation between the choice and the first real output
  let provider = TTS_PROVIDERS[id];
  if (!hasKey(provider.keyName) && !provider.keyOptional?.(s)) {
    const key = await askSecret(`Paste your ${provider.label} API key (saved on this computer only):`);
    try {
      setKey(provider.keyName, key);
    } catch (e) {
      say.err(e.message);
      return null;
    }
  }
  if (id === "azure" && !s.azureRegion) s = saveSettings({ azureRegion: await askText("Azure Speech region (e.g. westeurope, uaenorth):") });
  if (id === "elevenlabs" && (!s.elevenlabsVoiceId || !s.elevenlabsVoiceChosen)) { // v1.1.0: the stock voice id is only a placeholder — choose or clone one once
    const picked = await pickElevenVoice(s, sample, video);
    if (picked === undefined) return null;
    s = saveSettings({ elevenlabsVoiceId: picked || s.elevenlabsVoiceId, elevenlabsVoiceChosen: true });
  }
  // Batch v0.9.0: the Fish Audio cloud needs the id of the cloned voice — the SAME one for every sentence (else the server may pick another voice each time)
  if (id === "fishaudio" && isFishCloud(s.fishBaseUrl) && !String(s.fishReferenceId || "").trim()) {
    const picked = await pickFishVoice(s, sample, video);
    if (!picked) { say.err("No voice chosen, so nothing was sent."); return null; }
    s = saveSettings({ fishReferenceId: picked });
  }

  // Batch v0.9.0: was this audio made with the same voice settings? (tts/_voice.json) Other settings would make some sentences sound like another person.
  const lock = checkVoiceLock({ ttsDir, providerId: id, settings: s, pieces });
  if (lock.state === "differs") {
    say.warn("The voice settings are not the ones that made the audio already in tts/ — sentences made now would sound like a different voice:");
    lock.diffs.forEach((d) => say.plain(`   ${d}`));
    const c = await askMenu("What do you want to do?", [
      { name: "Make ALL the Urdu audio again with the new settings (the old audio is moved to tts/_stale)", value: "regen" },
      { name: "Go back to the old settings (nothing is lost)", value: "old" },
    ]);
    if (c === "old") {
      const r = restoreVoice(lock.saved);
      if (!r) { say.err("The recorded voice belongs to a provider this version does not know. Choose “Make ALL … again” instead."); return null; }
      s = saveSettings(r.patch);
      id = r.providerId;
      provider = TTS_PROVIDERS[id];
      lock.state = "same";
      say.ok("Back to the old voice settings.");
    } else {
      const moved = staleAllAudio(pieces, ttsDir);
      say.info(`${moved.length} audio file(s) moved to tts/_stale/.`);
      lock.state = "new";
    }
  }

  // v1.5.3: say so BEFORE anything is sent when the chosen model is known not to speak the target language
  const modelId = id === "elevenlabs" ? s.elevenlabsModel : id === "fishaudio" ? s.fishModel : "neural";
  if (supports(id, modelId, s.targetLang) === false) say.warn(`${provider.label} ${modelId} does not speak ${targetFor(s.targetLang).name} according to its documented language list. Choose another model in Settings (Step 2 → Language to dub INTO) — or continue only if you know better.`);

  const all = planTts(pieces, ttsDir);
  const firstOnly = all.pieces > 1 && (await askConfirm("Try only the FIRST piece first, so you can listen before spending on the rest?", true));
  const plan = firstOnly ? planTts(pieces, ttsDir, { only: 1 }) : all;
  say.info(`${plan.pieces} piece(s), ${plan.characters} characters will be sent to ${provider.label}.`);
  say.info(provider.voiceLabel(s)); // Batch v0.9.0: which voice, before the question
  if (!(await askConfirm("Go?"))) return null;
  const voiceChosen = (id === "fishaudio" && !!String(s.fishReferenceId || "").trim()) || (id === "elevenlabs" && !!s.elevenlabsVoiceChosen);
  return { id, s, provider, firstOnly, lock, voiceChosen };
}

/**
 * v1.3.0 — the automatic mode's version of apiPreflight: the provider was verified live (ping.js) and its key, voice and model are in the settings, so nothing is asked.
 * Audio already in tts/ that was made with ANOTHER voice is never replaced silently: a person has to decide (null = stop).
 */
function apiPreflightAuto(pieces, ttsDir, s, id) {
  const provider = TTS_PROVIDERS[id];
  if (!provider) { say.err(`Unknown voice service: ${id}`); return null; }
  const lock = checkVoiceLock({ ttsDir, providerId: id, settings: s, pieces });
  if (lock.state === "differs") {
    say.err("The voice settings are not the ones that made the audio already in tts/ — the automatic mode does not decide that for you:");
    lock.diffs.forEach((d) => say.plain(`   ${d}`));
    say.info("Use step 3 from the main menu once (it asks: old voice or all audio again), then run the automatic mode again.");
    return null;
  }
  const plan = planTts(pieces, ttsDir);
  say.info(`${plan.pieces} piece(s), ${plan.characters} characters are sent to ${provider.label}.`);
  say.info(provider.voiceLabel(s));
  const voiceChosen = (id === "fishaudio" && !!String(s.fishReferenceId || "").trim()) || (id === "elevenlabs" && !!s.elevenlabsVoiceChosen);
  return { id, s, provider, firstOnly: false, lock, voiceChosen };
}

export async function runApiTts(pieces, ttsDir, pre = null) {
  pre ??= await apiPreflight(pieces, ttsDir);
  if (!pre) return;
  const { id, s, firstOnly, lock } = pre;
  try {
    if (lock.state !== "same") writeVoiceLock(ttsDir, voiceIdentity(id, s)); // the first run records the voice; later runs must match it
    const r = await generateTts({ pieces, ttsDir, providerId: id, settings: s, only: firstOnly ? 1 : null, onProgress: (d, t) => status(`Generating ${d}/${t} …`) });
    status(null);
    saveSettings({ ttsProvider: id });
    say.info(`${r.generated} of ${r.requested} audio file(s) saved in ${say.path(ttsDir)}`);
    r.failed.slice(0, 10).forEach((f) => say.warn(`${f.id}: ${f.error}`));
    if (r.failed.length > 10) say.warn(`… and ${r.failed.length - 10} more failed.`);
    return { generated: r.generated, requested: r.requested, failed: r.failed, firstOnly: !!firstOnly };
  } catch (e) {
    status(null);
    say.err(e.message);
    log(`api tts failed: ${e.stack}`);
    return { generated: 0, requested: 0, failed: [{ error: e.message }], firstOnly: false };
  }
}

// ------------------------------------------------------------------------------------------
// BIG-BLOCK MODE — few large audio files, cut back into pieces by the tool
// ------------------------------------------------------------------------------------------
async function runBlocksFlow(job, pieces, ttsDir) {
  const s = getSettings();
  const missingIds = new Set(findTtsAudio(pieces, ttsDir).missing);
  const blocks = buildBlocks(pieces.filter((p) => p.type === "ur" && missingIds.has(p.ttsId)), { maxChars: s.blockChars });
  if (!blocks.length) return;
  const blocksDir = path.join(ttsDir, "blocks");
  const { staled } = exportBlocks(blocks, blocksDir, { voice: voiceFor(s.targetLang, s.ttsVoice), rate: s.ttsRate });
  if (staled.length) say.warn(`Block audio whose text changed was moved to blocks/_stale/: ${staled.join(", ")}`);
  say.ok(`${missingIds.size} pieces → ${blocks.length} block(s):  ${say.path(blocksDir)}`);
  for (const b of blocks) say.plain(`   ${b.id}.txt   ${b.pieces.length} pieces · ${b.chars} characters`);
  say.plain("\nTurn each block text into ONE audio file with the same name (B01.txt → B01.mp3 / .wav / .m4a …).");
  say.info("Paste the whole text into any Urdu voice (site/app), or run make_blocks_audio.bat/.sh (edge-tts), or let an API do it from here.");
  say.info("Do not edit the text. Each piece is its own paragraph ending with ۔ so the voice pauses there — that is how the tool finds the cuts.");

  const workDir = jobPath(job, "work", "blocks");
  for (;;) {
    const { found } = findBlockAudio(blocks, blocksDir);
    const hasCuts = blocks.some((b) => fs.existsSync(path.join(blocksDir, `${b.id}.cuts.txt`)));
    const c = await askMenu(`Block audio found: ${found.size} of ${blocks.length}`, [
      { name: "Split the block audio into pieces now", value: "split" },
      ...(hasCuts ? [{ name: "Re-cut using my edited cuts file(s)", value: "recut" }] : []),
      { name: "← Back (come back later)", value: "back" },
    ]);
    if (c === "back") return;
    // look again NOW: the files may have been added while the menu was open
    const now = findBlockAudio(blocks, blocksDir);
    if (!now.found.size) { say.warn(`No block audio yet. Missing: ${now.missing.join(", ")}`); continue; }
    if (now.missing.length) say.warn(`Not found yet (skipped for now): ${now.missing.join(", ")}`);

    const reviewed = await splitAll({ blocks, found: now.found, ttsDir, blocksDir, workDir, settings: getSettings(), useCutsFile: c === "recut" });
    if (!reviewed) continue;
    const flagged = reviewed.filter((r) => r.flagged);
    if (flagged.length) {
      say.warn(`${flagged.reduce((a, r) => a + r.flagged, 0)} piece(s) marked CHECK (the tool is unsure about those cuts).`);
      for (const r of flagged) say.plain(`   ${say.path(r.cutsFile)}`);
      say.info("Open the file, listen to the block around the CHECK times, and fix the times if a cut is wrong.");
      if (await askConfirm("Review the cuts file(s) now?", true)) {
        for (const r of flagged) openInEditor(r.cutsFile);
        await pause("Press Enter when you have saved your edits");
        await splitAll({ blocks, found: now.found, ttsDir, blocksDir, workDir, settings: getSettings(), useCutsFile: true });
      }
    }
    if (!findTtsAudio(pieces, ttsDir).missing.length) return;
  }
}

async function splitAll({ blocks, found, ttsDir, blocksDir, workDir, settings, useCutsFile }) {
  const out = [];
  for (const b of blocks) {
    if (!found.has(b.id)) continue;
    try {
      const r = await splitBlock({ block: b, audioPath: found.get(b.id), ttsDir, blocksDir, workDir, settings, useCutsFile, onStatus: status, log });
      status(null);
      const how = { asr: "listening + text alignment", length: "pauses + text length", manual: "your cuts file" }[r.method];
      say.ok(`${b.id}: ${r.plan.length} piece(s) cut — found by ${how}${r.flagged ? `, ${r.flagged} marked CHECK` : ""}`);
      r.warnings.forEach((w) => say.warn(w));
      out.push({ id: b.id, ...r });
    } catch (e) {
      status(null);
      say.err(`${b.id}: ${e.message}`);
      log(`split ${b.id} failed: ${e.stack}`);
      return null;
    }
  }
  return out;
}
