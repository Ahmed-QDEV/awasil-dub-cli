// v1.2.2: joining close English stretches into one line; shortening the voice's own pauses before speeding it up
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { spawnSync } from "node:child_process";
import { buildScript, linesOf } from "../src/pipeline/promptBuilder.js";
import * as P from "../src/pipeline/pauses.js";
import { planSchedule } from "../src/pipeline/schedule.js";
import { prepareUrdu } from "../src/pipeline/assemble.js";
import config from "../src/config.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const U = (id, start, end, text, lang = "en") => ({ id, start, end, text, lang });

console.log("joining (promptBuilder.buildScript)");
await test("stretches closer than the limit become one line; a longer gap, a kept recording, the size limits and 'off' keep them apart", () => {
  const u = [U("a", 0, 2, "One"), U("b", 2.3, 4, "two"), U("c", 4.4, 6, "three"), U("d", 7, 8, "four")];
  const on = buildScript(u, { joinGapSec: 0.5 });
  assert.equal(on.length, 2); assert.equal(on[0].id, "L001"); assert.equal(on[0].text, "One two three"); assert.equal(on[0].start, 0); assert.equal(on[0].end, 6); assert.equal(on[0].enSec, 6);
  assert.equal(on[0].joined, 3); assert.deepEqual(on[0].unitIds, ["a", "b", "c"]); assert.equal(on[1].id, "L002"); assert.equal(on[1].text, "four");
  assert.equal(buildScript(u).length, 4, "off by default: nothing changes for old callers"); assert.equal(buildScript(u, { joinGapSec: 0 }).length, 4);
  assert.equal(buildScript(u, { joinGapSec: 0.2 }).length, 4);
  assert.equal(buildScript([U("a", 0, 2, "x"), U("k", 2.1, 3, "", "ar"), U("b", 3.2, 4, "y")], { joinGapSec: 0.5 }).length, 3, "a kept recording in between: never joined across it");
  assert.equal(buildScript(u, { joinGapSec: 0.5, joinMaxLines: 2 }).length, 3, "at most 2 stretches in a line");
  assert.equal(buildScript(u, { joinGapSec: 0.5, joinMaxSec: 4.5 }).length, 3, "…and at most this many seconds");
  assert.equal(linesOf(buildScript(u, { joinGapSec: 0.5 })).length, 2);
});
await test("unordered units are sorted first; empty text is not glued; the default settings join at 0.5 s", () => {
  const items = buildScript([U("b", 2.2, 3, "two"), U("a", 0, 2, "one")], { joinGapSec: 0.5 }); assert.equal(items[0].text, "one two");
  assert.equal(buildScript([U("a", 0, 1, "x"), U("b", 1.1, 2, "")], { joinGapSec: 0.5 }).length, 2);
  assert.equal(config.defaults.joinGapSec, 0.5); assert.equal(config.defaults.squeezePauses, true); assert.equal(config.defaults.pauseFloorSec, 0.18);
});

