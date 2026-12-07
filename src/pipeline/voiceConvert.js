// Batch v0.10.0: new. (v1.0.0: two engines — Seed-VC and MeanVC2; the folder, manifest and rules are the same for both.)
// voiceConvert.js — Seed-VC / MeanVC2: the Urdu speech of every sentence → the speaker's voice (timbre). Local, one sentence at a time.
//   tts/u0001.mp3  →  tts/_vc/u0001.wav        (the original file is NEVER touched, so "Not now" / "Never" always works)
// Rules: length stays 1.0 (the timing is the schedule's job); a failed sentence keeps its original voice; results are resumable:
// tts/_vc/_manifest.json stores a FINGERPRINT per sentence (source audio content + reference content + settings) — if any of them changes,
// the old result moves to tts/_vc/_stale/ and the sentence is converted again.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ffmpeg, probeDuration, run as spawnRun } from "../utils/ffmpeg.js";
import { AppError } from "../utils/AppError.js";
import { AUDIO_EXTS } from "./ttsExport.js";
import { entryScript } from "./seedVcSetup.js";
import { voiceFile } from "./voiceLibrary.js";

export const VC_PARAMS = { steps: 25, cfg: 0.7, length: 1.0 }; // the project's own defaults; steps comes from the setting `vcSteps`
/** v1.0.0: the voice-copy engines. `seedvc` is the default and behaves exactly as before. */
export const ENGINES = {
  seedvc: { label: "Seed-VC" },
  meanvc2: { label: "MeanVC2" },
};
export const engineOf = (settings) => (ENGINES[settings.voiceEngine] ? settings.voiceEngine : "seedvc");
const sha = (buf) => crypto.createHash("sha1").update(buf).digest("hex").slice(0, 16);
const fileSha = (f) => sha(fs.readFileSync(f));

export const vcDirOf = (ttsDir) => path.join(ttsDir, "_vc");

const num = (n) => (Number.isInteger(Number(n)) ? Number(n).toFixed(1) : String(n)); // 1 → "1.0", as in the project's own examples

/** The exact command for ONE sentence. Pure (tests check spaces and Arabic in paths). Arguments are passed as an array — no shell, no quoting problems. */
export function buildCommand({ python, dir, source, ref, outDir, params = VC_PARAMS, device = "cuda" }) {
  const args = [...python.args, entryScript(dir), "--source", source, "--target", ref, "--output", outDir,
    "--diffusion-steps", String(params.steps), "--length-adjust", num(params.length), "--inference-cfg-rate", num(params.cfg)];
  if (device === "cpu") args.push("--fp16", "False"); // half precision is for GPUs
  return { cmd: python.cmd, args, cwd: dir };
}

/** v1.0.0: the exact command for ONE sentence with MeanVC2 (audio.cpp's audiocpp_cli, as in the project's guide). Pure; arguments are an array — no shell. */
export function buildMeanVcCommand({ exe, model, backend = "cpu", source, ref, out }) {
  return { cmd: exe, args: ["--task", "vc", "--family", "meanvc2", "--model", model, "--backend", backend, "--audio", source, "--voice-ref", ref, "--out", out], cwd: path.dirname(exe) };
}

/** What a result depends on. Same source audio + same reference + same settings (+ the engine and its model, when it is not Seed-VC) = same fingerprint.
 *  A result made by Seed-VC keeps its old fingerprint, so nothing converted before v1.0.0 is redone. */
export function fingerprint({ sourceFile, refFile, params = VC_PARAMS }) {
  const other = params.engine && params.engine !== "seedvc" ? `|${params.engine}|${params.model || ""}|${params.backend || ""}` : "";
  return sha(`${fileSha(sourceFile)}|${fileSha(refFile)}|${params.steps}|${params.cfg}|${params.length}${other}`);
}

export function readManifest(vcDir) {
  try { return JSON.parse(fs.readFileSync(path.join(vcDir, "_manifest.json"), "utf8")); } catch { return {}; }
}
function writeManifest(vcDir, m) {
  fs.mkdirSync(vcDir, { recursive: true });
  fs.writeFileSync(path.join(vcDir, "_manifest.json"), JSON.stringify(m, null, 2));
}

/** id → converted wav, for every sentence whose result is still valid. Anything else keeps its original file. */
export function applyConverted(found, ttsDir, refFile, params = VC_PARAMS) {
  const vcDir = vcDirOf(ttsDir);
  const man = readManifest(vcDir);
  const out = new Map(found);
  const used = [];
  for (const [id, src] of found) {
    const f = path.join(vcDir, `${id}.wav`);
    if (!man[id] || !fs.existsSync(f)) continue;
    try { if (man[id].fp === fingerprint({ sourceFile: src, refFile, params })) { out.set(id, f); used.push(id); } } catch { /* unreadable → original */ }
  }
  return { files: out, used };
}

