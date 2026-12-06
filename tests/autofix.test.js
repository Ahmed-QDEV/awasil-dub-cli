// Real audio, NO transcription engine: a mixed line is split using only its text and the pauses of the original audio.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-autofix-"));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.WHISPER_BIN = "definitely-not-installed"; // proves no engine is used
const { createJob, jobPath } = await import("../src/jobs.js");
const { repairMixed, measurePace } = await import("../src/pipeline/autofix.js");
const { renderReview, parseReview } = await import("../src/pipeline/reviewFile.js");
const { default: config } = await import("../src/config.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);

// original: 0.3 s silence · English 2.0 s (300 Hz) · 0.25 s pause · Arabic 1.5 s (880 Hz) · 0.3 s silence   (4.35 s)
const job = createJob(path.join(tmp, "x.wav"));
ff(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.3", "-f", "lavfi", "-i", "sine=f=300:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.25", "-f", "lavfi", "-i", "sine=f=880:d=1.5", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.3",
  "-filter_complex", "[0]aformat=channel_layouts=stereo[a];[1]aformat=channel_layouts=stereo,aresample=48000[b];[2]aformat=channel_layouts=stereo[c];[3]aformat=channel_layouts=stereo,aresample=48000[d];[4]aformat=channel_layouts=stereo[e];[a][b][c][d][e]concat=n=5:v=0:a=1[o]",
  "-map", "[o]", "-c:a", "pcm_s16le", jobPath(job, "original_audio.wav")]);

const units = [
  { id: "u001", lang: "en", start: 0, end: 4.35, text: "Now look at the word الرحمن", uncertain: true }, // mixed
  { id: "u002", lang: "en", start: 6, end: 9, text: "Can I stop anywhere here?", uncertain: false },      // clean: must stay exactly as it is
  { id: "u003", lang: "ar", start: 10, end: 12, text: "", uncertain: false },                           // hidden confident Arabic
];
const r = await repairMixed({ job, units, settings: { ...config.defaults } });

await test("the mixed line is split into English then Arabic, the cut in the real pause (2.3–2.55 s)", () => {
  assert.equal(r.fixed.length, 1); assert.deepEqual(r.failed, []);
  const [en, ar] = r.fixed[0].after;
  assert.deepEqual([en.lang, ar.lang], ["en", "ar"]);
  assert.ok(Math.abs(en.end - 2.425) < 0.06, en.end);
  assert.equal(en.end, ar.start); assert.equal(en.start, 0); assert.equal(ar.end, 4.35);
  assert.equal(en.text, "Now look at the word"); assert.equal(ar.text, "الرحمن");
  assert.ok(en.snapped && ar.snapped);
});
await test("other lines are untouched; ids are renumbered; new lines are marked uncertain", () => {
  assert.deepEqual(r.units.map((u) => u.id), ["u001", "u002", "u003", "u004"]);
  assert.deepEqual(r.units.map((u) => u.lang), ["en", "ar", "en", "ar"]);
  assert.deepEqual([r.units[2].start, r.units[2].end, r.units[2].text], [6, 9, "Can I stop anywhere here?"]);
  assert.deepEqual(r.units.map((u) => u.uncertain), [true, true, false, false]);
});
await test("written back to the review file and read again, the repaired lines keep their ? and the times survive", () => {
  const { units: back, issues } = parseReview(renderReview(r.units, { source: "x.wav", duration: 12 }), { duration: 12 });
  assert.deepEqual(issues, []);
  assert.deepEqual(back.map((u) => u.uncertain), [true, true, false, false]);
  assert.deepEqual(back.map((u) => [u.lang, u.start, u.end]), r.units.map((u) => [u.lang, u.start, u.end]));
});
await test("nothing mixed → nothing changed, no audio work", async () => {
  const same = await repairMixed({ job, units: units.slice(1), settings: { ...config.defaults } });
  assert.deepEqual(same.units, units.slice(1)); assert.deepEqual(same.fixed, []);
});

// ---- the speaker's pace measured on SOUND time: six clean lines, each = 1.5 s tone · 0.5 s breath · 1.5 s tone (3.0 s of sound in a 3.5 s span)
const job2 = createJob(path.join(tmp, "y.wav"));
{
  const parts = [];
  const units2 = [];
  let t = 0;
  const gap = (d) => { parts.push(["anullsrc=r=48000:cl=stereo", d]); t += d; };
  const tone = (f, d) => { parts.push([`sine=f=${f}:r=48000`, d]); t += d; };
  for (let i = 0; i < 6; i++) {
    const lang = i < 3 ? "en" : "ar";
    gap(1);
    const start = t;
    tone(lang === "en" ? 300 : 880, 1.5); gap(0.5); tone(lang === "en" ? 300 : 880, 1.5);
    units2.push({ id: `u${i + 1}`, lang, start, end: t, text: lang === "en" ? "abcdefghijklmn".repeat(3) : (i === 3 ? "" : "ابجدهوز".repeat(3)), uncertain: false });
  }
  gap(1);
  const args = parts.flatMap(([src, d]) => ["-f", "lavfi", "-t", String(d), "-i", src]);
  ff([...args, "-filter_complex", parts.map((_, i) => `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`).join(";") + ";" + parts.map((_, i) => `[a${i}]`).join("") + `concat=n=${parts.length}:v=0:a=1[o]`, "-map", "[o]", "-c:a", "pcm_s16le", jobPath(job2, "original_audio.wav")]);
  // line 4 (an Arabic line whose text the review file hides) gets its text from the raw transcript
  const raw = units2.map((u) => ({ ...u, text: u.lang === "ar" ? "ابجدهوز".repeat(3) : u.text }));
  const pace = await measurePace({ job: job2, units: units2, rawUnits: raw, settings: { ...config.defaults } });
  await test("pace is measured on SOUND time: 42 English letters / 3.0 s = 14, 21 Arabic letters / 3.0 s = 7 (the 0.5 s breath is not speech)", () => {
    assert.ok(Math.abs(pace.en - 14) < 1.2, pace.en); assert.ok(Math.abs(pace.ar - 7) < 0.8, pace.ar);
    assert.deepEqual(pace.measured, { en: 3, ar: 3 });
  });
}

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
