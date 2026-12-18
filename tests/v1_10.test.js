// v1.5.3: the language/voice catalog (voiceCatalog.js), the targets built from it (targets.js, Arabic), the live language lists (liveLanguages.js), and the text-to-voice pieces
// (pipeline/textVoice.js with real ffmpeg). The Settings screens and the menu flows are covered by smoke-target.test.js.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import * as C from "../src/pipeline/voiceCatalog.js";
import * as TG from "../src/pipeline/targets.js";
import * as LG from "../src/pipeline/languages.js";
import * as PB from "../src/pipeline/promptBuilder.js";
import * as NM from "../src/pipeline/naming.js";
import * as LL from "../src/api/liveLanguages.js";
import * as TV from "../src/pipeline/textVoice.js";
import config from "../src/config.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "awasil-v110-"));

console.log("voiceCatalog.js — the languages of each engine");
await test("every language code of every list is a known language (a name and a script), and the documented counts hold", () => {
  for (const m of C.API_MODELS) for (const c of m.langs || []) assert.ok(C.langKnown(c), `${m.model}: ${c}`);
  for (const c of Object.keys(C.AZURE_VOICE)) assert.ok(C.langKnown(c), `azure ${c}`);
  const n = (p, m) => C.languagesOf(p, m).count;
  assert.equal(n("elevenlabs", "eleven_v3"), 85); assert.equal(n("elevenlabs", "eleven_multilingual_v2"), 29); assert.equal(n("elevenlabs", "eleven_flash_v2_5"), 32);
  assert.equal(n("fishaudio", "s1"), 13); assert.equal(n("fishaudio", "s2.1-pro-free"), 83, "the provider's number is shown even though only part of the list is known");
  assert.equal(C.languagesOf("fishaudio", "s2.1-pro-free").complete, false); assert.equal(C.languagesOf("fishaudio", "s1").complete, true);
});
await test("Urdu is spoken by Eleven v3 (not by Multilingual v2 or Flash), by the Fish models and by Azure; Arabic by all of them", () => {
  assert.equal(C.supports("elevenlabs", "eleven_v3", "ur"), true);
  assert.equal(C.supports("elevenlabs", "eleven_multilingual_v2", "ur"), false);
  assert.equal(C.supports("elevenlabs", "eleven_flash_v2_5", "fa"), false);
  assert.deepEqual(C.modelsForLanguage("ur").map((m) => m.model), ["eleven_v3", "s2.1-pro-free", "s2.1-pro", "s2-pro", "neural"]);
  assert.equal(C.modelsForLanguage("ar").length, 8);
});
await test("a language that is missing from a PARTIAL list is 'not known' (null), never claimed (true) and never denied (false)", () => {
  assert.equal(C.supports("fishaudio", "s2.1-pro-free", "ceb"), null);
  assert.equal(C.supports("azure", "neural", "ceb"), null);
  assert.equal(C.supports("fishaudio", "s1", "ur"), false, "a complete list can deny");
  assert.equal(C.modelsForLanguage("ceb").map((m) => m.model).join(), "eleven_v3", "only the model that lists it is offered");
});
await test("the picker: the free local languages first (Urdu, the tested one, at the top), then every API language; a language can be in both; only API entries show a key", () => {
  const e = C.pickerEntries();
  assert.equal(e[0].code, "ur"); assert.equal(e[0].kind, "local"); assert.equal(e[0].tested, true);
  const firstApi = e.findIndex((x) => x.kind === "api");
  assert.ok(firstApi > 0 && e.slice(0, firstApi).every((x) => x.kind === "local") && e.slice(firstApi).every((x) => x.kind === "api"), "two groups, local first");
  assert.deepEqual(e.filter((x) => x.kind === "local").map((x) => x.code).sort(), [...C.LOCAL_LANGS].sort());
  for (const code of C.LOCAL_LANGS) assert.ok(e.some((x) => x.kind === "api" && x.code === code), `${code} is in the API group as well`);
  assert.ok(e.filter((x) => x.kind === "api").length >= 85);
  for (const x of e) assert.equal(C.entryLabel(x).includes("🔑"), x.kind === "api");
  assert.match(C.entryLabel(e[0]), /free, on this computer.*tested/); assert.match(C.entryLabel(e[0]), /^Urdu \[ur\]/);
  const names = e.filter((x) => x.kind === "api").map((x) => x.name); assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), "API languages by name");
});
await test("languageLines: the count, where the list comes from, and a warning when the list may be shorter than the real one", () => {
  const v3 = C.languageLines("elevenlabs", "eleven_v3");
  assert.match(v3[0], /ElevenLabs Eleven v3: 85 languages — documented list/); assert.match(v3[1], /\(\+45 more\)$/); assert.match(C.languageLines("elevenlabs", "eleven_v3", null, { max: 100 })[1], /Urdu/); assert.equal(v3.length, 2);
  const fish = C.languageLines("fishaudio", "s2.1-pro-free");
  assert.match(fish[0], /the provider says 83/); assert.ok(fish.some((l) => /may be shorter/.test(l)));
  const live = C.languageLines("elevenlabs", "eleven_v3", { codes: ["ur", "ar", "hi"] });
  assert.match(live[0], /3 languages — list asked from the service just now/); assert.equal(live.length, 2, "no 'may be shorter' warning for the service's own list");
  assert.match(C.languageLines("elevenlabs", "eleven_v3", null, { max: 5 })[1], /\(\+80 more\)/);
});
await test("parseElevenModels / parseAzureVoices read the service replies leniently", () => {
  const m = C.parseElevenModels([{ model_id: "eleven_v3", languages: [{ language_id: "en", name: "English" }, { language_id: "pt-BR" }, "UR", { language_id: "jw" }] }, { model_id: "x" }, null, { languages: [] }]);
  assert.deepEqual([...m.keys()], ["eleven_v3"]); assert.deepEqual(m.get("eleven_v3"), ["en", "pt", "ur", "jv"], "regions dropped, aliases mapped");
  assert.equal(C.parseElevenModels({ models: [{ model_id: "a", languages: [{ language_id: "ar" }] }] }).get("a")[0], "ar", "an object with `models` is accepted too");
  assert.equal(C.parseElevenModels("nonsense").size, 0);
  const a = C.parseAzureVoices([{ ShortName: "ar-SA-HamedNeural", Locale: "ar-SA" }, { ShortName: "ar-EG-SalmaNeural", Locale: "ar-EG" }, { ShortName: "ur-PK-AsadNeural", Locale: "ur-PK" }, {}, null]);
  assert.deepEqual(a.codes.sort(), ["ar", "ur"]); assert.deepEqual(a.voices.get("ar"), ["ar-SA-HamedNeural", "ar-EG-SalmaNeural"]);
  assert.deepEqual(C.parseAzureVoices("x").codes, []);
});
await test("languagesOf prefers the service's own list; an unknown model is empty", () => {
  const l = C.languagesOf("elevenlabs", "eleven_multilingual_v2", { codes: ["ur", "ur", "en"] });
  assert.deepEqual(l, { codes: ["ur", "en"], source: "live", complete: true, count: 2 });
  assert.equal(C.supports("elevenlabs", "eleven_multilingual_v2", "ur", l), true, "checked against the live list");
  assert.equal(C.languagesOf("elevenlabs", "nope").count, 0);
});

