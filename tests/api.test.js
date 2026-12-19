// API layer tests with a mocked fetch (no network, no real keys).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-api-"));
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.DUB_RETRY_DELAY_MS = "1";
for (const k of ["ELEVENLABS_API_KEY", "FISH_API_KEY", "FISH_AUDIO_API_KEY", "AZURE_SPEECH_KEY", "ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "DEEPSEEK_API_KEY", "KIMI_API_KEY", "MOONSHOT_API_KEY"]) delete process.env[k];

const K = await import("../src/api/keys.js");
const { request } = await import("../src/api/http.js");
const { TTS_PROVIDERS, FISH_MODELS, FISH_CLOUD_PARAMS, ELEVEN_SEED, fishBody, checkFishReferenceId } = await import("../src/api/ttsProviders.js");
const VL = await import("../src/api/voiceLock.js");
const { generateTts, planTts } = await import("../src/api/ttsRun.js");
const { callAI } = await import("../src/api/aiProviders.js");
const { translateWithApi } = await import("../src/api/translateRun.js");
const { buildScript } = await import("../src/pipeline/promptBuilder.js");
const { buildTimeline } = await import("../src/pipeline/timeline.js");
const { default: config } = await import("../src/config.js");

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; }
}
const AUDIO = Buffer.alloc(4000, 7);
const audioRes = () => new Response(AUDIO, { status: 200, headers: { "content-type": "audio/mpeg" } });
const calls = [];
const mock = (handler) => { calls.length = 0; globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return handler(String(url), init, calls.length); }; };
const settings = { ...config.defaults, elevenlabsVoiceId: "VOICE1", azureRegion: "westeurope", fishReferenceId: "REF1" };

console.log("keys");
await test("setKey keeps the other settings in the shared file and never writes a key as readable text; env wins; bad keys rejected", () => {
  fs.writeFileSync(K.keysPath(), JSON.stringify({ r2: { accountId: "keep-me" }, apiKeys: { claude: "claude-key-12345" } }));
  K.setKey("elevenlabs", "el-key-12345678");
  const f = JSON.parse(fs.readFileSync(K.keysPath(), "utf8"));
  assert.equal(f.r2.accountId, "keep-me"); assert.equal(f.apiKeys, undefined, "an older readable copy is moved into the encrypted store and removed from the file");
  assert.equal(K.getKey("claude"), "claude-key-12345"); assert.equal(K.getKey("elevenlabs"), "el-key-12345678");
  for (const n of fs.readdirSync(path.dirname(K.keysPath()))) assert.ok(!fs.readFileSync(path.join(path.dirname(K.keysPath()), n), "utf8").includes("el-key-12345678"), `${n} holds the key as readable text`);
  process.env.ANTHROPIC_API_KEY = "env-key-123456789";
  assert.equal(K.getKey("claude"), "env-key-123456789");
  delete process.env.ANTHROPIC_API_KEY;
  assert.throws(() => K.setKey("fishaudio", "short"), /valid API key/);
  assert.equal(K.getKey("kimi"), null);
});
await test("OpenAI / ChatGPT is blocked everywhere", async () => {
  for (const v of ["openai", "gpt-4o", "gpt5", "https://api.openai.com/v1", "ChatGPT"]) assert.throws(() => K.assertNotOpenAi(v), K.BlockedProviderError);
  assert.throws(() => K.getKey("openai"), K.BlockedProviderError);
  assert.throws(() => K.setKey("openai", "sk-12345678"), K.BlockedProviderError);
  await assert.rejects(callAI("openai", "s", "u", settings), K.BlockedProviderError);
  await assert.rejects(callAI("claude", "s", "u", { ...settings, claudeModel: "gpt-4o" }), K.BlockedProviderError);
  await assert.rejects(callAI("ollama", "s", "u", { ...settings, ollamaUrl: "https://api.openai.com" }), K.BlockedProviderError);
});