const tail = (s, n = 6) => String(s || "").trim().split(/\r?\n/).slice(-n).join("\n");
/** What to show when a voice-copy program fails: the end of its own messages (stderr, then stdout), and where the whole log was saved; nothing printed → a hint instead of an empty line. Pure. */
export function failureText(label, id, r, logFile = "") {
  const msg = tail(r.stderr, 10) || tail(r.stdout, 10);
  const body = msg || "(the program printed nothing before it stopped — often it was killed for lack of memory, or Windows stopped it)";
  return `${label} failed for ${id} (exit ${r.code}):\n${body}${logFile ? `\nFull log: ${logFile}` : ""}`;
}
const newestAudio = (dir) => { // the largest audio file under dir
  const all = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (AUDIO_EXTS.includes(path.extname(p).toLowerCase())) all.push({ p, size: fs.statSync(p).size }); } };
  if (fs.existsSync(dir)) walk(dir);
  return all.sort((a, b) => b.size - a.size)[0]?.p || null; // Seed-VC's output name is not documented → the audio file it wrote
};

/**
 * Converts ONE sentence → tts/_vc/<id>.wav. Throws AppError (VC_FAILED / VC_NO_OUTPUT / VC_SILENT) on any problem; the caller keeps the original.
 * ctx = engine ("seedvc" | "meanvc2"), refFile, params, run  (run(cmd, args, opts) → {code, stdout, stderr}; injectable for tests)
 *       seedvc: python, dir, device · meanvc2: exe, model, backend
 */
