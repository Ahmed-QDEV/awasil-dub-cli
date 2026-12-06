// Dependency-free tests (node:assert) for the pure logic. Run: npm test
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { formatTime, parseTime } = await import("../src/utils/time.js");
const { parseSilences, buildChunks } = await import("../src/pipeline/chunker.js");
const { mapDetected, isUncertain, mergeUnits, scriptRatio } = await import("../src/pipeline/langPick.js");
const { parseWhisperJson } = await import("../src/pipeline/stt.js");
const { renderReview, parseReview } = await import("../src/pipeline/reviewFile.js");
const P = await import("../src/pipeline/promptBuilder.js");
const { buildTimeline } = await import("../src/pipeline/timeline.js");
const { planSchedule, recommend } = await import("../src/pipeline/schedule.js");
const { analyzeTiming, formatReport } = await import("../src/pipeline/report.js");
const T = await import("../src/pipeline/ttsExport.js");

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; }
}

console.log("time");
await test("format/parse round-trip incl. >59 min", () => {
  assert.equal(formatTime(5.12), "00:05.120");
  assert.equal(formatTime(4500), "75:00.000");
  assert.equal(parseTime("75:00.000"), 4500);
  assert.equal(parseTime("1:15:00"), 4500);
  assert.equal(parseTime("00:05.12"), 5.12);
  assert.equal(parseTime("12.5"), 12.5);
  assert.ok(Number.isNaN(parseTime("abc")));
});

console.log("chunker");
await test("parseSilences reads silencedetect output", () => {
  const s = parseSilences("[silencedetect @ x] silence_start: 1.5\n[silencedetect @ x] silence_end: 2.7 | silence_duration: 1.2\n[silencedetect @ x] silence_start: 9.0\n", 10);
  assert.deepEqual(s, [{ start: 1.5, end: 2.7 }, { start: 9, end: 10 }]);
});
await test("chunks are cut inside pauses, padded by ≤ half the pause", () => {
  const c = buildChunks([{ start: 2, end: 3 }, { start: 6, end: 6.5 }], 10, { pad: 0.12 });
  assert.equal(c.length, 3);
  assert.deepEqual([c[0].speechStart, c[0].speechEnd], [0, 2]);
  assert.equal(c[0].end, 2.12);
  assert.equal(c[1].start, 2.88);
  assert.equal(c[2].end, 10);
});
await test("a short pause (<minPause) does not split", () => {
  assert.equal(buildChunks([{ start: 2, end: 2.2 }], 5, { minPause: 0.35 }).length, 1);
});
await test("over-long chunk is split at a short pause near the middle", () => {
  const c = buildChunks([{ start: 20, end: 20.2 }], 40, { maxChunk: 28, minPause: 0.35 });
  assert.equal(c.length, 2);
  assert.ok(Math.abs(c[0].speechEnd - 20) < 1e-6);
});
await test("continuous speech with no pause is hard-split under maxChunk", () => {
  const c = buildChunks([], 100, { maxChunk: 28 });
  assert.ok(c.length >= 4 && c.every((x) => x.end - x.start <= 28.3));
});
await test("tiny blips are dropped", () => {
  assert.equal(buildChunks([{ start: 0.1, end: 5 }], 5.2, { minChunk: 0.25 }).length, 0);
});

