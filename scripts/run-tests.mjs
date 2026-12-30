// run-tests.mjs — runs every test file ONE BY ONE and does not stop at the first failure (npm test used to stop there, hiding the rest).
//   node scripts/run-tests.mjs unit    → the quick tests (npm test)
//   node scripts/run-tests.mjs smoke   → the menu-flow tests (npm run smoke)
//   node scripts/run-tests.mjs all
// A failed file prints the end of its output; the exit code is 1 when any file failed. Nothing here is a test itself: the files are listed below, one place.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const UNIT = [
  "scripts/check-release.mjs",
  "tests/pure.test.js", "tests/release.test.js", "tests/mixed.test.js", "tests/autofix.test.js", "tests/levels.test.js", "tests/python.test.js",
  "tests/fishlocal.test.js", "tests/mixed-step1.test.js", "tests/blocks.test.js", "tests/audio.test.js", "tests/lipsync.test.js", "tests/blocks-audio.test.js",
  "tests/api.test.js", "tests/fallback.test.js",
  "tests/v0_09.test.js", "tests/v0_10.test.js", "tests/v0_11.test.js", "tests/v0_12.test.js", "tests/v0_13.test.js", "tests/v0_14.test.js", "tests/v0_15.test.js", "tests/v1_00.test.js", "tests/v1_00b.test.js", "tests/v1_01.test.js", "tests/v1_02.test.js", "tests/v1_03.test.js", "tests/v1_04.test.js", "tests/v1_05.test.js", "tests/v1_06.test.js", "tests/v1_07.test.js", "tests/v1_08.test.js", "tests/v1_09.test.js", "tests/v1_10.test.js", "tests/v1_11.test.js", "tests/v1_12.test.js", "tests/v1_13.test.js", "tests/v1_14.test.js", "tests/v1_15.test.js", "tests/v1_16.test.js",
  ["--test", "tests/captions/ai.test.js", "tests/captions/core.test.js", "tests/captions/fontentries.test.js", "tests/captions/io.test.js", "tests/captions/safearea.test.js", "tests/captions/whisper.test.js", "tests/captions/wizard.test.js"],
];
export const SMOKE = [
  "tests/smoke.test.js", "tests/smoke-api.test.js", "tests/smoke-blocks.test.js", "tests/smoke-repair.test.js", "tests/smoke-vc.test.js", "tests/smoke-style.test.js", "tests/smoke-preview.test.js", "tests/smoke-lipsync.test.js",
  "tests/smoke-settings.test.js", "tests/smoke-target.test.js", "tests/smoke-web.test.js", "tests/smoke-agent.test.js", "tests/smoke-mcp.test.js", "tests/smoke-update.test.js", "tests/smoke-install-live.test.js", "tests/smoke-seedvc-install.test.js", "tests/smoke-captions.test.js",
];

const which = process.argv[2] || "unit";
const list = which === "smoke" ? SMOKE : which === "all" ? [...UNIT, ...SMOKE] : UNIT;
const failed = [];
let n = 0;
for (const entry of list) {
  const args = Array.isArray(entry) ? entry : [entry];
  const label = Array.isArray(entry) ? `node --test (${entry.length - 1} captions files)` : entry;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  n++;
  if (r.status === 0) console.log(`  ok   ${label}  (${sec}s)`);
  else {
    failed.push(label);
    console.log(`  FAIL ${label}  (${sec}s)`);
    const text = `${r.stdout || ""}\n${r.stderr || ""}`.trim().split("\n").filter((l) => !/^\s+at /.test(l)).slice(-14).join("\n");
    console.log(text.split("\n").map((l) => `       ${l}`).join("\n"));
  }
}
console.log(failed.length ? `\n${failed.length} of ${n} test files FAILED:\n  - ${failed.join("\n  - ")}` : `\nAll ${n} test files passed.`);
process.exit(failed.length ? 1 : 0);
