// Menu flow with BIG-BLOCK mode: Urdu pieces → one block text → ONE audio file → tool cuts it → mix.
// The block audio is synthetic; the fake engine "hears" the matching words (with one misheard).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokeblk-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);

const source = path.join(tmp, "lesson.wav");
ff(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", source]);

process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.FAKE_BLOCK_WORDS = path.join(tmp, "words.json");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ welcomeDone: true })); // v1.5.5: the three welcome questions were answered already (they are asked once)
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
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

const URDU = ["یہ پہلا جملہ ہے۔", "اور یہ دوسرا جملہ ہے۔"];
function makeBlockAudio() {
  const inputs = [["-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=0.4"]];
  const words = [];
  let t = 0.4;
  URDU.forEach((tx, i) => {
    const toks = tx.split(/\s+/);
    const per = ([...tx.replace(/[\s۔]/g, "")].length * 0.075) / toks.length;
    toks.forEach((w, k) => {
      inputs.push(["-f", "lavfi", "-i", `sine=f=${300 + 150 * i}:r=44100:d=${per}`]);
      words.push({ word: w, start: t, end: t + per });
      t += per;
    });
    inputs.push(["-f", "lavfi", "-i", `anullsrc=r=44100:cl=mono:d=${i === 0 ? 0.7 : 0.5}`]);
    t += i === 0 ? 0.7 : 0.5;
  });
  const out = J("tts", "blocks", "B01.mp3");
  ff([...inputs.flat(), "-filter_complex", `${inputs.map((_, i) => `[${i}:a]aformat=sample_rates=44100:channel_layouts=mono[a${i}]`).join(";")};${inputs.map((_, i) => `[a${i}]`).join("")}concat=n=${inputs.length}:v=0:a=1[o]`, "-map", "[o]", "-c:a", "libmp3lame", out]);
  fs.writeFileSync(process.env.FAKE_BLOCK_WORDS, JSON.stringify({ B01: words.map((w, i) => (i === 2 ? { ...w, word: w.word + "ں" } : w)) }));
}

globalThis.__ANSWERS = [
  { match: /What do you want to do/, value: "1" },
  { match: /Video or audio path/, value: source },
  { match: /Clean the recording/, value: "off" },
  { match: /Dubbing style/, value: "standard" },
  { match: /Preview first/, value: "no" },
  { match: /What do you want to do/, value: "2" },
  { match: /Open it now/, value: false },
  { match: /Press Enter when you have saved/, value: "" },
  { match: /What do you want to do/, value: () => {
      assert.equal(fs.readFileSync(J("translation_ur.txt"), "utf8"), "past here\n", "step 2 creates the reply file with the placeholder"); // Batch v0.9.0
      fs.writeFileSync(J("translation_ur.txt"), `[L001] ${URDU[0]}\n[L002] ${URDU[1]}\n`); return "3"; } },
  { match: /audio come from/, value: "blocks" },
  { match: /Copy the speaker/, value: "no" }, // v0.10.0: the optional Seed-VC question (answered "Not now" here; smoke-vc.test.js covers "Yes")
  { match: /Block audio found: 0 of 1/, value: () => { // the block text must exist now; "make" its audio
      const txt = fs.readFileSync(J("tts", "blocks", "B01.txt"), "utf8");
      assert.equal(txt, `${URDU[0]}\n\n${URDU[1]}\n`);
      makeBlockAudio();
      return "split";
  } },
  { match: /What do you want to do/, value: "q" },
];

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
if (!process.env.SMOKE_VERBOSE) console.log = () => {};
try { await main(); } finally { console.log = realLog; }

assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
assert.ok(fs.existsSync(J("tts", "u0001.wav")) && fs.existsSync(J("tts", "u0002.wav")), "pieces were cut from the block");
const cuts = fs.readFileSync(J("tts", "blocks", "B01.cuts.txt"), "utf8");
assert.match(cuts, /listening \+ text alignment/); assert.match(cuts, /u0001 .* OK/); assert.match(cuts, /u0002 .* OK/);
assert.ok(fs.existsSync(dubOut("mp3")) && !fs.existsSync(J("output", "test_dub.mp3")), "dub_fit.mp3 made, no test_dub.mp3 draft (v1.0.0)");
assert.equal(JSON.parse(fs.readFileSync(J("operations", "job.json"), "utf8")).status, "dubbed");
console.log("block-mode smoke test passed — 1 block audio → 2 pieces → placed on the original timeline → dub_fit.mp3");
console.log(cuts.split("\n").filter((l) => /^u000/.test(l)).join("\n"));
