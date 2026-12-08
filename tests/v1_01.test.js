// v1.1.0 (in development): non-interactive runs (--answers file.json) — scripted.js
import assert from "node:assert/strict";
import { parseAnswers, answerQuestion, scriptedPrompt } from "../src/utils/scripted.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const menu = (message, values, def) => ({ type: "list", name: "v", message, choices: values.map((v) => ({ name: `${v.toUpperCase()}  text of ${v}`, value: v })), ...(def !== undefined ? { default: def } : {}) });

console.log("scripted.js — answers from a file instead of the keyboard");
await test("the file: a list or {answers:[…]}; bad entries and bad patterns are explained", () => {
  assert.equal(parseAnswers([{ match: "a", value: 1 }]).entries.length, 1);
  assert.equal(parseAnswers('{"answers":[{"match":"a","value":1}],"onMissing":"stop"}').onMissing, "stop");
  assert.throws(() => parseAnswers({ nope: 1 }), /must be a list/);
  assert.throws(() => parseAnswers([{ match: "a" }]), /needs "match"/);
  assert.throws(() => parseAnswers([{ match: "(", value: 1 }]), /not a valid pattern/);
});
await test("a menu: the choice's value, or the start of its visible text; unknown choice stops", () => {
  const s = parseAnswers([{ match: "what next", value: "3" }, { match: "style", value: "natgeo" }]);
  assert.equal(answerQuestion(s, menu("What next?", ["1", "3", "q"])).value, "3");
  assert.equal(answerQuestion(s, menu("Style?", ["std", "natgeo"])).value, "natgeo");
  const s2 = parseAnswers([{ match: "x", value: "NATGEO  text" }]);
  assert.equal(answerQuestion(s2, menu("x?", ["std", "natgeo"])).value, "natgeo");
  assert.throws(() => answerQuestion(parseAnswers([{ match: "x", value: "zzz" }]), menu("x?", ["a"])), /not one of the choices/);
});
await test("yes/no in many spellings; an entry answers once unless it repeats; the first matching unused entry wins", () => {
  const s = parseAnswers([{ match: "preview", value: "no" }, { match: "go", value: true, repeat: true }, { match: "keep", value: "yes" }, { match: "keep", value: false }]);
  const c = (m, d) => ({ type: "confirm", name: "v", message: m, default: d });
  assert.equal(answerQuestion(s, c("Make a PREVIEW?", true)).value, false);
  assert.equal(answerQuestion(s, c("Go?", false)).value, true); assert.equal(answerQuestion(s, c("Go again?", false)).value, true);
  assert.equal(answerQuestion(s, c("Keep it?", false)).value, true); assert.equal(answerQuestion(s, c("Keep it?", true)).value, false);
  assert.throws(() => answerQuestion(parseAnswers([{ match: "q", value: "maybe" }]), c("q?")), /not yes\/no/);
});
await test("no entry: the keyboard's default is used; the main menu quits instead of looping; a key question or onMissing=stop stops with a clear message", () => {
  const s = parseAnswers([]);
  assert.equal(answerQuestion(s, { type: "confirm", name: "v", message: "Sure?", default: false }).value, false);
  assert.equal(answerQuestion(s, { type: "confirm", name: "v", message: "Sure?" }).value, true);
  assert.equal(answerQuestion(s, menu("What do you want to do?", ["1", "2", "q"])).value, "q");
  assert.equal(answerQuestion(s, menu("Which?", ["a", "b"], 1)).value, "b");
  assert.equal(answerQuestion(s, { type: "input", name: "v", message: "Name?", default: "x" }).value, "x");
  assert.throws(() => answerQuestion(s, menu("Which?", ["a", "b"])), /No scripted answer/);
  assert.throws(() => answerQuestion(s, { type: "password", name: "v", message: "Key?" }), /No scripted answer/);
  assert.throws(() => answerQuestion(parseAnswers({ answers: [], onMissing: "stop" }), { type: "confirm", name: "v", message: "Sure?", default: true }), /No scripted answer/);
});
await test("scriptedPrompt behaves like inquirer's prompt([q]) and logs without showing a key", async () => {
  const lines = [];
  const p = scriptedPrompt(parseAnswers([{ match: "key", value: "SECRET" }, { match: "name", value: "Ali" }]), (l) => lines.push(l));
  assert.deepEqual(await p([{ type: "password", name: "v", message: "API key?" }]), { v: "SECRET" });
  assert.deepEqual(await p([{ type: "input", name: "v", message: "Your name?" }]), { v: "Ali" });
  assert.ok(lines.every((l) => !l.includes("SECRET")) && lines[1].includes("Ali"));
});