console.log("http");
await test("429 then success is retried", async () => {
  mock((u, i, n) => (n < 3 ? new Response("slow down", { status: 429 }) : audioRes()));
  const r = await request("https://x.test", { headers: { "xi-api-key": "SECRET123" } });
  assert.equal(calls.length, 3); assert.equal(r.buffer.length, 4000);
});
await test("401 is fatal and not retried; 5xx gives up after retries", async () => {
  mock(() => new Response("bad key SECRET123", { status: 401 }));
  await assert.rejects(request("https://x.test", { label: "L", headers: { Authorization: "Bearer SECRET123" } }),
    (e) => e.code === "API_AUTH" && calls.length === 1 && !e.message.includes("SECRET123") && e.message.includes("***"));
  mock(() => new Response("boom", { status: 503 }));
  await assert.rejects(request("https://x.test", {}), (e) => e.code === "API_UNAVAILABLE" && calls.length === config.http.retries + 1);
});

console.log("voice providers (request shapes)");
await test("ElevenLabs: v3 model, voice in URL, xi-api-key", async () => {
  mock(() => audioRes());
  await TTS_PROVIDERS.elevenlabs.synth("سلام", settings, "KEY12345");
  const c = calls[0];
  assert.match(c.url, /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\/VOICE1\?output_format=mp3/);
  assert.equal(c.init.headers["xi-api-key"], "KEY12345");
  assert.deepEqual(JSON.parse(c.init.body), { text: "سلام", model_id: "eleven_v3", seed: ELEVEN_SEED }); // Batch v0.9.0: the same seed on every request
});
await test("Fish Audio: bearer, the FREE model s2.1-pro-free in the model header, mp3, the voice id and the pinned parameters", async () => {
  assert.equal(config.defaults.fishModel, "s2.1-pro-free");
  mock(() => audioRes());
  await TTS_PROVIDERS.fishaudio.synth("سلام", settings, "KEY12345");
  const c = calls[0];
  assert.equal(c.url, "https://api.fish.audio/v1/tts");
  assert.equal(c.init.headers.Authorization, "Bearer KEY12345"); assert.equal(c.init.headers.model, "s2.1-pro-free");
  assert.deepEqual(JSON.parse(c.init.body), { text: "سلام", format: "mp3", mp3_bitrate: 128, reference_id: "REF1", ...FISH_CLOUD_PARAMS });
  // a local server may run without a voice id: then none is sent (and no cloud-only parameter)
  await TTS_PROVIDERS.fishaudio.synth("x", { ...settings, fishBaseUrl: "http://127.0.0.1:8080", fishReferenceId: "" }, "");
  assert.deepEqual(JSON.parse(calls[1].init.body), { text: "x", format: "mp3", mp3_bitrate: 128 });
});
await test("Fish Audio: a model name the API does not document is refused BEFORE sending (the server would silently use the paid model)", async () => {
  mock(() => audioRes());
  await assert.rejects(TTS_PROVIDERS.fishaudio.synth("x", { ...settings, fishModel: "s2.1-pro-fre" }, "KEY12345"), (e) => e.code === "API_CONFIG" && /PAID/.test(e.message));
  assert.equal(calls.length, 0, "nothing may be sent");
  for (const ok of FISH_MODELS) await TTS_PROVIDERS.fishaudio.synth("x", { ...settings, fishModel: ok }, "KEY12345");
  assert.equal(calls.length, FISH_MODELS.length);
});
await test("Fish Audio on a local server: its own address, no key, no Authorization header, no model check", async () => {
  mock(() => audioRes());
  const local = { ...settings, fishBaseUrl: "http://127.0.0.1:8080/", fishModel: "whatever-the-local-server-calls-it" };
  assert.equal(TTS_PROVIDERS.fishaudio.keyOptional(local), true); assert.equal(TTS_PROVIDERS.fishaudio.keyOptional(settings), false);
  await TTS_PROVIDERS.fishaudio.synth("سلام", local, "");
  assert.equal(calls[0].url, "http://127.0.0.1:8080/v1/tts"); assert.ok(!("Authorization" in calls[0].init.headers));
});
await test("Azure: regional URL, key header, escaped SSML", async () => {
  mock(() => audioRes());
  await TTS_PROVIDERS.azure.synth("a < b & c", settings, "KEY12345");
  const c = calls[0];
  assert.equal(c.url, "https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1");
  assert.equal(c.init.headers["Ocp-Apim-Subscription-Key"], "KEY12345");
  assert.match(c.init.headers["X-Microsoft-OutputFormat"], /mp3/);
  assert.match(c.init.body, /xml:lang="ur-PK"/); assert.match(c.init.body, /ur-PK-AsadNeural/); assert.match(c.init.body, /a &lt; b &amp; c/);
});
await test("a JSON/error body with HTTP 200 is not accepted as audio", async () => {
  mock(() => new Response('{"detail":"quota"}', { status: 200, headers: { "content-type": "application/json" } }));
  await assert.rejects(TTS_PROVIDERS.elevenlabs.synth("x", settings, "KEY12345"), /not audio/);
});
await test("missing voice id / region are reported as config errors", async () => {
  await assert.rejects(TTS_PROVIDERS.elevenlabs.synth("x", { ...settings, elevenlabsVoiceId: "" }, "k"), (e) => e.code === "API_CONFIG");
  await assert.rejects(TTS_PROVIDERS.azure.synth("x", { ...settings, azureRegion: "" }, "k"), (e) => e.code === "API_CONFIG");
});

