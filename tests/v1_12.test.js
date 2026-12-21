// v1.5.5 — (1) the Quran text shipped with the tool and the recognition of Quranic verses (src/pipeline/quran.js), also inside the review file and step 1,
//          (2) the three language questions (src/pipeline/langQuestions.js, src/workflow/languageScreens.js),
//          (3) the open Settings list with headings (src/pipeline/settingsLayout.js, headings in numberedMenuCore.js).
// Pure logic is tested directly; step 1 runs against the fake speech engine (tests/fake-whisper.js).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v1_12-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.VOICES_DIR = path.join(tmp, "voices");
process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.WHISPER_PROGRESS_MS = "40";
process.env.WHISPER_OUTPUT_GRACE_MS = "10";

const Q = await import("../src/pipeline/quran.js");
const RV = await import("../src/pipeline/reviewFile.js");
const L = await import("../src/pipeline/languages.js");
const LQ = await import("../src/pipeline/langQuestions.js");
const SL = await import("../src/pipeline/settingsLayout.js");
const NM = await import("../src/utils/numberedMenuCore.js");
const FL = await import("../src/pipeline/finalLine.js");
const PROTO = await import("../src/agent/protocol.js");
const { default: config } = await import("../src/config.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8");

// ---- the text of the Quran ------------------------------------------------------------------------
console.log("the Quran text (Tanzil) shipped with the tool");
const raw = fs.readFileSync(Q.QURAN_FILE, "utf8");
const parsed = Q.parseTanzil(raw);
await test("the file is the text as distributed: same bytes (line endings aside), 6236 verses, the right count per sura, the copyright block in place", () => {
  assert.equal(crypto.createHash("sha256").update(raw.replace(/\r\n/g, "\n"), "utf8").digest("hex"), "9cae2cb7e075379e374fdb277d421f6451687b33cc3bb98a276e2da4e204ea0b", "the shipped Quran text was changed");
  assert.equal(parsed.verses.length, Q.QURAN_VERSES);
  const per = {}; for (const v of parsed.verses) per[v.s] = (per[v.s] || 0) + 1;
  assert.equal(Object.keys(per).length, 114);
  for (const [sura, n] of Object.entries({ 1: 7, 2: 286, 3: 200, 9: 129, 36: 83, 55: 78, 112: 4, 114: 6 })) assert.equal(per[sura], n, `sura ${sura}`);
  assert.ok(parsed.header.some((l) => /DO NOT REMOVE OR CHANGE THIS COPYRIGHT BLOCK/.test(l)));
  assert.ok(parsed.header.some((l) => /tanzil\.net/i.test(l)) && parsed.header.some((l) => /Creative Commons Attribution 3\.0/.test(l)));
  assert.match(Q.QURAN_CREDIT, /Tanzil Project \(https:\/\/tanzil\.net\), Creative Commons Attribution 3\.0 — used unmodified/);
});
await test("git must not touch the file: .gitattributes marks it -text (line endings kept as distributed)", () => {
  assert.match(read(".gitattributes"), /^src\/data\/quran-uthmani\.txt -text$/m);
});
await test("parseTanzil: sura|aya|text lines, # lines are the notice, a BOM and blank lines are ignored", () => {
  const r = Q.parseTanzil("\uFEFF# notice\r\n\r\n1|1|بِسْمِ\r\n1|2| الْحَمْدُ \r\nnot a verse\r\n");
  assert.deepEqual(r.header, ["# notice"]); assert.deepEqual(r.verses, [{ s: 1, a: 1, text: "بِسْمِ" }, { s: 1, a: 2, text: "الْحَمْدُ" }]);
});

