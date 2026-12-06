import test from "node:test";
import assert from "node:assert/strict";
import { createLlmClient, completeJson, AiError, selectClips, snapClip, ruleBasedFallback, extractJsonBlock } from "../../src/captions/services/llmService.js";
import { translateCues, chunkCues, buildTranslatePrompt } from "../../src/captions/services/translateService.js";
import { DEFAULT_SETTINGS } from "../../src/captions/settings.js";
import { segmentWords } from "../../src/captions/transcript.js";

const cues = segmentWords(Array.from({ length: 90 }, (_, i) => ({ word: `w${i}`, start: i, end: i + 0.8 })), { maxChars: 12, pause: 5 });
const scripted = (replies) => { let i = 0; return { calls: [], async complete(p) { this.calls.push(p); return replies[Math.min(i++, replies.length - 1)]; } }; };
const goodFor = (prompt) => {
  const input = JSON.parse(prompt.slice(prompt.lastIndexOf("INPUT:") + 6));
  return JSON.stringify({ translations: input.lines.map((l) => ({ id: l.id, text: `T${l.id}` })) });
};

test("anthropic client sends key/version headers and reads text blocks", async () => {
  const s = structuredClone(DEFAULT_SETTINGS);
  s.providers.anthropic.apiKey = "sk-test";
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ content: [{ type: "text", text: "hi" }] }) }; };
  const out = await createLlmClient(s, { fetchImpl }).complete("p");
  assert.equal(out, "hi");
  assert.equal(seen.url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen.init.headers["x-api-key"], "sk-test");
  assert.equal(seen.init.headers["anthropic-version"], "2023-06-01");
});

test("missing key is a clear error; HTTP 401 does not retry", async () => {
  assert.throws(() => createLlmClient(structuredClone(DEFAULT_SETTINGS)), (e) => e.code === "missing_key");
  const s = structuredClone(DEFAULT_SETTINGS);
  s.providers.anthropic.apiKey = "bad";
  let calls = 0;
  const client = createLlmClient(s, { fetchImpl: async () => { calls++; return { ok: false, status: 401, text: async () => "no" }; } });
  await assert.rejects(completeJson(client, "p", () => {}, { retries: 3 }), AiError);
  assert.equal(calls, 1);
});

test("translation: batches, keeps timing, distributes words", async () => {
  assert.ok(chunkCues(cues, { maxCues: 10 }).length >= 2);
  const client = { async complete(p) { return goodFor(p); } };
  const out = await translateCues({ cues, sourceLang: "ar", targetLang: "en", client });
  assert.equal(out.length, cues.length);
  assert.equal(out[0].start, cues[0].start);
  assert.equal(out[0].text, `T${cues[0].id}`);
  assert.ok(out[0].words.length >= 1);
});

test("translation: bad JSON is re-asked, then fails clearly (no silent repair)", async () => {
  const c1 = scripted(["not json", (() => null)()]);
  c1.complete = async function (p) { this.calls.push(p); return this.calls.length === 1 ? "garbage" : goodFor(this.calls[0]); };
  const ok = await translateCues({ cues: cues.slice(0, 3), sourceLang: "ar", targetLang: "en", client: c1 });
  assert.equal(ok.length, 3);
  assert.match(c1.calls[1], /previous reply/);
  const bad = scripted(["nope"]);
  await assert.rejects(translateCues({ cues: cues.slice(0, 3), sourceLang: "ar", targetLang: "en", client: bad, retries: 1 }), /invalid AI response/);
  const wrongCount = scripted([JSON.stringify({ translations: [{ id: cues[0].id, text: "x" }] })]);
  await assert.rejects(translateCues({ cues: cues.slice(0, 3), sourceLang: "ar", targetLang: "en", client: wrongCount, retries: 0 }), AiError);
});

test("translate prompt is AI-facing only", () => {
  const p = buildTranslatePrompt({ sourceLang: "ar", targetLang: "fr", lines: cues.slice(0, 2), context: "fiqh lecture" });
  assert.match(p, /from Arabic to French/);
  assert.doesNotMatch(p, /user|tool|المستخدم|الأداة/i);
});

test("clips: snapping, fallback and selection", async () => {
  const snapped = snapClip({ start_time: 2.2, end_time: 9.9 }, cues, 100);
  assert.ok(Number.isFinite(snapped.start_time) && snapped.end_time <= 100);
  assert.equal(ruleBasedFallback({ videoDuration: 200, clipsCount: 3, minDuration: 30, maxDuration: 60 }).length, 3);
  const client = scripted([JSON.stringify({ clips: [{ title: "t", start_time: 10, end_time: 50 }] })]);
  const r = await selectClips({ cues, videoDuration: 90, clipsCount: 2, minDuration: 20, maxDuration: 60, client });
  assert.equal(r.isFallback, false);
  assert.match(client.calls[0], /\[11\.0-/); // timestamps are sent
  const bad = await selectClips({ cues, videoDuration: 90, clipsCount: 2, minDuration: 20, maxDuration: 60, client: scripted(["x"]), retries: 0 });
  assert.equal(bad.isFallback, true);
  assert.equal(extractJsonBlock('```json\n{"a":1}\n```'), '{"a":1}');
});
