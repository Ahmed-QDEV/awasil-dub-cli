// v1.0.0 — the tests of the whole release, each one where the behaviour lives (the menu flows are covered by the smoke tests):
//   A  commands in yellow · what is downloaded and how much room it takes · MeanVC2 (the second voice-copy engine)
//   B  the Arabic greeting fragments · hiding the ignored language's letters (any script) · cleaning the ANALYSIS copy · the clock · finishing (shutdown)
//   C  fitting the Urdu: the cap → the picture slowed → silence borrowed · never longer than the original · short lines merged by the AI
//   D  the National Geographic style (ducking, broadcast loudness) · job status labels · renamed job folders · lip-sync in the Video-editing menu · the order of the audio sources
// Uses real ffmpeg for the audio parts (synthetic signals) and a temporary copy of the project with stubbed chalk/inquirer for the modules that draw on the screen.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v1_00-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
globalThis.__LOG = [];
globalThis.__ANSWERS = [];

const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
const inProj = (f) => import(pathToFileURL(path.join(proj, "src", f)).href);

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exit(1); } }
const near = (a, b, tol = 1e-6, m = "") => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} ≠ ${b} (±${tol})`);

// ---------- synthetic audio helpers (real ffmpeg) ----------
const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
/** A 48 kHz stereo 16-bit sine. */
const tone = (file, { f = 440, d = 2, vol = 0.5 } = {}) => ff(["-f", "lavfi", "-i", `sine=f=${f}:d=${d}:sample_rate=48000`, "-af", `volume=${vol}`, "-ac", "2", "-c:a", "pcm_s16le", file]);
const meanVolume = (file, { from = 0, len = null, af = "" } = {}) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", ...(from ? ["-ss", String(from)] : []), ...(len ? ["-t", String(len)] : []), "-i", file, "-af", `${af ? `${af},` : ""}volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  const m = r.stderr.match(/mean_volume:\s*(-?[\d.]+|-inf)/);
  return m[1] === "-inf" ? -120 : parseFloat(m[1]);
};
const duration = (file) => parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));
const probe = (file, entries) => execFileSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "csv=p=0", file], { encoding: "utf8" }).trim();

const ur = (n, start, end) => ({ id: `p${n}`, type: "ur", ttsId: `u${String(n).padStart(4, "0")}`, lineId: `L${String(n).padStart(3, "0")}`, start, end, text: "x" });
const keep = (start, end) => ({ id: "k", type: "keep", lang: "ar", start, end });
const durs = (...xs) => new Map(xs.map((x, i) => [`u${String(i + 1).padStart(4, "0")}`, x]));
const SCHED = { cap: 1.5, guard: 0.06, minGap: 0.3, gapBetween: 0.3, gapBeforeKeep: 0.45, gapBeforeKeepMin: 0.15, gapAfterKeep: 0.3 };

const { getSettings } = await import("../src/settings.js");

// =====================================================================================================
console.log("A · yellow commands, downloads and disk space, MeanVC2");
const UI = await inProj("utils/ui.js");
await test("a command the person must type is yellow: command lines are recognised, ordinary sentences are not; say.cmd indents and prints every line", () => {
  for (const l of ["  pip install edge-tts", "  winget install -e --id Python.Python.3.10", '  Remove-Item -Recurse -Force "C:\\x"', '  rm -rf "/home/x"', "  .\\audiocpp_cli.exe --help", "  git clone https://x", "  cd models"]) assert.equal(UI.isCommandLine(l), true, l);
  for (const l of ["pip install edge-tts", "Run pip install it", "  Then press Enter", "", "  pipeline finished", "  Removed the file"]) assert.equal(UI.isCommandLine(l), false, l);
  assert.equal(UI.isCommandLine("  python3 -m venv env"), true);
  const out = [];
  const real = console.log;
  console.log = (...a) => out.push(a.join(" "));
  try { UI.say.cmd("pip install a\npip install b"); UI.say.plain("  pip install c"); } finally { console.log = real; }
  assert.deepEqual(out, ["  pip install a", "  pip install b", "  pip install c"]);
  assert.equal(UI.cmd("x"), "x"); // the (stubbed) colour keeps the text itself
});

const D = await import("../src/pipeline/downloads.js");
await test("sizes: fmtSize in decimal units; every estimate says it is one; nothing is invented for an unknown id", () => {
  assert.equal(D.fmtSize(3.1e9), "3.1 GB"); assert.equal(D.fmtSize(380e6), "380 MB"); assert.equal(D.fmtSize(12_000), "12 KB"); assert.equal(D.fmtSize(12e9), "12 GB"); assert.equal(D.fmtSize(-5), "0 B"); assert.equal(D.fmtSize("x"), "0 B");
  const t = D.sizeText("seedvc");
  assert.match(t, /about 5\.6 GB/); assert.match(t, /an estimate, not measured/); assert.match(t, /PyTorch/);
  assert.match(D.sizeText("meanvc2"), /about 0\.4 GB|about 400 MB/); assert.equal(D.sizeText("nothing"), "");
  for (const [id, e] of Object.entries(D.ESTIMATES)) assert.ok(e.bytes > 0 && e.source, `${id} has a size and says where it comes from`);
  assert.ok(!D.ESTIMATES["whisper-small"], "the models below medium are no longer offered");
});
await test("the removal command: PowerShell on Windows, rm elsewhere, only what is given, nothing when nothing is there", () => {
  assert.equal(D.removeCommand(["C:\\a b\\x", "C:\\y"], "win32"), 'Remove-Item -Recurse -Force "C:\\a b\\x", "C:\\y"');
  assert.equal(D.removeCommand(["/a b/x", "/y"], "linux"), 'rm -rf "/a b/x" "/y"');
  assert.equal(D.removeCommand([], "win32"), ""); assert.equal(D.removeCommand(["", null], "linux"), "");
  assert.equal(UI.isCommandLine(`  ${D.removeCommand(["/y"], "linux")}`), true, "and it is shown as a command (yellow)");
  assert.equal(UI.isCommandLine(`  ${D.removeCommand(["C:\\y"], "win32")}`), true);
});
await test("listComponents: not installed → an estimate, 'YOUR SETTINGS USE IT'; installed → measured on the disk with its removal command; totals and the gray lines add up", () => {
  const home = path.join(tmp, "home");
  const hub = path.join(home, ".cache", "huggingface", "hub");
  const s = { ...getSettings(), whisperModel: "large-v3", detectModel: "medium", voiceConvert: "on", voiceEngine: "meanvc2", meanvcDir: path.join(tmp, "mv"), seedvcDir: path.join(tmp, "sv"), fishLocalDir: path.join(tmp, "fish"), installedByTool: {} };
  const env = { HOME: home };
  let rows = D.listComponents(s, { env, platform: "linux", home });
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(rows.filter((r) => r.id.startsWith("whisper")).map((r) => r.id), ["whisper-large-v3", "whisper-medium"], "no small, no base, no tiny");
  assert.equal(byId["whisper-large-v3"].installed, false); assert.equal(byId["whisper-large-v3"].bytes, D.ESTIMATES["whisper-large-v3"].bytes);
  assert.equal(byId["whisper-large-v3"].needed, true); assert.equal(byId.meanvc2.needed, true); assert.equal(byId.seedvc.needed, false, "Seed-VC is not used while MeanVC2 is the engine");
  assert.match(D.rowLine(byId["whisper-large-v3"]), /^✖ .*not installed · to download ≈ 3\.1 GB \(estimate\) · YOUR SETTINGS USE IT$/);
  assert.equal(byId["whisper-large-v3"].remove, "", "nothing to remove when nothing is installed");
  // install "medium" by hand: a 2 MB file in the cache folder
  const mdir = path.join(hub, "models--Systran--faster-whisper-medium");
  fs.mkdirSync(mdir, { recursive: true }); fs.writeFileSync(path.join(mdir, "model.bin"), Buffer.alloc(2_000_000));
  rows = D.listComponents(s, { env, platform: "linux", home });
  const med = rows.find((r) => r.id === "whisper-medium");
  assert.equal(med.installed, true); assert.equal(med.measured, true); assert.equal(med.bytes, 2_000_000); assert.equal(med.remaining, 0);
  assert.equal(med.remove, `rm -rf "${mdir}"`); assert.match(D.rowLine(med), /^✔ .*installed · 2 MB on disk$/);
  const t = D.totals(rows);
  assert.equal(t.installedBytes, 2_000_000); assert.equal(t.installedCount, 1);
  assert.ok(t.neededRemaining >= D.ESTIMATES["whisper-large-v3"].bytes + D.ESTIMATES.meanvc2.bytes - 1);
  assert.ok(t.allRemaining > t.neededRemaining);
  const lines = D.totalsLines(t);
  assert.equal(lines.length, 3); assert.match(lines[0], /2 MB in 1 installed item/); assert.match(lines[1], /^Still to download for what your settings use: ≈ /); assert.match(D.totalsShort(t), /2 MB installed · ≈ .* not downloaded yet/);
  // an old "small" model on the disk is listed (so it can be removed), flagged as no longer used
  const sdir = path.join(hub, "models--Systran--faster-whisper-small");
  fs.mkdirSync(sdir, { recursive: true }); fs.writeFileSync(path.join(sdir, "model.bin"), Buffer.alloc(1000));
  const small = D.listComponents(s, { env, platform: "linux", home }).find((r) => r.id === "whisper-small");
  assert.ok(small && /no longer used/.test(small.label) && small.remove.includes("faster-whisper-small"));
  // a partly installed folder (MeanVC2: the folder exists, no program, no model) → "partly installed", still to download
  fs.mkdirSync(path.join(tmp, "mv"), { recursive: true }); fs.writeFileSync(path.join(tmp, "mv", "readme.txt"), "x");
  const part = D.listComponents(s, { env, platform: "linux", home }).find((r) => r.id === "meanvc2");
  assert.equal(part.installed, true); assert.equal(part.complete, false); assert.ok(part.remaining > 0);
  assert.match(D.rowLine(part), /^◐ .*partly installed/);
});