console.log("language");
await test("mapDetected folds neighbours into expected languages", () => {
  assert.deepEqual(mapDetected("ar", ["en", "ar"]), { lang: "ar", exact: true });
  assert.deepEqual(mapDetected("fa", ["en", "ar"]), { lang: "ar", exact: false });
  assert.deepEqual(mapDetected("ur", ["en", "ar", "ur"]), { lang: "ur", exact: true });
  assert.deepEqual(mapDetected("de", ["en", "ar"]), { lang: "en", exact: false });
  assert.deepEqual(mapDetected(null, ["en", "ar"]), { lang: "en", exact: false });
});
await test("uncertainty flags", () => {
  assert.equal(isUncertain({ lang: "en", exactDetect: true, text: "hello there", avgLogprob: -0.3, duration: 3 }), false);
  assert.equal(isUncertain({ lang: "en", exactDetect: false, text: "hello", avgLogprob: -0.3, duration: 3 }), true);
  assert.equal(isUncertain({ lang: "en", exactDetect: true, text: "hello", avgLogprob: -1.4, duration: 3 }), true);
  assert.equal(isUncertain({ lang: "en", exactDetect: true, text: "مرحبا", avgLogprob: -0.2, duration: 3 }), true);
  assert.equal(isUncertain({ lang: "ar", exactDetect: true, text: "الحمد لله", avgLogprob: -0.2, duration: 3 }), false);
  assert.ok(scriptRatio("abc مرحبا").arabicRatio > 0.5);
  // a long English sentence that ends with ONE Arabic word (the real 03:36 line) must be flagged, and English words inside "Arabic" too
  assert.equal(isUncertain({ lang: "en", exactDetect: true, text: "But no, that's not my saying, it's وَقَالُوا", avgLogprob: -0.2, duration: 3 }), true);
  assert.equal(isUncertain({ lang: "ar", exactDetect: true, text: "فسجدوا إلا إبليس therefore they prostrated except إبليس", avgLogprob: -0.2, duration: 3 }), true);
  assert.equal(isUncertain({ lang: "ar", exactDetect: true, text: "الحمد لله", avgLogprob: -0.2, duration: 3 }), false);
});
await test("mergeUnits joins close same-language neighbours only", () => {
  const m = mergeUnits([
    { lang: "en", start: 0, end: 2, text: "a", uncertain: false },
    { lang: "en", start: 2.3, end: 4, text: "b", uncertain: true },
    { lang: "ar", start: 4.2, end: 5, text: "ج", uncertain: false },
    { lang: "en", start: 9, end: 10, text: "c", uncertain: false },
  ], { gap: 0.6 });
  assert.deepEqual(m.map((u) => [u.id, u.lang, u.text, u.uncertain]), [["u001", "en", "a b", true], ["u002", "ar", "ج", false], ["u003", "en", "c", false]]);
});
await test("parseWhisperJson", () => {
  const r = parseWhisperJson({ language: "en", segments: [{ start: 0, end: 1, text: " Hi ", avg_logprob: -0.2 }, { start: 1, end: 2, text: "  " }] });
  assert.equal(r.text, "Hi"); assert.equal(r.language, "en"); assert.equal(r.avgLogprob, -0.2);
  assert.equal(parseWhisperJson({}).text, "");
});

console.log("review file");
const units = [
  { id: "u001", lang: "en", start: 0.5, end: 5, text: "Welcome to tajweed.", uncertain: false },
  { id: "u002", lang: "ar", start: 5.2, end: 7.4, text: "الحمد لله", uncertain: true },
  { id: "u003", lang: "en", start: 8, end: 12.25, text: "This is the word.", uncertain: false },
];
await test("render → parse round-trip", () => {
  const { units: back, issues } = parseReview(renderReview(units, { source: "a.mp4", duration: 20 }), { duration: 20 });
  assert.deepEqual(issues, []);
  // v1.0.0: Arabic letters are never shown in the file: the Arabic line comes back with no text (its time and its "?" stay)
  assert.deepEqual(back.map((u) => [u.lang, u.start, u.end, u.text]), units.map((u) => [u.lang, u.start, u.end, u.lang === "ar" ? "" : u.text]));
  assert.deepEqual(back.map((u) => u.uncertain), units.map((u) => u.uncertain)); // the ? marks survive the round trip
});
await test("human edits: change tag, time, delete, bad lines", () => {
  const txt = "# c\n[00:01.000 - 00:03.000] EN | hello\n[00:03.500 - 00:03.600] AR | x\nnonsense\n[00:05.000 - 00:04.000] EN | back\n[00:06 - 00:07] EN |   \n";
  const { units: u, issues } = parseReview(txt);
  assert.equal(u.length, 2);
  assert.ok(issues.some((i) => i.level === "error" && i.line === 4));
  assert.ok(issues.some((i) => i.level === "error" && /after start/.test(i.message)));
  assert.ok(issues.some((i) => /shorter than 0.15/.test(i.message)));
  assert.ok(issues.some((i) => /Empty text/.test(i.message)));
});
await test("overlap with an Arabic line is an error", () => {
  const { issues } = parseReview("[00:01.000 - 00:05.000] EN | a\n[00:04.000 - 00:06.000] AR | b\n");
  assert.ok(issues.some((i) => i.level === "error" && /Overlaps/.test(i.message)));
});

