// v0.13.0 — (1) the two source-language settings (language to dub · language to ignore, or off) from the Whisper table to the review file, the AI request and step 1
//          (2) saved voices for Seed-VC
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v0_13-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.VOICES_DIR = path.join(tmp, "voices");
process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.WHISPER_PROGRESS_MS = "40";
process.env.WHISPER_OUTPUT_GRACE_MS = "10";

const L = await import("../src/pipeline/languages.js");
const LP = await import("../src/pipeline/langPick.js");
const RV = await import("../src/pipeline/reviewFile.js");
const PB = await import("../src/pipeline/promptBuilder.js");
const VL = await import("../src/pipeline/voiceLibrary.js");
const VC = await import("../src/pipeline/voiceConvert.js");
const { default: config } = await import("../src/config.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exit(1); } }

console.log("the language table");
await test("v0.15.0: only languages at or under 10 % error are offered to dub (18) — v1.6.0: plus Arabic, the one deliberate exception; no typed codes", () => {
  assert.equal(L.LISTED_MAX_ERROR, 10);
  assert.equal(L.LANGUAGES.length, 19, "18 at or under the limit + Arabic (v1.6.0, DUB_EXCEPTIONS)");
  assert.equal(new Set(L.LANGUAGES.map((l) => l.code)).size, 19);
  assert.ok(L.LANGUAGES.every((l) => (l.wer <= 10 || L.DUB_EXCEPTIONS.has(l.code)) && /^[a-z]{2}$/.test(l.code)));
  assert.deepEqual(L.LANGUAGES.filter((l) => l.wer > 10).map((l) => l.code), ["ar"], "Arabic is the only language above the limit that is offered");
  for (const c of ["en", "es", "ru", "ja", "tr", "fr", "de", "id"]) assert.ok(L.isListed(c), c);
  for (const c of ["ur", "hi", "zh", "ko", "he", "fa", "vi", "th", "ha"]) assert.ok(!L.isListed(c), `${c} is above the limit`);
  assert.ok(L.isListed("ar"), "Arabic is the exception: lectures are given in it");
  assert.equal(L.IGNORE_LANGUAGES.length, 27, "18 offered + the languages whose letters differ from English's");
  assert.deepEqual(L.IGNORE_LANGUAGES.filter((l) => l.wer > 10).map((l) => l.code).sort(), ["ar", "bg", "el", "he", "hi", "ko", "mk", "ta", "th", "zh"], "above 10% but a different script");
  assert.ok(L.isIgnorable("ar") && L.isIgnorable("es") && !L.isIgnorable("ur") && L.isIgnorable("he") && L.isIgnorable("zh") && L.isIgnorable("hi"));
  assert.equal(L.langName("ar"), "Arabic", "names of every table language still resolve (Arabic is still understood by the pipeline)");
  assert.equal(L.langName("xx"), "XX");
  assert.match(L.accuracyLabel("es"), /97\.0% transcribed correctly — excellent/); assert.match(L.accuracyLabel("fr"), /good/); assert.equal(L.successRate("es"), 97); assert.equal(L.successRate("xx"), null);
  assert.match(L.accuracyLabel("ja"), /CER/);
  assert.match(L.accuracyLabel("ar", { ignore: true }), /fine here: it is never translated and its letters differ from English/);
  assert.match(L.accuracyLabel("ar"), /above the 10% limit/); assert.ok(!/allowed here/.test(L.accuracyLabel("ar")));
  assert.match(L.accuracyLabel("xx"), /unknown/);
});
await test("checkPair: the dubbed language must be offered (≤ 10 %), cannot be Urdu (the target) nor equal to the ignored one; the ignored one may be off, Arabic or an offered language", () => {
  assert.equal(L.checkPair("en", "ar"), null);
  assert.equal(L.checkPair("es", "off"), null);
  assert.equal(L.checkPair("fr", "ru"), null);
  assert.match(L.checkPair("en", "ur"), /cannot be the language to ignore/);
  assert.match(L.checkPair("hi", "off"), /Hindi is not offered: its speech-recognition error is above 10%/);
  assert.equal(L.checkPair("ar", "off"), null, "Arabic is the deliberate exception (v1.6.0)"); assert.equal(L.checkPair("ar", "ar") !== null, true, "never the same language twice");
  assert.equal(L.checkPair("en", "zh"), null, "a different script: fine to ignore");
  assert.match(L.checkPair("ur", "off"), /Urdu is the target language/);
  assert.match(L.checkPair("en", "en"), /must be different/);
  assert.match(L.checkPair("english", "ar"), /language code/);
  assert.match(L.checkPair("en", "arabic"), /language code/);
});
await test("resolveLangs: defaults, a Spanish + Arabic job, a Russian + Arabic job, and off", () => {
  const d = L.settingsLangs({});
  assert.deepEqual([d.dub, d.ignore, d.off, d.roles, d.labels, d.mixedSplit], ["en", "ar", false, ["en", "ar"], { en: "EN", ar: "AR" }, true]);
  const es = L.resolveLangs("es", "ar");
  assert.deepEqual([es.dubName, es.ignoreName, es.labels.en, es.codes, es.mixedSplit], ["Spanish", "Arabic", "ES", { en: "es", ar: "ar" }, true]);
  const ru = L.resolveLangs("ru", "ar");
  assert.equal(ru.scriptsDiffer, true); assert.equal(ru.mixedSplit, true, "Cyrillic + Arabic letters differ: the automatic split works for any two scripts");
  const frDe = L.resolveLangs("fr", "de");
  assert.equal(frDe.scriptsDiffer, false);
  const off = L.resolveLangs("de", "off");
  assert.deepEqual([off.off, off.roles, off.codes.ar, off.ignoreName, off.mixedSplit], [true, ["en"], null, "", false]);
  assert.deepEqual(L.jobLangs({}).labels, { en: "EN", ar: "AR" }, "an older job without langs behaves as English + Arabic");
  assert.equal(L.jobLangs({ langs: { dub: "es", ignore: "off" } }).off, true);
});

console.log("which role is a detected language");
await test("English + Arabic behaves as before: Persian/Pashto fold into Arabic (inexact), accented English detected as German folds into English", () => {
  const l = L.resolveLangs("en", "ar");
  assert.deepEqual(LP.mapDetectedRoles("en", l), { lang: "en", exact: true });
  assert.deepEqual(LP.mapDetectedRoles("ar", l), { lang: "ar", exact: true });
  assert.deepEqual(LP.mapDetectedRoles("fa", l), { lang: "ar", exact: false });
  assert.deepEqual(LP.mapDetectedRoles("ps", l), { lang: "ar", exact: false });
  assert.deepEqual(LP.mapDetectedRoles("de", l), { lang: "en", exact: false });
  assert.deepEqual(LP.mapDetectedRoles(null, l), { lang: "en", exact: false });
});
await test("Spanish + Arabic; English + Russian (Ukrainian folds into the ignored Russian); and off: everything is the dubbed language", () => {
  const es = L.resolveLangs("es", "ar");
  assert.deepEqual(LP.mapDetectedRoles("es", es), { lang: "en", exact: true });
  assert.deepEqual(LP.mapDetectedRoles("ca", es), { lang: "en", exact: false });
  const enRu = L.resolveLangs("en", "ru");
  assert.deepEqual(LP.mapDetectedRoles("ru", enRu), { lang: "ar", exact: true });
  assert.deepEqual(LP.mapDetectedRoles("uk", enRu), { lang: "ar", exact: false });
  assert.deepEqual(LP.mapDetectedRoles("ar", enRu), { lang: "en", exact: false }, "Arabic is not Cyrillic: not folded");
  const off = L.resolveLangs("es", "off");
  assert.deepEqual(LP.mapDetectedRoles("ar", off), { lang: "en", exact: false });
  assert.deepEqual(LP.mapDetectedRoles("es", off), { lang: "en", exact: true });
});
await test("isUncertain: the script check works for any pair, is skipped when both use the same letters, and for off", () => {
  const base = { lang: "en", exactDetect: true, avgLogprob: -0.2, duration: 3 };
  const esAr = L.resolveLangs("es", "ar");
  assert.equal(LP.isUncertain({ ...base, text: "Hola amigos", L: esAr }), false);
  assert.equal(LP.isUncertain({ ...base, text: "Hola الحمد", L: esAr }), true, "Arabic letters inside a Spanish chunk");
  assert.equal(LP.isUncertain({ ...base, lang: "ar", text: "الحمد lillah ok", L: esAr }), true, "Spanish-script words inside an Arabic chunk");
  const frDe = L.resolveLangs("fr", "de");
  assert.equal(LP.isUncertain({ ...base, lang: "ar", text: "Guten Tag allerseits", L: frDe }), false, "same letters: the text cannot tell them apart");
  assert.equal(LP.isUncertain({ ...base, text: "Hola الحمد", L: L.resolveLangs("es", "off") }), false);
  assert.equal(LP.isUncertain({ ...base, text: "Hello الحمد" }), true, "without L: the old English/Arabic check");
});
await test("pickByScore with roles: text in the other role's script is penalised", () => {
  const esAr = L.resolveLangs("es", "ar");
  const r = { en: { text: "الحمد لله رب العالمين", avgLogprob: -0.5 }, ar: { text: "الحمد لله رب العالمين", avgLogprob: -0.5 } };
  assert.equal(LP.pickByScore(r, esAr), "ar");
  assert.equal(LP.pickByScore({ en: { text: "Hola a todos", avgLogprob: -0.5 }, ar: { text: "Hola a todos", avgLogprob: -0.5 } }, esAr), "en");
});

console.log("the review file");
const units = [
  { id: "u001", lang: "en", start: 1, end: 3, text: "Hola a todos." },
  { id: "u002", lang: "ar", start: 4, end: 6, text: "الحمد لله", uncertain: false },
  { id: "u003", lang: "ar", start: 7, end: 8, text: "ok الحمد", uncertain: false },
];
await test("a Spanish + Arabic review file uses the codes: ES and AR, explains them, hides the Arabic, and reads back to the same roles", () => {
  const sp = L.resolveLangs("es", "ar");
  const txt = RV.renderReview(units, { source: "x.mp4", duration: 10, L: sp });
  assert.match(txt, /#   ES = Spanish → /); assert.match(txt, /#   AR = Arabic /);
  assert.match(txt, /\] ES {2}\| Hola a todos\./);
  assert.match(txt, /\] AR {2}\| …/, "the Arabic text is hidden");
  assert.match(txt, /\] AR {2}\| ok …/, "…but the Latin word beside it stays, the Arabic letters never do (a possible mix)");
  const back = RV.parseReview(txt, { duration: 10, L: sp });
  assert.deepEqual(back.issues.filter((i) => i.level === "error"), []);
  assert.deepEqual(back.units.map((u) => u.lang), ["en", "ar", "ar"]);
});
await test("a tag that is not one of the job's languages is an error that names the right ones; UR is still accepted", () => {
  const sp = L.resolveLangs("es", "ar");
  const r = RV.parseReview("[00:01.000 - 00:02.000] EN | Hello\n[00:03.000 - 00:04.000] UR | اردو", { L: sp });
  assert.match(r.issues.find((i) => i.level === "error").message, /Unknown language tag "EN" — use ES or AR or UR/);
  assert.equal(r.units.find((u) => u.text === "اردو").lang, "ur");
});
await test("off: a review file with one tag, no Arabic paragraph; the default (no L) file is exactly what it was", () => {
  const off = RV.renderReview([units[0]], { L: L.resolveLangs("de", "off") });
  assert.match(off, /#   DE = German → /); assert.ok(!/#   AR = /.test(off)); assert.match(off, /\] DE {2}\| Hola/);
  const dflt = RV.renderReview(units, { source: "x.mp4", duration: 10 });
  assert.match(dflt, /#   EN = English → /); assert.match(dflt, /#   AR = Arabic {2}→ /); assert.match(dflt, /#   UR = already Urdu/);
  assert.deepEqual(RV.parseReview(dflt, {}).units.map((u) => u.lang), ["en", "ar", "ar"]);
});
await test("Arabic dubbed + English ignored (the roles swap names, not behaviour): AR tags mark the dubbed role, EN the ignored", () => {
  const swap = L.resolveLangs("ar", "en");
  const txt = RV.renderReview([{ id: "u1", lang: "en", start: 1, end: 2, text: "مرحبا" }, { id: "u2", lang: "ar", start: 3, end: 4, text: "Hello", uncertain: false }], { L: swap });
  assert.match(txt, /\] AR {2}\| مرحبا/); assert.match(txt, /\] EN {2}\| …/);
  assert.deepEqual(RV.parseReview(txt, { L: swap }).units.map((u) => u.lang), ["en", "ar"]);
});

