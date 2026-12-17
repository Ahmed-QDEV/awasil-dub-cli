// v1.5.2: the update screen (workflow/updateScreen.js) with the real ui.js (stubbed chalk/inquirer) and a fake update engine: what is shown, what is asked, what is (not) done.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokeupd-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module", version: "0.0.0" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs"); process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");

const { updateScreen } = await import(pathToFileURL(path.join(proj, "src", "workflow", "updateScreen.js")).href);
const { setAgentMode } = await import(pathToFileURL(path.join(proj, "src", "utils", "ui.js")).href);
let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }

const PLAN = { ok: true, state: "plan", text: "Version 1.5.2 is available (installed: 1.5.1).", lines: ["Update 1.5.1 → 1.5.2: 3 file(s) replaced, 1 added; 40 unchanged."], current: "1.5.1", latest: "1.5.2" };
const DONE = { ok: true, state: "updated", text: "Updated 1.5.1 → 1.5.2: 3 file(s) replaced, 1 added. Close the tool and open it again to use the new version.", restart: true, replaced: ["a"], added: ["b"], savedNext: [], backupDir: "/x/_backup/1.5.1-to-1.5.2", packagesChanged: false, latest: "1.5.2" };
const fake = (log, apply = DONE) => async (o) => { log.push(o.apply ? "apply" : "look"); return o.apply ? apply : PLAN; };

await test("ask mode: shows the plan, asks, and applies only after Yes; No changes nothing", async () => {
  const log = []; const asked = [];
  let r = await updateScreen({ current: "1.5.1", run: fake(log), ask: async (m, c) => { asked.push([m, c.map((x) => x.name)]); return true; }, packages: async () => { log.push("npm"); return true; } });
  assert.deepEqual(log, ["look", "apply"]); assert.equal(r.ok, true); assert.equal(r.restart, true); assert.match(asked[0][1][0], /only the changed files/);
  log.length = 0; r = await updateScreen({ current: "1.5.1", run: fake(log), ask: async () => false });
  assert.deepEqual(log, ["look"]); assert.equal(r.state, "declined");
});
await test("plan mode (agent task without apply): only looks; apply mode: applies without asking; the packages are installed again only when they changed", async () => {
  const log = [];
  let r = await updateScreen({ current: "1.5.1", mode: "plan", run: fake(log), ask: async () => { throw new Error("must not ask"); } }); assert.deepEqual(log, ["look"]); assert.equal(r.state, "plan");
  log.length = 0; r = await updateScreen({ current: "1.5.1", mode: "apply", run: fake(log), ask: async () => { throw new Error("must not ask"); }, packages: async () => { log.push("npm"); return true; } }); assert.deepEqual(log, ["look", "apply"]);
  log.length = 0; r = await updateScreen({ current: "1.5.1", mode: "apply", run: fake(log, { ...DONE, packagesChanged: true }), packages: async () => { log.push("npm"); return true; } }); assert.deepEqual(log, ["look", "apply", "npm"]); assert.match(r.text, /packages were installed again/);
  r = await updateScreen({ current: "1.5.1", mode: "apply", run: fake([], { ...DONE, packagesChanged: true }), packages: async () => false }); assert.equal(r.ok, false); assert.match(r.text, /run Install\.bat/);
});
await test("nothing to update, or a failure: one final line, no question, nothing applied", async () => {
  const log = [];
  let r = await updateScreen({ current: "1.5.2", run: async () => ({ ok: true, state: "current", text: "You have the newest version (1.5.2)." }), ask: async () => { throw new Error("must not ask"); } }); assert.equal(r.state, "current");
  r = await updateScreen({ current: "1.5.1", run: async (o) => { log.push(o.apply ? "apply" : "look"); return o.apply ? { ok: false, state: "failed", text: "src/a.js did not arrive intact. Nothing was changed." } : PLAN; }, ask: async () => true });
  assert.equal(r.ok, false); assert.match(r.text, /Nothing was changed/);
  r = await updateScreen({ current: "1.5.1", run: async () => ({ ok: false, state: "error", text: "Could not look up the newest release (offline). Nothing was changed." }) }); assert.equal(r.ok, false);
});
setAgentMode(false);
console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
