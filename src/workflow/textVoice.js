// textVoice.js — v1.5.3: "Text to voice". The first stage of a dub can be skipped: a text (a file or typed) is spoken in the target language without any video or transcription.
// The text may be translated first (an API, or by hand through an AI chat). The voice comes from the same sources step 3 offers: the free local model, an API voice, or files
// the person makes. The result is ONE audio file in the job's output folder (never replacing an earlier one). The pure parts live in pipeline/textVoice.js.
import fs from "node:fs";
import path from "node:path";
import { say, askMenu, askText, askFile, askConfirm, pause, status } from "../utils/ui.js";
import { getSettings, saveSettings } from "../settings.js";
import { log } from "../utils/logger.js";
import { timedOp } from "../utils/opClock.js";
import { ffmpeg } from "../utils/ffmpeg.js";
import { createJob, saveJob, jobPath } from "../jobs.js";
import { targetFor, voiceFor } from "../pipeline/targets.js";
import { OFF, resolveLangs } from "../pipeline/languages.js";
import { splitText, toItems, gapsFor, joinAudio } from "../pipeline/textVoice.js";
import { renderRequest, parseTranslation, linesOf, isUnfilled } from "../pipeline/promptBuilder.js";
import { exportTtsTexts, findTtsAudio, writeReadme, writeHelperScripts } from "../pipeline/ttsExport.js";
import { freeName } from "../pipeline/safeNames.js";
import { SOURCE_TAGS } from "../pipeline/naming.js";
import { hasKey } from "../api/keys.js";
import { TRANSLATE_PROVIDERS } from "../api/aiProviders.js";
import { translateWithApi } from "../api/translateRun.js";
import { audioSourceChoices, apiPreflight, runApiTts, runLocalScript } from "./stages.js";

const T = (label, fn) => timedOp(label, fn, { print: say.clock });

/** Translates the pieces with an API (providerId) → { pieces } with the translated texts, or null when nothing usable came back. */
async function translateByApi(pieces, providerId, s, L) {
  const items = toItems(pieces);
  const r = await T("Translation by the API", () => translateWithApi({ items, providerId, settings: s, L, onProgress: (t) => status(t) }));
  status(null);
  const { byId } = parseTranslation(r.text, linesOf(items));
  r.failed.slice(0, 5).forEach((f) => say.warn(f));
  return applyTranslation(pieces, items, byId);
}

/** Replaces the texts by their translations. A piece the translator did not answer keeps its original text and is reported. */
function applyTranslation(pieces, items, byId) {
  let missing = 0;
  const out = pieces.map((p, i) => {
    const t = byId.get(items[i].id);
    if (!t || t.trim() === "=") { missing++; return p; }
    return { ...p, text: t.trim() };
  });
  if (missing) say.warn(`${missing} piece(s) were not translated and stay in the original language.`);
  return out;
}