console.log("the AI request");
await test("English + Arabic: the instructions are byte-for-byte the old ones", () => {
  assert.equal(PB.instructionsFor(null), PB.INSTRUCTIONS);
  assert.equal(PB.instructionsFor(L.resolveLangs("en", "ar")), PB.INSTRUCTIONS);
});
await test("Spanish + Hebrew: the source language is named, the kept recording marker changes; no stray 'English'", () => {
  const t = PB.instructionsFor(L.resolveLangs("es", "he"));
  assert.match(t, /are the Spanish speech/); assert.match(t, /">>> HEBREW SPEECH"/); assert.match(t, /recording in Hebrew that stays/);
  assert.ok(!/English/.test(t), "no 'English' left");
  assert.match(t, /OUTPUT FORMAT/, "the strict output rules are still there");
  const items = PB.buildScript([{ id: "u1", lang: "en", start: 0, end: 1, text: "Hola." }, { id: "u2", lang: "ar", start: 1, end: 2, text: "שלום" }, { id: "u3", lang: "en", start: 2, end: 3, text: "Adiós." }]);
  const req = PB.renderRequest(items, { L: L.resolveLangs("es", "he") });
  assert.match(req, /\[L001\] Hola\./); assert.match(req, />>> HEBREW SPEECH \(stays as recorded\): שלום/); assert.match(req, /exactly 2 lines/);
});
await test("off: the paragraph about kept recordings is gone", () => {
  const t = PB.instructionsFor(L.resolveLangs("de", "off"));
  assert.ok(!/>>>/.test(t), "no marker line");
  assert.ok(!/stays as recorded|recording in /i.test(t), "no paragraph about a kept recording");
  assert.match(t, /are the German speech/);
});

