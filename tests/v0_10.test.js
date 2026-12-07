// v0.10.0 batch B — the Urdu in the speaker's voice (Seed-VC). Everything here uses a FAKE Seed-VC (tests/fake-seedvc): the real one needs a GPU,
// gigabytes of downloads and the maintainer's machine, so it is listed as "not tried" in the CHANGELOG.
//   voiceRef.js (the reference sample) · seedVcSetup.js (commands, checks) · voiceConvert.js (command, fingerprint, resume, _stale, failures)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v0_10-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");

const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
const inProj = (f) => import(pathToFileURL(path.join(proj, "src", f)).href);
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }

const { pickReference, referenceArgs, buildReference, scoreSpan } = await inProj("pipeline/voiceRef.js");
const { setupCommands, commandText, checkSeedVc, seedVcDirOf, SEEDVC_REPO } = await inProj("pipeline/seedVcSetup.js");
const vc = await inProj("pipeline/voiceConvert.js");
const { probeDuration } = await inProj("utils/ffmpeg.js");

// ---- synthetic frames: 50 ms levels. speech(a,b,db) = loud with a gap of 50 ms every 250 ms (the pauses between words); everything else = floor.
function frames(total, spans, floor = -62) {
  const out = [];
  for (let i = 0; i < total * 20; i++) {
    const t = i / 20;
    let db = floor;
    for (const s of spans) if (t >= s.a && t < s.b) db = (Math.round(t * 20) % 5 === 4 ? s.gap ?? -58 : s.db);
    out.push({ t, db });
  }
  return out;
}
const line = (start, end) => ({ kind: "line", start, end });
const keep = (start, end) => ({ kind: "keep", start, end });

console.log("voiceRef.js");
await test("picks the cleanest lines, ≤ 25 s, none near the Arabic, in time order", () => {
  const items = [line(0, 6), keep(6.5, 9), line(9, 12), line(20, 27), line(30, 36), line(40, 46), line(50, 56)];
  const f = frames(60, [
    { a: 0, b: 6, db: -22 },
    { a: 6.5, b: 9, db: -20 },
    { a: 9, b: 12, db: -21 },
    { a: 20, b: 27, db: -20 },            // clean
    { a: 28, b: 29.5, db: -48, gap: -48 }, // …and quiet room noise after it is fine
    { a: 30, b: 36, db: -24, gap: -30 },   // gaps barely quieter than speech: music / noise under it
    { a: 40, b: 46, db: -23 },             // clean
    { a: 50, b: 56, db: -21 },             // clean, the best
  ]);
  const r = pickReference(f, items);
  assert.ok(r.segments.length >= 2 && r.segments.length <= 3, JSON.stringify(r));
  assert.ok(r.total >= 15 && r.total <= 25, `total ${r.total}`);
  assert.equal(r.short, false);
  const sorted = [...r.segments].sort((a, b) => a.start - b.start);
  assert.deepEqual(r.segments, sorted);
  for (const s of r.segments) {
    assert.ok(!(s.start < 9.15 && s.end > 6.35), "touches the Arabic");
    assert.ok(!(s.start >= 30 && s.end <= 36.01), "the noisy line was picked");
  }
  assert.ok(r.segments.some((s) => s.start === 50), "the cleanest line is in");
});
await test("one very long clean line is trimmed to 25 s", () => {
  const r = pickReference(frames(50, [{ a: 0, b: 40, db: -20 }]), [line(0, 40)]);
  assert.equal(r.segments.length, 1);
  assert.equal(r.segments[0].end - r.segments[0].start, 25);
  assert.equal(r.total, 25);
});
await test("not enough clean speech: short flag, or nothing with a reason", () => {
  const few = pickReference(frames(20, [{ a: 0, b: 8, db: -20 }]), [line(0, 8)]);
  assert.equal(few.short, true);
  assert.equal(few.segments.length, 1);
  const none = pickReference(frames(20, [{ a: 0, b: 2, db: -20 }]), [line(0, 2)]); // 2 s only
  assert.deepEqual(none.segments, []);
  assert.match(none.reason, /only|no clean/);
  const arabic = pickReference(frames(20, [{ a: 0, b: 8, db: -20 }]), [line(0, 8), keep(8.1, 12)]);
  assert.deepEqual(arabic.segments, [], "a line right next to the Arabic is not used");
  assert.match(arabic.reason, /no clean/);
});
await test("speech whose pauses are digital silence (-100 dB, a noise-gated recording) is still clean speech, not 'no data'", () => {
  const r = pickReference(frames(30, [{ a: 0, b: 16, db: -22, gap: -100 }]), [line(0, 16)]);
  assert.equal(r.segments.length, 1);
  assert.equal(r.short, false);
});
await test("scoreSpan: too quiet or too short is unusable", () => {
  assert.equal(scoreSpan(frames(5, [{ a: 0, b: 4, db: -55 }]), 0, 4), null);
  assert.equal(scoreSpan(frames(5, [{ a: 0, b: 0.3, db: -20 }]), 0, 0.3), null);
});
await test("referenceArgs / buildReference: a real mono WAV of the right length, from a path with spaces and Arabic", async () => {
  const dir = path.join(tmp, "مجلد اختبار");
  fs.mkdirSync(dir, { recursive: true });
  const src = path.join(dir, "original audio.wav");
  ff(["-f", "lavfi", "-i", "sine=f=300:d=12", "-ac", "2", "-ar", "48000", src]);
  const segs = [{ start: 1, end: 4 }, { start: 6, end: 10 }];
  const args = referenceArgs(src, segs, "out.wav");
  assert.ok(args.includes(src) && args.filter((a) => a === src).length === 2);
  const out = path.join(dir, "voice_ref.wav");
  await buildReference(src, segs, out);
  const d = await probeDuration(out);
  assert.ok(Math.abs(d - (3 + 4 + 0.2)) < 0.15, `duration ${d}`);
  const info = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=channels,sample_rate", "-of", "csv=p=0", out], { encoding: "utf8" }).trim();
  assert.equal(info, "24000,1");
  await assert.rejects(() => buildReference(src, [], out), /no segments/);
});