console.log(`\n${passed} tests passed`);

// ---- target languages (targets.js) and the voice-copy failure text
import { TARGETS, targetFor, voiceFor, defaultVoice, targetCodes } from "../src/pipeline/targets.js";
import { setTarget, TARGET, isIgnorable, checkPair } from "../src/pipeline/languages.js";
import { INSTRUCTIONS, instructionsFor, parseTranslation } from "../src/pipeline/promptBuilder.js";
import { dubBaseName, describeDub } from "../src/pipeline/naming.js";
import { tokenize, segmentWords, distributeWords } from "../src/captions/transcript.js";
import { failureText } from "../src/pipeline/voiceConvert.js";
import { writeHelperScripts } from "../src/pipeline/ttsExport.js";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";

console.log("targets.js — the language the speech is dubbed INTO");
await test("Urdu stays the default and its prompt is unchanged; each target has voices and the fields the prompt needs", () => {
  setTarget("ur");
  assert.equal(TARGET.code, "ur"); assert.equal(instructionsFor(null), INSTRUCTIONS);
  assert.match(INSTRUCTIONS, /professional Urdu translator/); assert.match(INSTRUCTIONS, /Urdu punctuation \(۔ ، ؟\)/);
  for (const k of targetCodes()) { const t = TARGETS[k]; assert.ok(t.name && t.scriptLabel && t.terms && t.punct && t.numbers && t.spacing && t.edge.length, k); assert.match(t.edge[0], new RegExp(`^${k}-`)); }
  assert.equal(targetFor("xx").code, "ur"); assert.equal(targetFor("").code, "ur");
});
await test("the prompt follows the target: Persian, Russian, Chinese, English — and the source language is still replaced separately", () => {
  setTarget("fa"); let p = instructionsFor(null);
  assert.match(p, /professional Persian translator/); assert.doesNotMatch(p, /Urdu/); assert.match(p, /پ چ ژ گ/);
  setTarget("ru"); p = instructionsFor({ dub: "en", dubName: "English", ignore: "ar", ignoreName: "Arabic", off: false });
  assert.match(p, /Cyrillic letters/); assert.match(p, /The lines marked .* are the English speech/s); assert.doesNotMatch(p, /Urdu/);
  setTarget("zh"); p = instructionsFor({ dub: "de", dubName: "German", ignore: "ar", ignoreName: "Arabic", off: false });
  assert.match(p, /German speech/); assert.match(p, /no spaces between Chinese characters/); assert.match(p, /Chinese punctuation \(。，？！\)/);
  setTarget("en"); p = instructionsFor({ dub: "es", dubName: "Spanish", ignore: "ar", ignoreName: "Arabic", off: true });
  assert.match(p, /professional English translator/); assert.match(p, /Spanish speech/); assert.doesNotMatch(p, /ARABIC RECITATION/);
  setTarget("ur");
});
await test("the reply is checked per target: Chinese has no spaces and is not blamed; Latin words only count when the target is not Latin", () => {
  const lines = [{ id: "L001" }];
  setTarget("zh");
  let r = parseTranslation("[L001] 这是一个很长的句子，没有空格但是完全正常，因为中文不用空格书写。", lines);
  assert.deepEqual(r.errors, []);
  r = parseTranslation("[L001] 你好 hello", lines); assert.match(r.warnings.join(), /Latin word/);
  setTarget("en"); r = parseTranslation("[L001] Peace be upon you all, and welcome back to the lesson.", lines);
  assert.deepEqual(r.warnings, []);
  setTarget("ur"); r = parseTranslation("[L001] " + "ابجدابجدابجدابجدابجدابجدابجدابجدابجد", lines); assert.match(r.errors.join(), /joined together/);
});
await test("the target can never also be the language to translate or ignore; Persian/Russian target rules", () => {
  setTarget("ru"); assert.match(checkPair("ru", "ar"), /target language/); assert.equal(isIgnorable("ru", "en"), false); assert.equal(checkPair("en", "ar"), null);
  setTarget("ur"); assert.equal(checkPair("ru", "ar"), null);
});
await test("voices: the saved voice is kept only when it belongs to the target; otherwise the target's default", () => {
  assert.equal(voiceFor("fa", "ur-PK-AsadNeural"), "fa-IR-FaridNeural"); assert.equal(voiceFor("fa", "fa-IR-DilaraNeural"), "fa-IR-DilaraNeural");
  assert.equal(voiceFor("ur", "ur-IN-GulNeural"), "ur-IN-GulNeural"); assert.equal(defaultVoice("zh"), "zh-CN-YunxiNeural"); assert.equal(voiceFor("ru", ""), "ru-RU-DmitryNeural");
});
await test("file names carry the target code and read back as that language", () => {
  setTarget("fa"); const b = dubBaseName({ source: "api", style: "natgeo", slowed: true });
  assert.equal(b, "dub_fa_api_natgeo_slowed"); assert.match(describeDub(b), /^Persian dub · API voice · National Geographic/); assert.doesNotMatch(describeDub(b), /Urdu/);
  setTarget("ur"); assert.equal(dubBaseName({ source: "local" }), "dub_ur_local_std"); assert.match(describeDub("dub_ur_local_std"), /^Urdu dub/);
});
await test("helper scripts: voice and MMS model follow the target; Chinese gets no local script", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tts-")); const t = targetFor("fa");
  writeHelperScripts(d, { voice: t.edge[0], rate: "+0%", mms: t.mms, langName: t.name });
  assert.match(fs.readFileSync(path.join(d, "make_audio.sh"), "utf8"), /fa-IR-FaridNeural/); assert.match(fs.readFileSync(path.join(d, "make_audio_local.py"), "utf8"), /mms-tts-fas/);
  const e = fs.mkdtempSync(path.join(os.tmpdir(), "tts-")); writeHelperScripts(e, { voice: "zh-CN-YunxiNeural", rate: "+0%", mms: null, langName: "Chinese" });
  assert.ok(!fs.existsSync(path.join(e, "make_audio_local.py")) && fs.existsSync(path.join(e, "make_audio.bat")));
});
await test("Chinese captions: single characters, written without spaces, shorter cues", () => {
  const w = distributeWords("这是第一句话，这是第二句话。", 0, 6); assert.equal(w.length, tokenize("这是第一句话，这是第二句话。").length);
  const cues = segmentWords(w); assert.ok(cues.length >= 1 && cues.every((c) => !/ /.test(c.text)));
  assert.equal(segmentWords(distributeWords("one two three", 0, 3))[0].text, "one two three");
});
await test("a voice-copy failure shows the program's own last lines, or a hint when it printed nothing", () => {
  assert.match(failureText("Seed-VC", "u0001", { code: 1, stderr: "a\nTraceback\nKeyError: x", stdout: "" }, "C:\\log.txt"), /KeyError: x[\s\S]*Full log: C:\\log\.txt/);
  assert.match(failureText("Seed-VC", "u0001", { code: 1, stderr: "", stdout: "" }), /printed nothing[\s\S]*memory/);
  assert.match(failureText("Seed-VC", "u0002", { code: 1, stderr: "", stdout: "from stdout" }), /from stdout/);
});
console.log(`\n${passed} tests passed (with target languages)`);
await test("a new job remembers its target language", async () => {
  const { createJob } = await import("../src/jobs.js");
  const config = (await import("../src/config.js")).default;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobs-")); const old = config.jobs.dir; config.jobs.dir = dir;
  try { setTarget("fa"); assert.equal(createJob("/x/a.mp4").targetLang, "fa"); setTarget("ur"); assert.equal(createJob("/x/b.mp4").targetLang, "ur"); } finally { config.jobs.dir = old; setTarget("ur"); }
});

