// index.js — main menu. Numbering: 1 Transcribe · 2 Review (builds the translation request) · 3 Urdu audio · 4 Video editing (captions; lip-sync is inside it) · S Settings.
import { banner, say, askMenu, askNumber, askText, askSecret, pause, gray } from "./utils/ui.js";
import { clockText } from "./utils/opClock.js";
import { MIX_STYLES, normaliseMixStyle } from "./pipeline/natgeo.js";
import { KEY_PROVIDERS, hasKey, getKey, setKey, maskKey, assertNotOpenAi, keysPath } from "./api/keys.js";
import { TRANSLATE_PROVIDERS } from "./api/aiProviders.js";
import { TTS_PROVIDERS, FISH_MODELS } from "./api/ttsProviders.js";
import { suggestCommands, downloadFishModel, resolveDir, LICENCE_NOTE, FISH_LINKS } from "./utils/fishLocal.js";
import { getSettings, saveSettings } from "./settings.js";
import config from "./config.js";
import { step1, step2, step3 } from "./workflow/stages.js";
import { videoEditing } from "./captions/index.js";
import { autopilot } from "./workflow/autopilot.js";
import { startWebMode } from "./web/start.js";
import { startAgentMode } from "./agent/start.js";
import { collectReadiness, rowLines, readinessFinal } from "./pipeline/readiness.js";
import { updateScreen } from "./workflow/updateScreen.js";
import { startMcpMode, mcpConfigSnippet } from "./mcp/start.js";
import { log } from "./utils/logger.js";
import { LANGUAGES, ignoreLanguagesFor, OFF, accuracyLabel, checkPair, langName, settingsLangs } from "./pipeline/languages.js";
import { listVoices, saveVoice, removeVoice } from "./pipeline/voiceLibrary.js";
import { hardwareLines } from "./utils/hardware.js";
import { ENHANCE, enhanceLevelOf } from "./pipeline/gfpganSetup.js";
import { machineInfo, requirementsLines, levelOf } from "./pipeline/requirements.js";
import { ESTIMATES, fmtSize, sizeText, listComponents, rowLine, totals, totalsLines, totalsShort } from "./pipeline/downloads.js";
import { MEANVC_BACKENDS, backendOf } from "./pipeline/meanVcSetup.js";
import { QUALITY, qualityOf } from "./pipeline/wav2lipPatch.js";
import { planUninstall, planLines, executeUninstall, CONFIRM_WORD } from "./pipeline/uninstall.js";
import { ffmpeg, probeDuration } from "./utils/ffmpeg.js";
import { askConfirm, cleanPath, useScriptedAnswers, agentMode, runInstall } from "./utils/ui.js";
import { parseAnswers } from "./utils/scripted.js";
import { TARGETS, targetFor, targetCodes, voiceFor, defaultVoice } from "./pipeline/targets.js";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const API_FIELDS = [
  ["claudeModel", "Claude model"], ["deepseekModel", "DeepSeek model"], ["kimiModel", "Kimi model"],
  ["ollamaModel", "Ollama model"], ["ollamaUrl", "Ollama URL"],
  ["elevenlabsVoiceId", "ElevenLabs voice id"], ["elevenlabsModel", "ElevenLabs model (Urdu needs eleven_v3)"],
  ["fishBaseUrl", "Fish Audio server address (https://api.fish.audio, or a local server such as http://127.0.0.1:8080)"], ["fishReferenceId", "Fish Audio voice id (REQUIRED on the cloud: the same cloned voice for every sentence)"],
  ["azureRegion", "Azure Speech region"], ["azureVoice", "Azure voice"], ["azureRate", "Azure speaking rate"],
];

