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
import { spawnSync } from "node:child_process";
import { EventEmitter as EE } from "node:events";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";

console.log("targets.js — the language the speech is dubbed INTO");
await test("Urdu stays the default and its prompt is unchanged; each target has voices and the fields the prompt needs", () => {
  setTarget("ur");
  assert.equal(TARGET.code, "ur"); assert.equal(instructionsFor(null), INSTRUCTIONS);
  assert.match(INSTRUCTIONS, /professional Urdu translator/); assert.match(INSTRUCTIONS, /Urdu punctuation \(۔ ، ؟\)/);
  for (const k of targetCodes()) { const t = TARGETS[k]; assert.ok(t.name && t.scriptLabel && t.terms && t.punct && t.numbers && t.spacing && t.edge.length, k); assert.match(t.edge[0], new RegExp(`^${k}-`)); }
  assert.equal(targetFor("xx").code, "ur"); assert.equal(targetFor("").code, "ur");
});
await test("the prompt follows the target: Persian, Russian, English — and the source language is still replaced separately", () => {
  setTarget("fa"); let p = instructionsFor(null);
  assert.match(p, /professional Persian translator/); assert.doesNotMatch(p, /Urdu/); assert.match(p, /پ چ ژ گ/);
  setTarget("ru"); p = instructionsFor({ dub: "en", dubName: "English", ignore: "ar", ignoreName: "Arabic", off: false });
  assert.match(p, /Cyrillic letters/); assert.match(p, /The lines marked .* are the English speech/s); assert.doesNotMatch(p, /Urdu/);
  setTarget("en"); p = instructionsFor({ dub: "es", dubName: "Spanish", ignore: "ar", ignoreName: "Arabic", off: true });
  assert.match(p, /professional English translator/); assert.match(p, /Spanish speech/); assert.doesNotMatch(p, /ARABIC RECITATION/);
  setTarget("ur");
});
await test("the reply is checked per target: Latin words only count when the target is not Latin", () => {
  const lines = [{ id: "L001" }];
  setTarget("fa"); let r = parseTranslation("[L001] سلام hello", lines); assert.match(r.warnings.join(), /Latin word/);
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
  assert.equal(voiceFor("ur", "ur-IN-GulNeural"), "ur-IN-GulNeural"); assert.equal(defaultVoice("fa"), "fa-IR-FaridNeural"); assert.equal(voiceFor("ru", ""), "ru-RU-DmitryNeural");
});
await test("file names carry the target code and read back as that language", () => {
  setTarget("fa"); const b = dubBaseName({ source: "api", style: "natgeo", slowed: true });
  assert.equal(b, "dub_fa_api_natgeo_slowed"); assert.match(describeDub(b), /^Persian dub · API voice · National Geographic/); assert.doesNotMatch(describeDub(b), /Urdu/);
  setTarget("ur"); assert.equal(dubBaseName({ source: "local" }), "dub_ur_local_std"); assert.match(describeDub("dub_ur_local_std"), /^Urdu dub/);
});
await test("helper scripts: voice and MMS model follow the target; a language without a known MMS model gets no local script", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tts-")); const t = targetFor("fa");
  writeHelperScripts(d, { voice: t.edge[0], rate: "+0%", mms: t.mms, langName: t.name });
  assert.match(fs.readFileSync(path.join(d, "make_audio.sh"), "utf8"), /fa-IR-FaridNeural/); assert.match(fs.readFileSync(path.join(d, "make_audio_local.py"), "utf8"), /mms-tts-fas/);
  const e = fs.mkdtempSync(path.join(os.tmpdir(), "tts-")); writeHelperScripts(e, { voice: "fa-IR-FaridNeural", rate: "+0%", mms: null, langName: "Persian" });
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

// ---- room matching (roomMatch.js)
import { findGaps, pickQuietest, decayRate, median, rt60From, wetFor, irArgs, reverbGraph, matchRoom, roomSummary } from "../src/pipeline/roomMatch.js";
console.log("roomMatch.js");
await test("gaps between events, the quietest pause, decay → RT60 → a light wet gain", () => {
  const g = findGaps([{ start: 2, end: 4 }, { start: 4.2, end: 6 }, { start: 8, end: 9 }], 12);
  assert.deepEqual(g.map((x) => [x.start, x.end]), [[0, 2], [6, 8], [9, 12]]); assert.equal(g[0].after, null); assert.equal(g[1].after, 6);
  assert.deepEqual(pickQuietest([{ start: 0, end: 2, level: -50 }, { start: 3, end: 5, level: -62 }, { start: 6, end: 6.2, level: -90 }, { start: 7, end: 9, level: null }]), { start: 3, end: 5, level: -62 });
  assert.equal(pickQuietest([]), null);
  assert.equal(decayRate(-30, -48, 0.35), (18 / 0.35)); assert.equal(decayRate(-30, -58, 0.35, -57), null, "already at the noise floor"); assert.equal(decayRate(-30, -28, 0.35), null);
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([1, 2, 3, 4]), 2.5); assert.equal(median([]), null);
  assert.equal(rt60From(60 / 0.1), null, "a dry room"); assert.ok(Math.abs(rt60From(100 / 1.2) - 0.72) < 1e-9); assert.equal(rt60From(1), 1.5);
  assert.equal(wetFor(null), 0); assert.ok(wetFor(0.3) > 0.1 && wetFor(0.3) < wetFor(1.2)); assert.equal(wetFor(5), 0.35);
  assert.ok(irArgs(0.6, 44100, "x.wav").join(" ").includes("exp(-6.9078*t/0.600)")); assert.match(reverbGraph({ pre: ["atempo=0.9"], post: ["volume=1dB"], rt60: 0.6, wet: 0.2 }), /^\[0:a\]atempo=0\.9,apad=pad_dur=0\.60\[dry\];\[dry\]\[1:a\]afir=dry=1:wet=0\.2,volume=1dB$/);
});
await test("matchRoom: picks the quietest pause as room tone and a reverb from the decay; says why when it adds nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "room-")); const calls = [];
  const mk = (decay, ev0) => async (args) => {
    calls.push(args);
    if (args.join(" ").includes("volumedetect")) { const ss = Number(args[args.indexOf("-ss") + 1]); const gapStart = Math.max(0, ...ev0.map((e) => e.end).filter((e) => e <= ss + 1e-9)); const within = ss - gapStart; return { stderr: `mean_volume: ${decay ? (within < 0.3 ? -35 : -35 - decay * 0.35) : (gapStart === 6 ? -62 : -50)} dB` }; }
    return { stderr: "" };
  };
  const ev = [{ start: 2, end: 4 }, { start: 4.2, end: 6 }, { start: 8, end: 9 }, { start: 11, end: 12 }];
  const r = await matchRoom({ originalAudio: "o.wav", events: ev, duration: 15, workDir: dir, ffmpeg: mk(0, ev) });
  assert.ok(r.tone && r.tone.level === -62, "the pause at 6 s was the quietest"); assert.equal(r.reverb, null); assert.ok(roomSummary(r).some((n) => /Room tone/.test(n)));
  const ev2 = [{ start: 1, end: 3 }, { start: 5, end: 7 }, { start: 9, end: 11 }, { start: 13, end: 15 }];
  const r2 = await matchRoom({ originalAudio: "o.wav", events: ev2, duration: 18, workDir: dir, ffmpeg: mk(40, ev2), wantTone: false });
  assert.ok(r2.reverb && Math.abs(r2.reverb.rt60 - 1.5) < 1e-9 && r2.reverb.wet > 0 && r2.tone === null);
  const r3 = await matchRoom({ originalAudio: "o.wav", events: [{ start: 0.2, end: 14.5 }], duration: 15, workDir: dir, ffmpeg: mk(0, [{ start: 0.2, end: 14.5 }]) });
  assert.equal(r3.tone, null); assert.match(roomSummary(r3).join(), /no quiet stretch|Reverb/);
  assert.equal(roomSummary(null)[0], "Room: nothing matched.");
  assert.equal(dubBaseName({ source: "api", tone: true, room: true }), "dub_ur_api_eq_room_std"); assert.match(describeDub("dub_ur_api_eq_room_std"), /tone matched · room matched/);
});
await test("the reverb really runs through ffmpeg's afir (a short tone keeps its channels and gets a tail)", async () => {
  const { spawnSync } = await import("node:child_process");
  if (spawnSync("ffmpeg", ["-version"]).status !== 0) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afir-"));
  const run = (a) => spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { cwd: dir });
  assert.equal(run(["-f", "lavfi", "-i", "sine=f=300:d=1", "-ac", "1", "-ar", "44100", "in.wav"]).status, 0);
  assert.equal(run(irArgs(0.5, 44100, "ir.wav")).status, 0);
  const r = run(["-i", "in.wav", "-i", "ir.wav", "-filter_complex", reverbGraph({ pre: [], post: ["aformat=sample_fmts=s16:sample_rates=44100:channel_layouts=stereo"], rt60: 0.5, wet: 0.2 }), "out.wav"]);
  assert.equal(r.status, 0, String(r.stderr));
  const d = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=channels,duration", "-of", "csv=p=0", path.join(dir, "out.wav")]).stdout.toString().trim().split(",");
  assert.equal(d[0], "2"); assert.ok(Number(d[1]) > 1.3, "the tail rings after the tone");
});

