// Real ffmpeg: a synthetic "block" (tone bursts separated by pauses) is split back into pieces.
//   (a) pauses + text length   (b) listening via the fake engine's word timestamps   (c) edited cuts file
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-blocks-"));
process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.FAKE_BLOCK_WORDS = path.join(tmp, "words.json");
const { splitBlock, exportBlocks, findBlockAudio } = await import("../src/pipeline/blockRun.js");
const { buildBlocks } = await import("../src/pipeline/blocks.js");
const { probeDuration } = await import("../src/utils/ffmpeg.js");
const { default: config } = await import("../src/config.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);

const TEXTS = ["اب ہم اس لفظ کو دیکھتے ہیں", "جس میں مد کا قاعدہ آتا ہے، اور یہ بہت اہم ہے", "اگلا قاعدہ اخفاء کا ہے", "نون ساکن کے بعد حرف آئے"];
const pieces = TEXTS.map((text, i) => ({ type: "ur", ttsId: `u${String(i + 1).padStart(4, "0")}`, text, lineId: `L${i + 1}` }));

// build the audio + the matching "what an ASR would hear"
const PAUSE = 0.7, LEAD = 0.4, COMMA = 0.18, RATE = 0.075;
let t = LEAD;
const inputs = [["-f", "lavfi", "-i", `anullsrc=r=44100:cl=mono:d=${LEAD}`]];
const words = [], mids = [];
TEXTS.forEach((tx, i) => {
  const toks = tx.split(/\s+/);
  const per = ([...tx.replace(/\s/g, "")].length * RATE) / toks.length;
  toks.forEach((w) => {
    inputs.push(["-f", "lavfi", "-i", `sine=f=${300 + 120 * i}:r=44100:d=${per}`]);
    words.push({ word: w.replace("،", ""), start: t, end: t + per });
    t += per;
    if (w.endsWith("،")) { inputs.push(["-f", "lavfi", "-i", `anullsrc=r=44100:cl=mono:d=${COMMA}`]); t += COMMA; }
  });
  inputs.push(["-f", "lavfi", "-i", `anullsrc=r=44100:cl=mono:d=${i < TEXTS.length - 1 ? PAUSE : 0.6}`]);
  if (i < TEXTS.length - 1) mids.push(t + PAUSE / 2);
  t += i < TEXTS.length - 1 ? PAUSE : 0.6;
});
const blockAudio = path.join(tmp, "B01.mp3");
ff([...inputs.flat(), "-filter_complex", `${inputs.map((_, i) => `[${i}:a]aformat=sample_rates=44100:channel_layouts=mono[a${i}]`).join(";")};${inputs.map((_, i) => `[a${i}]`).join("")}concat=n=${inputs.length}:v=0:a=1[o]`, "-map", "[o]", "-c:a", "libmp3lame", blockAudio]);
fs.writeFileSync(process.env.FAKE_BLOCK_WORDS, JSON.stringify({ B01: words.map((w, i) => (i === 4 ? { ...w, word: w.word + "ا" } : w)) })); // one misheard word

const block = buildBlocks(pieces, { maxChars: 5000 })[0];
const settings = { ...config.defaults };
const mk = (n) => { const d = path.join(tmp, n); fs.mkdirSync(path.join(d, "blocks"), { recursive: true }); return d; };

console.log("export");
await test("block files, manifest and stale handling", () => {
  const d = mk("exp"); const bd = path.join(d, "blocks");
  exportBlocks([block], bd, { voice: "ur-PK-AsadNeural", rate: "+0%" });
  assert.equal(fs.readFileSync(path.join(bd, "B01.txt"), "utf8"), block.text);
  fs.copyFileSync(blockAudio, path.join(bd, "B01.mp3"));
  assert.deepEqual(findBlockAudio([block], bd).missing, []);
  const changed = buildBlocks([{ ...pieces[0], text: "کچھ اور" }], { maxChars: 5000 })[0];
  const r = exportBlocks([changed], bd, { voice: "v", rate: "+0%" });
  assert.deepEqual(r.staled, ["B01"]); assert.ok(fs.existsSync(path.join(bd, "_stale", "B01.mp3")));
  assert.deepEqual(findBlockAudio([changed], bd).missing, ["B01"]);
});

const check = async (r, ttsDir) => {
  assert.equal(r.plan.length, 4);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(r.plan[i].end - mids[i]) < 0.06, `cut ${i}: ${r.plan[i].end} vs ${mids[i]}`);
  for (const p of r.plan) {
    const d = await probeDuration(path.join(ttsDir, `${p.id}.wav`));
    assert.ok(Math.abs(d - (p.end - p.start)) < 0.05, `${p.id} duration ${d} vs ${p.end - p.start}`);
  }
  assert.ok(r.plan.every((p) => p.status === "ok"), JSON.stringify(r.plan));
};

