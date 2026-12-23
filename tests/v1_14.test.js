// v1.6.1 — short option names with a gray explanation only where it helps; plain words for the accuracy; the terminal and the assistant see the explanation too.
import assert from "node:assert/strict";
import * as M from "../src/utils/numberedMenuCore.js";
import * as L from "../src/pipeline/languages.js";
import { keepChoices } from "../src/pipeline/langQuestions.js";
import { createSession } from "../src/web/session.js";
import { questionView } from "../src/agent/protocol.js";

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✓ ${name}`); };

await test("the accuracy in plain words: a hint only when it can change the decision", () => {
  assert.deepEqual(L.shortAccuracy("es"), { label: "excellent accuracy", hint: "" });
  assert.equal(L.shortAccuracy("fr").hint, "");
  assert.match(L.shortAccuracy("ar").hint, /words may be wrong/);
});
await test("the kept-language list explains once, in a heading", () => {
  const c = keepChoices("en");
  assert.equal(c.filter((x) => x.heading).length, 1);
  assert.match(c[2].heading, /stays as recorded/);
});
await test("the hint is drawn under its option in the terminal and reaches the page and the assistant", () => {
  const items = [{ name: "A", value: "a", hint: "why" }, { name: "B", value: "b", more: true }];
  const lines = M.menuLines({ message: "m", items, cursor: 0 });
  assert.equal(lines.findIndex((l) => l.trim() === "why"), lines.findIndex((l) => l.includes("A")) + 1);
  const s = createSession();
  s.ask({ type: "menu", message: "m", choices: items });
  const q = s.snapshot().pending;
  assert.deepEqual([q.choices[0].hint, q.choices[1].more, "hint" in q.choices[1]], ["why", true, false]);
  assert.equal(questionView(q).choices[0].hint, "why");
});
console.log(`\n${passed} passed`);
