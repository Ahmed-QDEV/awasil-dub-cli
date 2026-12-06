// Pure tests for big-block mode: grouping, normalisation, alignment, cut finding, cuts file.
import assert from "node:assert/strict";
const B = await import("../src/pipeline/blocks.js");

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; }
}
const P = (n, text, lineId) => ({ type: "ur", ttsId: `u${String(n).padStart(4, "0")}`, text, lineId });

console.log("grouping");
await test("ensureEnd adds a full stop, keeps existing ones", () => {
  assert.equal(B.ensureEnd("اب دیکھیں"), "اب دیکھیں۔");
  assert.equal(B.ensureEnd("اب دیکھیں،"), "اب دیکھیں۔");
  assert.equal(B.ensureEnd("کیا ہے؟"), "کیا ہے؟");
});
await test("blocks respect maxChars, keep order, one piece per paragraph", () => {
  const pieces = Array.from({ length: 12 }, (_, i) => P(i + 1, "یہ ایک جملہ ہے جو کافی لمبا ہے", `L${Math.floor(i / 2) + 1}`));
  const blocks = B.buildBlocks(pieces, { maxChars: 100 });
  assert.ok(blocks.length >= 4 && blocks.every((b) => b.chars <= 130));
  assert.deepEqual(blocks.flatMap((b) => b.pieces.map((p) => p.id)), pieces.map((p) => p.ttsId));
  assert.equal(blocks[0].text.trim().split("\n\n").length, blocks[0].pieces.length);
  assert.ok(blocks[0].text.split("\n\n").every((t) => /۔\n?$/.test(t)));
});
await test("breaks between lines when it can (a line is not split across blocks)", () => {
  const pieces = [P(1, "الف الف الف الف الف", "L1"), P(2, "ب ب ب ب ب", "L1"), P(3, "ج ج ج ج ج ج ج", "L2"), P(4, "د د د د د", "L2")];
  const blocks = B.buildBlocks(pieces, { maxChars: 50 });
  const lineOf = (id) => pieces.find((p) => p.ttsId === id).lineId;
  for (const b of blocks) assert.equal(new Set(b.pieces.map((p) => lineOf(p.id))).size, 1, JSON.stringify(b.pieces.map((p) => p.id)));
});
await test("a block's hash changes with its text", () => {
  const a = B.buildBlocks([P(1, "ایک", "L1")])[0];
  const b = B.buildBlocks([P(1, "دو", "L1")])[0];
  assert.notEqual(a.hash, b.hash); assert.equal(a.id, "B01");
});

console.log("normalisation & alignment");
await test("Urdu/Arabic letter variants and diacritics compare equal", () => {
  assert.equal(B.normalizeWord("كِھانا،"), B.normalizeWord("کہانا"));
  assert.equal(B.normalizeWord("رَحْمَٰن"), "رحمن");
  assert.equal(B.normalizeWord("۱۲۳"), "123");
  assert.ok(B.similarity("ہے", "ہیں") < 1 && B.similarity("لفظ", "لفظ") === 1);
});
await test("alignment survives a dropped, a wrong and an extra word", () => {
  const ref = ["اب", "اس", "لفظ", "کو", "دیکھیں", "جس", "میں", "مد", "ہے"];
  const asr = ["اب", "لفظ", "کوو", "ایکسٹرا", "دیکھیں", "جس", "مین", "مد", "ہے"]; // "اس" dropped · "کو" misheard · extra word
  const al = B.alignWords(ref, asr);
  assert.equal(al[0].j, 0); assert.equal(al[1], null); assert.equal(al[2].j, 1);
  assert.equal(al[4].j, 4); assert.equal(al[8].j, 8);
});

// ---- synthetic speech: per piece, words spread over (chars × 0.075 s), a short comma-pause inside, 0.6 s between pieces
const TEXTS = [
  "اب ہم اس لفظ کو دیکھتے ہیں",
  "جس میں مد کا قاعدہ آتا ہے، اور یہ بہت اہم ہے",
  "اگلا قاعدہ اخفاء کا ہے",
  "نون ساکن کے بعد حرف آئے",
];
function synth(texts, { pause = 0.6, comma = 0.18, start = 0.4 } = {}) {
  let t = start;
  const words = [];
  const silences = [{ start: 0, end: start }];
  const bounds = [];
  texts.forEach((tx, i) => {
    const toks = tx.split(/\s+/);
    const per = ([...tx.replace(/\s/g, "")].length * 0.075) / toks.length;
    toks.forEach((w) => {
      words.push({ word: w, start: t, end: t + per });
      t += per;
      if (/،$/.test(w)) { silences.push({ start: t, end: t + comma }); t += comma; }
    });
    bounds.push(t);
    t += pause;
    silences.push({ start: t - pause, end: t });
  });
  const duration = t;
  silences[silences.length - 1] = { start: bounds[bounds.length - 1], end: duration };
  return { words, silences, duration, boundaryMids: bounds.slice(0, -1).map((b) => b + pause / 2) };
}
const pieces = TEXTS.map((text, i) => ({ id: `u${String(i + 1).padStart(4, "0")}`, text }));