console.log("script / prompt / reply");
const rev = parseReview(renderReview([
  { lang: "en", start: 0, end: 4, text: "Now look at the word", uncertain: false },
  { lang: "ar", start: 4.2, end: 5.5, text: "الرَّحْمَٰنِ", uncertain: true }, // doubtful → its text stays in the review file
  { lang: "en", start: 5.7, end: 9, text: "which has a madd.", uncertain: false },
  { lang: "en", start: 12, end: 14, text: "Next, ikhfa.", uncertain: false },
  { lang: "ur", start: 15, end: 16, text: "اردو", uncertain: false },
])).units;
const items = P.buildScript(rev);
const lines = P.linesOf(items);
await test("buildScript: one line per English stretch, Arabic/Urdu become 'keep' items, ids and times kept", () => {
  assert.deepEqual(items.map((i) => i.kind + ":" + i.id), ["line:L001", "keep:K001", "line:L002", "line:L003", "keep:K002"]);
  assert.equal(lines.length, 3);
  assert.deepEqual([lines[1].start, lines[1].end, lines[1].text], [5.7, 9, "which has a madd."]);
  assert.equal(items[1].lang, "ar"); assert.equal(items[4].lang, "ur");
});
await test("request: instructions, lines, Arabic as context markers (never as tokens), parts keep markers with the next line", () => {
  const parts = P.splitParts(items, 30);
  assert.ok(parts.length >= 2);
  assert.deepEqual(parts.flatMap((p) => P.linesOf(p).map((l) => l.id)), ["L001", "L002", "L003"]);
  const r = P.renderRequest(items, {});
  assert.match(r, /\[L001\] Now look at the word\n>>> ARABIC RECITATION \(stays as recorded\)\n\[L002\] which has a madd\./); // v1.0.0: the Arabic text is never shown, not even the doubtful one
  assert.ok(!/\[\[AR/.test(r));
  assert.match(r, /TIMING MATTERS/);
  assert.match(P.renderRequest(parts[0], { partIndex: 1, partCount: parts.length }), /part 1 of/);
  const withMarker = parts.find((p) => p.some((i) => i.kind === "keep"));
  assert.ok(withMarker.findIndex((i) => i.kind === "keep") < withMarker.findIndex((i) => i.id === "L002")); // marker precedes the line that follows it
});
await test("a confident Arabic line has no text: the context marker simply says Arabic recitation", () => {
  const hidden = P.buildScript(parseReview(renderReview([{ lang: "en", start: 0, end: 2, text: "Look", uncertain: false }, { lang: "ar", start: 2.2, end: 3, text: "الحمد", uncertain: false }, { lang: "en", start: 3.2, end: 5, text: "here", uncertain: false }])).units);
  assert.equal(hidden[1].text, "");
  assert.match(P.renderRequest(hidden, {}), /\[L001\] Look\n>>> ARABIC RECITATION \(stays as recorded\)\n\[L002\] here/);
});
await test("reply: tolerant parsing of messy AI output; echoed markers and stray tokens ignored", () => {
  const reply = "```\n**[L001]** اب اس لفظ کو دیکھیں\n>>> ARABIC RECITATION (stays as recorded): الرحمن\nL002: جس میں مد ہے۔ [AR1]\n[L003] اگلا، اخفاء۔\n```";
  const { byId, errors, warnings } = P.parseTranslation(reply, lines);
  assert.deepEqual(errors, []); assert.deepEqual(warnings, []);
  assert.equal(byId.get("L001"), "اب اس لفظ کو دیکھیں");
  assert.equal(byId.get("L002"), "جس میں مد ہے۔");
});
await test("reply: wrapped lines, spacing in ids", () => {
  const { byId, errors } = P.parseTranslation("[L001] اب لفظ\nکو دیکھیں\n[ L 2 ] جس میں مد ہے۔\n[L003] اگلا۔", lines);
  assert.deepEqual(errors, []);
  assert.equal(byId.get("L001"), "اب لفظ کو دیکھیں"); assert.equal(byId.get("L002"), "جس میں مد ہے۔");
});
await test("reply: missing / empty lines are errors; Latin, digits, unknown ids are warnings", () => {
  let r = P.parseTranslation("[L001] اب لفظ\n[L003] ۔", lines);
  assert.ok(r.errors.some((e) => /L002: missing/.test(e)) && r.errors.some((e) => /L003: empty/.test(e)));
  r = P.parseTranslation("[L001] ٹھیک hello\n[L002] ٹھیک 5\n[L003] ٹھیک\n[L009] اضافی", lines);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /L001.*Latin/.test(w)) && r.warnings.some((w) => /L002.*digits/.test(w)) && r.warnings.some((w) => /L009/.test(w)));
});