console.log("planTargetChange — what choosing an entry saves");
const base = { dubLang: "en", ignoreLang: "ar", targetLang: "ur", targetEngine: "local" };
await test("a local choice saves the language and the engine; Arabic as the target switches the 'ignore Arabic' setting OFF and says so", () => {
  const r = C.planTargetChange(base, { kind: "local", code: "fa" });
  assert.equal(r.ok, true); assert.equal(r.patch.targetLang, "fa"); assert.equal(r.patch.targetEngine, "local"); assert.equal(r.patch.ttsVoice, "fa-IR-FaridNeural"); assert.equal(r.patch.ignoreLang, undefined); assert.deepEqual(r.notices, []);
  const ar = C.planTargetChange(base, { kind: "local", code: "ar" });
  assert.equal(ar.patch.ignoreLang, "off"); assert.match(ar.notices[0], /Arabic was the language kept as recorded/);
  assert.equal(C.planTargetChange({ ...base, ignoreLang: "off" }, { kind: "local", code: "ar" }).patch.ignoreLang, undefined, "nothing to switch off");
});
await test("an API choice saves the provider and the model setting of that provider; the language must differ from the language to translate; an unknown model or language is refused", () => {
  const r = C.planTargetChange(base, { kind: "api", code: "hi", provider: "elevenlabs", model: "eleven_multilingual_v2" });
  assert.equal(r.ok, true); assert.deepEqual([r.patch.targetEngine, r.patch.ttsProvider, r.patch.elevenlabsModel, r.patch.azureVoice], ["api", "elevenlabs", "eleven_multilingual_v2", "hi-IN-MadhurNeural"]);
  const f = C.planTargetChange(base, { kind: "api", code: "ur", provider: "fishaudio", model: "s2.1-pro" });
  assert.equal(f.patch.fishModel, "s2.1-pro"); assert.equal(f.patch.elevenlabsModel, undefined);
  const az = C.planTargetChange(base, { kind: "api", code: "ar", provider: "azure", model: "neural" });
  assert.equal(az.patch.ttsProvider, "azure"); assert.equal(az.patch.azureVoice, "ar-SA-HamedNeural");
  assert.equal(C.planTargetChange(base, { kind: "local", code: "en" }).ok, false, "English is the language to translate");
  assert.match(C.planTargetChange(base, { kind: "local", code: "en" }).problem, /also the language to translate/);
  assert.equal(C.planTargetChange(base, { kind: "api", code: "ur", provider: "elevenlabs", model: "nope" }).ok, false);
  assert.equal(C.planTargetChange(base, { kind: "api", code: "ur" }).ok, false);
  assert.equal(C.planTargetChange(base, { kind: "local", code: "zz" }).ok, false);
  const partial = C.planTargetChange(base, { kind: "api", code: "ceb", provider: "azure", model: "neural" });
  assert.match(partial.notices[0], /not confirmed for Cebuano/);
});
await test("targetSummary says what is saved: the engine and, for an API, the provider and model", () => {
  assert.equal(C.targetSummary({ targetLang: "ur", targetEngine: "local" }), "Urdu [ur] — free local engine");
  assert.equal(C.targetSummary({ targetLang: "ar", targetEngine: "local" }), "Arabic [ar] — free local engine (not tested yet)");
  assert.equal(C.targetSummary({ targetLang: "hi", targetEngine: "api", ttsProvider: "elevenlabs", elevenlabsModel: "eleven_v3" }), "Hindi [hi] — 🔑 ElevenLabs · Eleven v3");
  assert.equal(C.targetSummary({ targetLang: "ar", targetEngine: "api", ttsProvider: "azure" }), "Arabic [ar] — 🔑 Azure Speech · Neural voices");
});