// ---- ElevenLabs: choosing or cloning a voice (elevenVoices.js)
import { parseVoices, describeVoice as describeElevenVoice, listVoices as listElevenVoices, cloneVoice as cloneElevenVoice } from "../src/api/elevenVoices.js";
console.log("elevenVoices.js");
await test("the voice list is read leniently and shown name first", () => {
  const p = parseVoices({ voices: [{ voice_id: "a1", name: "Rachel", category: "premade", labels: { accent: "american", gender: "female" } }, { name: "no id" }] });
  assert.equal(p.length, 1); assert.equal(p[0].id, "a1"); assert.equal(describeElevenVoice(p[0]), "Rachel · premade · american, female");
  assert.deepEqual(parseVoices(null), []); assert.deepEqual(parseVoices({ voices: "x" }), []);
});
await test("listing and cloning use the xi-api-key header; a reply without a voice id is an error", async () => {
  const calls = [];
  const req = async (url, o) => { calls.push([url, o]); return { text: () => JSON.stringify(url.endsWith("/v1/voices") ? { voices: [{ voice_id: "v9", name: "N" }] } : { voice_id: "newvoice" }) }; };
  const l = await listElevenVoices({ key: "K1", request: req });
  assert.equal(l[0].id, "v9"); assert.equal(calls[0][0], "https://api.elevenlabs.io/v1/voices"); assert.equal(calls[0][1].headers["xi-api-key"], "K1");
  const c = await cloneElevenVoice({ key: "K1", name: " Mine ", file: "/x/a.mp3", request: req, readFile: () => Buffer.from("abc") });
  assert.deepEqual(c, { id: "newvoice" });
  assert.equal(calls[1][0], "https://api.elevenlabs.io/v1/voices/add"); assert.equal(calls[1][1].body.get("name"), "Mine"); assert.equal(calls[1][1].body.get("files").name, "a.mp3");
  await assert.rejects(cloneElevenVoice({ key: "k", name: "t", file: "/x", request: async () => ({ text: () => "{}" }), readFile: () => Buffer.from("a") }), /no voice id/);
  await assert.rejects(cloneElevenVoice({ key: "k", name: "t", file: "/x", request: req, readFile: () => Buffer.alloc(0) }), /empty/);
});