console.log("voice generation run");
const units = [{ lang: "en", start: 0, end: 4, text: "Look at the word" }, { lang: "ar", start: 4.2, end: 5.5, text: "x" }, { lang: "en", start: 5.7, end: 9, text: "which has a madd." }];
const pieces = buildTimeline(buildScript(units), new Map([["L001", "لفظ دیکھیں"], ["L002", "اس میں مد ہے۔"]]));
await test("plan counts pieces and characters; first-piece-only; resume skips existing", async () => {
  const dir = fs.mkdtempSync(path.join(tmp, "tts-"));
  let plan = planTts(pieces, dir);
  assert.equal(plan.pieces, 2); assert.equal(plan.characters, [...pieces[0].text].length + [...pieces[2].text].length);
  assert.equal(planTts(pieces, dir, { only: 1 }).pieces, 1);
  K.setKey("elevenlabs", "el-key-12345678");
  mock(() => audioRes());
  let r = await generateTts({ pieces, ttsDir: dir, providerId: "elevenlabs", settings, only: 1 });
  assert.equal(r.generated, 1); assert.ok(fs.existsSync(path.join(dir, "u0001.mp3"))); assert.ok(!fs.existsSync(path.join(dir, "u0002.mp3")));
  r = await generateTts({ pieces, ttsDir: dir, providerId: "elevenlabs", settings });
  assert.equal(r.requested, 1); assert.equal(calls.length, 2); // 1 + 1, the first was not redone
  assert.ok(fs.existsSync(path.join(dir, "u0002.mp3")));
  assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith(".part")));
});
await test("one failing piece is reported, others still done; a bad key aborts the run", async () => {
  const dir = fs.mkdtempSync(path.join(tmp, "tts-"));
  mock((u, init) => (JSON.parse(init.body).text.includes("مد") ? new Response("err", { status: 500 }) : audioRes()));
  const r = await generateTts({ pieces, ttsDir: dir, providerId: "elevenlabs", settings });
  assert.equal(r.generated, 1); assert.equal(r.failed.length, 1); assert.equal(r.failed[0].id, "u0002");
  const dir2 = fs.mkdtempSync(path.join(tmp, "tts-"));
  mock(() => new Response("no", { status: 401 }));
  await assert.rejects(generateTts({ pieces, ttsDir: dir2, providerId: "elevenlabs", settings }), (e) => e.code === "API_AUTH");
});

await test("the runner accepts a local Fish server without any saved key, while the cloud still needs one", async () => {
  mock(() => audioRes());
  const local = { ...settings, fishBaseUrl: "http://127.0.0.1:8080/", fishModel: "local" };
  const dir = fs.mkdtempSync(path.join(tmp, "tts-local-"));
  const r = await generateTts({ pieces, ttsDir: dir, providerId: "fishaudio", settings: local });
  assert.equal(r.generated, 2); assert.ok(fs.existsSync(path.join(dir, "u0001.mp3")));
  await assert.rejects(generateTts({ pieces, ttsDir: fs.mkdtempSync(path.join(tmp, "tts-nokey-")), providerId: "fishaudio", settings }), (e) => e.code === "API_AUTH");
});