async function apiMenu() {
  for (;;) {
    const s = getSettings();
    const c = await askMenu("API automation (everything here is optional)", [
      { name: `Save / change an API key   [${KEY_PROVIDERS.map((p) => `${p} ${hasKey(p) ? "✔" : "✖"}`).join("  ")}]`, value: "key" },
      { name: `Translation provider: ${s.translateProvider || "ask each time"}`, value: "tp" },
      { name: `Voice provider: ${s.ttsProvider || "ask each time"}`, value: "vp" },
      { name: `Fish Audio model: ${s.fishModel}  (the FREE one is s2.1-pro-free)`, value: "fishmodel" },
      { name: "Fish Audio on THIS computer: commands / download the model", value: "fishlocal" },
      { name: "Models, voices, regions …", value: "adv" },
      { name: "← Back", value: "back" },
    ]);
    if (c === "back") return;
    try {
      if (c === "key") {
        const p = await askMenu("Which key?", [...KEY_PROVIDERS.map((k) => ({ name: `${k}   ${hasKey(k) ? maskKey(getKey(k)) : "(not set)"}`, value: k })), { name: "← Back", value: null }]);
        if (p) {
          setKey(p, await askSecret(`Paste the ${p} key:`));
          say.ok(`Saved (${keysPath()}). Environment variables, if set, take priority.`);
        }
      } else if (c === "tp") {
        const v = await askMenu("Translation provider", [...Object.entries(TRANSLATE_PROVIDERS).map(([k, p]) => ({ name: p.label, value: k })), { name: "Ask each time", value: null }]);
        saveSettings({ translateProvider: v });
      } else if (c === "vp") {
        const v = await askMenu("Voice provider", [...Object.entries(TTS_PROVIDERS).map(([k, p]) => ({ name: p.label, value: k })), { name: "Ask each time", value: null }]);
        saveSettings({ ttsProvider: v });
      } else if (c === "fishmodel") {
        // Batch v0.8.0: chosen from the documented list — the server falls back to the PAID model for any other name
        const m = await askMenu("Fish Audio model", FISH_MODELS.map((x) => ({ name: x === "s2.1-pro-free" ? "s2.1-pro-free  — free developer model" : x === "s2.1-pro" ? "s2.1-pro  — PAID" : x, value: x })));
        saveSettings({ fishModel: m });
      } else if (c === "fishlocal") {
        const dir = s.fishLocalDir;
        say.plain(`Model weights: ${say.path(FISH_LINKS.weights)}\nProject:       ${say.path(FISH_LINKS.repo)}\nSelf-hosting:  ${say.path(FISH_LINKS.selfHosting)}\n`);
        say.warn(LICENCE_NOTE);
        say.plain("Commands:");
        suggestCommands(dir).forEach((x) => say.cmd(x)); // v1.0.0: what the person has to type is yellow
        const go = await askMenu(`Download the model files now? (${sizeText("fish")})`, [{ name: `Yes — download into ${resolveDir(dir)}`, value: true }, { name: "No — I will use the commands above", value: false }]);
        if (go) {
          const r = await downloadFishModel({ dir, run: runInstall });
          if (r.ok) say.ok(`Downloaded with ${r.python} into ${r.dir}.`); else say.err(r.reason);
        }
        say.info("To use it: start the Fish Speech server from the project above, then set “Fish Audio server address” (Settings → API → Models…) to its address and choose Fish Audio in step 3 — no key is needed.");
      } else if (c === "adv") {
        const f = await askMenu("Edit which value?", [...API_FIELDS.map(([k, l]) => ({ name: `${l}: ${s[k] || "(empty)"}`, value: k })), { name: "← Back", value: null }]);
        if (f) {
          const v = await askText(`New value for ${f}:`, String(s[f] ?? ""));
          assertNotOpenAi(v);
          saveSettings({ [f]: v });
        }
      }
    } catch (e) {
      say.err(e.message);
    }
  }
}

/** v0.13.0: one list for both language settings: the languages Whisper handles with acceptable accuracy (see languages.js for where the numbers come from). */
async function pickLanguage(message, { allowOff, dub = "en" }) {
  const choices = [
    ...(allowOff ? [{ name: "off — ignore nothing: the whole recording is dubbed", value: OFF }] : []),
    ...(allowOff ? ignoreLanguagesFor(dub) : LANGUAGES).map((l) => ({ name: `${l.name} (${l.code}) — ${accuracyLabel(l.code, { ignore: allowOff, dub })}`, value: l.code })),
    { name: "← Cancel", value: null },
  ];
  return askMenu(message, choices); // v0.15.0: only languages within the 10% error limit are offered; no code can be typed by hand any more
}
function saveLangs({ dubLang, ignoreLang }) {
  const problem = checkPair(dubLang, ignoreLang);
  if (problem) return say.err(`${problem} Nothing was changed.`);
  saveSettings({ dubLang, ignoreLang });
  const L = settingsLangs({ dubLang, ignoreLang });
  say.ok(`Saved: ${L.dubName} is translated and dubbed into Urdu; ${L.off ? "nothing is ignored (the whole recording is dubbed)" : `${L.ignoreName} is kept exactly as recorded`}. Applies to videos you transcribe from now on.`);
  if (!L.mixedSplit && !L.off) say.info(`Note: ${L.dubName} and ${L.ignoreName} are written in the same letters, so lines that mix them are not split automatically — you split them by hand in step 2.`);
}

