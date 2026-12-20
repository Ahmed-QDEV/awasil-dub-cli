// v1.0.0 — the new fitting and mixing options through the real menus, on a real VIDEO: the recording is cleaned for the analysis copy ("wind"), the picture is slowed
// where a long Urdu sentence does not fit even at the cap, and the mix is in the National Geographic style (the original stays faint under the Urdu, broadcast loudness).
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smoke-style-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
// source: a real video (test pattern) with the sound: 3 s EN (300 Hz) · 1 s pause · 2 s AR (880 Hz) · 1 s pause · 2 s EN
const soundtrack = path.join(tmp, "sound.wav");
ff(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", soundtrack]);
const source = path.join(tmp, "My Lesson.mp4");
ff(["-f", "lavfi", "-i", "testsrc=size=160x120:rate=25:duration=9", "-i", soundtrack, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source]);

process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ welcomeDone: true })); // v1.5.5: the three welcome questions were answered already (they are asked once)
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
  { match: /Video or audio path/, value: source },
  { match: /Clean the recording/, value: "wind" },
  { match: /Result: video or audio/, value: "video" },
  { match: /Dubbing style/, value: "natgeo" },
  { match: /Preview first/, value: "no" },
  // ---- step 2: the "human" fixes a word in the review file
  { match: /What do you want to do/, value: "2" },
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
  // ---- step 3 for real
  { match: /What do you want to do/, value: () => {
      assert.match(captured.join("\n"), /translation file is not filled in yet/);
      assert.ok(!/missing from the reply/.test(captured.join("\n")), "no list of every missing line");
      const req = fs.readFileSync(J("translation_request.txt"), "utf8");
      assert.match(req, /\[L001\] This is English sentence one\.\n>>> ARABIC RECITATION \(stays as recorded\)\n\[L002\] This is English sentence 2\./);
      // the "AI" answers (messy on purpose)
      // the user pastes the reply UNDER "past here" and leaves the placeholder in: it must still work
      fs.writeFileSync(J("translation_ur.txt"), "past here\n```\n**[L001]** یہ پہلا جملہ ہے۔\n[L002]: اور یہ دوسرا جملہ ہے۔\n```\n");
      return "3";
  } },
  { match: /audio come from/, value: () => {
      // the first sentence is far too long for its 3 s of English (6.5 s at ×1.5 = 4.3 s, but the Arabic recitation starts at 4 s): the picture has to slow down
      ff(["-f", "lavfi", "-i", "sine=f=200:d=6.5", "-af", "volume=0.3", "-c:a", "libmp3lame", J("tts", "u0001.mp3")]);
      ff(["-f", "lavfi", "-i", "sine=f=200:d=1.2", "-af", "volume=0.3", "-c:a", "libmp3lame", J("tts", "u0002.mp3")]);
      return "check";
  } },
  { match: /Copy the speaker/, value: "no" }, // v0.10.0: the optional Seed-VC question (answered "Not now" here; smoke-vc.test.js covers "Yes")
  { match: /What do you want to do/, value: "q" },
];

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
const captured = [];
console.log = (...a) => { captured.push(a.join(" ")); };
try { await main(); } finally { console.log = realLog; }

if (globalThis.__ANSWERS.length) console.error(captured.join("\n").slice(-2500));
assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
const job = JSON.parse(fs.readFileSync(J("operations", "job.json"), "utf8"));
assert.equal(job.status, "dubbed");
assert.equal(job.analysisClean, "wind", "the cleaning choice of step 1 is recorded");
assert.equal(job.mixStyle, "natgeo");
assert.ok(job.slowed && job.slowed.windows >= 1 && job.slowed.addedSec > 0 && job.slowed.minFactor >= 0.85, JSON.stringify(job.slowed));
const { probeDuration } = await import(pathToFileURL(path.join(proj, "src", "utils", "ffmpeg.js")).href);
const srcLen = await probeDuration(source);
const slowedLen = srcLen + job.slowed.addedSec;
// the video: the picture slowed in places (so it is longer), the dubbed sound on it, ONE video stream and ONE audio stream
const mp4 = dubOut("mp4");
assert.ok(fs.existsSync(mp4), "dub_fit.mp4");
assert.ok(Math.abs((await probeDuration(mp4)) - slowedLen) < 0.4, `dub_fit.mp4 is ${await probeDuration(mp4)} s, expected about ${slowedLen}`);
const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", mp4], { encoding: "utf8" }).trim().split("\n").sort();
assert.deepEqual(streams, ["audio", "video"]);
assert.ok(fs.existsSync(dubOut("mp3")), "the audio file is made too");
assert.ok(Math.abs((await probeDuration(dubOut("mp3"))) - slowedLen) < 0.4, "the audio is as long as the slowed picture, never longer than the original sound in that picture");
// the timeline of the dub: the Arabic recitation moved later by what the slowed picture added; events are in the slowed time
const events = JSON.parse(fs.readFileSync(J("operations", "timeline.json"), "utf8"));
assert.deepEqual(events.map((p) => p.type), ["ur", "keep", "ur"]);
assert.ok(events[1].start > 4.05, `the recitation moved later: ${JSON.stringify(events[1])}`);
const plan = JSON.parse(fs.readFileSync(J("operations", "plan_fit.json"), "utf8"));
assert.equal(plan.mixStyle, "natgeo");
assert.ok(plan.slowed.length >= 1 && plan.slowed.every((w) => w.factor >= 0.85 && w.factor < 1), "the slowed windows are kept for the lip-sync step");
assert.ok(plan.plan.every((c) => c.status !== "cut"), "nothing was cut off once the picture slowed: " + plan.plan.map((c) => c.status));
const rep = fs.readFileSync(J("output", "timing_report.txt"), "utf8");
assert.match(rep, /TIMING REPORT/);
const said = captured.join("\n");
assert.match(said, /National Geographic style: the original sound sits about \d+ dB lower under 2 Urdu stretch/);
assert.match(said, /Final mix: -2[345]\.\d LUFS \(target -24 ±1\)/);
assert.match(said, /Picture slowed in 1 place|slowed in 1 place/i);
assert.match(said, /The tool started at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d/);
assert.match(said, /Processor:\s+.+ — \d+ logical cores\n/); assert.match(said, /Memory:\s+[\d.]+ GB\n/); assert.match(said, /Graphics:\s+.+\n/); // v1.2.1: three hardware lines at start
assert.match(said, /🕐 Transcription — started \d\d:\d\d:\d\d · ended \d\d:\d\d:\d\d \(took /); assert.match(said, /🕐 Building [^\n]* — started \d\d:\d\d:\d\d · ended /);
assert.doesNotMatch(said, /Step \d (started|finished) at/);
const { statusLabel } = await import(pathToFileURL(path.join(proj, "src", "jobs.js")).href);
assert.equal(statusLabel(job, { exists: () => false }), "Dubbed · National Geographic style · picture slowed in places");
console.log("smoke test passed — video: cleaned analysis copy, picture slowed, National Geographic style");
console.log(rep.split("\n").slice(0, 9).join("\n"));