const MV = await import("../src/pipeline/meanVcSetup.js");
const mvSettings = (dir, extra = {}) => ({ ...getSettings(), meanvcDir: dir, meanvcExe: "", meanvcModel: "", meanvcBackend: "cpu", ...extra });
await test("MeanVC2: the Windows CPU package is picked from the release's own file list ('balance' first; never CUDA / Vulkan); other systems get no automatic package", () => {
  const assets = [
    { name: "audiocpp-windows-cuda.zip", browser_download_url: "u1", size: 5 }, { name: "audiocpp-windows-cpu-portable.zip", browser_download_url: "u2", size: 20 },
    { name: "audiocpp-windows-cpu-balance.zip", browser_download_url: "u3", size: "30" }, { name: "audiocpp-linux-cpu.tar.gz", browser_download_url: "u4", size: 9 },
  ];
  assert.deepEqual(MV.pickRunnerAsset(assets, "win32"), { name: "audiocpp-windows-cpu-balance.zip", url: "u3", size: 30 });
  assert.equal(MV.pickRunnerAsset(assets.slice(0, 1), "win32"), null); assert.equal(MV.pickRunnerAsset(assets, "linux"), null); assert.equal(MV.pickRunnerAsset(undefined, "win32"), null);
  assert.equal(MV.backendOf({ meanvcBackend: "vulkan" }), "vulkan"); assert.equal(MV.backendOf({ meanvcBackend: "weird" }), "cpu");
});
const fakeFetch = (routes) => async (url, opts = {}) => {
  const r = routes(url, opts);
  if (r instanceof Error) throw r;
  const body = r.body ?? Buffer.alloc(0);
  return { ok: r.status === undefined ? true : r.status < 400, status: r.status ?? 200, headers: { get: (k) => (k.toLowerCase() === "content-length" ? String(r.length ?? body.length) : null) }, json: async () => r.json, body: r.stream ?? (async function* () { yield body; })() };
};
await test("MeanVC2: planDownloads asks the servers for the REAL sizes (nothing is written) and reports each problem in words", async () => {
  const dir = path.join(tmp, "mv-plan");
  const routes = (url) => (url === MV.MEANVC_RELEASE_API ? { json: { assets: [{ name: "audiocpp-windows-cpu-balance.zip", browser_download_url: "https://x/zip", size: 51_000_000 }] } } : { length: 350_000_000 });
  const plan = await MV.planDownloads(mvSettings(dir), { fetchFn: fakeFetch(routes), platform: "win32" });
  assert.deepEqual(plan.items.map((i) => [i.kind, i.size]), [["runner", 51_000_000], ["model", 350_000_000]]); assert.equal(plan.totalBytes, 401_000_000); assert.deepEqual(plan.problems, []);
  assert.ok(!fs.existsSync(dir), "planning writes nothing");
  const noNet = await MV.planDownloads(mvSettings(dir), { fetchFn: fakeFetch(() => new Error("offline")), platform: "win32" });
  assert.equal(noNet.items.length, 0); assert.equal(noNet.problems.length, 2); assert.match(noNet.problems[0], /could not ask GitHub.*offline/); assert.match(noNet.problems[1], /could not reach the model file/);
  const renamed = await MV.planDownloads(mvSettings(dir), { fetchFn: fakeFetch((u) => (u === MV.MEANVC_RELEASE_API ? { json: { assets: [{ name: "something-else.zip", browser_download_url: "x", size: 1 }] } } : { length: 5 })), platform: "win32" });
  assert.match(renamed.problems[0], /may have renamed it/);
  const lin = await MV.planDownloads(mvSettings(dir), { fetchFn: fakeFetch(() => ({ length: 9 })), platform: "linux" });
  assert.match(lin.problems[0], /has to be installed or built by you/); assert.equal(lin.items.length, 1, "the model can still be downloaded");
  const own = await MV.planDownloads(mvSettings(dir, { meanvcModel: path.join(tmp, "missing.gguf") }), { fetchFn: fakeFetch(() => ({ length: 9 })), platform: "linux" });
  assert.ok(own.problems.some((p) => /the model file you set was not found/.test(p)));
  const route = MV.manualRoute(mvSettings(dir), "win32");
  assert.equal(route.steps.length, 3); assert.match(route.steps[0], /audiocpp_cli\.exe/); assert.match(route.steps[1], /meanvc2-120ms-40ms-fp32\.gguf/);
});
await test("MeanVC2: a download goes to a .part file renamed only when complete; a short or failed download leaves nothing behind", async () => {
  const dest = path.join(tmp, "dl", "a.bin");
  const seen = [];
  const n = await MV.downloadFile({ url: "https://x", dest, fetchFn: fakeFetch(() => ({ body: Buffer.alloc(1000, 7) })), onProgress: (p) => seen.push(p) });
  assert.equal(n, 1000); assert.equal(fs.statSync(dest).size, 1000); assert.ok(!fs.existsSync(`${dest}.part`)); assert.deepEqual(seen.at(-1), { got: 1000, total: 1000 });
  const bad = path.join(tmp, "dl", "b.bin");
  await assert.rejects(MV.downloadFile({ url: "https://x", dest: bad, fetchFn: fakeFetch(() => ({ body: Buffer.alloc(10), length: 1000 })) }), /incomplete download \(10 of 1000 bytes\)/);
  assert.ok(!fs.existsSync(bad) && !fs.existsSync(`${bad}.part`));
  await assert.rejects(MV.downloadFile({ url: "https://x", dest: bad, fetchFn: fakeFetch(() => ({ status: 404 })) }), /HTTP 404/);
  async function* broken() { yield Buffer.alloc(5); throw new Error("connection lost"); }
  await assert.rejects(MV.downloadFile({ url: "https://x", dest: bad, fetchFn: fakeFetch(() => ({ stream: broken(), length: 50 })) }), /connection lost/);
  assert.ok(!fs.existsSync(`${bad}.part`), "the half file is removed");
});
await test("MeanVC2: installMeanVc downloads, unpacks (with the system's tool — faked here), finds audiocpp_cli, then checkMeanVc starts it once with --help", async () => {
  const dir = path.join(tmp, "mv-install");
  const s = mvSettings(dir);
  const plan = { items: [{ kind: "runner", name: "pkg.zip", url: "https://x/pkg.zip", size: 6 }, { kind: "model", name: MV.MEANVC_MODEL_FILE, url: MV.MEANVC_MODEL_URL, size: 2_000_000 }] };
  const bodies = { "https://x/pkg.zip": Buffer.from("PKZIP"), [MV.MEANVC_MODEL_URL]: Buffer.alloc(2_000_000, 1) };
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, args]); const dest = args.at(-1); if (cmd === "powershell") { const target = /DestinationPath '([^']+)'/.exec(args.at(-1))[1]; fs.mkdirSync(path.join(target, "bin"), { recursive: true }); fs.writeFileSync(path.join(target, "bin", "audiocpp_cli.exe"), "exe"); } return { status: 0, stdout: "", stderr: "" }; };
  const r = await MV.installMeanVc(s, plan, { fetchFn: fakeFetch((u) => ({ body: bodies[u] ?? Buffer.alloc(0), length: (bodies[u] ?? Buffer.alloc(0)).length })), run, platform: "win32" });
  assert.deepEqual(r, { ok: true }); assert.equal(calls[0][0], "powershell"); assert.match(calls[0][1].at(-1), /Expand-Archive/);
  assert.ok(MV.findRunner(s, { platform: "win32" }).endsWith("audiocpp_cli.exe")); assert.ok(fs.existsSync(MV.modelPathOf(s)));
  assert.ok(!fs.existsSync(path.join(dir, "pkg.zip")), "the .zip is deleted after unpacking");
  const chk = MV.checkMeanVc(s, { run: () => ({ status: 0, stdout: "usage", stderr: "" }), platform: "win32" });
  assert.equal(chk.ok, true); assert.equal(chk.backend, "cpu"); assert.deepEqual(chk.problems, []);
  assert.equal(MV.checkMeanVc(s, { run: () => ({ status: 3, stdout: "", stderr: "" }), platform: "win32" }).ok, false, "started but printed nothing → a missing DLL is suspected");
  assert.match(MV.checkMeanVc(mvSettings(path.join(tmp, "none")), { platform: "win32" }).problems.join(" "), /was not found/);
  // a failed unpacking is said plainly; a package without the program inside is said too
  const dir2 = path.join(tmp, "mv-install2");
  const bad = await MV.installMeanVc(mvSettings(dir2), { items: [plan.items[0]] }, { fetchFn: fakeFetch(() => ({ body: Buffer.from("PK") })), run: () => ({ status: 1, stderr: "disk full" }), platform: "win32" });
  assert.equal(bad.ok, false); assert.match(bad.reason, /could not be unpacked \(disk full\)/);
  const empty = await MV.installMeanVc(mvSettings(path.join(tmp, "mv-install3")), { items: [plan.items[0]] }, { fetchFn: fakeFetch(() => ({ body: Buffer.from("PK") })), run: () => ({ status: 0 }), platform: "win32" });
  assert.match(empty.reason, /audiocpp_cli was not inside it/);
  const down = await MV.installMeanVc(mvSettings(path.join(tmp, "mv-install4")), plan, { fetchFn: fakeFetch(() => ({ status: 500 })), run, platform: "win32" });
  assert.match(down.reason, /the audio\.cpp program could not be downloaded/);
});