console.log("seedVcSetup.js");
await test("setupCommands: clone → pinned checkout → pip, with the picked Python; no clone when the code is there", () => {
  const py = { cmd: "py", args: ["-3"] };
  const c = setupCommands({ dir: "D:\\my tools\\seed-vc", python: py, commit: "abcdef1234567890" });
  assert.deepEqual(c.map((x) => x.cmd), ["git", "git", "py"]);
  assert.deepEqual(c[0].args, ["clone", SEEDVC_REPO, "D:\\my tools\\seed-vc"]);
  assert.deepEqual(c[1].args, ["checkout", "abcdef1234567890"]);
  assert.deepEqual(c[2].args, ["-3", "-m", "pip", "install", "-r", "requirements-awasil.txt"]);
  assert.equal(c[2].cwd, "D:\\my tools\\seed-vc");
  assert.equal(setupCommands({ dir: "x", python: py, have: true }).length, 1);
  assert.match(commandText(c[0]), /git clone .* "D:\\my tools\\seed-vc"/);
  assert.ok(!/github\.com\/(?!Plachtaa)/.test(SEEDVC_REPO));
});
await test("seedVcDirOf: relative setting resolves inside the tool's folder", () => {
  assert.equal(path.basename(seedVcDirOf({ seedVcDir: "" })), "seed-vc");
  assert.equal(seedVcDirOf({ seedVcDir: path.resolve("/abs/x") }), path.resolve("/abs/x"));
});
await test("checkSeedVc: no Python / missing packages / missing inference.py are reported, never thrown", () => {
  const dir = path.join(tmp, "vcdir");
  fs.mkdirSync(dir, { recursive: true });
  const none = checkSeedVc({ dir, run: () => ({ status: 1, error: new Error("nope") }), candidates: [{ cmd: "python", args: [] }] });
  assert.equal(none.ok, false);
  assert.ok(none.problems.some((p) => /Python was not found/.test(p)) && none.problems.some((p) => /inference\.py/.test(p)));
  const noMods = checkSeedVc({ dir, candidates: [{ cmd: "py", args: [] }], run: (cmd, a) => (a.join(" ").includes("sys.executable") ? { status: 0, stdout: "C:\\Python\\python.exe\n" } : { status: 1, stdout: "" }) });
  assert.equal(noMods.ok, false);
  assert.ok(noMods.problems.some((p) => /missing in C:\\Python\\python\.exe: torch/.test(p)), noMods.problems.join("|"));
});
await test("checkSeedVc with the fake environment: ok, and the device comes from torch", () => {
  const stubs = path.join(here, "fake-seedvc", "pystubs");
  const old = process.env.PYTHONPATH;
  process.env.PYTHONPATH = stubs;
  try {
    process.env.FAKE_DEVICE = "cuda";
    const a = checkSeedVc({ dir: path.join(here, "fake-seedvc") });
    assert.equal(a.ok, true, a.problems.join("|"));
    assert.equal(a.device, "cuda");
    process.env.FAKE_DEVICE = "cpu";
    assert.equal(checkSeedVc({ dir: path.join(here, "fake-seedvc") }).device, "cpu");
  } finally {
    if (old === undefined) delete process.env.PYTHONPATH; else process.env.PYTHONPATH = old;
    delete process.env.FAKE_DEVICE;
  }
});

