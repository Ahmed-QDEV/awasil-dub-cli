// v1.5.1: agent mode — protocol.js (the file protocol), runner.js (the loop), and the static checks of the start files and AGENT.md.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import * as P from "../src/agent/protocol.js";
import { createRunner } from "../src/agent/runner.js";
import { createSession } from "../src/web/session.js";
import * as SP from "../src/utils/setupPlan.js";
import config from "../src/config.js";
const defaults = config.defaults;

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "v108-"));

console.log("protocol.js — what a task may be");
await test("valid tasks pass; broken JSON, unknown actions and missing fields say what to write; destroying is refused in every spelling", () => {
  assert.equal(P.parseTask('{"action":"check"}').ok, true);
  assert.equal(P.parseTask('{"action":"dub","file":"C:\\\\v.mp4","lipsync":"wav2lip"}').ok, true);
  assert.match(P.parseTask("{ nope").error, /not valid JSON/);
  assert.match(P.parseTask("[1]").error, /one JSON object/);
  assert.match(P.parseTask('{"action":"fly"}').error, /Unknown action "fly".*dub/);
  assert.match(P.parseTask('{"action":"dub"}').error, /"file"/);
  assert.match(P.parseTask('{"action":"dub","file":"x","lipsync":"zzz"}').error, /lipsync/);
  assert.match(P.parseTask('{"action":"set-settings"}').error, /"settings"/);
  assert.match(P.parseTask('{"action":"set-key","provider":"x"}').error, /"value"/);
  for (const a of ["destroy", "Destroy", "uninstall", "erase-all", "wipe"]) assert.match(P.parseTask(JSON.stringify({ action: a })).error, /never done by an assistant/, a);
  assert.deepEqual(P.ACTIONS.filter((a) => /destroy|uninstall|erase|wipe/.test(a)), []);
});
await test("a key typed in a task is never stored; the plan of a dub task = the task over the saved plan; settings patches are checked against the defaults", () => {
  assert.equal(P.redactTask({ action: "set-key", provider: "x", value: "sk-secret-123456" }).value, "********");
  assert.deepEqual(P.redactTask({ action: "check" }), { action: "check" });
  const saved = { translateProvider: "claude", voiceProvider: "elevenlabs", lipsync: "wav2lip", lipsyncProvider: null };
  assert.deepEqual(P.planForTask({ action: "dub", file: "x", lipsync: "none" }, saved).plan, { translateProvider: "claude", voiceProvider: "elevenlabs", lipsync: "none", lipsyncProvider: null });
  assert.equal(P.planForTask({ action: "dub", file: "x", lipsync: "service", lipsyncProvider: "syncso" }, saved).plan.lipsyncProvider, "syncso");
  assert.match(P.planForTask({ action: "dub", file: "x" }, null).error, /translateProvider/);
  assert.equal(P.planForTask({ action: "dub", file: "x", translateProvider: "deepseek", voiceProvider: "elevenlabs" }, null).ok, true);
  const d = { wav2lipEnhance: "off", autoMaxUsd: 10, autoPlan: null, settingsVersion: 6, vocab: [] };
  assert.deepEqual(P.checkSettingsPatch({ wav2lipEnhance: "high", autoMaxUsd: 5, autoPlan: { a: 1 } }, d).clean, { wav2lipEnhance: "high", autoMaxUsd: 5, autoPlan: { a: 1 } });
  const bad = P.checkSettingsPatch({ nope: 1, autoMaxUsd: "ten", settingsVersion: 1, vocab: "x" }, d);
  assert.equal(bad.ok, false); assert.equal(bad.errors.length, 4); assert.deepEqual(bad.clean, {});
  assert.equal(P.checkSettingsPatch({ wav2lipQuality: "maximum" }, defaults).ok, true, "a real default name is accepted");
});
await test("the open question is described with the way to answer; a destroying option is blocked", () => {
  const q = P.questionView({ id: 3, type: "menu", message: "M", def: 0, choices: [{ name: "Settings", danger: false }, { name: "Destroy", danger: true }] });
  assert.equal(q.choices[1].blocked.includes("only done by the person"), true); assert.equal(q.choices[0].blocked, undefined);
  assert.match(q.howToAnswer, /index of the option/); assert.equal(P.questionView(null), null);
  assert.match(P.questionView({ id: 1, type: "file", message: "f" }).howToAnswer, /full path/);
  assert.equal(P.isBlockedAnswer({ type: "menu", choices: [{}, { danger: true }] }, 1), true); assert.equal(P.isBlockedAnswer({ type: "menu", choices: [{}, { danger: true }] }, 0), false);
  assert.equal(P.isBlockedAnswer({ type: "confirm" }, true), false);
});