const VC = await import("../src/pipeline/voiceConvert.js");
await test("MeanVC2: the command is an argument array (spaces and Arabic letters in paths are safe); the fingerprint changes with the engine, never for Seed-VC", () => {
  const c = VC.buildMeanVcCommand({ exe: "C:\\Awasil Dub\\audiocpp_cli.exe", model: "C:\\م\\m.gguf", backend: "cpu", source: "in file.wav", ref: "ref.wav", out: "out.wav" });
  assert.equal(c.cmd, "C:\\Awasil Dub\\audiocpp_cli.exe");
  assert.deepEqual(c.args, ["--task", "vc", "--family", "meanvc2", "--model", "C:\\م\\m.gguf", "--backend", "cpu", "--audio", "in file.wav", "--voice-ref", "ref.wav", "--out", "out.wav"]);
  assert.equal(VC.engineOf({ voiceEngine: "meanvc2" }), "meanvc2"); assert.equal(VC.engineOf({ voiceEngine: "rvc" }), "seedvc"); assert.equal(VC.engineOf({}), "seedvc");
  const a = path.join(tmp, "fa.wav"); const b = path.join(tmp, "fb.wav"); tone(a, { d: 1 }); tone(b, { f: 300, d: 1 });
  const seed = VC.fingerprint({ sourceFile: a, refFile: b });
  assert.equal(seed, VC.fingerprint({ sourceFile: a, refFile: b, params: { ...VC.VC_PARAMS, engine: "seedvc" } }), "a Seed-VC result keeps its old fingerprint");
  const mv = VC.fingerprint({ sourceFile: a, refFile: b, params: { ...VC.VC_PARAMS, engine: "meanvc2", model: "m", backend: "cpu" } });
  assert.notEqual(seed, mv); assert.notEqual(mv, VC.fingerprint({ sourceFile: a, refFile: b, params: { ...VC.VC_PARAMS, engine: "meanvc2", model: "m", backend: "vulkan" } }));
});
await test("MeanVC2: convertOne hands the program 16 kHz mono recordings, takes its output as the result, and reports every failure in words", async () => {
  const ttsDir = path.join(tmp, "tts-mv"); fs.mkdirSync(ttsDir, { recursive: true });
  const src = path.join(tmp, "src.wav"); const ref = path.join(tmp, "ref.wav"); tone(src, { d: 1.5 }); tone(ref, { f: 300, d: 2 });
  const seen = {};
  const run = async (cmd, args) => { const get = (k) => args[args.indexOf(k) + 1]; seen.rate = [probe(get("--audio"), "stream=sample_rate"), probe(get("--voice-ref"), "stream=sample_rate")]; seen.ch = probe(get("--audio"), "stream=channels"); fs.copyFileSync(get("--audio"), get("--out")); return { code: 0, stdout: "", stderr: "" }; };
  const ctx = { engine: "meanvc2", exe: "/x/audiocpp_cli", model: "/x/m.gguf", backend: "cpu", refFile: ref, run };
  const dest = await VC.convertOne({ id: "u0001", source: src, ttsDir, ctx });
  assert.equal(dest, path.join(ttsDir, "_vc", "u0001.wav")); assert.deepEqual(seen.rate, ["16000", "16000"]); assert.equal(seen.ch, "1"); near(duration(dest), 1.5, 0.05);
  assert.ok(!fs.existsSync(path.join(ttsDir, "_vc", "_tmp", "u0001")), "temporary files are removed");
  await assert.rejects(VC.convertOne({ id: "u0002", source: src, ttsDir, ctx: { ...ctx, run: async () => ({ code: 1, stdout: "", stderr: "model not found" }) } }), /MeanVC2 failed for u0002 \(exit 1\)[\s\S]*model not found/);
  await assert.rejects(VC.convertOne({ id: "u0003", source: src, ttsDir, ctx: { ...ctx, run: async () => ({ code: 0, stdout: "", stderr: "" }) } }), /MeanVC2 finished but wrote no audio file/);
  await assert.rejects(VC.convertOne({ id: "u0004", source: src, ttsDir, ctx: { ...ctx, run: async () => { throw new Error("spawn ENOENT"); } } }), /MeanVC2 could not be started for u0004: spawn ENOENT/);
});