/** The main-menu entry. @returns {Promise<{job:object, file:string}|null>} the job and the audio file made, or null when nothing was made */
export async function textToVoice() {
  const s = getSettings();
  const target = targetFor(s.targetLang);
  say.title(`TEXT TO VOICE — a text becomes ${target.name} speech (no video, no transcription)`);
  const how = await askMenu("Where is the text?", [
    { name: "A text file (.txt or .md)", value: "file" },
    { name: "I type or paste it here (one line; for a long text use a file)", value: "paste" },
    { name: "← Back", value: null },
  ]);
  if (!how) return null;
  let raw;
  let label;
  if (how === "file") {
    const f = await askFile("Text file path? (drag the file here, empty = back):", { extensions: [".txt", ".md"] });
    if (!f) return null;
    raw = fs.readFileSync(f, "utf8");
    label = path.basename(f);
  } else {
    raw = await askText("The text:");
    label = "typed-text.txt";
  }
  let pieces = splitText(raw);
  if (!pieces.length) { say.err("The text is empty."); return null; }

  const job = createJob(label);
  job.kind = "text"; // not a video job: the lists of the video steps skip it
  job.targetLang = target.code;
  saveJob(job);
  fs.writeFileSync(jobPath(job, "input.txt"), String(raw), "utf8");
  say.info(`${pieces.length} piece(s) to speak. Job: ${job.id}`);

  // translate first? (the language of the text is the one set as "language to translate and dub")
  const L = resolveLangs(s.dubLang, OFF);
  const usable = Object.entries(TRANSLATE_PROVIDERS).filter(([id, p]) => (p.keyName ? hasKey(p.keyName) : id === s.translateProvider));
  const kind = await askMenu(`Is the text already in ${target.name}?`, [
    { name: `Yes — speak it as it is`, value: "asis" },
    ...usable.map(([id, p]) => ({ name: `No — translate it from ${L.dubName} with ${p.label} first (the text is sent to that provider)`, value: `api:${id}` })),
    { name: `No — I translate it myself with an AI chat (the tool writes the request)`, value: "manual" },
    { name: "← Back", value: null },
  ]);
  if (!kind) return null;
  if (kind.startsWith("api:")) {
    try { pieces = await translateByApi(pieces, kind.slice(4), s, L); saveSettings({ translateProvider: kind.slice(4) }); } catch (e) { status(null); say.err(e.message); log(`text translate failed: ${e.stack}`); return null; }
  } else if (kind === "manual") {
    const items = toItems(pieces);
    const reqFile = jobPath(job, "translation_request.txt");
    const replyFile = jobPath(job, "translation_ur.txt");
    fs.writeFileSync(reqFile, renderRequest(items, { L }), "utf8");
    fs.writeFileSync(replyFile, "past here\n", "utf8");
    say.plain(`1. Give your AI chat the whole text of:\n   ${say.path(reqFile)}\n2. Paste its reply into:\n   ${say.path(replyFile)}`);
    for (;;) {
      await pause("Press Enter when the reply is saved in the file");
      const reply = fs.readFileSync(replyFile, "utf8");
      if (isUnfilled(reply)) { say.err("The reply file is still empty."); if (!(await askConfirm("Try again?", true))) return null; continue; }
      const { byId, errors } = parseTranslation(reply, linesOf(items));
      errors.slice(0, 10).forEach((e) => say.warn(e));
      pieces = applyTranslation(pieces, items, byId);
      break;
    }
  }

  // the voice: the same sources as step 3 (no "big blocks": they need the video's timing)
  const ttsDir = jobPath(job, "tts");
  const { count } = exportTtsTexts(pieces, ttsDir);
  writeReadme(ttsDir, count);
  writeHelperScripts(ttsDir, { voice: voiceFor(s.targetLang, s.ttsVoice), rate: s.ttsRate, mms: target.mms, langName: target.name });
  say.ok(`${count} text(s) are in:  ${say.path(ttsDir)}`);
  let source = null;
  let { missing } = findTtsAudio(pieces, ttsDir);
  while (missing.length) {
    say.plain(`\nAudio still needed for ${missing.length} of ${count} texts (u0001.txt → u0001.mp3 …).`);
    const choices = (await audioSourceChoices(getSettings(), { announce: true })).filter((c) => c.value !== "blocks");
    const pick = await askMenu(`Where does the ${target.name} audio come from?`, choices);
    if (pick === "back") { say.info(`Your progress is kept in ${say.path(jobPath(job, ""))}.`); return null; }
    if (pick === "manual") {
      say.plain(`\n1. Open the folder:  ${say.path(ttsDir)}`);
      say.plain("2. Make one audio file per text, same base name (u0001.txt → u0001.mp3/.wav/.m4a …) with any text-to-speech you like.");
      say.plain("3. Come back here and choose “check again”.");
    }
    if (pick === "local" || pick === "api") {
      source = pick;
      if (pick === "local") await T(`The local ${target.name} model`, () => runLocalScript(path.join(ttsDir, "make_audio_local.py")));
      else {
        const pre = await apiPreflight(pieces, ttsDir, { sample: "", video: "" });
        if (!pre) continue;
        await T(`The ${target.name} audio from the API`, () => runApiTts(pieces, ttsDir, pre));
      }
    }
    ({ missing } = findTtsAudio(pieces, ttsDir));
    if (missing.length) say.warn(`Missing: ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? ` … (+${missing.length - 12})` : ""}`);
  }
  source ??= "manual";

  // one file out of all the pieces
  const { found } = findTtsAudio(pieces, ttsDir);
  const files = pieces.map((p) => found.get(p.ttsId));
  const outDir = jobPath(job, "output");
  fs.mkdirSync(outDir, { recursive: true });
  const name = freeName(outDir, `voice_${target.code}_${SOURCE_TAGS[source] || "tts"}.mp3`);
  const out = path.join(outDir, name);
  status("Joining the audio …");
  try {
    await T("Joining the audio", () => joinAudio(files, gapsFor(pieces, { between: s.pauseBetweenSec, paragraph: Math.max(0.9, s.pauseBetweenSec * 3) }), out, jobPath(job, "work", "join"), (args) => ffmpeg(args)));
  } catch (e) {
    status(null);
    say.err(e.message);
    log(`text join failed: ${e.stack}`);
    return null;
  }
  status(null);
  job.ttsSource = source;
  saveJob(job);
  say.media(job.id, [{ path: out, label: `${target.name} voice` }]);
  say.plain(`Audio: ${say.path(out)}`);
  say.final({ ok: true, text: `✔ The ${target.name} voice is ready (${count} piece${count === 1 ? "" : "s"}) — ${name}. Nothing else is needed; the text, the pieces and the audio stay in the job folder.` });
  return { job, file: out };
}