console.log("step 1 with another pair (fake engine)");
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
await test("Spanish + Arabic: detection finds the Spanish and the Arabic chunks, the review file says ES/AR, the job remembers the pair", async () => {
  process.env.FAKE_LOW_LANG = "es";
  const argsLog = path.join(tmp, "args-es.log");
  process.env.FAKE_ARGS_LOG = argsLog;
  try {
    const job = jobsMod.createJob(makeSource("es.wav"));
    const r = await transcribeJob({ job, settings: sett({ dubLang: "es", ignoreLang: "ar" }) });
    assert.deepEqual(job.langs, { dub: "es", ignore: "ar" });
    assert.equal(r.stats.en, 2, JSON.stringify(r.stats)); assert.ok(r.stats.ar >= 1);
    const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
    assert.match(review, /\] ES\s*\| Esta es la frase es 1\./); assert.match(review, /\] AR\??\s*\|/);
    const calls = fs.readFileSync(argsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const langs = calls.map((a) => a[a.indexOf("--language") + 1]).filter(Boolean);
    assert.ok(langs.includes("es") && langs.includes("ar"), `passes were forced to: ${langs}`);
    assert.ok(!langs.includes("en"), "English is never used for this pair");
  } finally { delete process.env.FAKE_LOW_LANG; delete process.env.FAKE_ARGS_LOG; }
});
await test("ignore = off: no detection pass at all, one pass in the dubbed language, EVERY chunk (the high tone too) is a dubbed line", async () => {
  process.env.FAKE_LOW_LANG = "de";
  const argsLog = path.join(tmp, "args-off.log");
  process.env.FAKE_ARGS_LOG = argsLog;
  try {
    const job = jobsMod.createJob(makeSource("off.wav"));
    const r = await transcribeJob({ job, settings: sett({ dubLang: "de", ignoreLang: "off" }) });
    assert.deepEqual(job.langs, { dub: "de", ignore: "off" });
    assert.equal(r.stats.ar, 0); assert.ok(r.stats.en >= 3, JSON.stringify(r.stats));
    const calls = fs.readFileSync(argsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((a) => !a.includes("--help"));
    const forced = calls.map((a) => a[a.indexOf("--language") + 1]);
    assert.ok(forced.every((c) => c === "de"), `every pass forced to de, got ${forced}`);
    const review = fs.readFileSync(jobsMod.jobPath(job, "review.txt"), "utf8");
    assert.ok(!/\] AR/.test(review) && /\] DE/.test(review));
    const warnings = r.warnings.join("\n");
    assert.ok(!/not split automatically/.test(warnings), "off: there is nothing to mix");
  } finally { delete process.env.FAKE_LOW_LANG; delete process.env.FAKE_ARGS_LOG; }
});
await test("a pair the automatic split does not fit (Spanish + French letters) says so once, and still works", async () => {
  process.env.FAKE_LOW_LANG = "es"; process.env.FAKE_HIGH_LANG = "fr";
  try {
    const job = jobsMod.createJob(makeSource("esfr.wav"));
    const r = await transcribeJob({ job, settings: sett({ dubLang: "es", ignoreLang: "fr" }) });
    assert.ok(r.warnings.some((w) => /Lines that mix Spanish and French are not split automatically/.test(w)), r.warnings.join("|"));
    assert.ok(r.stats.en >= 2 && r.stats.ar >= 1, JSON.stringify(r.stats));
  } finally { delete process.env.FAKE_LOW_LANG; delete process.env.FAKE_HIGH_LANG; }
});

