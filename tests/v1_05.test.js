// v1.3.0: results are never replaced or deleted (safeNames.js, resultCache.js, lipsync.js), Wav2Lip in two stages with reuse, settings-aware redo (lipsyncTag.js),
// friendly error hints (friendlyErrors.js), live checks (ping.js, readiness.js), update check (updateCheck.js), automatic resume (stt.js, transcribe.js, jobs.js),
// the automatic mode (autopilotCore.js), the news mix style (natgeo.js), grouped settings with a red destroy entry (numberedMenuCore.js).
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { spawnSync } from "node:child_process";
import * as SN from "../src/pipeline/safeNames.js";
import * as RC from "../src/pipeline/resultCache.js";
import * as LT from "../src/pipeline/lipsyncTag.js";
import * as FE from "../src/utils/friendlyErrors.js";
import * as UC from "../src/utils/updateCheck.js";
import * as PG from "../src/api/ping.js";
import * as RD from "../src/pipeline/readiness.js";
import * as STT from "../src/pipeline/stt.js";
import * as TR from "../src/pipeline/transcribe.js";
import * as JB from "../src/jobs.js";
import * as LS from "../src/pipeline/lipsync.js";
import * as NG from "../src/pipeline/natgeo.js";
import * as M from "../src/utils/numberedMenuCore.js";
import * as AP from "../src/workflow/autopilotCore.js";
import * as WP from "../src/pipeline/wav2lipPatch.js";
import { describeDub } from "../src/pipeline/naming.js";
import { migrateSettings } from "../src/settings.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "v105-"));

console.log("safeNames.js — a result is never replaced");
await test("free names: the first is kept, the next ones get (2), (3); the lip-sync number comes from the files that exist", () => {
  const d = tmp();
  assert.equal(SN.freeName(d, "a.mp4"), "a.mp4");
  fs.writeFileSync(path.join(d, "a.mp4"), "x"); fs.writeFileSync(path.join(d, "a (2).mp4"), "x");
  assert.equal(SN.freeName(d, "a.mp4"), "a (3).mp4");
  fs.writeFileSync(path.join(d, "dub.mp3"), "x");
  assert.equal(SN.freeStem(d, "dub", [".mp3", ".mp4"]), "dub (2)");
  assert.equal(SN.latestLipVideo(d, "dub"), null);
  fs.writeFileSync(path.join(d, "dub_lipsync.mp4"), "x"); fs.writeFileSync(path.join(d, "dub_lipsync (3).mp4"), "x");
  assert.deepEqual(SN.latestLipVideo(d, "dub"), { name: "dub_lipsync (3).mp4", n: 3 });
  assert.equal(SN.nextLipName(d, "dub"), "dub_lipsync (2).mp4");
  assert.match(describeDub("dub_ur_api_eq_room_std_lipsync (2)"), /lip-sync \(2\)$/);
});

console.log("lipsync.js — exporting the clips again keeps every earlier result; a video is never written over another");
await test("exportSegments keeps done/ aside; composeLipsync refuses an existing output", async () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, "done"), { recursive: true });
  fs.writeFileSync(path.join(d, "done", "c001.mp4"), "finished result");
  fs.writeFileSync(path.join(d, "_jobs.json"), "{}");
  const src = read("src/pipeline/lipsync.js");
  assert.ok(!/fs\.rm\(outDir/.test(src), "the folder with the finished results is never removed");
  assert.ok(src.includes("archiveResults(outDir)"));
  const out = path.join(d, "final.mp4"); fs.writeFileSync(out, "existing video");
  await assert.rejects(() => LS.composeLipsync({ sourceVideo: "x", dubWav: "y", clips: [{ file: "z" }], video: {}, workDir: d, outPath: out }), (e) => e.code === "WOULD_OVERWRITE");
  assert.equal(fs.readFileSync(out, "utf8"), "existing video");
});

