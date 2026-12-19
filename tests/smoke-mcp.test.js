// v1.5.2: the MCP server end to end — the real tool (stubbed chalk/inquirer) started as a process with --mcp and spoken to over its standard input/output like an assistant would.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokemcp-"));
const proj = path.join(tmp, "proj");
for (const d of ["src", "bin"]) fs.cpSync(path.join(root, d), path.join(proj, d), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module", version: "0.0.0" }));
const keys = path.join(tmp, "keys.json"); fs.writeFileSync(keys, "{}");
const env = { ...process.env, JOBS_DIR: path.join(tmp, "Jobs"), DUB_SETTINGS_PATH: path.join(tmp, "settings.json"), AWASIL_SETTINGS_PATH: keys };
const child = spawn(process.execPath, [path.join(proj, "bin", "dub-cli.js"), "--mcp"], { cwd: proj, env, stdio: ["pipe", "pipe", "pipe"] });
let stderr = ""; child.stderr.on("data", (d) => { stderr += d; });
const rawOut = []; const waiting = new Map(); let buf = "";
child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); rawOut.push(line); const m = JSON.parse(line); if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } } });
let id = 0;
const send = (method, params) => new Promise((resolve, reject) => { const n = ++id; const t = setTimeout(() => reject(new Error(`no answer to ${method}\n${stderr}`)), 15000); waiting.set(n, (m) => { clearTimeout(t); resolve(m); }); child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
const call = async (name, args = {}) => { const r = await send("tools/call", { name, arguments: args }); return { isError: !!r.result?.isError, ...JSON.parse(r.result.content[0].text) }; };

try {
  const init = await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.result.serverInfo.name, "awasil-dub");
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  assert.equal((await send("tools/list")).result.tools.length, 13);

  let s = await call("awasil_status"); assert.equal(s.busy, false); assert.equal(s.mode, "agent");
  s = await call("awasil_get_settings"); assert.equal(s.lastResult.ok, true); assert.equal(s.lastResult.settings.wav2lipEnhance, "off");
  s = await call("awasil_set_settings", { settings: { mixStyle: "news" } }); assert.equal(s.lastResult.ok, true);
  s = await call("awasil_set_settings", { settings: { nonsense: 1 } }); assert.equal(s.isError, true); assert.match(s.lastResult.text, /unknown setting/);
  s = await call("awasil_set_key", { provider: "deepseek", value: "sk-test-1234567890" }); assert.equal(s.lastResult.ok, true, JSON.stringify(s.lastResult));
  process.env.AWASIL_SETTINGS_PATH = keys;
  const { getKey } = await import(pathToFileURL(path.join(proj, "src", "api", "keys.js")).href);
  assert.equal(getKey("deepseek"), "sk-test-1234567890");
  for (const n of fs.readdirSync(tmp)) if (fs.statSync(path.join(tmp, n)).isFile()) assert.ok(!fs.readFileSync(path.join(tmp, n), "utf8").includes("sk-test-1234567890"), `${n} holds the key as readable text`);
  assert.ok(!JSON.stringify(await call("awasil_status")).includes("sk-test-1234567890") && !JSON.stringify(await call("awasil_transcript", { lines: 500 })).includes("sk-test-1234567890"), "the key is nowhere in what the assistant reads");
  s = await call("awasil_list_jobs"); assert.deepEqual(s.lastResult.jobs, []);
  s = await call("awasil_list_results"); assert.equal(s.lastResult.ok, true); assert.deepEqual(s.lastResult.jobs, []);
  s = await call("awasil_dub", { file: path.join(tmp, "none.mp4") }); assert.equal(s.isError, true); assert.match(s.lastResult.text, /translateProvider/);
  // (awasil_update is covered with a fake GitHub in v1_09: this test makes no network call)

  // the whole menu through MCP; the red entry is refused; Quit ends the task
  s = await call("awasil_menu"); assert.equal(s.busy, true); assert.match(s.question.message, /What do you want to do/); assert.equal(s.question.choices[6].name, "Settings");
  const refused = await call("awasil_get_settings"); assert.equal(refused.isError, true); assert.match(refused.error, /A task is running \(menu\)/);
  s = await call("awasil_answer", { id: s.question.id, value: 6 }); assert.equal(s.question.message, "Settings");
  const danger = s.question.choices.find((c) => c.blocked); assert.match(danger.name, /^Destroy the tool/);
  const no = await call("awasil_answer", { id: s.question.id, value: danger.index }); assert.equal(no.isError, true); assert.match(no.error, /destroys the tool/);
  s = await call("awasil_status"); assert.equal(s.question.message, "Settings", "the question is still open");
  s = await call("awasil_answer", { id: s.question.id, value: s.question.choices.length - 1 }); assert.match(s.question.message, /What do you want to do/);
  s = await call("awasil_answer", { id: s.question.id, value: 7 });
  for (let i = 0; i < 40 && s.busy; i++) { await new Promise((r) => setTimeout(r, 50)); s = await call("awasil_status"); }
  assert.equal(s.busy, false); assert.equal(s.lastResult.action, "menu");

  // only protocol lines ever reached standard output
  for (const l of rawOut) assert.equal(JSON.parse(l).jsonrpc, "2.0");
  child.stdin.end();
  const code = await new Promise((r) => child.on("close", r)); assert.equal(code, 0, stderr);
  console.log(`  ✓ MCP over stdio: handshake, 13 tools, settings, key kept secret, menu with the destroy entry refused, clean stdout (${rawOut.length} protocol lines)\n\n1 passed`);
} catch (e) { console.log(`  ✗ ${e.stack || e}\n${stderr.slice(-800)}`); process.exitCode = 1; child.kill(); }