/** v0.13.0: saved voices for Seed-VC. A voice is a short reference recording kept on this computer (Seed-VC trains nothing: it copies the voice from the recording each time). */
async function voicesMenu() {
  for (;;) {
    const s = getSettings();
    const list = listVoices(config.voices.dir);
    const c = await askMenu(`Saved voices: ${list.length}   (folder: ${config.voices.dir})`, [
      { name: `Use a saved voice every time: ${s.voiceProfile || "(none — I choose each time, or the tool cuts one from the video)"}`, value: "default" },
      { name: "Add a voice from a recording I have (10–30 s, ONE clean voice)", value: "add" },
      { name: "Delete a saved voice", value: "del" },
      { name: "← Back", value: "back" },
    ]);
    if (c === "back") return;
    if (c === "default") {
      if (!list.length) { say.info("There is no saved voice yet. A voice is saved when you approve a converted sentence in step 3, or add one here."); continue; }
      const v = await askMenu("Which voice?", [{ name: "None — ask me each time", value: "" }, ...list.map((x) => ({ name: `${x.name}${x.seconds ? `  (${x.seconds}s)` : ""}`, value: x.name }))]);
      saveSettings({ voiceProfile: v });
    }
    if (c === "add") await addVoiceFromFile();
    if (c === "del") {
      if (!list.length) { say.info("There is no saved voice."); continue; }
      const v = await askMenu("Delete which voice?", [...list.map((x) => ({ name: x.name, value: x.name })), { name: "← Cancel", value: null }]);
      if (v && (await askConfirm(`Delete the saved voice "${v}"? Its recording is removed from this computer.`, false))) {
        say.plain(removeVoice(config.voices.dir, v) ? `Deleted "${v}".` : `Could not delete "${v}".`);
        if (getSettings().voiceProfile === v) saveSettings({ voiceProfile: "" });
      }
    }
  }
}

