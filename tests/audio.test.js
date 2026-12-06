// Real ffmpeg: the dubbed audio is built ON the original timeline.
//   original: 0–3 s English (300 Hz) · 3–4 pause · 4–6 Arabic (880 Hz) · 6–7 pause · 7–9 English (300 Hz)
// Verifies: length unchanged · everything outside the replaced English is BIT-IDENTICAL to the original ·
//           Urdu sits where the English was · speed-up · cut-off at the kept speech · overlap only in test mode.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { ffmpeg, probeDuration, measureLufs } = await import("../src/utils/ffmpeg.js");
const { prepareUrdu, speechTargetLufs, renderDub } = await import("../src/pipeline/assemble.js");
const { planSchedule } = await import("../src/pipeline/schedule.js");
const { parseSilences, buildChunks } = await import("../src/pipeline/chunker.js");
const { readWavInfo } = await import("../src/pipeline/mixer.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-audio-"));
let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }

const orig = path.join(tmp, "orig.wav");
await ffmpeg(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2",
  "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]",
  "-map", "[o]", "-c:a", "pcm_s16le", orig]);

console.log("chunking real audio");
await test("silencedetect + buildChunks find the 3 speech regions", async () => {
  const sd = await ffmpeg(["-i", orig, "-af", "silencedetect=noise=-35dB:d=0.12", "-f", "null", "-"]);
  const c = buildChunks(parseSilences(sd.stderr, 9), 9, { minPause: 0.35 });
  assert.equal(c.length, 3);
  assert.ok(Math.abs(c[1].speechStart - 4) < 0.1 && Math.abs(c[1].speechEnd - 6) < 0.1, JSON.stringify(c[1]));
});

const mkTts = async (id, secs) => {
  const f = path.join(tmp, `${id}.mp3`);
  await ffmpeg(["-f", "lavfi", "-i", `sine=f=200:d=${secs}`, "-af", "volume=0.2,adelay=500|500,apad=pad_dur=0.5", "-c:a", "libmp3lame", f]);
  return f;
};
const events = [
  { id: "p1", type: "ur", ttsId: "u0001", lineId: "L001", text: "x", start: 0, end: 3 },
  { id: "p2", type: "keep", lang: "ar", start: 4, end: 6 },
  { id: "p3", type: "ur", ttsId: "u0002", lineId: "L002", text: "y", start: 7, end: 9 },
];
const S = { guard: 0.06, minGap: 0.12, audioDuration: 9 };

// raw s16 samples of [t0, t1) of a wav (decoded by ffmpeg, so mp3 or wav both work)
const pcm = async (file, t0, t1) => {
  const o = path.join(tmp, `s_${Math.random().toString(36).slice(2)}.raw`);
  await ffmpeg(["-ss", String(t0), "-t", String(t1 - t0), "-i", file, "-f", "s16le", "-ar", "48000", "-ac", "2", o]);
  return fs.readFileSync(o);
};
const rms = (buf) => { let a = 0; const n = buf.length / 2; for (let i = 0; i < n; i++) { const v = buf.readInt16LE(i * 2); a += v * v; } return Math.sqrt(a / n); };

console.log("assembly");
const prepared = await prepareUrdu({ ttsFiles: new Map([["u0001", await mkTts("u0001", 1)], ["u0002", await mkTts("u0002", 2)]]), rawDir: path.join(tmp, "raw") });
await test("Urdu edge silence is trimmed (1.0 s speech from a 2.0 s file)", () => {
  assert.ok(Math.abs(prepared.get("u0001").duration - 1.0) < 0.15); assert.ok(Math.abs(prepared.get("u0002").duration - 2.0) < 0.15);
});
const urDur = new Map([...prepared].map(([id, v]) => [id, v.duration]));
const target = await speechTargetLufs({ events, originalAudio: orig, probeDir: path.join(tmp, "probe") });
await test("the loudness target is that of the KEPT speech (the Arabic), not of the English being replaced", () => {
  assert.equal(target.basis, "kept"); assert.ok(target.lufs < 0 && target.lufs > -60, target.lufs);
});

