// v1.5.0: the web frontend — session.js (state, transcript, answers), server.js (browser opening, folder listing), index.html and ui.js (static checks).
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import * as S from "../src/web/session.js";
import * as V from "../src/web/server.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

console.log("session.js — lines, questions, answers, transcript");
await test("a menu answer (an index) resolves with the choice's VALUE; the page never sees values; the arrow start follows value/index/name", async () => {
  const s = S.createSession();
  const p = s.ask({ type: "menu", message: "Pick", choices: [{ name: "A", value: { id: 1 } }, { name: "Destroy", value: "d", danger: true }, "plain"], def: "d" });
  const snap = s.snapshot();
  assert.deepEqual(snap.pending.choices, [{ name: "A", danger: false }, { name: "Destroy", danger: true }, { name: "plain", danger: false }]);
  assert.equal(snap.pending.def, 1);
  assert.equal(s.answer(snap.pending.id, 7).ok, false); assert.equal(s.pending, true);
  assert.equal(s.answer(snap.pending.id, 0).ok, true);
  assert.deepEqual(await p, { id: 1 });
  assert.equal(s.pending, false);
});
await test("confirm / text / number / secret / pause; one question open at a time; an old or wrong question id is refused", async () => {
  const s = S.createSession();
  let p = s.ask({ type: "confirm", message: "Sure?" }); assert.equal(s.answer(1, true).ok, true); assert.equal(await p, true);
  p = s.ask({ type: "confirm", message: "Sure?" }); s.answer(2, "false"); assert.equal(await p, false);
  p = s.ask({ type: "text", message: "Name" }); assert.throws(() => s.ask({ type: "text", message: "second" }), /already open/); s.answer(3, "  Ahmad  "); assert.equal(await p, "Ahmad");
  p = s.ask({ type: "number", message: "N", min: 1, max: 5 });
  for (const bad of ["", "abc", "9", "0"]) assert.equal(s.answer(4, bad).ok, false, bad);
  assert.match(s.answer(4, "9").error, /between 1 and 5/); s.answer(4, "3"); assert.equal(await p, 3);
  p = s.ask({ type: "secret", message: "API key" }); s.answer(5, "sk-SECRET-123"); assert.equal(await p, "sk-SECRET-123");
  p = s.ask({ type: "pause", message: "Press Enter" }); s.answer(6, true); assert.equal(await p, undefined);
  assert.equal(s.answer(6, true).ok, false, "answering twice is refused");
  const text = s.transcriptText();
  assert.ok(!text.includes("sk-SECRET-123"), "a typed secret is never written to the transcript"); assert.ok(text.includes("> ********"));
});
await test("the transcript keeps lines, questions and answers in order; colours are removed; the oldest lines go first beyond the limit; the header names the file", async () => {
  const s = S.createSession({ now: () => new Date("2026-12-16T05:00:00Z") });
  s.line("ok", "\x1b[32m✔ \x1b[0mDone"); s.line("title", "\nStep 1");
  const p = s.ask({ type: "menu", message: "Which?", choices: ["x", "y"] }); s.answer(1, 1); await p;
  const t = s.transcriptText();
  assert.ok(t.startsWith("Awasil Dub CLI — web session transcript (2026-12-16T05:00:00.000Z)"));
  assert.ok(t.indexOf("✔ Done") < t.indexOf("Step 1") && t.indexOf("Step 1") < t.indexOf("? Which?") && t.indexOf("? Which?") < t.indexOf("> y"));
  assert.ok(!t.includes("\x1b"));
  assert.equal(S.stripAnsi("\x1b[1m\x1b[36mhi\x1b[39m"), "hi");
  const big = S.createSession(); for (let i = 0; i < S.MAX_LINES + 50; i++) big.line("plain", "l" + i);
  const l = big.snapshot().lines; assert.equal(l.length, S.MAX_LINES); assert.equal(l[0].text, "l50"); assert.equal(l.at(-1).text, "l" + (S.MAX_LINES + 49));
});
await test("listeners get lines, status, questions and their closing; a failing listener never stops the tool; unsubscribe works", async () => {
  const s = S.createSession(); const seen = [];
  const off = s.subscribe((e) => seen.push(e.type)); s.subscribe(() => { throw new Error("closed tab"); });
  s.line("info", "x"); s.status("working \x1b[0m"); const p = s.ask({ type: "confirm", message: "q" }); s.answer(1, true); await p;
  assert.deepEqual(seen, ["line", "status", "status", "line", "ask", "line", "ask-closed", "status"], "v1.5.3: after an answer the page shows \"Working — …\" until the tool prints something");
  assert.equal(s.snapshot().status, "Working — Yes …", "after an answer the status line shows that the tool is working");
  const p2 = s.ask({ type: "confirm", message: "q2" }); assert.equal(s.snapshot().status, null, "the next question clears the status line"); s.answer(2, true); await p2; seen.length = 8;
  off(); s.line("info", "y"); assert.equal(seen.length, 8);
});

