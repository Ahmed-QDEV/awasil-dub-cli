// v1.2.1: machine info at start (hardware.js), LatentSync (only with a capable NVIDIA card), GFPGAN face enhancement for Wav2Lip
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { spawnSync } from "node:child_process";
import { EventEmitter as EE } from "node:events";
import * as H from "../src/utils/hardware.js";
import * as L from "../src/pipeline/latentSyncSetup.js";
import * as G from "../src/pipeline/gfpganSetup.js";
import * as W from "../src/pipeline/wav2lipSetup.js";
import config from "../src/config.js";
const defaults = () => config.defaults;

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const ok = (stdout) => ({ status: 0, stdout });

console.log("hardware.js — processor, memory, graphics at start");
await test("nvidia-smi output: names and memory (MiB → GB); the largest card is chosen; garbage is ignored", () => {
  assert.deepEqual(H.parseNvidiaSmi("NVIDIA GeForce RTX 3090, 24576\nNVIDIA T400, 2048\n"), [{ name: "NVIDIA GeForce RTX 3090", vramGb: 24 }, { name: "NVIDIA T400", vramGb: 2 }]);
  assert.deepEqual(H.parseNvidiaSmi("NVIDIA A, [N/A]"), [{ name: "NVIDIA A", vramGb: null }]);
  assert.deepEqual(H.parseNvidiaSmi("No devices were found"), []); assert.deepEqual(H.parseNvidiaSmi(""), []);
  const g = H.gpuInfo({ run: (c) => (c === "nvidia-smi" ? ok("A, 8192\nB, 24576\n") : { status: 1 }), platform: "linux" });
  assert.deepEqual(g, { nvidia: true, name: "B", vramGb: 24, others: [] });
});
await test("no NVIDIA: the other adapters are read per platform; a missing probe means 'none'", () => {
  const lspci = "00:02.0 VGA compatible controller: Intel Corporation UHD Graphics 620 (rev 07)\n00:1f.3 Audio device: Intel\n";
  const g = H.gpuInfo({ run: (c) => (c === "lspci" ? ok(lspci) : { status: 1 }), platform: "linux" });
  assert.equal(g.nvidia, false); assert.equal(g.name, "Intel Corporation UHD Graphics 620");
  const w = H.gpuInfo({ run: (c) => (c === "powershell" ? ok("AMD Radeon(TM) Graphics\nMicrosoft Basic Display Adapter\n") : { error: new Error("x") }), platform: "win32" });
  assert.equal(w.name, "AMD Radeon(TM) Graphics"); assert.equal(w.others.length, 1);
  const m = H.gpuInfo({ run: (c) => (c === "system_profiler" ? ok("Graphics/Displays:\n    Apple M2:\n      Chipset Model: Apple M2\n") : { status: 1 }), platform: "darwin" });
  assert.equal(m.name, "Apple M2");
  const none = H.gpuInfo({ run: () => ({ error: new Error("ENOENT") }), platform: "win32" }); assert.deepEqual(none, { nvidia: false, name: "", vramGb: null, others: [] });
});
await test("three lines, one per kind: processor, memory, graphics", () => {
  const cpus = () => [{ model: "AMD  Ryzen 5   5600" }, { model: "x" }];
  const lines = H.hardwareLines({ cpus, totalmem: () => 15.4 * 1024 ** 3, gpu: { nvidia: false, name: "", vramGb: null, others: [] } });
  assert.deepEqual(lines.map((l) => l.kind), ["cpu", "ram", "gpu"]);
  assert.match(lines[0].text, /AMD Ryzen 5 5600 — 2 logical cores/); assert.match(lines[1].text, /15\.4 GB/); assert.match(lines[2].text, /none found/);
  assert.match(H.hardwareLines({ cpus, totalmem: () => 2 ** 33, gpu: { nvidia: true, name: "RTX 4070", vramGb: 12, others: [] } })[2].text, /RTX 4070 — 12 GB video memory/);
  assert.match(H.hardwareLines({ cpus, totalmem: () => 2 ** 33, gpu: { nvidia: false, name: "Intel UHD", vramGb: null, others: ["Intel UHD", "x"] } })[2].text, /Intel UHD \(\+1 more\) — not NVIDIA/);
  assert.match(H.hardwareLines({ cpus: () => { throw new Error("no"); }, totalmem: () => 2 ** 33, gpu: { nvidia: false, name: "", vramGb: null, others: [] } })[0].text, /unknown processor — \? logical cores/);
});

