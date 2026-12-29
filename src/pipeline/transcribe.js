// transcribe.js — Step 1: video → bilingual transcript.
//
//   original audio (48 kHz, kept for the final cut)  +  analysis copy (16 kHz mono)
//   → silence detection → chunks cut inside pauses
//   → quick language detection per chunk (small model)
//   → each chunk transcribed by the main model IN ITS OWN language
//   → neighbouring same-language chunks merged → review.txt
import fs from "node:fs/promises";
import path from "node:path";
import { ffmpeg, probeDuration, mapLimit } from "../utils/ffmpeg.js";
import { AppError } from "../utils/AppError.js";
import { parseSilences, buildChunks } from "./chunker.js";
import { mapDetectedRoles, isUncertain, mergeUnits, pickByScore } from "./langPick.js";
import { settingsLangs, engineLangs } from "./languages.js";
import { markVerses, releaseNonVerses } from "./quran.js";
import { splitEmbedded } from "./verseSplit.js";
import { transcribeFiles, mainPassArgs, skippedFlags, resetHelpCache, splitFinished } from "./stt.js";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { createTracker } from "./eta.js";
import { repairMixed } from "./autofix.js";
import { frameLevels, autoThreshold, uncoveredSound } from "./levels.js";
import { renderReview } from "./reviewFile.js";
import { removeInventedText } from "./invented.js";
import { analysisCopyArgs, normaliseCleanMode } from "./analysisFilter.js";
import { jobPath, saveJob, writeJson } from "../jobs.js";
import config from "../config.js";

export { mainPassArgs } from "./stt.js";

/**
 * v1.3.0: automatic resume of an interrupted transcription. The finished passes may be reused only when EVERYTHING they depended on is the same:
 * the file (size + date), the chunks (their times), the models, the languages and the extra words. Pure apart from reading the file's size/date (`stat` is injectable).
 */
export function resumeFingerprint({ sourcePath, chunks, settings, L, stat = statSync }) {
  let st = "?";
  try { const x = stat(sourcePath); st = `${x.size}:${Math.round(x.mtimeMs)}`; } catch { /* a missing file gives a fingerprint that never matches a real one */ }
  const body = JSON.stringify({
    st, chunks: chunks.map((c) => [Number(c.start).toFixed(3), Number(c.end).toFixed(3)]),
    models: [settings.whisperModel, settings.detectModel], langs: [L.dub, L.ignore], vocab: String(settings.vocabulary || "").trim(), clean: String(settings.analysisClean || ""),
  });
  return createHash("sha1").update(body).digest("hex");
}