console.log("recognising verses");
await test("reduceWord: marks, tatweel and the shapes of alef / ya / ta marbuta / hamza carriers are unified; other letters stay; wordSim is 1 for equal words and falls with every wrong letter", () => {
  assert.equal(Q.reduceWord("ٱللَّهُ"), "الله"); assert.equal(Q.reduceWord("أَحَدٌ"), "احد"); assert.equal(Q.reduceWord("رَحْمَةً"), "رحمه"); assert.equal(Q.reduceWord("مُؤْمِنِينَ"), "مومنين");
  assert.equal(Q.reduceWord("هُدًى"), "هدي"); assert.equal(Q.reduceWord("كـتاب"), "كتاب"); assert.equal(Q.reduceWord("(،.)"), ""); assert.equal(Q.reduceWord(undefined), "");
  assert.deepEqual(Q.reduceText("قُلْ  هُوَ ٱللَّهُ"), ["قل", "هو", "الله"]);
  assert.equal(Q.wordSim("الله", "الله"), 1); assert.ok(Q.wordSim("تاخذه", "تاخده") >= 0.7 && Q.wordSim("تاخذه", "تاخده") < 1); assert.ok(Q.wordSim("الله", "بيت") < 0.5);
});
const idx = Q.loadQuran();
const verse = (sura, aya) => parsed.verses.find((v) => v.s === sura && v.a === aya).text; // the text exactly as distributed
const noBasmala = (t) => t.split(" ").slice(4).join(" "); // Tanzil puts the Basmala in front of verse 1 of every sura except the first and the ninth
await test("the index is built once (memoized) and holds every verse", () => {
  assert.equal(Q.loadQuran(), idx); assert.equal(idx.verses.length, 6236); assert.ok(idx.words.length > 77000);
});
await test("a verse written without marks is found with its EXACT text (Ayat al-Kursi: the start of the verse is `partial` when it stops early)", () => {
  const m = Q.matchQuran("الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم", idx);
  assert.equal(m.ref, "2:255"); assert.equal(m.partial, true); assert.equal(m.coverage, 1);
  assert.equal(m.text, Q.versesText(2, 255, 255, idx).split(" ").slice(0, m.text.split(" ").length).join(" "), "the text is the Mushaf's, word for word");
  assert.notEqual(m.text, "الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم", "the text has the marks of the Quran text, not the letters of the engine"); assert.deepEqual(Q.reduceText(m.text), Q.reduceText("الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم"));
});
await test("a whole short verse is found, not partial; the words of the engine need no marks, hamza shapes or taa marbuta to be right", () => {
  const m = Q.matchQuran("قل هو الله احد", idx); assert.equal(m.ref, "112:1"); assert.equal(m.partial, false); assert.equal(m.text, noBasmala(verse(112, 1)));
  assert.equal(Q.matchQuran("قل هو الله احد الله الصمد", idx).ref, "112:1-2", "two verses in a row are one range");
  const two = Q.matchQuran("الحمد لله رب العالمين ثم قال قل هو الله احد", idx);
  assert.equal(two.pieces.length, 2, "two verses from different places (a word of comment between them) are two pieces, in the order of the passage"); assert.ok(two.ref.endsWith(" + 112:1"), two.ref); assert.equal(two.coverage, 1);
});
await test("the Basmala alone is 1:1; the Basmala in front of a verse stays with it (the text carries both)", () => {
  assert.equal(Q.matchQuran("بسم الله الرحمن الرحيم", idx).ref, "1:1");
  const m = Q.matchQuran("بسم الله الرحمن الرحيم قل هو الله احد", idx);
  assert.equal(m.ref, "112:1"); assert.equal(m.text, verse(112, 1), "the Basmala and the verse, exactly as distributed");
});
await test("several verses in a row get one range; a passage that starts mid-verse or ends mid-verse is partial", () => {
  const m = Q.matchQuran("الحمد لله رب العالمين الرحمن الرحيم مالك يوم الدين", idx); assert.equal(m.ref, "1:2-4"); assert.equal(m.partial, false);
  assert.equal(Q.matchQuran("لا تاخذه سنه ولا نوم له ما في السماوات وما في الارض", idx).partial, true);
});
await test("the engine's mistakes do not hide a verse: a wrong letter, a dropped word and an imla'i spelling are all found (32 verses × 3 changes)", () => {
  const sample = idx.verses.filter((v, i) => v.orig.length >= 8 && i % 120 === 0);
  assert.ok(sample.length >= 30);
  let ok = 0, total = 0; const bad = [];
  for (const v of sample) {
    const ws = v.orig.map(Q.reduceWord);
    const dropped = ws.slice(); dropped.splice(Math.floor(dropped.length / 2), 1);
    const wrong = ws.slice(); wrong[1] = wrong[1].replace(/./, "ب");
    for (const [kind, words] of [["plain", ws], ["dropped", dropped], ["wrong", wrong]]) {
      total++; const m = Q.matchQuran(words.join(" "), idx);
      if (m && m.ref.startsWith(`${v.s}:${v.a}`)) ok++; else bad.push(`${kind} ${v.s}:${v.a} → ${m?.ref}`);
    }
  }
  assert.ok(ok / total >= 0.95, `${ok}/${total}: ${bad.join(" | ")}`);
});
await test("ordinary Arabic is NOT a verse (prose, a hadith, a lesson): nothing is replaced; fewer than 3 words is never matched", () => {
  for (const t of ["ذهبت الى السوق امس لاشتري بعض الخضار والفواكه", "قال رسول الله صلى الله عليه وسلم انما الاعمال بالنيات", "اليوم سنتحدث عن اهمية الصبر في حياتنا اليومية", "يا اخوه الكرام نبدا درسنا بحمد الله والصلاة على رسوله", "كان الصحابه رضي الله عنهم يجتهدون في طلب العلم", "ان الله مع الصابرين كما قال العلماء في هذا الباب"]) assert.equal(Q.matchQuran(t, idx), null, t);
  assert.equal(Q.matchQuran("الحمد لله", idx), null); assert.equal(Q.matchQuran("قل هو", idx), null); assert.equal(Q.matchQuran("", idx), null); assert.equal(Q.matchQuran(undefined, idx), null);
  assert.equal(Q.matchQuran("hello world this is English", idx), null);
});
await test("a verse inside a longer sentence is not split out (coverage below the limit → no match)", () => {
  assert.equal(Q.matchQuran("اليوم سنقرا معا قل هو الله احد ثم نشرح معناها في هذا الدرس الطويل", idx), null);
  assert.equal(Q.LIMITS.minCoverage, 0.8); assert.equal(Q.LIMITS.minWords, 3);
});
await test("a passage is matched in milliseconds, not seconds", () => {
  const t0 = Date.now(); for (let i = 0; i < 20; i++) Q.matchQuran("الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم", idx); assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms for 20 passages`);
});
await test("versesText gives the text of whole verses by number, null when there is no such verse", () => {
  assert.equal(Q.versesText(112, 2, 2, idx), verse(112, 2)); assert.equal(Q.versesText(999, 1, 1, idx), null);
  assert.equal(Q.versesText(112, 1, 2, idx), `${Q.versesText(112, 1, 1, idx)} ${Q.versesText(112, 2, 2, idx)}`);
});
await test("markVerses: only candidates are looked at; a verse gets its exact text (only the spoken part), everything else is returned untouched; a sure match clears the doubt, a partial one keeps it", () => {
  const units = [
    { id: "u001", lang: "en", text: "قل هو الله احد", uncertain: false }, // not a candidate (dubbed language)
    { id: "u002", lang: "ar", text: "قل هو الله احد", uncertain: true },
    { id: "u003", lang: "ar", text: "الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم", uncertain: true },
    { id: "u004", lang: "ar", text: "ذهبت الى السوق امس لاشتري بعض الخضار", uncertain: true },
    { id: "u005", lang: "ar", text: "", uncertain: true },
  ];
  const r = Q.markVerses(units, { idx });
  assert.equal(r.checked, 3); assert.deepEqual(r.found.map((f) => f.id), ["u002", "u003"]);
  assert.equal(r.units[0], units[0]); assert.equal(r.units[3], units[3]); assert.equal(r.units[4], units[4]);
  assert.equal(r.units[1].text, noBasmala(verse(112, 1))); assert.ok(r.units[1].quran && !("ref" in r.units[1].quran), "no verse number is stored in the unit"); assert.equal(r.units[1].uncertain, false);
  assert.equal(r.units[2].quran.partial, true); assert.equal(r.units[2].uncertain, true);
  assert.equal(units[1].text, "قل هو الله احد", "the input is not changed");
});
await test("releaseNonVerses (only the verses are kept): Arabic that is not a verse goes back to the dubbed language, marked uncertain; verses and empty Arabic stay", () => {
  const units = [{ id: "a", lang: "ar", text: "كلام عادي", quran: undefined }, { id: "b", lang: "ar", text: "قُلْ", quran: { partial: false } }, { id: "c", lang: "ar", text: "" }, { id: "d", lang: "en", text: "x" }];
  const r = Q.releaseNonVerses(units);
  assert.equal(r.back, 1); assert.deepEqual(r.units.map((u) => u.lang), ["en", "ar", "ar", "en"]); assert.equal(r.units[0].uncertain, true);
});
await test("stripVerseNumber: a verse number typed by hand or written by an older file is dropped; nothing else is touched", () => {
  assert.equal(Q.stripVerseNumber("\ufd3f2:255\ufd3e نص"), "نص"); assert.equal(Q.stripVerseNumber("﴿1:2-4﴾ x"), "x"); assert.equal(Q.stripVerseNumber("﴿1:1 + 112:1﴾ x"), "x"); assert.equal(Q.stripVerseNumber("(2:255) text"), "text");
  assert.equal(Q.stripVerseNumber("no mark here"), "no mark here"); assert.equal(Q.stripVerseNumber("﴿abc﴾ x"), "﴿abc﴾ x"); assert.equal(Q.stripVerseNumber(undefined), "");
  assert.equal(Q.refMark, undefined, "verse numbers are never written"); assert.equal(Q.readRefMark, undefined);
});

// ---- the languages -------------------------------------------------------------------------------
console.log("languages: the Quranic flag");
await test("resolveLangs / settingsLangs / jobLangs carry `quran`; engineLangs lets the speech engine look for Arabic when only the verses are kept", () => {
  assert.equal(L.resolveLangs("en", "ar").quran, false); assert.equal(L.resolveLangs("en", "off", true).quran, true);
  assert.equal(L.settingsLangs({ dubLang: "en", ignoreLang: "off", ignoreQuran: true }).quran, true); assert.equal(L.settingsLangs({}).quran, false);
  assert.equal(L.jobLangs({ langs: { dub: "en", ignore: "off", quran: true } }).quran, true); assert.equal(L.jobLangs({ langs: { dub: "en", ignore: "ar" } }).quran, false); assert.equal(L.jobLangs(undefined).ignore, "ar");
  const only = L.resolveLangs("en", "off", true); const e = L.engineLangs(only);
  assert.equal(e.ignore, "ar"); assert.equal(e.off, false); assert.equal(e.quran, true); assert.equal(e.dub, "en");
  const plain = L.resolveLangs("en", "ar"); assert.equal(L.engineLangs(plain), plain, "no change when a language is ignored anyway");
  const nothing = L.resolveLangs("en", "off"); assert.equal(L.engineLangs(nothing), nothing, "no change when nothing is kept");
});

// ---- the review file ------------------------------------------------------------------------------
console.log("the review file: tag QR");
const meta = (Lx) => ({ source: "x.mp4", duration: 40, L: Lx });
const sample = () => [
  { id: "u001", lang: "en", start: 0, end: 5, text: "Welcome to the lesson", uncertain: false },
  { id: "u002", lang: "ar", start: 5.5, end: 20, text: "الله لا اله الا هو الحي القيوم لا تاخذه سنه ولا نوم", uncertain: true },
  { id: "u003", lang: "en", start: 21, end: 25, text: "And that was the verse", uncertain: false },
  { id: "u004", lang: "ar", start: 26, end: 27, text: "", uncertain: true },
];
for (const [label, Lx] of [["a language is ignored (Arabic)", L.resolveLangs("en", "ar")], ["only the verses are kept", L.resolveLangs("en", "off", true)]]) {
  await test(`${label}: a verse is written as QR with its exact spoken text and NO number, the credit line is added, the file parses back to the same units and renders identically`, () => {
    const units = Q.markVerses(sample(), { idx }).units;
    const text = RV.renderReview(units, meta(Lx));
    assert.ok(text.includes(`] QR? | ${units[1].text}`), text); assert.ok(!/[\ufd3e\ufd3f]|\|[^\n]*\d+:\d+/.test(text.split("\n").filter((l) => !l.startsWith("#")).join("\n")), "no verse number in the file"); assert.equal(units[1].text.split(" ")[0], verse(2, 255).split(" ")[0]);
    assert.match(text, /^#   QR = Quranic recitation/m); assert.ok(!text.includes("verse numbers")); assert.ok(text.includes(`# ${Q.QURAN_CREDIT}`));
    const back = RV.parseReview(text, { duration: 40, L: Lx });
    assert.deepEqual(back.issues, [], JSON.stringify(back.issues));
    assert.deepEqual(back.units.map((u) => `${u.id}:${u.lang}:${u.quran ? "Q" : "-"}`), ["u001:en:-", "u002:ar:Q", "u003:en:-", "u004:ar:-"]);
    assert.equal(back.units[1].text, units[1].text, "the Quran text is not masked and not changed by the round trip");
    assert.equal(RV.renderReview(back.units, meta(Lx)), text);
  });
}
await test("without any verse there is no credit line and no ﴿ ﴾; a person may write the tag QR by hand (no reference → still kept as recorded)", () => {
  const Lx = L.resolveLangs("en", "off", true);
  const plain = RV.renderReview([{ id: "u001", lang: "en", start: 0, end: 5, text: "Hello there", uncertain: false }], meta(Lx));
  assert.ok(!plain.includes(Q.QURAN_CREDIT) && !plain.includes("Tanzil") && !plain.split("\n").filter((l) => !l.startsWith("#")).join("\n").includes("\ufd3f"));
  const back = RV.parseReview(plain.replace("EN  | Hello there", "QR  | …"), { duration: 40, L: Lx });
  assert.equal(back.units[0].lang, "ar"); assert.equal(back.units[0].quran, undefined);
  assert.equal(RV.QURAN_TAG, "QR");
});
await test("the text of a verse is NEVER masked, while other kept Arabic still is (…)", () => {
  const Lx = L.resolveLangs("en", "ar");
  const units = [{ id: "u001", lang: "ar", start: 0, end: 3, text: "كلام عادي هنا", uncertain: false }, { id: "u002", lang: "ar", start: 4, end: 8, text: noBasmala(verse(112, 1)), quran: { partial: false }, uncertain: false }];
  const text = RV.renderReview(units, meta(Lx));
  assert.match(text, /\] AR\s*\| …/); assert.ok(text.includes(`] QR  | ${noBasmala(verse(112, 1))}`), text);
});