console.log("resultCache.js — the same inputs give the cached result, nothing is deleted");
await test("keys depend on the content; a stored result comes back atomically; a missing one is simply 'none'", async () => {
  const d = tmp(); const root2 = path.join(d, "_cache");
  const a = path.join(d, "a.bin"); fs.writeFileSync(a, "AAA");
  const k1 = RC.makeKey([await RC.digestFile(a), "high"]);
  assert.notEqual(k1, RC.makeKey([await RC.digestFile(a), "maximum"]));
  assert.equal(await RC.digestFile(path.join(d, "none")), "missing");
  fs.writeFileSync(a, "AAB");
  assert.notEqual(k1, RC.makeKey([await RC.digestFile(a), "high"]), "another content = another key");
  assert.equal(RC.restoreFinal({ root: root2, key: k1, name: "o.mp4", out: path.join(d, "o.mp4") }), false);
  fs.writeFileSync(path.join(d, "r.mp4"), "RESULT");
  assert.equal(RC.storeFinal({ root: root2, key: k1, name: "o.mp4", from: path.join(d, "r.mp4") }), true);
  assert.equal(RC.restoreFinal({ root: root2, key: k1, name: "o.mp4", out: path.join(d, "o.mp4") }), true);
  assert.equal(fs.readFileSync(path.join(d, "o.mp4"), "utf8"), "RESULT");
  assert.ok(fs.existsSync(RC.finalFile(root2, k1, "o.mp4")), "the cached copy stays");
});

console.log("lipsyncTag.js — what a video was made with decides whether 'again' repeats it");
await test("same settings = same tag; a changed setting is named; an unknown (older) video is never 'the same'", () => {
  const a = LT.wav2lipTag({ wav2lipEnhance: "high", wav2lipQuality: "high" });
  const b = LT.wav2lipTag({ wav2lipEnhance: "off", wav2lipQuality: "maximum" });
  assert.equal(LT.sameTag(a, a), true); assert.equal(LT.sameTag(a, b), false); assert.equal(LT.sameTag(undefined, a), false);
  assert.match(LT.describeTagChange(a, b), /face enhancement high → off.*picture quality high → maximum/);
  assert.deepEqual(LT.wav2lipTag({}), { engine: "wav2lip", enhance: "off", quality: "maximum" }, "defaults: no GFPGAN, highest quality");
  assert.equal(LT.sameTag(LT.latentSyncTag({ id: "v1.6" }), LT.serviceTag("syncso", "m")), false);
});

console.log("defaults — GFPGAN off, highest Wav2Lip quality; old saved defaults migrate once, explicit choices stay");
await test("settings migration to version 6", () => {
  assert.equal(WP.DEFAULT_QUALITY, "maximum");
  const m = migrateSettings({ settingsVersion: 5, wav2lipEnhance: "high", wav2lipQuality: "high" });
  assert.deepEqual([m.settings.wav2lipEnhance, m.settings.wav2lipQuality], ["off", "maximum"]);
  const k = migrateSettings({ settingsVersion: 5, wav2lipEnhance: "maximum", wav2lipQuality: "standard" });
  assert.deepEqual([k.settings.wav2lipEnhance, k.settings.wav2lipQuality], ["maximum", "standard"]);
});

console.log("friendlyErrors.js — a hint under the error");
await test("known errors get 'what is wrong / what to do'; unknown ones get nothing; every rule is reachable", () => {
  assert.equal(FE.hintFor("some totally unknown failure 12345"), null);
  assert.equal(FE.hintFor(""), null);
  const h = FE.hintLines("ENOSPC: no space left on device, write");
  assert.ok(h.length >= 2 && /What is wrong/.test(h[0]) && /What to do/.test(h[1]), h.join("|"));
  assert.ok(FE.HINT_IDS.length >= 8 && new Set(FE.HINT_IDS).size === FE.HINT_IDS.length);
});

