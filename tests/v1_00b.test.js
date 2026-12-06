// v1.0.0 (second round, 2026-12-04/05): balanced fitting (fitting.js) · the preview window (preview.js) · the machine requirements (requirements.js) · the mixed-line split for any pair of scripts.
import assert from "node:assert/strict";
import { TIER_SHARES, tierLimits, planBalanced, tierSummary } from "../src/pipeline/fitting.js";
import { pickPreviewWindow } from "../src/pipeline/preview.js";
import * as R from "../src/pipeline/requirements.js";
import { stepReport, step3Facts, fileLines, sizeOf } from "../src/pipeline/summary.js";
import { ownUrduCues } from "../src/captions/ownText.js";
import { scriptRuns, wordScript, DEFAULT_SCRIPTS } from "../src/pipeline/mixed.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const ur = (n, start, end) => ({ id: `p${n}`, type: "ur", ttsId: `u${String(n).padStart(4, "0")}`, start, end, text: "x" });
const keep = (start, end) => ({ id: "k", type: "keep", lang: "ar", start, end });
const durs = (...xs) => new Map(xs.map((x, i) => [`u${String(i + 1).padStart(4, "0")}`, x]));
const SCHED = { cap: 1.5, guard: 0.06, minGap: 0.3, gapBetween: 0.3, gapBeforeKeep: 0.45, gapBeforeKeepMin: 0.15, gapAfterKeep: 0.3, borrowSilence: true };

console.log("fitting.js — the three levers are balanced, none is pushed to its limit first");
await test("tier limits: each lever gets a share of its range; the last tier is the full limit", () => {
  assert.deepEqual(TIER_SHARES, [0.5, 0.7, 0.85, 1]);
  const a = tierLimits(0.5, { cap: 1.5, minFactor: 0.85 });
  assert.ok(Math.abs(a.speed - 1.25) < 1e-9 && Math.abs(a.picture - 0.925) < 1e-9 && a.borrow === 0.5);
  const z = tierLimits(1, { cap: 1.5, minFactor: 0.85 });
  assert.ok(Math.abs(z.speed - 1.5) < 1e-9 && Math.abs(z.picture - 0.85) < 1e-9 && z.borrow === 1);
});
await test("a sentence that fits is left alone (gentle tier); a long one is raised only as far as needed; speed never above the cap", () => {
  const ev = [keep(0, 1), ur(1, 3, 6), keep(9, 10)];
  let r = planBalanced({ events: ev, durations: durs(3.2), sched: SCHED, audioDuration: 10, minFactor: 0.85, allowSlow: true });
  assert.equal(r.tierCounts[0], 1);
  assert.equal(r.plan.filter((c) => c.status === "cut").length, 0);
  r = planBalanced({ events: ev, durations: durs(4.4), sched: SCHED, audioDuration: 10, minFactor: 0.85, allowSlow: true });
  assert.equal(r.plan.filter((c) => c.status === "cut").length, 0, "fits with the levers together");
  assert.ok(r.tierCounts.slice(1).some((n) => n > 0) || r.tierCounts[0] === 1);
  for (const c of r.plan) if (c.tempo) assert.ok(c.tempo <= 1.5 + 1e-9);
  for (const w of r.windows) assert.ok(w.factor >= 0.85 - 1e-9);
  assert.match(tierSummary(r), /Balance of the three levers/);
});
await test("without consent the picture is never slowed; a sentence that cannot fit is cut instead of breaking a limit", () => {
  const ev = [keep(0, 1), ur(1, 3, 4), keep(5, 6)];
  const r = planBalanced({ events: ev, durations: durs(6), sched: SCHED, audioDuration: 10, minFactor: 0.85, allowSlow: false });
  assert.equal(r.windows.length, 0);
  assert.equal(r.plan.filter((c) => c.status === "cut").length, 1);
});

console.log("preview.js — the stretch of about 30 s with the most Urdu sentences, never half a sentence");
await test("picks the busiest window, shifts it to 0, keeps whole sentences only", () => {
  const ev = [ur(1, 0, 5), keep(5, 6), ur(2, 40, 44), ur(3, 45, 49), ur(4, 50, 54), keep(54, 56), ur(5, 90, 95)];
  const w = pickPreviewWindow(ev, { sec: 30, duration: 100 });
  assert.deepEqual([...w.ttsIds].sort(), ["u0002", "u0003", "u0004"]);
  assert.equal(w.urCount, 3); assert.equal(w.keepCount, 1);
  assert.ok(w.a <= 40 && w.b >= 56 && w.a >= 39 && w.b <= 57);
  assert.ok(Math.abs(w.events[0].start - (40 - w.a)) < 1e-9);
  assert.equal(pickPreviewWindow([keep(0, 5)], { sec: 30, duration: 10 }), null);
});
await test("a sentence longer than the wanted length still gives a window (whole sentence)", () => {
  const w = pickPreviewWindow([ur(1, 2, 50)], { sec: 30, duration: 60 });
  assert.equal(w.urCount, 1);
});

