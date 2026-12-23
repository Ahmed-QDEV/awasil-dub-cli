// v1.6.0 — (1) Arabic as the language that is dubbed (lectures), (2) only the SPOKEN words of a verse are shown, never a verse number, (3) verses recited one after the other,
//          (4) a verse inside a longer sentence is cut out (src/pipeline/verseSplit.js), (5) weak matches are always marked "?", (6) nothing can hang (limits in quran.js).
// Pure logic is tested directly; step 1 runs against the fake speech engine (tests/fake-whisper.js).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v1_13-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.VOICES_DIR = path.join(tmp, "voices");
process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.WHISPER_PROGRESS_MS = "40";
process.env.WHISPER_OUTPUT_GRACE_MS = "10";

const Q = await import("../src/pipeline/quran.js");
const VS = await import("../src/pipeline/verseSplit.js");
const RV = await import("../src/pipeline/reviewFile.js");
const L = await import("../src/pipeline/languages.js");
const LQ = await import("../src/pipeline/langQuestions.js");
const PB = await import("../src/pipeline/promptBuilder.js");
const { default: config } = await import("../src/config.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8");
const idx = Q.loadQuran();
const verse = (s, a) => Q.versesText(s, a, a, idx);
const noBasmala = (t) => t.split(" ").slice(4).join(" ");
/** The lines of a review file without the header (#) lines. */
const bodyOf = (text) => text.split("\n").filter((l) => l && !l.startsWith("#"));
/** True when a verse number (2:255, ﴿…﴾) appears anywhere in the text of the lines. */
const hasVerseNumber = (text) => bodyOf(text).some((l) => /[\ufd3e\ufd3f]/.test(l) || /\|.*\b\d{1,3}:\d{1,3}\b/.test(l));