async function addVoiceFromFile() {
  const raw = cleanPath(await askText("Recording path? (drag the file here, empty = cancel):", ""));
  if (!raw) return;
  if (!fs.existsSync(raw)) return say.err("That file was not found.");
  let sec = 0;
  try { sec = await probeDuration(raw); } catch { return say.err("That file could not be read as audio."); }
  if (sec < 10 || sec > 30) say.warn(`The recording is ${sec.toFixed(0)} s. Seed-VC works best with 15–25 s of ONE clean voice (no music, no second speaker).`);
  say.warn("Use only voices you have the right to use.");
  if (!(await askConfirm("Do you have the right to use this voice?", false))) return;
  const name = await askText("A name for this voice:", "");
  const tmp = path.join(os.tmpdir(), `awasil-voice-${Date.now()}.wav`);
  try {
    await ffmpeg(["-y", "-i", raw, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", tmp]);
    let replace = false;
    if (listVoices(config.voices.dir).some((v) => v.name === name.trim())) {
      if (!(await askConfirm(`A voice named "${name}" already exists. Replace it?`, false))) return;
      replace = true;
    }
    const r = saveVoice({ dir: config.voices.dir, name, from: tmp, seconds: Math.min(sec, 600), note: "added from a file", replace });
    say.ok(`Saved the voice "${r.name}".`);
  } catch (e) {
    say.err(e.message);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** v0.15.0: the silences the Urdu keeps around itself (speech running straight into speech sounds bad). The tool speeds the Urdu up, up to the cap, to keep them. */
async function pausesMenu() {
  for (;;) {
    const s = getSettings();
    const c = await askMenu("Pauses around the Urdu (the Urdu is sped up a little, up to the cap, to keep them)", [
      { name: `Between two Urdu sentences: ${s.pauseBetweenSec} s`, value: "pauseBetweenSec" },
      { name: `Before the Arabic recitation (wanted): ${s.pauseBeforeRecitationSec} s`, value: "pauseBeforeRecitationSec" },
      { name: `Before the recitation — the smallest accepted: ${s.pauseBeforeRecitationMinSec} s (shorter = the Urdu ending is cut)`, value: "pauseBeforeRecitationMinSec" },
      { name: `After the recitation, before the Urdu starts: ${s.pauseAfterRecitationSec} s`, value: "pauseAfterRecitationSec" },
      { name: "← Back", value: "back" },
    ]);
    if (c === "back") return;
    const v = await askNumber("Seconds (0 = no pause kept)", s[c], { min: 0, max: 2 });
    const patch = { [c]: v };
    if (c === "pauseBeforeRecitationSec" && v < s.pauseBeforeRecitationMinSec) patch.pauseBeforeRecitationMinSec = v; // the floor can never be above the wish
    if (c === "pauseBeforeRecitationMinSec" && v > s.pauseBeforeRecitationSec) { patch.pauseBeforeRecitationSec = v; say.info("The wanted pause was raised to match."); }
    saveSettings(patch);
  }
}

/** v1.0.0: which engine copies the speaker's voice onto the Urdu, and where MeanVC2 runs. */
async function engineMenu() {
  for (;;) {
    const s = getSettings();
    const mv = s.voiceEngine === "meanvc2";
    const c = await askMenu("Voice-copy engine (what makes the Urdu sound like the speaker)", [
      { name: `Engine: ${mv ? "MeanVC2 — small, runs on the processor" : "Seed-VC — large, an NVIDIA card is recommended"}`, value: "engine" },
      { name: `MeanVC2 runs on: ${backendOf(s)}`, value: "backend" },
      { name: `MeanVC2 program (audiocpp_cli): ${s.meanvcExe || "(the one the tool downloads)"}`, value: "exe" },
      { name: `MeanVC2 model file (.gguf): ${s.meanvcModel || "(the default one the tool downloads)"}`, value: "model" },
      { name: "← Back", value: "back" },
    ]);
    if (c === "back") return;
    if (c === "engine") {
      const e = await askMenu("Which engine?", [
        { name: `Seed-VC — the original choice. Large (${sizeText("seedvc")}); an NVIDIA graphics card is recommended, on the processor it can be very slow`, value: "seedvc" },
        { name: `MeanVC2 — small (${sizeText("meanvc2")}) and made to be fast; runs on the processor. How well it does with Urdu has not been tested here`, value: "meanvc2" },
        { name: "← Cancel", value: null },
      ], mv ? 1 : 0);
      if (e) saveSettings({ voiceEngine: e });
    }
    if (c === "backend") {
      const b = await askMenu("Where should MeanVC2 run?", [
        { name: "cpu — the processor (works on every computer; the default)", value: "cpu" },
        { name: "vulkan — any graphics card (needs audio.cpp's Vulkan package, which you install yourself)", value: "vulkan" },
        { name: "cuda — an NVIDIA card (needs audio.cpp's CUDA packages, which you install yourself)", value: "cuda" },
        { name: "best — let audio.cpp choose", value: "best" },
        { name: "← Cancel", value: null },
      ], MEANVC_BACKENDS.indexOf(backendOf(s)));
      if (b) {
        saveSettings({ meanvcBackend: b });
        if (b !== "cpu") say.info(`The tool downloads only audio.cpp's CPU package. For "${b}" install the matching package yourself and set its program path here.`);
      }
    }
    if (c === "exe") saveSettings({ meanvcExe: String(await askText("audiocpp_cli path? (empty = the one the tool downloads into models/meanvc2):", s.meanvcExe) || "").replace(/^"(.*)"$/, "$1") });
    if (c === "model") saveSettings({ meanvcModel: String(await askText("MeanVC2 .gguf model path? (empty = the default one the tool downloads):", s.meanvcModel) || "").replace(/^"(.*)"$/, "$1") });
  }
}

/**
 * v1.0.0: what the tool downloaded or installed, how much room it takes (measured), what is not there yet and how big its download would be (estimate), the totals in gray,
 * and for each installed item the command that removes it — printed in yellow so it can be copied; the tool never deletes by itself.
 */
async function diskMenu() {
  for (;;) {
    const s = getSettings();
    const rows = listComponents(s);
    say.title("Downloads and disk space");
    totalsLines(totals(rows)).forEach((l) => say.info(l)); // gray
    say.info("Sizes of installed items are measured on your disk. Sizes of items not installed yet are estimates from the projects' own pages; the install questions show the servers' real figures where they can.");
    const id = await askMenu("Choose an item to see how to install or remove it", [...rows.map((r) => ({ name: rowLine(r), value: r.id })), { name: "← Back", value: null }]);
    if (!id) return;
    const r = rows.find((x) => x.id === id);
    say.title(r.label);
    if (r.installed) {
      say.plain(`On your disk: ${fmtSize(r.bytes)}${r.complete ? "" : " — partly installed"}`);
      r.paths.filter((p) => fs.existsSync(p)).forEach((p) => say.plain(`  ${say.path(p)}`));
      if (!r.complete && r.remaining) say.info(`Still to download ≈ ${fmtSize(r.remaining)} (estimate). ${r.how}`);
      if (r.remove) {
        say.plain("To remove it, copy this line into PowerShell (the tool never deletes anything by itself):");
        say.cmd(r.remove);
      }
    } else {
      say.plain(`Not installed. Expected download: ≈ ${fmtSize(r.estBytes)} — an estimate (${ESTIMATES[r.estId].source}).`);
      if (r.how) say.plain(`How to install it: ${r.how}`);
    }
    if (r.note) say.info(r.note);
    await pause("Press Enter to go back to the list");
  }
}

/** v1.0.0: how the dub is mixed and how the Urdu is made to fit — the defaults of the questions asked at the start of step 3. */
async function fittingMenu() {
  for (;;) {
    const s = getSettings();
    const c = await askMenu("Dubbing style and fitting", [
      { name: `Dubbing style: ${s.mixStyle === "natgeo" ? "National Geographic (the original stays faint under the Urdu; −24 LKFS)" : s.mixStyle === "news" ? "News (the original almost silent under the Urdu)" : "Standard (the English is removed)"}`, value: "style" },
      { name: `National Geographic numbers: original ${s.natgeoBackgroundLu} LU below the Urdu · final loudness ${s.natgeoTargetLufs} LUFS · true peak ≤ ${s.natgeoTruePeakDb} dBTP`, value: "natgeo" },
      { name: `Slow the picture where the Urdu does not fit at the cap: ${s.videoSlow === false ? "NO" : `YES, never below ×${s.videoSlowMin}`}`, value: "slow" },
      { name: `Borrow silence as the last resort (up to half of the shorter silence, then half of the other): ${s.silenceBorrow === false ? "NO" : "YES"}`, value: "borrow" },
      { name: `Join stretches closer than ${s.joinGapSec}s into one line (one translation, one voice take; 0 = off; at most ${s.joinMaxLines} stretches / ${s.joinMaxSec}s)`, value: "join" },
      { name: `Shorten the voice's own pauses (commas, full stops) before speeding it up: ${s.squeezePauses === false ? "NO" : `YES (never below ${s.pauseFloorSec}s)`}`, value: "squeeze" },
      { name: `Short lines the AI may merge with a neighbour: spoken in ≤ ${s.shortLineSec}s, silence between ≤ ${s.mergeMaxGapSec}s`, value: "short" },
      { name: "← Back", value: "back" },
    ]);
    if (c === "back") return;
    if (c === "style") saveSettings({ mixStyle: await askMenu("Dubbing style", Object.entries(MIX_STYLES).map(([value, name]) => ({ name, value })), normaliseMixStyle(s.mixStyle)) });
    if (c === "natgeo") {
      say.info("National Geographic's own dubbing document is not public, so these numbers come from the public broadcast standard (−24 LKFS, true peak −2 dBTP) and from research on voice-over-voice (the original at least 7 LU below the voice-over; 12 is this tool's choice). Type your own if you have the real specification.");
      saveSettings({
        natgeoBackgroundLu: await askNumber("How many LU quieter than the Urdu is the original?", s.natgeoBackgroundLu, { min: 3, max: 30 }),
        natgeoTargetLufs: await askNumber("Final loudness of the whole mix (LUFS)", s.natgeoTargetLufs, { min: -40, max: -10 }),
        natgeoTruePeakDb: await askNumber("True-peak ceiling (dBTP)", s.natgeoTruePeakDb, { min: -12, max: 0 }),
      });
    }
    if (c === "slow") {
      const on = await askMenu("Slow the picture where needed? (when a sentence still does not fit)", [{ name: "Yes — only where needed (only for a video result)", value: true }, { name: "No", value: false }], s.videoSlow !== false);
      saveSettings({ videoSlow: on, ...(on ? { videoSlowMin: await askNumber("Slowest speed of the picture (0.85 = 15% slower)", s.videoSlowMin, { min: 0.5, max: 0.99 }) } : {}) });
    }
    if (c === "borrow") saveSettings({ silenceBorrow: await askMenu("Borrow silence as the last resort?", [{ name: "Yes", value: true }, { name: "No", value: false }], s.silenceBorrow !== false) });
    if (c === "join") saveSettings({
      joinGapSec: await askNumber("Join English stretches when the silence between them is at most (seconds; 0 = never join)", s.joinGapSec, { min: 0, max: 1.5 }),
      joinMaxLines: await askNumber("A joined line has at most this many stretches", s.joinMaxLines, { min: 2, max: 8 }),
      joinMaxSec: await askNumber("…and is at most this long (seconds)", s.joinMaxSec, { min: 4, max: 30 }),
    });
    if (c === "squeeze") {
      const on = await askMenu("Shorten the pauses the voice makes at commas and full stops when a sentence is too long, before speeding the voice up?", [{ name: "Yes (recommended)", value: true }, { name: "No — only speed the voice up", value: false }], s.squeezePauses !== false);
      saveSettings({ squeezePauses: on, ...(on ? { pauseFloorSec: await askNumber("A pause is never shortened below (seconds)", s.pauseFloorSec, { min: 0.08, max: 0.6 }) } : {}) });
    }
    if (c === "short") saveSettings({
      shortLineSec: await askNumber("A line spoken in at most this many seconds is marked SHORT for the AI", s.shortLineSec, { min: 0.3, max: 4 }),
      mergeMaxGapSec: await askNumber("Two lines may be merged only if the silence between them is at most (seconds)", s.mergeMaxGapSec, { min: 0, max: 3 }),
    });
  }
}

/**
 * v1.2.0: Settings → "Destroy the tool completely". Lists everything (with sizes), needs the word DELETE typed, then one more yes. Erases what the tool downloaded,
 * its settings and keys, your jobs and voices, and the tool's own folder (removed by a helper once this program has exited). Never runs from a scripted answer by default.
 */
async function destroyTool() {
  if (agentMode()) return say.err("Total deletion is never done in agent mode. The person does it from Settings → Destroy the tool.");
  say.title("Destroy the tool completely");
  const plan = planUninstall(getSettings());
  if (!plan.items.length) return say.warn("Nothing to erase was found.");
  planLines(plan).forEach((l) => say.plain(l));
  say.warn("This CANNOT be undone. Copy anything you want to keep (the Jobs folder holds your transcripts, translations and dubbed files) BEFORE going on.");
  const typed = await askText(`To go on, type ${CONFIRM_WORD} (anything else cancels):`);
  if (typed !== CONFIRM_WORD) return say.info("Cancelled — nothing was erased.");
  if (!(await askConfirm("Last chance: erase everything listed above, and then the tool itself?", false))) return say.info("Cancelled — nothing was erased.");
  const r = executeUninstall(plan, { onStep: (t) => say.info(t) });
  r.failed.forEach((f) => say.err(`Could not erase ${f.path}: ${f.error}. Erase it by hand.`));
  if (r.wingetOk === false) say.warn(`Python could not be removed automatically. Run:  ${plan.wingetUndo[0]}`);
  if (r.helperStarted) {
    say.ok("Everything the tool downloaded is erased. The tool's own folder is being removed now.");
    if (process.platform === "win32") say.info("If an EMPTY folder named awasil-dub-cli remains (PowerShell was inside it), close PowerShell and delete that folder by hand.");
    process.exit(0);
  }
  say.ok(r.failed.length ? "Done, except for what is listed above." : "Done.");
}

/** The settings are grouped by the step they belong to; each group lists only its own entries. */
function groupEntries(s, st) {
  st.disk ??= totals(listComponents(s)); // the sizes are measured once per visit and again after a change (measuring a Python environment takes a moment)
  return {
    transcribe: [
      { name: `Text model: ${s.whisperModel}  (large-v3 = most accurate, the default · medium = faster)`, value: "model" },
      { name: `Language-detection model: ${s.detectModel}  (runs on every chunk — medium is faster than large-v3)`, value: "detect" },
      { name: `Language to translate and dub: ${langName(s.dubLang)} [${s.dubLang}]`, value: "dublang" },
      { name: `Language to ignore (kept exactly as recorded): ${s.ignoreLang === OFF ? "OFF — the whole recording is dubbed" : `${langName(s.ignoreLang)} [${s.ignoreLang}]`}`, value: "ignorelang" },
      { name: `Extra phrases to keep in the original voice (the Salam greeting is always kept): ${s.keepPhrases || "(none)"}`, value: "keep" },
      { name: `Vocabulary hint (used only when the dubbed language is English): ${s.vocabulary ? s.vocabulary.slice(0, 34) + "…" : "(off)"}`, value: "vocab" },
      { name: `Silence level: ${s.silenceAuto !== false ? "AUTOMATIC (fits each recording)" : s.silenceDb + " dB (fixed)"}`, value: "db" },
    ],
    translate: [
      { name: `Language to dub INTO (target): ${targetFor(s.targetLang).name} [${s.targetLang}]${s.targetLang === "ur" ? "" : "  — not tested yet"}`, value: "targetlang" },
      { name: "API automation: keys, translation & voice providers", value: "api" },
    ],
    voice: [
      { name: `edge-tts voice for the helper script: ${voiceFor(s.targetLang, s.ttsVoice)}`, value: "voice" },
      { name: `Speed-up cap when fitting: ×${s.tempoCap}`, value: "cap" },
      { name: `Dubbing style, picture slow-down, silences, short lines: ${s.mixStyle === "natgeo" ? "National Geographic" : s.mixStyle === "news" ? "news" : "standard"} · picture ${s.videoSlow === false ? "never slowed" : `may slow to ×${s.videoSlowMin}`} · silences ${s.silenceBorrow === false ? "untouched" : "may be borrowed"}`, value: "fitting" },
      { name: `Pauses: ${s.pauseBetweenSec}s between sentences · ${s.pauseBeforeRecitationSec}s before the recitation · ${s.pauseAfterRecitationSec}s after it`, value: "pauses" },
      { name: `Big-block size: ${s.blockChars} characters per block  (smaller = more blocks)`, value: "block" },
      { name: `Finding the cuts by listening (Whisper): ${s.blockUseAsr ? "ON" : "OFF — pauses + text length only"}, model ${s.blockSplitModel}`, value: "blockasr" },
      { name: `Make the Urdu sound like the speaker: ${{ ask: "ask me once per run", on: "ON", off: "OFF" }[s.voiceConvert] || s.voiceConvert}${s.voiceRefFile ? " · own reference sample" : ""}`, value: "vc" },
      { name: `Voice-copy engine: ${s.voiceEngine === "meanvc2" ? "MeanVC2" : "Seed-VC"}`, value: "engine" },
      { name: `Saved voices for the voice copy: ${listVoices(config.voices.dir).length} saved${s.voiceProfile ? ` · used every time: ${s.voiceProfile}` : ""}`, value: "voices" },
    ],
    lipsync: [
      { name: `Wav2Lip picture quality: ${qualityOf(s).label.split(" — ")[0]}`, value: "w2lq" },
      { name: `Wav2Lip face enhancement (GFPGAN — NOT recommended for human faces: waxy skin; slow): ${enhanceLevelOf(s) === "off" ? "OFF" : enhanceLevelOf(s)}`, value: "w2le" },
    ],
    tool: [
      { name: `Downloads and disk space  ${gray(totalsShort(st.disk))}`, value: "disk" },
      { name: `Recommended computer (estimates)  ${gray(`this one: ${levelOf(machineInfo()).replace("below", "BELOW the minimum")}`)}`, value: "specs" },
      { name: "Check everything (installed parts, internet, APIs, keys, disk space)", value: "check" },
      { name: "Update the tool (looks on GitHub, shows what would change, replaces only the changed files after you agree; old files are kept)", value: "update" },
    ],
  };
}

const SETTING_GROUPS = [
  { id: "transcribe", title: "Step 1 — Transcribe: text model, languages, silence" },
  { id: "translate", title: "Step 2 — Translate: target language and translation API" },
  { id: "voice", title: "Step 3 — Urdu audio and dub: voice, speed, style, pauses, voice copy" },
  { id: "lipsync", title: "Step 4 — Lip-sync: Wav2Lip quality and face enhancement" },
  { id: "tool", title: "The tool: downloads and disk, computer, checks, updates" },
];

/** One settings entry: what happens when it is chosen. */
async function handleSetting(c, s, st) {
  if (c === "check") {
    say.info("Checking (live) …");
    const res = await collectReadiness(s);
    res.rows.forEach((r) => rowLines(r).forEach((l) => say.plain(l)));
    say.final(readinessFinal(res));
  }
  if (c === "update") {
    // v1.5.2: looks, shows what would change, and (when the person agrees) replaces only the files the newest release changed — the old ones are kept in _backup
    await updateScreen({ current: JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version });
  }
    if (c === "w2lq") saveSettings({ wav2lipQuality: await askMenu("Wav2Lip picture quality", Object.entries(QUALITY).map(([value, q]) => ({ name: q.label, value })), Object.keys(QUALITY).find((k) => QUALITY[k] === qualityOf(s))) });
    if (c === "w2le") saveSettings({ wav2lipEnhance: await askMenu("Wav2Lip face enhancement (GFPGAN) — NOT recommended for human faces (waxy skin; Wav2Lip's own mouth blending looks better). Seconds per frame on a processor, fast on an NVIDIA card; installed the first time you lip-sync with it", Object.entries(ENHANCE).map(([value, e]) => ({ name: e.label, value })), enhanceLevelOf(s)) });
    if (c === "engine") { await engineMenu(); st.disk = null; }
    if (c === "disk") { await diskMenu(); st.disk = null; }
    if (c === "specs") { say.title("Recommended computer"); requirementsLines(machineInfo()).forEach((l) => say.plain(l)); }
    if (c === "voices") await voicesMenu();
    if (c === "model") saveSettings({ whisperModel: await askMenu("Text model", config.whisper.modelChoices) });
    if (c === "detect") saveSettings({ detectModel: await askMenu("Detection model", config.whisper.modelChoices) });
    if (c === "dublang") {
      const code = await pickLanguage("Language to translate and dub into Urdu", { allowOff: false });
      if (code) saveLangs({ dubLang: code, ignoreLang: s.ignoreLang });
    }
    if (c === "ignorelang") {
      const code = await pickLanguage("Language to IGNORE (it stays exactly as recorded). Choose off to dub the whole recording", { allowOff: true, dub: s.dubLang });
      if (code) saveLangs({ dubLang: s.dubLang, ignoreLang: code });
    }
    if (c === "keep") saveSettings({ keepPhrases: await askText("Phrases to keep, comma-separated (e.g. Subhanallah, Alhamdulillah). Empty = none:", s.keepPhrases) });
    if (c === "vocab") saveSettings({ vocabulary: await askText("Words Whisper should spell correctly (comma-separated; empty = off):", s.vocabulary) });
    if (c === "db") {
      const auto = await askMenu("Silence level", [{ name: "Automatic — measured from each recording (recommended)", value: true }, { name: "A fixed level that I choose", value: false }]);
      saveSettings(auto ? { silenceAuto: true } : { silenceAuto: false, silenceDb: await askNumber("Silence level in dB (higher, e.g. -30, for noisy recordings)", s.silenceDb, { min: -70, max: -15 }) });
    }
    if (c === "pauses") await pausesMenu();
    if (c === "fitting") await fittingMenu();
    if (c === "cap") saveSettings({ tempoCap: await askNumber("Maximum speed-up", s.tempoCap, { min: 1, max: 2 }) });
    if (c === "block") saveSettings({ blockChars: await askNumber("Characters per block", s.blockChars, { min: 400, max: 5000 }) });
    if (c === "blockasr") {
      const on = await askMenu("Find the cuts by listening to the block?", [
        { name: "ON (recommended) — more reliable", value: true },
        { name: "OFF — only pauses + text length", value: false },
      ]);
      saveSettings({ blockUseAsr: on, ...(on ? { blockSplitModel: await askMenu("Model for listening (Urdu)", config.whisper.modelChoices) } : {}) });
    }
    if (c === "api") await apiMenu();
    if (c === "vc") {
      saveSettings({ voiceConvert: await askMenu("Copy the speaker's voice? (runs on your computer)", [
        { name: "Ask me once each time (default)", value: "ask" },
        { name: "Always (how it is checked is chosen at the start of step 3)", value: "on" },
        { name: "Never", value: "off" },
      ]) });
      const own = await askText("Speaker reference recording? (15–25 s, one clean voice; empty = the tool cuts one from the video):", s.voiceRefFile);
      saveSettings({ voiceRefFile: String(own || "").trim().replace(/^"(.*)"$/, "$1") });
    }
    if (c === "voice") saveSettings({ ttsVoice: await askMenu("Voice", targetFor(s.targetLang).edge) });
    if (c === "targetlang") {
      const code = await askMenu("Language to dub INTO (only Urdu has been tested; the others are supported by design)", targetCodes().map((k) => ({ name: `${TARGETS[k].name} [${k}]${k === "ur" ? "  (tested)" : "  (not tested yet)"}`, value: k })));
      if (code === s.dubLang) say.warn(`${TARGETS[code].name} is also the language to translate. Change that one too, or pick another target.`);
      else saveSettings({ targetLang: code, ttsVoice: defaultVoice(code), azureVoice: defaultVoice(code) });
    }
}

async function settingsGroup(id, st) {
  const title = SETTING_GROUPS.find((g) => g.id === id).title;
  for (;;) {
    const s = getSettings();
    const c = await askMenu(`Settings — ${title}`, [...groupEntries(s, st)[id], { name: "← Back", value: "back" }]);
    if (c === "back") return;
    try { await handleSetting(c, s, st); } catch (e) { say.err(e.message); log(`setting ${c} failed: ${e.stack}`); }
  }
}

async function settingsMenu() {
  const st = { disk: null };
  for (;;) {
    const c = await askMenu("Settings", [
      ...SETTING_GROUPS.map((g) => ({ name: g.title, value: g.id })),
      { name: "Destroy the tool completely — erase everything it downloaded, all its files, and the tool itself", value: "destroy", danger: true },
      { name: "← Back", value: "back" },
    ]);
    if (c === "back") return;
    if (c === "destroy") { await destroyTool(); st.disk = null; continue; }
    await settingsGroup(c, st);
  }
}

function menuLangs() {
  const L = settingsLangs(getSettings());
  return L.off ? `${L.dubName} — the whole recording` : `${L.dubName} + ${L.ignoreName}`;
}

/** `options.captions` (tests only) replaces parts of STEP 4 "Video editing": io / settingsStore / deps / hooks. */
export async function main(options = {}) {
  // v1.1.0: `--answers answers.json` = a run nobody has to type into (server / scheduled job); the tool says so at the start
  const argv = options.argv ?? process.argv.slice(2);
  const ai = argv.indexOf("--answers");
  if (ai >= 0) {
    if (!argv[ai + 1]) throw new Error("--answers needs a file: --answers answers.json");
    const script = parseAnswers(fs.readFileSync(path.resolve(argv[ai + 1]), "utf8"));
    useScriptedAnswers(script, (l) => say.info(`[answer] ${l}`));
  }
  // v1.5.0: `--web` = the same tool, shown in a page of the browser (src/web/); the terminal window only keeps the program running
  // v1.5.1: `--agent` = no screen; an assistant controls the tool through the folder agent/ (AGENT.md)
  // v1.5.2: `--mcp` = an MCP server on standard input/output (assistants that support MCP call the tool's actions directly); `--mcp-config` prints the line to paste into their settings
  if (argv.includes("--mcp-config")) { console.log(mcpConfigSnippet()); return undefined; }
  if (argv.includes("--mcp")) return startMcpMode({ runMenu: () => main({ argv: [] }) });
  if (argv.includes("--agent")) return startAgentMode({ runMenu: () => main({ argv: [] }), dir: options.agentDir, every: options.agentEvery });
  const web = argv.includes("--web") ? await startWebMode({ port: options.port, open: options.openBrowser, print: options.print }) : null;
  try {
  banner();
  say.clock(`The tool started at ${new Date().toLocaleDateString("en-CA")} ${clockText()}`);
  hardwareLines().forEach((l) => say.hardware(l.kind, l.text)); // v1.2.1: processor, memory, graphics — one line each, each in its own colour
  for (;;) {
    const c = await askMenu("What do you want to do?", [
      { name: `Transcribe a video  (${menuLangs()}, each in its own language)`, value: "1" },
      { name: "Review / edit the transcript  (then the translation request is built)", value: "2" },
      { name: "I have the Urdu translation → make the Urdu audio", value: "3" },
      { name: "Video editing  (lip-sync, captions, translated captions, short clips)", value: "4" },
      { name: "Do it all automatically  (set up once, then only the video — runs by itself when everything is ready)", value: "5" },
      { name: "Settings", value: "s" },
      { name: "Quit", value: "q" },
    ]);
    try {
      if (c === "1") await step1();
      else if (c === "2") await step2();
      else if (c === "3") await step3();
      else if (c === "4") await videoEditing(options.captions);
      else if (c === "5") await autopilot();
      else if (c === "s") await settingsMenu();
      else return say.plain("Bye.");
    } catch (e) {
      say.err(e.message);
      log(`menu action ${c} failed: ${e.stack}`);
    }
  }
  } finally {
    if (web) await web.finish();
  }
}