// ---- silent gaps and the National Geographic lead-in
import { planSchedule, leadInOf } from "../src/pipeline/schedule.js";
import { duckSpans, NATGEO_DEFAULTS } from "../src/pipeline/natgeo.js";
console.log("fill and lead-in");
const ev = [{ type: "ur", ttsId: "u1", lineId: "L1", start: 1, end: 6 }, { type: "ur", ttsId: "u2", lineId: "L2", start: 8, end: 12 }];
await test("a clip shorter than its English is slowed to fill it (never below fillMin); longer ones are unchanged; off = as before", () => {
  const d = new Map([["u1", 4.0], ["u2", 4.4]]);
  const off = planSchedule(ev, d, { mode: "fit", audioDuration: 20 });
  assert.equal(off[0].tempo, 1);
  const on = planSchedule(ev, d, { mode: "fit", audioDuration: 20, fillMin: 0.88 });
  assert.ok(Math.abs(on[0].tempo - 0.88) < 1e-9, "4.0 s for 5 s of English → floor 0.88"); assert.ok(on[0].end - on[0].start > 4.4 && on[0].end <= 6.0001);
  assert.equal(on[1].tempo, 1, "4.4 s for 4 s of English is not slowed"); assert.equal(on[1].status, "ok");
  const near = planSchedule(ev, new Map([["u1", 4.9], ["u2", 4]]), { mode: "fit", audioDuration: 20, fillMin: 0.88 });
  assert.equal(near[0].tempo, 1, "within 3 % of the English: left alone");
  assert.equal(planSchedule(ev, d, { mode: "test", audioDuration: 20, fillMin: 0.88 })[0].tempo, 1, "the test audio keeps normal speed");
});
await test("lead-in: the clip starts later (at most a quarter of its English) and needs more help; the ducks start at the same moment", () => {
  assert.equal(leadInOf(10, 0.8), 0.8); assert.equal(leadInOf(2, 0.8), 0.5); assert.equal(leadInOf(0, 0.8), 0);
  const d = new Map([["u1", 5.0], ["u2", 3.0]]);
  const plain = planSchedule(ev, d, { mode: "fit", audioDuration: 20 });
  const lead = planSchedule(ev, d, { mode: "fit", audioDuration: 20, startDelay: 0.8 });
  assert.ok(Math.abs(lead[0].start - 1.8) < 1e-9 && plain[0].start === 1); assert.ok(lead[0].tempo >= plain[0].tempo);
  const spans = duckSpans({ events: ev, plan: lead, leadInSec: 0.8 });
  assert.ok(Math.abs(spans[0].start - lead[0].start) < 1e-9, "the original is ducked exactly when the Urdu begins");
  assert.ok(NATGEO_DEFAULTS.backgroundLu >= 15 && NATGEO_DEFAULTS.leadInSec === 0.8 && NATGEO_DEFAULTS.attackSec >= 0.3);
});