console.log("server.js — opening the browser and listing folders");
await test("the browser command per platform; a failure to open is not fatal", () => {
  assert.deepEqual(V.openCommand("http://x/", "win32"), { cmd: "cmd", args: ["/c", "start", "", "http://x/"] });
  assert.equal(V.openCommand("http://x/", "darwin").cmd, "open"); assert.equal(V.openCommand("http://x/", "linux").cmd, "xdg-open");
  assert.equal(V.openBrowser("http://x/", { run: () => { throw new Error("no browser"); } }), false);
  let ran; assert.equal(V.openBrowser("http://x/", { platform: "linux", run: (c, a) => { ran = [c, ...a]; return { on() {}, unref() {} }; } }), true); assert.deepEqual(ran, ["xdg-open", "http://x/"]);
});
await test("listFolder: folders first, hidden files skipped, only the accepted extensions, parent link; Windows start = home + drives", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "v107-"));
  fs.mkdirSync(path.join(d, "b")); fs.mkdirSync(path.join(d, "a")); for (const f of ["z.MP4", "m.mp3", "n.txt", ".h.mp4"]) fs.writeFileSync(path.join(d, f), "x");
  const r = V.listFolder(d, [".mp4", ".mp3"]);
  assert.deepEqual(r.entries.map((e) => e.name), ["a", "b", "m.mp3", "z.MP4"]); assert.equal(r.parent, path.dirname(d));
  assert.equal(V.listFolder(path.join(d, "none")).ok, false);
  assert.equal(V.listFolder(d, []).entries.length, 5, "no filter → every visible entry (2 folders + 3 files, the hidden one skipped)");
  const w = V.listFolder("", [], { platform: "win32", home: "C:\\Users\\x", existsDrive: (x) => x === "C:\\" || x === "D:\\" });
  assert.deepEqual(w.entries.map((e) => e.name), ["Home folder", "C:\\", "D:\\"]);
});

console.log("index.html / ui.js — static checks");
await test("the page: the copy button in the header, text shown only through textContent (no injection), keyboard menu, file chooser, reload-safe connection", () => {
  const h = read("src/web/index.html");
  assert.match(h, /<header>[\s\S]*id="copy"[\s\S]*Copy terminal[\s\S]*<\/header>/);
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(h), "tool text is never parsed as HTML");
  for (const k of ["ArrowDown", "api(\"/api/log\")", "EventSource", "addEventListener(\"snapshot\"", "/api/ls", "danger"]) assert.ok(h.includes(k), k);
  assert.ok(h.includes("const TOKEN = \"__TOKEN__\""));
});
await test("ui.js hands every line and every kind of question to the page when the web frontend is on", () => {
  const u = read("src/utils/ui.js");
  assert.match(u, /export function useWebFrontend/);
  for (const f of ["askMenu", "askText", "askConfirm", "askNumber", "askSecret", "pause"]) assert.match(u, new RegExp(`export async function ${f}[\\s\\S]{0,260}if \\(web\\)`), f);
  for (const k of ["title", "info", "ok", "warn", "final", "err", "hint", "plain", "cmd", "clock", "hardware"]) assert.match(u, new RegExp(`${k}: \\(`), k);
  assert.match(u, /export function status\(text\) \{\s*if \(web\) return web\.status\(text\)/);
  assert.ok(read("src/index.js").includes('argv.includes("--web")'));
});

await test("the page script compiles and uses only features every browser of the last years has (no engine-specific or very new syntax)", async () => {
  const vm = await import("node:vm");
  const js = /<script>([\s\S]*)<\/script>/.exec(read("src/web/index.html"))[1];
  new vm.Script(js); // a syntax error would throw here
  for (const bad of [/\.at\(/, /replaceAll/, /\?\?=|\|\|=|&&=/, /structuredClone/, /findLast/, /Object\.hasOwn/, /\bawait\s+import\(/, /:has\(/, /@container|@layer/])
    assert.ok(!bad.test(js + read("src/web/index.html").split("</script>")[1]), String(bad));
  assert.match(read("src/web/index.html"), /execCommand\("copy"\)/, "the copy button has a fallback for browsers without the clipboard API");
});
await test("the installers' output goes through runInstall (page and agent see it); no desktop shortcut for the terminal or agent start files", () => {
  const st = read("src/workflow/stages.js");
  assert.ok(!/stdio: "inherit"/.test(st), "no installer writes only to the terminal any more");
  assert.equal((st.match(/runInstall\(/g) || []).length, 7);
  const setup = read("scripts/setup.mjs");
  assert.match(setup, /\["Awasil Dub \(terminal\)\.bat", "", null\]/); assert.match(setup, /\["Awasil Dub \(agent\)\.bat", "--agent", null\]/); assert.match(setup, /\["Awasil Dub\.bat", "--web", "Awasil Dub"\]/);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