console.log("one voice for every sentence (Batch v0.9.0)");
const twoPieces = () => buildTimeline(buildScript([{ lang: "en", start: 0, end: 4, text: "Look at the word" }, { lang: "ar", start: 4.2, end: 5.5, text: "x" }, { lang: "en", start: 5.7, end: 9, text: "which has a madd." }]), new Map([["L001", "لفظ دیکھیں"], ["L002", "اس میں مد ہے۔"]]));
const REF = "9a9cf47702da476aa4629e2506d4a857";
await test("every request of a run carries the SAME voice id, model header and parameters — and never an inline `references`", async () => {
  K.setKey("fishaudio", "fish-key-12345678");
  const many = buildTimeline(buildScript(Array.from({ length: 6 }, (_, i) => ({ lang: "en", start: i * 5, end: i * 5 + 4, text: `Sentence ${i}` }))), new Map(Array.from({ length: 6 }, (_, i) => [`L00${i + 1}`, `جملہ ${i}۔`])));
  mock(() => audioRes());
  const dir = fs.mkdtempSync(path.join(tmp, "tts-fish-"));
  const r = await generateTts({ pieces: many, ttsDir: dir, providerId: "fishaudio", settings: { ...settings, fishReferenceId: REF } });
  assert.equal(r.generated, 6); assert.equal(calls.length, 6);
  const bodies = calls.map((c) => JSON.parse(c.init.body));
  assert.ok(bodies.every((b) => b.reference_id === REF), "same reference_id in every request");
  assert.ok(bodies.every((b) => !("references" in b)), "no inline reference audio (it would create a throw-away voice per request)");
  const { text: _t, ...rest } = bodies[0];
  assert.ok(bodies.every((b) => { const { text, ...o } = b; return JSON.stringify(o) === JSON.stringify(rest); }), "identical parameters in every request");
  assert.equal(new Set(calls.map((c) => c.init.headers.model)).size, 1);
});
await test("the settings are read ONCE for the whole run: a change while it runs does not reach the sentences still to come", async () => {
  const live = { ...settings, fishReferenceId: REF };
  const dir = fs.mkdtempSync(path.join(tmp, "tts-snap-"));
  mock(() => { live.fishReferenceId = "CHANGED-DURING-THE-RUN"; return audioRes(); });
  await generateTts({ pieces: twoPieces(), ttsDir: dir, providerId: "fishaudio", settings: live, concurrency: 1 });
  assert.deepEqual(calls.map((c) => JSON.parse(c.init.body).reference_id), [REF, REF]);
});
await test("Fish cloud WITHOUT a voice id is refused before any request; a local server may go without", async () => {
  mock(() => audioRes());
  const dir = fs.mkdtempSync(path.join(tmp, "tts-noref-"));
  await assert.rejects(generateTts({ pieces: twoPieces(), ttsDir: dir, providerId: "fishaudio", settings: { ...settings, fishReferenceId: "" } }), (e) => e.code === "API_CONFIG" && /different voice/.test(e.message));
  await assert.rejects(generateTts({ pieces: twoPieces(), ttsDir: dir, providerId: "fishaudio", settings: { ...settings, fishReferenceId: "   " } }), (e) => e.code === "API_CONFIG");
  assert.equal(calls.length, 0, "no network call");
  const r = await generateTts({ pieces: twoPieces(), ttsDir: fs.mkdtempSync(path.join(tmp, "tts-localnoref-")), providerId: "fishaudio", settings: { ...settings, fishBaseUrl: "http://127.0.0.1:8080", fishReferenceId: "" } });
  assert.equal(r.generated, 2);
});
await test("the voice id check only warns (Fish documents no format): a normal id is quiet, a description warns, empty is refused", () => {
  assert.deepEqual(checkFishReferenceId(REF), { ok: true, warn: null });
  const w = checkFishReferenceId("صوت رجل هادئ");
  assert.equal(w.ok, true); assert.match(w.warn, /does not look like/);
  assert.equal(checkFishReferenceId("  ").ok, false);
  assert.ok(!("references" in fishBody("x", { ...settings, fishReferenceId: REF })));
});
await test("tts/_voice.json: written from what is sent; the same settings pass; another voice id, model or provider is caught — only when audio from the old voice exists", () => {
  const dir = fs.mkdtempSync(path.join(tmp, "tts-lock-"));
  const pcs = twoPieces();
  const s1 = { ...settings, fishReferenceId: REF };
  assert.equal(VL.checkVoiceLock({ ttsDir: dir, providerId: "fishaudio", settings: s1, pieces: pcs }).state, "new");
  VL.writeVoiceLock(dir, VL.voiceIdentity("fishaudio", s1));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "_voice.json"), "utf8"));
  assert.equal(saved.provider, "fishaudio"); assert.equal(saved.referenceId, REF); assert.equal(saved.model, "s2.1-pro-free"); assert.equal(saved.baseUrl, "https://api.fish.audio"); assert.equal(saved.format, "mp3"); assert.equal(saved.bitrate, 128); assert.ok(saved.createdAt);
  assert.equal(VL.checkVoiceLock({ ttsDir: dir, providerId: "fishaudio", settings: s1, pieces: pcs }).state, "same");
  // no audio yet from the old voice → nothing to protect
  assert.equal(VL.checkVoiceLock({ ttsDir: dir, providerId: "fishaudio", settings: { ...s1, fishReferenceId: "OTHER" }, pieces: pcs }).state, "new");
  fs.writeFileSync(path.join(dir, "u0001.mp3"), AUDIO);
  const a = VL.checkVoiceLock({ ttsDir: dir, providerId: "fishaudio", settings: { ...s1, fishReferenceId: "OTHER" }, pieces: pcs });
  assert.equal(a.state, "differs"); assert.ok(a.diffs.some((d) => /referenceId/.test(d)));
  assert.equal(VL.checkVoiceLock({ ttsDir: dir, providerId: "fishaudio", settings: { ...s1, fishModel: "s2-pro" }, pieces: pcs }).state, "differs");
  const c = VL.checkVoiceLock({ ttsDir: dir, providerId: "elevenlabs", settings: s1, pieces: pcs });
  assert.equal(c.state, "differs"); assert.ok(c.diffs.some((d) => /provider/.test(d)));
});
await test("going back restores the recorded settings; regenerating moves ALL old audio to _stale", () => {
  const dir = fs.mkdtempSync(path.join(tmp, "tts-back-"));
  const pcs = twoPieces();
  const s1 = { ...settings, fishReferenceId: REF, fishModel: "s2-pro" };
  VL.writeVoiceLock(dir, VL.voiceIdentity("fishaudio", s1));
  const r = VL.restoreVoice(JSON.parse(fs.readFileSync(path.join(dir, "_voice.json"), "utf8")));
  assert.equal(r.providerId, "fishaudio"); assert.equal(r.patch.fishReferenceId, REF); assert.equal(r.patch.fishModel, "s2-pro"); assert.equal(r.patch.ttsProvider, "fishaudio");
  fs.writeFileSync(path.join(dir, "u0001.mp3"), AUDIO); fs.writeFileSync(path.join(dir, "u0002.wav"), AUDIO);
  fs.mkdirSync(path.join(dir, "_stale")); fs.writeFileSync(path.join(dir, "_stale", "u0001.mp3"), "older");
  assert.deepEqual(VL.staleAllAudio(pcs, dir).sort(), ["u0001", "u0002"]);
  assert.ok(!fs.existsSync(path.join(dir, "u0001.mp3")) && !fs.existsSync(path.join(dir, "u0002.wav")));
  assert.equal(fs.readFileSync(path.join(dir, "_stale", "u0001.mp3")).length, 4000);
  assert.equal(VL.restoreVoice({ provider: "nobody" }), null);
});
await test("ElevenLabs and Azure record their own identity (voice + model / voice + region), without any secret", () => {
  const e = VL.voiceIdentity("elevenlabs", settings), z = VL.voiceIdentity("azure", settings);
  assert.equal(e.voiceId, "VOICE1"); assert.equal(e.model, "eleven_v3"); assert.equal(e.seed, ELEVEN_SEED);
  assert.equal(z.voice, "ur-PK-AsadNeural"); assert.equal(z.region, "westeurope");
  assert.ok(!JSON.stringify([e, z, VL.voiceIdentity("fishaudio", settings)]).match(/key/i));
});