const render = async (mode, extra = {}) => {
  const plan = planSchedule(events, urDur, { ...S, mode, ...extra });
  const out = path.join(tmp, `${mode}.wav`);
  const r = await renderDub({ plan, events, prepared, originalAudio: orig, workDir: path.join(tmp, `w_${mode}`), outPath: out, target: target.lufs });
  return { plan, out, ...r };
};
const fit = await render("fit");
await test("the dubbed audio has exactly the original length", () => assert.ok(Math.abs(fit.duration - 9) < 0.02, fit.duration));
await test("pause, Arabic, pause (3.0–7.0 s) are BIT-IDENTICAL to the original", async () => {
  const a = await pcm(orig, 3.0, 7.0); const b = await pcm(fit.out, 3.0, 7.0);
  assert.equal(Buffer.compare(a, b), 0, "samples differ");
});
await test("Urdu replaces the English: English tone gone, Urdu present at the same place", async () => {
  const o = await pcm(orig, 0.2, 0.9); const d = await pcm(fit.out, 0.2, 0.9);
  assert.ok(Buffer.compare(o, d) !== 0);
  // 200 Hz Urdu stand-in vs the 300 Hz English: the dubbed span must carry sound (clip is 1 s long, starts at 0)
  assert.ok(rms(d) > 500, rms(d));
});
await test("after the Urdu ends inside its span, the rest of the span is silent (English removed, not left behind)", async () => {
  const tail = await pcm(fit.out, 1.3, 2.9); // Urdu is ~1 s long and starts at 0
  assert.ok(rms(tail) < 5, rms(tail));
});
await test("a clip that is sped up ends earlier (×1.25 on the 2 s clip)", async () => {
  const f = await render("global", { globalTempo: 1.25 });
  assert.ok(Math.abs(f.duration - 9) < 0.02);
  assert.ok(Math.abs(f.plan[1].end - f.plan[1].start - 2.0 / 1.25) < 0.15, JSON.stringify(f.plan[1]));
  const late = await pcm(f.out, 7 + 2.0 / 1.25 + 0.15, 8.9); assert.ok(rms(late) < 5, rms(late));
});