console.log("saved voices");
const wav = path.join(tmp, "ref.wav");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...sine(200, 3), "-ar", "24000", "-ac", "1", wav]);
const vdir = config.voices.dir;
await test("names are made safe: letters of any script, digits, spaces, - _ ; no path characters; Windows reserved names; at most 40 characters", () => {
  assert.equal(VL.sanitizeName("  Ahmad  Voice-1_a "), "Ahmad Voice-1_a");
  assert.equal(VL.sanitizeName("../../etc/passwd"), "etcpasswd");
  assert.equal(VL.sanitizeName("C:\\Users\\x"), "CUsersx");
  assert.equal(VL.sanitizeName("صوت الشيخ"), "صوت الشيخ");
  assert.equal(VL.sanitizeName("con"), "con_");
  assert.equal(VL.sanitizeName("a".repeat(60)).length, 40);
  assert.equal(VL.sanitizeName("***"), "");
});
await test("save → list → find; the recording is copied, with a note; an existing voice is never replaced unless asked", () => {
  assert.deepEqual(VL.listVoices(vdir), []);
  const r = VL.saveVoice({ dir: vdir, name: "Sheikh One", from: wav, seconds: 3.04, note: "from a lesson", now: new Date("2026-11-30T00:00:00Z") });
  assert.equal(r.name, "Sheikh One");
  assert.ok(fs.existsSync(path.join(vdir, "Sheikh One", "reference.wav")));
  const list = VL.listVoices(vdir);
  assert.deepEqual(list.map((v) => [v.name, v.seconds, v.note, v.createdAt]), [["Sheikh One", 3, "from a lesson", "2026-11-30T00:00:00.000Z"]]);
  assert.equal(VL.voiceFile(vdir, "Sheikh One"), path.join(vdir, "Sheikh One", "reference.wav"));
  assert.equal(VL.voiceFile(vdir, "nobody"), null);
  assert.equal(VL.voiceFile(vdir, "../Sheikh One"), null, "a name with path characters is not a voice");
  assert.throws(() => VL.saveVoice({ dir: vdir, name: "Sheikh One", from: wav }), (e) => e.code === "VOICE_EXISTS");
  assert.throws(() => VL.saveVoice({ dir: vdir, name: "???", from: wav }), (e) => e.code === "VOICE_NAME");
  assert.throws(() => VL.saveVoice({ dir: vdir, name: "Other", from: path.join(tmp, "missing.wav") }), (e) => e.code === "VOICE_SOURCE");
  VL.saveVoice({ dir: vdir, name: "Sheikh One", from: wav, replace: true });
  assert.equal(VL.listVoices(vdir).length, 1);
});
await test("a folder without a reference is not listed; deleting removes only a voice this module made", () => {
  fs.mkdirSync(path.join(vdir, "just a folder"), { recursive: true });
  fs.mkdirSync(path.join(vdir, "mine"), { recursive: true });
  fs.writeFileSync(path.join(vdir, "mine", "reference.wav"), "x"); // no voice.json: not made by this module
  assert.deepEqual(VL.listVoices(vdir).map((v) => v.name), ["mine", "Sheikh One"].sort((a, b) => a.localeCompare(b)));
  assert.equal(VL.removeVoice(vdir, "just a folder"), false);
  assert.equal(VL.removeVoice(vdir, "mine"), false, "no voice.json → not deleted");
  assert.equal(VL.removeVoice(vdir, "../voices"), false);
  assert.ok(fs.existsSync(path.join(vdir, "mine", "reference.wav")) && fs.existsSync(path.join(vdir, "just a folder")));
  assert.equal(VL.removeVoice(vdir, "Sheikh One"), true);
  assert.ok(!fs.existsSync(path.join(vdir, "Sheikh One")));
});
await test("referencePath: own file → saved voice → cut from the video; a missing saved voice falls back and says which", () => {
  VL.saveVoice({ dir: vdir, name: "Voice A", from: wav });
  const work = path.join(tmp, "work");
  const own = VC.referencePath({ voiceRefFile: wav, voiceProfile: "Voice A" }, work, vdir);
  assert.deepEqual([own.own, own.profile, own.file], [true, "", path.resolve(wav)], "the user's own file wins over a saved voice");
  const prof = VC.referencePath({ voiceRefFile: "", voiceProfile: "Voice A" }, work, vdir);
  assert.deepEqual([prof.own, prof.profile, prof.file], [true, "Voice A", path.join(vdir, "Voice A", "reference.wav")]);
  const missing = VC.referencePath({ voiceRefFile: "", voiceProfile: "Gone" }, work, vdir);
  assert.deepEqual([missing.own, missing.missingProfile, missing.file], [false, "Gone", path.join(work, "voice_ref.wav")]);
  const none = VC.referencePath({}, work, vdir);
  assert.deepEqual([none.own, none.profile, none.file], [false, "", path.join(work, "voice_ref.wav")]);
  assert.equal(VC.referencePath({ voiceProfile: "Voice A" }, work).missingProfile, "Voice A", "without a library folder nothing can be found (old callers)");
});
await test("the same saved voice gives the same fingerprint, so converted sentences are reused; another voice marks them outdated", () => {
  VL.saveVoice({ dir: vdir, name: "Voice B", from: wav, replace: true });
  const a = VC.fingerprint({ sourceFile: wav, refFile: VL.voiceFile(vdir, "Voice A") });
  const a2 = VC.fingerprint({ sourceFile: wav, refFile: VL.voiceFile(vdir, "Voice A") });
  assert.equal(a, a2);
  const other = path.join(tmp, "other.wav");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...sine(500, 3), "-ar", "24000", "-ac", "1", other]);
  VL.saveVoice({ dir: vdir, name: "Voice B", from: other, replace: true });
  assert.notEqual(VC.fingerprint({ sourceFile: wav, refFile: VL.voiceFile(vdir, "Voice B") }), a);
});

console.log(`\n${passed} tests passed`);
