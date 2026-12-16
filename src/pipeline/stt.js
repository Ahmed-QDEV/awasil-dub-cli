// stt.js — runs whisper-ctranslate2 over many short chunk files per launch (the model loads once
// per batch, not once per chunk) and parses its JSON output.
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import config from "../config.js";
import { AppError } from "../utils/AppError.js";
import { resolveWhisperInvocation } from "../utils/whisperLocator.js";

// An older whisper-ctranslate2 may lack a flag; passing it would make the whole step fail. We read `--help` once and
// leave out any optional flag that is not listed (the caller is told which ones, to warn the user).
let helpCache = null;
export const skippedFlags = new Set();
export function resetHelpCache() { helpCache = null; skippedFlags.clear(); }
function helpText(res) {
  const key = `${res.command} ${(res.prefixArgs || []).join(" ")}`;
  if (helpCache?.key === key) return helpCache.text;
  let text = "";
  try {
    const r = spawnSync(res.command, [...(res.prefixArgs || []), "--help"], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    text = `${r.stdout || ""}\n${r.stderr || ""}`;
  } catch { /* unknown → assume supported */ }
  helpCache = { key, text: text.trim() ? text : null };
  return helpCache.text;
}
function optionalArgs(res, pairs) {
  const help = helpText(res);
  const out = [];
  for (let i = 0; i < pairs.length; i += 2) {
    if (help === null || help.includes(pairs[i])) out.push(pairs[i], pairs[i + 1]);
    else skippedFlags.add(pairs[i]);
  }
  return out;
}

/**
 * Batch v0.9.0: the engine prints "Detected language 'en' with probability 1.000000" — shown to the user as a percentage ("… probability 100%").
 * DISPLAY ONLY: logs/ keeps the raw line. Below 1 % → "<1%". A number above 1 is not a probability → left alone.
 */
export function humanizeEngineLine(line) {
  return String(line).replace(/probability\s+(\d+(?:\.\d+)?)/gi, (m, n) => {
    const v = Number(n);
    if (!(v >= 0 && v <= 1)) return m;
    const pct = Math.round(v * 100);
    return `probability ${v > 0 && pct < 1 ? "<1%" : `${pct}%`}`;
  });
}

/** Extra engine flags for one language pass: the vocabulary hint (English pass only). Word timestamps are asked for only by the repair step. */
export function mainPassArgs(code, settings) {
  const args = [];
  if (code === "en" && String(settings.vocabulary || "").trim()) args.push("--initial_prompt", settings.vocabulary.trim());
  return args;
}

export function parseWhisperJson(obj) {
  const segments = (obj?.segments || [])
    .map((s) => ({
      start: Number(s.start) || 0,
      end: Number(s.end) || 0,
      text: String(s.text || "").trim(),
      avgLogprob: typeof s.avg_logprob === "number" ? s.avg_logprob : null,
      noSpeech: typeof s.no_speech_prob === "number" ? s.no_speech_prob : null,
    }))
    .filter((s) => s.text);
  const words = (obj?.segments || []).flatMap((s) =>
    (s.words || []).map((w) => ({ word: String(w.word || "").trim(), start: Number(w.start) || 0, end: Number(w.end) || 0, prob: typeof w.probability === "number" ? w.probability : null }))
  ).filter((w) => w.word);
  const scored = segments.filter((s) => s.avgLogprob !== null);
  const avgLogprob = scored.length ? scored.reduce((a, s) => a + s.avgLogprob, 0) / scored.length : null;
  return { language: obj?.language || null, text: segments.map((s) => s.text).join(" ").trim(), segments, words, avgLogprob };
}

/**
 * v1.3.0: automatic resume. A chunk whose JSON the engine already wrote (and that can be read) is finished: it is not transcribed again.
 * @param {string} outDir
 * @param {string[]} files bare names of the chunk files
 * @returns {{done:Map<string, ReturnType<typeof parseWhisperJson>>, todo:string[]}} `done` is keyed by the file name without extension
 */
export function splitFinished(outDir, files, { readFile = (p) => readFileSync(p, "utf8") } = {}) {
  const done = new Map();
  const todo = [];
  for (const name of files) {
    const key = path.parse(name).name;
    try {
      done.set(key, parseWhisperJson(JSON.parse(readFile(path.join(outDir, `${key}.json`)))));
    } catch {
      todo.push(name); // not written yet, or cut off in the middle of writing
    }
  }
  return { done, todo };
}

/**
 * @param {{files:string[], dir:string, outDir:string, model:string, language:string|null,
 *          durations?:Map<string,number>, onProgress?:(doneSec:number,totalSec:number)=>void,
 *          onLine?:(s:string)=>void, log?:(s:string)=>void}} p  files are bare names inside `dir`
 * Batch v0.9.0: with `durations` (file stem → seconds) + `onProgress`, progress is the seconds of the files whose JSON the engine has finished writing,
 * checked once a second (the timer is unref'd and always stopped in `finally`).
 * @returns {Promise<Map<string, ReturnType<typeof parseWhisperJson>>>} key = file name without extension
 */
export async function transcribeFiles({ files: allFiles, dir, outDir, model, language, extraArgs = [], durations = null, onProgress = null, onLine, log = () => {}, skipDone = false }) {
  const resolution = resolveWhisperInvocation();
  if (!resolution.found) {
    throw new AppError("The transcription engine was not found. Install it with:  pip install -U whisper-ctranslate2", "WHISPER_NOT_FOUND");
  }
  await fs.mkdir(outDir, { recursive: true });
  const results = new Map();
  // v1.3.0: resuming an interrupted run — the finished chunks are taken from their JSON, only the rest is transcribed
  let files = allFiles;
  if (skipDone) {
    const sp = splitFinished(outDir, allFiles);
    for (const [k, v] of sp.done) results.set(k, v);
    files = sp.todo;
    if (sp.done.size) log(`Resuming: ${sp.done.size} of ${allFiles.length} chunk(s) were already transcribed.`);
  }
  const batches = [];
  for (let i = 0; i < files.length; i += config.whisper.batchSize) batches.push(files.slice(i, i + config.whisper.batchSize));

  const stemOf = (name) => path.parse(name).name;
  const totalSec = durations ? files.reduce((a, f) => a + (durations.get(stemOf(f)) || 0), 0) : 0;
  let doneBefore = 0; // seconds of the batches that are completely finished

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    const args = [
      ...resolution.prefixArgs,
      ...batch,
      "--model", model,
      ...(language ? ["--language", language] : []),
      "--output_format", "json",
      "--output_dir", outDir,
      "--verbose", "True",
      ...optionalArgs(resolution, ["--condition_on_previous_text", "False", ...extraArgs]),
    ];
    onLine?.(`batch ${b + 1}/${batches.length} · loading model ${model} …`); // Batch v0.9.0: the animation shows from the very start (the model load comes first)
    log(`Running (${b + 1}/${batches.length}): ${resolution.command} ${args.slice(0, 3).join(" ")} … (${batch.length} files)`);
    const tick = () => {
      if (!durations || !onProgress) return;
      let sec = doneBefore;
      for (const name of batch) if (existsSync(path.join(outDir, `${stemOf(name)}.json`))) sec += durations.get(stemOf(name)) || 0;
      onProgress(sec, totalSec);
    };
    const timer = durations && onProgress ? setInterval(tick, config.whisper.progressMs) : null;
    timer?.unref?.();
    try {
      await new Promise((resolve, reject) => {
        const child = spawn(resolution.command, args, {
          cwd: dir,
          windowsHide: true,
          env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
        });
        let tail = "";
        const onData = (c) => {
          for (const raw of c.toString("utf8").split(/\r?\n/)) {
            const line = raw.trim();
            if (!line) continue;
            log(`[whisper] ${line}`);
            onLine?.(`batch ${b + 1}/${batches.length} · ${humanizeEngineLine(line)}`); // Batch v0.9.0: percentages on screen, the raw line stays in the log above
          }
        };
        child.stdout.on("data", onData);
        child.stderr.on("data", (c) => {
          tail = (tail + c.toString("utf8")).slice(-1500);
          onData(c);
        });
        child.on("error", (e) => reject(new AppError(`Failed to launch the transcription engine: ${e.message}`, "WHISPER_SPAWN_ERROR")));
        child.on("close", (code) =>
          code === 0 ? resolve() : reject(new AppError(`whisper-ctranslate2 exited with code ${code}.\n${tail.slice(-700)}`, "WHISPER_EXECUTION_FAILED"))
        );
      });
      await new Promise((r) => setTimeout(r, config.whisper.outputGraceMs));
    } finally {
      if (timer) clearInterval(timer);
    }
    doneBefore += batch.reduce((a, name) => a + (durations?.get(stemOf(name)) || 0), 0);
    if (durations && onProgress) onProgress(doneBefore, totalSec);
    for (const name of batch) {
      const key = path.parse(name).name;
      try {
        results.set(key, parseWhisperJson(JSON.parse(await fs.readFile(path.join(outDir, `${key}.json`), "utf8"))));
      } catch {
        results.set(key, parseWhisperJson({})); // silent / unreadable chunk → empty
      }
    }
  }
  return results;
}
