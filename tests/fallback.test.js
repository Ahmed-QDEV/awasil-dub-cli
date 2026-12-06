// When the engine does NOT report a language, step 1 must fall back to per-language scoring and say so.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-fb-"));
process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.FAKE_NO_LANG = "1";

const source = path.join(tmp, "a.wav");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", source]);

const { createJob } = await import("../src/jobs.js");
const { transcribeJob } = await import("../src/pipeline/transcribe.js");
const { default: config } = await import("../src/config.js");
const { pickByScore } = await import("../src/pipeline/langPick.js");

assert.equal(pickByScore({ en: { text: "hello", avgLogprob: -0.3 }, ar: { text: "مرحبا", avgLogprob: -1.6 } }), "en");
assert.equal(pickByScore({ en: { text: "هل", avgLogprob: -0.2 }, ar: { text: "مرحبا", avgLogprob: -0.4 } }), "ar"); // wrong script punished
assert.equal(pickByScore({ en: { text: "", avgLogprob: null }, ar: { text: "مرحبا", avgLogprob: -0.9 } }), "ar");

const job = createJob(source);
const { units, warnings } = await transcribeJob({ job, settings: { ...config.defaults } });
assert.deepEqual(units.map((u) => u.lang), ["en", "ar", "en"]);
assert.ok(units.every((u) => u.uncertain), "fallback results must be marked '?'");
assert.ok(warnings.some((w) => /did not report a language/.test(w)), warnings.join("|"));
console.log("fallback test passed — 3 chunks resolved without a language field, all marked '?', warning shown");
