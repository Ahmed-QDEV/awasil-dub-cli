// v1.0.0 — PREVIEW + interrupt-and-resume: step 3 with a preview, the maintainer says "stop" after it, then runs step 3 again without a preview. Derived from smoke.test.js.
// End-to-end smoke test of the whole menu flow (steps 1→4) with:
//   • REAL ffmpeg/ffprobe  • a FAKE transcription engine  • stubbed chalk/inquirer (scripted answers).
// It runs inside a temporary copy of the project, so your real folders are never touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smoke-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
// source: 3 s EN (300 Hz) · 1 s pause · 2 s AR (880 Hz) · 1 s pause · 2 s EN
const source = path.join(tmp, "My Lesson.wav");
ff(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", source]);

process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json"); // never read the real key file
for (const k of ["ELEVENLABS_API_KEY", "FISH_API_KEY", "AZURE_SPEECH_KEY", "ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY", "KIMI_API_KEY"]) delete process.env[k];

globalThis.__LOG = [];
const jobsDir = process.env.JOBS_DIR;
const theJob = () => fs.readdirSync(jobsDir)[0];
const J = (...p) => path.join(jobsDir, theJob(), ...p);
const dubOut = (ext, lipsync = false) => { // v1.0.0 (update): the dub files are named after the choices (dub_ur_<source>_<style>…); find the newest one
  let list = []; try { list = fs.readdirSync(J("output")); } catch { /* no output folder yet */ }
  const hit = list.filter((f) => f.startsWith("dub_ur_") && f.endsWith("." + ext) && f.includes("_lipsync") === lipsync).sort()[0];
  return J("output", hit || `(no dub .${ext})`);
};

globalThis.__ANSWERS = [
  // ---- step 1
  { match: /What do you want to do/, value: "1" },
  { match: /Path to the video/, value: source },
  { match: /Clean the recording/, value: "off" },
  { match: /Which dubbing style/, value: "standard" },
  { match: /PREVIEW/, value: "yes" },
  // ---- step 2: the "human" fixes a word in the review file
  { match: /What do you want to do/, value: "2" },
  { match: /Which video/, value: () => theJob() },
  { match: /Open it now/, value: false },
  { match: /Press Enter when you have saved/, value: () => {
      const f = J("review.txt");
      const txt = fs.readFileSync(f, "utf8");
      assert.match(txt, /\] EN\s*\| This is English sentence 1\./);
      assert.match(txt, /\] AR\s*\| …/); // confident Arabic: text hidden
      fs.writeFileSync(f, txt.replace("English sentence 1", "English sentence one"));
      return "";
  } },
  // ---- step 3 first with the reply file still holding only "past here": ONE clear message, no audio question, nothing changed
  { match: /What do you want to do/, value: () => {
      assert.equal(fs.readFileSync(J("translation_ur.txt"), "utf8"), "past here\n", "step 2 built the request AND created the reply file with the placeholder");
      assert.ok(!/past here|translation_ur/i.test(fs.readFileSync(J("translation_request.txt"), "utf8").split("=== SCRIPT ===")[0]), "the AI prompt does not mention the file");
      return "3";
  } },
  { match: /Which video/, value: () => theJob() },
  // ---- step 3 for real
  { match: /What do you want to do/, value: () => {
      assert.match(captured.join("\n"), /translation file is not filled in yet/);
      assert.ok(!/missing from the reply/.test(captured.join("\n")), "no list of every missing line");
      const req = fs.readFileSync(J("translation_request.txt"), "utf8");
      assert.match(req, /\[L001\] This is English sentence one\.\n>>> ARABIC RECITATION \(stays as recorded\)\n\[L002\] This is English sentence 2\./);
      // the "AI" answers (messy on purpose)
      // the maintainer pastes the reply UNDER "past here" and leaves the placeholder in: it must still work
      fs.writeFileSync(J("translation_ur.txt"), "past here\n```\n**[L001]** یہ پہلا جملہ ہے۔\n[L002]: اور یہ دوسرا جملہ ہے۔\n```\n");
      return "3";
  } },
  { match: /Which video/, value: () => theJob() },
  { match: /How do you want to get the Urdu audio/, value: () => {
      for (const id of ["u0001", "u0002"]) ff(["-f", "lavfi", "-i", "sine=f=200:d=2.5", "-af", "volume=0.3,adelay=300|300", "-c:a", "libmp3lame", J("tts", `${id}.mp3`)]);
      fs.mkdirSync(J("output"), { recursive: true });
      fs.writeFileSync(J("output", "test_dub.mp3"), "left by an older version"); // v1.0.0: removed when the step has finished
      return "check";
  } },
  { match: /sound like the speaker/, value: "no" },
  { match: /WHOLE dub/, value: () => {
      assert.ok(fs.existsSync(J("output", "preview.mp3")), "preview.mp3 is made");
      assert.ok(!fs.existsSync(dubOut("mp3")), "the whole dub is not made before the maintainer agrees");
      return false;
  } },
  // ---- the rerun: no preview this time, the whole dub
  { match: /What do you want to do/, value: "3" },
  { match: /Which video/, value: () => theJob() },
  // the Urdu audio found in tts/ is reused: no audio-source question the second time
  { match: /Which dubbing style/, value: "standard" },
  { match: /PREVIEW/, value: "no" },
  { match: /sound like the speaker/, value: "no" }, // v0.10.0: the optional Seed-VC question (answered "Not now" here; smoke-vc.test.js covers "Yes")
  { match: /What do you want to do/, value: "q" },
];

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
const captured = [];
console.log = (...a) => { captured.push(a.join(" ")); };
try { await main(); } finally { console.log = realLog; }

if (process.env.SMOKE_DEBUG) realLog(captured.join("\n"));
assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
const job = JSON.parse(fs.readFileSync(J("operations", "job.json"), "utf8"));
assert.equal(job.status, "dubbed");
assert.ok(fs.existsSync(J("output", "preview.mp3")), "the preview of the first run is still there");
assert.ok(fs.existsSync(dubOut("mp3")));
assert.ok(fs.existsSync(dubOut("mp3")), "dub_fit.mp3");
assert.ok(fs.existsSync(dubOut("mp3")), "the final file is always made, no question asked");
assert.ok(fs.existsSync(J("operations", "work", "dub_fit.wav")) && fs.existsSync(J("operations", "plan_fit.json")), "the lossless mix and the plan are kept for step 5");

const rep = fs.readFileSync(J("output", "timing_report.txt"), "utf8");
assert.match(rep, /TIMING REPORT/);
const events = JSON.parse(fs.readFileSync(J("operations", "timeline.json"), "utf8"));
assert.deepEqual(events.map((p) => p.type), ["ur", "keep", "ur"]);
assert.ok(Math.abs(events[1].start - 4) < 0.2 && Math.abs(events[1].end - 6) < 0.2, JSON.stringify(events[1]));
// the FINAL files keep the original length (the video's timeline never moves); only the test file may overrun
const { probeDuration } = await import(pathToFileURL(path.join(proj, "src", "utils", "ffmpeg.js")).href);
const srcLen = await probeDuration(source);
assert.ok(Math.abs((await probeDuration(dubOut("mp3"))) - srcLen) < 0.1, "dub_fit.mp3 length changed");
console.log("smoke test passed — steps 1→4 ran end to end");
console.log(`  dub_fit.mp3 etc. in ${J("output")}`);
console.log(rep.split("\n").slice(0, 9).join("\n"));