export async function transcribeJob({ job, settings, onStatus = () => {}, onLine, log = () => {} }) {
  resetHelpCache();
  const work = jobPath(job, "work");
  const chunkDir = path.join(work, "chunks");
  await fs.rm(chunkDir, { recursive: true, force: true });
  await fs.mkdir(chunkDir, { recursive: true });

  onStatus("Extracting the audio …");
  const original = jobPath(job, "original_audio.wav");
  const analysis = path.join(work, "analysis_16k.wav");
  await ffmpeg(["-i", job.sourcePath, "-vn", "-ar", String(config.audio.mixRate), "-ac", "2", "-c:a", "pcm_s16le", original]);
  // v1.0.0: the optional cleaning (wind / noise) is applied to THIS copy only — the original above and everything that is kept from it stay untouched
  const clean = normaliseCleanMode(settings.analysisClean);
  if (clean !== "off") onStatus(`Cleaning the copy used for finding the words (${clean}) …`);
  await ffmpeg(analysisCopyArgs(original, analysis, clean));
  job.analysisClean = clean;
  const duration = await probeDuration(original);
  job.duration = duration;

  // The silence level fits THIS recording (a quiet speaker's last words are not mistaken for silence), unless the user fixed one.
  onStatus("Measuring the recording's noise level …");
  const levels = await frameLevels(analysis);
  const thr = settings.silenceAuto === false ? { db: settings.silenceDb, auto: false } : autoThreshold(levels, settings.silenceDb);
  const silenceDb = thr.db;
  job.silenceDb = silenceDb;
  onStatus(`Finding pauses (silence level ${silenceDb} dB${thr.auto ? ", automatic" : ""}) …`);
  const sd = await ffmpeg(["-i", analysis, "-af", `silencedetect=noise=${silenceDb}dB:d=0.12`, "-f", "null", "-"]);
  const chunks = buildChunks(parseSilences(sd.stderr, duration), duration, {
    minChunk: 0.15, // Batch v0.8.0: was 0.25 — very short words ("So", "Well") are real speech; dropping them left English in the audio
    minPause: settings.minPauseSec,
    maxChunk: settings.maxChunkSec,
  });
  if (!chunks.length) throw new AppError("No speech was found in this file (try a higher silence threshold in Settings, e.g. -45).", "NO_SPEECH");
  const avg = chunks.reduce((a, c) => a + (c.end - c.start), 0) / chunks.length;
  const warnings = [];
  if (avg > 20) warnings.push(`Few pauses were found (average chunk ${avg.toFixed(0)} s). Cuts may fall mid-word — try a higher silence threshold in Settings (e.g. -30).`);

  // v1.3.0: a run that was interrupted continues where it stopped: the passes already written are kept when nothing they depend on has changed, otherwise they are cleared
  const Lset = settingsLangs(settings); // the pair of the settings: what the review file and the later steps use
  const L = engineLangs(Lset); // the pair the speech engine works with (Arabic is also searched for when only Quranic verses are kept)
  const fingerprint = resumeFingerprint({ sourcePath: job.sourcePath, chunks, settings, L });
  const resumeFile = path.join(work, "resume.json");
  let resume = false;
  try { resume = JSON.parse(await fs.readFile(resumeFile, "utf8")).fingerprint === fingerprint; } catch { /* first run */ }
  if (!resume) {
    for (const d of await fs.readdir(work).catch(() => [])) if (/^pass_/.test(d)) await fs.rm(path.join(work, d), { recursive: true, force: true });
    await fs.writeFile(resumeFile, JSON.stringify({ fingerprint, at: new Date().toISOString() }), "utf8");
  }
  let resumed = 0;

  onStatus(`Cutting ${chunks.length} chunks …`);
  const nameOf = (c) => `c${String(c.id).padStart(4, "0")}`;
  await mapLimit(chunks, 4, (c) =>
    ffmpeg(["-ss", String(c.start), "-t", String(c.end - c.start), "-i", analysis, "-c:a", "pcm_s16le", path.join(chunkDir, `${nameOf(c)}.wav`)])
  );

  // Batch v0.9.0: time left. The work of a pass = the seconds of audio in its chunks; progress = finished files (stt.js). `status line` = "pass 2/3 · 41% · ≈ 12 min left · <engine line>".
  const durations = new Map(chunks.map((c) => [nameOf(c), c.end - c.start]));
  const sumSec = (list) => list.reduce((a, c) => a + (c.end - c.start), 0);
  const tracker = createTracker({ hints: settings.speedHints || {} });
  let engineLine = "";
  const render = () => onLine?.(`${tracker.line()}${engineLine ? ` · ${engineLine}` : ""}`);
  let passNo = 0;
  let passCount = 1;
  /** One transcription pass with the time estimate; `future` = the passes still to come after it. */
  const run = async ({ list, model, language, extraArgs = [], outName, future = [] }) => {
    // v1.3.0: finished chunks of an interrupted run are not transcribed again; the time left counts only the rest
    const outDir = path.join(work, outName);
    const names = list.map((c) => `${nameOf(c)}.wav`);
    const left = resume ? splitFinished(outDir, names).todo : names;
    if (resume && left.length < names.length) {
      resumed += names.length - left.length;
      onStatus(`Resuming: ${names.length - left.length} of ${names.length} chunks of this pass were already transcribed.`);
    }
    const leftList = list.filter((c) => left.includes(`${nameOf(c)}.wav`));
    tracker.begin({ index: ++passNo, count: Math.max(passCount, passNo), model, totalSec: sumSec(leftList), future });
    try {
      return await transcribeFiles({
        files: names, dir: chunkDir, outDir, model, language, extraArgs, durations, log, skipDone: resume,
        onProgress: (done) => { tracker.report(done); render(); },
        onLine: (l) => { engineLine = l; render(); },
      });
    } finally {
      tracker.end();
    }
  };

  // --- language per chunk -------------------------------------------------------------
  // v0.13.0: the two languages come from the settings (dubLang / ignoreLang) and are remembered in the job. Inside the tool a unit is tagged with a ROLE: "en" = the language that is
  // dubbed, "ar" = the language that is ignored (kept untouched); with ignoreLang = off there is only the first role and the whole recording is dubbed.
  job.langs = { dub: Lset.dub, ignore: Lset.ignore, ...(Lset.quran ? { quran: true } : {}) };
  const roles = L.roles;
  const codeOf = (role) => L.codes[role];
  const lang = new Map(); // chunk id → { lang: role, exact }
  const text = new Map(); // chunk id → parsed transcription
  if (roles.length > 1) {
    passCount = 1 + roles.length;
    onStatus(`Detecting the language of each chunk (${settings.detectModel}) …`);
    const det = await run({
      list: chunks, model: settings.detectModel, language: null, outName: "pass_detect",
      future: [{ model: settings.whisperModel, totalSec: sumSec(chunks) }], // every chunk is transcribed once more by the main model
    });
    const unknown = [];
    for (const c of chunks) {
      const code = det.get(nameOf(c))?.language;
      if (code) lang.set(c.id, mapDetectedRoles(code, L));
      else unknown.push(c);
    }
    // The engine did not say which language a chunk is in → try every candidate language, keep the best.
    if (unknown.length) {
      warnings.push(
        unknown.length === chunks.length
          ? "The engine did not report a language for any chunk (older whisper-ctranslate2?). Used a slower fallback: every chunk was transcribed once per language and the best result kept. Update it with: pip install -U whisper-ctranslate2"
          : `${unknown.length} chunk(s) had no detected language; resolved with the slower fallback — they are marked "?".`
      );
      const perLang = {};
      passCount += roles.length;
      for (const role of roles) {
        const code = codeOf(role);
        onStatus(`Fallback: transcribing ${unknown.length} chunks as ${code.toUpperCase()} (${settings.whisperModel}) …`);
        perLang[role] = await run({
          list: unknown, model: settings.whisperModel, language: code, extraArgs: mainPassArgs(code, settings), outName: `pass_fallback_${code}`,
          future: [{ model: settings.whisperModel, totalSec: sumSec(chunks.filter((c) => !unknown.includes(c))) }],
        });
      }
      for (const c of unknown) {
        const cand = Object.fromEntries(roles.map((role) => [role, perLang[role].get(nameOf(c))]));
        const best = pickByScore(cand, L) || "en";
        lang.set(c.id, { lang: best, exact: false });
        text.set(c.id, cand[best]);
      }
    }
  } else {
    for (const c of chunks) lang.set(c.id, { lang: "en", exact: true }); // ignoreLang = off: no detection needed, everything is the language we dub
  }

  // --- main transcription, one pass per language ---------------------------------------
  const groups = roles.map((role) => ({ code: codeOf(role), list: chunks.filter((c) => lang.get(c.id).lang === role && !text.has(c.id)) })).filter((g) => g.list.length);
  passCount = passNo + groups.length; // now that the languages are known, the number of passes left is exact
  for (let g = 0; g < groups.length; g++) {
    const { code, list: group } = groups[g];
    onStatus(`Transcribing ${group.length} ${code.toUpperCase()} chunks (${settings.whisperModel}) …`);
    const res = await run({
      list: group, model: settings.whisperModel, language: code, extraArgs: mainPassArgs(code, settings), outName: `pass_${code}`,
      future: groups.slice(g + 1).map((x) => ({ model: settings.whisperModel, totalSec: sumSec(x.list) })),
    });
    for (const c of group) text.set(c.id, res.get(nameOf(c)));
  }

  // --- units --------------------------------------------------------------------------
  const raw = [];
  for (const c of chunks) {
    const l = lang.get(c.id);
    const r = text.get(c.id);
    const t = removeInventedText(r?.text || ""); // v1.6.2: phrases nobody said
    // An Arabic chunk is kept even with no text (the sound is what we need); other empties are noise.
    if (!t && l.lang !== "ar") continue;
    raw.push({
      lang: l.lang, start: c.start, end: c.end, text: t,
      uncertain: isUncertain({ lang: l.lang, exactDetect: l.exact, text: t, avgLogprob: r?.avgLogprob, duration: c.end - c.start, L }) || (!t && l.lang === "ar"),
    });
  }
  if (skippedFlags.has("--initial_prompt")) warnings.push("Your whisper-ctranslate2 does not support --initial_prompt, so the vocabulary hint was not used.");
  const merged = mergeUnits(raw, { gap: settings.mergeGapSec });
  let units = merged;
  if (!units.length) throw new AppError("The engine returned no text for this file.", "NO_TEXT");
  // Batch v0.8.0: lines that mix English with Arabic, or hold the Salam greeting, are split right away — from their text and the original
  // pauses (no new listening). Before, this was only offered in step 2, and the greeting was not recognised at all.
  let nFixed = 0;
  // v1.0.0: the automatic split reads the letters of the two scripts: any pair whose scripts differ is covered (the Latin-spelled Salam greeting only for Latin + Arabic)
  if (!L.mixedSplit && !L.off) warnings.push(`Lines that mix ${L.dubName} and ${L.ignoreName} are not split automatically: the two are written in the same letters. Listen to the lines marked "?" and split them by hand in step 2.`);
  if (L.mixedSplit) try {
    const rep = await repairMixed({ job, units: merged, rawUnits: merged, settings: { ...settings, silenceDb }, onStatus, scripts: L.scripts });
    units = rep.units;
    nFixed = rep.fixed.length;
    if (nFixed) warnings.push(`${nFixed} line(s) held ${L.dubName} AND ${L.ignoreName} (or the Salam greeting) with no pause between them. They were split automatically from their text and the original pauses — an estimate: the new lines are marked "?", listen to them.`);
    if (rep.failed.length) warnings.push(`${rep.failed.length} mixed line(s) could not be split — step 2 will list them.`);
  } catch (e) {
    log(`auto repair failed: ${e.message}`);
    warnings.push(`The automatic split of mixed ${L.dubName}/${L.ignoreName} lines failed; step 2 will offer it again.`);
  }
  // v1.5.5: Quranic verses. Arabic speech that is kept is looked up in the text of the Quran; a recognised passage gets its exact text (tag QR). When no language is ignored and only
  // the verses are kept, the Arabic that is NOT a verse goes back to the dubbed role (marked "?"), so that only the verses stay in the original voice.
  // v1.6.0: when Arabic itself is dubbed (a lecture), every line is a candidate; a verse recited INSIDE a longer sentence is cut out of it (verseSplit.js) and kept, the words around it are dubbed.
  let quranFound = 0;
  let quranBack = 0;
  let quranSplit = 0;
  let quranSkipped = 0;
  if (Lset.quran || L.ignore === "ar") {
    const dubbedIsArabic = Lset.dub === "ar";
    const r = markVerses(units, { isCandidate: (u) => u.lang === (dubbedIsArabic ? "en" : "ar") });
    units = r.units;
    quranFound = r.found.length;
    quranSkipped = r.skipped || 0;
    if (r.embedded.length && Lset.quran && Lset.off) {
      try {
        const sp = await splitEmbedded({ job, units, embedded: r.embedded, settings: { ...settings, silenceDb }, onStatus });
        units = sp.units;
        quranSplit = sp.split;
        quranFound += sp.verses;
        if (sp.split) warnings.push(`${sp.split} line(s) held a Quranic verse inside a longer sentence. The verse was cut out and is kept in the original voice; the words around it are dubbed. The cut times are an estimate (from the text and the pauses) — those lines are marked "?": listen to them in step 2.`);
      } catch (e) {
        log(`verse split failed: ${e.message}`);
        warnings.push(`The cutting of verses out of longer sentences failed (${e.message.split("\n")[0]}); those lines stay whole, as the dubbed language.`);
      }
    }
    if (quranSkipped) warnings.push(`${quranSkipped} line(s) were not checked for Quranic verses (the check is limited in time so that nothing hangs). Verses in them stay as the dubbed language — listen to long recitations in step 2.`);
    if (Lset.quran && Lset.off && !dubbedIsArabic) {
      ({ units, back: quranBack } = releaseNonVerses(units));
      if (quranBack) warnings.push(`${quranBack} Arabic passage(s) are not Quranic verses, so they are NOT kept: they stay with the dubbed language and are marked "?". Listen to them in step 2 — to keep one in the original voice, change its tag to QR.`);
    }
  }
  const nUncovered = uncoveredSound(levels, units, { thr: silenceDb }).length;
  if (nUncovered) warnings.push(`${nUncovered} stretch(es) of sound are not covered by any line — they could be ${L.dubName} words that slipped through (they would stay in ${L.dubName}). Step 2 lists them.`);
  await fs.writeFile(jobPath(job, "review.txt"), renderReview(units, { source: path.basename(job.sourcePath), duration, L: Lset }), "utf8");
  writeJson(job, "units.raw.json", merged);
  job.status = "transcribed";
  job.stats = {
    units: units.length, en: units.filter((u) => u.lang === "en").length, ar: units.filter((u) => u.lang === "ar").length,
    uncertain: units.filter((u) => u.uncertain).length, fixedMixed: nFixed, uncovered: nUncovered, silenceDb,
    quran: quranFound, quranSplit, quranSkipped, quranBack,
  };
  saveJob(job);
  return { units, warnings, stats: job.stats, speeds: tracker.speeds }; // speeds: measured per model — saved by the caller as a first estimate for the next run
}