console.log("latentSyncSetup.js — offered only when the card can run it");
await test("which version a card can run: none without a known NVIDIA card or with too little memory; 1.5 from 8 GB; 1.6 from 18 GB", () => {
  const v = (nvidia, vramGb) => L.latentSyncVariant({ nvidia, vramGb })?.id ?? null;
  assert.equal(v(false, null), null); assert.equal(v(false, 24), null); assert.equal(v(true, null), null);
  assert.equal(v(true, 4), null); assert.equal(v(true, 6), null); assert.equal(v(true, 8), "1.5"); assert.equal(v(true, 12), "1.5");
  assert.equal(v(true, 17.9), "1.6"); assert.equal(v(true, 18), "1.6"); assert.equal(v(true, 24), "1.6");
  assert.equal(L.latentSyncAvailable({ nvidia: true, vramGb: 8 }), true); assert.equal(L.latentSyncAvailable({}), false); assert.equal(L.latentSyncAvailable(), false);
});
await test("the engine menu: absent without a capable card (Wav2Lip is used directly); with one, LatentSync is listed with the card's name and the right version", () => {
  assert.equal(L.localEngineChoices({ nvidia: false, vramGb: null, name: "Intel UHD" }), null); assert.equal(L.localEngineChoices({ nvidia: true, vramGb: 4, name: "GTX 1650" }), null); assert.equal(L.localEngineChoices(), null);
  const m = L.localEngineChoices({ nvidia: true, vramGb: 12, name: "RTX 3060" });
  assert.deepEqual(m.map((x) => x.value), ["wav2lip", "latentsync", null]); assert.match(m[1].name, /LatentSync 1\.5.*RTX 3060 \(12 GB\)/);
  assert.match(L.localEngineChoices({ nvidia: true, vramGb: 24, name: "RTX 4090" })[1].name, /LatentSync 1\.6/);
});
await test("install plan: clone → pinned commit → environment → requirements → weights of the chosen version; existing folder is not moved; own repo is used", () => {
  assert.match(L.LATENTSYNC_COMMIT, /^[0-9a-f]{40}$/);
  const base = { cmd: "py", args: ["-3.10"] };
  const c = L.setupCommands({ dir: "/m/latentsync", base, variant: L.LATENTSYNC_VARIANTS["1.5"], pin: L.LATENTSYNC_COMMIT, repo: "https://github.com/me/LatentSync" });
  assert.deepEqual(c.map((x) => x.cmd === "git" ? x.args[0] : x.args.includes("venv") ? "venv" : x.args.includes("-r") ? "pip" : "weights"), ["clone", "checkout", "venv", "pip", "weights"]);
  assert.equal(c[0].args[1], "https://github.com/me/LatentSync"); assert.equal(c[1].args[1], L.LATENTSYNC_COMMIT);
  assert.deepEqual(c[3].args.slice(-3), ["install", "-r", "requirements.txt"]);
  assert.match(c[4].args[1], /ByteDance\/LatentSync-1\.5/); assert.match(c[4].args[1], /latentsync_unet\.pt/); assert.match(c[4].args[1], /whisper\/tiny\.pt/);
  assert.ok(!L.setupCommands({ dir: "/m/l", base, variant: L.LATENTSYNC_VARIANTS["1.6"], haveRepo: true, pin: L.LATENTSYNC_COMMIT }).some((x) => x.args[0] === "checkout"));
  assert.ok(L.setupCommands({ dir: "/m/l", base, variant: L.LATENTSYNC_VARIANTS["1.6"], envExists: true, haveRepo: true }).length === 2, "only packages + weights remain");
  assert.match(L.weightsCommand({ dir: "/m/l", variant: L.LATENTSYNC_VARIANTS["1.6"], py: "p" }).args[1], /LatentSync-1\.6/);
});
await test("Python: 3.10 or 3.11 are accepted, 3.12 is not (mediapipe)", () => {
  const cand = [{ cmd: "a", args: [] }];
  const run = (v) => (c, a) => (a.some((x) => String(x).includes("version")) || a.includes("-c") ? { status: 0, stdout: `${v}\n` } : { status: 0, stdout: "" });
  assert.equal(L.findLatentSyncPython({ run: run("3.12"), candidates: cand }), null);
  assert.equal(L.findLatentSyncPython({ run: run("3.11"), candidates: cand })?.version, "3.11");
});
await test("check: reports missing code, weights and environment; ok when all are there", () => {
  const d = tmp("ls-"); const dir = path.join(d, "latentsync");
  let c = L.checkLatentSync({ dir }); assert.equal(c.ok, false); assert.ok(c.problems.some((p) => /inference\.py/.test(p))); assert.equal(c.weights.length, 2);
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true }); fs.writeFileSync(path.join(dir, "scripts", "inference.py"), "");
  fs.mkdirSync(path.join(dir, "checkpoints", "whisper"), { recursive: true });
  fs.writeFileSync(path.join(dir, "checkpoints", "whisper", "tiny.pt"), Buffer.alloc(31e6));
  const big = path.join(dir, "checkpoints", "latentsync_unet.pt"); fs.writeFileSync(big, "tiny"); // too small = not a real download
  c = L.checkLatentSync({ dir, run: () => ({ status: 0, stdout: "x" }) }); assert.deepEqual(c.weights.map((w) => w.hf), ["latentsync_unet.pt"]);
  c = L.checkLatentSync({ dir, run: () => ({ status: 0, stdout: "x" }), files: [{ rel: path.join("checkpoints", "whisper", "tiny.pt"), hf: "w", minBytes: 1 }] });
  assert.ok(c.problems.every((p) => !/weights/.test(p)));
  const py = c.envPython; fs.mkdirSync(path.dirname(py), { recursive: true }); fs.writeFileSync(py, "");
  c = L.checkLatentSync({ dir, run: (cmd, a) => ({ status: a.join(" ").includes("import diffusers") ? 1 : 0, stdout: "x" }), files: [] });
  assert.ok(c.problems.some((p) => /lacks packages: diffusers/.test(p)));
  c = L.checkLatentSync({ dir, run: () => ({ status: 0, stdout: "x" }), files: [] }); assert.equal(c.ok, true); assert.ok(c.python);
});
await test("run: one clip after another, results in done/, existing results skipped, failures explained, memory error understood", async () => {
  const d = tmp("lsr-"); const dir = path.join(d, "l"); const clips = path.join(d, "c"); fs.mkdirSync(dir); fs.mkdirSync(path.join(clips, "done"), { recursive: true });
  const calls = [];
  const spawnFn = (cmd, args, o) => {
    calls.push({ args, cwd: o.cwd });
    const p = new EE(); p.stdout = new EE(); p.stderr = new EE(); const out = args[args.indexOf("--video_out_path") + 1];
    setImmediate(() => {
      if (/seg_002/.test(out)) { p.stderr.emit("data", "torch.cuda.OutOfMemoryError: CUDA out of memory"); return p.emit("close", 1); }
      if (/seg_003/.test(out)) { p.stderr.emit("data", "boom"); return p.emit("close", 1); }
      fs.writeFileSync(out, "x"); p.emit("close", 0);
    });
    return p;
  };
  fs.writeFileSync(path.join(clips, "done", "seg_004.mp4"), "old");
  const list = [1, 2, 3, 4].map((n) => ({ n, file: `seg_00${n}.mp4`, audio: `seg_00${n}_audio.mp3` }));
  const seen = [];
  const r = await L.runLatentSync({ dir, python: { cmd: "py", args: ["-3"] }, variant: L.LATENTSYNC_VARIANTS["1.5"], clipsDir: clips, clips: list, spawnFn, onProgress: (x) => seen.push(x.n) });
  assert.deepEqual(r.done, [1]); assert.deepEqual(r.skipped, [4]); assert.equal(r.failed.length, 2);
  assert.match(r.failed[0].error, /ran out of memory/); assert.equal(r.failed[1].error, "boom");
  assert.equal(calls.length, 3); assert.equal(calls[0].cwd, dir); assert.ok(calls[0].args.includes("configs/unet/stage2.yaml".split("/").join(path.sep))); assert.deepEqual(seen, [1, 2, 3]);
  assert.ok(fs.existsSync(path.join(clips, "_error_latentsync_3.log"))); assert.ok(!fs.existsSync(path.join(clips, "done", "seg_002.mp4")));
  const stop = await L.runLatentSync({ dir, python: { cmd: "py", args: [] }, variant: L.LATENTSYNC_VARIANTS["1.6"], clipsDir: clips, clips: list.slice(0, 1), spawnFn, shouldStop: () => true });
  assert.deepEqual(stop.done, []);
});