console.log("pauses.js");
await test("inner pauses: edges and breath gaps are not pauses; the elastic seconds; the kept length removes exactly what is asked", () => {
  const sil = [{ start: 0, end: 0.2 }, { start: 1, end: 1.6 }, { start: 2.5, end: 2.58 }, { start: 3, end: 3.3 }, { start: 5.9, end: 6 }];
  const p = P.innerPauses(sil, 6); assert.deepEqual(p, [{ start: 1, end: 1.6 }, { start: 3, end: 3.3 }]);
  assert.ok(Math.abs(P.elasticOf(p, 0.18) - (0.42 + 0.12)) < 1e-9);
  const keep = P.keepFor(p, 0.3, 0.18); const removed = p.reduce((a, x) => a + Math.max(0, x.end - x.start - keep), 0);
  assert.ok(Math.abs(removed - 0.3) < 1e-6, `removed ${removed}`); assert.ok(keep > 0.18 && keep < 0.6);
  assert.equal(P.keepFor(p, 5, 0.18), 0.18, "more than they can give → every pause goes to the floor");
  assert.equal(P.squeezeGraph(p, 0, 6), null); assert.equal(P.squeezeGraph([], 0.3, 6), null);
  const g = P.squeezeGraph(p, 0.3, 6); assert.match(g.graph, /concat=n=\d+:v=0:a=1\[out\]/); assert.ok(Math.abs(g.saved - 0.3) < 1e-6);
});
const haveFf = spawnSync("ffmpeg", ["-version"]).status === 0;
if (!haveFf) console.log("  - real-ffmpeg pause tests skipped (no ffmpeg)");
else {
  const d = tmp("pz-"); const wav = path.join(d, "talk.wav");
  // 0.5 s tone · 0.7 s silence · 0.5 s tone · 0.3 s silence · 0.5 s tone  = 2.5 s
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=300:d=0.5:r=48000", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=0.7", "-f", "lavfi", "-i", "sine=f=400:d=0.5:r=48000",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=0.3", "-f", "lavfi", "-i", "sine=f=500:d=0.5:r=48000", "-filter_complex", "[0][1][2][3][4]concat=n=5:v=0:a=1,aformat=sample_fmts=s16:channel_layouts=stereo", wav], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  const dur = (f) => parseFloat(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", f], { encoding: "utf8" }).stdout);
  await test("real audio: the two pauses are measured; cutting a squeeze removes that much and leaves the speech untouched", async () => {
    const pz = await P.measurePauses(wav, dur(wav));
    assert.equal(pz.length, 2); assert.ok(Math.abs((pz[0].end - pz[0].start) - 0.7) < 0.05); assert.ok(Math.abs((pz[1].end - pz[1].start) - 0.3) < 0.05);
    const g = P.squeezeGraph(pz, 0.4, dur(wav)); const out = path.join(d, "sq.wav");
    const q = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", wav, "-filter_complex", g.graph, "-map", "[out]", out], { encoding: "utf8" }); assert.equal(q.status, 0, q.stderr);
    assert.ok(Math.abs(dur(wav) - dur(out) - 0.4) < 0.03, `took ${dur(wav) - dur(out)}`);
    const after = await P.measurePauses(out, dur(out)); assert.equal(after.length, 2); assert.ok(after.every((x) => x.end - x.start >= 0.17), "no pause below the floor");
    const all = P.squeezeGraph(pz, 9, dur(wav)); const out2 = path.join(d, "sq2.wav");
    assert.equal(spawnSync("ffmpeg", ["-y", "-v", "error", "-i", wav, "-filter_complex", all.graph, "-map", "[out]", out2]).status, 0);
    assert.ok(Math.abs(dur(out2) - (2.5 - 0.52 - 0.12)) < 0.05, `floor everywhere: ${dur(out2)}`);
  });
  await test("prepareUrdu measures the pauses only when asked, and reports the seconds that could be shortened", async () => {
    const files = new Map([["u0001", wav]]);
    const off = await prepareUrdu({ ttsFiles: files, rawDir: path.join(d, "raw0") }); assert.deepEqual(off.get("u0001").pauses, []); assert.equal(off.get("u0001").elastic, 0);
    const on = await prepareUrdu({ ttsFiles: files, rawDir: path.join(d, "raw1"), pauses: true, pauseFloor: 0.18 });
    const v = on.get("u0001"); assert.equal(v.pauses.length, 2); assert.ok(Math.abs(v.elastic - (0.52 + 0.12)) < 0.1, `elastic ${v.elastic}`);
  });
}

console.log("schedule.js — the pauses are used before any speed-up");
await test("a clip 0.4 s too long: with enough pause it fits at normal speed; with a little it is sped up for the rest; without any it is sped up for all of it", () => {
  const ev = [{ type: "ur", ttsId: "u1", lineId: "L1", start: 0, end: 4 }, { type: "keep", start: 6, end: 9 }];
  const dur = new Map([["u1", 6.0]]); // room: from 0 to 6 − pause-before-recitation
  const base = { mode: "fit", cap: 1.5, guard: 0.06, minGap: 0.12, audioDuration: 10, gapBeforeKeep: 0.5, gapBeforeKeepMin: 0.5, gapBetween: 0.3 };
  const none = planSchedule(ev, dur, base)[0]; assert.ok(none.tempo > 1.05); assert.equal(none.squeezeSec, 0);
  const lots = planSchedule(ev, dur, { ...base, elastic: new Map([["u1", 2]]) })[0]; assert.ok(lots.tempo <= 1.0005, `tempo ${lots.tempo}`); assert.ok(lots.squeezeSec > 0.4 && lots.squeezeSec < 0.7, `squeeze ${lots.squeezeSec}`); assert.equal(lots.rawDur, 6);
  assert.ok(lots.end <= 5.5 + 1e-6, "ends before the wall");
  const some = planSchedule(ev, dur, { ...base, elastic: new Map([["u1", 0.2]]) })[0]; assert.equal(Math.round(some.squeezeSec * 100) / 100, 0.2); assert.ok(some.tempo > 1 && some.tempo < none.tempo, "still sped up, but less");
  const test = planSchedule(ev, dur, { ...base, mode: "test", elastic: new Map([["u1", 2]]) })[0]; assert.equal(test.squeezeSec, 0, "the listening draft never shortens pauses");
  const fits = planSchedule(ev, new Map([["u1", 3]]), { ...base, elastic: new Map([["u1", 2]]) })[0]; assert.equal(fits.squeezeSec, 0, "a clip that fits is left alone");
});

console.log(`\n${passed} test(s) passed`);