console.log("finding the cuts");
await test("ASR alignment: every cut lands inside the pause between pieces, all OK", () => {
  const s = synth(TEXTS);
  const r = B.cutsByAsr({ pieces, asrWords: s.words.map((w) => ({ ...w, word: w.word.replace("،", "") })), silences: s.silences });
  assert.equal(r.cuts.length, 3);
  r.cuts.forEach((c, i) => { assert.ok(Math.abs(c.time - s.boundaryMids[i]) < 0.02, `cut ${i}: ${c.time} vs ${s.boundaryMids[i]}`); assert.equal(c.status, "ok"); });
});
await test("ASR alignment tolerates misheard and missing words (Urdu ASR is imperfect)", () => {
  const s = synth(TEXTS);
  const asr = s.words.filter((_, i) => i !== 3 && i !== 9).map((w, i) => ({ ...w, word: i % 5 === 2 ? w.word + "ا" : w.word.replace("،", "") }));
  const r = B.cutsByAsr({ pieces, asrWords: asr, silences: s.silences });
  r.cuts.forEach((c, i) => assert.ok(Math.abs(c.time - s.boundaryMids[i]) < 0.02, `cut ${i}: ${c.time} vs ${s.boundaryMids[i]}`));
});
await test("ASR output that is mostly garbage is rejected (falls back)", () => {
  const s = synth(TEXTS);
  assert.equal(B.cutsByAsr({ pieces, asrWords: [{ word: "x", start: 0, end: 1 }], silences: s.silences }), null);
});
await test("silence + length (no ASR): finds the right pauses despite a comma pause inside a piece", () => {
  const s = synth(TEXTS);
  const r = B.cutsBySilence({ pieces, silences: s.silences, duration: s.duration });
  r.cuts.forEach((c, i) => assert.ok(Math.abs(c.time - s.boundaryMids[i]) < 0.02, `cut ${i}: ${c.time} vs ${s.boundaryMids[i]}`));
});
await test("silence method: an extra full stop inside a piece makes the structure ambiguous → CHECK", () => {
  const texts = [...TEXTS];
  texts[1] = "جس میں مد کا قاعدہ آتا ہے۔ اور یہ بہت اہم ہے"; // two sentences in one piece
  const s = synth(TEXTS);
  // the audio now has one more clear pause inside piece 2
  const mid = s.words.find((w) => w.word === "ہے،") || s.words[14];
  const sil = [...s.silences, { start: mid.end + 0.5, end: mid.end + 1.0 }].sort((a, b) => a.start - b.start);
  const r = B.cutsBySilence({ pieces: texts.map((text, i) => ({ id: `u${i + 1}`, text })), silences: sil, duration: s.duration + 0.5 });
  assert.ok(r.cuts.some((c) => c.status === "check"));
});
await test("planCuts: contiguous ranges that cover the speech, statuses present", () => {
  const s = synth(TEXTS);
  for (const asrWords of [s.words.map((w) => ({ ...w, word: w.word.replace("،", "") })), null]) {
    const plan = B.planCuts({ pieces, silences: s.silences, duration: s.duration, asrWords });
    assert.equal(plan.length, 4);
    assert.ok(Math.abs(plan[0].start - 0.4) < 0.01 && Math.abs(plan[3].end - (s.duration - 0.6)) < 0.01);
    for (let i = 1; i < plan.length; i++) assert.equal(plan[i].start, plan[i - 1].end);
    assert.ok(plan.every((p) => p.status === "ok"), JSON.stringify(plan));
    assert.equal(plan[0].method, asrWords ? "asr" : "length");
  }
});
await test("a wrong cut is flagged CHECK by the speaking-speed sanity check", () => {
  const s = synth(TEXTS);
  // pretend there is no silence where piece 2 ends, only a very early one → cut lands far too early
  const sil = s.silences.filter((x) => Math.abs((x.start + x.end) / 2 - s.boundaryMids[0]) > 0.01);
  sil.push({ start: 1.3, end: 1.6 });
  const plan = B.planCuts({ pieces, silences: sil.sort((a, b) => a.start - b.start), duration: s.duration, asrWords: null });
  assert.ok(plan.some((p) => p.status === "check"), JSON.stringify(plan));
});
await test("too few pauses → proportional guesses, all CHECK", () => {
  const plan = B.planCuts({ pieces, silences: [{ start: 0, end: 0.4 }], duration: 10, asrWords: null });
  assert.equal(plan.length, 4); assert.ok(plan.every((p) => p.status === "check"));
});
await test("single-piece block needs no cuts", () => {
  const plan = B.planCuts({ pieces: [pieces[0]], silences: [{ start: 0, end: 0.3 }], duration: 5, asrWords: null });
  assert.equal(plan.length, 1); assert.equal(plan[0].status, "ok");
});

console.log("cuts file");
const block = { id: "B01", pieces: pieces.map((p) => ({ id: p.id, text: p.text })) };
await test("render → parse round trip, edits honoured, errors reported", () => {
  const plan = [{ id: "u0001", start: 0.4, end: 3.1, status: "ok", note: "" }, { id: "u0002", start: 3.1, end: 8, status: "check", note: "unsure cut" }, { id: "u0003", start: 8, end: 11, status: "ok", note: "" }, { id: "u0004", start: 11, end: 14, status: "ok", note: "" }];
  const txt = B.renderCuts(block, plan, { audio: "B01.mp3", duration: 15, method: "asr" });
  assert.match(txt, /u0002  00:03\.100 - 00:08\.000  CHECK/);
  let r = B.parseCuts(txt, block, 15);
  assert.deepEqual(r.issues, []); assert.equal(r.plan[1].start, 3.1);
  r = B.parseCuts(txt.replace("u0003  00:08.000", "u0003  00:07.000"), block, 15); // overlaps u0002
  assert.ok(r.issues.some((i) => /starts before/.test(i.message)));
  r = B.parseCuts(txt.replace(/^u0004.*$/m, ""), block, 15);
  assert.ok(r.issues.some((i) => /u0004 is missing/.test(i.message)));
  r = B.parseCuts(txt + "garbage line\n", block, 15);
  assert.ok(r.issues.some((i) => /Cannot read/.test(i.message)));
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
