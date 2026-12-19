// v1.5.1: agent mode end to end — the real tool (stubbed chalk/inquirer) started with --agent and controlled ONLY through files, like an assistant would.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokeagent-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module", version: "0.0.0" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs"); process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json"); fs.writeFileSync(process.env.AWASIL_SETTINGS_PATH, "{}");
globalThis.__ANSWERS = [];

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const dir = path.join(tmp, "agent"); const printed = [];
const running = main({ argv: ["--agent"], agentDir: dir, agentEvery: 15, print: (t) => printed.push(t) });
const put = (n, v) => fs.writeFileSync(path.join(dir, n), typeof v === "string" ? v : JSON.stringify(v));
const state = () => JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"));
const until = async (f, what) => { for (let i = 0; i < 400; i++) { try { const v = f(); if (v) return v; } catch { /* not there yet */ } await new Promise((r) => setTimeout(r, 15)); } assert.fail("timed out: " + what); };
const run = async (task) => { await until(() => !state().busy && state().queuedTasks === 0 && !fs.existsSync(path.join(dir, "task.json")), "idle"); put("task.json", task); await until(() => { const s = state(); return !s.busy && !fs.existsSync(path.join(dir, "task.json")) && s.lastResult?.action === task.action; }, task.action + " finished"); return state().lastResult; };

await until(() => fs.existsSync(path.join(dir, "state.json")), "state.json");
assert.equal(state().mode, "agent"); assert.equal(state().busy, false);
assert.ok(fs.existsSync(path.join(dir, "README.txt")));

// settings: read → change → read again
let r = await run({ action: "get-settings" }); assert.equal(r.ok, true); assert.equal(r.settings.wav2lipEnhance, "off"); assert.ok("elevenlabs" in r.keysSaved);
r = await run({ action: "set-settings", settings: { wav2lipEnhance: "high", mixStyle: "news" } }); assert.equal(r.ok, true);
r = await run({ action: "get-settings" }); assert.deepEqual([r.settings.wav2lipEnhance, r.settings.mixStyle], ["high", "news"]);
r = await run({ action: "set-settings", settings: { nonsense: 1 } }); assert.equal(r.ok, false); assert.match(r.text, /unknown setting/);

// a key: saved, never written to the task copy, the transcript or state.json
r = await run({ action: "set-key", provider: "deepseek", value: "sk-test-1234567890" }); assert.equal(r.ok, true, r.text);
const { getKey } = await import(pathToFileURL(path.join(proj, "src", "api", "keys.js")).href);
assert.equal(getKey("deepseek"), "sk-test-1234567890");
for (const n of fs.readdirSync(tmp)) if (fs.statSync(path.join(tmp, n)).isFile()) assert.ok(!fs.readFileSync(path.join(tmp, n), "utf8").includes("sk-test-1234567890"), `${n} holds the key as readable text`);
for (const f of [...fs.readdirSync(path.join(dir, "tasks")).map((x) => path.join(dir, "tasks", x)), path.join(dir, "transcript.txt"), path.join(dir, "state.json")]) assert.ok(!fs.readFileSync(f, "utf8").includes("sk-test-1234567890"), f);
r = await run({ action: "get-settings" }); assert.equal(r.keysSaved.deepseek, true);
r = await run({ action: "list-jobs" }); assert.equal(r.ok, true); assert.deepEqual(r.jobs, []);

// a dub without any plan says what is missing, and the file is not touched
r = await run({ action: "dub", file: path.join(tmp, "none.mp4"), translateProvider: undefined }); assert.equal(r.ok, false); assert.match(r.text, /translateProvider/);

// destroying: refused as a task …
put("task.json", { action: "destroy" }); await until(() => /never done by an assistant/.test(state().lastError || ""), "destroy refused");
// … and refused in the menu: Settings → the red entry is blocked
put("task.json", { action: "menu" });
const q1 = await until(() => state().question, "the main menu"); assert.match(q1.message, /What do you want to do/); assert.equal(q1.choices[6].name, "Settings");
put("answer.json", { id: q1.id, value: 6 });
const q2 = await until(() => { const q = state().question; return q && q.message === "Settings" && q.id !== q1.id ? q : null; }, "the settings menu");
const danger = q2.choices.find((c) => c.blocked); assert.match(danger.name, /^Destroy the tool/);
put("answer.json", { id: q2.id, value: danger.index });
await until(() => /destroys the tool/.test(state().lastError || ""), "destroy option refused"); assert.equal(state().question.id, q2.id, "the question is still open");
assert.equal(fs.readdirSync(path.join(dir, "rejected")).length >= 2, true);
// back, then Quit → the menu task ends
put("answer.json", { id: q2.id, value: q2.choices.length - 1 });
const q3 = await until(() => { const q = state().question; return q && /What do you want to do/.test(q.message) && q.id !== q1.id ? q : null; }, "back at the main menu");
put("answer.json", { id: q3.id, value: 7 });
await until(() => !state().busy && state().lastResult?.action === "menu", "menu closed");
assert.match(state().lastResult.text, /Quit/);
assert.ok(fs.readFileSync(path.join(dir, "transcript.txt"), "utf8").includes("? What do you want to do?"));

process.emit("SIGINT"); await running;
console.log("smoke-agent test passed — the real tool controlled only through agent/ files: settings read and changed, key saved and never written out, bad plan reported, destroy refused as a task and in the menu, menu answered by index");