console.log("updateCheck.js — compares versions, asks GitHub only when called, changes nothing");
await test("versions compare; the answer comes from the injected fetch; a failure says so", async () => {
  assert.deepEqual(UC.parseVersion("v1.3.0"), [1, 3, 0]); assert.equal(UC.parseVersion("x"), null);
  assert.equal(UC.compareVersions("1.3.0", "1.2.3"), 1); assert.equal(UC.compareVersions("1.2.3", "1.2.3"), 0); assert.equal(UC.compareVersions("1.2.0", "1.2.3"), -1);
  assert.equal(UC.describeUpdate("1.2.3", "1.3.0").state, "newer"); assert.equal(UC.describeUpdate("1.3.0", "1.3.0").state, "same"); assert.equal(UC.describeUpdate("1.4.0", "1.3.0").state, "ahead");
  const ok = await UC.checkForUpdate({ current: "1.2.3", fetchFn: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ tag_name: "v1.3.0", html_url: "https://x/y" }) }) });
  assert.equal(ok.state, "newer"); assert.equal(ok.latest, "1.3.0");
  const no = await UC.checkForUpdate({ current: "1.2.3", fetchFn: async () => { throw new Error("offline"); } });
  assert.equal(no.state, "unknown"); assert.match(no.text, /Could not reach GitHub/);
  assert.ok(!/checkForUpdate/.test(read("src/index.js").split("export async function main")[1].split("for (;;)")[0]), "no network call at start-up");
});

console.log("ping.js / readiness.js — live checks decide whether the automatic mode may run");
await test("a translation ping: ok / bad / missing key — from injected requests", async () => {
  const none = await PG.pingTranslate("deepseek", {}, { getKeyFn: () => "", request: async () => { throw new Error("must not be called"); } });
  assert.equal(none.status, "missing");
  const off = await PG.pingTranslate("ollama", { ollamaUrl: "http://x", ollamaModel: "m" }, { request: async () => { throw new Error("refused"); } });
  assert.equal(off.status, "bad");
  const need = await PG.pingTranslate("ollama", { ollamaUrl: "http://x", ollamaModel: "m" }, { request: async () => ({ text: JSON.stringify({ models: [{ name: "other:1b" }] }), json: { models: [{ name: "other:1b" }] } }) });
  assert.ok(["todo", "bad"].includes(need.status), need.status);
});
const okDeps = (over = {}) => ({
  ffmpeg: () => true, whisperFound: () => true, components: () => [{ id: "whisper-large-v3", installed: true }],
  hasKey: (k) => ["claude", "elevenlabs"].includes(k) || /deepseek|kimi|claude|eleven/.test(k),
  ping: { translate: async () => ({ status: "ok", text: "Claude: key works." }), tts: async () => ({ status: "ok", text: "ElevenLabs: key works." }), lipsync: async () => ({ status: "unverified", text: "x" }) },
  wav2lip: () => ({ ok: false }), gfpgan: () => ({ ok: false }), freeGb: () => 50, ...over,
});
await test("readiness: all ok → ready; an unverified voice, a bad key or a full disk → not ready; a missing Whisper model → downloaded first (todo)", async () => {
  const s = { whisperModel: "large-v3", detectModel: "large-v3", translateProvider: "claude", ttsProvider: "elevenlabs" };
  const a = await RD.collectReadiness(s, okDeps());
  assert.equal(a.ready, true); assert.equal(a.translate.id, "claude"); assert.equal(a.voice.id, "elevenlabs"); assert.equal(RD.readinessFinal(a).ok, true);
  const b = await RD.collectReadiness(s, okDeps({ ping: { translate: async () => ({ status: "ok", text: "t" }), tts: async () => ({ status: "unverified", text: "no free call", fix: "x" }), lipsync: async () => ({ status: "ok", text: "" }) } }));
  assert.equal(b.ready, false); assert.equal(b.voice, null); assert.match(RD.readinessFinal(b).text, /not ready/);
  const c = await RD.collectReadiness(s, okDeps({ freeGb: () => 0.5 })); assert.equal(c.ready, false);
  const d = await RD.collectReadiness(s, okDeps({ components: () => [{ id: "whisper-large-v3", installed: false }] }));
  assert.equal(d.ready, true); assert.ok(d.rows.some((r) => r.status === "todo" && r.auto?.kind === "whisper"));
  assert.ok(RD.rowLines({ status: "bad", text: "T", fix: "F" }).join("|").includes("→ F"));
});