console.log("voiceConvert.js");
const py = { cmd: "python3", args: [] };
await test("buildCommand: an argument array (no shell); spaces and Arabic stay as they are; CPU turns fp16 off", () => {
  const c = vc.buildCommand({ python: { cmd: "py", args: ["-3"] }, dir: "C:\\أدوات\\seed vc", source: "C:\\عمل\\ملف 1.wav", ref: "C:\\عمل\\voice ref.wav", outDir: "C:\\out dir", device: "cuda" });
  assert.equal(c.cmd, "py");
  assert.equal(c.cwd, "C:\\أدوات\\seed vc");
  assert.deepEqual(c.args.slice(0, 2), ["-3", path.join("C:\\أدوات\\seed vc", "inference.py")]);
  const at = (k) => c.args[c.args.indexOf(k) + 1];
  assert.equal(at("--source"), "C:\\عمل\\ملف 1.wav");
  assert.equal(at("--target"), "C:\\عمل\\voice ref.wav");
  assert.equal(at("--output"), "C:\\out dir");
  assert.equal(at("--length-adjust"), "1.0");
  assert.equal(at("--inference-cfg-rate"), "0.7");
  assert.equal(at("--diffusion-steps"), "25");
  assert.ok(!c.args.includes("--fp16"));
  assert.deepEqual(vc.buildCommand({ python: py, dir: "d", source: "s", ref: "r", outDir: "o", device: "cpu" }).args.slice(-2), ["--fp16", "False"]);
});

// a working folder with 4 "Urdu sentences" + a reference, and a runner that calls the FAKE Seed-VC for real
const ttsDir = path.join(tmp, "job", "tts");
fs.mkdirSync(ttsDir, { recursive: true });
const ids = ["u0001", "u0002", "u0003", "u0004"];
ids.forEach((id, i) => ff(["-f", "lavfi", "-i", `sine=f=${200 + i * 50}:d=1.2`, "-c:a", "libmp3lame", path.join(ttsDir, `${id}.mp3`)]));
const refFile = path.join(tmp, "job", "work", "voice_ref.wav");
fs.mkdirSync(path.dirname(refFile), { recursive: true });
ff(["-f", "lavfi", "-i", "sine=f=330:d=3", refFile]);
const found = () => new Map(ids.map((id) => [id, path.join(ttsDir, `${id}.mp3`)]));
const fakeDir = path.join(here, "fake-seedvc");
const ctx = (extra = {}) => ({ python: py, dir: fakeDir, device: "cuda", refFile, params: vc.VC_PARAMS, ...extra });
const logFile = path.join(tmp, "vc-calls.log");
process.env.FAKE_VC_LOG = logFile;
const calls = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