console.log("gfpganSetup.js + wav2lip_io.py — optional face enhancement");
await test("the setting is off by default; the helper's environment names the weights; the weights entry has its SHA-256 and size", () => {
  assert.equal(defaults().wav2lipEnhance, "off", "GFPGAN makes human faces waxy: off by default");
  assert.equal(G.enhanceOn({}), false); assert.equal(G.enhanceOn({ wav2lipEnhance: "off" }), false); assert.equal(G.enhanceOn({ wav2lipEnhance: "on" }), true, "the old saved value 'on' still means enabled");
  assert.deepEqual(["off", "standard", "high", "maximum"].map((k) => G.enhanceWeight({ wav2lipEnhance: k })), [null, 0.5, 0.7, 1]);
  assert.equal(G.enhanceLevelOf({}), "off"); assert.equal(G.enhanceLevelOf({ wav2lipEnhance: "on" }), "high"); assert.equal(G.enhanceLevelOf({ wav2lipEnhance: "zzz" }), "off");
  const w = Object.values(G.ENHANCE).map((e) => e.weight).filter((x) => x !== null).sort((a, b) => a - b); assert.equal(G.GFPGAN_WEIGHT, w[0], "when someone turns it on without choosing, the gentlest strength is used (it is off by default)");
  assert.equal(G.enhanceEnv("/w").AWASIL_GFPGAN, path.join("/w", "checkpoints", "GFPGANv1.4.pth")); assert.equal(G.enhanceEnv("/w", 0.7).AWASIL_GFPGAN_WEIGHT, "0.7");
  assert.match(G.GFPGAN_FILE.sha256, /^[0-9a-f]{64}$/); assert.equal(G.GFPGAN_FILE.size, 348632874); assert.match(G.GFPGAN_FILE.urls[0], /^https:\/\/github\.com\/TencentARC\/GFPGAN\/releases\//);
  assert.equal(defaults().latentSyncCommit, ""); assert.equal(defaults().latentSyncRepo, "");
});
await test("install plan: build tools, then packages with torch/torchvision pinned together (pip must not replace torch); CPU index only without a card", () => {
  const cpu = G.setupCommands({ dir: "/m/wav2lip", nvidia: false }); const gpu = G.setupCommands({ dir: "/m/wav2lip", nvidia: true });
  assert.deepEqual(cpu[0].args.slice(-2), ["setuptools", "wheel"]);
  assert.ok(cpu[1].args.includes("--no-build-isolation")); assert.ok(cpu[1].args.includes("torch>=2.1,<2.6") && cpu[1].args.includes("torchvision>=0.16,<0.21")); assert.ok(cpu[1].args.includes("gfpgan") && cpu[1].args.includes("numpy<2"));
  assert.ok(cpu[1].args.includes(W.TORCH_CPU_INDEX)); assert.ok(!gpu[1].args.includes(W.TORCH_CPU_INDEX));
  assert.ok(cpu[0].cmd.includes("wav2lip-env"));
});
await test("basicsr fix: the removed torchvision import is replaced (Windows and Linux layouts); idempotent; reports when basicsr is absent", () => {
  const bad = "import cv2\nfrom torchvision.transforms.functional_tensor import rgb_to_grayscale\nx = 1\n";
  for (const rel of [path.join("Lib", "site-packages"), path.join("lib", "python3.11", "site-packages")]) {
    const env = tmp("bs-"); const f = path.join(env, rel, "basicsr", "data", "degradations.py"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bad);
    assert.equal(G.findBasicsrDegradations(env), f);
    assert.deepEqual(G.patchBasicsr(env), { ok: true, changed: true });
    assert.equal(fs.readFileSync(f, "utf8"), "import cv2\nfrom torchvision.transforms.functional import rgb_to_grayscale\nx = 1\n");
    assert.deepEqual(G.patchBasicsr(env), { ok: true, changed: false });
  }
  const none = G.patchBasicsr(tmp("nb-")); assert.equal(none.ok, false); assert.match(none.reason, /not found/);
});
await test("check: weights must have the exact size; the environment must have the packages", () => {
  const dir = tmp("gc-"); let c = G.checkGfpgan({ dir });
  assert.equal(c.ok, false); assert.ok(c.problems.some((p) => /weights/.test(p))); assert.ok(c.problems.some((p) => /Wav2Lip Python environment/.test(p)));
  fs.mkdirSync(path.join(dir, "checkpoints"), { recursive: true }); fs.writeFileSync(path.join(dir, "checkpoints", "GFPGANv1.4.pth"), "short");
  assert.ok(G.checkGfpgan({ dir }).problems.some((p) => /weights/.test(p)));
  fs.truncateSync(path.join(dir, "checkpoints", "GFPGANv1.4.pth"), G.GFPGAN_FILE.size); // sparse file of the exact size
  const py = G.checkGfpgan({ dir }).problems; assert.ok(!py.some((p) => /weights/.test(p)));
  const envPy = path.join(path.dirname(dir), "wav2lip-env", process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "python.exe" : "python");
  fs.mkdirSync(path.dirname(envPy), { recursive: true }); fs.writeFileSync(envPy, "");
  c = G.checkGfpgan({ dir, run: (cmd, a) => ({ status: a.join(" ").includes("import gfpgan") ? 1 : 0, stdout: "x" }) }); assert.ok(c.problems.some((p) => /lacks packages: gfpgan/.test(p)));
  assert.equal(G.checkGfpgan({ dir, run: () => ({ status: 0, stdout: "x" }) }).ok, true);
  fs.rmSync(path.join(path.dirname(dir), "wav2lip-env"), { recursive: true, force: true });
});
await test("running Wav2Lip passes the enhancement environment to the helper only when the picture patch is in", async () => {
  const FAKE = ["import numpy as np", "import torch, face_detection", "def main():", "\tvideo_stream = cv2.VideoCapture(args.face)", "\tfps = video_stream.get(cv2.CAP_PROP_FPS)",
    "\t\t\tout = cv2.VideoWriter('temp/result.avi', ", "\t\t\t\t\t\t\t\t\tcv2.VideoWriter_fourcc(*'DIVX'), fps, (frame_w, frame_h))", "\t\t\tf[y1:y2, x1:x2] = p", "\t\t\tout.write(f)", "\tout.release()", "",
    "\tcommand = 'ffmpeg -y -i {} -i {} -strict -2 -q:v 1 {}'.format(args.audio, 'temp/result.avi', args.outfile)", "\tsubprocess.call(command, shell=platform.system() != 'Windows')", ""].join("\n");
  const d = tmp("w2e-"); const dir = path.join(d, "w"); const clips = path.join(d, "l"); fs.mkdirSync(dir); fs.mkdirSync(path.join(clips, "done"), { recursive: true });
  const envs = [];
  const spawnFn = (cmd, args, o) => { envs.push({ ...o.env }); const p = new EE(); p.stdout = new EE(); p.stderr = new EE(); const out = args[args.indexOf("--outfile") + 1]; setImmediate(() => { fs.writeFileSync(out, "x"); p.emit("close", 0); }); return p; };
  const one = [{ n: 1, file: "seg_001.mp4", audio: "a.mp3" }];
  fs.writeFileSync(path.join(dir, "inference.py"), FAKE);
  await W.runWav2Lip({ dir, python: { cmd: "py", args: [] }, clipsDir: clips, clips: one, spawnFn, extraEnv: G.enhanceEnv(dir) });
  assert.equal(envs[0].AWASIL_GFPGAN, undefined, "v1.3.0: stage 1 (the network) runs WITHOUT the enhancement — its crops are the raw network output");
  assert.ok(envs.some((e) => e.AWASIL_GFPGAN === G.gfpganModelPath(dir)), "the enhancement is passed to the stage that applies it (here: the one-process fallback, because the fake stage 1 saved no crops)");
  fs.rmSync(path.join(clips, "done", "seg_001.mp4")); fs.rmSync(path.join(clips, "_cache"), { recursive: true, force: true }); fs.writeFileSync(path.join(dir, "inference.py"), "print(1)\n");
  envs.length = 0;
  await W.runWav2Lip({ dir, python: { cmd: "py", args: [] }, clipsDir: clips, clips: one, spawnFn, extraEnv: G.enhanceEnv(dir) });
  assert.ok(envs.length && envs.every((e) => e.AWASIL_GFPGAN === undefined), "no patch → the helper is not used → no enhancement variables");
});
const havePy = (() => { const r = spawnSync("python3", ["-c", "import cv2, numpy"], { encoding: "utf8" }); return !r.error && r.status === 0; })();
if (!havePy) console.log("  - wav2lip_io.py enhancement test skipped (needs python3 with cv2 + numpy)");
else await test("wav2lip_io.enhance: the face comes back unchanged when the enhancement is off, or when its weights/packages are unusable (never stops the lip-sync)", () => {
  const helper = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "src", "pipeline");
  const code = `import sys, os, json; sys.path.insert(0, ${JSON.stringify(helper)})\nimport numpy as np, importlib\n` +
    `os.environ.pop('AWASIL_GFPGAN', None); import wav2lip_io as W\nf = np.full((40, 30, 3), 90, np.uint8)\na = W.enhance(f).tolist() == f.tolist()\n` +
    `os.environ['AWASIL_GFPGAN'] = '/no/such/file.pth'; W._restorer.clear(); b = W.enhance(f).tolist() == f.tolist()\nm = W.blend(f, f); print(json.dumps({'off': a, 'bad': b, 'blend': m.shape == f.shape}))`;
  const r = spawnSync("python3", ["-I", "-c", code], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr);
  const last = JSON.parse(r.stdout.trim().split("\n").pop()); assert.deepEqual(last, { off: true, bad: true, blend: true });
  assert.match(r.stdout, /face enhancement is OFF/);
});

console.log(`\n${passed} test(s) passed`);
