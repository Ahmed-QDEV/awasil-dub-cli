// autopilotCore.js — v1.3.0: the logic of the automatic mode (main menu, fifth entry), without any screen code so it can be tested with stubs.
//
// The mode is SET UP ONCE (a plan: which translation service, which voice service, which lip-sync) and then RUN with only a video path.
// It runs unattended ONLY when everything it needs is ready: every API service answered a live check (readiness.js), every local model is on this computer
// (missing Whisper / Ollama models are downloaded first). It never confirms a destructive action by itself and never replaces a result (safeNames.js).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import config from "../config.js";
import { resolveWhisperInvocation } from "../utils/whisperLocator.js";
import { rowLines, readinessFinal } from "../pipeline/readiness.js";

/** Settings as the readiness check must see them for THIS plan (the providers the plan names, not whatever is saved elsewhere). Pure. */
export const settingsForPlan = (s, plan) => ({ ...s, translateProvider: plan.translateProvider, ttsProvider: plan.voiceProvider });

/** One line that says what a saved plan does. Pure. */
export function describePlan(plan, labels = {}) {
  if (!plan) return "not set up yet";
  const L = (id) => labels[id] || id;
  const lip = plan.lipsync === "wav2lip" ? "lip-sync with Wav2Lip on this computer" : plan.lipsync === "service" ? `lip-sync with ${L(plan.lipsyncProvider)}` : "no lip-sync";
  return `translate with ${L(plan.translateProvider)} · voice from ${L(plan.voiceProvider)} · ${lip}`;
}

/**
 * v1.5.4: the map shown right before the last confirmation: every step in the order it runs, with a short label, and a key icon next to every step that is sent to an online
 * service (an API). Plain text so the terminal and the web page show the same. Pure.
 * @param {{fileName:string, from?:string, to?:string, translate:{label:string, api:boolean}, voice:{label:string, api:boolean}, lipsync?:{label:string, api:boolean}|null}} m
 * @returns {string[]}
 */
export function planMap(m) {
  const key = "🔑";
  const where = (x) => (x.api ? `${key} ${x.label}` : `${x.label} · this computer`);
  const steps = [
    ["Transcribe", "Whisper · this computer"],
    ["Review", "accepted as it is"],
    ["Translate", where(m.translate)],
    ["Voice", where(m.voice)],
    ["Dub", "mix + video · this computer"],
    ...(m.lipsync ? [["Lip-sync", where(m.lipsync)]] : []),
  ];
  const w = Math.max(...steps.map(([n]) => n.length));
  const lines = [`THE PLAN — ${m.fileName}${m.from && m.to ? `  (${m.from} → ${m.to})` : ""}`, ""];
  steps.forEach(([name, what], i) => {
    lines.push(`  ● ${i + 1} ${name.padEnd(w)}  ${what}`);
    lines.push(i < steps.length - 1 ? "  │" : "  ▼");
  });
  lines.push("  ■ Result  the job's output folder", "", `  ${key} = sent to an online service (it needs your key)`);
  return lines;
}

/** A plan from the person's choices. Pure. */
export function makePlan({ translateProvider, voiceProvider, lipsync = "none", lipsyncProvider = null }) {
  return { translateProvider, voiceProvider, lipsync, lipsyncProvider: lipsync === "service" ? lipsyncProvider : null };
}

/** Problems of a plan against a readiness result ([] = the plan can run). Pure. */
export function planProblems(plan, res) {
  const out = [];
  if (!plan) return ["The automatic mode is not set up yet."];
  if (!res.translate) out.push("the translation service is not ready");
  if (!res.voice) out.push("the voice service is not ready");
  if (plan.lipsync === "wav2lip" && !res.lipsync.some((l) => l.engine === "wav2lip")) out.push("Wav2Lip is not ready");
  if (plan.lipsync === "service" && !res.lipsync.some((l) => l.engine === "service" && l.providerId === plan.lipsyncProvider)) out.push("the lip-sync service is not ready");
  return out;
}

/** The lip-sync choices a person may pick at set-up time, from a readiness result. Pure. */
export function lipsyncChoices(res) {
  return [{ label: "No lip-sync (the dub only)", plan: { lipsync: "none" } }, ...res.lipsync.map((l) => ({ label: l.label, plan: l.engine === "wav2lip" ? { lipsync: "wav2lip" } : { lipsync: "service", lipsyncProvider: l.providerId } }))];
}

/** Downloads a Whisper model by transcribing one second of silence with it (the engine fetches the model the first time it is used). */
export function downloadWhisperModel(model, { run = spawnSync, resolve = resolveWhisperInvocation, ffmpegBin = config.audio.ffmpegBin, tmp = os.tmpdir() } = {}) {
  const inv = resolve();
  if (!inv.found) return { ok: false, reason: "the transcription engine is not installed" };
  const dir = fs.mkdtempSync(path.join(tmp, "awasil-model-"));
  try {
    const wav = path.join(dir, "silence.wav");
    const mk = run(ffmpegBin, ["-y", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "1", wav], { encoding: "utf8" });
    if (mk.error || mk.status) return { ok: false, reason: "could not make the test sound" };
    const r = run(inv.command, [...inv.prefixArgs, wav, "--model", model, "--output_dir", dir, "--output_format", "json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.error || r.status) return { ok: false, reason: String(r.error?.message || r.stderr || "the model could not be downloaded").trim().slice(-160) };
    return { ok: true };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true }); // only the temporary folder made above
  }
}