console.log("targets.js — Arabic and the languages that only the catalog knows");
await test("Arabic is a full target (script, edge voices, local model name, translation words); the other languages get a generated entry; Urdu stays the default for an unknown code", () => {
  const ar = TG.targetFor("ar");
  assert.equal(ar.name, "Arabic"); assert.equal(ar.script, "arabic"); assert.equal(ar.mms, "facebook/mms-tts-ara"); assert.equal(ar.edge[0], "ar-SA-HamedNeural"); assert.equal(ar.asr, "ar"); assert.equal(ar.latinOk, false);
  assert.ok(TG.targetCodes().includes("ar"));
  const hi = TG.targetFor("hi");
  assert.equal(hi.name, "Hindi"); assert.equal(hi.script, "devanagari"); assert.equal(hi.mms, null, "no free local model for it"); assert.deepEqual(hi.edge, ["hi-IN-MadhurNeural"]); assert.equal(hi.asr, "hi"); assert.equal(hi.spaced, true);
  assert.equal(TG.targetFor("zh").spaced, false); assert.equal(TG.targetFor("th").spaced, false);
  assert.equal(TG.targetFor("fil").asr, "tl", "Whisper's own code"); assert.equal(TG.targetFor("ceb").asr, null, "a language Whisper does not know listens in auto mode");
  assert.equal(TG.targetFor("de").latinOk, true); assert.equal(TG.targetFor("ru").latinOk, false);
  assert.equal(TG.targetFor("xx").code, "ur"); assert.equal(TG.targetFor("").code, "ur"); assert.equal(TG.genericTarget("xx"), null);
  assert.equal(TG.defaultVoice("ar"), "ar-SA-HamedNeural"); assert.equal(TG.defaultVoice("hi"), "hi-IN-MadhurNeural");
  assert.equal(TG.voiceFor("hi", "ur-PK-AsadNeural"), "hi-IN-MadhurNeural", "a saved voice of another language is not used");
  assert.equal(TG.voiceFor("ar", "ar-EG-SalmaNeural"), "ar-EG-SalmaNeural", "a saved voice of the same language is kept");
  assert.equal(TG.voiceFor("ceb", ""), "", "no known voice → empty, so a provider that needs one says so");
});
await test("the translation request is written for the chosen target: Arabic and Hindi fill every token (no ⟦…⟧ is left) and name the language", () => {
  const L = LG.resolveLangs("en", "off");
  for (const [code, word] of [["ar", "Arabic"], ["hi", "Hindi"], ["zh", "Mandarin Chinese"]]) {
    LG.setTarget(code);
    assert.equal(LG.TARGET.name, word);
    const txt = PB.instructionsFor(L);
    assert.ok(txt.includes(word), word); assert.doesNotMatch(txt, /⟦/);
  }
  LG.setTarget("ur"); assert.equal(LG.TARGET.code, "ur");
  assert.ok(PB.instructionsFor(null).includes("Urdu"));
});
await test("the written form check follows the target: Latin words are fine in English/German, warned about in Arabic", () => {
  const lines = [{ id: "L001" }];
  LG.setTarget("ar");
  const w = PB.parseTranslation("[L001] مرحبا hello", lines);
  assert.ok(w.byId.has("L001")); assert.ok(w.warnings.some((x) => /Latin word/.test(x)), JSON.stringify(w.warnings));
  LG.setTarget("de");
  assert.equal(PB.parseTranslation("[L001] Guten Morgen alle zusammen", lines).warnings.filter((x) => /Latin word/.test(x)).length, 0);
  LG.setTarget("ur");
});
await test("a dub of any catalog language gets a readable name", () => {
  LG.setTarget("ar"); assert.equal(NM.dubBaseName({ source: "api", style: "standard" }), "dub_ar_api_std"); assert.equal(NM.describeDub("dub_ar_api_std"), "Arabic dub · API voice · standard style");
  LG.setTarget("hi"); assert.equal(NM.describeDub(NM.dubBaseName({ source: "api", style: "natgeo" })), "Hindi dub · API voice · National Geographic style");
  LG.setTarget("ur"); assert.equal(NM.describeDub("dub_ur_local_std"), "Urdu dub · local Urdu model · standard style");
});
await test("the settings default to the free local engine and the saved language list is unchanged", () => {
  assert.equal(config.defaults.targetEngine, "local"); assert.equal(config.defaults.targetLang, "ur");
});