// ---- Wav2Lip: installed and run by the tool (wav2lipSetup.js)
import { LIPSYNC_PROVIDERS as LP } from "../src/api/lipsyncProviders.js";
import * as W from "../src/pipeline/wav2lipSetup.js";
import crypto from "node:crypto";
console.log("wav2lipSetup.js");
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
await test("Wav2Lip is not an API service, and the weight table has digests and mirrors", () => {
  assert.equal(LP.wav2lip, undefined, "Wav2Lip is local: it is not in the list of API services");
  for (const f of W.WAV2LIP_FILES) { assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.ok(f.urls.length >= 2); assert.ok(f.urls.every((u) => u.startsWith("https://"))); }
});
await test("setup commands: clone, own venv, then packages (CPU index only without an NVIDIA card)", () => {
  const base = { cmd: "py", args: ["-3.10"] };
  const c = W.setupCommands({ dir: "/m/wav2lip", base, platform: "linux" });
  assert.deepEqual(c.map((x) => x.cmd), ["git", "py", "/m/wav2lip-env/bin/python"]);
  assert.deepEqual(c[0].args, ["clone", W.WAV2LIP_REPO, "/m/wav2lip"]); assert.deepEqual(c[1].args, ["-3.10", "-m", "venv", "/m/wav2lip-env"]);
  assert.ok(c[2].args.includes(W.TORCH_CPU_INDEX) && c[2].args.includes("librosa==0.9.2") && c[2].args.includes("numpy<2"));
  const g = W.setupCommands({ dir: "/m/wav2lip", base, envExists: true, haveRepo: true, commit: "abcdef1234567890", nvidia: true, platform: "linux" });
  assert.deepEqual(g.map((x) => x.cmd), ["git", "/m/wav2lip-env/bin/python"]); assert.deepEqual(g[0].args, ["checkout", "abcdef1234567890"]); assert.ok(!g[1].args.includes(W.TORCH_CPU_INDEX));
});
await test("checkWav2Lip names what is missing and passes when code, weights and packages are there", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "w2l-")); const dir = path.join(d, "wav2lip");
  const files = [{ id: "w", rel: "checkpoints/w.pth", minBytes: 5, sha256: "x" }];
  let r = W.checkWav2Lip({ dir, files, platform: "linux" });
  assert.equal(r.ok, false); assert.match(r.problems.join("\n"), /inference\.py[\s\S]*missing weights[\s\S]*environment is not there/);
  fs.mkdirSync(path.join(dir, "checkpoints"), { recursive: true }); fs.writeFileSync(path.join(dir, "inference.py"), "#"); fs.writeFileSync(path.join(dir, "checkpoints/w.pth"), "123456");
  const py = path.join(d, "wav2lip-env/bin/python"); fs.mkdirSync(path.dirname(py), { recursive: true }); fs.writeFileSync(py, "");
  const run = (cmd, a) => ({ status: a[1] === "import cv2" ? 1 : 0, stdout: a[1].startsWith("import sys") ? py : "" });
  r = W.checkWav2Lip({ dir, files, platform: "linux", run }); assert.match(r.problems.join(), /lacks packages: cv2/);
  r = W.checkWav2Lip({ dir, files, platform: "linux", run: () => ({ status: 0, stdout: py }) }); assert.equal(r.ok, true); assert.equal(r.python.cmd, py);
});
await test("weights: a mirror with the wrong content is refused, the next mirror is used, a good file is kept", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "w2l-")); const good = Buffer.from("the real weights");
  const files = [{ id: "w", rel: "checkpoints/w.pth", sha256: sha(good), urls: ["https://bad.example/w", "https://good.example/w"] }];
  const calls = [];
  const fetchFn = async (url) => { calls.push(url); const b = url.includes("bad") ? Buffer.from("tampered!") : good; return { ok: true, status: 200, headers: { get: () => String(b.length) }, body: (async function* () { yield b; })() }; };
  const r = await W.fetchWeights({ dir: d, files, fetchFn });
  assert.deepEqual(r.got, ["w"]); assert.equal(calls.length, 2); assert.equal(fs.readFileSync(path.join(d, "checkpoints/w.pth")).toString(), "the real weights");
  assert.ok(!fs.existsSync(path.join(d, "checkpoints/w.pth.dl")));
  const again = await W.fetchWeights({ dir: d, files, fetchFn }); assert.equal(calls.length, 2); assert.deepEqual(again.got, []); // already right: nothing downloaded
  const none = await W.fetchWeights({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "w2l-")), files: [{ ...files[0], urls: ["https://bad.example/w"] }], fetchFn });
  assert.equal(none.failed.length, 1); assert.match(none.failed[0].errors[0], /checksum differs/);
});
await test("running: one inference per clip, finished clips skipped, a failed clip reported with its reason, stop respected", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "w2l-")); const dir = path.join(d, "w"); const clips = path.join(d, "lipsync"); fs.mkdirSync(path.join(clips, "done"), { recursive: true }); fs.mkdirSync(dir);
  const list = [1, 2, 3, 4].map((n) => ({ n, file: `seg_00${n}.mp4`, audio: `seg_00${n}_audio.mp3` }));
  fs.writeFileSync(path.join(clips, "done", "seg_001.mp4"), "old");
  const seen = [];
  const spawnFn = (cmd, args) => {
    const face = args[args.indexOf("--face") + 1]; const out = args[args.indexOf("--outfile") + 1]; seen.push(path.basename(face));
    const { EventEmitter } = require_events(); const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter();
    setImmediate(() => { if (face.includes("002")) { p.stderr.emit("data", "ValueError: Face not detected! Ensure the video contains a face"); p.emit("close", 1); } else { fs.writeFileSync(out, "new"); p.emit("close", 0); } });
    return p;
  };
  let calls = 0;
  const r = await W.runWav2Lip({ dir, python: { cmd: "py", args: ["-3"] }, clipsDir: clips, clips: list, spawnFn, shouldStop: () => calls++ >= 3 });
  assert.deepEqual(r.skipped, [1]); assert.deepEqual(r.done, [3]); assert.equal(r.failed[0].n, 2); assert.match(r.failed[0].error, /no face/);
  assert.deepEqual(seen, ["seg_002.mp4", "seg_003.mp4"]); assert.ok(fs.existsSync(path.join(dir, "temp"))); assert.ok(fs.existsSync(path.join(clips, "_error_wav2lip_2.log")));
  const a = W.inferenceArgs({ dir, clip: "c.mp4", audio: "a.mp3", out: "o.mp4", cpu: true }); assert.ok(a.includes("--checkpoint_path") && a.includes("--face_det_batch_size"));
});
function require_events() { return { EventEmitter: EE }; }