console.log("stt.js / transcribe.js / jobs.js — an interrupted transcription continues by itself");
await test("finished chunks are recognised (a half-written file is not finished); the fingerprint changes with the settings; the same file finds its job", () => {
  const files = { "c1.json": JSON.stringify({ segments: [{ start: 0, end: 1, text: "hi" }], language: "en" }), "c2.json": "{ cut off" };
  const r = STT.splitFinished("/x", ["c1.wav", "c2.wav", "c3.wav"], { readFile: (p) => { const f = files[path.basename(p)]; if (!f) throw new Error("none"); return f; } });
  assert.deepEqual([...r.done.keys()], ["c1"]); assert.deepEqual(r.todo, ["c2.wav", "c3.wav"]);
  const base = { sourcePath: "/v.mp4", chunks: [{ start: 0, end: 5 }], settings: { whisperModel: "m", detectModel: "m" }, L: { dub: "en", ignore: "ar" }, stat: () => ({ size: 10, mtimeMs: 5 }) };
  const f1 = TR.resumeFingerprint(base);
  assert.equal(f1, TR.resumeFingerprint(base));
  assert.notEqual(f1, TR.resumeFingerprint({ ...base, settings: { whisperModel: "other", detectModel: "m" } }));
  assert.notEqual(f1, TR.resumeFingerprint({ ...base, stat: () => ({ size: 11, mtimeMs: 5 }) }));
  const jobs = [{ id: "a", status: "dubbed", sourcePath: path.resolve("/v.mp4") }, { id: "b", status: "created", sourcePath: path.resolve("/v.mp4") }];
  assert.equal(JB.findResumableJob("/v.mp4", jobs).id, "b"); assert.equal(JB.findResumableJob("/other.mp4", jobs), null);
});

console.log("natgeo.js — the news style: the original is pushed almost to silence");
await test("news is a style of its own, much deeper than National Geographic, and uses the same broadcast loudness", () => {
  assert.ok(Object.hasOwn(NG.MIX_STYLES, "news")); assert.equal(NG.normaliseMixStyle("news"), "news"); assert.equal(NG.normaliseMixStyle("zzz"), "standard");
  assert.equal(NG.isUnderlayStyle("news"), true); assert.equal(NG.isUnderlayStyle("natgeo"), true); assert.equal(NG.isUnderlayStyle("standard"), false);
  const n = NG.natgeoOptions({}, "news"); const g = NG.natgeoOptions({}, "natgeo");
  assert.ok(n.backgroundLu >= 25 && n.backgroundLu > g.backgroundLu && n.maxDuckDb > g.maxDuckDb);
  assert.deepEqual([g.backgroundLu, g.targetLufs, g.truePeakDb], [15, -24, -2], "National Geographic keeps its numbers");
  assert.equal(NG.duckDb({ originalLufs: -20, urduLufs: -24, backgroundLu: n.backgroundLu, maxDuckDb: n.maxDuckDb }), -32);
  assert.equal(NG.natgeoOptions({ newsBackgroundLu: 40 }, "news").backgroundLu, 40);
  assert.match(describeDub("dub_ur_api_news"), /News/i);
});

console.log("wav2lip_io.py + wav2lip_stage2.py — stage 2 rebuilds stage 1's picture from the saved face crops (real python, cv2 and ffmpeg)");
const havePy = (() => { const r = spawnSync("python3", ["-c", "import cv2, numpy"], { encoding: "utf8" }); const f = spawnSync("ffmpeg", ["-version"]); return !r.error && r.status === 0 && !f.error; })();
if (!havePy) console.log("  - skipped (needs python3 with cv2 + numpy and ffmpeg)");
else await test("without enhancement stage 2 gives exactly the picture stage 1 encoded, the audio is kept, and boxes.json is written last", () => {
  const d = tmp(); const s1 = path.join(d, "s1");
  fs.copyFileSync(WP.HELPER_SOURCE, path.join(d, "awasil_io.py")); fs.copyFileSync(path.join(root, "src/pipeline/wav2lip_stage2.py"), path.join(d, "awasil_stage2.py"));
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=0.8", "-f", "lavfi", "-i", "sine=f=440:d=0.8", "-shortest", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", path.join(d, "clip.mp4")]);
  spawnSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(d, "clip.mp4"), "-vn", path.join(d, "a.wav")]);
  const run = (code, env = {}) => spawnSync("python3", ["-I", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(d)})\n${code}`], { encoding: "utf8", env: { ...process.env, ...env } });
  const stage1 = run(`
