// v1.1.0 (in development): non-interactive runs (--answers file.json) — scripted.js
import assert from "node:assert/strict";
import { parseAnswers, answerQuestion, scriptedPrompt } from "../src/utils/scripted.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const menu = (message, values, def) => ({ type: "list", name: "v", message, choices: values.map((v) => ({ name: `${v.toUpperCase()}  text of ${v}`, value: v })), ...(def !== undefined ? { default: def } : {}) });

console.log("scripted.js — answers from a file instead of the keyboard");
await test("the file: a list or {answers:[…]}; bad entries and bad patterns are explained", () => {
  assert.equal(parseAnswers([{ match: "a", value: 1 }]).entries.length, 1);
  assert.equal(parseAnswers('{"answers":[{"match":"a","value":1}],"onMissing":"stop"}').onMissing, "stop");
  assert.throws(() => parseAnswers({ nope: 1 }), /must be a list/);
  assert.throws(() => parseAnswers([{ match: "a" }]), /needs "match"/);
  assert.throws(() => parseAnswers([{ match: "(", value: 1 }]), /not a valid pattern/);
});
await test("a menu: the choice's value, or the start of its visible text; unknown choice stops", () => {
  const s = parseAnswers([{ match: "what next", value: "3" }, { match: "style", value: "natgeo" }]);
  assert.equal(answerQuestion(s, menu("What next?", ["1", "3", "q"])).value, "3");
  assert.equal(answerQuestion(s, menu("Style?", ["std", "natgeo"])).value, "natgeo");
  const s2 = parseAnswers([{ match: "x", value: "NATGEO  text" }]);
  assert.equal(answerQuestion(s2, menu("x?", ["std", "natgeo"])).value, "natgeo");
  assert.throws(() => answerQuestion(parseAnswers([{ match: "x", value: "zzz" }]), menu("x?", ["a"])), /not one of the choices/);
});
await test("yes/no in many spellings; an entry answers once unless it repeats; the first matching unused entry wins", () => {
  const s = parseAnswers([{ match: "preview", value: "no" }, { match: "go", value: true, repeat: true }, { match: "keep", value: "yes" }, { match: "keep", value: false }]);
  const c = (m, d) => ({ type: "confirm", name: "v", message: m, default: d });
  assert.equal(answerQuestion(s, c("Make a PREVIEW?", true)).value, false);
  assert.equal(answerQuestion(s, c("Go?", false)).value, true); assert.equal(answerQuestion(s, c("Go again?", false)).value, true);
  assert.equal(answerQuestion(s, c("Keep it?", false)).value, true); assert.equal(answerQuestion(s, c("Keep it?", true)).value, false);
  assert.throws(() => answerQuestion(parseAnswers([{ match: "q", value: "maybe" }]), c("q?")), /not yes\/no/);
});
await test("no entry: the keyboard's default is used; the main menu quits instead of looping; a key question or onMissing=stop stops with a clear message", () => {
  const s = parseAnswers([]);
  assert.equal(answerQuestion(s, { type: "confirm", name: "v", message: "Sure?", default: false }).value, false);
  assert.equal(answerQuestion(s, { type: "confirm", name: "v", message: "Sure?" }).value, true);
  assert.equal(answerQuestion(s, menu("What do you want to do?", ["1", "2", "q"])).value, "q");
  assert.equal(answerQuestion(s, menu("Which?", ["a", "b"], 1)).value, "b");
  assert.equal(answerQuestion(s, { type: "input", name: "v", message: "Name?", default: "x" }).value, "x");
  assert.throws(() => answerQuestion(s, menu("Which?", ["a", "b"])), /No scripted answer/);
  assert.throws(() => answerQuestion(s, { type: "password", name: "v", message: "Key?" }), /No scripted answer/);
  assert.throws(() => answerQuestion(parseAnswers({ answers: [], onMissing: "stop" }), { type: "confirm", name: "v", message: "Sure?", default: true }), /No scripted answer/);
});
await test("scriptedPrompt behaves like inquirer's prompt([q]) and logs without showing a key", async () => {
  const lines = [];
  const p = scriptedPrompt(parseAnswers([{ match: "key", value: "SECRET" }, { match: "name", value: "Ali" }]), (l) => lines.push(l));
  assert.deepEqual(await p([{ type: "password", name: "v", message: "API key?" }]), { v: "SECRET" });
  assert.deepEqual(await p([{ type: "input", name: "v", message: "Your name?" }]), { v: "Ali" });
  assert.ok(lines.every((l) => !l.includes("SECRET")) && lines[1].includes("Ali"));
});

console.log(`\n${passed} tests passed`);
