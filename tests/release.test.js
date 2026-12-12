// The version contract, and the rule that the AI's prompt speaks only to the AI.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }

const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
await test("package.json is the version of THIS release", () => {
  assert.equal(pkg.version, "1.2.1"); // bump together with README title and the top CHANGELOG heading
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
});
await test("the release guard passes (README title = package.json = newest CHANGELOG heading, docs exist, every logic module has a test)", () => {
  const r = spawnSync(process.execPath, [path.join(root, "scripts", "check-release.mjs")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});
await test("the guard really fails when the contract is broken (a changelog without the current version)", () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || "/tmp"), "dub-guard-"));
  for (const d of ["scripts", "tests", "src/pipeline", "src/api", "src/utils"]) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  fs.copyFileSync(path.join(root, "scripts", "check-release.mjs"), path.join(tmp, "scripts", "check-release.mjs"));
  fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ version: "9.9.9" }));
  fs.writeFileSync(path.join(tmp, "README.md"), "# X — v9.9.9\n");
  fs.writeFileSync(path.join(tmp, "CHANGELOG.md"), "## [0.13.0] — 2026-01-01 — old\n## [0.14.0] — 2026-02-01 — newer but listed below\n");
  const r = spawnSync(process.execPath, [path.join(tmp, "scripts", "check-release.mjs")], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /newest CHANGELOG heading is \[0\.13\.0\]/); assert.match(r.stderr, /newest first/); assert.match(r.stderr, /missing SCHEMA\.md/);
});

const P = await import("../src/pipeline/promptBuilder.js");
await test("the prompt sent to the AI never mentions the tool, the user, steps, menus or files (it speaks only to the AI)", () => {
  const req = P.renderRequest(P.buildScript([{ lang: "en", start: 0, end: 2, text: "Hello" }, { lang: "ar", start: 2.2, end: 3, text: "" }, { lang: "en", start: 3.2, end: 5, text: "World" }]), {});
  const prompt = req.split("=== SCRIPT ===")[0]; // the instructions
  for (const word of [/\btool\b/i, /\buser\b/i, /\bstep\b/i, /\bmenu\b/i, /review file/i, /\.txt\b/i, /\bnpm\b/i, /\bAwasil\b/i]) assert.ok(!word.test(prompt), `the AI prompt contains a human-facing word: ${word}`);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