await test("fingerprint: changes with the source audio, the reference and the settings — and only then", () => {
  const f1 = vc.fingerprint({ sourceFile: found().get("u0001"), refFile });
  assert.equal(f1, vc.fingerprint({ sourceFile: found().get("u0001"), refFile }));
  assert.notEqual(f1, vc.fingerprint({ sourceFile: found().get("u0002"), refFile }));
  assert.notEqual(f1, vc.fingerprint({ sourceFile: found().get("u0001"), refFile, params: { ...vc.VC_PARAMS, steps: 40 } }));
  const other = path.join(tmp, "other_ref.wav");
  ff(["-f", "lavfi", "-i", "sine=f=500:d=3", other]);
  assert.notEqual(f1, vc.fingerprint({ sourceFile: found().get("u0001"), refFile: other }));
});

await test("convertAll with the fake Seed-VC (really run): every sentence → tts/_vc/uXXXX.wav, originals untouched, manifest written", async () => {
  const before = ids.map((id) => fs.readFileSync(path.join(ttsDir, `${id}.mp3`)));
  const prog = [];
  const r = await vc.convertAll({ ids, found: found(), ttsDir, ctx: ctx(), onProgress: (p) => prog.push(p) });
  assert.deepEqual(r.converted, ids);
  assert.deepEqual(r.failed, []);
  for (const id of ids) assert.ok(await probeDuration(path.join(ttsDir, "_vc", `${id}.wav`)) > 1, id);
  ids.forEach((id, i) => assert.deepEqual(fs.readFileSync(path.join(ttsDir, `${id}.mp3`)), before[i], "the original changed"));
  const man = JSON.parse(fs.readFileSync(path.join(ttsDir, "_vc", "_manifest.json"), "utf8"));
  assert.deepEqual(Object.keys(man), ids);
  assert.equal(prog.filter((p) => p.starting).length, 4, "v1.0.0 (update): each sentence announces that it STARTED (the screen never looks frozen)");
  const ended = prog.filter((p) => !p.starting);
  assert.equal(ended.length, 4);
  assert.equal(ended[3].etaSec, 0);
  assert.ok(!fs.existsSync(path.join(ttsDir, "_vc", "_tmp", "u0001")), "the temporary folder is cleaned");
  const c = calls();
  assert.equal(c.length, 4);
  assert.equal(c[0].cwd, fs.realpathSync(fakeDir));
  assert.ok(c.every((x) => x.target_exists && x.source_exists));
  assert.ok(c[0].argv.includes("--length-adjust") && c[0].argv[c[0].argv.indexOf("--length-adjust") + 1] === "1.0");
});
await test("resume: valid results are skipped (Seed-VC not called again); applyConverted points at _vc", async () => {
  const n = calls().length;
  const r = await vc.convertAll({ ids, found: found(), ttsDir, ctx: ctx() });
  assert.deepEqual(r.skipped, ids);
  assert.equal(r.converted.length, 0);
  assert.equal(calls().length, n);
  const { files, used } = vc.applyConverted(found(), ttsDir, refFile);
  assert.deepEqual(used, ids);
  assert.equal(files.get("u0003"), path.join(ttsDir, "_vc", "u0003.wav"));
});
await test("a changed source goes to _stale and is converted again; a changed reference invalidates everything", async () => {
  ff(["-f", "lavfi", "-i", "sine=f=777:d=1.5", path.join(ttsDir, "u0002.mp3")]); // new audio for u0002
  const staled = vc.staleOutdated(found(), ttsDir, refFile);
  assert.deepEqual(staled, ["u0002"]);
  assert.ok(fs.existsSync(path.join(ttsDir, "_vc", "_stale", "u0002.wav")));
  assert.ok(!fs.existsSync(path.join(ttsDir, "_vc", "u0002.wav")));
  assert.equal(vc.applyConverted(found(), ttsDir, refFile).files.get("u0002"), path.join(ttsDir, "u0002.mp3"), "falls back to the original");
  const n = calls().length;
  const r = await vc.convertAll({ ids, found: found(), ttsDir, ctx: ctx() });
  assert.deepEqual(r.converted, ["u0002"]);
  assert.equal(calls().length, n + 1);
  // new reference file → nothing matches any more
  const other = path.join(tmp, "job", "work", "ref2.wav");
  ff(["-f", "lavfi", "-i", "sine=f=410:d=3", other]);
  assert.deepEqual(vc.applyConverted(found(), ttsDir, other).used, []);
  assert.deepEqual(vc.staleOutdated(found(), ttsDir, other).sort(), ids);
});
await test("one sentence failing: reported, the rest still converted, the failed one has no _vc file (the original is used)", async () => {
  fs.rmSync(path.join(ttsDir, "_vc"), { recursive: true, force: true });
  fs.rmSync(logFile, { force: true });
  process.env.FAKE_VC_FAIL_NTH = "2";
  try {
    const r = await vc.convertAll({ ids, found: found(), ttsDir, ctx: ctx() });
    assert.deepEqual(r.converted, ["u0001", "u0003", "u0004"]);
    assert.equal(r.failed.length, 1);
    assert.equal(r.failed[0].id, "u0002");
    assert.match(r.failed[0].error, /failed for u0002.*simulated failure/s);
    assert.equal(r.stopped, false);
    assert.equal(vc.applyConverted(found(), ttsDir, refFile).files.get("u0002"), path.join(ttsDir, "u0002.mp3"));
  } finally { delete process.env.FAKE_VC_FAIL_NTH; }
});
await test("three failures in a row with no success stop the run (Seed-VC is not working)", async () => {
  fs.rmSync(path.join(ttsDir, "_vc"), { recursive: true, force: true });
  fs.rmSync(logFile, { force: true });
  process.env.FAKE_VC_FAIL_NTH = "1,2,3,4";
  try {
    const r = await vc.convertAll({ ids, found: found(), ttsDir, ctx: ctx() });
    assert.equal(r.stopped, true);
    assert.equal(r.failed.length, 3);
    assert.equal(calls().length, 3, "the 4th sentence was not even tried");
  } finally { delete process.env.FAKE_VC_FAIL_NTH; }
});
await test("Python missing / not startable: a clean failure per sentence, not a crash", async () => {
  fs.rmSync(path.join(ttsDir, "_vc"), { recursive: true, force: true });
  const r = await vc.convertAll({ ids: ["u0001"], found: found(), ttsDir, ctx: ctx({ python: { cmd: "definitely-not-a-python-xyz", args: [] } }), maxFailRun: 1 });
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0].error, /could not be started|not found/i);
});
await test("Seed-VC exits 0 but writes nothing → VC_NO_OUTPUT (original kept)", async () => {
  fs.rmSync(path.join(ttsDir, "_vc"), { recursive: true, force: true });
  const run = async () => ({ code: 0, stdout: "", stderr: "" });
  const r = await vc.convertAll({ ids: ["u0001"], found: found(), ttsDir, ctx: ctx({ run }), maxFailRun: 1 });
  assert.match(r.failed[0].error, /wrote no audio/);
});
await test("discardConverted forgets a trial result; referencePath prefers the maintainer's own file", async () => {
  fs.rmSync(path.join(ttsDir, "_vc"), { recursive: true, force: true });
  await vc.convertAll({ ids: ["u0001"], found: found(), ttsDir, ctx: ctx() });
  vc.discardConverted(ttsDir, ["u0001"]);
  assert.ok(!fs.existsSync(path.join(ttsDir, "_vc", "u0001.wav")));
  assert.deepEqual(vc.readManifest(path.join(ttsDir, "_vc")), {});
  assert.deepEqual(vc.referencePath({ voiceRefFile: "" }, "W"), { file: path.join("W", "voice_ref.wav"), own: false, profile: "" }); // v0.13.0: + the saved-voice name
  assert.deepEqual(vc.referencePath({ voiceRefFile: "/my/ref.wav" }, "W"), { file: path.resolve("/my/ref.wav"), own: true, profile: "" });
});

console.log(`\n${passed} tests passed`);
