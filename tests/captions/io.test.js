// The io of the real terminal: how messages with a marker are printed, and how the wizard's questions map onto the tool's own prompts (menus, text, masked key, status line).
import test from "node:test";
import assert from "node:assert/strict";
import { classifyLine, createPromptIo } from "../../src/captions/io.js";
import { MESSAGES } from "../../src/captions/i18n.js";

function fakeUi(answers = []) {
  const log = [];
  const say = Object.fromEntries(["title", "info", "ok", "warn", "err", "plain"].map((k) => [k, (t) => log.push([k, t])]));
  const next = (kind, ...args) => {
    log.push([kind, ...args]);
    return answers.shift();
  };
  return {
    log,
    say,
    status: (t) => log.push(["status", t]),
    askMenu: async (...a) => next("menu", ...a),
    askText: async (...a) => next("text", ...a),
    askSecret: async (...a) => next("secret", ...a),
    askConfirm: async (...a) => next("confirm", ...a),
    pause: async (...a) => next("pause", ...a),
  };
}

test("markers: ✔ ❌ ⚠️ ⏳ pick the line style, the marker itself is not printed twice", () => {
  assert.deepEqual(classifyLine("✔ Done"), { kind: "ok", text: "Done" });
  assert.deepEqual(classifyLine("❌ It failed"), { kind: "err", text: "It failed" });
  assert.deepEqual(classifyLine("⚠️  Careful"), { kind: "warn", text: "Careful" });
  assert.deepEqual(classifyLine("⚠ Careful"), { kind: "warn", text: "Careful" });
  assert.deepEqual(classifyLine("⏳ Working..."), { kind: "status", text: "Working..." });
  assert.deepEqual(classifyLine("  plain line"), { kind: "plain", text: "  plain line" });
  assert.deepEqual(classifyLine(""), { kind: "plain", text: "" });
});

test("every message of the interface with a marker is understood by the terminal io", () => {
  for (const [k, v] of Object.entries(MESSAGES)) {
    const first = v.split("\n").find((l) => l.trim()) ?? "";
    if (/^\s*(✔|❌|⚠|⏳)/u.test(first)) assert.notEqual(classifyLine(first).kind, "plain", k);
  }
});

test("print: one call per line, markers routed to ok / err / warn / status", () => {
  const ui = fakeUi();
  const io = createPromptIo(ui);
  io.print("\n✔ Saved\n  detail line\n⚠️  Mind this\n❌ Broken\n⏳ Rendering...");
  assert.deepEqual(ui.log, [
    ["plain", ""], ["ok", "Saved"], ["plain", "  detail line"], ["warn", "Mind this"], ["err", "Broken"], ["status", "Rendering..."],
  ]);
  io.title("Part 1");
  assert.deepEqual(ui.log.at(-1), ["title", "Part 1"]);
});

test("choose: labels become menu names, the default becomes the starting index", async () => {
  const ui = fakeUi(["b"]);
  const io = createPromptIo(ui);
  const v = await io.choose("Pick", [{ value: "a", label: "First" }, { value: "b", label: "Second" }, { value: "", label: "Empty value" }], "b");
  assert.equal(v, "b");
  const [, q, choices, def] = ui.log[0];
  assert.equal(q, "Pick");
  assert.deepEqual(choices, [{ name: "First", value: "a" }, { name: "Second", value: "b" }, { name: "Empty value", value: "" }]);
  assert.equal(def, 1);
  await createPromptIo(ui).choose("Unknown default", [{ value: "x", label: "X" }], "nope");
  assert.equal(ui.log.at(-1)[3], 0);
});

test("ask / secret / confirm / wait / progress map onto text, masked text, yes-no, Enter, and the animated status line", async () => {
  const ui = fakeUi(["typed", "key-123", true, undefined]);
  const io = createPromptIo(ui);
  assert.equal(await io.ask("Name", "dflt"), "typed");
  assert.deepEqual(ui.log[0], ["text", "Name", "dflt"]);
  assert.equal(await io.secret("Key"), "key-123");
  assert.equal(await io.confirm("Sure?", false), true);
  assert.deepEqual(ui.log[1], ["secret", "Key"]);
  assert.deepEqual(ui.log[2], ["confirm", "Sure?", false]);
  await io.wait("Press Enter");
  assert.deepEqual(ui.log[3], ["pause", "Press Enter"]);
  io.progress("42%");
  io.progressEnd();
  assert.deepEqual(ui.log.slice(-2), [["status", "42%"], ["status", null]]);
});
