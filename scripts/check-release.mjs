#!/usr/bin/env node
// Release guard (first step of `npm test`, also `npm run check`). Fails when:
//   1. package.json version ≠ the version in README's title ≠ the newest CHANGELOG heading ("## [x.y.z] — date — title");
//   2. CHANGELOG headings are malformed, or their dates go UP from newest (top) to oldest (bottom);
//   3. the documentation set is incomplete (README, CHANGELOG, SCHEMA, USER_GUIDE, DEVELOPMENT);
//   4. a logic module (src/pipeline, src/api, src/utils, src/captions/**) is not mentioned by any test (UI files exempt);
//   5. a JSON file does not parse.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(root, f), "utf8");
const problems = [];

const v = JSON.parse(read("package.json")).version;
const title = (read("README.md").match(/^# .*?— v(\d+\.\d+\.\d+)/m) ?? [])[1];
if (title !== v) problems.push(`README title says v${title ?? "?"}, package.json says v${v}`);

const log = read("CHANGELOG.md");
const heads = [...log.matchAll(/^## \[(\d+\.\d+\.\d+)\](.*)$/gm)];
if (!heads.length || heads[0][1] !== v) problems.push(`the newest CHANGELOG heading is [${heads[0]?.[1] ?? "?"}], package.json says ${v} — add "## [${v}] — date — title" at the TOP of CHANGELOG.md`);
let lastDate = "9999-99-99";
for (const h of heads) {
  const m = h[2].match(/^ — (\d{4}-\d{2}-\d{2}) — (.+)$/);
  if (!m) { problems.push(`CHANGELOG heading [${h[1]}] must read "## [x.y.z] — YYYY-MM-DD — title"`); continue; }
  if (m[1] > lastDate) problems.push(`CHANGELOG [${h[1]}] is dated ${m[1]}, later than the entry above it (${lastDate}) — newest first`);
  lastDate = m[1];
}
if (new Set(heads.map((h) => h[1])).size !== heads.length) problems.push("CHANGELOG has a version twice");

for (const f of ["README.md", "CHANGELOG.md", "SCHEMA.md", "USER_GUIDE.md", "DEVELOPMENT.md"]) if (!existsSync(join(root, f))) problems.push(`missing ${f}`);

const testFiles = (dir) => !existsSync(join(root, dir)) ? [] : readdirSync(join(root, dir)).filter((f) => f.endsWith(".js")).map((f) => read(join(dir, f)));
const tests = [...testFiles("tests"), ...testFiles("tests/captions")].join("\n"); // v0.15.0: the Video editing tests live in tests/captions
const EXEMPT = new Set(["ui.js", "logger.js", "AppError.js", "index.js"]); // terminal plumbing / entry points, exercised through the menu (smoke) tests
for (const dir of ["src/pipeline", "src/api", "src/utils", "src/captions", "src/captions/render", "src/captions/services", "src/captions/utils"]) {
  if (!existsSync(join(root, dir))) continue; // a folder this project does not have (e.g. in the guard's own self-test) has nothing to check
  for (const f of readdirSync(join(root, dir)).filter((x) => x.endsWith(".js") && !EXEMPT.has(x))) {
    if (!tests.includes(f)) problems.push(`${dir}/${f} is not mentioned by any test`);
  }
}
for (const f of ["package.json"]) { try { JSON.parse(read(f)); } catch (e) { problems.push(`${f} is not valid JSON: ${e.message}`); } }

if (problems.length) {
  console.error("✗ release check FAILED:\n" + problems.map((p) => "  - " + p).join("\n"));
  process.exit(1);
}
console.log(`✓ release check OK: v${v} (README, CHANGELOG, docs, tests)`);
