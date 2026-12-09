// Fully automatic path through the real menus: step 1 → 2 (human) → 3 with API translation → 4 with API voice.
// fetch is mocked: Claude "translates", ElevenLabs "speaks" (a real mp3 made by ffmpeg).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokeapi-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);

const audioSrc = path.join(tmp, "lesson_audio.wav");
ff(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", audioSrc]);
const source = path.join(tmp, "lesson.mp4"); // a real video: the last question must be asked
ff(["-f", "lavfi", "-i", "color=c=gray:s=320x240:r=25:d=9", "-i", audioSrc, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source]);
const speech = path.join(tmp, "speech.mp3");
ff(["-f", "lavfi", "-i", "sine=f=200:d=2", "-af", "volume=0.3", "-c:a", "libmp3lame", speech]);
const speechBytes = fs.readFileSync(speech);

process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ videoSlow: false })); // v1.1.0: the picture slow-down is a setting (the test used to answer "no")
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.ANTHROPIC_API_KEY = "test-claude-key-123";
process.env.ELEVENLABS_API_KEY = "test-eleven-key-123";
process.env.DUB_RETRY_DELAY_MS = "1";

const hits = [];
globalThis.fetch = async (url, init) => {
  hits.push(String(url));
  if (String(url).startsWith("https://api.anthropic.com")) {
    const user = JSON.parse(init.body).messages[0].content;
    const out = [...user.split("=== SCRIPT ===")[1].matchAll(/^\[(L\d+)\] (.*)$/gm)].map((m) => `[${m[1]}] یہ ترجمہ ہے۔`);
    return Response.json({ content: [{ type: "text", text: out.join("\n") }], stop_reason: "end_turn" });
  }
  if (String(url).startsWith("https://api.elevenlabs.io")) return new Response(speechBytes, { status: 200, headers: { "content-type": "audio/mpeg" } });
  throw new Error(`unexpected request ${url}`);
};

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
  { match: /What do you want to do/, value: "1" },
  { match: /Video or audio path/, value: source },
  { match: /Clean the recording/, value: "off" },
  { match: /Match tone and room/, value: "yes" },
  { match: /Dubbing style/, value: "standard" },
  { match: /Preview first/, value: "no" },
  { match: /What do you want to do/, value: "2" },
  { match: /Which video/, value: () => theJob() },
  { match: /Open it now/, value: false },
  { match: /Press Enter when you have saved/, value: "" },
  { match: /Translate automatically with an API/, value: "claude" },
  { match: /Continue to step 3/, value: true },
  { match: /audio come from/, value: "api" },
  { match: /Copy the speaker/, value: "no" }, // v0.10.0: the optional Seed-VC question (answered "Not now" here; smoke-vc.test.js covers "Yes")
  { match: /Voice provider/, value: "elevenlabs" },
  { match: /ElevenLabs voice: how to choose/, value: "keep" },
  { match: /Try only the FIRST piece first/, value: false },
  { match: /^Go\?/, value: true },
  { match: /Result: video or audio/, value: "video" },
  { match: /What do you want to do/, value: "q" },
];
const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
console.log = () => {};
try { await main(); } finally { console.log = realLog; }

assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
assert.equal(hits.filter((h) => h.includes("anthropic")).length, 1, "one translation call");
assert.equal(hits.filter((h) => h.includes("elevenlabs")).length, 2, "two voice calls (two Urdu pieces)");
assert.equal(fs.readFileSync(J("translation_ur.txt"), "utf8"), "[L001] یہ ترجمہ ہے۔\n[L002] یہ ترجمہ ہے۔\n");
assert.ok(fs.existsSync(J("tts", "u0001.mp3")) && fs.existsSync(J("tts", "u0002.mp3")));
assert.ok(!fs.existsSync(J("output", "test_dub.mp3")) && fs.existsSync(dubOut("mp3")), "final file made automatically, no review; no test_dub.mp3 draft (v1.0.0)");
assert.ok(fs.existsSync(dubOut("mp4")), "the video with the dubbed audio");
assert.equal(JSON.parse(fs.readFileSync(J("operations", "job.json"), "utf8")).status, "dubbed");
// Batch v0.9.0: the voice was recorded (provider, voice id, model) — and no secret with it
const voice = JSON.parse(fs.readFileSync(J("tts", "_voice.json"), "utf8"));
assert.equal(voice.provider, "elevenlabs"); assert.equal(voice.voiceId, "JBFqnCBsd6RMkjVDRZzb"); assert.equal(voice.model, "eleven_v3");
assert.ok(!JSON.stringify(voice).includes("test-eleven-key"));
assert.ok(!fs.existsSync(J("translation_ur.prev.txt")), "a placeholder-only file is not backed up");
const saved = JSON.parse(fs.readFileSync(path.join(tmp, "settings.json"), "utf8"));
assert.equal(saved.translateProvider, "claude"); assert.equal(saved.ttsProvider, "elevenlabs");
// Batch v0.12.0: the top of the job folder holds only what a person reads, edits or takes away; everything else is inside operations/
const TOP_OK = new Set(["review.txt", "translation_request.txt", "translation_ur.txt", "output", "tts", "operations"]); // v1.0.0: lipsync/ is inside operations/ now; tts/ stays at the top (the person works in it)
for (const n of fs.readdirSync(J(""))) assert.ok(TOP_OK.has(n), `an internal file at the top of the job folder: ${n}`);
assert.ok(fs.existsSync(J("operations", "job.json")) && fs.existsSync(J("operations", "work")));
console.log("automatic smoke test passed — translation API + voice API + assembly, no manual file handling");
