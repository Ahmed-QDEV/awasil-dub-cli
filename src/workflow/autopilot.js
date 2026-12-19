// autopilot.js — v1.3.0: main menu, fifth entry "Do it all automatically". Set up once (the plan is saved in settings), then: a video path and one confirmation.
// The logic is in autopilotCore.js (tested with stubs); this file only asks and wires the real stages.
import fs from "node:fs";
import { say, askMenu, askConfirm, askFile } from "../utils/ui.js";
import config from "../config.js";
import { getSettings, saveSettings } from "../settings.js";
import { collectReadiness, rowLines, readinessFinal } from "../pipeline/readiness.js";
import { TRANSLATE_PROVIDERS } from "../api/aiProviders.js";
import { TTS_PROVIDERS } from "../api/ttsProviders.js";
import { jobPath } from "../jobs.js";
import { step1, autoReview, step3, lipSyncAuto } from "./stages.js";
import { describePlan, makePlan, lipsyncChoices, planProblems, fetchModels, runPlan, settingsForPlan, planMap } from "./autopilotCore.js";
import { targetFor } from "../pipeline/targets.js";
import { resolveLangs, OFF } from "../pipeline/languages.js";
import { apiModel } from "../pipeline/voiceCatalog.js";
import path from "node:path";

const labels = () => ({ ...Object.fromEntries(Object.entries(TRANSLATE_PROVIDERS).map(([k, p]) => [k, p.label])), ...Object.fromEntries(Object.entries(TTS_PROVIDERS).map(([k, p]) => [k, p.label])), syncso: "sync.so" });

/** Set-up: checks every service live and lets the person pick among the ones that are ready. Saves the plan only when translation and voice are both ready. */
async function setUp() {
  say.title("Do it all automatically — set-up (once)");
  const s = getSettings();
  const L = labels();
  const picks = { translate: [], voice: [] };
  for (const id of Object.keys(TRANSLATE_PROVIDERS)) {
    const res = await collectReadiness(settingsForPlan(s, { translateProvider: id, voiceProvider: null }));
    const row = res.rows.find((r) => r.id === "translate");
    if (row && (row.status === "ok" || row.status === "todo")) picks.translate.push(id);
  }
  for (const id of Object.keys(TTS_PROVIDERS)) {
    const res = await collectReadiness(settingsForPlan(s, { translateProvider: null, voiceProvider: id }));
    const row = res.rows.find((r) => r.id === "voice");
    if (row && row.status === "ok") picks.voice.push(id);
  }
  if (!picks.translate.length || !picks.voice.length) {
    const res = await collectReadiness(s);
    res.rows.filter((r) => ["translate", "voice"].includes(r.id)).forEach((r) => rowLines(r).forEach((l) => say.plain(l)));
    say.final({ ok: false, text: `Not set up: ${!picks.translate.length ? "no translation service is ready" : "no voice service is ready"} — fix the ⚠ line above (Settings → Step 2 → API), then try again.` });
    return null;
  }
  const translateProvider = picks.translate.length === 1 ? picks.translate[0] : await askMenu("Translate with which service?", picks.translate.map((id) => ({ name: L[id], value: id })));
  const voiceProvider = picks.voice.length === 1 ? picks.voice[0] : await askMenu("Make the Urdu voice with which service?", picks.voice.map((id) => ({ name: L[id], value: id })));
  const probe = await collectReadiness(settingsForPlan(s, { translateProvider, voiceProvider }));
  const choices = lipsyncChoices(probe);
  const ci = choices.length === 1 ? 0 : await askMenu("Lip-sync?", choices.map((c, i) => ({ name: c.label, value: i })));
  const plan = makePlan({ translateProvider, voiceProvider, ...choices[ci].plan });
  saveSettings({ autoPlan: plan });
  say.final({ ok: true, text: `Saved: ${describePlan(plan, L)}.` });
  return plan;
}

/** The deps the real run uses. */
export const realDeps = () => ({
  getSettings,
  collect: (s) => collectReadiness(s),
  fetchModels: (res) => fetchModels(res, { say }),
  step1: (auto) => step1(auto),
  autoReview,
  step3: (job, auto) => step3(job, auto),
  lipSync: lipSyncAuto,
  dubFile: (job) => (fs.existsSync(jobPath(job, "output", `${job.dubBase}.mp4`)) ? `${job.dubBase}.mp4` : `${job.dubBase}.mp3`),
});

/** v1.5.4: the map of the run (short labels, a key next to every online step), printed right before the last question. */
function printMap(file, plan, s, L) {
  const tr = TRANSLATE_PROVIDERS[plan.translateProvider];
  const vp = TTS_PROVIDERS[plan.voiceProvider];
  const model = plan.voiceProvider === "elevenlabs" ? s.elevenlabsModel : plan.voiceProvider === "fishaudio" ? s.fishModel : "neural";
  const modelLabel = apiModel(plan.voiceProvider, model)?.label;
  planMap({
    fileName: path.basename(file),
    from: resolveLangs(s.dubLang, OFF).dubName,
    to: targetFor(s.targetLang).name,
    translate: { label: L[plan.translateProvider] || plan.translateProvider, api: Boolean(tr?.keyName) },
    voice: { label: `${L[plan.voiceProvider] || plan.voiceProvider}${modelLabel ? ` · ${modelLabel}` : ""}`, api: Boolean(vp?.keyName) && !vp.keyOptional?.(s) },
    lipsync: plan.lipsync === "none" ? null : plan.lipsync === "wav2lip" ? { label: "Wav2Lip", api: false } : { label: L[plan.lipsyncProvider] || plan.lipsyncProvider, api: true },
  }).forEach((l) => say.plain(l));
}

/** The main-menu entry. */
export async function autopilot() {
  for (;;) {
    const s = getSettings();
    const plan = s.autoPlan;
    const L = labels();
    const c = await askMenu("Do it all automatically", [
      ...(plan ? [{ name: `Run now — ${describePlan(plan, L)}`, value: "run" }] : []),
      { name: plan ? "Change the saved set-up" : "Set it up (once) — then it needs only the video", value: "setup" },
      { name: "Check everything (live) without running", value: "check" },
      { name: "← Back", value: "back" },
    ]);
    if (c === "back") return;
    if (c === "setup") { await setUp(); continue; }
    if (c === "check") {
      const res = await collectReadiness(plan ? settingsForPlan(s, plan) : s);
      res.rows.forEach((r) => rowLines(r).forEach((l) => say.plain(l)));
      const f = readinessFinal(res);
      const p = plan ? planProblems(plan, res) : [];
      say.final({ ok: f.ok && !p.length, text: p.length ? `Not ready for the saved set-up: ${p.join("; ")}.` : f.text });
      continue;
    }
    const file = await askFile("Video or audio path? (drag the file here, empty = back):", { extensions: config.audio.extensions });
    if (!file) continue;
    printMap(file, plan, s, L);
    if (!(await askConfirm("Start? It runs by itself from here — transcribe, translate, Urdu voice, dub" + (plan.lipsync !== "none" ? ", lip-sync" : "") + ". Nothing already made is replaced.", true))) continue;
    await runPlan({ file, plan, say, deps: realDeps() });
  }
}
