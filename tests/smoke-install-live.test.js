// v1.5.2: runInstall (ui.js) — an installer's output reaches the web page / the agent files instead of staying in the terminal window.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokelive-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs"); process.env.DUB_SETTINGS_PATH = path.join(tmp, "s.json");

const ui = await import(pathToFileURL(path.join(proj, "src/utils/ui.js")).href);
const { createSession } = await import(pathToFileURL(path.join(proj, "src/web/session.js")).href);

// the terminal: unchanged behaviour (the program writes to the window; the result is its exit status)
const plain = await ui.runInstall(process.execPath, ["-e", "process.exit(0)"]);
assert.equal(plain.status, 0);
assert.equal((await ui.runInstall(process.execPath, ["-e", "process.exit(3)"])).status, 3);

// the web page / the agent: lines become lines, "\r" and block-character progress become the status line, spinner characters and blanks are dropped
const session = createSession(); const statuses = [];
session.subscribe((e) => { if (e.type === "status") statuses.push(e.text); });
ui.useWebFrontend(session);
const script = `
process.stdout.write("Collecting whisper-ctranslate2\\n");
process.stdout.write("Downloading 10%\\rDownloading 55%\\rDownloading 100%\\n");
process.stdout.write("  \\n- \\n\\\\ \\n");
process.stdout.write("██████░░░░ 60%\\n");
process.stderr.write("WARNING: something on stderr\\n");
process.stdout.write("Successfully installed it");`; // no final newline on purpose
const r = await ui.runInstall(process.execPath, ["-e", script]);
assert.equal(r.status, 0);
const lines = session.snapshot().lines.map((e) => e.text);
for (const want of ["Collecting whisper-ctranslate2", "WARNING: something on stderr", "Successfully installed it"]) assert.ok(lines.includes(want), want + " in " + JSON.stringify(lines));
assert.ok(statuses.includes("Downloading 10%") && statuses.includes("Downloading 55%"), "progress updates went to the status line: " + JSON.stringify(statuses));
assert.ok(statuses.some((t) => /██████/.test(t || "")), "a block-character progress bar is a status, not a log line");
assert.ok(!lines.some((l) => /█/.test(l)) && !lines.includes("-") && !lines.includes("\\"), "no bars or spinner characters in the log");
assert.equal(statuses.at(-1), null, "the status line is cleared at the end");
assert.equal((await ui.runInstall(process.execPath, ["-e", "process.exit(5)"])).status, 5);
const missing = await ui.runInstall("definitely-not-a-program-xyz", []); assert.ok(missing.error, "a missing program is an error, not a crash");
ui.useWebFrontend(null);
console.log("smoke-install-live test passed — installer output: terminal unchanged; page/agent get lines, progress as status, exit codes and missing programs reported");