import awasil_io as W
r = W.Reader(${JSON.stringify(path.join(d, "clip.mp4"))})
w = W.Writer(${JSON.stringify(path.join(d, "plain.mp4"))}, ${JSON.stringify(path.join(d, "a.wav"))}, ${JSON.stringify(path.join(d, "clip.mp4"))}, r.get(None), r.info["w"], r.info["h"])
while True:
    ok, f = r.read()
    if not ok: break
    y1, y2, x1, x2 = 40, 100, 50, 110
    mouth = 255 - f[y1:y2, x1:x2]
    f[y1:y2, x1:x2] = W.blend(f[y1:y2, x1:x2], mouth, (y1, y2, x1, x2))
    w.write(f)
w.release()
`, { AWASIL_STAGE1: s1 });
  assert.equal(stage1.status, 0, stage1.stderr);
  assert.ok(fs.existsSync(path.join(s1, "boxes.json")) && fs.existsSync(path.join(s1, "000000.png")));
  const stage2 = spawnSync("python3", ["-I", path.join(d, "awasil_stage2.py"), "--face", path.join(d, "clip.mp4"), "--audio", path.join(d, "a.wav"), "--outfile", path.join(d, "final.mp4"), "--stage1", s1], { encoding: "utf8" });
  assert.equal(stage2.status, 0, stage2.stderr);
  const cmp = run(`
import cv2, numpy as np
a = cv2.VideoCapture(${JSON.stringify(path.join(d, "plain.mp4"))}); b = cv2.VideoCapture(${JSON.stringify(path.join(d, "final.mp4"))})
n = 0; diff = 0.0
while True:
    ok1, f1 = a.read(); ok2, f2 = b.read()
    if ok1 != ok2: print("LENGTH DIFFERS"); break
    if not ok1: break
    diff += float(np.abs(f1.astype(int) - f2.astype(int)).mean()); n += 1
print(n, diff)
`);
  const [n, diff] = cmp.stdout.trim().split(" ").map(Number);
  assert.ok(n >= 15 && diff === 0, cmp.stdout + cmp.stderr);
  const pr = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", path.join(d, "final.mp4")], { encoding: "utf8" });
  assert.match(pr.stdout, /audio/);
});

console.log("numberedMenuCore.js — the destroy entry is red");
await test("a danger item is drawn red; settings are sorted by topic (since 1.5.5 headings in one open list); the main menu has the automatic mode FIFTH", () => {
  assert.equal(M.isDanger({ name: "x", value: "d", danger: true }), true); assert.equal(M.isDanger({ name: "x" }), false);
  const lines = M.menuLines({ message: "m", items: [{ name: "Back", value: "b" }, { name: "Destroy", value: "d", danger: true }], cursor: 0, style: { red: (t) => `<red>${t}</red>`, cursor: (t) => t, number: (t) => t, dim: (t) => t, bold: (t) => t } });
  assert.ok(lines.join("\n").includes("<red>"), lines.join("\n"));
  const idx = read("src/index.js");
  const layout = read("src/pipeline/settingsLayout.js");
  for (const g of ["Languages", "Online services", "Voice and dubbing style", "Transcription", "Lip-sync", "The tool"]) assert.ok(layout.includes(`heading: "${g}`), g);
  assert.match(idx, /value: "destroy", danger: true/);
  const main = idx.slice(idx.indexOf('"What do you want to do?"'));
  const order = ["Transcribe a video", "Review / edit", "I have the Urdu translation", "Video editing", "Do it all automatically", "Settings", "Quit"].map((t) => main.indexOf(t));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the automatic mode sits between Video editing and Settings");
  assert.ok(order.every((x) => x > 0));
});