console.log("liveLanguages.js — asking the service");
await test("ElevenLabs: the model's languages from GET /v1/models, with the key only in the header; a missing model, a bad reply or no key is a readable error", async () => {
  const calls = [];
  const request = async (url, o) => { calls.push({ url, o }); return { text: () => JSON.stringify([{ model_id: "eleven_v3", languages: [{ language_id: "ur" }, { language_id: "ar" }] }]) }; };
  const r = await LL.liveLanguages({ provider: "elevenlabs", model: "eleven_v3", key: "xi-secret-key-123", request });
  assert.deepEqual(r.codes, ["ur", "ar"]); assert.equal(calls[0].url, "https://api.elevenlabs.io/v1/models"); assert.equal(calls[0].o.method, "GET"); assert.equal(calls[0].o.headers["xi-api-key"], "xi-secret-key-123"); assert.ok(!calls[0].url.includes("secret"));
  await assert.rejects(LL.liveLanguages({ provider: "elevenlabs", model: "eleven_v4", key: "k", request }), /does not list a model called eleven_v4/);
  await assert.rejects(LL.liveLanguages({ provider: "elevenlabs", model: "eleven_v3", request }), /No ElevenLabs key/);
  await assert.rejects(LL.liveLanguages({ provider: "elevenlabs", model: "eleven_v3", key: "k", request: async () => ({ text: () => "<html>" }) }), /could not be read/);
});
await test("Azure: the voices of the region give the languages and their voices; the region and the key are required; Fish Audio has no list to ask for (null)", async () => {
  const calls = [];
  const request = async (url, o) => { calls.push({ url, o }); return { text: () => JSON.stringify([{ ShortName: "ar-SA-HamedNeural", Locale: "ar-SA" }, { ShortName: "ur-PK-UzmaNeural", Locale: "ur-PK" }]) }; };
  const r = await LL.liveLanguages({ provider: "azure", model: "neural", key: "az-key-0123456789", region: "uaenorth", request });
  assert.deepEqual(r.codes.sort(), ["ar", "ur"]); assert.deepEqual(r.voices.get("ur"), ["ur-PK-UzmaNeural"]);
  assert.equal(calls[0].url, "https://uaenorth.tts.speech.microsoft.com/cognitiveservices/voices/list"); assert.equal(calls[0].o.headers["Ocp-Apim-Subscription-Key"], "az-key-0123456789");
  await assert.rejects(LL.liveLanguages({ provider: "azure", model: "neural", key: "k", request }), /No Azure Speech region/);
  await assert.rejects(LL.liveLanguages({ provider: "azure", model: "neural", region: "x", request }), /No Azure Speech key/);
  await assert.rejects(LL.liveLanguages({ provider: "azure", model: "neural", key: "k", region: "x", request: async () => ({ text: () => "[]" }) }), /returned no voices/);
  assert.equal(await LL.liveLanguages({ provider: "fishaudio", model: "s2.1-pro-free", key: "k", request }), null);
});