// ---- Fish Audio: choosing a voice without knowing its id (fishVoices.js)
import { fishListUrl, parseFishList, describeFishVoice, listFishVoices, cloneFields, cloneFishVoice } from "../src/api/fishVoices.js";
console.log("fishVoices.js");
await test("the list URL carries only the filters given; the reply is read leniently", () => {
  assert.equal(fishListUrl("https://api.fish.audio/", { self: true, pageSize: 5 }), "https://api.fish.audio/model?self=true&page_size=5&page_number=1");
  assert.match(fishListUrl("", { title: "ali baba", language: "ur" }), /title=ali\+baba&language=ur&page_size=20/);
  const p = parseFishList({ total: 2, items: [{ _id: "abc", title: "Calm", state: "trained", languages: ["ur", "en"], author: { nickname: "Sam" }, task_count: 7 }, { nothing: 1 }] });
  assert.equal(p.items.length, 1); assert.equal(p.items[0].id, "abc"); assert.equal(p.total, 2);
  assert.equal(describeFishVoice(p.items[0]), "Calm · ur,en · by Sam");
  assert.deepEqual(parseFishList(null), { total: 0, items: [] }); assert.deepEqual(parseFishList({ items: "x" }).items, []);
});
await test("listing and cloning go through the injected request: the key is sent, the sample is a private fast-trained voice", async () => {
  const calls = [];
  const req = async (url, o) => { calls.push([url, o]); return { text: () => JSON.stringify(url.includes("/model?") ? { total: 1, items: [{ _id: "v1", title: "T" }] } : { _id: "newid", state: "trained" }) }; };
  const l = await listFishVoices({ key: "K123456789", baseUrl: "", self: true, request: req });
  assert.equal(l.items[0].id, "v1"); assert.equal(calls[0][1].headers.Authorization, "Bearer K123456789"); assert.equal(calls[0][1].method, "GET");
  const f = Object.fromEntries(cloneFields({ title: " Mine ", text: "" })); assert.deepEqual(f, { type: "tts", title: "Mine", train_mode: "fast", visibility: "private", enhance_audio_quality: "true" });
  const c = await cloneFishVoice({ key: "K123456789", baseUrl: "", title: "Mine", file: "/x/a.mp3", request: req, readFile: () => Buffer.from("abc") });
  assert.deepEqual(c, { id: "newid", state: "trained" });
  const body = calls[1][1].body; assert.equal(calls[1][0], "https://api.fish.audio/model"); assert.equal(body.get("type"), "tts"); assert.equal(body.get("visibility"), "private"); assert.equal(body.get("voices").name, "a.mp3");
  await assert.rejects(cloneFishVoice({ key: "k", title: "t", file: "/x", request: async () => ({ text: () => "{}" }), readFile: () => Buffer.from("a") }), /no voice id/);
  await assert.rejects(cloneFishVoice({ key: "k", title: "t", file: "/x", request: req, readFile: () => Buffer.alloc(0) }), /empty/);
});