export async function convertOne({ id, source, ttsDir, ctx }) {
  const vcDir = vcDirOf(ttsDir);
  const tmp = path.join(vcDir, "_tmp", id);
  const meanvc = ctx.engine === "meanvc2";
  const label = ENGINES[meanvc ? "meanvc2" : "seedvc"].label;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, "out"), { recursive: true });
  try {
    const src = path.join(tmp, "in.wav"); // a plain mono wav: the engine reads it whatever the original format was
    // MeanVC2 works at 16 kHz (the model's own rate), so both recordings are handed over at 16 kHz mono; Seed-VC resamples by itself
    await ffmpeg(["-i", source, "-ac", "1", ...(meanvc ? ["-ar", "16000"] : []), "-c:a", "pcm_s16le", src]);
    let c;
    let result = null;
    if (meanvc) {
      const ref = path.join(tmp, "ref.wav");
      await ffmpeg(["-i", ctx.refFile, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", ref]);
      result = path.join(tmp, "out", "converted.wav");
      c = buildMeanVcCommand({ exe: ctx.exe, model: ctx.model, backend: ctx.backend, source: src, ref, out: result });
    } else {
      c = buildCommand({ python: ctx.python, dir: ctx.dir, source: src, ref: ctx.refFile, outDir: path.join(tmp, "out"), params: ctx.params, device: ctx.device });
    }
    const env = { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" };
    let r;
    try { r = await (ctx.run || spawnRun)(c.cmd, c.args, { cwd: c.cwd, env }); } catch (e) { throw new AppError(`${label} could not be started for ${id}: ${e.message}`, "VC_FAILED"); }
    if (r.code !== 0) {
      let logFile = "";
      try { fs.mkdirSync(vcDir, { recursive: true }); logFile = path.join(vcDir, `_error_${id}.log`); fs.writeFileSync(logFile, `${[c.cmd, ...c.args].join(" ")}\n\n--- stderr ---\n${r.stderr || ""}\n--- stdout ---\n${r.stdout || ""}\n`, "utf8"); } catch { logFile = ""; }
      throw new AppError(failureText(label, id, r, logFile), "VC_FAILED");
    }
    const made = result && fs.existsSync(result) ? result : newestAudio(path.join(tmp, "out")); // Seed-VC's output name is not documented → the audio file it wrote
    if (!made) throw new AppError(`${label} finished but wrote no audio file for ${id}.`, "VC_NO_OUTPUT");
    fs.mkdirSync(vcDir, { recursive: true });
    const dest = path.join(vcDir, `${id}.wav`);
    await ffmpeg(["-i", made, "-ac", "1", "-c:a", "pcm_s16le", dest]);
    if ((await probeDuration(dest).catch(() => 0)) < 0.05) { fs.rmSync(dest, { force: true }); throw new AppError(`${label} wrote an empty file for ${id}.`, "VC_SILENT"); }
    return dest;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Moves results that no longer match (changed source / reference / settings) to _stale. Returns their ids. */
export function staleOutdated(found, ttsDir, refFile, params = VC_PARAMS) {
  const vcDir = vcDirOf(ttsDir);
  const man = readManifest(vcDir);
  const staled = [];
  for (const [id, src] of found) {
    const f = path.join(vcDir, `${id}.wav`);
    if (!fs.existsSync(f)) continue;
    let ok = false;
    try { ok = man[id]?.fp === fingerprint({ sourceFile: src, refFile, params }); } catch { /* unreadable */ }
    if (ok) continue;
    fs.mkdirSync(path.join(vcDir, "_stale"), { recursive: true });
    fs.renameSync(f, path.join(vcDir, "_stale", `${id}.wav`));
    delete man[id];
    staled.push(id);
  }
  writeManifest(vcDir, man);
  return staled;
}

/** Forgets converted results (the maintainer did not like the trial). */
export function discardConverted(ttsDir, ids) {
  const vcDir = vcDirOf(ttsDir);
  const man = readManifest(vcDir);
  for (const id of ids) { fs.rmSync(path.join(vcDir, `${id}.wav`), { force: true }); delete man[id]; }
  writeManifest(vcDir, man);
}

/**
 * Converts the given sentences (those not already valid). Sequential: the model needs the GPU's memory to itself.
 * A failed sentence is reported and left on its original voice; three failures in a row with no success stop the run (Seed-VC is not working).
 * @param ids   which sentences to try (others are skipped)
 * @param onProgress ({done,total,etaSec,id}) after each sentence
 * @returns {{converted:string[], failed:{id,error}[], skipped:string[], stopped:boolean}}
 */
export async function convertAll({ ids, found, ttsDir, ctx, onProgress = () => {}, clock = () => Date.now() / 1000, maxFailRun = 3 }) {
  const vcDir = vcDirOf(ttsDir);
  const man = readManifest(vcDir);
  const todo = [];
  const skipped = [];
  for (const id of ids) {
    const src = found.get(id);
    if (!src) continue;
    const f = path.join(vcDir, `${id}.wav`);
    if (man[id] && fs.existsSync(f) && man[id].fp === fingerprint({ sourceFile: src, refFile: ctx.refFile, params: ctx.params })) skipped.push(id);
    else todo.push(id);
  }
  const converted = [];
  const failed = [];
  let run = 0;
  let stopped = false;
  const t0 = clock();
  for (const [i, id] of todo.entries()) {
    // v1.0.0 (update): say that a sentence STARTED — on a CPU one sentence takes minutes, and without this the screen showed nothing until the first one ended
    onProgress({ done: i, total: todo.length, etaSec: i ? ((clock() - t0) / i) * (todo.length - i) : 0, id, starting: true });
    try {
      await convertOne({ id, source: found.get(id), ttsDir, ctx });
      man[id] = { fp: fingerprint({ sourceFile: found.get(id), refFile: ctx.refFile, params: ctx.params }) };
      writeManifest(vcDir, man); // saved after EACH sentence: an interruption loses at most one
      converted.push(id);
      run = 0;
    } catch (e) {
      failed.push({ id, error: e.message });
      if (++run >= maxFailRun && !converted.length) { stopped = true; break; }
    }
    const spent = clock() - t0;
    const left = todo.length - (i + 1);
    onProgress({ done: i + 1, total: todo.length, etaSec: left ? (spent / (i + 1)) * left : 0, id });
  }
  return { converted, failed, skipped, stopped };
}

/** Which recording to copy the voice from: the maintainer's own file wins, then the saved voice (v0.13.0), then a sample cut from this video.
 *  `profile` is the saved voice's name when one is used; `missingProfile` is set when a saved voice was asked for but is gone (the caller warns and cuts from the video). */
export function referencePath(settings, workDir, voicesDir = "") {
  const own = settings.voiceRefFile && String(settings.voiceRefFile).trim();
  if (own) return { file: path.resolve(own), own: true, profile: "" };
  const name = settings.voiceProfile && String(settings.voiceProfile).trim();
  if (name) {
    const f = voicesDir ? voiceFile(voicesDir, name) : null;
    if (f) return { file: f, own: true, profile: name };
    return { file: path.join(workDir, "voice_ref.wav"), own: false, profile: "", missingProfile: name };
  }
  return { file: path.join(workDir, "voice_ref.wav"), own: false, profile: "" };
}