console.log("textVoice.js — a text becomes pieces and one audio file");
await test("splitText: paragraphs by blank lines, hard-wrapped lines joined, sentences packed up to the limit, Arabic and Urdu sentence marks understood", () => {
  const raw = "First sentence here. Second one follows.\nIt continues on a wrapped line!\n\nA new paragraph. Short.\n\n\nThird paragraph";
  const p = TV.splitText(raw, { maxChars: 60 });
  assert.deepEqual(p.map((x) => x.text), ["First sentence here. Second one follows.", "It continues on a wrapped line!", "A new paragraph. Short.", "Third paragraph"]);
  assert.deepEqual(p.map((x) => x.endOfParagraph), [false, true, true, true]);
  assert.deepEqual(p.map((x) => x.ttsId), ["u0001", "u0002", "u0003", "u0004"]); assert.ok(p.every((x) => x.type === "ur"));
  const one = TV.splitText("line one\nline two\nline three"); assert.deepEqual(one.map((x) => x.text), ["line one line two line three"], "no blank line and the lines do not end like sentences: one hard-wrapped paragraph");
  assert.deepEqual(TV.splitText("Item one.\nItem two.\nItem three.", { maxChars: 12 }).map((x) => x.text), ["Item one.", "Item two.", "Item three."], "lines that end like sentences: one paragraph each");
  assert.deepEqual(TV.splitText("مرحبا بكم. كيف حالكم؟ بخير شكرا۔ نعم", { maxChars: 20 }).map((x) => x.text), ["مرحبا بكم.", "كيف حالكم؟", "بخير شكرا۔ نعم"]);
  assert.deepEqual(TV.splitText("  \n\n "), []); assert.deepEqual(TV.splitText(undefined), []);
  assert.deepEqual(TV.splitText("\uFEFFHello.\r\nWorld.").map((x) => x.text), ["Hello.", "World."], "BOM and Windows line ends");
});
await test("splitText: a sentence longer than the limit is cut at commas, then at spaces — never inside a word, nothing lost", () => {
  const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ") + ".";
  const p = TV.splitText(long, { maxChars: 80 });
  assert.ok(p.length > 3 && p.every((x) => x.text.length <= 80));
  assert.equal(p.map((x) => x.text).join(" "), long);
  const commas = TV.splitText("alpha beta gamma, delta epsilon zeta, eta theta iota.", { maxChars: 30 });
  assert.deepEqual(commas.map((x) => x.text), ["alpha beta gamma,", "delta epsilon zeta,", "eta theta iota."]);
});
await test("toItems and gapsFor: one translation line per piece (ids the validator knows); pauses between pieces, longer after a paragraph, none at the end", () => {
  const p = TV.splitText("A one. B two.\n\nC three.", { maxChars: 8 });
  const it = TV.toItems(p); assert.deepEqual(it.map((x) => x.id), p.map((_, i) => `L${String(i + 1).padStart(3, "0")}`)); assert.ok(it.every((x) => x.kind === "line"));
  assert.deepEqual(TV.gapsFor(p, { between: 0.3, paragraph: 0.9 }), [0.3, 0.9, 0]);
  assert.deepEqual(TV.gapsFor([{ endOfParagraph: true }, { endOfParagraph: true }], { between: 0.5, paragraph: 0.2 }), [0.5, 0], "a paragraph pause is never shorter than the ordinary one");
});
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const dur = (f) => parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", f], { encoding: "utf8" }));
const run = async (args) => ff(args);
await test("joinAudio (real ffmpeg): the files are joined in order with the silences between them; the result is an MP3 of the expected length", async () => {
  const files = [0.5, 0.7, 0.4].map((d, i) => { const f = path.join(tmp, `p${i}.wav`); ff(["-f", "lavfi", "-i", `sine=f=${300 + i * 100}:d=${d}:sample_rate=22050`, f]); return f; });
  const out = path.join(tmp, "one.mp3");
  await TV.joinAudio(files, [0.3, 0.9, 0], out, path.join(tmp, "w1"), run);
  const d = dur(out); assert.ok(Math.abs(d - (0.5 + 0.7 + 0.4 + 0.3 + 0.9)) < 0.15, `duration ${d}`);
  assert.equal(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", out], { encoding: "utf8" }).trim(), "mp3");
});
await test("joinAudio: a long text (more files than one ffmpeg call takes) is joined in groups, and the temporary group files are removed", async () => {
  const f = path.join(tmp, "tick.wav"); ff(["-f", "lavfi", "-i", "sine=f=500:d=0.1:sample_rate=22050", f]);
  const files = Array.from({ length: 95 }, () => f); const gaps = files.map((_, i) => (i === files.length - 1 ? 0 : 0.05));
  const work = path.join(tmp, "w2"); const calls = [];
  const out = path.join(tmp, "long.mp3");
  await TV.joinAudio(files, gaps, out, work, async (a) => { calls.push(a); return ff(a); });
  assert.equal(calls.length, 4, "3 groups + the final join"); assert.ok(calls.every((a) => a.filter((x) => x === "-i").length <= 40));
  assert.ok(Math.abs(dur(out) - (95 * 0.1 + 94 * 0.05)) < 0.4, `duration ${dur(out)}`);
  assert.deepEqual(fs.readdirSync(work).filter((n) => n.endsWith(".wav")), []);
  await assert.rejects(TV.joinAudio([], [], out, work, run), /no audio/);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
void pathToFileURL; void here;
