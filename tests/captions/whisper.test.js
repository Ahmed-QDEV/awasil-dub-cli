// The transcription service of Video editing: it finds whisper-ctranslate2 the same way steps 1–3 do, passes the tool-wide model, and reads the word times.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { transcribeVideo, parseWhisperOutput, transcriptCacheKey, readTranscriptCache, writeTranscriptCache } from "../../src/captions/services/whisperService.js";

const tmpDir = () => fs.mkdtemp(path.join(os.tmpdir(), "whisper-"));
const RAW = { language: "ur", segments: [{ words: [{ word: " ایک", start: 0.1234, end: 0.5 }, { word: "  ", start: 0.5, end: 0.6 }, { word: "دو", start: 0.6, end: 1 }] }] };

test("the engine is located like in steps 1–3 (module mode keeps its prefix), and the model and device are passed on", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "talk.mp4");
  await fs.writeFile(video, "x");
  const calls = [];
  const run = async (cmd, args) => {
    calls.push([cmd, args]);
    await fs.writeFile(path.join(dir, "talk.json"), JSON.stringify(RAW));
  };
  const r = await transcribeVideo({ videoPath: video, workDir: dir, language: "ur", model: "large-v3", device: "cpu" }, { run, locate: () => ({ found: true, command: "py", prefixArgs: ["-m", "whisper_ctranslate2"] }) });
  assert.deepEqual(r.words, [{ word: "ایک", start: 0.123, end: 0.5 }, { word: "دو", start: 0.6, end: 1 }]);
  assert.equal(r.detectedLanguage, "ur");
  const [cmd, args] = calls[0];
  assert.equal(cmd, "py");
  assert.deepEqual(args.slice(0, 3), ["-m", "whisper_ctranslate2", video]);
  assert.deepEqual(args.slice(args.indexOf("--model"), args.indexOf("--model") + 4), ["--model", "large-v3", "--device", "cpu"]);
  assert.ok(args.includes("--language") && args[args.indexOf("--language") + 1] === "ur");
  assert.deepEqual(args.slice(args.indexOf("--word_timestamps"), args.indexOf("--word_timestamps") + 2), ["--word_timestamps", "True"]);
});

test("language 'auto' lets Whisper detect it; a command given explicitly is used as it is, without looking for one", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "a.mp4");
  await fs.writeFile(video, "x");
  const calls = [];
  const run = async (cmd, args) => { calls.push([cmd, args]); await fs.writeFile(path.join(dir, "a.json"), JSON.stringify(RAW)); };
  await transcribeVideo({ videoPath: video, workDir: dir, language: "auto", model: "medium", device: "cpu", command: "my-whisper" }, { run, locate: () => assert.fail("must not look for the engine") });
  assert.equal(calls[0][0], "my-whisper");
  assert.ok(!calls[0][1].includes("--language"));
});

test("no engine → an error that the wizard turns into the install hint; no words → a clear error", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "b.mp4");
  await fs.writeFile(video, "x");
  await assert.rejects(transcribeVideo({ videoPath: video, workDir: dir, language: "ar", model: "m", device: "cpu" }, { run: async () => {}, locate: () => ({ found: false }) }), /not found/);
  const run = async () => fs.writeFile(path.join(dir, "b.json"), JSON.stringify({ segments: [] }));
  await assert.rejects(transcribeVideo({ videoPath: video, workDir: dir, language: "ar", model: "m", device: "cpu", command: "w" }, { run }), /no word timestamps/);
});

test("test mode returns sample words and runs nothing; the cache key changes with the file, the language and the model", async () => {
  const dir = await tmpDir();
  const r = await transcribeVideo({ videoPath: "none.mp4", workDir: dir, language: "ar", model: "m", device: "cpu" }, { run: () => assert.fail("no run"), dryRun: true });
  assert.ok(r.words.length > 10 && r.words.every((w) => w.end > w.start));
  const video = path.join(dir, "c.mp4");
  await fs.writeFile(video, "x");
  const k1 = await transcriptCacheKey(video, { language: "ar", model: "m" });
  assert.notEqual(k1, await transcriptCacheKey(video, { language: "ur", model: "m" }));
  assert.notEqual(k1, await transcriptCacheKey(video, { language: "ar", model: "n" }));
  assert.equal(await readTranscriptCache(dir, k1), null);
  await writeTranscriptCache(dir, k1, { words: r.words });
  assert.equal((await readTranscriptCache(dir, k1)).words.length, r.words.length);
  assert.deepEqual(parseWhisperOutput({}), []);
});