console.log("splitting");
const d1 = mk("silence");
await test("(a) pauses + text length cut the block correctly", async () => {
  const r = await splitBlock({ block, audioPath: blockAudio, ttsDir: d1, blocksDir: path.join(d1, "blocks"), workDir: path.join(d1, "w"), settings: { ...settings, blockUseAsr: false } });
  assert.equal(r.method, "length"); await check(r, d1);
  assert.match(fs.readFileSync(r.cutsFile, "utf8"), /u0001  00:00\.\d{3} - 00:\d\d\.\d{3}  OK/);
});
const d2 = mk("asr");
let asrResult;
await test("(b) listening (word timestamps, one misheard word) cuts the block correctly", async () => {
  asrResult = await splitBlock({ block, audioPath: blockAudio, ttsDir: d2, blocksDir: path.join(d2, "blocks"), workDir: path.join(d2, "w"), settings: { ...settings, blockUseAsr: true } });
  assert.equal(asrResult.method, "asr"); assert.deepEqual(asrResult.warnings, []); await check(asrResult, d2);
});
await test("(b2) unusable listening result falls back, with a warning", async () => {
  fs.writeFileSync(process.env.FAKE_BLOCK_WORDS, JSON.stringify({ B01: [{ word: "x", start: 0, end: 1 }] }));
  const d = mk("asrbad");
  const r = await splitBlock({ block, audioPath: blockAudio, ttsDir: d, blocksDir: path.join(d, "blocks"), workDir: path.join(d, "w"), settings: { ...settings, blockUseAsr: true } });
  assert.equal(r.method, "length"); assert.ok(r.warnings.some((w) => /did not match/.test(w)), r.warnings.join("|")); await check(r, d);
});
await test("(c) an edited cuts file is honoured; a broken one is refused", async () => {
  const cuts = asrResult.cutsFile;
  const txt = fs.readFileSync(cuts, "utf8");
  const before = await probeDuration(path.join(d2, "u0001.wav"));
  const first = asrResult.plan[0];
  const shifted = first.end + 0.2; // pretend the user moved cut 1 later (both neighbours)
  const f = (x) => `${String(Math.floor(x / 60)).padStart(2, "0")}:${(x % 60).toFixed(3).padStart(6, "0")}`;
  const edited = txt.replace(`- ${f(first.end)}`, `- ${f(shifted)}`).replace(new RegExp(`u0002  ${f(first.end).replace(".", "\\.")}`), `u0002  ${f(shifted)}`);
  assert.notEqual(edited, txt);
  fs.writeFileSync(cuts, edited);
  const r = await splitBlock({ block, audioPath: blockAudio, ttsDir: d2, blocksDir: path.join(d2, "blocks"), workDir: path.join(d2, "w"), settings, useCutsFile: true });
  assert.equal(r.method, "manual");
  assert.ok(Math.abs((await probeDuration(path.join(d2, "u0001.wav"))) - before - 0.2) < 0.05);
  fs.writeFileSync(cuts, edited.replace(/^u0003  \S+/m, "u0003  00:00.100"));
  await assert.rejects(splitBlock({ block, audioPath: blockAudio, ttsDir: d2, blocksDir: path.join(d2, "blocks"), workDir: path.join(d2, "w"), settings, useCutsFile: true }), (e) => e.code === "CUTS_INVALID");
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