/** Downloads every local model the readiness rows mark "todo". @returns {{ok:boolean, failed:string[]}} */
export function fetchModels(res, { say, whisper = downloadWhisperModel, run = spawnSync } = {}) {
  const failed = [];
  for (const r of res.rows.filter((x) => x.status === "todo" && x.auto)) {
    say.info(`Downloading: ${r.text.replace(/ is not downloaded yet\.?$/, "")} — this can take a while …`);
    let out = { ok: false, reason: "unknown kind" };
    if (r.auto.kind === "whisper") out = whisper(r.auto.model);
    else if (r.auto.kind === "ollama-pull") {
      const p = run("ollama", ["pull", r.auto.model], { encoding: "utf8" });
      out = p.error || p.status ? { ok: false, reason: String(p.error?.message || p.stderr || "ollama pull failed").trim().slice(-160) } : { ok: true };
    }
    if (out.ok) say.ok(`Downloaded: ${r.id}`);
    else { say.warn(`Could not download ${r.id}: ${out.reason}`); failed.push(r.id); }
  }
  return { ok: failed.length === 0, failed };
}

/**
 * Checks, then runs the whole chain for one video. Every stage comes from `deps` (the real ones are wired in autopilot.js; tests pass stubs).
 * Ends with ONE ✔/⚠ line. Never throws.
 * @returns {Promise<{ok:boolean, text:string, job?:object, uncertain?:number}>}
 */
export async function runPlan({ file, plan, say, deps }) {
  const finish = (ok, text, extra = {}) => { say.final({ ok, text }); return { ok, text, ...extra }; };
  try {
    const s = settingsForPlan(deps.getSettings(), plan);
    // 1 — is everything ready? (live checks) · missing local models are downloaded first
    say.info("Checking everything the automatic mode needs (live) …");
    let res = await deps.collect(s);
    if (res.rows.some((r) => r.status === "todo")) {
      const got = deps.fetchModels(res);
      if (!got.ok) return finish(false, `Not started: ${got.failed.length} model(s) could not be downloaded (see above). Nothing was changed.`);
      res = await deps.collect(s);
    }
    res.rows.filter((r) => r.group !== "lipsync" || r.status === "ok" || r.status === "bad").forEach((r) => rowLines(r).forEach((l) => say.plain(l)));
    const problems = planProblems(plan, res);
    if (!res.ready || problems.length) {
      const f = readinessFinal(res);
      return finish(false, problems.length ? `Not started: ${problems.join("; ")} — fix the ⚠ lines above, then run it again. Nothing was changed.` : f.text);
    }
    say.ok("Everything is ready. The automatic mode now runs on its own — you can leave it.");

    // 2 — transcribe (continues an interrupted run of the same file by itself)
    const job = await deps.step1({ file });
    if (!job) return finish(false, "Stopped in step 1: the video could not be transcribed (see above). Nothing was lost; run it again to continue.");

    // 3 — review (accepted as it is) + translation
    const rv = await deps.autoReview(job, { providerId: plan.translateProvider });
    if (!rv.ok) return finish(false, `Stopped in step 2: ${rv.reason}.`, { job });

    // 4 — the Urdu audio and the dub
    await deps.step3(job, { voiceSource: "api", providerId: plan.voiceProvider });
    if (job.status !== "dubbed") return finish(false, "Stopped in step 3: the dub was not finished (see above). The finished parts are kept; run it again to continue.", { job, uncertain: rv.uncertain });
    const dub = deps.dubFile ? deps.dubFile(job) : `${job.dubBase}.mp4`;

    // 5 — lip-sync (optional)
    let lipText = "";
    if (plan.lipsync !== "none") {
      const lp = await deps.lipSync(job, plan.lipsync === "service" ? { engine: "service", providerId: plan.lipsyncProvider } : { engine: "wav2lip" });
      if (!lp.ok) return finish(false, `The dub is ready (${dub}) but the lip-sync stopped: ${lp.reason || "see above"}.`, { job, uncertain: rv.uncertain });
      lipText = ` · lip-sync: ${lp.file || "done"}`;
    }
    const unsure = rv.uncertain ? ` · ${rv.uncertain} line(s) marked "?" were not reviewed by a person` : "";
    return finish(true, `Done — ${dub} is in the job's output folder${lipText}${unsure}.`, { job, uncertain: rv.uncertain });
  } catch (e) {
    return finish(false, `The automatic mode stopped: ${String(e.message).slice(0, 160)}. Nothing was deleted.`);
  }
}
