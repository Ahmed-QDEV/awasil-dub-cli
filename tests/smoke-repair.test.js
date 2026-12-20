// Menu flow: step 1 leaves a mixed line → step 2 offers the repair → the review file is rewritten (backup kept) → no engine call is made for it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokerep-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);

// 0–3 s English tone, 0.5 s pause, 2 s Arabic tone, 1 s pause, 2 s English tone: chunk 1 is "English then Arabic" by TEXT only
const source = path.join(tmp, "lesson.wav");
ff(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.5", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", source]);

process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.FAKE_CHUNK_TEXT = path.join(tmp, "text.json");
process.env.FAKE_ARGS_LOG = path.join(tmp, "args.log");
fs.writeFileSync(process.env.FAKE_CHUNK_TEXT, JSON.stringify({ c0001: "Now look at the word الرحمن" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ welcomeDone: true })); // v1.5.5: the three welcome questions were answered already (they are asked once)
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
for (const k of ["ELEVENLABS_API_KEY", "FISH_API_KEY", "AZURE_SPEECH_KEY", "ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY", "KIMI_API_KEY"]) delete process.env[k];

globalThis.__LOG = [];
const jobsDir = process.env.JOBS_DIR;
const theJob = () => fs.readdirSync(jobsDir)[0];
const J = (...p) => path.join(jobsDir, theJob(), ...p);
let callsBeforeStep2 = 0;

globalThis.__ANSWERS = [
  { match: /What do you want to do/, value: "1" },
  { match: /Video or audio path/, value: source },
  { match: /Clean the recording/, value: "off" },
  { match: /What do you want to do/, value: () => {
      // step 1 now splits the mixed line itself; to test the step-2 offer we restore the file as an OLDER version would have written it
      const f = J("review.txt");
      const lines = fs.readFileSync(f, "utf8").split("\n").filter((l) => !/^\[00:0(0\.000|1\.\d{3}) /.test(l));
      const head = lines.filter((l) => !/^\[/.test(l));
      const body = lines.filter((l) => /^\[/.test(l));
      fs.writeFileSync(f, [...head, "[00:00.000 - 00:03.120] EN? | Now look at the word الرحمن", ...body].join("\n"));
      callsBeforeStep2 = fs.readFileSync(process.env.FAKE_ARGS_LOG, "utf8").trim().split("\n").length;
      return "2";
  } },
  { match: /Split them now/, value: true },
  { match: /Open it now/, value: false },
  { match: /Press Enter when you have saved/, value: () => {
      const txt = fs.readFileSync(J("review.txt"), "utf8");
      assert.match(txt, /\] EN\?\s*\| Now look at the word/);
      assert.match(txt, /\] AR\?\s*\| …/); // v1.0.0: the Arabic text is hidden as "…" (it is still known to the repair, which reads the file unmasked)
      assert.ok(!/EN\??\s*\| Now look at the word الرحمن/.test(txt), "the mixed line must be gone");
      return "";
  } },
  { match: /What do you want to do/, value: "q" },
];
const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
if (!process.env.SMOKE_VERBOSE) console.log = () => {};
try { await main(); } finally { console.log = realLog; }

assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
assert.ok(fs.existsSync(J("operations", "work", "review.before_autofix.txt")), "backup of the file before the repair");
assert.match(fs.readFileSync(J("operations", "work", "review.before_autofix.txt"), "utf8"), /EN\?\s*\| Now look at the word الرحمن/);
const after = fs.readFileSync(J("review.txt"), "utf8").split("\n").filter((l) => /^\[/.test(l));
assert.equal(after.length, 4, after.join("\n")); // EN? · AR? · AR · EN
assert.equal(fs.readFileSync(process.env.FAKE_ARGS_LOG, "utf8").trim().split("\n").length, callsBeforeStep2, "the repair must not call the transcription engine");
assert.equal(JSON.parse(fs.readFileSync(J("operations", "job.json"), "utf8")).status, "prompted");
console.log("repair smoke test passed — mixed line split in step 2 with no engine call");
console.log(after.join("\n"));