console.log("translation providers");
await test("Claude request shape and reply parsing", async () => {
  K.setKey("claude", "claude-key-12345");
  mock(() => Response.json({ content: [{ type: "text", text: "[L001] ہاں" }], stop_reason: "end_turn" }));
  const r = await callAI("claude", "SYS", "USER", settings);
  const c = calls[0]; const b = JSON.parse(c.init.body);
  assert.equal(c.url, "https://api.anthropic.com/v1/messages");
  assert.equal(c.init.headers["x-api-key"], "claude-key-12345"); assert.equal(c.init.headers["anthropic-version"], "2023-06-01");
  assert.equal(b.model, "claude-sonnet-5-5"); assert.equal(b.system, "SYS"); assert.deepEqual(b.messages, [{ role: "user", content: "USER" }]);
  assert.deepEqual(r, { text: "[L001] ہاں", truncated: false });
});
await test("DeepSeek / Kimi / Ollama shapes", async () => {
  K.setKey("deepseek", "ds-key-123456"); K.setKey("kimi", "kimi-key-123456");
  mock(() => Response.json({ choices: [{ message: { content: "ok" }, finish_reason: "length" }] }));
  assert.deepEqual(await callAI("deepseek", "s", "u", settings), { text: "ok", truncated: true });
  assert.equal(calls[0].url, "https://api.deepseek.com/chat/completions");
  await callAI("kimi", "s", "u", settings); assert.equal(calls[1].url, "https://api.moonshot.cn/v1/chat/completions");
  mock(() => Response.json({ message: { content: "ok" }, done_reason: "stop" }));
  await callAI("ollama", "s", "u", settings); assert.equal(calls[0].url, "http://localhost:11434/api/chat");
});

