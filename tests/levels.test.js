// Levels: threshold that fits the recording, and sound that no line covers (English words that slipped through).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const L = await import("../src/pipeline/levels.js");
const { ffmpeg, measureLufs } = await import("../src/utils/ffmpeg.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }
const frames = (spec) => { // [[seconds, db], …] → 50 ms frames
  const out = []; let t = 0;
  for (const [d, db] of spec) for (let i = 0; i < Math.round(d / 0.05); i++) { out.push({ t: Math.round(t * 100) / 100, db }); t += 0.05; }
  return out;
};

console.log("parsing / thresholds");
await test("ametadata output → frames (-inf becomes -100)", () => {
  const f = L.parseFrameLevels("frame:0    pts:0       pts_time:0\nlavfi.astats.Overall.RMS_level=-inf\nframe:1    pts:800     pts_time:0.05\nlavfi.astats.Overall.RMS_level=-44.64\n");
  assert.deepEqual(f, [{ t: 0, db: -100 }, { t: 0.05, db: -44.64 }]);
});
await test("auto threshold sits between the noise floor and the speech level; a flat file falls back", () => {
  const f = frames([[3, -60], [3, -25], [3, -60]]);
  const r = L.autoThreshold(f);
  assert.equal(r.auto, true); assert.ok(r.db > -55 && r.db < -40, r.db);
  assert.deepEqual(L.autoThreshold(frames([[5, -30], [5, -28]]), -35), { db: -35, noise: -30, speech: -28, auto: false });
  assert.equal(L.autoThreshold([]).db, -35);
});
await test("sound regions bridge tiny gaps and drop clicks", () => {
  const f = frames([[1, -80], [0.5, -20], [0.1, -80], [0.5, -20], [1, -80], [0.05, -20], [1, -80]]);
  const r = L.soundRegions(f, -40);
  assert.equal(r.length, 1); assert.ok(Math.abs(r[0].start - 1) < 0.06 && Math.abs(r[0].end - 2.15) < 0.1, JSON.stringify(r));
});

console.log("uncovered sound");
const spec = [[1, -70], [1.5, -22], [0.7, -70], [0.3, -30], [0.7, -70], [1.5, -22], [0.5, -70], [0.4, -62], [0.5, -70]];
// 0–1 silence · 1–2.5 speech (covered) · 2.5–3.2 silence · 3.2–3.5 a QUIET word (uncovered) · 3.5–4.2 silence · 4.2–5.7 speech (covered) · … · 6.4–6.8 faint room noise
const fr = frames(spec);
const units = [{ start: 0.95, end: 2.6 }, { start: 4.15, end: 5.8 }];
await test("a quiet word between two covered lines is found; faint room noise is ignored", () => {
  const u = L.uncoveredSound(fr, units, { thr: -40 });
  assert.equal(u.length, 1, JSON.stringify(u));
  assert.ok(Math.abs(u[0].start - 3.2) < 0.1 && Math.abs(u[0].end - 3.5) < 0.1, JSON.stringify(u));
});
await test("nothing uncovered when every sound is inside a line", () => {
  assert.deepEqual(L.uncoveredSound(fr, [...units, { start: 3.1, end: 3.6 }], { thr: -40 }), []);
});
await test("the part of a sound that lies outside a line is reported (a tail that a line cut short)", () => {
  const u = L.uncoveredSound(frames([[1, -70], [2, -22], [1, -70]]), [{ start: 0.95, end: 2.4 }], { thr: -40 });
  assert.equal(u.length, 1); assert.ok(Math.abs(u[0].start - 2.4) < 0.1 && Math.abs(u[0].end - 3.0) < 0.1, JSON.stringify(u));
});

console.log("real audio");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-levels-"));
// room noise at about -50 dB under: 1 s · loud 1 s tone · 0.6 s · a QUIET 0.35 s "word" · 0.6 s · loud 1 s tone · 1 s
const wav = path.join(tmp, "a.wav");
await ffmpeg(["-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=1", "-f", "lavfi", "-i", "sine=f=300:r=16000:d=1,volume=0.4", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=0.6", "-f", "lavfi", "-i", "sine=f=500:r=16000:d=0.35,volume=0.12",
  "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=0.6", "-f", "lavfi", "-i", "sine=f=300:r=16000:d=1,volume=0.4", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono:d=1", "-f", "lavfi", "-i", "anoisesrc=d=5.55:c=white:a=0.003:r=16000",
  "-filter_complex", "[0][1][2][3][4][5][6]concat=n=7:v=0:a=1[s];[s][7]amix=inputs=2:duration=first:normalize=0[o]", "-map", "[o]", "-c:a", "pcm_s16le", wav]);
const fl = await L.frameLevels(wav);
await test("frame levels cover the whole file at 50 ms", () => assert.ok(Math.abs(fl.length * 0.05 - 5.55) < 0.2, fl.length));
const th = L.autoThreshold(fl);
await test("the auto threshold fits the recording (noise ≈ -55 dB, speech ≈ -29 dB; the quiet word ≈ -40 dB sits under a fixed -35 dB)", () => {
  assert.equal(th.auto, true); assert.ok(th.noise < -45 && th.speech > -35, JSON.stringify(th)); assert.ok(th.db > -50 && th.db < -28, th.db);
});
await test("the quiet word that a fixed -35 dB threshold would treat as silence is found as uncovered", () => {
  const covered = [{ start: 0.95, end: 2.1 }, { start: 3.55, end: 4.7 }];
  const u = L.uncoveredSound(fl, covered, { thr: th.db });
  assert.ok(u.some((x) => x.start > 2.3 && x.end < 3.5 && x.end - x.start >= 0.2), JSON.stringify(u));
});
await test("LUFS: a louder tone measures higher; too-short / silent audio gives null", async () => {
  const q = path.join(tmp, "q.wav"), l = path.join(tmp, "l.wav"), s = path.join(tmp, "s.wav");
  await ffmpeg(["-f", "lavfi", "-i", "sine=f=300:r=48000:d=2,volume=0.05", "-c:a", "pcm_s16le", q]);
  await ffmpeg(["-f", "lavfi", "-i", "sine=f=300:r=48000:d=2,volume=0.5", "-c:a", "pcm_s16le", l]);
  await ffmpeg(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=2", "-c:a", "pcm_s16le", s]);
  const a = await measureLufs(q), b = await measureLufs(l);
  assert.ok(Math.abs(b - a - 20) < 0.7, `${a} ${b}`); assert.equal(await measureLufs(s), null);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