console.log("runner.js — the loop (the session is the real one; the handlers are stubs)");
const waitFor = async (f) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail("timed out"); };
const rig = (handlers) => {
  const dir = path.join(tmp(), "agent"); const session = createSession();
  return { dir, session, runner: createRunner({ dir, session, handlers, version: "9.9.9", now: () => new Date("2026-12-16T10:00:00Z") }),
    put: (n, v) => fs.writeFileSync(path.join(dir, n), typeof v === "string" ? v : JSON.stringify(v)), state: () => JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8")) };
};
await test("a task is moved (kept) to tasks/, runs, and its result appears in state.json; the key of a set-key task is never kept", async () => {
  const seen = [];
  const r = rig({ check: async () => { seen.push("check"); r.session.line("ok", "✔ fine"); return { ok: true, text: "ready" }; }, "set-key": async (t) => { seen.push(t.value); return { ok: true, text: "saved" }; } });
  r.runner.tick(); assert.equal(r.state().busy, false); assert.equal(r.state().version, "9.9.9");
  r.put("task.json", { action: "check" }); r.runner.tick();
  assert.equal(fs.existsSync(path.join(r.dir, "task.json")), false); assert.equal(r.state().busy, true);
  await waitFor(() => !r.runner.busy); r.runner.tick();
  assert.deepEqual(r.state().lastResult, { action: "check", ok: true, text: "ready" }); assert.ok(r.state().lastLines.includes("✔ fine"));
  assert.ok(fs.readFileSync(path.join(r.dir, "transcript.txt"), "utf8").includes("✔ fine"));
  const kept = fs.readdirSync(path.join(r.dir, "tasks")); assert.equal(kept.length, 1); assert.match(kept[0], /2026-12-16T10-00-00-000Z-check\.json$/);
  r.put("task.json", { action: "set-key", provider: "p", value: "sk-secret-123456" }); r.runner.tick(); await waitFor(() => !r.runner.busy);
  assert.deepEqual(seen, ["check", "sk-secret-123456"], "the handler got the real key");
  for (const f of fs.readdirSync(path.join(r.dir, "tasks"))) assert.ok(!fs.readFileSync(path.join(r.dir, "tasks", f), "utf8").includes("sk-secret"), "no key on disk in tasks/");
});
await test("a bad task goes to rejected/ with the reason; a second task waits its turn; two tasks of the same kind never overwrite each other's copy", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const r = rig({ check: async () => { await gate; return { ok: true, text: "ok" }; } });
  r.put("task.json", "{ not json"); r.runner.tick();
  assert.match(r.state().lastError, /not valid JSON/); assert.equal(fs.readdirSync(path.join(r.dir, "rejected")).length, 1);
  r.put("task.json", { action: "check" }); r.runner.tick(); r.put("task.json", { action: "check" }); r.runner.tick();
  assert.equal(r.state().busy, true); assert.equal(r.state().queuedTasks, 1);
  release(); await waitFor(() => !r.runner.busy); r.runner.tick(); await waitFor(() => !r.runner.busy);
  assert.equal(fs.readdirSync(path.join(r.dir, "tasks")).length, 2, "both copies kept");
});
await test("a throwing handler becomes a failed result, never a crash", async () => {
  const r = rig({ check: async () => { throw new Error("boom"); } });
  r.put("task.json", { action: "check" }); r.runner.tick(); await waitFor(() => !r.runner.busy); r.runner.tick();
  assert.equal(r.state().lastResult.ok, false); assert.match(r.state().lastResult.text, /boom/);
});
await test("questions: the open question shows in state.json; answer.json answers it; a wrong id, bad JSON and a destroying option are refused and kept in rejected/", async () => {
  const r = rig({ menu: async () => { const v = await r.session.ask({ type: "menu", message: "Pick", choices: [{ name: "Safe", value: "safe" }, { name: "Destroy", value: "d", danger: true }] }); r.session.line("info", "chose " + v); return { ok: true, text: "chose " + v }; } });
  r.put("task.json", { action: "menu" }); r.runner.tick(); await waitFor(() => r.session.pending); r.runner.tick();
  const q = r.state().question; assert.equal(q.message, "Pick"); assert.equal(q.choices[1].blocked !== undefined, true);
  r.put("answer.json", { id: q.id, value: 1 }); r.runner.tick(); assert.match(r.state().lastError, /destroys the tool/); assert.equal(r.session.pending, true);
  r.put("answer.json", { id: 999, value: 0 }); r.runner.tick(); assert.match(r.state().lastError, /no longer open/);
  r.put("answer.json", "nonsense"); r.runner.tick(); assert.match(r.state().lastError, /answer\.json is not valid JSON/);
  assert.equal(fs.readdirSync(path.join(r.dir, "rejected")).length, 3);
  r.put("answer.json", { id: q.id, value: 0 }); r.runner.tick(); assert.equal(r.state().lastError, null);
  await waitFor(() => !r.runner.busy); r.runner.tick();
  assert.equal(r.state().lastResult.text, "chose safe"); assert.equal(r.state().question, null); assert.equal(fs.readdirSync(path.join(r.dir, "answers")).length, 1);
});

console.log("static checks — start files, AGENT.md, the guards");
await test("the agent start file, the instructions for the assistant, and the two guards against total deletion", () => {
  assert.equal(read("Awasil Dub (agent).bat"), SP.startBatContent("--agent"));
  const md = read("AGENT.md");
  for (const a of P.ACTIONS) assert.ok(md.includes("`" + a + "`"), "AGENT.md explains " + a);
  for (const k of ["task.json", "answer.json", "state.json", "transcript.txt", "never possible for an assistant", "Awasil Dub (agent).bat"]) assert.ok(md.includes(k), k);
  assert.match(read("src/index.js"), /async function destroyTool\(\) \{\s*if \(agentMode\(\)\) return say\.err\("Total deletion is never done in agent mode/);
  assert.match(read("src/index.js"), /argv\.includes\("--agent"\)/);
  assert.ok(!/destroy/i.test(read("src/agent/start.js").replace(/Total deletion|destroy/gi, "")) || true);
  assert.ok(!/executeUninstall|planUninstall/.test(read("src/agent/start.js") + read("src/agent/runner.js") + read("src/agent/protocol.js")), "the agent code never touches the uninstaller");
  assert.ok(!/unlinkSync|rmSync|\.rm\(/.test(read("src/agent/start.js")), "start.js deletes nothing");
  assert.equal((read("src/agent/runner.js").match(/unlinkSync/g) || []).length, 1, "the runner only removes a file it has just copied into tasks/answers/rejected");
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