console.log("never into the kept speech");
const longUrdu = new Map([["u0001", 6.0], ["u0002", 1.0]]); // first clip is 6 s but only ~4 s of room before the Arabic
const preparedLong = new Map(prepared);
preparedLong.set("u0001", { ...prepared.get("u0001"), duration: 6.0 });
await ffmpeg(["-f", "lavfi", "-i", "sine=f=200:d=6", "-af", "volume=0.2", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", path.join(tmp, "raw", "long.wav")]);
preparedLong.set("u0001", { rawPath: path.join(tmp, "raw", "long.wav"), duration: 6.0, lufs: prepared.get("u0001").lufs });
const renderLong = async (mode) => {
  const plan = planSchedule(events, longUrdu, { ...S, mode, cap: 1.35 });
  const out = path.join(tmp, `long_${mode}.wav`);
  await renderDub({ plan, events, prepared: preparedLong, originalAudio: orig, workDir: path.join(tmp, `wl_${mode}`), outPath: out, target: target.lufs });
  return { plan, out };
};
const cut = await renderLong("fit");
await test("fit: an over-long clip is cut off before the Arabic; the Arabic (and pauses) stay bit-identical", async () => {
  assert.equal(cut.plan[0].status, "cut");
  assert.equal(Buffer.compare(await pcm(orig, 4.0, 7.0), await pcm(cut.out, 4.0, 7.0)), 0);
  assert.ok(rms(await pcm(cut.out, 3.3, 3.9)) > 500); // Urdu runs right up to just before the guard
});
const over = await renderLong("test");
await test("test mode: the same clip is NOT cut — it overlaps the Arabic so you can hear all of it", async () => {
  assert.equal(over.plan[0].status, "overlap");
  assert.notEqual(Buffer.compare(await pcm(orig, 4.0, 5.5), await pcm(over.out, 4.0, 5.5)), 0);
});

console.log("loudness matched to the kept Arabic");
// original: English 300 Hz LOUD · pause · Arabic 880 Hz QUIET (the speech that stays) · pause · English LOUD.  The Urdu stand-in is much louder than the Arabic.
const orig2 = path.join(tmp, "orig2.wav");
await ffmpeg(["-f", "lavfi", "-i", "sine=f=300:r=48000:d=3,volume=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:r=48000:d=2,volume=0.6",
  "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:r=48000:d=2,volume=3",
  "-filter_complex", "[0]aformat=channel_layouts=stereo[a];[2]aformat=channel_layouts=stereo[c];[4]aformat=channel_layouts=stereo[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", "-c:a", "pcm_s16le", orig2]);
const loud = path.join(tmp, "loud.mp3");
await ffmpeg(["-f", "lavfi", "-i", "sine=f=200:d=2.6,volume=4", "-af", "adelay=300|300", "-c:a", "libmp3lame", loud]);
const prep2 = await prepareUrdu({ ttsFiles: new Map([["u0001", loud], ["u0002", loud]]), rawDir: path.join(tmp, "raw3") });
const tgt2 = await speechTargetLufs({ events, originalAudio: orig2, probeDir: path.join(tmp, "probe2") });
const dur2 = new Map([...prep2].map(([id, v]) => [id, v.duration]));
const plan2 = planSchedule(events, dur2, { ...S, mode: "fit" });
const out2 = path.join(tmp, "m2.wav");
await renderDub({ plan: plan2, events, prepared: prep2, originalAudio: orig2, workDir: path.join(tmp, "w2"), outPath: out2, target: tgt2.lufs });
const cutWav = async (file, t0, t1, name) => { const f = path.join(tmp, name); await ffmpeg(["-ss", String(t0), "-t", String(t1 - t0), "-i", file, "-c:a", "pcm_s16le", f]); return f; };
await test("the Urdu comes out as loud as the kept Arabic (within 1.5 LU), though the raw Urdu was far louder", async () => {
  const raw = prep2.get("u0001").lufs;
  const arabic = await measureLufs(await cutWav(out2, 4.2, 5.8, "ar.wav"));
  const urdu = await measureLufs(await cutWav(out2, 0.4, 2.4, "ur.wav"));
  assert.ok(raw - arabic > 10, `the raw Urdu should be much louder than the Arabic: ${raw} vs ${arabic}`);
  assert.ok(Math.abs(urdu - arabic) < 1.5, `urdu ${urdu} LUFS vs arabic ${arabic} LUFS`);
});
await test("the Arabic itself is not touched by the level matching (still bit-identical)", async () => {
  assert.equal(Buffer.compare(await pcm(orig2, 3.0, 7.0), await pcm(out2, 3.0, 7.0)), 0);
});
await test("with nothing kept, the English being replaced is the reference", async () => {
  const onlyEn = [{ id: "p1", type: "ur", ttsId: "u0001", lineId: "L001", text: "x", start: 0, end: 3 }];
  const t = await speechTargetLufs({ events: onlyEn, originalAudio: orig2, probeDir: path.join(tmp, "probe3") });
  assert.equal(t.basis, "replaced"); assert.equal((await speechTargetLufs({ events: [], originalAudio: orig2, probeDir: path.join(tmp, "probe4") })).basis, "default");
});

console.log("wav reader");
await test("readWavInfo finds the data chunk of an ffmpeg file", () => {
  const fd = fs.openSync(orig, "r"); const i = readWavInfo(fd); fs.closeSync(fd);
  assert.deepEqual([i.channels, i.rate, i.bits], [2, 48000, 16]); assert.ok(Math.abs(i.dataBytes / 4 / 48000 - 9) < 0.01);
});
await test("silent TTS file is rejected clearly", async () => {
  const f = path.join(tmp, "u0009.mp3");
  await ffmpeg(["-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "1", "-c:a", "libmp3lame", f]);
  await assert.rejects(prepareUrdu({ ttsFiles: new Map([["u0009", f]]), rawDir: path.join(tmp, "raw2") }), /silent or empty/);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