// =====================================================================================================
console.log("B · greeting fragments, hidden scripts, analysis cleaning, clock");
const KP = await import("../src/pipeline/keepPhrases.js");
await test("the blessing 'wa rahmatullahi wa barakatuh' stays Arabic even when Whisper cut it into a segment of its own — and a family name 'Barakat' does not", () => {
  const r = (w) => KP.findKeepPhrases(w);
  assert.deepEqual(r(["assalamu", "alaikum", "wa", "rahmatullahi", "wa", "barakatuh"]), [{ from: 0, to: 6 }], "the whole greeting is one stretch");
  assert.deepEqual(r(["wa", "rahmatullahi", "wa", "barakatuh"]), [{ from: 0, to: 4 }], "its second half on its own line");
  assert.deepEqual(r(["wa", "barakatuh"]), [{ from: 0, to: 2 }]); assert.deepEqual(r(["rahmatullahi", "wa", "barakatuh", "hello"]), [{ from: 0, to: 3 }]);
  assert.deepEqual(r(["Barakat", "Obama"]), [], "a bare 'Barakat' is a name");
});

const R = await import("../src/pipeline/reviewFile.js");
const LG = await import("../src/pipeline/languages.js");
await test("the ignored language's letters are hidden as '…' whatever the script (Arabic, Chinese, Japanese, Korean, Hindi, Russian, Thai); Latin text and Urdu-tagged lines stay readable", () => {
  const L = (script) => ({ scriptsDiffer: true, ignoreScript: script });
  const cases = { arabic: "الحمد لله رب العالمين", han: "你好，欢迎来到这一课", hangul: "안녕하세요 여러분", devanagari: "नमस्ते दोस्तों", cyrillic: "Привет всем", thai: "สวัสดีครับ" };
  for (const [script, text] of Object.entries(cases)) {
    assert.equal(R.maskIgnoredScript(`Hello ${text} and welcome`, L(script)), "Hello … and welcome", script);
    assert.equal(R.maskIgnoredScript(text, L(script)), "…", script);
  }
  assert.equal(R.maskIgnoredScript("Hello الحمد لله ثم السلام, welcome", L("arabic")), "Hello …, welcome", "several hidden words in a row become ONE …, the punctuation after them stays");
  assert.equal(R.maskIgnoredScript("alhamdulillah rabbil alameen", L("arabic")), "alhamdulillah rabbil alameen", "a transliteration in Latin letters is readable, so it stays");
  assert.equal(R.maskIgnoredScript("الحمد لله"), "…", "without a language pair the ignored script is Arabic (older callers)");
  assert.equal(R.maskIgnoredScript("الحمد", { scriptsDiffer: false, ignoreScript: "latin" }), "الحمد", "when the two scripts do not differ nothing can be told apart, so nothing is hidden");
  // the real language objects: en + ar hides Arabic; es + ru hides Cyrillic; a line tagged UR (Urdu is written in Arabic letters) is never hidden
  const ar = LG.resolveLangs("en", "ar"); const ru = LG.resolveLangs("es", "ru");
  assert.equal(R.maskIgnoredScript("Hello سلام", ar), "Hello …"); assert.equal(R.maskIgnoredScript("Hola привет", ru), "Hola …");
  const units = [{ id: "u1", start: 0, end: 2, lang: "ur", text: "السلام علیکم" }, { id: "u2", start: 3, end: 5, lang: "ar", text: "الحمد لله" }, { id: "u3", start: 6, end: 8, lang: "en", text: "So welcome الله to the lesson" }];
  const text = R.renderReview(units, { L: ar });
  assert.match(text, /\| السلام علیکم/); assert.match(text, /AR {2}\| …/); assert.match(text, /EN {2}\| So welcome … to the lesson/);
  assert.match(text, /Its text is always hidden/);
  const back = R.parseReview(text, { duration: 10, L: ar });
  assert.equal(back.units.length, 3); assert.equal(back.units[2].lang, "en");
});

const AF = await import("../src/pipeline/analysisFilter.js");
await test("cleaning the ANALYSIS copy: the modes, the exact ffmpeg arguments, and (real ffmpeg) rumble is attenuated while speech-band sound is not", () => {
  assert.deepEqual(Object.keys(AF.CLEAN_MODES), ["off", "wind", "noise"]); assert.equal(AF.CLEAN_DEFAULT, "off");
  assert.equal(AF.normaliseCleanMode("WIND"), "wind"); assert.equal(AF.normaliseCleanMode("junk"), "off"); assert.equal(AF.normaliseCleanMode(undefined), "off");
  assert.equal(AF.buildAnalysisFilter("off"), null); assert.match(AF.buildAnalysisFilter("wind"), /^highpass=f=120/); assert.match(AF.buildAnalysisFilter("noise"), /afftdn/);
  assert.deepEqual(AF.analysisCopyArgs("o.wav", "a.wav", "off"), ["-i", "o.wav", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "a.wav"], "off = exactly what the tool did before");
  assert.deepEqual(AF.analysisCopyArgs("o.wav", "a.wav", "wind").slice(0, 4), ["-i", "o.wav", "-af", AF.buildAnalysisFilter("wind")]);
  assert.deepEqual(AF.cleanChoices().map((c) => c.value), ["off", "wind", "noise"]); assert.ok(AF.cleanChoices().every((c) => c.name));
  const rumble = path.join(tmp, "rumble.wav"); const voice = path.join(tmp, "voice.wav");
  tone(rumble, { f: 40, d: 3, vol: 0.5 }); tone(voice, { f: 1000, d: 3, vol: 0.5 });
  for (const mode of ["wind", "noise"]) {
    const outR = path.join(tmp, `rumble_${mode}.wav`); const outV = path.join(tmp, `voice_${mode}.wav`);
    ff(AF.analysisCopyArgs(rumble, outR, mode)); ff(AF.analysisCopyArgs(voice, outV, mode));
    assert.ok(meanVolume(outR, { from: 0.5 }) < meanVolume(rumble, { from: 0.5 }) - 15, `${mode}: a 40 Hz rumble drops by more than 15 dB (a 2-pole filter: about 19 dB)`);
    near(meanVolume(outV, { from: 0.5 }), meanVolume(voice, { from: 0.5 }), 1.5, `${mode}: a 1 kHz tone (speech band) is kept`);
    assert.equal(probe(outV, "stream=sample_rate,channels"), "16000,1");
  }
  const plain = path.join(tmp, "voice_off.wav"); ff(AF.analysisCopyArgs(voice, plain, "off")); near(meanVolume(plain), meanVolume(voice), 0.3, "off changes nothing");
});

const CK = await import("../src/utils/opClock.js");
await test("the clock: HH:MM:SS; an operation prints NOTHING at its start and ONE line at its end (start · end · duration), also when it failed; the result is returned", async () => {
  const d = new Date(2026, 11, 2, 14, 5, 9);
  assert.equal(CK.clockText(d), "14:05:09"); assert.equal(CK.clockText(new Date(2026, 0, 3, 1, 2, 3)), "01:02:03");
  const times = [new Date(2026, 11, 2, 14, 5, 9), new Date(2026, 11, 2, 14, 8, 21)]; let k = 0; const lines = [];
  const opts = { print: (x) => lines.push(x), clock: () => times[Math.min(k++, 1)] };
  assert.equal(await CK.timedOp("The transcription", async () => { assert.deepEqual(lines, [], "nothing at the start"); return "ok"; }, opts), "ok");
  assert.deepEqual(lines, ["The transcription — started 14:05:09 · ended 14:08:21 (took 3m 12s)"]);
  k = 0; lines.length = 0;
  await assert.rejects(CK.timedOp("The voice copy", async () => { throw new Error("boom"); }, opts), /boom/);
  assert.deepEqual(lines, ["The voice copy — started 14:05:09 · stopped by an error 14:08:21 (took 3m 12s)"]);
  assert.equal(CK.endLine("X", new Date(2026, 11, 2, 23, 59, 0), new Date(2026, 11, 3, 0, 1, 0)), "X — started 23:59:00 · ended 2026-12-03 00:01:00 (took 2m 0s)", "another day → the date is shown");
  const real = []; const orig = console.log; console.log = (...a) => real.push(a.join(" "));
  try { UI.say.clock("X — started 14:05:09 · ended 14:08:21 (took 3m 12s)"); } finally { console.log = orig; }
  assert.match(real[0], /^🕐 X — started 14:05:09/);
});

