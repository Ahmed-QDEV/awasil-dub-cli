// v0.13.0: the Settings menu flow for the two source-language options and the saved voices (stubbed chalk/inquirer, real ffmpeg, temporary project copy).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokeset-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
delete process.env.VOICES_DIR;
fs.writeFileSync(process.env.AWASIL_SETTINGS_PATH, "{}"); // something the destroy list can show
globalThis.__LOG = [];

const rec = path.join(tmp, "my recording.wav");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=220:d=18", "-ar", "44100", "-ac", "2", rec]);
const settings = () => JSON.parse(fs.readFileSync(process.env.DUB_SETTINGS_PATH, "utf8"));
const voices = path.join(proj, "voices");

globalThis.__ANSWERS = [
  { match: /What do you want to do/, value: "s" },
  // the two language options (Settings → Step 1)
  { match: /^Settings$/, value: "transcribe" },
  { match: /^Settings — Step 1/, value: "dublang" },
  { match: /Language to translate and dub/, value: "es" },
  { match: /^Settings — Step 1/, value: "ignorelang" },
  { match: /Language to IGNORE/, value: "off" },
  { match: /^Settings — Step 1/, value: "ignorelang" },
  { match: /Language to IGNORE/, value: "es" },      // same as the dubbed one → refused, nothing changed
  { match: /^Settings — Step 1/, value: "dublang" },
  { match: /Language to translate and dub/, value: "ur" }, // not offered as dubbed … typed through "other" is refused by the pair check
  { match: /^Settings — Step 1/, value: "ignorelang" },
  { match: /Language to IGNORE/, value: "ru" },
  { match: /^Settings — Step 1/, value: "back" },
  // saved voices (Settings → Step 3)
  { match: /^Settings$/, value: "voice" },
  { match: /^Settings — Step 3/, value: "voices" },
  { match: /Saved voices: 0/, value: "default" },     // nothing saved yet → told so, menu again
  { match: /Saved voices: 0/, value: "add" },
  { match: /Recording path/, value: rec },
  { match: /Do you have the right/, value: false },    // refuses → nothing saved
  { match: /Saved voices: 0/, value: "add" },
  { match: /Recording path/, value: rec },
  { match: /Do you have the right/, value: true },
  { match: /A name for this voice/, value: "Ahmad / Lesson 1" },
  { match: /Saved voices: 1/, value: "default" },
  { match: /Which voice\?/, value: "Ahmad Lesson 1" },
  { match: /Saved voices: 1/, value: "back" },
  // v1.0.0: dubbing style, picture slow-down, silence borrowing, short lines
  { match: /^Settings — Step 3/, value: "fitting" },
  { match: /Dubbing style and fitting/, value: "style" },
  { match: /^Dubbing style$/, value: "natgeo" },
  { match: /Dubbing style and fitting/, value: "natgeo" },
  { match: /How many LU quieter/, value: 10 },
  { match: /Final loudness of the whole mix/, value: -23 },
  { match: /True-peak ceiling/, value: -1.5 },
  { match: /Dubbing style and fitting/, value: "slow" },
  { match: /Slow the picture where needed/, value: true },
  { match: /Slowest speed of the picture/, value: 0.8 },
  { match: /Dubbing style and fitting/, value: "borrow" },
  { match: /Borrow silence as the last resort\?/, value: false },
  { match: /Dubbing style and fitting/, value: "short" },
  { match: /marked SHORT for the AI/, value: 0.6 },
  { match: /Two lines may be merged only if/, value: 1.2 },
  { match: /Dubbing style and fitting/, value: "back" },
  { match: /^Settings — Step 3/, value: "back" },
  // v1.3.0: the news style is one of the choices of the dubbing style
  { match: /^Settings$/, value: "voice" },
  { match: /^Settings — Step 3/, value: "fitting" },
  { match: /Dubbing style and fitting/, value: "style" },
  { match: /^Dubbing style$/, value: "news" },
  { match: /Dubbing style and fitting/, value: "back" },
  { match: /^Settings — Step 3/, value: "back" },
  // v1.2.0: "Destroy the tool completely" — a wrong word cancels, and so does a "no" at the last question; nothing is erased either time
  { match: /^Settings$/, value: "destroy" },
  { match: /type DELETE/, value: "yes please" },
  { match: /^Settings$/, value: "destroy" },
  { match: /type DELETE/, value: "DELETE" },
  { match: /Last chance/, value: false },
  { match: /^Settings$/, value: "back" },
  { match: /What do you want to do/, value: "q" },
];

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
const captured = [];
console.log = (...a) => { captured.push(a.join(" ")); };
try { await main(); } finally { console.log = realLog; }
const out = captured.join("\n");
if (globalThis.__ANSWERS.length) console.error(out.slice(-2000));
assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
assert.ok(!/Unscripted/.test(out), out.match(/.*Unscripted.*/)?.[0]);
const s = settings();
// es + off, then "ignore es" refused (same as dub), then dub "ur" refused, then ignore ru
assert.equal(s.dubLang, "es"); assert.equal(s.ignoreLang, "ru");
assert.equal(s.mixStyle, "news"); assert.equal(s.natgeoBackgroundLu, 10); assert.equal(s.natgeoTargetLufs, -23); assert.equal(s.natgeoTruePeakDb, -1.5);
assert.equal(s.videoSlow, true); assert.equal(s.videoSlowMin, 0.8); assert.equal(s.silenceBorrow, false);
assert.equal(s.shortLineSec, 0.6); assert.equal(s.mergeMaxGapSec, 1.2);
assert.match(out, /Spanish is translated and dubbed into Urdu; nothing is ignored/);
assert.match(out, /must be different/);
assert.match(out, /INTO Urdu/);
assert.match(out, /Russian is kept exactly as recorded/);
assert.doesNotMatch(out, /written in the same letters/, "Spanish + Russian: the letters differ, so the mixed-line split applies (any two scripts)");
assert.match(out, /There is no saved voice yet/);
assert.match(out, /Use only voices you have the right to use/);
const dir = path.join(voices, "Ahmad Lesson 1");
assert.ok(fs.existsSync(path.join(dir, "reference.wav")), "the voice was saved under a cleaned name");
assert.equal(fs.readdirSync(voices).length, 1, "the refused attempt saved nothing");
const { getSettings } = await import(pathToFileURL(path.join(proj, "src", "settings.js")).href);
assert.equal(getSettings().voiceProfile, "Ahmad Lesson 1", "the default voice is set (by its cleaned name)");
assert.equal("voiceProfile" in s, false, "the voice name is a private text value: kept encrypted, not in settings.json");
const info = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=channels,sample_rate", "-of", "csv=p=0", path.join(dir, "reference.wav")], { encoding: "utf8" }).trim();
assert.equal(info, "24000,1", "the saved reference is mono 24 kHz");
assert.ok(fs.existsSync(path.join(proj, "src", "index.js")) && fs.existsSync(voices), "cancelled destroy erased nothing");
assert.ok(fs.existsSync(process.env.AWASIL_SETTINGS_PATH), "the keys file is still there");
assert.equal((out.match(/Cancelled — nothing was erased/g) || []).length, 2);
console.log("smoke-settings test passed — two language options (incl. off and refused pairs) → saved voices: add (rights confirm) → default → destroy cancelled twice");
