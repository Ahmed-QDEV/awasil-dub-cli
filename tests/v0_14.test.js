// v0.14.0 — (1) Seed-VC gets its own Python environment (Python 3.13 cannot install the pinned PyTorch 2.4.0)  (2) the speed-up cap default is 1.5
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v0_14-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
delete process.env.DUB_PYTHON;
const S = await import("../src/pipeline/seedVcSetup.js");
const { default: config, SETTINGS_VERSION } = await import("../src/config.js");
const { migrateSettings, getSettings } = await import("../src/settings.js");
const { planSchedule } = await import("../src/pipeline/schedule.js");
const { buildTimeline } = await import("../src/pipeline/timeline.js");
const { buildScript } = await import("../src/pipeline/promptBuilder.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exit(1); } }
const fakeRun = (table) => (cmd, args) => {   // table: "cmd args" → version ("" = cannot run)
  const key = [cmd, ...args.filter((a) => a !== "-c" && !String(a).includes("sys.version_info"))].join(" ");
  const v = table[key];
  return v ? { status: 0, stdout: `${v}\n` } : { status: 1, error: new Error("no") };
};

console.log("Python for Seed-VC");
await test("only 3.10–3.12 are accepted, 3.10 first (the project's own suggestion), then 3.11, then 3.12", () => {
  assert.deepEqual(S.SEEDVC_PYTHON_OK, ["3.10", "3.11", "3.12"]);
  const cands = [{ cmd: "python", args: [] }, { cmd: "py", args: ["-3.12"] }, { cmd: "py", args: ["-3.11"] }, { cmd: "py", args: ["-3.10"] }];
  const run = fakeRun({ python: "3.13", "py -3.12": "3.12", "py -3.11": "3.11", "py -3.10": "3.10" });
  assert.deepEqual(S.findCompatiblePython({ run, candidates: cands }).args, ["-3.10"]);
  assert.deepEqual(S.findCompatiblePython({ run: fakeRun({ python: "3.13", "py -3.12": "3.12", "py -3.11": "3.11" }), candidates: cands }).version, "3.11");
  assert.equal(S.findCompatiblePython({ run: fakeRun({ python: "3.13", "py -3.12": "3.12" }), candidates: cands }).version, "3.12");
});
await test("the maintainer's case — only Python 3.13 (and 3.9, 3.14) → none is suitable", () => {
  const cands = [{ cmd: "python", args: [] }, { cmd: "python3", args: [] }, { cmd: "py", args: ["-3.9"] }];
  assert.equal(S.findCompatiblePython({ run: fakeRun({ python: "3.13", python3: "3.14", "py -3.9": "3.9" }), candidates: cands }), null);
  assert.equal(S.pythonVersionOf({ cmd: "x", args: [] }, () => ({ status: 1, error: new Error("x") })), "");
});
await test("candidates: the py launcher names on Windows, python3.x elsewhere; DUB_PYTHON first", () => {
  assert.deepEqual(S.versionedCandidates("win32").slice(0, 3), [{ cmd: "py", args: ["-3.10"] }, { cmd: "py", args: ["-3.11"] }, { cmd: "py", args: ["-3.12"] }]);
  assert.deepEqual(S.versionedCandidates("linux").slice(0, 2), [{ cmd: "python3.10", args: [] }, { cmd: "python3.11", args: [] }]);
  process.env.DUB_PYTHON = "C:\\Py310\\python.exe";
  try { assert.equal(S.versionedCandidates("win32")[0].cmd, "C:\\Py310\\python.exe"); } finally { delete process.env.DUB_PYTHON; }
});
await test("environment paths: models/seed-vc-env beside the code; Scripts\\python.exe on Windows, bin/python elsewhere", () => {
  const dir = path.join("X", "models", "seed-vc");
  assert.equal(S.seedVcEnvDir(dir), path.join("X", "models", "seed-vc-env"));
  assert.equal(S.envPythonOf("E", "win32"), path.join("E", "Scripts", "python.exe"));
  assert.equal(S.envPythonOf("E", "linux"), path.join("E", "bin", "python"));
});
await test("setupCommands with an environment: clone → (pinned checkout) → venv from the chosen Python → pip with the ENVIRONMENT's python; without one: exactly as before", () => {
  const base = { cmd: "py", args: ["-3.10"] };
  const c = S.setupCommands({ dir: "D", commit: "abcdef1234567890", env: { dir: "E", base, exists: false }, platform: "win32" });
  assert.deepEqual(c.map((x) => x.label.split(" ")[0]), ["download", "use", "make", "install"]);
  assert.deepEqual([c[2].cmd, c[2].args], ["py", ["-3.10", "-m", "venv", "E"]]);
  assert.deepEqual([c[3].cmd, c[3].args, c[3].cwd], [path.join("E", "Scripts", "python.exe"), ["-m", "pip", "install", "-r", "requirements-awasil.txt"], "D"]);
  const again = S.setupCommands({ dir: "D", have: true, env: { dir: "E", base, exists: true }, platform: "linux" });
  assert.equal(again.length, 1, "code there + environment there → only pip");
  assert.equal(again[0].cmd, path.join("E", "bin", "python"));
  const old = S.setupCommands({ dir: "D", python: { cmd: "py", args: ["-3"] }, have: true });
  assert.deepEqual([old[0].cmd, old[0].args], ["py", ["-3", "-m", "pip", "install", "-r", "requirements-awasil.txt"]]);
});
await test("planSetup: base found / Python missing (needPython) / environment already there", () => {
  const dir = path.join(tmp, "models", "seed-vc");
  const run = fakeRun({ "py -3.11": "3.11" });
  const a = S.planSetup({ dir, run, platform: "win32", candidates: [{ cmd: "py", args: ["-3.11"] }] });
  assert.deepEqual([a.needPython, a.envExists, a.base.version], [false, false, "3.11"]);
  assert.ok(a.cmds.some((c) => c.args.includes("venv")));
  const b = S.planSetup({ dir, run: fakeRun({ python: "3.13" }), platform: "win32", candidates: [{ cmd: "python", args: [] }] });
  assert.deepEqual([b.needPython, b.base], [true, null]);
  assert.ok(b.cmds.some((c) => c.cmd === "py" && c.args.includes("-3.10")), "the commands shown name the Python 3.10 that will be installed");
  const envPy = S.envPythonOf(S.seedVcEnvDir(dir), "win32");
  fs.mkdirSync(path.dirname(envPy), { recursive: true }); fs.writeFileSync(envPy, "");
  const c = S.planSetup({ dir, run: fakeRun({}), platform: "win32", candidates: [] });
  assert.deepEqual([c.needPython, c.envExists, c.base], [false, true, null]);
  assert.ok(!c.cmds.some((x) => x.args.includes("venv")));
  assert.deepEqual(S.seedVcCandidates(dir, "win32")[0], { cmd: envPy, args: [] }, "the environment's Python is tried first when checking Seed-VC");
  assert.ok(!S.seedVcCandidates(path.join(tmp, "other", "seed-vc"), "win32").some((x) => x.cmd.includes("seed-vc-env")));
});
await test("the Python install command: winget, Python 3.10, no questions asked by winget itself (the tool asked the maintainer first)", () => {
  const c = S.pythonInstallCommand();
  assert.deepEqual(c.args, ["install", "-e", "--id", "Python.Python.3.10", "--accept-package-agreements", "--accept-source-agreements"]);
  assert.equal(S.hasWinget(() => ({ status: 0 })), true);
  assert.equal(S.hasWinget(() => ({ status: 1, error: new Error("x") })), false);
});

console.log("speed-up cap");
await test("the default is 1.5; settings version 4", () => {
  assert.equal(config.defaults.tempoCap, 1.5); assert.equal(SETTINGS_VERSION, 5);
});
await test("a saved 1.35 (the old default) becomes 1.5; any other saved value is a choice and stays; models still migrate from version 1", () => {
  const a = migrateSettings({ settingsVersion: 2, tempoCap: 1.35, whisperModel: "small" });
  assert.deepEqual([a.settings.tempoCap, a.settings.whisperModel, a.settings.settingsVersion, a.changed], [1.5, "medium", 5, true]); // a saved "small" becomes "medium" at settings version 5 (models below medium are not offered any more)
  assert.equal(migrateSettings({ settingsVersion: 2, tempoCap: 1.2 }).settings.tempoCap, 1.2);
  assert.equal(migrateSettings({ settingsVersion: 2, tempoCap: 1.8 }).settings.tempoCap, 1.8);
  const old = migrateSettings({ tempoCap: 1.35, whisperModel: "medium", detectModel: "small" }).settings;
  assert.deepEqual([old.tempoCap, old.whisperModel, old.detectModel], [1.5, "large-v3", "large-v3"]);
  assert.equal(migrateSettings({ settingsVersion: 4, tempoCap: 1.35 }).settings.tempoCap, 1.35, "a file already at the current version is never touched again");
  fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ settingsVersion: 2, tempoCap: 1.35, silenceDb: -30 }));
  const g = getSettings();
  assert.deepEqual([g.tempoCap, g.silenceDb], [1.5, -30]);
  assert.equal(JSON.parse(fs.readFileSync(process.env.DUB_SETTINGS_PATH, "utf8")).tempoCap, 1.5, "written back once");
});
await test("with the cap 1.5 a sentence that needs ×1.45 now fits; one that needs ×1.71 is still cut (the maintainer's L013 needs a shorter translation or a cap of 1.8)", () => {
  const ev = buildTimeline(buildScript([{ id: "a", lang: "en", start: 0, end: 3, text: "a" }, { id: "k", lang: "ar", start: 3.2, end: 4, text: "" }, { id: "b", lang: "en", start: 4.2, end: 5.4, text: "b" }, { id: "k2", lang: "ar", start: 6.4, end: 8, text: "" }]), new Map([["L001", "x"], ["L002", "y"]]));
  // room of the first = 3.2 − 0.06 = 3.14 s (it may use the pause), of the second = 6.4 − 0.06 − 4.2 = 2.14 s
  const urdu = (a, b) => new Map([["u0001", a], ["u0002", b], ["u0003", 1]]);
  const S = { guard: 0.06, minGap: 0.12, audioDuration: 20, mode: "fit" };
  const needs145 = urdu(3.14 * 1.45, 2.14 * 1.71);
  const old = planSchedule(ev, needs145, { ...S, cap: 1.35 });
  const now = planSchedule(ev, needs145, { ...S, cap: 1.5 });
  assert.equal(old[0].status, "cut"); assert.equal(now[0].status, "sped"); assert.ok(Math.abs(now[0].tempo - 1.45) < 1e-9, now[0].tempo);
  assert.equal(now[1].status, "cut", "×1.71 does not fit under 1.5 either");
  assert.equal(planSchedule(ev, needs145, { ...S, cap: 1.8 })[1].status, "sped");
});
console.log(`\n${passed} tests passed`);
