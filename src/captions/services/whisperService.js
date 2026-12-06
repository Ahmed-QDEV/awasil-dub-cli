import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { round3 } from "../utils/helpers.js";
import { resolveWhisperInvocation } from "../../utils/whisperLocator.js";

/** Turns the JSON written by whisper-ctranslate2 into one flat list of words. */
export function parseWhisperOutput(raw) {
  const words = [];
  for (const segment of raw.segments ?? []) {
    for (const w of segment.words ?? []) {
      const word = String(w.word ?? "").trim();
      if (!word) continue;
      words.push({ word, start: round3(w.start), end: round3(w.end) });
    }
  }
  return words;
}

function mockWords() {
  const sample =
    "مرحبا بكم في هذه المحاضرة اليوم سنتحدث عن أهم نقطة غيرت حياتي وهي أن النجاح ليس صدفة بل نتيجة عمل متواصل وصبر طويل وإيمان بالهدف".split(" ");
  let t = 0.3;
  return sample.map((word) => {
    const w = { word, start: round3(t), end: round3(t + 0.4) };
    t += 0.5;
    return w;
  });
}

/** Cache key: the same video + language + model = the same transcript. */
export async function transcriptCacheKey(videoPath, { language, model }) {
  const st = await fs.stat(videoPath);
  return crypto
    .createHash("sha1")
    .update(`${path.resolve(videoPath)}|${st.size}|${st.mtimeMs}|${language}|${model}`)
    .digest("hex")
    .slice(0, 16);
}

export async function readTranscriptCache(workDir, key) {
  try {
    const data = JSON.parse(await fs.readFile(path.join(workDir, `transcript-${key}.json`), "utf8"));
    return Array.isArray(data.words) && data.words.length ? data : null;
  } catch {
    return null;
  }
}

export async function writeTranscriptCache(workDir, key, data) {
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(path.join(workDir, `transcript-${key}.json`), JSON.stringify(data), "utf8");
}

/**
 * Runs whisper-ctranslate2 and returns the words with their times. language = "auto" lets Whisper detect it.
 * v0.15.0: command "" (the default) = find it the same way steps 1–3 do (the direct command, else `python -m whisper_ctranslate2`).
 */
export async function transcribeVideo(
  { videoPath, workDir, language, model, device, command = "" },
  { run, dryRun = false, locate = resolveWhisperInvocation }
) {
  await fs.mkdir(workDir, { recursive: true });
  if (dryRun) return { words: mockWords() };

  let prefix = [];
  if (!command) {
    const found = locate();
    if (!found.found) throw new Error("whisper-ctranslate2 not found");
    command = found.command;
    prefix = found.prefixArgs ?? [];
  }

  const args = [videoPath, "--model", model, "--device", device];
  if (language && language !== "auto") args.push("--language", language);
  args.push(
    "--word_timestamps", "True",
    "--output_format", "json",
    "--output_dir", workDir,
    "--verbose", "False"
  );
  await run(command, [...prefix, ...args]);

  const jsonPath = path.join(workDir, path.basename(videoPath, path.extname(videoPath)) + ".json");
  const raw = JSON.parse(await fs.readFile(jsonPath, "utf8"));
  const words = parseWhisperOutput(raw);
  if (!words.length) throw new Error("Whisper returned no word timestamps (is the video silent?)");
  return { words, detectedLanguage: raw.language };
}
