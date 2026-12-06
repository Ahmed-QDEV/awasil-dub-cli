// Step 1 end to end with a fake engine: a mixed line is only WARNED about (step 2 repairs it); the review file hides confident Arabic
// text; the vocabulary hint goes to the English pass only; no word timestamps are requested; unsupported flags are skipped.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-mix1-"));
process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.FAKE_CHUNK_TEXT = path.join(tmp, "text.json");
process.env.FAKE_ARGS_LOG = path.join(tmp, "args.log");

const source = path.join(tmp, "a.wav");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", source]);
// the first chunk comes back as English followed by an Arabic word (what Whisper does with a recitation inside a sentence)
fs.writeFileSync(process.env.FAKE_CHUNK_TEXT, JSON.stringify({ c0001: "Now look at the word الرحمن" }));

const { createJob } = await import("../src/jobs.js");
const { transcribeJob, mainPassArgs } = await import("../src/pipeline/transcribe.js");
const { renderReview } = await import("../src/pipeline/reviewFile.js");
const { default: config } = await import("../src/config.js");
const { resetCache } = await import("../src/utils/whisperLocator.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }

await test("pass arguments: only the vocabulary hint, only for English", () => {
  const s = { ...config.defaults, vocabulary: "ayah, ayat" };
  assert.deepEqual(mainPassArgs("en", s), ["--initial_prompt", "ayah, ayat"]);
  assert.deepEqual(mainPassArgs("ar", s), []);
  assert.deepEqual(mainPassArgs("en", { ...s, vocabulary: "  " }), []);
});

const run = () => transcribeJob({ job: createJob(source), settings: { ...config.defaults } });
const r1 = await run();
await test("a line holding English AND Arabic is split AUTOMATICALLY in step 1 (from its text and the pauses), both parts marked ?", () => {
  assert.deepEqual(r1.units.map((u) => u.lang), ["en", "ar", "ar", "en"]);
  assert.deepEqual(r1.units.map((u) => u.uncertain), [true, true, false, false]);
  assert.equal(r1.units[0].text, "Now look at the word"); assert.equal(r1.units[1].text, "الرحمن");
  assert.equal(r1.units[0].end, r1.units[1].start); // the stretches tile the original line
  assert.ok(r1.warnings.some((w) => /split automatically/.test(w)));
  assert.equal(r1.stats.fixedMixed, 1);
});
await test("the review file shows the split lines, and hides the text of confident Arabic", () => {
  const txt = renderReview(r1.units, { source: "a.wav", duration: 9 });
  assert.match(txt, /\] EN\?\s*\| Now look at the word\n/);
  assert.match(txt, /\] AR\?\s*\| …/);   // v1.0.0: even a doubtful line shows no Arabic letters — only the "?" tells you to listen
  assert.match(txt, /\] AR\s*\| …/);            // confident → hidden
});
await test("vocabulary hint reached the English pass only; no word timestamps were requested", () => {
  const calls = fs.readFileSync(process.env.FAKE_ARGS_LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const lang = (a) => a[a.indexOf("--language") + 1];
  const forced = calls.filter((a) => a.includes("--language"));
  assert.ok(forced.filter((a) => lang(a) === "en").every((a) => a.includes("--initial_prompt")));
  assert.ok(forced.filter((a) => lang(a) === "ar").every((a) => !a.includes("--initial_prompt")));
  assert.ok(calls.every((a) => !a.includes("--word_timestamps")), "step 1 must not ask for word timestamps");
  assert.ok(calls.filter((a) => !a.includes("--language")).every((a) => !a.includes("--initial_prompt")));
});

console.log("older engine without the optional flags");
process.env.FAKE_HELP_MINIMAL = "1";
resetCache();
const r2 = await run();
await test("flags the engine lacks are skipped (not passed), with a warning; nothing crashes", () => {
  assert.ok(r2.warnings.some((w) => /does not support --initial_prompt/.test(w)));
  const last = fs.readFileSync(process.env.FAKE_ARGS_LOG, "utf8").trim().split("\n").slice(-3).map((l) => JSON.parse(l));
  assert.ok(last.every((a) => !a.includes("--initial_prompt") && !a.includes("--condition_on_previous_text")));
  assert.deepEqual(r2.units.map((u) => u.lang), ["en", "ar", "ar", "en"]); // the text-based split needs no engine flag
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