// ---- step 1 with the fake engine --------------------------------------------------------------------
console.log("step 1 (fake engine): recognising verses");
const sine = (hz, d) => ["-f", "lavfi", "-i", `sine=f=${hz}:d=${d}`];
const makeSource = (name) => {
  const f = path.join(tmp, name);
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...sine(300, 2), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.6", ...sine(880, 2), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.6", ...sine(300, 2),
    "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", f]);
  return f;
};
const { transcribeJob } = await import("../src/pipeline/transcribe.js");
const jobsMod = await import("../src/jobs.js");
const sett = (o) => ({ ...config.defaults, silenceAuto: false, silenceDb: -35, ...o });
const withArabic = async (text, fn) => { process.env.FAKE_AR_TEXT = text; try { await fn(); } finally { delete process.env.FAKE_AR_TEXT; } };
await test("Arabic ignored: the recitation in the high tone becomes a QR line with the exact text; the job and the statistics remember it", async () => {
  await withArabic("قل هو الله احد", async () => {
    const job = jobsMod.createJob(makeSource("a1.wav"));
    const r = await transcribeJob({ job, settings: sett({ dubLang: "en", ignoreLang: "ar" }) });
    assert.deepEqual(job.langs, { dub: "en", ignore: "ar" }); assert.equal(r.stats.quran, 1); assert.equal(r.stats.quranRefs, undefined, "no verse numbers in the statistics"); assert.equal(r.stats.quranBack, 0);
    const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
    assert.ok(review.includes(`QR  | ${noBasmala(verse(112, 1))}`) || review.includes(`QR? | ${noBasmala(verse(112, 1))}`), review); assert.ok(review.includes(Q.QURAN_CREDIT));
    assert.ok(!r.warnings.some((w) => /NOT kept/.test(w)));
  });
});
await test("Arabic ignored, ordinary Arabic in the high tone: no verse is invented (the line stays AR)", async () => {
  await withArabic("ذهبت الى السوق امس لاشتري بعض الخضار والفواكه", async () => {
    const job = jobsMod.createJob(makeSource("a2.wav"));
    const r = await transcribeJob({ job, settings: sett({ dubLang: "en", ignoreLang: "ar" }) });
    assert.equal(r.stats.quran, 0); const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
    assert.ok(!/QR/.test(review.replace(/^#.*$/gm, ""))); assert.match(review, /\] AR\??\s*\|/); assert.ok(!review.includes("Tanzil"));
  });
});
await test("only the verses are kept (nothing else ignored): the engine still listens for Arabic; a verse stays QR, other Arabic goes back to the dubbed language marked ? with a warning; the job remembers quran", async () => {
  const argsLog = path.join(tmp, "args-q.log"); process.env.FAKE_ARGS_LOG = argsLog;
  try {
    await withArabic("قل هو الله احد", async () => {
      const job = jobsMod.createJob(makeSource("b1.wav"));
      const r = await transcribeJob({ job, settings: sett({ dubLang: "en", ignoreLang: "off", ignoreQuran: true }) });
      assert.deepEqual(job.langs, { dub: "en", ignore: "off", quran: true }); assert.equal(r.stats.quran, 1); assert.equal(r.stats.quranBack, 0);
      const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
      assert.match(review, /\] QR\??\s*\| قُلْ هُوَ/); assert.match(review, /\] EN\s*\| This is English/);
      const langs = fs.readFileSync(argsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)).map((a) => a[a.indexOf("--language") + 1]).filter(Boolean);
      assert.ok(langs.includes("ar") && langs.includes("en"), `passes were forced to: ${langs}`);
    });
    await withArabic("ذهبت الى السوق امس لاشتري بعض الخضار والفواكه", async () => {
      const job = jobsMod.createJob(makeSource("b2.wav"));
      const r = await transcribeJob({ job, settings: sett({ dubLang: "en", ignoreLang: "off", ignoreQuran: true }) });
      assert.equal(r.stats.quran, 0); assert.ok(r.stats.quranBack >= 1, JSON.stringify(r.stats));
      assert.ok(r.warnings.some((w) => /NOT Quranic verses|are not Quranic verses/.test(w) && /NOT kept/.test(w)), r.warnings.join("|"));
      const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
      assert.ok(!/\] AR/.test(review) && !/\] QR/.test(review.replace(/^#.*$/gm, "")), "all lines are dubbed lines");
      assert.match(review, /\] EN\?\s*\|/);
    });
  } finally { delete process.env.FAKE_ARGS_LOG; }
});
await test("the step-1 report and the final line mention the verses", () => {
  const base = { units: 4, en: 3, ar: 1, dubName: "English", ignoreName: "Arabic" };
  assert.match(FL.transcribeDone({ ...base, quran: 2 }).text, /2 Quranic verse passages kept \(QR\)/); assert.match(FL.transcribeDone({ ...base, quran: 1 }).text, /1 Quranic verse passage kept \(QR\)/);
  assert.doesNotMatch(FL.transcribeDone(base).text, /Quranic/);
  const stages = read("src", "workflow", "stages.js");
  assert.match(stages, /Quranic recitation recognised/); assert.doesNotMatch(stages, /quranRefs/); assert.match(stages, /QURAN_CREDIT/);
});

