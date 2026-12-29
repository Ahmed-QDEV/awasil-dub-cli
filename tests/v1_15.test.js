// The finished dub is audible whatever the room matching adds (real ffmpeg); answers typed with an Arabic keyboard; phrases nobody said.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { renderDub } from "../src/pipeline/assemble.js";
import { readYesNo, westernDigits } from "../src/utils/keyboard.js";
import { removeInventedText } from "../src/pipeline/invented.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubmix-"));
const at = (n) => path.join(dir, n);
const make = (name, filter, sec) => { execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", filter, "-t", String(sec), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", at(name)]); return at(name); };
/** Peak level in dB of a part of a file. */
const peak = (file, from, sec) => {
  const raw = execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", String(from), "-t", String(sec), "-i", file, "-f", "s16le", "-ac", "1", "-"], { maxBuffer: 1 << 26 });
  let m = 1;
  for (let i = 0; i + 1 < raw.length; i += 2) m = Math.max(m, Math.abs(raw.readInt16LE(i)));
  return 20 * Math.log10(m / 32768);
};

const original = make("original.wav", "sine=f=880:r=48000,volume=0.5", 12);
const voice = make("voice.wav", "sine=f=300:r=48000,volume=3", 3);
const silence = make("silent.wav", "anullsrc=r=48000:cl=stereo", 3);
const events = [{ type: "ur", start: 2, end: 8, ttsId: "u0001" }];
const plan = [{ ttsId: "u0001", start: 2, maxEnd: 8, tempo: 1 }];
const prepared = (raw, lufs) => new Map([["u0001", { rawPath: raw, lufs, duration: 3, pauses: [] }]]);
const render = (p, room, name) => renderDub({ plan, events, prepared: p, originalAudio: original, workDir: at("build"), outPath: at(name), target: -20, room, toneEq: "equalizer=f=1000:width_type=o:width=1:g=4.5" });

await test("with the reverb of a room that rings, the dubbed voice keeps its level and gets a tail", async () => {
  await render(prepared(voice, -20), null, "dry.wav");
  const dry = peak(at("dry.wav"), 2.5, 2);
  await render(prepared(voice, -20), { reverb: { rt60: 1.5, wet: 0.35, irFile: make("ir.wav", "anoisesrc=d=1.5:r=48000:a=0.5", 1.5) } }, "wet.wav");
  const wet = peak(at("wet.wav"), 2.5, 2);
  assert.ok(dry > -20, `dry voice ${dry}`);
  assert.ok(Math.abs(wet - dry) < 4, `voice with reverb ${wet.toFixed(1)} dB, without ${dry.toFixed(1)} dB`);
  assert.ok(peak(at("wet.wav"), 5.03, 0.1) > -50, "an echo is heard just after the voice stops");
  assert.ok(peak(at("dry.wav"), 5.03, 0.1) < -60, "without reverb nothing follows the voice");
});

await test("a line that would come out silent stops the render with its name", async () => {
  await assert.rejects(render(prepared(silence, null), null, "none.wav"), /u0001.*silent/);
  assert.equal(fs.existsSync(at("none.wav")), false, "no dub with a hole in it is written");
});

await test("Y and N are understood with the keyboard set to Arabic, and Arabic digits are digits", () => {
  assert.equal(readYesNo("غ", false), true); assert.equal(readYesNo("ى", true), false); assert.equal(readYesNo("Y", false), true);
  assert.equal(readYesNo("", true), true); assert.equal(readYesNo("x", true), null); assert.equal(westernDigits("١٢۳"), "123");
});

await test("an invented phrase is removed; a text without one is untouched", () => {
  assert.equal(removeInventedText("اشتركوا في القناة"), "");
  assert.equal(removeInventedText("هذا درس. اشتركوا في القناة"), "هذا درس.");
  assert.equal(removeInventedText("Subscribe  to the  channel"), "Subscribe  to the  channel");
});

console.log(`\n${passed} test(s) passed.`);
