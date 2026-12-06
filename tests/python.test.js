// Which Python runs the local-voice script? Simulates the failure seen on a real Windows machine:
// `python` starts an interpreter without torch, while `py -3` is the one pip installed into.
import assert from "node:assert/strict";
const { pickPython, pythonCandidates } = await import("../src/utils/python.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }

// a fake machine: interpreters by command line → { exe, modules }
const machine = (spec) => (cmd, args) => {
  const key = [cmd, ...args.slice(0, args.indexOf("-c"))].join(" ");
  const it = spec[key];
  if (!it) return { error: new Error("ENOENT"), status: null };
  const code = args[args.indexOf("-c") + 1];
  if (code.startsWith("import sys")) return { status: 0, stdout: it.exe + "\n" };
  const mod = code.replace("import ", "").trim();
  return { status: it.modules.includes(mod) ? 0 : 1, stdout: "" };
};
const C = (cmd, ...args) => ({ cmd, args });
const NEED = ["torch", "transformers", "scipy"];

await test("the interpreter that really has the modules is chosen, even if a bare `python` comes first and lacks them", () => {
  const run = machine({
    python: { exe: "C:\\Python312\\python.exe", modules: ["scipy"] },
    "py -3": { exe: "C:\\Python313\\python.exe", modules: ["torch", "transformers", "scipy"] },
  });
  const r = pickPython(NEED, { candidates: [C("python"), C("py", "-3")], run });
  assert.equal(r.ok, true); assert.equal(r.python.exe, "C:\\Python313\\python.exe"); assert.deepEqual(r.python.args, ["-3"]);
  assert.equal(r.found.length, 2); assert.deepEqual(r.found[0].missing, ["torch", "transformers"]);
});
await test("none has them → ok:false, every interpreter listed with what it lacks (for an exact install command)", () => {
  const run = machine({ python: { exe: "A", modules: [] }, "py -3": { exe: "B", modules: ["scipy"] } });
  const r = pickPython(NEED, { candidates: [C("python"), C("py", "-3")], run });
  assert.equal(r.ok, false); assert.deepEqual(r.found.map((f) => [f.exe, f.missing.length]), [["A", 3], ["B", 2]]);
});
await test("missing commands are skipped; the same interpreter reached by two names is listed once", () => {
  const run = machine({ python3: { exe: "SAME", modules: [] }, python: { exe: "SAME", modules: [] } });
  const r = pickPython(NEED, { candidates: [C("py", "-3"), C("python3"), C("python")], run });
  assert.equal(r.found.length, 1);
  assert.deepEqual(pickPython(NEED, { candidates: [C("nothing")], run }), { ok: false, found: [] });
});
await test("DUB_PYTHON is tried first; the Windows list starts with the py launcher, the others with python3", () => {
  process.env.DUB_PYTHON = "D:\\custom\\python.exe";
  assert.deepEqual(pythonCandidates()[0], { cmd: "D:\\custom\\python.exe", args: [] });
  delete process.env.DUB_PYTHON;
  const first = pythonCandidates()[0];
  assert.ok(process.platform === "win32" ? first.cmd === "py" : first.cmd === "python3");
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