// ---- numbered menus (numberedMenuCore.js, numberedMenu.js) and where downloaded models live (config.js)
import * as NM from "../src/utils/numberedMenuCore.js";
import { userDataDir, modelsHome, resolveModelDir, PROJECT_ROOT as ROOT } from "../src/config.js";
console.log("numberedMenu.js / numberedMenuCore.js");
await test("every option shows its number and the arrow stands in place of the highlighted option's number", () => {
  const l = NM.menuLines({ message: "Pick", items: ["One", "Two", { name: "Three", value: 3 }], cursor: 1 });
  assert.deepEqual(l.slice(1), ["1. One", "❯  Two", "3. Three"]);
  const ten = NM.menuLines({ message: "Pick", items: Array.from({ length: 10 }, (_, i) => `x${i + 1}`), cursor: 0 }).slice(1);
  assert.equal(ten[0], "❯   x1"); assert.equal(ten[1], "2.  x2"); assert.equal(ten[9], "10. x10");
});
await test("long menus scroll around the cursor and say how many are hidden; keys move and jump", () => {
  const items = Array.from({ length: 12 }, (_, i) => `Item ${i + 1}`);
  const l = NM.menuLines({ message: "Q", items, cursor: 9, pageSize: 5 });
  assert.match(l[1], /7 more above/); assert.match(l.at(-1), /Item 12/); assert.ok(l.some((x) => x.startsWith("❯")));
  assert.equal(NM.moveCursor(0, 4, "up"), 3); assert.equal(NM.moveCursor(3, 4, "down"), 0); assert.equal(NM.moveCursor(2, 4, "home"), 0); assert.equal(NM.moveCursor(0, 4, "end"), 3);
  assert.deepEqual(NM.jumpTo("1", "2", 12, 0), { typed: "12", cursor: 11 }); assert.deepEqual(NM.jumpTo("", "9", 4, 2), { typed: "", cursor: 2 }); assert.equal(NM.jumpTo("", "3", 4, 0).cursor, 2);
  assert.equal(NM.startIndex([{ value: "a" }, { value: "b" }], "b"), 1); assert.equal(NM.startIndex(["x", "y"], 1), 1); assert.equal(NM.startIndex(["x"], "zz"), 0);
  assert.equal(NM.rowsOf(["a".repeat(100), "b"], 80), 3);
});
await test("in a real terminal (pty): ↓, a number, ↑, Enter choose the right option and print the answer line", () => {
  const py = spawnSync("python3", ["-c", "import pty"]);
  if (py.status !== 0 || process.platform === "win32") return; // no pty here: the logic above is what is tested
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nm-")); fs.mkdirSync(path.join(dir, "src/utils"), { recursive: true });
  for (const f of ["numberedMenu.js", "numberedMenuCore.js"]) fs.copyFileSync(new URL(`../src/utils/${f}`, import.meta.url), path.join(dir, "src/utils", f));
  fs.cpSync(new URL("./stubs", import.meta.url), path.join(dir, "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, "run.mjs"), 'import { numberedSelect } from "./src/utils/numberedMenu.js";\nconst v = await numberedSelect({ message: "Pick one", choices: [{ name: "Alpha", value: "a" }, { name: "Beta", value: "b" }, { name: "Gamma", value: "c" }], def: "a" });\nconsole.log("RESULT=" + v);\n');
  const drive = `import pty, os, time, select\npid, fd = pty.fork()\nif pid == 0:\n    os.chdir(${JSON.stringify(dir)}); os.execvp('node', ['node','run.mjs'])\ndef rd(t=0.6):\n    out=b''; end=time.time()+t\n    while time.time()<end:\n        r,_,_=select.select([fd],[],[],0.1)\n        if r:\n            try: out+=os.read(fd,4096)\n            except OSError: break\n    return out\nrd(1.5)\nos.write(fd,b'\\x1b[B'); rd()\nos.write(fd,b'3'); rd()\nos.write(fd,b'\\x1b[A'); rd()\nos.write(fd,b'\\r')\nprint(rd(1.0).decode(errors='replace'))\n`;
  const r = spawnSync("python3", ["-c", drive], { encoding: "utf8", timeout: 30000 });
  assert.match(r.stdout, /RESULT=b/); assert.match(r.stdout, /Pick one.*Beta/);
});
await test("models live in a per-user folder by default; an older copy inside the tool's folder or a typed path still wins", () => {
  assert.equal(userDataDir({ platform: "win32", env: { LOCALAPPDATA: "C:\\L" }, home: "C:\\H" }), path.join("C:\\L", "AwasilDubCLI"));
  assert.equal(userDataDir({ platform: "linux", env: {}, home: "/h" }), path.join("/h", ".local", "share", "awasil-dub-cli"));
  assert.equal(userDataDir({ platform: "linux", env: { XDG_DATA_HOME: "/x" }, home: "/h" }), path.join("/x", "awasil-dub-cli"));
  assert.equal(userDataDir({ platform: "darwin", env: {}, home: "/Users/u" }), path.join("/Users/u", "Library", "Application Support", "AwasilDubCLI"));
  const o = { platform: "linux", env: {}, home: "/h", exists: () => false };
  assert.equal(resolveModelDir("", "seed-vc", o), path.join("/h", ".local", "share", "awasil-dub-cli", "models", "seed-vc"));
  assert.equal(resolveModelDir("models/seed-vc", "seed-vc", o), path.join("/h", ".local", "share", "awasil-dub-cli", "models", "seed-vc"), "the OLD default value counts as 'not chosen'");
  assert.equal(resolveModelDir("", "seed-vc", { ...o, exists: (p) => p === path.join(ROOT, "models", "seed-vc") }), path.join(ROOT, "models", "seed-vc"), "an install made by an older version keeps working");
  assert.equal(resolveModelDir("D:\\mine\\sv", "seed-vc", o), path.resolve(ROOT, "D:\\mine\\sv"));
  assert.equal(modelsHome({ env: { AWASIL_MODELS_DIR: "/data/m" } }), path.resolve("/data/m"));
});

// ---- Destroy the tool completely (uninstall.js)
import * as UN from "../src/pipeline/uninstall.js";
console.log("uninstall.js");
const fakeTool = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "un-")); const root = path.join(d, "home", "u", "tools", "awasil-dub-cli");
  fs.mkdirSync(path.join(root, "src"), { recursive: true }); fs.writeFileSync(path.join(root, "src/config.js"), "x"); fs.writeFileSync(path.join(root, "package.json"), '{"name":"awasil-dub-cli"}');
  fs.mkdirSync(path.join(root, "Jobs/j1"), { recursive: true }); fs.writeFileSync(path.join(root, "Jobs/j1/review.txt"), "my work");
  const home = path.join(d, "home", "u"); const data = path.join(home, ".local", "share", "awasil-dub-cli", "models", "wav2lip"); fs.mkdirSync(data, { recursive: true }); fs.writeFileSync(path.join(data, "inference.py"), "#");
  const keys = path.join(home, ".awasil-cli-settings.json"); fs.writeFileSync(keys, "{}");
  return { d, root, home, data, keys };
};
await test("safe targets: never a drive root, the home folder, or anything above it", () => {
  assert.equal(UN.isSafeTarget("/"), false); assert.equal(UN.isSafeTarget("/home"), false); assert.equal(UN.isSafeTarget("relative/x"), false);
  assert.equal(UN.isSafeTarget("/home/u", { home: "/home/u" }), false); assert.equal(UN.isSafeTarget("/home/u/tools", { home: "/home/u" }), true);
  assert.equal(UN.isSafeTarget("/home", { home: "/home/u" }), false); assert.equal(UN.isSafeTarget("C:\\", { platform: "win32", home: "C:\\Users\\u" }), false);
});
await test("the plan lists the tool's folder LAST, the per-user data and the keys; it refuses a folder that is not the tool's", () => {
  const t = fakeTool();
  const opts = { root: t.root, env: { XDG_DATA_HOME: path.join(t.home, ".local", "share"), AWASIL_SETTINGS_PATH: t.keys }, platform: "linux", home: t.home };
  const plan = UN.planUninstall({}, opts);
  const paths = plan.items.map((i) => i.path);
  assert.ok(paths.includes(path.join(t.home, ".local", "share", "awasil-dub-cli")), "the per-user data folder"); assert.ok(paths.includes(t.keys), "the saved keys");
  assert.equal(paths.at(-1), t.root); assert.equal(plan.root, t.root); assert.ok(plan.totalBytes > 0);
  assert.match(UN.planLines(plan).join("\n"), /ERASE[\s\S]*The tool itself[\s\S]*Total about/);
  const wrong = UN.planUninstall({}, { ...opts, root: path.join(t.d, "home", "u", "tools"), rootOk: false });
  assert.equal(wrong.root, ""); assert.ok(wrong.skipped.some((s) => /does not look like the tool's own folder/.test(s.why)));
  const stray = path.join(t.d, "elsewhere", "seed-vc"); fs.mkdirSync(stray, { recursive: true });
  const p2 = UN.planUninstall({ seedVcDir: stray }, opts);
  assert.ok(!p2.items.some((i) => i.path === stray), "a folder outside the tool's places is left alone"); assert.ok(p2.skipped.some((s) => s.path === stray));
});
await test("executing erases the listed things, reports a failure and still starts the helper that removes the tool's folder", () => {
  const t = fakeTool();
  const opts = { root: t.root, env: { XDG_DATA_HOME: path.join(t.home, ".local", "share"), AWASIL_SETTINGS_PATH: t.keys }, platform: "linux", home: t.home };
  const plan = UN.planUninstall({}, opts);
  const launched = []; const steps = [];
  const r = UN.executeUninstall(plan, { launch: (cmd, args, o) => { launched.push([cmd, args, o]); return { unref() {} }; }, platform: "linux", onStep: (x) => steps.push(x) });
  assert.ok(!fs.existsSync(path.join(t.home, ".local", "share", "awasil-dub-cli"))); assert.ok(!fs.existsSync(t.keys));
  assert.ok(fs.existsSync(t.root), "the tool's own folder is removed by the helper AFTER exit, not by the running program");
  assert.equal(launched.length, 1); assert.deepEqual(launched[0][1], ["-c", 'sleep 2; rm -rf -- "$1"', "sh", t.root]); assert.equal(launched[0][2].detached, true);
  assert.equal(r.helperStarted, true); assert.deepEqual(r.failed, []); assert.ok(steps.length >= 2);
  const bad = UN.executeUninstall({ items: [{ id: "x", path: "/p/x" }], wingetUndo: [], root: "" }, { rm: () => { throw new Error("locked"); }, launch: () => assert.fail("no helper without a root"), platform: "linux" });
  assert.equal(bad.failed[0].error, "locked");
  assert.equal(UN.selfRemoveCommand("C:\\t\\x", "win32").cmd, "cmd.exe"); assert.match(UN.selfRemoveCommand("C:\\t\\x", "win32").args.join(" "), /rmdir \/s \/q "C:\\t\\x"/);
});

// ---- Wav2Lip picture quality (wav2lipPatch.js, wav2lip_io.py) and colour labels (video.js)
import * as WP from "../src/pipeline/wav2lipPatch.js";
import { colorArgs, colorWarning } from "../src/pipeline/video.js";
console.log("wav2lipPatch.js — picture quality");
const FAKE_INFERENCE = [
  "import numpy as np", "import torch, face_detection", "def main():", "\tvideo_stream = cv2.VideoCapture(args.face)", "\tfps = video_stream.get(cv2.CAP_PROP_FPS)",
  "\t\t\tout = cv2.VideoWriter('temp/result.avi', ", "\t\t\t\t\t\t\t\t\tcv2.VideoWriter_fourcc(*'DIVX'), fps, (frame_w, frame_h))",
  "\t\t\tf[y1:y2, x1:x2] = p", "\t\t\tout.write(f)", "\tout.release()", "", "\tcommand = 'ffmpeg -y -i {} -i {} -strict -2 -q:v 1 {}'.format(args.audio, 'temp/result.avi', args.outfile)",
  "\tsubprocess.call(command, shell=platform.system() != 'Windows')", "",
].join("\n");
await test("the patch changes exactly the five places, is idempotent, and leaves an unknown file alone", () => {
  const r = WP.patchSource(FAKE_INFERENCE);
  assert.equal(r.ok, true); assert.ok(r.text.includes(WP.MARKER));
  assert.ok(r.text.includes("awasil_io.Reader(args.face)") && r.text.includes("awasil_io.Writer(args.outfile, args.audio, args.face, fps, frame_w, frame_h)") && r.text.includes("awasil_io.blend(f[y1:y2, x1:x2], p, (y1, y2, x1, x2))"));
  assert.ok(!/DIVX|result\.avi|-q:v 1/.test(r.text)); assert.match(r.text, /\n\tpass  #/);
  assert.equal(WP.patchSource(r.text).already, true);
  const bad = WP.patchSource("print('another version')\n"); assert.equal(bad.ok, false); assert.equal(bad.missing.length, 5); assert.equal(bad.text, "print('another version')\n");
});
await test("applying: helper copied, original kept once, a different file untouched with a reason", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "w2lp-")); fs.writeFileSync(path.join(d, "inference.py"), FAKE_INFERENCE);
  assert.deepEqual(WP.applyPatch(d), { ok: true, already: false });
  assert.ok(fs.existsSync(path.join(d, "awasil_io.py"))); assert.equal(fs.readFileSync(path.join(d, "inference.orig.py"), "utf8"), FAKE_INFERENCE); assert.ok(fs.readFileSync(path.join(d, "inference.py"), "utf8").includes(WP.MARKER));
  assert.deepEqual(WP.applyPatch(d), { ok: true, already: true });
  const e = fs.mkdtempSync(path.join(os.tmpdir(), "w2lp-")); fs.writeFileSync(path.join(e, "inference.py"), "print(1)\n");
  const r = WP.applyPatch(e); assert.equal(r.ok, false); assert.match(r.reason, /not the one/); assert.equal(fs.readFileSync(path.join(e, "inference.py"), "utf8"), "print(1)\n"); assert.ok(!fs.existsSync(path.join(e, "inference.orig.py")));
  assert.equal(WP.applyPatch(fs.mkdtempSync(path.join(os.tmpdir(), "w2lp-"))).ok, false);
});
await test("quality levels: maximum is the default; settings pick one; the environment and --pads follow", () => {
  assert.equal(WP.qualityOf({}), WP.QUALITY.maximum); assert.equal(WP.qualityOf({ wav2lipQuality: "maximum" }), WP.QUALITY.maximum); assert.equal(WP.qualityOf({ wav2lipQuality: "nonsense" }), WP.QUALITY.maximum); assert.equal(WP.qualityOf({ wav2lipQuality: "high" }), WP.QUALITY.high);
  assert.deepEqual(WP.qualityEnv(WP.QUALITY.standard), { AWASIL_CRF: "18", AWASIL_PRESET: "veryfast", AWASIL_FEATHER: "0" }); assert.equal(WP.qualityEnv(WP.QUALITY.high).AWASIL_FEATHER, "1");
  assert.ok(Number(WP.QUALITY.maximum.crf) < Number(WP.QUALITY.high.crf) && Number(WP.QUALITY.high.crf) < Number(WP.QUALITY.standard.crf));
  const a = W.inferenceArgs({ dir: "d", clip: "c", audio: "a", out: "o", pads: [0, 20, 0, 0] }); assert.deepEqual(a.slice(a.indexOf("--pads")), ["--pads", "0", "20", "0", "0"]);
  assert.ok(!W.inferenceArgs({ dir: "d", clip: "c", audio: "a", out: "o" }).includes("--pads"));
});
await test("running Wav2Lip applies the patch and passes the quality to it; an unpatchable inference.py is reported, not hidden", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "w2lr-")); const dir = path.join(d, "w"); const clips = path.join(d, "l"); fs.mkdirSync(dir); fs.mkdirSync(path.join(clips, "done"), { recursive: true });
  const envs = [];
  const spawnFn = (cmd, args, o) => { envs.push({ ...o.env }); const p = new EE(); p.stdout = new EE(); p.stderr = new EE(); const out = args[args.indexOf("--outfile") + 1]; setImmediate(() => { fs.writeFileSync(out, "x"); p.emit("close", 0); }); return p; };
  const one = [{ n: 1, file: "seg_001.mp4", audio: "seg_001_audio.mp3" }];
  fs.writeFileSync(path.join(dir, "inference.py"), FAKE_INFERENCE);
  let r = await W.runWav2Lip({ dir, python: { cmd: "py", args: [] }, clipsDir: clips, clips: one, spawnFn, quality: WP.QUALITY.maximum });
  assert.equal(r.patched, true); assert.equal(envs[0].AWASIL_CRF, "8"); assert.equal(envs[0].AWASIL_FEATHER, "1");
  fs.writeFileSync(path.join(dir, "inference.py"), "print(2)\n"); fs.rmSync(path.join(clips, "done", "seg_001.mp4"));
  r = await W.runWav2Lip({ dir, python: { cmd: "py", args: [] }, clipsDir: clips, clips: one, spawnFn });
  assert.equal(r.patched, false); assert.match(r.patchReason, /not the one/); assert.equal(envs[1].AWASIL_CRF, undefined);
});
await test("pinned version and own repository: the clone uses the setting, the checkout uses the tested commit", () => {
  assert.match(W.WAV2LIP_COMMIT, /^[0-9a-f]{40}$/);
  const c = W.setupCommands({ dir: "/m/wav2lip", base: { cmd: "py", args: [] }, pin: W.WAV2LIP_COMMIT, repo: "https://github.com/me/Wav2Lip" });
  assert.deepEqual(c[0].args, ["clone", "https://github.com/me/Wav2Lip", "/m/wav2lip"]); assert.deepEqual(c[1].args, ["checkout", W.WAV2LIP_COMMIT]);
  assert.equal(W.setupCommands({ dir: "/m/w", base: { cmd: "py", args: [] } })[0].args[1], W.WAV2LIP_REPO);
  assert.ok(!W.setupCommands({ dir: "/m/w", base: { cmd: "py", args: [] }, haveRepo: true, pin: W.WAV2LIP_COMMIT }).some((x) => x.args[0] === "checkout"), "an existing folder is not moved to the pinned version");
  assert.ok(W.setupCommands({ dir: "/m/w", base: { cmd: "py", args: [] }, haveRepo: true, commit: "abc", pin: W.WAV2LIP_COMMIT }).some((x) => x.args[1] === "abc"), "a version set in the settings is used");
});
await test("colour labels of the source are kept on re-encoded clips; only labels it really has; HDR / deep colour is warned about", () => {
  assert.deepEqual(colorArgs({ colorSpace: "bt709", colorPrimaries: "bt709", colorTransfer: "bt709", colorRange: "tv" }), ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]);
  assert.deepEqual(colorArgs({ colorSpace: "unknown", colorRange: "pc" }), ["-color_range", "pc"]); assert.deepEqual(colorArgs({}), []);
  assert.equal(colorWarning({ colorTransfer: "smpte2084", pixFmt: "yuv420p10le" }).startsWith("This video is HDR"), true); assert.equal(colorWarning({ pixFmt: "yuv420p10le" }) !== "", true); assert.equal(colorWarning({ pixFmt: "yuv420p", colorTransfer: "bt709" }), "");
});
const havePy = (() => { const r = spawnSync("python3", ["-c", "import cv2, numpy"], { encoding: "utf8" }); const f = spawnSync("ffmpeg", ["-version"]); return !r.error && r.status === 0 && !f.error; })();
if (!havePy) console.log("  - wav2lip_io.py test skipped (needs python3 with cv2 + numpy and ffmpeg)");
else await test("wav2lip_io.py (real ffmpeg): frames round-trip with the clip's own colour labels and range, the sound is added, the soft edge blends", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "w2lio-"));
  const mk = (name, extra) => spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=1", "-vf", "format=yuv420p", "-c:v", "libx264", ...extra, path.join(d, name)]);
  mk("hd709.mp4", ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"]); mk("sd601.mp4", ["-colorspace", "smpte170m", "-color_primaries", "smpte170m", "-color_trc", "smpte170m"]);
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=duration=1", path.join(d, "a.wav")]);
  fs.copyFileSync(WP.HELPER_SOURCE, path.join(d, "wav2lip_io.py"));
  const code = `
import wav2lip_io as W, subprocess, sys, json, numpy as np
d = sys.argv[1]
for name in ("hd709.mp4", "sd601.mp4"):
    r = W.Reader(d + "/" + name); fps = r.get(0); frames = []
    while True:
        ok, f = r.read()
        if not ok: break
        frames.append(f)
    h, w = frames[0].shape[:2]
    wr = W.Writer(d + "/out_" + name, d + "/a.wav", d + "/" + name, fps, w, h)
    for f in frames: wr.write(f)
    wr.release()
    p = subprocess.run(["ffmpeg", "-v", "info", "-i", d + "/" + name, "-i", d + "/out_" + name, "-lavfi", "psnr", "-f", "null", "-"], capture_output=True, text=True).stderr
    psnr = float([l for l in p.splitlines() if "PSNR" in l][-1].split("average:")[1].split()[0])
    t = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,color_space,color_primaries,color_range", "-of", "json", d + "/out_" + name], capture_output=True, text=True).stdout)["streams"]
    print(json.dumps({"n": len(frames), "psnr": psnr, "streams": t}))
W.FEATHER = True
a = np.zeros((20, 20, 3), np.uint8); b = np.full((20, 20, 3), 200, np.uint8); m = W.blend(a, b)
print(json.dumps({"edge": int(m[0, 0, 0]), "middle": int(m[10, 10, 0])}))
`;
  const r = spawnSync("python3", ["-I", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(d)})\n${code}`, d], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  const [hd, sd, blend] = lines;
  assert.equal(hd.n, 25); assert.ok(hd.psnr > 30, `709 psnr ${hd.psnr}`); assert.ok(sd.psnr > 30, `601 psnr ${sd.psnr}`);
  const v = (x) => x.streams.find((s) => s.color_space); assert.equal(v(hd).color_space, "bt709"); assert.equal(v(sd).color_space, "smpte170m");
  assert.ok(hd.streams.some((s) => s.codec_type === "audio"), "the sound is in the file");
  assert.ok(blend.edge < 60 && blend.middle > 190, `soft edge ${JSON.stringify(blend)}`);
});