// ---- Arabic as the language that is dubbed --------------------------------------------------------------
console.log("Arabic as a source language");
await test("Arabic is offered as a language to dub although its error is above the limit; the label says so; nothing else above the limit joins it", () => {
  assert.ok(L.LANGUAGES.some((l) => l.code === "ar")); assert.ok(L.isListed("ar")); assert.ok(L.DUB_EXCEPTIONS.has("ar"));
  assert.match(L.accuracyLabel("ar", { dub: "ar" }), /offered although above the \d+% limit, because it is needed/);
  assert.equal(L.checkPair("ar", "off"), null); assert.equal(L.checkPair("ar", "ur") !== null, true, "Urdu is the target: never kept");
  assert.doesNotMatch(L.accuracyLabel("en", { dub: "en" }), /offered although/);
  assert.ok(L.LANGUAGES.every((l) => l.wer <= L.LISTED_MAX_ERROR || L.DUB_EXCEPTIONS.has(l.code)));
});
await test("a language cannot be ignored next to itself: dub ar + ignore ar means nothing is ignored; the tag of the dubbed language is AR", () => {
  const Lx = L.resolveLangs("ar", "ar", true);
  assert.equal(Lx.off, true); assert.equal(Lx.ignore, "off"); assert.deepEqual(Lx.roles, ["en"]); assert.equal(Lx.labels.en, "AR"); assert.equal(Lx.quran, true);
  assert.equal(Lx.mixedSplit, false); assert.equal(Lx.scriptsDiffer, false);
  assert.equal(L.engineLangs(Lx), Lx, "the engine works with the pair as it is: everything is listened to as Arabic");
  assert.equal(L.resolveLangs("ar", "off").off, true);
});
await test("the questions: Arabic is in the list of question 1 and not in the list of question 3 when it is the dubbed language; a clash falls back to the verses; the explanation adds the Arabic line", () => {
  assert.ok(LQ.audioLanguageChoices().some((c) => c.value === "ar" && /check the text carefully/.test(c.name) && /words may be wrong/.test(c.hint)));
  assert.ok(!LQ.keepChoices("ar").some((c) => c.value === "ar")); assert.ok(LQ.keepChoices("en").some((c) => c.value === "ar"));
  assert.equal(LQ.keepAfterClash("ar"), LQ.KEEP_QURAN); assert.equal(LQ.keepAfterClash("en"), LQ.KEEP_NOTHING);
  assert.equal(LQ.quranExplain("en"), LQ.QURAN_EXPLAIN); assert.equal(LQ.quranExplain("ar").length, LQ.QURAN_EXPLAIN.length + 1); assert.match(LQ.quranExplain("ar").at(-1), /inside a sentence is split/);
  assert.equal(LQ.keepProblem("ar", LQ.KEEP_QURAN), null);
});
await test("the screens use the clash rule and the Arabic explanation", () => {
  const src = read("src", "workflow", "languageScreens.js");
  assert.match(src, /keepAfterClash/); assert.match(src, /quranExplain\(/); assert.match(src, /can no longer also be kept as recorded/);
});

// ---- the matcher: spoken part only, no numbers, consecutive verses -------------------------------------------
console.log("recognising verses: the spoken part, consecutive verses, weak matches");
await test("only the words that are spoken come back, never the whole verse (Ayat al-Kursi, first half; a verse that stops early)", () => {
  const spoken = "الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم";
  const m = Q.matchQuran(spoken, idx);
  assert.equal(m.text.split(" ").length, spoken.split(" ").length, "as many words as were spoken"); assert.ok(m.text.split(" ").length < verse(2, 255).split(" ").length / 2);
  assert.equal(m.partial, true);
  const part = Q.matchQuran("ولا يؤده حفظهما وهو العلي العظيم", idx); assert.equal(part.text, verse(2, 255).split(" ").slice(-6).join(" "), "the end of the verse, exactly");
});
await test("two separate verses recited one after the other are both found, in order, as one kept passage with the exact text of each", () => {
  const r = Q.matchQuran("الحمد لله رب العالمين قل هو الله احد", idx);
  assert.equal(r.mode, "whole"); assert.equal(r.pieces.length, 2); assert.equal(r.coverage, 1);
  assert.equal(r.text, `${Q.versesText(1, 2, 2, idx).split(" ").slice(0, 4).join(" ")} ${noBasmala(verse(112, 1))}`.replace(/\s+/g, " "), r.text);
  const three = Q.matchQuran("قل هو الله احد الله الصمد ثم الحمد لله رب العالمين", idx); assert.ok(three && three.pieces.length >= 2 && three.coverage >= 0.9);
});
await test("a recitation that stands out is kept; ordinary words and short phrases are not turned into verses (the takbir, the tawhid, the tasbih, inshaa Allah)", () => {
  for (const t of ["الله اكبر الله اكبر الله اكبر", "لا اله الا الله محمد رسول الله", "سبحان الله والحمد لله ولا اله الا الله", "ان شاء الله سنلتقي غدا", "ذهبت الى السوق امس لاشتري بعض الخضار والفواكه"]) assert.equal(Q.matchQuran(t, idx), null, t);
});
await test("a weak match is ALWAYS marked uncertain, even when the engine was sure of the line; a strong one is not", () => {
  const units = [
    { id: "u001", lang: "en", text: "اعوذ بالله من الشيطان الرجيم", uncertain: false },
    { id: "u002", lang: "en", text: "قل هو الله احد", uncertain: false },
    { id: "u003", lang: "en", text: "الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين", uncertain: false },
  ];
  const r = Q.markVerses(units, { idx, isCandidate: (u) => u.lang === "en" });
  const byId = Object.fromEntries(r.units.map((u) => [u.id, u]));
  assert.equal(byId.u002.uncertain, false); assert.equal(byId.u003.uncertain, false);
  if (byId.u001.quran) assert.equal(byId.u001.uncertain, true, "a verse found with words missing is flagged");
  for (const u of r.units) if (u.quran) { assert.ok(!("ref" in u.quran)); assert.ok(!/\d:\d/.test(u.text)); }
});
await test("a verse found in a unit that is not a kept unit (Arabic dubbed): markVerses can look at the dubbed role, and a candidate holds either a whole recitation, an embedded verse or nothing", () => {
  const units = [
    { id: "u001", lang: "en", text: "قل هو الله احد الله الصمد", uncertain: false },
    { id: "u002", lang: "en", text: "قال الله تعالى قل هو الله احد الله الصمد هذا يدل على التوحيد", uncertain: false },
    { id: "u003", lang: "en", text: "ثم نشرح الدرس بعد ذلك بالتفصيل", uncertain: false },
    { id: "u004", lang: "ar", text: "قل هو الله احد", uncertain: false },
  ];
  const r = Q.markVerses(units, { idx, isCandidate: (u) => u.lang === "en" });
  assert.equal(r.checked, 3); assert.deepEqual(r.found.map((f) => f.id), ["u001"]); assert.deepEqual(r.embedded.map((e) => e.id), ["u002"]);
  assert.equal(r.units[0].lang, "ar"); assert.ok(r.units[0].quran); assert.equal(r.units[1], units[1], "an embedded verse is left for verseSplit"); assert.equal(r.units[2], units[2]); assert.equal(r.units[3], units[3]);
  assert.equal(r.embedded[0].match.mode, "embedded"); assert.equal(r.skipped, 0);
});

// ---- nothing hangs ---------------------------------------------------------------------------------------------
console.log("limits: nothing hangs");
await test("a very long passage (1000 words) and a passage of one repeated verse come back at once (a repeated verse is not given an arbitrary place)", () => {
  const words = verse(2, 255).split(" ");
  const long = Array.from({ length: 1000 }, (_, i) => words[(i * 7) % words.length]).join(" ");
  let t0 = Date.now(); Q.matchQuran(long, idx); assert.ok(Date.now() - t0 < 4000, `${Date.now() - t0} ms for 1000 words`);
  const rep = Array(31).fill("فبأي آلاء ربكما تكذبان").join(" ");
  t0 = Date.now(); assert.equal(Q.matchQuran(rep, idx), null, "a loop of one phrase is not a verse"); assert.ok(Date.now() - t0 < 1500);
  const loop = Array(300).fill("الحمد لله").join(" "); t0 = Date.now(); assert.equal(Q.matchQuran(loop, idx), null); assert.ok(Date.now() - t0 < 1500);
});
await test("the long passage is looked at in windows: a verse recited in the middle of a long run of words is still found by the embedded rule or left alone, never a crash", () => {
  const prose = Array.from({ length: 150 }, (_, i) => ["اليوم", "سنتحدث", "عن", "موضوع", "مهم", "جدا", "في", "حياتنا"][i % 8]).join(" ");
  const m = Q.matchQuran(`${prose} قل هو الله احد الله الصمد لم يلد ولم يولد ${prose}`, idx);
  assert.ok(m === null || m.mode === "embedded");
  if (m) assert.ok(m.pieces.every((p) => p.matched >= 5));
});
await test("the time limit of a whole pass: when the budget is spent the remaining lines are skipped and counted, the rest of the work goes on", () => {
  const units = Array.from({ length: 5 }, (_, i) => ({ id: `u${i + 1}`, lang: "en", text: "قل هو الله احد الله الصمد", uncertain: false }));
  const r = Q.markVerses(units, { idx, isCandidate: () => true, budgetMs: -1 });
  assert.equal(r.checked, 0); assert.equal(r.skipped, 5); assert.deepEqual(r.units, units); assert.deepEqual(r.found, []);
});
await test("a normal pass over 300 lines takes well under a second", () => {
  const units = Array.from({ length: 300 }, (_, i) => ({ id: `u${i}`, lang: "en", text: i % 5 === 0 ? "قل هو الله احد الله الصمد" : "ذهبت الى السوق امس لاشتري بعض الخضار والفواكه", uncertain: false }));
  const t0 = Date.now(); const r = Q.markVerses(units, { idx, isCandidate: () => true }); assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`); assert.equal(r.found.length, 60);
});

// ---- cutting a verse out of a sentence (pure) ----------------------------------------------------------------------
console.log("verseSplit: the parts and the cuts");
const lecture = "قال الله تعالى في كتابه قل هو الله احد الله الصمد هذا يدل على التوحيد الخالص";
const lectureMatch = Q.matchQuran(lecture, idx);
await test("the sentence is a speech part, a verse part with the exact text, a speech part; the verse part carries no number", () => {
  assert.equal(lectureMatch.mode, "embedded");
  const runs = VS.partsOf({ text: lecture }, lectureMatch);
  assert.deepEqual(runs.map((r) => r.kind), ["speech", "verse", "speech"]);
  assert.equal(runs[0].text, "قال الله تعالى في كتابه"); assert.equal(runs[1].text, `${noBasmala(verse(112, 1))} ${verse(112, 2)}`); assert.equal(runs[2].text, "هذا يدل على التوحيد الخالص");
  assert.ok(runs.every((r) => r.letters > 0));
});
await test("a verse at the start and a verse at the end of the sentence: two parts each", () => {
  const a = "قل هو الله احد الله الصمد وهذا معناها في الدرس"; const ma = Q.matchQuran(a, idx);
  assert.deepEqual(VS.partsOf({ text: a }, ma).map((r) => r.kind), ["verse", "speech"]);
  const b = "وقال تعالى قل هو الله احد الله الصمد لم يلد ولم يولد"; const mb = Q.matchQuran(b, idx);
  assert.deepEqual(VS.partsOf({ text: b }, mb).map((r) => r.kind), ["speech", "verse"]);
});
await test("two verses one after the other inside a sentence are ONE kept stretch (no cut between them)", () => {
  const t = "قال تعالى الحمد لله رب العالمين الرحمن الرحيم ثم قل هو الله احد الله الصمد وهذا كلام عظيم جدا";
  const m = Q.matchQuran(t, idx);
  if (m && m.mode === "embedded") { const runs = VS.partsOf({ text: t }, m); assert.ok(runs.filter((r) => r.kind === "verse").length <= 2); }
  const fake = { tokens: ["a", "bb", "ccc", "dddd", "eeeee", "ff"], pieces: [{ text: "V1", partial: false, matched: 5, sim: 1, tokFrom: 1, tokTo: 2 }, { text: "V2", partial: true, matched: 3, sim: 0.9, tokFrom: 3, tokTo: 4 }] };
  const runs = VS.partsOf({ text: "a bb ccc dddd eeeee ff" }, fake);
  assert.deepEqual(runs.map((r) => r.kind), ["speech", "verse", "speech"]); assert.equal(runs[1].text, "V1 V2"); assert.equal(runs[1].partial, true); assert.equal(runs[1].matched, 8);
});
await test("without pauses the cuts follow the text (the recitation is slower than speech) and lean toward the speech; with pauses near the estimate the cut snaps to the middle of the pause", () => {
  const runs = VS.partsOf({ text: lecture }, lectureMatch);
  const rates = { speech: 13, verse: 6.5 };
  const est = VS.placeCuts(runs, [], 10, rates);
  assert.equal(est.cuts.length, 2); assert.deepEqual(est.how, ["estimate", "estimate"]); assert.ok(est.cuts[0] > 0 && est.cuts[0] < est.cuts[1] && est.cuts[1] < 10);
  assert.ok(est.cuts[1] - est.cuts[0] > est.cuts[0], "the verse (slow) takes more time than the few words before it");
  const near = [{ start: est.cuts[0] + 0.4, end: est.cuts[0] + 0.9 }, { start: est.cuts[1] - 0.5, end: est.cuts[1] - 0.2 }];
  const snapped = VS.placeCuts(runs, near, 10, rates);
  assert.deepEqual(snapped.how, ["pause", "pause"]); assert.ok(Math.abs(snapped.cuts[0] - (near[0].start + near[0].end) / 2) < 1e-9); assert.ok(Math.abs(snapped.cuts[1] - (near[1].start + near[1].end) / 2) < 1e-9);
  const far = [{ start: 9.2, end: 9.6 }]; assert.deepEqual(VS.placeCuts(runs, far, 10, rates).how, ["estimate", "estimate"], "a pause far from the estimate is not taken");
});
await test("splitUnit: three lines that cover the unit exactly, in order, all marked ?, the verse is kept (role ar) with the exact text and no number, the speech keeps the role of the unit", () => {
  const u = { id: "u001", lang: "en", start: 10, end: 20, text: lecture, uncertain: false };
  const parts = VS.splitUnit(u, lectureMatch, [], { speech: 13, verse: 6.5 });
  assert.equal(parts.length, 3); assert.equal(parts[0].start, 10); assert.equal(parts.at(-1).end, 20);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].start, parts[i - 1].end, "no gap, no overlap");
  assert.deepEqual(parts.map((p) => p.lang), ["en", "ar", "en"]); assert.ok(parts.every((p) => p.uncertain)); assert.ok(parts.every((p) => p.end > p.start));
  assert.equal(parts[1].text, `${noBasmala(verse(112, 1))} ${verse(112, 2)}`); assert.equal(parts[1].quran.embedded, true); assert.ok(!("ref" in parts[1].quran));
  const alone = VS.splitUnit(u, { ...lectureMatch, pieces: [] }, [], { speech: 13, verse: 6.5 }); assert.equal(alone.length, 1, "nothing to cut → the unit as it was");
});
await test("ratesFromMeasurements: the speaker's own pace when there are enough measurements, otherwise the defaults (a recitation is slower)", () => {
  const d = VS.ratesFromMeasurements([]); assert.equal(d.speech, VS.DEFAULT_SPEECH_RATE); assert.equal(d.verse, VS.DEFAULT_SPEECH_RATE / VS.RECITATION_SLOWER); assert.deepEqual(d.measured, { speech: 0, verse: 0 });
  const m = VS.ratesFromMeasurements([{ kind: "speech", letters: 40, soundSec: 4 }, { kind: "speech", letters: 60, soundSec: 6 }, { kind: "speech", letters: 20, soundSec: 2 }, { kind: "verse", letters: 20, soundSec: 4 }, { kind: "verse", letters: 30, soundSec: 6 }]);
  assert.equal(m.speech, 10); assert.equal(m.verse, 5); assert.deepEqual(m.measured, { speech: 3, verse: 2 });
});

// ---- step 1 with the fake engine ------------------------------------------------------------------------------------
console.log("step 1 (fake engine): Arabic dubbed, verses inside sentences");
const sine = (hz, d) => ["-f", "lavfi", "-i", `sine=f=${hz}:d=${d}`];
const makeSource = (name) => {
  const f = path.join(tmp, name);
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...sine(300, 2), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.6", ...sine(880, 2), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.6", ...sine(300, 2),
    "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1", f]);
  return f;
};
const { transcribeJob } = await import("../src/pipeline/transcribe.js");
const jobsMod = await import("../src/jobs.js");
const sett = (o) => ({ ...config.defaults, silenceAuto: false, silenceDb: -35, ...o });
let chunkFile = 0;
const withChunkText = async (map, fn) => { const f = path.join(tmp, `chunk-text-${++chunkFile}.json`); fs.writeFileSync(f, JSON.stringify(map)); process.env.FAKE_CHUNK_TEXT = f; try { await fn(); } finally { delete process.env.FAKE_CHUNK_TEXT; } };
const LECTURE = { c0001: "قال الله تعالى قل هو الله احد الله الصمد هذا يدل على التوحيد", c0002: "الحمد لله رب العالمين الرحمن الرحيم", c0003: "ثم نشرح الدرس بعد ذلك بالتفصيل" };
await test("an Arabic lecture is dubbed: the engine listens in Arabic, a recitation is kept (QR), a verse inside a sentence is cut out, the rest is dubbed (AR); no verse number anywhere", async () => {
  const argsLog = path.join(tmp, "args-ar.log"); process.env.FAKE_ARGS_LOG = argsLog;
  try {
    await withChunkText(LECTURE, async () => {
      const job = jobsMod.createJob(makeSource("ar1.wav"));
      const statuses = [];
      const r = await transcribeJob({ job, settings: sett({ dubLang: "ar", ignoreLang: "off", ignoreQuran: true }), onStatus: (t) => statuses.push(t) });
      assert.deepEqual(job.langs, { dub: "ar", ignore: "off", quran: true });
      const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
      const lines = bodyOf(review);
      assert.deepEqual(lines.map((l) => l.match(/\] ([A-Z]{2}\??)/)[1]), ["AR?", "QR?", "AR?", "QR", "AR?"], review);
      assert.ok(!hasVerseNumber(review), review); assert.ok(review.includes(Q.QURAN_CREDIT));
      assert.ok(lines[1].includes(noBasmala(verse(112, 1))) && !lines[1].includes(verse(112, 3)), "only the spoken words of the verse");
      assert.ok(lines[3].endsWith(`| ${Q.versesText(1, 2, 3, idx)}`), lines[3]);
      assert.equal(r.stats.quran, 2); assert.equal(r.stats.quranSplit, 1); assert.equal(r.stats.quranSkipped, 0); assert.equal(r.stats.quranRefs, undefined);
      assert.ok(r.warnings.some((w) => /inside a longer sentence/.test(w) && /marked "\?"/.test(w) && !/\d:\d/.test(w)), r.warnings.join("|"));
      assert.ok(statuses.some((s) => /pace/.test(s)), statuses.join("|"));
      assert.equal(r.units.filter((u) => u.lang === "en").length, 3, "three dubbed lines; the verses are the kept ones"); assert.equal(r.units.filter((u) => u.lang === "ar").length, 2);
      const langs = fs.readFileSync(argsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((a) => a[a.indexOf("--language") + 1]).filter(Boolean);
      assert.ok(langs.length && langs.every((x) => x === "ar"), `every pass was forced to Arabic: ${langs}`);
      // the review file reads back to the same units and renders identically (the tags: AR = dubbed, QR = kept)
      const Lx = L.resolveLangs("ar", "off", true);
      const back = RV.parseReview(review, { duration: 7.2, L: Lx });
      assert.deepEqual(back.issues, [], JSON.stringify(back.issues));
      assert.deepEqual(back.units.map((u) => u.lang), ["en", "ar", "en", "ar", "en"]); assert.deepEqual(back.units.map((u) => Boolean(u.quran)), [false, true, false, true, false]);
      assert.equal(RV.renderReview(back.units, { source: path.basename(job.sourcePath), duration: 7.2, L: Lx }).split("\n").filter((l) => !l.startsWith("# Source")).join("\n"), review.split("\n").filter((l) => !l.startsWith("# Source")).join("\n"));
    });
  } finally { delete process.env.FAKE_ARGS_LOG; }
});
await test("Arabic dubbed and nothing in it is a verse: no line is kept, nothing is flagged as Quranic, no credit line", async () => {
  await withChunkText({ c0001: "نبدأ اليوم درسا جديدا عن الصبر", c0002: "ذهبت الى السوق امس لاشتري بعض الخضار والفواكه", c0003: "ثم نشرح الدرس بعد ذلك بالتفصيل" }, async () => {
    const job = jobsMod.createJob(makeSource("ar2.wav"));
    const r = await transcribeJob({ job, settings: sett({ dubLang: "ar", ignoreLang: "off", ignoreQuran: true }) });
    assert.equal(r.stats.quran, 0); assert.equal(r.stats.ar, 0);
    const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
    assert.ok(!/\] QR/.test(review) && !review.includes("Tanzil"), review); assert.equal(bodyOf(review).length, 3);
  });
});
await test("only the verses are kept (English dubbed): a verse inside an Arabic sentence is cut out, the Arabic words around it go back to the dubbed role marked ?", async () => {
  await withChunkText({ c0002: "قال الله تعالى قل هو الله احد الله الصمد هذا يدل على التوحيد" }, async () => {
    const job = jobsMod.createJob(makeSource("en1.wav"));
    const r = await transcribeJob({ job, settings: sett({ dubLang: "en", ignoreLang: "off", ignoreQuran: true }) });
    const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
    const tags = bodyOf(review).map((l) => l.match(/\] ([A-Z]{2}\??)/)[1]);
    assert.deepEqual(tags, ["EN", "EN?", "QR?", "EN?", "EN"], review); assert.ok(!hasVerseNumber(review));
    assert.equal(r.stats.quranSplit, 1); assert.equal(r.stats.quran, 1); assert.equal(r.stats.quranBack, 2);
    assert.ok(r.warnings.some((w) => /NOT kept/.test(w)));
  });
});
await test("splitEmbedded: nothing to cut → the units as they were, no audio needed; a missing audio file is an error that step 1 catches (the lines then stay whole, with a warning)", async () => {
  const same = [{ id: "u001", lang: "en", start: 0, end: 2, text: "x" }];
  const r = await VS.splitEmbedded({ job: { id: "none" }, units: same, embedded: [], settings: sett({}) }); assert.equal(r.units, same); assert.equal(r.split, 0);
  const job = jobsMod.createJob(makeSource("ar3.wav"));
  await assert.rejects(() => VS.splitEmbedded({ job, units: [{ id: "u001", lang: "en", start: 0, end: 2, text: lecture }], embedded: [{ id: "u001", match: lectureMatch }], settings: sett({}) }), /ffmpeg failed|FFMPEG_FAILED|No such file/i);
  const src = read("src", "pipeline", "transcribe.js"); assert.match(src, /verse split failed/); assert.match(src, /those lines stay whole/);
});

// ---- the request for the AI ------------------------------------------------------------------------------------------
console.log("the request for the AI");
await test("with only the verses kept (also when Arabic is dubbed) the paragraph about recordings stays and names the Quranic recitation; without anything kept it is gone", () => {
  for (const Lx of [L.resolveLangs("ar", "off", true), L.resolveLangs("en", "off", true)]) {
    const t = PB.instructionsFor(Lx);
    assert.match(t, /">>> QURANIC RECITATION"\. That is a recording of the Quran being recited/); assert.match(t, /\(with the Quranic recitation, if one follows\)/); assert.match(t, /Never output the ">>>" lines/);
    assert.equal(PB.recordingMarker(Lx), "QURANIC RECITATION");
  }
  assert.match(PB.instructionsFor(L.resolveLangs("ar", "off", true)), /lines marked \[L001\], \[L002\] … are the Arabic speech/);
  const none = PB.instructionsFor(L.resolveLangs("en", "off", false)); assert.ok(!none.includes(">>>"));
  assert.equal(PB.instructionsFor(L.resolveLangs("en", "ar")), PB.INSTRUCTIONS, "the default pair is unchanged");
});
await test("a kept verse is shown to the AI between the lines with the marker", () => {
  const out = PB.renderRequest([{ kind: "line", id: "L001", text: "قال الله تعالى", enSec: 1 }, { kind: "kept", text: "قُلْ هُوَ ٱللَّهُ أَحَدٌ" }, { kind: "line", id: "L002", text: "هذا يدل على التوحيد", enSec: 2 }], { L: L.resolveLangs("ar", "off", true) });
  assert.match(out, />>> QURANIC RECITATION \(stays as recorded\): قُلْ هُوَ/);
});

// ---- no verse number, anywhere --------------------------------------------------------------------------------------------
console.log("no verse numbers");
await test("no verse number is written by any module: the old marks are gone, the review file and the report carry none, old files still read", () => {
  assert.equal(Q.refMark, undefined); assert.equal(Q.readRefMark, undefined);
  for (const f of ["src/pipeline/reviewFile.js", "src/pipeline/transcribe.js", "src/workflow/stages.js", "src/pipeline/finalLine.js"]) assert.doesNotMatch(read(...f.split("/")), /quranRefs|refMark|readRefMark|\.quran\??\.ref\b/, f);
  const old = RV.parseReview("[00:01.000 - 00:03.000] QR | ﴿112:1﴾ قُلْ هُوَ ٱللَّهُ أَحَدٌ\n[00:04.000 - 00:06.000] EN | Hello there\n", { duration: 10, L: L.resolveLangs("en", "off", true) });
  assert.deepEqual(old.issues, []); assert.equal(old.units[0].text, "قُلْ هُوَ ٱللَّهُ أَحَدٌ"); assert.deepEqual(old.units[0].quran, {});
  assert.ok(!hasVerseNumber(RV.renderReview(old.units, { source: "x.mp4", duration: 10, L: L.resolveLangs("en", "off", true) })));
});

console.log(`\n${passed} passed`);