console.log("requirements.js — recommended computer (estimates)");
await test("levels by the weakest figure; an unknown figure is not held against; the lines carry the estimates note", () => {
  const info = (c, r, d) => ({ cores: c, cpu: "x", ramGb: r, freeDiskGb: d, platform: "win32" });
  assert.equal(R.levelOf(info(2, 4, 5)), "below");
  assert.equal(R.levelOf(info(4, 8, 15)), "minimum");
  assert.equal(R.levelOf(info(8, 16, 30)), "recommended");
  assert.equal(R.levelOf(info(16, 32, 100)), "comfortable");
  assert.equal(R.levelOf(info(8, 16, null)), "recommended");
  assert.equal(R.levelOf(info(16, 32, 20)), "minimum", "the disk decides");
  const full = R.requirementsLines(info(8, 16, 30)).join("\n");
  assert.match(full, /ESTIMATES/); assert.match(full, /stay on|awake/i);
  assert.ok(R.compactLines(info(8, 16, 30)).length >= 2);
  const m = R.machineInfo({ cpus: () => [{ model: "A  B" }, {}], totalmem: () => 16 * 1024 ** 3, statfs: () => ({ bavail: 10, bsize: 1024 ** 3 }) });
  assert.deepEqual([m.cores, m.cpu, m.ramGb, m.freeDiskGb], [2, "A B", 16, 10]);
  assert.equal(R.machineInfo({ statfs: () => { throw new Error("x"); } }).freeDiskGb, null);
});

console.log("mixed.js — the split works for any two scripts");
await test("Cyrillic dub language + Arabic ignored; Latin + CJK", () => {
  const sc = { dub: "cyrillic", ignore: "arabic" };
  assert.equal(wordScript("привет", sc), "en"); assert.equal(wordScript("مرحبا", sc), "ar");
  assert.ok(DEFAULT_SCRIPTS);
  const runs = scriptRuns("привет мир привет мир مرحبا بكم".split(" ").map((word, i) => ({ word, start: i, end: i + 1 })), { scripts: sc });
  assert.ok(runs.length >= 2, JSON.stringify(runs));
  const runs2 = scriptRuns("hello world friend 你好 世界 你好".split(" ").map((word, i) => ({ word, start: i, end: i + 1 })), { scripts: { dub: "latin", ignore: "han" } });
  assert.ok(runs2.length >= 1);
});

console.log("captions/ownText.js — Urdu captions from the tool's own translation, no second transcription");
await test("cues come from the plan's real timing and the timeline's Urdu text; sentences without text or time are skipped; nothing usable gives null", () => {
  const events = [{ type: "ur", ttsId: "u0001", text: "یہ پہلا جملہ ہے۔" }, { type: "keep", start: 3, end: 5 }, { type: "ur", ttsId: "u0002", text: "دوسرا جملہ" }];
  const plan = [{ ttsId: "u0001", start: 0, end: 2.5 }, { ttsId: "u0002", start: 6, end: 8 }, { ttsId: "u0009", start: 9, end: 10 }];
  const r = ownUrduCues({ plan, events });
  assert.equal(r.words.length, 6);
  assert.ok(Math.abs(r.words[0].start - 0) < 1e-9 && Math.abs(r.words[3].end - 2.5) < 1e-9 && r.words[4].start >= 6 - 1e-9);
  assert.ok(r.cues.length >= 2 && r.cues[0].text.includes("پہلا"));
  assert.equal(ownUrduCues({ plan: [], events }), null); assert.equal(ownUrduCues({}), null);
});

console.log("summary.js — the simple report at the end of step 3 / step 4");
await test("lists only the files that exist, with size and length; the facts count the sentences; the recommended computer is included", () => {
  const fsImpl = { statSync: (f) => { if (f.endsWith("a.mp3")) return { size: 3 * 1048576 }; throw new Error("none"); } };
  assert.deepEqual(fileLines(["/o/a.mp3", "/o/b.mp4"], { lengths: { "a.mp3": 65 }, fsImpl }), ["  ✔ a.mp3 — 3.0 MB · 1m 5s"]);
  assert.equal(fileLines(["/o/b.mp4"], { fsImpl }).length, 0);
  assert.equal(sizeOf(1073741824), "1.00 GB");
  const plan = [{ status: "ok" }, { status: "sped" }, { status: "borrowed" }, { status: "cut" }];
  const f = step3Facts({ plan, slowed: { windows: [1, 2], minFactorUsed: 0.9, addedSec: 1.5 }, voiceCopy: { converted: 2, total: 4, engine: "seed-vc" }, tierLine: "T", cap: 1.5, preview: true });
  assert.match(f[0], /4 Urdu sentence\(s\): 1 at normal speed · 1 sped up .* 1 used part of a silence · 1 cut off/);
  assert.match(f.join("\n"), /Picture slowed in 2 stretch/); assert.match(f.join("\n"), /preview/);
  const rep = stepReport({ title: "x", files: ["/o/a.mp3"], facts: ["F"], tookSec: 5, machine: { cores: 8, cpu: "", ramGb: 16, freeDiskGb: 40, platform: "linux" }, fsImpl }).join("\n");
  assert.match(rep, /REPORT — x/); assert.match(rep, /a\.mp3/); assert.match(rep, /Time taken/); assert.match(rep, /Recommended computer/);
});

console.log(`\n${passed} tests passed`);
