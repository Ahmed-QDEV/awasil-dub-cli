// Lines that hold English AND Arabic: found from their text, split by script, the switch placed from this speaker's pace
// (letters per second of SOUND) and snapped to a real pause.
import assert from "node:assert/strict";
const M = await import("../src/pipeline/mixed.js");
const K = await import("../src/pipeline/keepPhrases.js");
const A = await import("../src/pipeline/autofix.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }
const W = (text) => text.split(/\s+/).map((word) => ({ word, start: 0, end: 0 }));
const nAr = (s) => (s.match(/[\u0621-\u063F\u0641-\u064A]/g) || []).length; // base letters only, like the tool
const nEn = (s) => (s.match(/[A-Za-z]/g) || []).length;

console.log("scripts");
await test("Arabic / Latin / neutral words", () => {
  assert.equal(M.wordScript("وَقَالُوا"), "ar"); assert.equal(M.wordScript("meaning,"), "en");
  assert.equal(M.wordScript("5"), null); assert.equal(M.wordScript("..."), null);
});
await test("a stray Latin syllable inside Arabic (or one Arabic letter inside English) is not a real switch", () => {
  assert.equal(M.scriptRuns(W("الحمد ah لله")).length, 1); assert.equal(M.scriptRuns(W("Now ل look")).length, 1);
});

// the three lines of the real recording that would have broken the dubbing
const REAL = {
  arabicThenEnglish: "فَسَجَدُوا إِلَّا إِبْلِي سَأَبَى وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ So with regards to meaning, Allah told the Malaika or ordered the Malaika to prostrate. So I stopped.",
  englishInsideArabic: "فسجدوا إلا إبليس therefore they prostrated except إبليس",
  englishEndsWithArabic: "But no, that's not my saying, it's وَقَالُوا",
};
console.log("finding mixed lines");
await test("the three real lines are found; clean lines are not", () => {
  const u = (text, lang = "en") => ({ lang, start: 0, end: 5, text });
  const found = A.findMixedLines([u(REAL.arabicThenEnglish), u(REAL.englishInsideArabic, "ar"), u(REAL.englishEndsWithArabic), u("Can I stop anywhere?"), u("الحمد لله", "ar"), u("Assalamu alaikum wa rahmatullahi wa barakatuh."), u("", "ar")]);
  assert.deepEqual(found.map((x) => x.text), [REAL.arabicThenEnglish, REAL.englishInsideArabic, REAL.englishEndsWithArabic, "Assalamu alaikum wa rahmatullahi wa barakatuh."]); // the last one: a line that is ONLY the greeting → relabelled
  assert.deepEqual(M.scriptRuns(W(REAL.englishInsideArabic)).map((r) => r.lang), ["ar", "en", "ar"]);
  assert.deepEqual(M.scriptRuns(W(REAL.arabicThenEnglish)).map((r) => r.lang), ["ar", "en"]);
  assert.deepEqual(M.scriptRuns(W(REAL.englishEndsWithArabic)).map((r) => r.lang), ["en", "ar"]);
});

console.log("the Salam greeting stays in its original voice");
const say = (s) => { const w = s.split(/\s+/); return K.findKeepPhrases(w).map((r) => w.slice(r.from, r.to).join(" ")); };
await test("many spellings of the greeting are found, with their usual continuation; ordinary uses of the word salam are not", () => {
  for (const g of ["Assalamu alaikum wa rahmatullahi wa barakatuh.", "As-salamu alaykum", "Assalamualaikum", "Salam alaikum warahmatullahi wabarakatuh", "Wa alaikum assalam", "Waalaikumussalam", "Assalamu alaikum wa rahmatullah"]) {
    assert.equal(say(g).length, 1, g); assert.equal(say(g)[0], g);
  }
  assert.deepEqual(say("That's what we're talking about. Assalamu alaikum wa rahmatullahi wa barakatuh."), ["Assalamu alaikum wa rahmatullahi wa barakatuh."]);
  assert.deepEqual(say("Assalamualaikum brothers and sisters"), ["Assalamualaikum"]);
  for (const n of ["Salam is peace", "the word salam means peace", "I said salam to him", "alaikum"]) assert.deepEqual(say(n), [], n);
});
await test("extra phrases the user lists are kept too (matched on letters only)", () => {
  const w = "We say Subhanallah and then Ma sha Allah, okay".split(/\s+/);
  const r = K.findKeepPhrases(w, K.parseCustomPhrases("Subhanallah, ma sha Allah"));
  assert.deepEqual(r.map((x) => w.slice(x.from, x.to).join(" ")), ["Subhanallah", "Ma sha Allah,"]);
});
const GREET = "Assalamu alaikum wa rahmatullahi wa barakatuh.";
const LEAD = "That's what we're talking about in this video.";
function span(texts, rates) { // lead 0.3 s, each run's sound = Latin letters / pace, 0.25 s pause between, 0.3 s tail
  let t = 0.3; const silences = [{ start: 0, end: 0.3 }]; const truth = [];
  texts.forEach((tx, i) => { t += nEn(tx) / rates.en; if (i < texts.length - 1) { truth.push(t + 0.125); silences.push({ start: t, end: t + 0.25 }); t += 0.25; } });
  silences.push({ start: t, end: t + 0.3 });
  return { unit: { lang: "en", start: 20, end: Math.round((20 + t + 0.3) * 1000) / 1000, text: texts.join(" ") }, silences, truth };
}
await test("English sentence + greeting (the real 00:20 and 10:26 lines): split in the pause, the greeting becomes a KEPT (Arabic) stretch", () => {
  const b = span([LEAD, GREET], { en: 14, ar: 7 });
  const p = A.splitByText(b.unit, b.silences, { en: 14, ar: 7 });
  assert.deepEqual(p.map((x) => x.lang), ["en", "ar"]);
  assert.equal(p[0].text, LEAD); assert.equal(p[1].text, GREET);
  assert.ok(Math.abs(p[0].end - (20 + b.truth[0])) < 0.01 && p[0].end === p[1].start && p[1].end === b.unit.end);
  // the greeting is spoken like speech, NOT like a slow recitation: the cut must not move to where a recitation pace would put it
  const slow = A.splitByText(b.unit, b.silences.filter((x) => x.start < 0.31 || x.start > b.unit.end - 20 - 0.5), { en: 14, ar: 7 });
  assert.ok(slow[0].end - 20 > nEn(LEAD) / 14 * 0.7, "estimated cut should follow the speech pace of the Latin letters");
});
await test("greeting at the START of a line, and a line that is only the greeting", () => {
  const b = span([GREET, "Welcome to this lesson on tajweed."], { en: 14, ar: 7 });
  assert.deepEqual(A.splitByText(b.unit, b.silences, { en: 14, ar: 7 }).map((x) => x.lang), ["ar", "en"]);
  const only = A.splitByText({ lang: "en", start: 5, end: 8.4, text: GREET }, [], { en: 14, ar: 7 });
  assert.deepEqual(only, [{ lang: "ar", approx: false, start: 5, end: 8.4, text: GREET, snapped: true, uncertainty: 0 }]);
});
await test("custom phrases split a line the same way", () => {
  const b = span(["We say it now.", "Subhanallah"], { en: 14, ar: 7 });
  const p = A.splitByText({ ...b.unit, text: "We say it now. Subhanallah" }, b.silences, { en: 14, ar: 7 }, K.parseCustomPhrases("Subhanallah"));
  assert.deepEqual(p.map((x) => x.lang), ["en", "ar"]);
});

console.log("sound time");
await test("sound intervals ignore short breaths (< 0.15 s) and cut out real pauses", () => {
  const iv = A.soundIntervals([{ start: 0, end: 0.3 }, { start: 1, end: 1.1 }, { start: 2, end: 2.5 }, { start: 4.7, end: 5 }], 5);
  assert.deepEqual(iv, [[0.3, 2], [2.5, 4.7]]);
});
await test("timeAtSound maps seconds of sound back to the clock, skipping pauses", () => {
  const iv = [[0.3, 2], [2.5, 4.7]];
  assert.equal(A.timeAtSound(iv, 0), 0.3); assert.ok(Math.abs(A.timeAtSound(iv, 1) - 1.3) < 1e-9);
  assert.ok(Math.abs(A.timeAtSound(iv, 1.7) - 2.0) < 1e-9); assert.ok(Math.abs(A.timeAtSound(iv, 2.2) - 3.0) < 1e-9);
});
await test("pace per language from measurements; fewer than 3 lines → defaults (Arabic slower)", () => {
  const ms = [{ lang: "en", letters: 140, soundSec: 10 }, { lang: "en", letters: 70, soundSec: 5 }, { lang: "en", letters: 28, soundSec: 2 }, { lang: "ar", letters: 21, soundSec: 3 }, { lang: "ar", letters: 14, soundSec: 2 }, { lang: "ar", letters: 35, soundSec: 5 }];
  const r = A.paceFromMeasurements(ms);
  assert.ok(Math.abs(r.en - 14) < 1e-9 && Math.abs(r.ar - 7) < 1e-9); assert.deepEqual(r.measured, { en: 3, ar: 3 });
  const d = A.paceFromMeasurements(ms.slice(0, 4)); assert.ok(d.ar < d.en && d.measured.ar === 1);
  assert.ok(A.paceFromMeasurements([]).en > 0);
});

console.log("placing the switch");
// A span as a speaker with the given pace would produce it: 0.3 s lead, each run (its SOUND time = letters / pace), optional pause, …, 0.3 s tail.
// `breaths` = pauses INSIDE a run (like the breaths of a slow recitation).
function build(texts, langs, rates, { pause = 0.25, withPause = true, breaths = {} } = {}) {
  let t = 0.3;
  const silences = [{ start: 0, end: 0.3 }];
  const truth = [];
  texts.forEach((tx, i) => {
    const sound = (langs[i] === "ar" ? nAr(tx) / rates.ar : nEn(tx) / rates.en);
    let left = sound;
    for (const b of breaths[i] || []) { // breath after `b.at` seconds of sound inside this run
      t += b.at - (sound - left); left = sound - b.at;
      silences.push({ start: t, end: t + b.len }); t += b.len;
    }
    t += left;
    if (i < texts.length - 1) { truth.push(withPause ? t + pause / 2 : t); if (withPause) { silences.push({ start: t, end: t + pause }); t += pause; } }
  });
  const dur = t + 0.3;
  silences.push({ start: t, end: dur });
  return { unit: { lang: "en", start: 100, end: Math.round((100 + dur) * 1000) / 1000, text: texts.join(" ") }, silences, truth, dur };
}
const RATES = { en: 14, ar: 7 };
const E1 = "So with regards to meaning, Allah told the Malaika or ordered them to prostrate";
const A1 = "فَسَجَدُوا إِلَّا إِبْلِي سَأَبَى وَاسْتَكْبَرَ وَكَانَ مِنَ الْكَافِرِينَ";
await test("Arabic then English, a real pause exists: the cut goes in the middle of that pause", () => {
  const b = build([A1, E1], ["ar", "en"], RATES);
  const p = A.splitByText(b.unit, b.silences, RATES);
  assert.deepEqual(p.map((x) => x.lang), ["ar", "en"]);
  assert.ok(Math.abs(p[0].end - (100 + b.truth[0])) < 0.01, `${p[0].end} vs ${100 + b.truth[0]}`);
  assert.equal(p[0].start, 100); assert.equal(p[1].end, b.unit.end); assert.equal(p[0].end, p[1].start);
  assert.ok(p.every((x) => x.snapped));
});
await test("even with the speaker's pace mis-measured by 25%, a pause nearby still decides the cut", () => {
  const b = build([E1, "وَقَالُوا"], ["en", "ar"], RATES);
  const p = A.splitByText(b.unit, b.silences, { en: 14 * 1.25, ar: 7 * 0.8 });
  assert.ok(Math.abs(p[0].end - (100 + b.truth[0])) < 0.01);
});
await test("no pause at all: estimated from the pace, leaning toward the English side (Arabic protected)", () => {
  const b1 = build([E1, "وَقَالُوا"], ["en", "ar"], RATES, { withPause: false }); // Arabic on the RIGHT
  const p1 = A.splitByText(b1.unit, b1.silences, RATES);
  assert.ok(p1[0].end < 100 + b1.truth[0] && p1[0].end >= 100 + b1.truth[0] - 0.8, `${p1[0].end - 100} vs ${b1.truth[0]}`);
  assert.ok(!p1[0].snapped && p1[0].uncertainty >= 0.5);
  const b2 = build([A1, E1], ["ar", "en"], RATES, { withPause: false }); // Arabic on the LEFT
  const p2 = A.splitByText(b2.unit, b2.silences, RATES);
  assert.ok(p2[0].end > 100 + b2.truth[0] && p2[0].end <= 100 + b2.truth[0] + 0.8, `${p2[0].end - 100} vs ${b2.truth[0]}`);
});
await test("breaths INSIDE a slow recitation no longer distort the estimate (sound time, not clock time)", () => {
  const ar = "ابجدهوز ".repeat(4).trim(), en = "abcdefgh ".repeat(10).trim(); // 28 Arabic letters = 4.0 s of sound · 80 English letters = 5.7 s
  const b = build([ar, en], ["ar", "en"], RATES, { withPause: false, breaths: { 0: [{ at: 1.3, len: 0.5 }, { at: 2.6, len: 0.5 }] } });
  const p = A.splitByText(b.unit, b.silences, RATES);
  const t = p[0].end - 100;
  assert.ok(Math.abs(t - (b.truth[0] + 0)) < 1.0, `${t} vs ${b.truth[0]}`); // truth is 5.3 s; clock-time estimation would be ~1 s off
  assert.ok(t >= b.truth[0] && t <= b.truth[0] + 0.8);
});
await test("three stretches (Arabic / English / Arabic): both cuts land in their pauses", () => {
  const b = build(["فسجدوا إلا إبليس", "therefore they prostrated except", "إبليس"], ["ar", "en", "ar"], RATES);
  const p = A.splitByText({ ...b.unit, text: REAL.englishInsideArabic }, b.silences, RATES);
  assert.deepEqual(p.map((x) => x.lang), ["ar", "en", "ar"]);
  assert.ok(Math.abs(p[0].end - (100 + b.truth[0])) < 0.01 && Math.abs(p[1].end - (100 + b.truth[1])) < 0.01);
});
await test("a breath far from the estimate is not mistaken for the switch", () => {
  const b = build([E1, "وَقَالُوا"], ["en", "ar"], RATES);
  const early = [...b.silences, { start: 0.9, end: 1.0 }].sort((x, y) => x.start - y.start);
  assert.ok(Math.abs(A.splitByText(b.unit, early, RATES)[0].end - (100 + b.truth[0])) < 0.01);
});
await test("not a mixed line → null; the stretches always tile the span exactly", () => {
  assert.equal(A.splitByText({ lang: "en", start: 0, end: 5, text: "Can I stop anywhere?" }, []), null);
  const b = build([A1, E1], ["ar", "en"], RATES, { withPause: false });
  const p = A.splitByText(b.unit, b.silences, RATES);
  assert.equal(p[0].start, b.unit.start); assert.equal(p[p.length - 1].end, b.unit.end);
  for (let i = 1; i < p.length; i++) assert.equal(p[i].start, p[i - 1].end);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