console.log("timeline");
const reply = new Map([["L001", "اب لفظ دیکھیں"], ["L002", "جس میں مد ہے۔"], ["L003", "اگلا، اخفاء۔"]]);
const events = buildTimeline(items, reply);
await test("timeline: ur events carry the ORIGINAL English span; keep events stay as they are", () => {
  assert.deepEqual(events.map((e) => e.type + (e.ttsId || "")), ["uru0001", "keep", "uru0002", "uru0003", "keep"]);
  assert.deepEqual([events[0].start, events[0].end, events[0].text, events[0].lineId], [0, 4, "اب لفظ دیکھیں", "L001"]);
  assert.deepEqual([events[1].start, events[1].end, events[1].lang], [4.2, 5.5, "ar"]);
});

console.log("schedule");
// 0–4 EN(u1) · [pause] · 4.2–5.5 KEEP · 5.7–9 EN(u2) · [pause] · 12–14 EN(u3) · [pause] · 15–16 KEEP · audio ends 20
const D = (u1, u2, u3) => new Map([["u0001", u1], ["u0002", u2], ["u0003", u3]]);
const S = { guard: 0.06, minGap: 0.12, audioDuration: 20 };
await test("a clip that fits is placed at its original start, untouched speed", () => {
  const c = planSchedule(events, D(3, 3, 1.5), { ...S, mode: "fit" });
  assert.deepEqual(c.map((x) => x.status), ["ok", "ok", "ok"]);
  assert.deepEqual(c.map((x) => x.start), [0, 5.7, 12]); assert.ok(c.every((x) => x.tempo === 1));
});
await test("it may use the pause after it: no speed-up while the Urdu ends before the next kept sound", () => {
  const c = planSchedule(events, D(4.1, 3.0, 1.5), { ...S, mode: "fit" }); // 4.1 s > its 4 s span, but the keep starts at 4.2
  assert.equal(c[0].tempo, 1); assert.ok(c[0].end <= 4.14 + 1e-9 && c[0].end > 4.0);
});
await test("too long → sped up only as much as needed (≤ cap)", () => {
  const c = planSchedule(events, D(5.0, 3.0, 1.5), { ...S, mode: "fit", cap: 1.35 }); // room = 4.2−0.06 = 4.14 s
  assert.ok(Math.abs(c[0].tempo - 5.0 / 4.14) < 1e-9, c[0].tempo); assert.equal(c[0].status, "sped");
  assert.ok(c[0].end <= 4.14 + 1e-9);
});
await test("beyond the cap → still never runs into the kept speech: cut off and reported", () => {
  const c = planSchedule(events, D(8.0, 3.0, 1.5), { ...S, mode: "fit", cap: 1.35 });
  assert.equal(c[0].status, "cut"); assert.equal(c[0].tempo, 1.35);
  assert.ok(c[0].end <= 4.14 + 1e-9 && c[0].maxEnd === c[0].end && c[0].cutSec > 0);
});
await test("borrowing: a long clip can run into the NEXT English stretch's time (not into kept speech), pushing it later", () => {
  const ev = buildTimeline(P.buildScript([{ id: "a", lang: "en", start: 0, end: 3, text: "a" }, { id: "b", lang: "en", start: 3.2, end: 6, text: "b" }, { id: "c", lang: "ar", start: 9, end: 10, text: "" }]), new Map([["L001", "x"], ["L002", "y"]]));
  const c = planSchedule(ev, new Map([["u0001", 3.6], ["u0002", 2.0]]), { ...S, mode: "fit", cap: 1.0 }); // cap 1 = no speed-up allowed
  assert.equal(c[0].status, "spill"); assert.ok(Math.abs(c[1].start - (3.6 + 0.12)) < 1e-9);
  assert.ok(c[1].end <= 9 - 0.06);
});
await test("test mode: normal speed, nothing cut, overlap reported", () => {
  const c = planSchedule(events, D(8.0, 3.0, 1.5), { ...S, mode: "test" });
  assert.ok(c.every((x) => x.tempo === 1 && x.maxEnd === null)); assert.equal(c[0].status, "overlap"); assert.ok(c[0].overlapSec > 3);
});
await test("global mode: same speed everywhere (clamped 1–2)", () => {
  const c = planSchedule(events, D(3, 3, 1.5), { ...S, mode: "global", globalTempo: 1.2 });
  assert.ok(c.every((x) => Math.abs(x.tempo - 1.2) < 1e-9));
  assert.equal(planSchedule(events, D(3, 3, 1.5), { ...S, mode: "global", globalTempo: 5 })[0].tempo, 2);
});
await test("recommend: the smallest cap / single speed that cuts nothing", () => {
  const dur = D(5.0, 3.0, 1.5);
  const r = recommend(events, dur, { ...S, cap: 1.35 });
  assert.ok(r.cap >= 5.0 / 4.14 - 1e-9 && r.cap < 5.0 / 4.14 + 0.02, r.cap);
  assert.ok(planSchedule(events, dur, { ...S, mode: "fit", cap: r.cap }).every((c) => c.status !== "cut"));
  assert.ok(planSchedule(events, dur, { ...S, mode: "global", globalTempo: r.globalTempo }).every((c) => c.status !== "cut"));
  assert.equal(recommend(events, D(30, 3, 1.5), { ...S }).cap, null); // impossible even at ×2
});

