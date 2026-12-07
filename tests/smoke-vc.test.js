// v0.10.0: the same flow with the OPTIONAL Seed-VC step answered "Yes" — using the FAKE Seed-VC (tests/fake-seedvc) and a reference cut from the video itself.
// (Original header:) End-to-end smoke test of the whole menu flow (steps 1→4) with:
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokevc-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
// source: 3 s EN (300 Hz) · 1 s pause · 2 s AR (880 Hz) · 1 s pause · 2 s EN
const source = path.join(tmp, "My Lesson.wav");
ff(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]volume='if(lt(mod(t,0.4),0.3),1,0.002)':eval=frame,aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]volume='if(lt(mod(t,0.4),0.3),1,0.002)':eval=frame,aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", source]);

process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json"); // never read the real key file
for (const k of ["ELEVENLABS_API_KEY", "FISH_API_KEY", "AZURE_SPEECH_KEY", "ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY", "KIMI_API_KEY"]) delete process.env[k];

// the FAKE Seed-VC: stub Python packages on PYTHONPATH, the fake inference.py as the "Seed-VC folder", every call logged, converted audio at half amplitude
process.env.PYTHONPATH = path.join(here, "fake-seedvc", "pystubs");
process.env.FAKE_DEVICE = "cuda";
process.env.FAKE_VC_GAIN = "0.5";
process.env.FAKE_VC_LOG = path.join(tmp, "vc-calls.log");
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ seedVcDir: path.join(here, "fake-seedvc"), voiceConvert: "ask" }));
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
  { match: /PREVIEW/, value: "no" },
  { match: /Which dubbing style/, value: "standard" }, // step 3 runs twice in this test: every up-front question comes twice
  { match: /PREVIEW/, value: "no" },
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
      return "check";
  } },
  // ---- the optional Seed-VC step: the question (once), the ONE-sentence trial, then the rest
  { match: /sound like the speaker/, value: "yes" },
  { match: /How should the voice copy be checked/, value: "listen" }, // v1.0.0: asked at the start; "listen" keeps the one-sentence trial of this test
  { match: /How should the voice copy be checked/, value: "auto" }, // second run of step 3: nothing is converted again
  { match: /Convert all the others like this/, value: () => {
      assert.ok(fs.existsSync(J("operations", "work", "voice_ref.wav")), "the reference sample was cut from the video before the trial");
      assert.ok(fs.existsSync(J("tts", "_vc", "u0001.wav")), "ONE converted sentence exists before the maintainer is asked");
      assert.ok(!fs.existsSync(J("tts", "_vc", "u0002.wav")), "…and only that one");
      return "all";
  } },
  // v0.13.0: the trial was approved → the tool offers to keep the reference as a saved voice (asked ONCE; here: yes, with a name that needs cleaning)
  { match: /Keep this voice for the next videos/, value: true },
  { match: /A name for this voice/, value: "  Test/Sheikh  " },
  // ---- step 3 AGAIN: the setting is now "on" and every result is valid → no question, no trial, Seed-VC is not called
  { match: /What do you want to do/, value: "3" },
  { match: /Which video/, value: () => theJob() },
  // v0.13.0: a voice is saved now, so step 3 asks whose voice; the saved copy is byte-identical to the approved sample → the same fingerprint → nothing is converted again
  { match: /Whose voice should the Urdu copy/, value: "TestSheikh" },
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
assert.ok(fs.existsSync(dubOut("mp3")) && !fs.existsSync(J("output", "test_dub.mp3")), "dub_fit.mp3 made, no test_dub.mp3 draft (v1.0.0)");
assert.ok(fs.existsSync(dubOut("mp3")), "dub_fit.mp3");
assert.ok(fs.existsSync(dubOut("mp3")), "the final file is always made, no question asked");
assert.ok(fs.existsSync(J("operations", "work", "dub_fit.wav")) && fs.existsSync(J("operations", "plan_fit.json")), "the lossless mix and the plan are kept for step 5");
assert.ok(!fs.existsSync(dubOut("mp4")), "an audio-only source asks no video question");
const rep = fs.readFileSync(J("output", "timing_report.txt"), "utf8");
assert.match(rep, /TIMING REPORT/);
const events = JSON.parse(fs.readFileSync(J("operations", "timeline.json"), "utf8"));
assert.deepEqual(events.map((p) => p.type), ["ur", "keep", "ur"]);
assert.ok(Math.abs(events[1].start - 4) < 0.2 && Math.abs(events[1].end - 6) < 0.2, JSON.stringify(events[1]));
// the FINAL files keep the original length (the video's timeline never moves); only the test file may overrun
const { probeDuration } = await import(pathToFileURL(path.join(proj, "src", "utils", "ffmpeg.js")).href);
const srcLen = await probeDuration(source);
assert.ok(Math.abs((await probeDuration(dubOut("mp3"))) - srcLen) < 0.1, "dub_fit.mp3 length changed");
// ---- the Seed-VC step really ran, once, in the right order
const calls = fs.readFileSync(process.env.FAKE_VC_LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));
assert.equal(calls.length, 2, "one trial sentence + the remaining one; the second run of step 3 converted nothing");
assert.ok(calls.every((c) => c.target_exists && c.source_exists));
assert.ok(calls[0].argv.join(" ").includes(J("operations", "work", "voice_ref.wav")), "the reference is the file cut from the video");
assert.equal(JSON.parse(fs.readFileSync(process.env.DUB_SETTINGS_PATH, "utf8")).voiceConvert, "on");
const savedDir = path.join(proj, "voices", "TestSheikh");
assert.ok(fs.existsSync(path.join(savedDir, "reference.wav")) && fs.existsSync(path.join(savedDir, "voice.json")), "the approved reference was saved as a voice (name cleaned of the slash)");
assert.equal(fs.readFileSync(path.join(savedDir, "reference.wav")).length, fs.readFileSync(J("operations", "work", "voice_ref.wav")).length, "the saved copy is the very sample the maintainer approved");
assert.match(captured.join("\n"), /Using the saved voice "TestSheikh"/);
const refInfo = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=channels", "-of", "csv=p=0", J("operations", "work", "voice_ref.wav")], { encoding: "utf8" }).trim();
assert.equal(refInfo, "1", "the reference is mono");
const { meanVolume } = await import(pathToFileURL(path.join(proj, "src", "utils", "ffmpeg.js")).href);
const origFile = J("tts", "u0001.mp3");
const origVol = await meanVolume(origFile);
const usedVol = await meanVolume(J("operations", "work", "ur_raw", "u0001.wav"));
assert.ok(origVol - usedVol > 4, `the assembly used the CONVERTED audio (half amplitude ≈ −6 dB): original ${origVol} dB, used ${usedVol} dB`);
assert.ok(fs.existsSync(origFile), "the original audio is still there");
assert.match(captured.join("\n"), /Seed-VC will run on: cuda/);
if (/Unscripted/.test(captured.join("\n"))) { console.error(captured.join("\n").match(/.*Unscripted.*/)[0]); process.exit(1); }
console.log("smoke-vc test passed — voice conversion: question → reference → ONE trial sentence → the rest → assembly with converted audio; resumed without re-running");
console.log(`  dub_fit.mp3 etc. in ${J("output")}`);
console.log(rep.split("\n").slice(0, 9).join("\n"));