console.log("autopilotCore.js — runs only when everything is ready, never confirms anything destructive, ends with ONE line");
const sayStub = () => { const log = []; return { log, info: (t) => log.push(["info", t]), ok: (t) => log.push(["ok", t]), warn: (t) => log.push(["warn", t]), plain: (t) => log.push(["plain", t]), final: (r) => log.push(["final", r]) }; };
const stubDeps = (res, over = {}) => {
  const calls = [];
  const job = { id: "j", status: "transcribed", dubBase: "dub_ur_api_std" };
  return { calls, deps: {
    getSettings: () => ({ whisperModel: "m" }), collect: async () => res, fetchModels: () => ({ ok: true, failed: [] }),
    step1: async (a) => { calls.push(["step1", a.file]); return job; },
    autoReview: async (j, a) => { calls.push(["review", a.providerId]); j.status = "reviewed"; return { ok: true, uncertain: 3, lines: 10 }; },
    step3: async (j, a) => { calls.push(["step3", a.voiceSource, a.providerId]); j.status = "dubbed"; },
    lipSync: async (j, p) => { calls.push(["lip", p.engine]); return { ok: true, file: "x_lipsync.mp4" }; },
    dubFile: (j) => `${j.dubBase}.mp4`, ...over } };
};
const readyRes = { rows: [{ id: "translate", group: "translate", status: "ok", text: "ok" }], translate: { id: "claude" }, voice: { id: "elevenlabs" }, lipsync: [{ engine: "wav2lip", label: "W" }], ready: true };
await test("a plan; problems; lip-sync choices", () => {
  const plan = AP.makePlan({ translateProvider: "claude", voiceProvider: "elevenlabs", lipsync: "wav2lip" });
  assert.deepEqual(AP.planProblems(plan, readyRes), []);
  assert.deepEqual(AP.planProblems(plan, { ...readyRes, voice: null, lipsync: [] }), ["the voice service is not ready", "Wav2Lip is not ready"]);
  assert.match(AP.describePlan(plan, { claude: "Claude" }), /translate with Claude.*Wav2Lip/); assert.match(AP.describePlan(null), /not set up/);
  assert.equal(AP.lipsyncChoices(readyRes).length, 2);
  assert.equal(AP.settingsForPlan({ a: 1 }, plan).ttsProvider, "elevenlabs");
});
await test("ready: runs step 1 → 2 → 3 → lip-sync with the verified services and ends with one ✔ line that counts the unreviewed lines", async () => {
  const say = sayStub(); const { calls, deps } = stubDeps(readyRes);
  const r = await AP.runPlan({ file: "/v.mp4", plan: AP.makePlan({ translateProvider: "claude", voiceProvider: "elevenlabs", lipsync: "wav2lip" }), say, deps });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [["step1", "/v.mp4"], ["review", "claude"], ["step3", "api", "elevenlabs"], ["lip", "wav2lip"]]);
  const finals = say.log.filter((l) => l[0] === "final"); assert.equal(finals.length, 1);
  assert.match(finals[0][1].text, /dub_ur_api_std\.mp4.*lip-sync.*3 line\(s\) marked/);
  assert.ok(say.log.some((l) => l[0] === "ok" && /Everything is ready/.test(l[1])));
});
await test("not ready: nothing runs, one ⚠ line says what to fix", async () => {
  const say = sayStub(); const { calls, deps } = stubDeps({ ...readyRes, voice: null, ready: false, rows: [{ id: "voice", group: "voice", status: "unverified", text: "no free call", fix: "use another" }] });
  const r = await AP.runPlan({ file: "/v.mp4", plan: AP.makePlan({ translateProvider: "claude", voiceProvider: "elevenlabs" }), say, deps });
  assert.equal(r.ok, false); assert.deepEqual(calls, []);
  assert.equal(say.log.filter((l) => l[0] === "final").length, 1); assert.match(say.log.at(-1)[1].text, /Not started/);
});
await test("a stage that fails stops the chain with its own ⚠ line; a failing model download stops before any work", async () => {
  let say = sayStub(); let t = stubDeps(readyRes, { autoReview: async () => ({ ok: false, reason: "the review file has 2 error(s)" }) });
  let r = await AP.runPlan({ file: "/v.mp4", plan: AP.makePlan({ translateProvider: "claude", voiceProvider: "elevenlabs" }), say, deps: t.deps });
  assert.equal(r.ok, false); assert.match(r.text, /step 2: the review file/); assert.deepEqual(t.calls, [["step1", "/v.mp4"]]);
  t = stubDeps(readyRes, { step3: async () => {} }); say = sayStub();
  r = await AP.runPlan({ file: "/v.mp4", plan: AP.makePlan({ translateProvider: "claude", voiceProvider: "elevenlabs" }), say, deps: t.deps });
  assert.match(r.text, /Stopped in step 3/);
  const todoRes = { ...readyRes, rows: [{ id: "model-x", group: "models", status: "todo", text: "Whisper model x is not downloaded yet.", auto: { kind: "whisper", model: "x" } }] };
  t = stubDeps(todoRes, { fetchModels: () => ({ ok: false, failed: ["whisper-x"] }) }); say = sayStub();
  r = await AP.runPlan({ file: "/v.mp4", plan: AP.makePlan({ translateProvider: "claude", voiceProvider: "elevenlabs" }), say, deps: t.deps });
  assert.equal(r.ok, false); assert.deepEqual(t.calls, []);
  const thrown = stubDeps(readyRes, { step1: async () => { throw new Error("boom"); } });
  assert.match((await AP.runPlan({ file: "/v.mp4", plan: AP.makePlan({ translateProvider: "claude", voiceProvider: "elevenlabs" }), say: sayStub(), deps: thrown.deps })).text, /boom/);
});
await test("local models: Whisper is downloaded by transcribing one second of silence, Ollama by pull; failures are reported, nothing is deleted outside the temporary folder", () => {
  const ran = [];
  const run = (cmd, args) => { ran.push([cmd, ...args]); return { status: 0 }; };
  const w = AP.downloadWhisperModel("large-v3", { run, resolve: () => ({ found: true, command: "whisper-ctranslate2", prefixArgs: [] }), ffmpegBin: "ffmpeg" });
  assert.equal(w.ok, true); assert.ok(ran[0].includes("anullsrc=r=16000:cl=mono")); assert.ok(ran[1].includes("--model") && ran[1].includes("large-v3"));
  assert.equal(AP.downloadWhisperModel("m", { run, resolve: () => ({ found: false }) }).ok, false);
  const say = sayStub();
  const res = { rows: [{ id: "whisper-x", status: "todo", text: "Whisper model \"x\" is not downloaded yet.", auto: { kind: "whisper", model: "x" } }, { id: "ollama-m", status: "todo", text: "Ollama model m is not downloaded yet.", auto: { kind: "ollama-pull", model: "m" } }] };
  const out = AP.fetchModels(res, { say, whisper: () => ({ ok: true }), run: (c, a) => { ran.push([c, ...a]); return { status: 1, stderr: "no network" }; } });
  assert.deepEqual(out, { ok: false, failed: ["ollama-m"] }); assert.ok(ran.some((r) => r[0] === "ollama" && r[1] === "pull"));
  const src = read("src/workflow/autopilot.js") + read("src/workflow/autopilotCore.js");
  assert.ok(!/askConfirm\([^)]*\)\s*\|\|\s*true|autoConfirm|--yes/.test(src), "no auto-confirm");
  assert.ok(!/fs\.rmSync\(|fs\.rm\(/.test(read("src/workflow/autopilot.js")), "the screen part never deletes anything");
});

console.log("stages.js — the lip-sync put-back is not a question; settings decide about redoing");
await test("no 'Put the lip-synced clips back' question; the redo asks only for the same settings; the automatic flows exist", () => {
  const st = read("src/workflow/stages.js");
  assert.doesNotMatch(st, /askConfirm\([^)]*Put the lip-synced clips back/); // the menu ENTRY stays; the confirmation question is gone
  assert.match(st, /Nothing was deleted: the earlier results were kept/);
  assert.match(st, /Do the lip-sync again from the start anyway\?/);
  for (const f of ["export async function lipSyncAuto", "export async function autoReview", "findResumableJob(file)"]) assert.ok(st.includes(f), f);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