console.log("report");
const rep = analyzeTiming({ events, urDur: D(5.0, 3.0, 1.5), cap: 1.35, audioDuration: 20 });
await test("report numbers and text", () => {
  assert.equal(rep.summary.clips, 3);
  assert.ok(Math.abs(rep.summary.enTotal - (4 + 3.3 + 2)) < 1e-9 && rep.summary.urTotal === 9.5);
  assert.equal(rep.summary.needSpeed, 1); assert.equal(rep.summary.overCap, 0);
  assert.equal(rep.summary.fitSped, 1); assert.equal(rep.summary.fitCut, 0);
  const txt = formatReport(rep);
  assert.match(txt, /TIMING REPORT/); assert.match(txt, /never moves/); assert.match(txt, /Nothing cut off needs: cap ≥ ×1\.2\d/);
  const bad = formatReport(analyzeTiming({ events, urDur: D(8, 3, 1.5), cap: 1.35, audioDuration: 20 }));
  assert.match(bad, /CUT OFF by/); assert.match(bad, /Tightest stretches/);
});

console.log("tts export");
await test("texts, manifest, stale audio, audio lookup", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dub-tts-"));
  let r = T.exportTtsTexts(events, dir);
  assert.equal(r.count, 3);
  assert.equal(fs.readFileSync(path.join(dir, "u0003.txt"), "utf8"), "اگلا، اخفاء۔\n");
  fs.writeFileSync(path.join(dir, "u0001.mp3"), "x");
  fs.writeFileSync(path.join(dir, "u0002.wav"), "x");
  let f = T.findTtsAudio(events, dir);
  assert.deepEqual(f.missing, ["u0003"]);
  const changed = buildTimeline(items, new Map([["L001", "نیا متن ہے۔"], ["L002", "جس میں مد ہے۔"], ["L003", "اگلا، اخفاء۔"]]));
  r = T.exportTtsTexts(changed, dir);
  assert.ok(r.staled.includes("u0001"));
  assert.ok(fs.existsSync(path.join(dir, "_stale", "u0001.mp3")));
  assert.ok(!fs.existsSync(path.join(dir, "u0001.mp3")));
  T.writeHelperScripts(dir, { voice: "ur-PK-AsadNeural", rate: "+0%" });
  assert.match(fs.readFileSync(path.join(dir, "make_urdu_audio.bat"), "utf8"), /--rate=\+0%%/);
  assert.match(fs.readFileSync(path.join(dir, "make_urdu_audio.bat"), "utf8"), /where py >nul 2>nul && set PY=py -3[\s\S]*%PY% -m edge_tts/); // the Python that pip installs into
  assert.match(fs.readFileSync(path.join(dir, "make_urdu_audio.sh"), "utf8"), /--rate=\+0%/);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