// =====================================================================================================
console.log("C · fitting the Urdu: cap → picture slowed → silence borrowed; never longer than the original; short lines merged");
const SC = await import("../src/pipeline/schedule.js");
await test("borrowRoom: up to HALF of the shorter silence first, then of the other one; never more than needed; says what is still missing", () => {
  let b = SC.borrowRoom({ need: 1, silenceBefore: 2, startRoom: 5, silenceAfter: 1, afterRoom: 0.2 });
  assert.deepEqual([b.before, b.after, b.missing], [0.8, 0.2, 0], "the before side is capped at half of its silence (1 s) but only 0.8 is needed after the 0.2 from the shorter silence");
  b = SC.borrowRoom({ need: 1.5, silenceBefore: 2, startRoom: 0.4, silenceAfter: 1, afterRoom: 5 });
  assert.deepEqual([b.before, b.after, b.missing], [0, 1.5, 0], "the shorter silence (after, 1 s) is used first");
  b = SC.borrowRoom({ need: 3, silenceBefore: 2, startRoom: 1, silenceAfter: 4, afterRoom: 1 });
  near(b.before, 1); near(b.after, 1); near(b.missing, 1);
  b = SC.borrowRoom({ need: 0.3, silenceBefore: 0, startRoom: 0, silenceAfter: 0, afterRoom: 0 }); assert.equal(b.before + b.after, 0); near(b.missing, 0.3);
});
await test("a sentence that would be cut at the cap borrows silence (status 'borrowed', starts earlier) — but never more than half of the silence before it, and nothing when the option is off", () => {
  const ev = [keep(0, 1), ur(1, 3, 3.5), keep(6, 8)];
  const [off] = SC.planSchedule(ev, durs(5.0), { ...SCHED, mode: "fit", audioDuration: 10 });
  assert.equal(off.status, "cut"); near(off.cutSec, 5 / 1.5 - 2.85, 1e-9);
  const [on] = SC.planSchedule(ev, durs(5.0), { ...SCHED, mode: "fit", audioDuration: 10, borrowSilence: true });
  assert.equal(on.status, "borrowed"); assert.equal(on.cutSec, 0); near(on.borrowedSec, off.cutSec, 1e-9); near(on.start, 3 - off.cutSec, 1e-9);
  assert.ok(on.start >= 3 - 1 - 1e-9, "at most half of the 2 s of silence before it");
  const [huge] = SC.planSchedule(ev, durs(9.0), { ...SCHED, mode: "fit", audioDuration: 10, borrowSilence: true });
  assert.equal(huge.status, "cut"); near(huge.borrowedSec, 1, 1e-9, "it took what it could (half of the silence) and is still cut");
});