// ---- the three language questions -------------------------------------------------------------------
console.log("the three language questions");
await test("question 1 lists the languages that can be dubbed (each with its accuracy), and nothing else", () => {
  const c = LQ.audioLanguageChoices();
  assert.deepEqual(c.map((x) => x.value), L.LANGUAGES.map((l) => l.code)); assert.ok(c.every((x) => /\(\w+\) — /.test(x.name)));
  assert.ok(c.some((x) => x.value === "en")); assert.ok(c.some((x) => x.value === "ar"), "Arabic is offered as a language to dub (it is needed for lectures), with a warning about its error rate");
});
await test("question 3 lists the Quranic verses first, then nothing, then the languages that can be kept; the target (and the dubbed language) are never offered", () => {
  const c = LQ.keepChoices("en", ["ur"]);
  assert.deepEqual(c.slice(0, 2).map((x) => x.value), [LQ.KEEP_QURAN, LQ.KEEP_NOTHING]); assert.match(c[0].name, /^Quranic verses/);
  assert.ok(c.some((x) => x.value === "ar") && !c.some((x) => x.value === "en") && !c.some((x) => x.value === "ur"));
  assert.ok(!LQ.keepChoices("es", []).some((x) => x.value === "es"));
  assert.equal(new Set(c.map((x) => x.value)).size, c.length);
});
await test("keepPatch / keepValueOf / keepSummary: the choice, the saved settings and the line in Settings agree for each kind of choice", () => {
  assert.deepEqual(LQ.keepPatch("quran"), { ignoreLang: "off", ignoreQuran: true }); assert.deepEqual(LQ.keepPatch("none"), { ignoreLang: "off", ignoreQuran: false }); assert.deepEqual(LQ.keepPatch("ru"), { ignoreLang: "ru", ignoreQuran: false });
  for (const v of ["quran", "none", "ar", "ru"]) assert.equal(LQ.keepValueOf(LQ.keepPatch(v)), v, v);
  assert.equal(LQ.keepValueOf({}), "ar", "the default: Arabic is kept");
  assert.match(LQ.keepSummary({ ignoreLang: "off", ignoreQuran: true }), /Quranic verses/); assert.match(LQ.keepSummary({ ignoreLang: "off" }), /nothing/); assert.match(LQ.keepSummary({ ignoreLang: "ar" }), /Arabic \[ar\]/);
  assert.match(LQ.keepSummary({ ignoreLang: "ar", ignoreQuran: true }), /Arabic \[ar\] \+ Quranic verses/);
});
await test("keepProblem: a kept language that does not fit the dubbed one is refused; nothing, the Quranic verses and a fitting language are not", () => {
  assert.equal(LQ.keepProblem("en", "quran"), null); assert.equal(LQ.keepProblem("en", "none"), null); assert.equal(LQ.keepProblem("en", "ar"), null);
  assert.match(String(LQ.keepProblem("es", "es")), /must be different/);
});
await test("the explanation of the Quranic choice is shown with question 3: three short lines that say why", () => {
  assert.equal(LQ.QURAN_EXPLAIN.length, 3); assert.match(LQ.QURAN_EXPLAIN[0], /verses are dubbed badly/); assert.match(LQ.QURAN_EXPLAIN[1], /left exactly as it is/); assert.match(LQ.QURAN_EXPLAIN[2], /text of the Quran/);
  assert.match(LQ.Q1_TEXT, /^Which language is spoken/); assert.match(LQ.Q3_TEXT, /leave exactly as it is/);
});
await test("new settings: ignoreQuran and welcomeDone start false (the welcome questions are asked once; the Quranic choice is off until chosen)", () => {
  assert.equal(config.defaults.ignoreQuran, false); assert.equal(config.defaults.welcomeDone, false);
});
await test("the welcome questions are wired into main(): once, never in an assistant (agent/MCP) run or a scripted run; the screens ask the three questions in order and can all be skipped", () => {
  const idxSrc = read("src", "index.js");
  assert.match(idxSrc, /if \(!getSettings\(\)\.welcomeDone && !agentMode\(\) && !scriptedRun\(\)\) \{\s*try \{ await welcomeQuestions\(\)/);
  assert.ok(idxSrc.indexOf("welcomeQuestions()") < idxSrc.indexOf('"What do you want to do?"'), "the welcome comes before the main menu");
  const scr = read("src", "workflow", "languageScreens.js");
  assert.ok(scr.indexOf("askAudioLanguage({ welcome: true })") < scr.indexOf("askTargetLanguage()") && scr.indexOf("askTargetLanguage()") < scr.lastIndexOf("askKeep({ welcome: true })"));
  assert.match(scr, /saveSettings\(\{ welcomeDone: true \}\)/); assert.match(scr, /Skip — keep the current setting/);
});

// ---- the open Settings list ---------------------------------------------------------------------------
console.log("Settings: one open list with headings");
const idxSrc = read("src", "index.js");
const fnText = (name) => { const i = idxSrc.search(new RegExp(`\\n(async )?function ${name}\\(`)); assert.ok(i >= 0, name); const j = idxSrc.indexOf("\n}\n", i); return idxSrc.slice(i, j); };
const valuesIn = (t) => [...t.matchAll(/value: "([^"]+)"/g)].map((m) => m[1]);
await test("every entry of the list stands in exactly one section; no section lists an entry that does not exist; none is left under 'More'", () => {
  const entries = [...valuesIn(fnText("settingsEntries")), ...valuesIn(fnText("apiEntries")), ...valuesIn(fnText("fittingEntries"))].filter((v) => !["destroy", "back"].includes(v));
  const placed = SL.SECTIONS.flatMap((s) => s.values);
  assert.equal(new Set(placed).size, placed.length, "a value is listed in two sections");
  assert.deepEqual([...new Set(entries)].filter((v) => !placed.includes(v)), [], "entries without a section");
  assert.deepEqual(placed.filter((v) => !entries.includes(v)), [], "sections list entries that do not exist");
  for (const v of placed) assert.ok(new RegExp(`c === "${v}"|startsWith\\("${v.split("-")[0]}-"\\)`).test(idxSrc), `nothing handles ${v}`);
});
await test("layoutSettings: sections in order, each with a heading above its first entry; an empty section has no heading; unknown entries go under 'More'; the tail follows", () => {
  const e = (v) => [v, { name: `name of ${v}` }];
  const out = SL.layoutSettings(Object.fromEntries([e("check"), e("dublang"), e("zzz-new"), e("api-key"), e("targetlang")]), { tail: [{ name: "Destroy", value: "destroy", danger: true }, { name: "← Back", value: "back" }] });
  const names = out.map((x) => x.heading ?? x.value);
  assert.deepEqual(names, [SL.SECTIONS[0].heading, "dublang", "targetlang", SL.SECTIONS[1].heading, "api-key", SL.SECTIONS.at(-1).heading, "check", SL.MORE_HEADING, "zzz-new", "destroy", "back"]);
  assert.equal(out.find((x) => x.value === "destroy").danger, true);
  assert.deepEqual(SL.layoutSettings({}, {}), []);
});
await test("the order is by priority: languages first (the three questions in order), then online services, voice and dubbing style, transcription, lip-sync, the tool", () => {
  assert.deepEqual(SL.SECTIONS.map((s) => s.id), ["languages", "services", "voice", "transcribe", "lipsync", "tool"]);
  assert.deepEqual(SL.SECTIONS[0].values.slice(0, 3), ["dublang", "targetlang", "ignorelang"]);
  assert.ok(SL.SECTIONS.every((s) => /^[A-Z]/.test(s.heading) && s.heading.length > 5));
  assert.equal(SL.KNOWN_VALUES.length, new Set(SL.KNOWN_VALUES).size);
  const src = fnText("settingsMenu"); assert.match(src, /layoutSettings\(settingsEntries\(s, st\)/); assert.match(src, /askMenu\("Settings", list, last\)/);
  assert.ok(!/groupEntries|settingsGroup/.test(idxSrc), "the group buttons are gone");
});
await test("headings in menus: withHeadings folds a heading into the next option; numbering and answers count only real options", () => {
  const out = NM.withHeadings([{ heading: "A" }, { name: "one", value: 1 }, { name: "two", value: 2 }, { heading: "B" }, "three", { name: "four", value: 4 }, { heading: "dangling" }]);
  assert.deepEqual(out.map((c) => (typeof c === "string" ? c : c.value)), [1, 2, "three", 4]);
  assert.equal(out[0].heading, "A"); assert.equal(out[1].heading, undefined); assert.equal(out[2].heading, "B"); assert.equal(out[2].name, "three");
  assert.deepEqual(NM.withHeadings([{ heading: "A" }, { heading: "B" }, { name: "x", value: 1 }]).map((c) => c.heading), ["A · B"]);
  assert.deepEqual(NM.withHeadings(undefined), []);
  assert.deepEqual(NM.withHeadings(["a", { name: "b", value: 2 }]), ["a", { name: "b", value: 2 }], "a menu without headings is unchanged");
});
await test("menuLines prints the heading (upper case) above its option without a number of its own; a window that starts inside a section repeats the heading as '(continued)'", () => {
  const items = NM.withHeadings([{ heading: "Languages" }, ...Array.from({ length: 5 }, (_, i) => ({ name: `a${i + 1}`, value: `a${i + 1}` })), { heading: "Voice" }, ...Array.from({ length: 5 }, (_, i) => ({ name: `b${i + 1}`, value: `b${i + 1}` }))]);
  const first = NM.menuLines({ message: "Settings", items, cursor: 0, pageSize: 4 });
  assert.equal(first[1], "  LANGUAGES"); assert.match(first[2], /^❯\s+a1/); assert.match(first[3], /^2\.\s+a2/);
  const mid = NM.menuLines({ message: "Settings", items, cursor: 6, pageSize: 4 });
  assert.ok(mid.some((l) => l === "  VOICE"), mid.join("\n"));
  const later = NM.menuLines({ message: "Settings", items, cursor: 8, pageSize: 3 });
  assert.ok(later.some((l) => /\(continued\) VOICE/.test(l)), later.join("\n"));
  assert.equal(NM.menuLines({ message: "Q", items: ["x", "y"], cursor: 0 }).length, 3, "no heading lines without headings");
});
await test("the web page and the assistant protocol carry the heading: `heading` for the page, `section` for assistants (only on the first option of a section)", () => {
  assert.match(read("src", "web", "session.js"), /heading: stripAnsi/); assert.match(read("src", "web", "index.html"), /className = "hd"/);
  const q = PROTO.questionView({ id: 1, type: "menu", message: "Settings", choices: [{ name: "a", value: 1, heading: "Languages" }, { name: "b", value: 2 }] });
  assert.equal(q.choices[0].section, "Languages"); assert.ok(!("section" in q.choices[1]));
});

console.log(`\n${passed} passed`);
if (process.exitCode) process.exit(process.exitCode);