console.log("automatic translation");
const scriptItems = buildScript([
  { lang: "en", start: 0, end: 4, text: "Look at the word" }, { lang: "ar", start: 4.2, end: 5.5, text: "الرحمن" }, { lang: "en", start: 5.7, end: 9, text: "which has a madd." },
  { lang: "en", start: 20, end: 24, text: "Now the next rule." }, { lang: "ar", start: 24.2, end: 25.5, text: "الله" },
]);
await test("only the lines that failed validation are re-asked; result is a valid reply file", async () => {
  const reqs = [];
  mock((u, init) => {
    reqs.push(JSON.parse(init.body).messages[0].content);
    // first answer: L002 is missing; second answer (retry of L002 only): correct
    const text = reqs.length === 1 ? "[L001] لفظ دیکھیں\n[L003] اگلا اصول" : "[L002] جس میں مد ہے۔";
    return Response.json({ content: [{ type: "text", text }], stop_reason: "end_turn" });
  });
  const r = await translateWithApi({ items: scriptItems, providerId: "claude", settings });
  assert.equal(reqs.length, 2);
  const second = reqs[1].split("=== SCRIPT ===")[1];
  assert.ok(/\[L002\]/.test(second) && !/\[L001\]/.test(second) && !/\[L003\]/.test(second));
  assert.match(second, />>> ARABIC RECITATION/); // context markers still travel with the retry
  assert.equal(r.accepted, 3); assert.deepEqual(r.failed, []);
  assert.equal(r.text, "[L001] لفظ دیکھیں\n[L002] جس میں مد ہے۔\n[L003] اگلا اصول\n");
});
await test("lines that never validate are reported after 3 attempts", async () => {
  mock(() => Response.json({ content: [{ type: "text", text: "[L001] ٹھیک ہے" }], stop_reason: "max_tokens" }));
  const r = await translateWithApi({ items: scriptItems, providerId: "claude", settings });
  assert.equal(calls.length, 3); assert.equal(r.accepted, 1); assert.ok(r.failed.some((f) => /L002/.test(f)) && r.failed.some((f) => /L003/.test(f)));
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
