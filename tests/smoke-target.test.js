// v1.5.3: the target-language screens in Settings (free local languages without a key, API languages with a key: language → model → key → the service's own language list)
// and the "Text to voice" entry of the main menu (no video, no transcription; translation by hand; audio files made by the person; one joined MP3).
// Stubbed chalk/inquirer, real ffmpeg, a temporary project copy, and a fake `fetch` standing in for the voice services.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smoketarget-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ welcomeDone: true })); // v1.5.5: the three welcome questions were answered already (they are asked once)
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
for (const k of ["ELEVENLABS_API_KEY", "FISH_API_KEY", "FISH_AUDIO_API_KEY", "AZURE_SPEECH_KEY", "ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "DEEPSEEK_API_KEY", "KIMI_API_KEY", "MOONSHOT_API_KEY"]) delete process.env[k];
fs.writeFileSync(process.env.AWASIL_SETTINGS_PATH, "{}");
globalThis.__LOG = [];
const settings = () => JSON.parse(fs.readFileSync(process.env.DUB_SETTINGS_PATH, "utf8"));
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

// ---- the fake ElevenLabs: /v1/models lists Arabic, Hindi and Urdu for Eleven v3 (and not Bengali)
const fetched = [];
globalThis.fetch = async (url, opts = {}) => {
  fetched.push({ url: String(url), key: opts.headers?.["xi-api-key"] });
  if (String(url) === "https://api.elevenlabs.io/v1/models") {
    return new Response(JSON.stringify([{ model_id: "eleven_v3", languages: [{ language_id: "ar" }, { language_id: "hi" }, { language_id: "ur" }, { language_id: "en" }] }]), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response("not found", { status: 404 });
};

// ---- the text for "Text to voice" (two paragraphs)
const textFile = path.join(tmp, "lesson.txt");
fs.writeFileSync(textFile, "Peace be upon you. Welcome to the lesson.\n\nToday we speak about patience.\n");
const jobDir = (part = "lesson") => path.join(process.env.JOBS_DIR, fs.readdirSync(process.env.JOBS_DIR).find((n) => n.includes(part)));

globalThis.__ANSWERS = [
  { match: /What do you want to do/, value: "s" },
  // the engine of the free local language first: Persian
  { match: /^Settings$/, value: "targetlang" },
  { match: /Language to dub INTO — free local/, value: "local:fa" },
  // an API language: Arabic → model (Eleven v3 first) → key → the service's own list
  { match: /^Settings$/, value: "targetlang" },
  { match: /Language to dub INTO — free local/, value: "api:ar" },
  { match: /Voice model for Arabic/, value: 0 },
  { match: /Paste your ElevenLabs API key/, value: "xi-test-key-0123456789" },
  { match: /^Settings$/, value: "modellangs" },
  // Bengali is not in the service's list for Eleven v3 → warned, refused when the person says no
  { match: /^Settings$/, value: "targetlang" },
  { match: /Language to dub INTO — free local/, value: "api:bn" },
  { match: /Voice model for Bengali/, value: 0 },
  { match: /Use it anyway\?/, value: false },
  // Hindi (a language with no free local model): the key is saved already, so no key question
  { match: /^Settings$/, value: "targetlang" },
  { match: /Language to dub INTO — free local/, value: "api:hi" },
  { match: /Voice model for Hindi/, value: 0 },
  // English is the language to translate → refused
  { match: /^Settings$/, value: "targetlang" },
  { match: /Language to dub INTO — free local/, value: "local:en" },
  // back to the tested language, free
  { match: /^Settings$/, value: "targetlang" },
  { match: /Language to dub INTO — free local/, value: "local:ur" },
  { match: /^Settings$/, value: "modellangs" },
  { match: /^Settings$/, value: "back" },
  // ---- the steps can be started in any order: step 2 and step 3 with nothing ready do not stop, they offer what is missing
  { match: /What do you want to do/, value: "2" },
  { match: /What now\?/, value: () => { assert.match(captured.join("\n"), /Nothing is ready for this step yet/); return "← Back"; } },
  { match: /What do you want to do/, value: "3" },
  { match: /What now\?/, value: () => "text" }, // step 3 offers: speak a text instead (no video, no transcription)
  // ---- Text to voice: a file, translated BY HAND, the audio made by the person, joined into one MP3
  { match: /Where is the text\?/, value: "file" },
  { match: /Text file path\?/, value: textFile },
  { match: /Is the text already in Urdu\?/, value: "manual" },
  { match: /Press Enter when the reply is saved/, value: () => {
      const req = fs.readFileSync(path.join(jobDir(), "translation_request.txt"), "utf8");
      assert.match(req, /\[L001\] Peace be upon you\. Welcome to the lesson\.\n\[L002\] Today we speak about patience\./);
      fs.writeFileSync(path.join(jobDir(), "translation_ur.txt"), "[L001] آپ پر سلامتی ہو۔ سبق میں خوش آمدید۔\n[L002] آج ہم صبر کے بارے میں بات کریں گے۔\n");
      return "";
  } },
  { match: /Where does the Urdu audio come from\?/, value: () => {
      const tts = path.join(jobDir(), "tts");
      assert.equal(fs.readFileSync(path.join(tts, "u0001.txt"), "utf8").trim(), "آپ پر سلامتی ہو۔ سبق میں خوش آمدید۔", "the translated text is what is spoken");
      assert.ok(!fs.existsSync(path.join(tts, "u0003.txt")));
      ff(["-f", "lavfi", "-i", "sine=f=330:d=0.8:sample_rate=22050", path.join(tts, "u0001.mp3")]);
      ff(["-f", "lavfi", "-i", "sine=f=440:d=0.6:sample_rate=22050", path.join(tts, "u0002.wav")]);
      return "manual";
  } },
  // ---- the main-menu entry: typed text, already in Urdu
  { match: /What do you want to do/, value: "t" },
  { match: /Where is the text\?/, value: "paste" },
  { match: /^The text:/, value: "Short typed sentence. Another one." },
  { match: /Is the text already in Urdu\?/, value: "asis" },
  { match: /Where does the Urdu audio come from\?/, value: () => {
      const tts = path.join(jobDir("typed"), "tts");
      assert.equal(fs.readFileSync(path.join(tts, "u0001.txt"), "utf8").trim(), "Short typed sentence. Another one.");
      ff(["-f", "lavfi", "-i", "sine=f=330:d=0.5:sample_rate=22050", path.join(tts, "u0001.mp3")]);
      return "manual";
  } },
  { match: /What do you want to do/, value: "q" },
];

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
const captured = [];
console.log = (...a) => { captured.push(a.join(" ")); };
try { await main(); } finally { console.log = realLog; }
const out = captured.join("\n");
if (globalThis.__ANSWERS.length) console.error(out.slice(-2500));
assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
assert.ok(!/Unscripted/.test(out), out.match(/.*Unscripted.*/)?.[0]);

const s = settings();
// the last choice: Urdu, free local
assert.equal(s.targetLang, "ur"); assert.equal(s.targetEngine, "local");
// what the API choices did on the way
assert.match(out, /Target language: Persian \[fa\] — free local engine \(not tested yet\)/);
assert.match(out, /Target language: Arabic \[ar\] — 🔑 ElevenLabs · Eleven v3/);
assert.match(out, /Arabic was the language kept as recorded/, "choosing Arabic switched 'ignore Arabic' off, and said so");
assert.equal(s.ignoreLang, "off");
assert.match(out, /ElevenLabs Eleven v3: 4 languages — list asked from the service just now/, "the service's own list is shown, not the documented one");
assert.match(out, /Arabic, English, Hindi, Urdu/);
assert.match(out, /ElevenLabs says Eleven v3 does not speak Bengali/); assert.match(out, /Nothing was changed/);
assert.match(out, /Target language: Hindi \[hi\] — 🔑 ElevenLabs · Eleven v3/);
assert.match(out, /Hindi is also|English is also the language to translate/);
assert.equal(s.ttsProvider, "elevenlabs"); assert.equal(s.elevenlabsModel, "eleven_v3");
assert.equal(s.ttsVoice, "ur-PK-AsadNeural"); assert.equal(s.azureVoice, "ur-PK-AsadNeural");
assert.match(out, /The free local engine speaks: Urdu, Persian, Russian, English, Arabic/);
// the key reached the service only in the header, and was saved on this computer
assert.ok(fetched.length >= 2 && fetched.every((f) => f.key === "xi-test-key-0123456789"), JSON.stringify(fetched));
const keysModule = await import(pathToFileURL(path.join(proj, "src", "api", "keys.js")).href);
assert.equal(keysModule.getKey("elevenlabs"), "xi-test-key-0123456789", "the key is saved and readable by the tool");
for (const f of fs.readdirSync(tmp, { withFileTypes: true }).filter((e) => e.isFile())) assert.ok(!fs.readFileSync(path.join(tmp, f.name), "utf8").includes("xi-test-key-0123456789"), `${f.name} holds the key as readable text`);
assert.ok(!out.includes("xi-test-key-0123456789"), "the key is never printed");
// text to voice
const files = fs.readdirSync(path.join(jobDir(), "output"));
assert.deepEqual(files, ["voice_ur_own.mp3"]);
const dur = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path.join(jobDir(), "output", files[0])], { encoding: "utf8" }));
assert.ok(Math.abs(dur - (0.8 + 0.6 + 0.9)) < 0.2, `one MP3: the two pieces and the paragraph pause (${dur})`);
assert.match(out, /Text to voice|TEXT TO VOICE/); assert.match(out, /The Urdu voice is ready \(2 pieces\)/);
const job = JSON.parse(fs.readFileSync(path.join(jobDir(), "operations", "job.json"), "utf8"));
assert.equal(job.kind, "text"); assert.equal(job.status, "created"); assert.equal(job.ttsSource, "manual");
assert.equal(fs.readFileSync(path.join(jobDir(), "input.txt"), "utf8"), fs.readFileSync(textFile, "utf8"), "the original text is kept in the job folder");
assert.deepEqual(fs.readdirSync(path.join(jobDir("typed"), "output")), ["voice_ur_own.mp3"], "the typed text made its own job and one file");
assert.match(out, /Nothing is ready for this step yet \(finish step 2 first\)/, "step 3 started first offered what is missing");
console.log("smoke-target test passed — local and API target languages (key, model, the service's own list, refused pairs, Arabic switching 'ignore' off) → text to voice with a hand translation and one joined MP3");
