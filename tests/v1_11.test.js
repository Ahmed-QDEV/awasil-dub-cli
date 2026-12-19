// v1.5.4: the encrypted storage of API keys and private text settings (vault.js, secretStore.js, keys.js, settings.js) and the map of the automatic mode (autopilotCore.planMap).
// The Windows account protection (DPAPI) is exercised through an injected stand-in: the real PowerShell call cannot run on this system.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "awasil-v111-"));
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "home", "shared.json");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "tool", "settings.json");
fs.mkdirSync(path.join(tmp, "home"), { recursive: true }); fs.mkdirSync(path.join(tmp, "tool"), { recursive: true });
for (const k of ["ELEVENLABS_API_KEY", "FISH_API_KEY", "FISH_AUDIO_API_KEY", "AZURE_SPEECH_KEY", "ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "DEEPSEEK_API_KEY", "KIMI_API_KEY", "MOONSHOT_API_KEY", "SYNC_API_KEY", "HEYGEN_API_KEY"]) delete process.env[k];

const V = await import("../src/utils/vault.js");
const SS = await import("../src/utils/secretStore.js");
const K = await import("../src/api/keys.js");
const ST = await import("../src/settings.js");
const PROTO = await import("../src/agent/protocol.js");
const AC = await import("../src/workflow/autopilotCore.js");
const UP = await import("../src/utils/updatePlan.js");
const UN = await import("../src/pipeline/uninstall.js");
const { default: config } = await import("../src/config.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const fresh = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d; };
const slurp = (dir) => fs.readdirSync(dir).map((n) => fs.readFileSync(path.join(dir, n), "utf8")).join("\n");

console.log("vault.js — the cipher");
await test("seal/open round-trips any JSON; the sealed text shows nothing of the content; every seal uses a new nonce", () => {
  const key = Buffer.alloc(32, 7); const v = { keys: { claude: "sk-ant-SECRET-123" }, n: [1, 2, { a: "ü" }] };
  const a = V.seal(v, key); const b = V.seal(v, key);
  assert.deepEqual(V.open(a, key), v); assert.notEqual(a.nonce, b.nonce); assert.notEqual(a.data, b.data);
  assert.equal(a.alg, "aes-256-gcm"); assert.ok(!JSON.stringify(a).includes("SECRET"));
  assert.throws(() => V.seal(v, Buffer.alloc(16)), /32 bytes/);
});
await test("a changed byte, another key, another format or junk is refused (never half-read)", () => {
  const key = Buffer.alloc(32, 7); const s = V.seal({ x: "secret" }, key);
  const bad = (f) => assert.throws(() => V.open(f, key), (e) => e instanceof V.VaultError && e.code === "UNREADABLE");
  bad({ ...s, data: Buffer.from(Buffer.from(s.data, "base64").map((x, i) => (i === 0 ? x ^ 1 : x))).toString("base64") });
  bad({ ...s, tag: Buffer.alloc(16).toString("base64") }); bad({ ...s, nonce: Buffer.alloc(12).toString("base64") }); bad({ ...s, format: 2 }); bad(null); bad("x"); bad({});
  assert.throws(() => V.open(s, Buffer.alloc(32, 8)), /could not be opened/);
});

console.log("vault.js — where the data key is kept");
await test("without Windows the key is a separate file readable by its owner only; the same key comes back after a restart", () => {
  V.forgetDataKeys();
  const keyFile = path.join(fresh("k1"), "key");
  const a = V.loadDataKey({ keyFile, platform: "linux" });
  assert.equal(a.key.length, 32); assert.equal(a.method, "key-file"); assert.equal(a.warning, null);
  if (process.platform !== "win32") assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
  V.forgetDataKeys();
  assert.ok(V.loadDataKey({ keyFile, platform: "linux" }).key.equals(a.key));
});
await test("Windows: the key is wrapped by the account (DPAPI) — only the wrapped form is stored, the script names CurrentUser scope and an entropy, the key travels in the environment, not on the command line", () => {
  V.forgetDataKeys();
  const keyFile = path.join(fresh("k2"), "key"); const seen = [];
  const run = (script, b64) => { seen.push({ script, b64 }); const buf = Buffer.from(b64, "base64"); return Buffer.from(buf.map((x) => x ^ 0x5a)).toString("base64"); }; // a reversible stand-in for DPAPI
  const providers = { dpapi: V.dpapiProvider(run) };
  const a = V.loadDataKey({ keyFile, platform: "win32", providers });
  assert.equal(a.method, "windows-account");
  const rec = JSON.parse(fs.readFileSync(keyFile, "utf8"));
  assert.equal(rec.kdf, "dpapi"); assert.notEqual(rec.blob, a.key.toString("base64")); assert.ok(!fs.readFileSync(keyFile, "utf8").includes(a.key.toString("base64")), "the key itself is not in the file");
  assert.match(seen[0].script, /ProtectedData\]::Protect/); assert.match(seen[0].script, /CurrentUser/); assert.match(seen[0].script, /AWASIL_ENT/); assert.ok(!seen[0].script.includes(a.key.toString("base64")));
  V.forgetDataKeys();
  assert.ok(V.loadDataKey({ keyFile, platform: "win32", providers }).key.equals(a.key));
  assert.match(seen.at(-1).script, /ProtectedData\]::Unprotect/);
});
await test("Windows without PowerShell: a key file with a plain warning; a record made by another Windows account or on another system is refused, not replaced", () => {
  V.forgetDataKeys();
  const k3 = path.join(fresh("k3"), "key");
  const broken = { dpapi: { kdf: "dpapi", protect() { throw new Error("no powershell"); }, unprotect() { throw new Error("no powershell"); } } };
  const a = V.loadDataKey({ keyFile: k3, platform: "win32", providers: broken });
  assert.equal(a.method, "key-file"); assert.match(a.warning, /Windows account protection could not be used/);
  const k4 = path.join(fresh("k4"), "key"); V.forgetDataKeys();
  V.loadDataKey({ keyFile: k4, platform: "win32", providers: { dpapi: V.dpapiProvider((s, b) => b) } });
  V.forgetDataKeys();
  assert.throws(() => V.loadDataKey({ keyFile: k4, platform: "win32", providers: { dpapi: broken.dpapi } }), (e) => e.code === "FOREIGN_KEY" && /another Windows account/.test(e.message));
  V.forgetDataKeys();
  assert.throws(() => V.loadDataKey({ keyFile: k4, platform: "linux" }), (e) => e.code === "FOREIGN_KEY");
  fs.writeFileSync(path.join(fresh("k5"), "key"), "{"); V.forgetDataKeys();
  assert.throws(() => V.loadDataKey({ keyFile: path.join(tmp, "k5", "key"), platform: "linux" }), (e) => e.code === "UNREADABLE");
});

console.log("vault.js — a store");
await test("write/read; nothing readable on disk; a changed file is noticed; a store that cannot be opened is moved aside, never overwritten", () => {
  V.forgetDataKeys();
  const d = fresh("s1"); const o = { file: path.join(d, "store"), keyFile: path.join(d, "key"), platform: "linux", now: () => 1234 };
  const s = V.openStore(o);
  assert.deepEqual(s.read(), {}); assert.equal(s.exists(), false);
  s.write({ keys: { a: "PLAIN-SECRET-VALUE" } });
  assert.deepEqual(s.read(), { keys: { a: "PLAIN-SECRET-VALUE" } }); assert.ok(!fs.readFileSync(o.file, "utf8").includes("PLAIN-SECRET")); assert.equal(s.method(), "key-file");
  // another process wrote a new value: the next read sees it
  const other = V.openStore(o); other.write({ keys: { a: "second" } }); assert.equal(s.read().keys.a, "second");
  // damaged
  fs.writeFileSync(o.file, "garbage");
  assert.throws(() => V.openStore(o).read(), (e) => e.code === "UNREADABLE");
  V.openStore(o).write({ keys: { b: "fresh" } });
  assert.equal(fs.readFileSync(`${o.file}.unreadable-1234`, "utf8"), "garbage", "the unreadable file is kept under a new name");
  assert.equal(V.openStore(o).read().keys.b, "fresh");
  // the key was replaced (another computer / account): the old store is not readable and is kept aside
  V.forgetDataKeys(); fs.rmSync(o.key ?? o.keyFile);
  assert.throws(() => V.openStore(o).read(), (e) => e.code === "UNREADABLE");
});

console.log("keys.js — API keys are only ever stored encrypted");
await test("a key is saved encrypted and read back; no file of the folder holds it as readable text; the environment wins; bad keys are refused", () => {
  const home = path.dirname(process.env.AWASIL_SETTINGS_PATH);
  K.setKey("elevenlabs", "xi-PLAINTEXT-KEY-9876");
  assert.equal(K.getKey("elevenlabs"), "xi-PLAINTEXT-KEY-9876"); assert.equal(K.hasKey("elevenlabs"), true); assert.equal(K.hasKey("heygen"), false);
  assert.ok(!slurp(home).includes("PLAINTEXT-KEY-9876")); assert.ok(fs.existsSync(path.join(home, ".awasil-cli-vault")));
  process.env.ELEVENLABS_API_KEY = "env-key-12345678"; assert.equal(K.getKey("elevenlabs"), "env-key-12345678"); delete process.env.ELEVENLABS_API_KEY;
  assert.throws(() => K.setKey("azure", "short"), /valid API key/); assert.throws(() => K.setKey("nobody", "long-enough-key"), /Unknown provider/);
  assert.equal(K.protectionNote(), "encrypted");
});
await test("keys an older version saved as readable text are moved into the encrypted store, read back, and only then removed from the old file (the rest of that file stays)", () => {
  const home = fresh("m1"); const keep = process.env.AWASIL_SETTINGS_PATH; SS.resetStores(); V.forgetDataKeys();
  process.env.AWASIL_SETTINGS_PATH = path.join(home, "shared.json");
  fs.writeFileSync(process.env.AWASIL_SETTINGS_PATH, JSON.stringify({ r2: { accountId: "keep-me" }, apiKeys: { claude: "claude-OLD-key-1234", deepseek: "deepseek-OLD-key-1234" } }));
  assert.equal(K.getKey("claude"), "claude-OLD-key-1234");
  const f = JSON.parse(fs.readFileSync(process.env.AWASIL_SETTINGS_PATH, "utf8"));
  assert.deepEqual(f, { r2: { accountId: "keep-me" } }); assert.ok(!slurp(home).includes("OLD-key-1234"));
  assert.equal(K.getKey("deepseek"), "deepseek-OLD-key-1234");
  process.env.AWASIL_SETTINGS_PATH = keep; SS.resetStores(); V.forgetDataKeys();
});
await test("if the store cannot be opened the readable copy is NOT removed and keeps working (a key is never lost to a failed move)", () => {
  const home = fresh("m2"); const keep = process.env.AWASIL_SETTINGS_PATH; SS.resetStores(); V.forgetDataKeys();
  process.env.AWASIL_SETTINGS_PATH = path.join(home, "shared.json");
  fs.writeFileSync(path.join(home, ".awasil-cli-vault"), "damaged store");
  fs.writeFileSync(process.env.AWASIL_SETTINGS_PATH, JSON.stringify({ apiKeys: { kimi: "kimi-OLD-key-123456" } }));
  assert.equal(K.getKey("kimi"), "kimi-OLD-key-123456");
  assert.equal(JSON.parse(fs.readFileSync(process.env.AWASIL_SETTINGS_PATH, "utf8")).apiKeys.kimi, "kimi-OLD-key-123456");
  process.env.AWASIL_SETTINGS_PATH = keep; SS.resetStores(); V.forgetDataKeys();
});

console.log("settings.js — private text settings");
await test("every text default is classified exactly once: private (typed or pasted by the person) or plain (a value from a fixed list, a pinned commit)", () => {
  const strings = Object.entries(config.defaults).filter(([, v]) => typeof v === "string").map(([k]) => k).sort();
  const both = ST.PRIVATE_TEXT.filter((k) => ST.PLAIN_TEXT.includes(k));
  assert.deepEqual(both, [], "in both lists");
  assert.deepEqual(strings.filter((k) => !ST.PRIVATE_TEXT.includes(k) && !ST.PLAIN_TEXT.includes(k)), [], "a text setting that nobody classified");
  assert.deepEqual([...ST.PRIVATE_TEXT, ...ST.PLAIN_TEXT].filter((k) => !strings.includes(k)), [], "a classified name that is not a text setting");
});
await test("private text goes encrypted next to settings.json and never into it; the rest stays in settings.json; getSettings sees everything", () => {
  const tool = path.dirname(process.env.DUB_SETTINGS_PATH);
  ST.saveSettings({ elevenlabsVoiceId: "VOICE-ID-PRIVATE-1", azureRegion: "uaenorth", fishReferenceId: "REF-PRIVATE-2", ttsRate: "+10%", targetLang: "ar" });
  const s = ST.getSettings();
  assert.deepEqual([s.elevenlabsVoiceId, s.azureRegion, s.fishReferenceId, s.ttsRate, s.targetLang], ["VOICE-ID-PRIVATE-1", "uaenorth", "REF-PRIVATE-2", "+10%", "ar"]);
  const file = JSON.parse(fs.readFileSync(process.env.DUB_SETTINGS_PATH, "utf8"));
  for (const k of ST.PRIVATE_TEXT) assert.equal(k in file, false, `${k} in settings.json`);
  assert.equal(file.ttsRate, "+10%"); assert.equal(file.targetLang, "ar");
  assert.ok(!slurp(tool).includes("PRIVATE-1") && !slurp(tool).includes("PRIVATE-2") && !slurp(tool).includes("uaenorth"));
  assert.ok(fs.existsSync(path.join(tool, "settings.vault")));
  ST.saveSettings({ azureRegion: "" }); // back to the default: no longer stored
  assert.equal(ST.getSettings().azureRegion, ""); assert.equal(ST.getSettings().elevenlabsVoiceId, "VOICE-ID-PRIVATE-1", "the others are kept");
});
await test("values an older version saved as readable text in settings.json are moved (checked by reading them back) and removed from the file; other settings are untouched; a value that is already stored encrypted wins", () => {
  const keep = process.env.DUB_SETTINGS_PATH;
  fs.writeFileSync(keep, JSON.stringify({ settingsVersion: 6, fishLocalDir: "D:\\\\fish\\\\OLD-READABLE-DIR", seedVcDir: "C:\\\\tools\\\\seedvc", elevenlabsVoiceId: "OLDER-READABLE-VOICE", ttsRate: "+5%", vocabulary: config.defaults.vocabulary }));
  const s = ST.getSettings();
  assert.equal(s.fishLocalDir, "D:\\\\fish\\\\OLD-READABLE-DIR"); assert.equal(s.seedVcDir, "C:\\\\tools\\\\seedvc"); assert.equal(s.ttsRate, "+5%");
  assert.equal(s.elevenlabsVoiceId, "VOICE-ID-PRIVATE-1", "the value already kept encrypted is the newer one");
  const raw = fs.readFileSync(keep, "utf8"); const file = JSON.parse(raw);
  assert.deepEqual(Object.keys(file).sort(), ["settingsVersion", "ttsRate"].sort()); assert.ok(!raw.includes("OLD-READABLE") && !raw.includes("OLDER-READABLE") && !raw.includes("seedvc"));
  const again = ST.getSettings();
  assert.equal(again.fishLocalDir, "D:\\\\fish\\\\OLD-READABLE-DIR", "and it is still there the next time"); assert.equal(again.elevenlabsVoiceId, "VOICE-ID-PRIVATE-1");
});
await test("redactSettings hides the private values (for files an assistant can read); the agent's archived tasks hide them too", () => {
  const r = ST.redactSettings({ ...config.defaults, elevenlabsVoiceId: "SECRET-ID", azureRegion: "", ttsRate: "+1%" });
  assert.equal(r.elevenlabsVoiceId, "(set — kept encrypted)"); assert.equal(r.azureRegion, ""); assert.equal(r.ttsRate, "+1%"); assert.equal(r.vocabulary, config.defaults.vocabulary, "a default is not a secret");
  const t = PROTO.redactTask({ action: "set-settings", settings: { fishReferenceId: "REF-SECRET", ttsRate: "+2%" } });
  assert.deepEqual(t.settings, { fishReferenceId: "********", ttsRate: "+2%" });
  assert.equal(PROTO.redactTask({ action: "set-key", provider: "claude", value: "x" }).value, "********");
});
await test("updates never touch the encrypted values, and 'erase everything' lists them with the keys", () => {
  assert.equal(UP.isProtected("settings.vault"), true); assert.equal(UP.isProtected("settings.json"), true);
  const d = fresh("un1"); const root = path.join(d, "home", "u", "tools", "awasil-dub-cli");
  fs.mkdirSync(path.join(root, "src"), { recursive: true }); fs.writeFileSync(path.join(root, "src/config.js"), "x"); fs.writeFileSync(path.join(root, "package.json"), '{"name":"awasil-dub-cli"}');
  const home = path.join(d, "home", "u"); const keys = path.join(home, ".awasil-cli-settings.json");
  for (const f of [keys, `${home}/.awasil-cli-vault`, `${home}/.awasil-cli-vault-key`]) fs.writeFileSync(f, "{}");
  const plan = UN.planUninstall({}, { root, env: { AWASIL_SETTINGS_PATH: keys, XDG_DATA_HOME: path.join(home, ".local", "share") }, platform: "linux", home });
  const paths = plan.items.map((i) => i.path);
  assert.ok(paths.includes(`${home}/.awasil-cli-vault`) && paths.includes(`${home}/.awasil-cli-vault-key`), JSON.stringify(paths));
});

console.log("autopilotCore.planMap — the map before the last question");
const mapOf = (o) => AC.planMap({ fileName: "lesson.mp4", from: "English", to: "Arabic", translate: { label: "Claude", api: true }, voice: { label: "ElevenLabs · Eleven v3", api: true }, lipsync: null, ...o });
await test("every step in order with a short label; a key next to each online step and only there; a legend; no lip-sync line when none is planned", () => {
  const lines = mapOf({});
  assert.equal(lines[0], "THE PLAN — lesson.mp4  (English → Arabic)");
  const steps = lines.filter((l) => l.startsWith("  ●"));
  assert.deepEqual(steps.map((l) => l.replace(/^  ● (\d) (\S+).*/, "$1 $2")), ["1 Transcribe", "2 Review", "3 Translate", "4 Voice", "5 Dub"]);
  assert.deepEqual(steps.map((l) => l.includes("🔑")), [false, false, true, true, false]);
  assert.match(steps[2], /Translate\s+🔑 Claude$/); assert.match(steps[3], /Voice\s+🔑 ElevenLabs · Eleven v3$/); assert.match(steps[0], /this computer/);
  assert.equal(lines.filter((l) => l.startsWith("  │")).length, 4); assert.ok(lines.includes("  ▼")); assert.ok(lines.some((l) => /^  ■ Result/.test(l)));
  assert.match(lines.at(-1), /🔑 = sent to an online service/); assert.ok(!lines.some((l) => /Lip-sync/.test(l)));
});
await test("local choices carry no key; a lip-sync service is a key step, Wav2Lip is not", () => {
  const local = mapOf({ translate: { label: "Ollama (local, free)", api: false }, voice: { label: "Fish Audio · s2.1-pro-free", api: false }, lipsync: { label: "Wav2Lip", api: false } });
  assert.equal(local.filter((l) => l.startsWith("  ●") && l.includes("🔑")).length, 0); assert.ok(local.some((l) => /6 Lip-sync\s+Wav2Lip · this computer/.test(l)));
  const svc = mapOf({ lipsync: { label: "sync.so", api: true } });
  assert.equal(svc.filter((l) => l.startsWith("  ●") && l.includes("🔑")).length, 3); assert.ok(svc.some((l) => /6 Lip-sync\s+🔑 sync\.so/.test(l)));
  assert.equal(mapOf({ from: undefined })[0], "THE PLAN — lesson.mp4");
});

await test("the screen prints the map as the very last thing before the final confirmation (nothing between them)", () => {
  const src = fs.readFileSync(new URL("../src/workflow/autopilot.js", import.meta.url), "utf8").split("\n");
  const at = src.findIndex((l) => /^\s*printMap\(file, plan, s, L\);/.test(l));
  assert.ok(at > 0, "printMap is called");
  assert.match(src[at + 1], /askConfirm\("Start\? It runs by itself/, "the confirmation is the very next statement");
  assert.ok(!src.slice(0, at).some((l) => /askConfirm\("Start\?/.test(l)), "and there is no earlier confirmation of the same kind");
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