// ---- tone matching (toneMatch.js)
import { BANDS, parseMeanVolume, toneGains, eqFilter, matchTone, toneSummary } from "../src/pipeline/toneMatch.js";
console.log("toneMatch.js");
await test("band levels are read from volumedetect; the gains keep loudness, are limited to ±6 dB and ignore a missing band", () => {
  assert.equal(parseMeanVolume("[Parsed_volumedetect_1] mean_volume: -23.4 dB\n"), -23.4); assert.equal(parseMeanVolume("mean_volume: -inf dB"), null); assert.equal(parseMeanVolume(""), null);
  const orig = [-30, -28, -26, -30, -34, -40, -50], urdu = [-40, -30, -26, -26, -30, -36, -44];
  const g = toneGains(orig, urdu); assert.equal(g.length, BANDS.length);
  assert.ok(g.every((x) => Math.abs(x) <= 6)); assert.ok(Math.abs(g.reduce((a, b) => a + b, 0) / g.length) < 0.5, "the average gain is about zero: the loudness does not change");
  assert.ok(g[0] > 0 && g[3] < 0, "bass was missing in the dub, mids were too strong");
  assert.deepEqual(toneGains([null, null, null, -20, null, null, null], urdu), BANDS.map(() => 0), "too few bands measured → no change");
  assert.equal(eqFilter(BANDS.map(() => 0.4)), ""); assert.match(eqFilter(g), /^equalizer=f=125:width_type=o:w=1:g=/);
  assert.match(toneSummary({ filter: "x", gains: g }), /equalisation only, not the room/); assert.match(toneSummary(null), /nothing changed/);
});
await test("matchTone measures original speech vs the dubbed clips through the injected ffmpeg, and says when there is too little to compare", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tone-")); let n = 0;
  const ff = async (args) => { const af = args[args.indexOf("-af") + 1] || ""; if (af.includes("volumedetect")) { const orig = args.some((a) => String(a).includes("tone_original")); const f = Number(/f=(\d+)/.exec(af)[1]); return { stderr: `mean_volume: ${orig ? -30 : -34 - (f < 300 ? 8 : 0)} dB` }; } n++; if (args.includes("-f") && args.includes("concat")) return {}; return {}; };
  const r = await matchTone({ originalAudio: "o.wav", spans: [{ start: 1, end: 5 }, { start: 8, end: 12 }], clips: ["a.wav", "b.wav"], workDir: dir, ffmpeg: ff });
  assert.ok(r.filter.includes("equalizer=f=125"), "the missing bass is added"); assert.ok(n > 0);
  const e = await matchTone({ originalAudio: "o.wav", spans: [{ start: 1, end: 1.2 }], clips: ["a.wav"], workDir: dir, ffmpeg: ff }); assert.equal(e.filter, ""); assert.match(e.reason, /too little/);
  setTarget("ur"); assert.equal(dubBaseName({ source: "local", tone: true }), "dub_ur_local_eq_std"); assert.match(describeDub("dub_ur_local_eq_std"), /tone matched/);
});