const SL = await import("../src/pipeline/slowdown.js");
await test("slow-down: time is warped by the windows; the factors become windows between one sentence and the next", () => {
  const w = [{ start: 2, end: 4, factor: 0.5 }];
  assert.equal(SL.warpTime(1, w), 1); assert.equal(SL.warpTime(3, w), 4); assert.equal(SL.warpTime(5, w), 7); assert.equal(SL.warpTime(2, []), 2);
  assert.deepEqual(SL.warpEvents([{ type: "keep", start: 1, end: 5 }], w), [{ type: "keep", start: 1, end: 7 }]);
  const ev = [{ id: "a", start: 0, end: 1 }, { id: "b", start: 2, end: 3 }];
  assert.deepEqual(SL.windowsFromFactors(ev, [1, 0.9], 10), [{ start: 2, end: 10, factor: 0.9, eventId: "b" }]);
  assert.deepEqual(SL.windowsFromFactors(ev, [0.8, 1], 10), [{ start: 0, end: 2, factor: 0.8, eventId: "a" }]);
  assert.equal(SL.SLOW_MIN_FACTOR, 0.85);
});
await test("the order: cap ×1.5 → picture slowed (never below ×0.85, only as much as needed) → silence borrowed → only then cut", () => {
  const sched = { ...SCHED, borrowSilence: true };
  const plan = (R, ev = [keep(0, 1), ur(1, 3, 3.5), keep(6, 8)]) => SL.planWithSlowdown({ events: ev, durations: durs(R), sched, audioDuration: 10 });
  let r = plan(3.0);
  assert.equal(r.windows.length, 0); assert.equal(r.addedSec, 0); assert.equal(r.plan[0].status, "sped"); assert.match(SL.slowdownSummary(r), /No picture had to be slowed down/);
  r = plan(4.6);
  assert.equal(r.windows.length, 1); assert.ok(r.windows[0].factor < 1 && r.windows[0].factor > 0.85, "slowed, but only a little"); assert.equal(r.cutBefore, 1); assert.equal(r.cutAfter, 0); assert.notEqual(r.plan[0].status, "cut");
  near(r.addedSec, r.audioDuration - 10, 1e-9); assert.ok(r.events.at(-1).start > 6, "everything after the slowed stretch moves later");
  r = plan(5.5);
  near(r.minFactorUsed, 0.85, 1e-9, "the picture went to the limit …"); assert.equal(r.cutAfterSlowdown, 1, "… and it was still not enough, so …"); assert.equal(r.plan[0].status, "borrowed"); assert.ok(r.plan[0].borrowedSec > 0); assert.equal(r.cutAfter, 0, "… the silence made up the rest");
  r = plan(9.0);
  near(r.minFactorUsed, 0.85, 1e-9); assert.equal(r.plan[0].status, "cut"); assert.equal(r.cutAfter, 1); assert.match(SL.slowdownSummary(r), /slowed in 1 place\(s\), at most to ×0\.85.*cut off: 1 → 1/);
  // the English (1 s) in the middle of nothing: the slowed window never swallows the next recording
  r = plan(3.0, [ur(1, 2, 3), keep(4, 6)]);
  near(r.windows[0].factor, 2 / 2.16, 1e-6); near(r.addedSec, 0.16, 1e-6); assert.deepEqual([r.events[1].start, r.events[1].end], [4.16, 6.16]);
});
await test("the ffmpeg graphs: the pieces between the windows are cut and joined; slowed ones carry atempo / setpts; real ffmpeg gives the warped length (audio and picture)", async () => {
  const w = [{ start: 2, end: 4, factor: 0.5 }];
  const segs = SL.warpSegments(w, 10);
  assert.deepEqual(segs.map((s) => [s.start, s.end, s.factor]), [[0, 2, 1], [2, 4, 0.5], [4, 10, 1]]);
  assert.match(SL.audioWarpGraph(segs), /atempo=0\.50000/); assert.match(SL.audioWarpGraph(segs), /concat=n=3:v=0:a=1\[out\]/);
  assert.match(SL.videoWarpGraph(segs, "25"), /setpts=\(PTS-STARTPTS\)\/0\.50000/); assert.match(SL.videoWarpGraph(segs, "25"), /concat=n=3:v=1:a=0,fps=fps=25\[out\]/);
  assert.deepEqual(SL.warpSegments([], 5).map((s) => [s.start, s.end, s.factor]), [[0, 5, 1]]);
  const wav = path.join(tmp, "warp_in.wav"); tone(wav, { f: 500, d: 6 });
  const outA = await SL.buildWarpedAudio({ originalWav: wav, windows: w, duration: 6, workDir: path.join(tmp, "warp_a"), outWav: path.join(tmp, "warp_out.wav") });
  near(duration(outA), 8, 0.05, "6 s with 2 s played at half speed");
  const mp4 = path.join(tmp, "warp_in.mp4"); ff(["-f", "lavfi", "-i", "testsrc=size=160x120:rate=25:duration=6", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", mp4]);
  const outV = await SL.buildWarpedVideo({ video: mp4, windows: w, duration: 6, fps: "25", workDir: path.join(tmp, "warp_v"), outVideo: path.join(tmp, "warp_out.mp4") });
  near(duration(outV), 8, 0.15, "the picture is 8 s long too");
  assert.equal(probe(outV, "stream=codec_name"), "h264");
  assert.equal(probe(outV, "stream=codec_type"), "video", "no sound in it (the dubbed audio is put on afterwards)");
});

const PB = await import("../src/pipeline/promptBuilder.js");
const TL = await import("../src/pipeline/timeline.js");
const line = (n, start, end, text = "Well") => ({ kind: "line", id: `L${String(n).padStart(3, "0")}`, start, end, text, enSec: end - start });
const rec = (n, start, end) => ({ kind: "keep", id: `K${String(n).padStart(3, "0")}`, lang: "ar", start, end, text: "" });
await test("short lines: the AI is told to merge them (rule 8), each short line is marked '(SHORT 0.4 s)', long ones are not", () => {
  assert.match(PB.INSTRUCTIONS, /8\. SHORT LINES/); assert.match(PB.INSTRUCTIONS, /\[L004\] =/); assert.match(PB.INSTRUCTIONS, /Never merge two long lines/); assert.match(PB.INSTRUCTIONS, /the only merging allowed is rule 8/);
  const items = [line(1, 0, 0.4, "Well"), line(2, 0.6, 4.0, "this is the first rule of the lesson.")];
  const req = PB.renderRequest(items, { shortSec: 1.5 });
  assert.match(req, /\[L001\] \(SHORT 0\.4 s\) Well/); assert.match(req, /\[L002\] this is the first rule/); assert.ok(!/\[L002\] \(SHORT/.test(req));
  assert.ok(!/^\[L00\d\] \(SHORT/m.test(PB.renderRequest(items)), "without a threshold no line is marked");
  assert.equal(PB.isMergeMark("="), true); assert.equal(PB.isMergeMark("＝"), true); assert.equal(PB.isMergeMark("= ="), true); assert.equal(PB.isMergeMark("= x"), false); assert.equal(PB.isMergeMark(""), false);
});
await test("the reply with '=' lines is read (not 'empty translation'); an echoed '(SHORT …)' is removed", () => {
  const lines = [{ id: "L001" }, { id: "L002" }, { id: "L003" }];
  const r = PB.parseTranslation("[L001] (SHORT 0.4 s) تو یہ پہلا اصول ہے۔\n[L002] =\n[L003] دوسرا اصول۔", lines);
  assert.deepEqual(r.errors, []); assert.equal(r.byId.get("L002"), "="); assert.equal(r.byId.get("L001"), "تو یہ پہلا اصول ہے۔");
});
await test("checkMerges: a '=' must follow a line directly, within the allowed silence, with one short line; groups are limited; every refusal names the line", () => {
  const items = [line(1, 0, 0.4), line(2, 0.6, 4), rec(1, 5, 6), line(3, 6.2, 6.5), line(4, 6.7, 9), line(5, 20, 21), line(6, 21.1, 25), line(7, 26, 30), line(8, 30.2, 34)];
  const by = (o) => new Map(Object.entries({ L001: "تو", L002: "پہلا", L003: "اور", L004: "دوسرا", L005: "الگ", L006: "اور ایک", L007: "لمبا", L008: "اور لمبا", ...o }));
  assert.equal(PB.SHORT_LINE_SEC, 1.5); assert.equal(PB.MERGE_MAX_GAP_SEC, 1); assert.equal(PB.MERGE_MAX_GROUP, 5);
  let r = PB.checkMerges(items, by({ L002: "=" }));
  assert.deepEqual(r.errors, []); assert.deepEqual(r.groups, [["L001", "L002"]]);
  r = PB.checkMerges(items, by({ L003: "=" })); assert.match(r.errors[0], /^L003: written as "=" .*a recording lies between, or it is the first line/, "a recording lies between L002 and L003");
  r = PB.checkMerges(items, by({ L001: "=" })); assert.match(r.errors[0], /^L001: written as "="/, "nothing before the first line");
  r = PB.checkMerges(items, by({ L005: "=" })); assert.match(r.errors[0], /^L005: merged into L004, but 11\.0 s of silence lie between them \(at most 1 s\)/);
  r = PB.checkMerges(items, by({ L008: "=" })); assert.match(r.errors[0], /^L008: merged into L007, but neither of them is short \(at most 1\.5 s\)/);
  r = PB.checkMerges(items, by({ L006: "=" })); assert.deepEqual(r.errors, [], "L005 is short (1 s) and L006 follows after 0.1 s of silence"); assert.deepEqual(r.groups, [["L005", "L006"]]);
  r = PB.checkMerges(items, by({ L004: "=" })); assert.deepEqual(r.errors, []); assert.deepEqual(r.groups, [["L003", "L004"]]);
  r = PB.checkMerges(items, by({ L004: "=", L002: "=" })); assert.deepEqual(r.groups, [["L001", "L002"], ["L003", "L004"]]);
  r = PB.checkMerges(items, by({ L008: "=" }), { shortSec: 5 }); assert.deepEqual(r.errors, [], "the thresholds are the ones given (Settings)");
  const many = Array.from({ length: 8 }, (_, i) => line(i + 1, i * 0.5, i * 0.5 + 0.4)); // eight short lines in a row
  const m = new Map(many.map((l, i) => [l.id, i ? "=" : "ایک لمبا جملہ"]));
  r = PB.checkMerges(many, m); assert.deepEqual(r.errors, []); assert.equal(r.groups[0].length, 8); assert.equal(r.warnings.length, 1); assert.match(r.warnings[0], /^L001: 6 lines were merged into one — check that sentence/);
});
await test("buildTimeline: merged lines become ONE event (start of the first → end of the last) with the one Urdu text; the little silence between is muted with them", () => {
  const items = [line(1, 0, 0.4), line(2, 0.6, 4), rec(1, 5, 6), line(3, 7, 7.3), line(4, 7.4, 7.7), line(5, 8, 9)];
  const by = new Map([["L001", "تو یہ پہلا اصول ہے۔"], ["L002", "="], ["L003", "اور"], ["L004", "＝"], ["L005", "آخری۔"]]);
  const ev = TL.buildTimeline(items, by);
  assert.deepEqual(ev.map((e) => e.type), ["ur", "keep", "ur", "ur"]);
  assert.deepEqual([ev[0].start, ev[0].end, ev[0].text, ev[0].mergedLineIds, ev[0].ttsId], [0, 4, "تو یہ پہلا اصول ہے۔", ["L002"], "u0001"]);
  assert.deepEqual([ev[2].start, ev[2].end, ev[2].mergedLineIds, ev[2].ttsId], [7, 7.7, ["L004"], "u0002"]); assert.equal(ev[3].ttsId, "u0003");
  const first = TL.buildTimeline([line(1, 0, 0.4)], new Map([["L001", "="]]));
  assert.equal(first[0].text, "", "a '=' with nothing before it does not become Urdu text");
});

const MX = await import("../src/pipeline/mixer.js");
await test("the mixer: a duck lowers the original by a given gain (not silence), the default is silence, what lies outside is untouched; a dub is never longer than the original", () => {
  const orig = path.join(tmp, "mix_orig.wav"); tone(orig, { f: 1000, d: 6, vol: 0.5 });
  const out = path.join(tmp, "mix_out.wav");
  MX.mixTimeline({ originalWav: orig, outWav: out, clips: [], mutes: [{ start: 2, end: 4, gain: 0.25, fade: 0.1 }] });
  near(meanVolume(out, { from: 2.4, len: 1.2 }) - meanVolume(orig, { from: 2.4, len: 1.2 }), -12.04, 0.4, "a quarter of the level = −12 dB");
  near(meanVolume(out, { from: 0, len: 1.8 }), meanVolume(orig, { from: 0, len: 1.8 }), 0.01, "outside the span: identical"); near(meanVolume(out, { from: 4.3, len: 1.5 }), meanVolume(orig, { from: 4.3, len: 1.5 }), 0.01);
  MX.mixTimeline({ originalWav: orig, outWav: out, clips: [], mutes: [{ start: 2, end: 4 }] });
  assert.ok(meanVolume(out, { from: 2.2, len: 1.6 }) < -60, "no gain given = muted as before");
  const longClip = path.join(tmp, "mix_clip.wav"); tone(longClip, { f: 600, d: 8, vol: 0.4 });
  MX.mixTimeline({ originalWav: orig, outWav: out, clips: [{ file: longClip, start: 4 }], mutes: [] });
  near(duration(out), 12, 0.02, "without the limit a clip that runs past the end makes the audio longer");
  MX.mixTimeline({ originalWav: orig, outWav: out, clips: [{ file: longClip, start: 4 }], mutes: [], limitToOriginal: true });
  near(duration(out), 6, 0.02, "with the limit the dub ends where the original ends");
  assert.ok(meanVolume(out, { from: 5.5, len: 0.45 }) > -40, "the clip is faded out at the end, not removed");
});

// =====================================================================================================
console.log("D · National Geographic style, job labels, renamed folders, lip-sync menu entry, audio-source order");
const NG = await import("../src/pipeline/natgeo.js");
await test("National Geographic: the numbers come from settings (a bad value falls back); the style names; the filter has a gain and a limiter", () => {
  assert.deepEqual(Object.keys(NG.MIX_STYLES), ["standard", "natgeo", "news"]); assert.equal(NG.MIX_DEFAULT, "standard"); assert.equal(NG.normaliseMixStyle("natgeo"), "natgeo"); assert.equal(NG.normaliseMixStyle("x"), "standard"); assert.equal(NG.normaliseMixStyle(undefined), "standard");
  const d = NG.natgeoOptions({}); assert.deepEqual([d.backgroundLu, d.targetLufs, d.truePeakDb], [15, -24, -2]);
  const o = NG.natgeoOptions({ natgeoBackgroundLu: "9", natgeoTargetLufs: -23, natgeoTruePeakDb: "", }); assert.deepEqual([o.backgroundLu, o.targetLufs, o.truePeakDb], [9, -23, -2]);
  const s = getSettings(); assert.deepEqual([s.mixStyle, s.natgeoBackgroundLu, s.natgeoTargetLufs, s.natgeoTruePeakDb], ["standard", 15, -24, -2], "the defaults in the settings");
  assert.match(NG.normaliseFilter({ gainDb: 6.5, truePeakDb: -2 }), /^volume=6\.500dB,alimiter=limit=0\.7\d+:level=disabled/);
  near(NG.dbToLinear(-6), 0.501187, 1e-5); near(NG.dbToLinear(0), 1);
});
await test("National Geographic: duck spans cover each English stretch (a little before, a little after) and never reach into a neighbour; the depth puts the original 12 LU under the Urdu and never boosts", () => {
  const events = [keep(0, 3), ur(1, 3.05, 5), ur(2, 5.2, 7), keep(8, 9)];
  const plan = SC.planSchedule(events, durs(2.5, 1.0), { ...SCHED, mode: "fit", audioDuration: 12 });
  const spans = NG.duckSpans({ events, plan, audioDuration: 12 });
  assert.equal(spans.length, 2); assert.equal(spans[0].ttsId, "u0001"); assert.ok(spans[0].start >= 3 - 1e-9, "not into the kept recording before it"); assert.ok(spans[0].end <= 5.2 + 1e-9, "not into the next event"); assert.ok(spans[1].end <= 8 + 1e-9);
  assert.ok(spans[0].speechEnd >= 5, "it lasts at least as long as the English or the Urdu clip");
  near(NG.duckDb({ originalLufs: -20, urduLufs: -23 }), -18, 1e-9, "(−23 − 15) − (−20)"); assert.equal(NG.duckDb({ originalLufs: -40, urduLufs: -23 }), 0, "an original already quieter than that is left alone"); assert.equal(NG.duckDb({ originalLufs: null, urduLufs: -23 }), -14, "too short to measure: the fallback");
  assert.equal(NG.duckDb({ originalLufs: 10, urduLufs: -23 }), -30, "never more than 30 dB");
  assert.equal(NG.duckSpans({ events: [keep(0, 1)], plan: [] }).length, 0);
});
await test("National Geographic: broadcastNormalize brings the mix to −24 LUFS with the true peak under −2 dBTP — measured afterwards, not assumed", async () => {
  const quiet = path.join(tmp, "ng_quiet.wav"); tone(quiet, { f: 700, d: 8, vol: 0.02 });
  const outQ = path.join(tmp, "ng_quiet_out.wav");
  const r = await NG.broadcastNormalize({ inWav: quiet, outWav: outQ });
  assert.equal(r.ok, true); near(r.after.lufs, -24, 1); assert.ok(r.after.truePeak <= -2 + 0.05, `peak ${r.after.truePeak}`); assert.ok(r.before.lufs < -35);
  const loud = path.join(tmp, "ng_loud.wav"); tone(loud, { f: 700, d: 8, vol: 0.95 }); // louder than the target: attenuated
  const outL = path.join(tmp, "ng_loud_out.wav"); const r2 = await NG.broadcastNormalize({ inWav: loud, outWav: outL });
  assert.equal(r2.ok, true); near(r2.after.lufs, -24, 1); assert.ok(r2.gainDb < 0);
  const silent = path.join(tmp, "ng_silent.wav"); ff(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "2", "-c:a", "pcm_s16le", silent]);
  const r3 = await NG.broadcastNormalize({ inWav: silent, outWav: path.join(tmp, "ng_silent_out.wav") });
  assert.equal(r3.ok, false); assert.ok(fs.existsSync(path.join(tmp, "ng_silent_out.wav")), "a silent mix is copied, not lost"); assert.match(NG.natgeoSummary({ ducks: [], norm: r3, opts: NG.NATGEO_DEFAULTS }).join(" "), /outside the target — measured honestly above/);
  assert.match(NG.natgeoSummary({ ducks: [], norm: null, opts: NG.NATGEO_DEFAULTS }).join(" "), /could not be measured/);
  const text = NG.natgeoSummary({ ducks: [{ db: -14 }, { db: -16 }], norm: r, opts: NG.NATGEO_DEFAULTS });
  assert.match(text[0], /about 15 dB lower under 2 Urdu stretch/); assert.match(text[1], /Final mix: -2[34]\.\d LUFS \(target -24 ±1\), true peak/);
});
await test("renderDub end to end: standard mutes the English; the National Geographic style keeps it faint under the Urdu and sets the whole mix to broadcast loudness; both end with the original", async () => {
  const { prepareUrdu, renderDub } = await import("../src/pipeline/assemble.js");
  const original = path.join(tmp, "rd_orig.wav");
  ff(["-f", "lavfi", "-i", "sine=f=300:d=12:sample_rate=48000", "-af", "volume=3", "-ac", "2", "-c:a", "pcm_s16le", original]); // the "English" is a 300 Hz tone for the whole file
  const clipDir = path.join(tmp, "rd_clips"); fs.mkdirSync(clipDir, { recursive: true });
  const files = new Map([["u0001", path.join(clipDir, "u0001.wav")], ["u0002", path.join(clipDir, "u0002.wav")]]);
  tone(files.get("u0001"), { f: 3000, d: 2.0, vol: 0.4 }); tone(files.get("u0002"), { f: 3000, d: 1.5, vol: 0.4 });
  const prepared = await prepareUrdu({ ttsFiles: files, rawDir: path.join(tmp, "rd_raw") });
  const events = [ur(1, 1, 3.5), ur(2, 8, 10)];
  const plan = SC.planSchedule(events, new Map([...prepared].map(([id, v]) => [id, v.duration])), { ...SCHED, mode: "fit", audioDuration: 12 });
  const std = await renderDub({ plan, events, prepared, originalAudio: original, workDir: path.join(tmp, "rd_w1"), outPath: path.join(tmp, "rd_std.wav"), target: -23 });
  assert.equal(std.ducks, null); near(std.duration, 12, 0.02);
  const only300 = "bandpass=f=300:width_type=h:w=40";
  const kept300 = meanVolume(path.join(tmp, "rd_std.wav"), { from: 5, len: 2, af: only300 }); // where nobody speaks the original is untouched
  const std300 = meanVolume(path.join(tmp, "rd_std.wav"), { from: 1.3, len: 1.5, af: only300 });
  assert.ok(std300 < kept300 - 25, `standard: the 300 Hz English is gone where the Urdu speaks (${std300} dB vs ${kept300} dB)`);
  const ng = await renderDub({ plan, events, prepared, originalAudio: original, workDir: path.join(tmp, "rd_w2"), outPath: path.join(tmp, "rd_ng.wav"), target: -23, mix: { style: "natgeo", opts: NG.natgeoOptions({}), audioDuration: 12 } });
  assert.equal(ng.ducks.length, 2); assert.ok(ng.ducks.every((d) => d.db < -15), "a loud original is ducked deeply"); near(ng.duration, 12, 0.02); assert.equal(ng.norm.ok, true); near(ng.norm.after.lufs, -24, 1); assert.ok(ng.norm.after.truePeak <= -2 + 0.05);
  const resid = meanVolume(path.join(tmp, "rd_ng.wav"), { from: 1.3, len: 1.5, af: only300 });
  const plainOrig = kept300;
  assert.ok(resid > std300 + 12, `the original is still there under the Urdu (${resid} dB vs ${std300} dB when muted)`); assert.ok(resid < meanVolume(path.join(tmp, "rd_ng.wav"), { from: 5, len: 2, af: only300 }) - 8, `… but much fainter than where nothing speaks (${resid} dB vs ${meanVolume(path.join(tmp, "rd_ng.wav"), { from: 5, len: 2, af: only300 })} dB)`);
});

const JB = await import("../src/jobs.js");
await test("job labels: 'Dubbed' says what really happened — voice copied (which engine), National Geographic style, picture slowed, lip-sync — and only then", () => {
  assert.equal(JB.statusLabel({ status: "transcribed" }), "Transcribed"); assert.equal(JB.statusLabel({ status: "prompted", voiceCopy: { converted: 3 } }), "Prompted", "nothing extra before the dub exists");
  assert.equal(JB.statusLabel({ status: "dubbed" }, { exists: () => false }), "Dubbed");
  assert.equal(JB.statusLabel({ status: "dubbed", id: "x", voiceCopy: { engine: "seedvc", converted: 12 } }, { exists: () => false }), "Dubbed · voice copied (Seed-VC)");
  assert.equal(JB.statusLabel({ status: "dubbed", id: "x", voiceCopy: { engine: "meanvc2", converted: 1 }, mixStyle: "natgeo", slowed: { windows: 2 } }, { exists: () => true }), "Dubbed · voice copied (MeanVC2) · National Geographic style · picture slowed in places · lip-sync");
  assert.equal(JB.statusLabel({ status: "dubbed", id: "x", voiceCopy: { engine: "meanvc2", converted: 0 } }, { exists: () => false }), "Dubbed", "converted 0 = not copied");
  assert.equal(JB.statusLabel({ status: "weird" }), "weird");
});
await test("renaming a job folder by hand: the tool follows the folder name (job.json is corrected, every path uses the new name, the old name is remembered)", () => {
  const a = JB.createJob(path.join(tmp, "a video.mp4")); assert.ok(a.id);
  const oldDir = path.join(process.env.JOBS_DIR, a.id);
  JB.saveJob({ ...a, status: "transcribed" });
  const newName = "my-renamed-lesson";
  fs.renameSync(oldDir, path.join(process.env.JOBS_DIR, newName));
  const loaded = JB.loadJob(newName);
  assert.equal(loaded.id, newName); assert.equal(loaded.renamedFrom, a.id); assert.equal(loaded.status, "transcribed");
  assert.equal(JB.jobDir(loaded), path.join(process.env.JOBS_DIR, newName));
  const again = JB.loadJob(newName); assert.equal(again.id, newName, "the file on disk was corrected");
  assert.ok(JB.listJobs().some((j) => j.id === newName && !fs.existsSync(path.join(process.env.JOBS_DIR, a.id))), "listed under the new name, and nothing was recreated under the old one");
  assert.ok(JB.INTERNAL_NAMES.includes("lipsync") && !JB.INTERNAL_NAMES.includes("tts"), "lipsync/ is internal (inside operations/); tts/ stays at the top because the person works in it");
});

await test("Video editing (step 4): the menu offers 'Lip-sync' FIRST (it was hidden at the end of part 4), and it runs the lip-sync flow; without the hook the menu is as before", async () => {
  const { runWizard } = await import("../src/captions/wizard.js");
  const { createSettingsStore } = await import("../src/captions/settings.js");
  const run = async (hooks) => {
    const logs = []; const answers = ["lipsync", "exit"]; if (!hooks.lipSync) answers.splice(0, 1);
    const io = { print: () => {}, title: () => {}, ask: async () => "", confirm: async () => true, wait: async () => {}, progress() {}, progressEnd() {},
      choose: async (q, options, def) => { logs.push({ q, values: options.map((o) => o.value), labels: options.map((o) => o.label), def }); return answers.shift(); } };
    const store = createSettingsStore({ filePath: path.join(fs.mkdtempSync(path.join(tmp, "cap-")), "settings.json") });
    await runWizard({ io, settingsStore: store, deps: { dryRun: true, root: tmp }, hooks });
    return logs;
  };
  const calls = [];
  const withHook = await run({ lipSync: async (a) => { calls.push(a); } });
  assert.equal(withHook[0].values[0], "lipsync"); assert.equal(withHook[0].def, "lipsync"); assert.match(withHook[0].labels[0], /Lip-sync a dubbed video.*BEFORE adding captions/);
  assert.deepEqual(calls, [{}]); assert.deepEqual(withHook[0].values.slice(1), ["start", "settings", "assets", "exit"]);
  const without = await run({});
  assert.deepEqual(without[0].values, ["start", "settings", "assets", "exit"]); assert.equal(without[0].def, "start");
});

const ST = await inProj("workflow/stages.js");
await test("the audio sources: the free LOCAL model first (the install hint only when it is NOT installed), then the API option with the three models", async () => {
  const s = getSettings();
  const off = await ST.audioSourceChoices(s, { check: () => false });
  assert.deepEqual(off.map((c) => c.value), ["local", "api", "blocks", "manual", "check", "back"]);
  assert.match(off[0].name, /^Free local model, runs here.*pip install transformers torch scipy/); assert.match(off[1].name, /ElevenLabs \/ Fish Audio \/ Azure/);
  const on = await ST.audioSourceChoices(s, { check: () => true });
  assert.equal(on[0].name, "Free local model, runs here", "installed and verified: no install phrase"); assert.equal(on[0].value, "local");
  const throws = await ST.audioSourceChoices(s, { check: () => { throw new Error("no python"); } });
  assert.match(throws[0].name, /pip install/, "a check that fails is 'not installed'");
});

const ASM = await inProj("pipeline/assemble.js");
await test("a leftover test_dub.mp3 of an older version is MOVED to output/old_drafts/ when step 3 has finished (v1.3.0: nothing is ever deleted); nothing else in output/ is touched", async () => {
  const dir = fs.mkdtempSync(path.join(tmp, "out-"));
  for (const n of ["test_dub.mp3", "dub_fit.mp3", "dub_fit.mp4", "timing_report.txt", "dub_fit_lipsync.mp4"]) fs.writeFileSync(path.join(dir, n), "x");
  assert.deepEqual(await ASM.removeDraftFiles(dir), ["test_dub.mp3"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["dub_fit.mp3", "dub_fit.mp4", "dub_fit_lipsync.mp4", "old_drafts", "timing_report.txt"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "old_drafts")), ["test_dub.mp3"], "the file is still there, in old_drafts");
  assert.deepEqual(await ASM.removeDraftFiles(dir), [], "nothing left to move: no error");
  assert.deepEqual(await ASM.removeDraftFiles(path.join(dir, "missing")), [], "a missing folder is not an error");
  assert.deepEqual(ASM.DRAFT_FILES, ["test_dub.mp3"]);
  fs.writeFileSync(path.join(dir, "test_dub.mp3"), "second");
  assert.deepEqual(await ASM.removeDraftFiles(dir), ["test_dub.mp3"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "old_drafts")).sort(), ["test_dub (2).mp3", "test_dub.mp3"], "a second leftover never replaces the first");
});

console.log(`\nv1.0.0 tests passed: ${passed}`);
