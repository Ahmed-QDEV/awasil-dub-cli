// The local Fish model helper: the commands it suggests, and the download with an injected Python (nothing is downloaded here).
import assert from "node:assert/strict";
import path from "node:path";
import { EventEmitter } from "node:events";

const F = await import("../src/utils/fishLocal.js");
let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }

await test("suggested commands: install, download into the chosen folder, and where the server comes from — and never a key", () => {
  const c = F.suggestCommands("models/x").join("\n");
  assert.match(c, /pip install -U huggingface_hub/); assert.match(c, /fishaudio\/s2-pro/); assert.ok(c.includes(path.resolve(F.resolveDir("models/x"))));
  assert.match(c, /github\.com\/fishaudio\/fish-speech/); assert.ok(!/sk-|Bearer/i.test(c));
});
const fakePython = (exitCode) => ({ ok: true, python: { cmd: "py", args: ["-3"], exe: "C:\\Python313\\python.exe" }, found: [] });
const spawnExit = (code, log) => (cmd, args) => { log.push([cmd, args]); const e = new EventEmitter(); setImmediate(() => e.emit("close", code)); return e; };

await test("download runs the chosen Python with snapshot_download for the right repo and folder", async () => {
  const log = [];
  const r = await F.downloadFishModel({ dir: "models/x", pick: () => fakePython(), spawnFn: spawnExit(0, log) });
  assert.equal(r.ok, true); assert.equal(log[0][0], "py"); assert.deepEqual(log[0][1].slice(0, 2), ["-3", "-c"]);
  assert.match(log[0][1][2], /snapshot_download\(repo_id='fishaudio\/s2-pro'/); assert.ok(log[0][1][2].includes(F.resolveDir("models/x")));
});
await test("no Python with huggingface_hub → nothing runs and the reason says what to install; a failed download explains the licence/login step", async () => {
  const log = [];
  let r = await F.downloadFishModel({ pick: () => ({ ok: false, found: [{ exe: "A", missing: ["huggingface_hub"] }] }), spawnFn: spawnExit(0, log) });
  assert.equal(r.ok, false); assert.match(r.reason, /pip install -U huggingface_hub/); assert.equal(log.length, 0);
  r = await F.downloadFishModel({ pick: () => fakePython(), spawnFn: spawnExit(1, log) });
  assert.equal(r.ok, false); assert.match(r.reason, /licence/); assert.match(r.reason, /huggingface-cli login/);
  r = await F.downloadFishModel({ pick: () => ({ ok: false, found: [] }), spawnFn: spawnExit(0, log) });
  assert.match(r.reason, /Python was not found/);
});

await test("v1.5.2: with a runner the download goes through it (page / agent progress); a runner error or a non-zero status is a failed download", async () => {
  const calls = [];
  const run = (res) => async (cmd, args) => { calls.push([cmd, args]); return res; };
  let r = await F.downloadFishModel({ dir: "models/x", pick: () => fakePython(), run: run({ status: 0 }), spawnFn: () => { throw new Error("must not spawn"); } });
  assert.equal(r.ok, true); assert.equal(calls[0][0], "py"); assert.match(calls[0][1][2], /snapshot_download/);
  r = await F.downloadFishModel({ pick: () => fakePython(), run: run({ status: 3 }) });
  assert.equal(r.ok, false); assert.match(r.reason, /exit 3/);
  r = await F.downloadFishModel({ pick: () => fakePython(), run: run({ status: null, error: new Error("x") }) });
  assert.equal(r.ok, false); assert.match(r.reason, /exit -1/);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
