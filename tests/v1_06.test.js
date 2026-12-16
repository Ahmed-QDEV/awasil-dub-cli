// v1.4.0: the Windows installer — setupPlan.js (the pure plan), scripts/setup.mjs (dry run), install.ps1 / Install.bat / "Awasil Dub.bat" (static checks; PowerShell is not available here).
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { spawnSync } from "node:child_process";
import * as SP from "../src/utils/setupPlan.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const all = { node: true, nodeModules: true, python: true, pythonModules: [], ffmpeg: true, git: true };

console.log("setupPlan.js — only what is missing is done");
await test("nothing missing → no steps; each missing program, package and module gets its own step", () => {
  assert.deepEqual(SP.planSteps(all), []);
  const ids = (f) => SP.planSteps({ ...all, ...f }).map((s) => s.id);
  assert.deepEqual(ids({ ffmpeg: false }), ["ffmpeg"]);
  assert.deepEqual(ids({ node: false, git: false }), ["node", "git"]);
  assert.deepEqual(ids({ nodeModules: false }), ["npm"]);
  assert.deepEqual(ids({ pythonModules: ["whisper_ctranslate2"] }), ["pip"]);
  assert.deepEqual(ids({ python: false }), ["python"], "no pip step without a Python");
  assert.equal(SP.planSteps({ ...all, ffmpeg: false })[0].pkg, "Gyan.FFmpeg");
});
await test("the final line: ✔ only when nothing failed and nothing remains; otherwise it says what is left and that re-running does only the rest", () => {
  assert.equal(SP.setupFinal({ failed: [], remaining: [] }).ok, true);
  assert.match(SP.setupFinal({ failed: [], remaining: [] }).text, /Awasil Dub/);
  const bad = SP.setupFinal({ failed: ["npm install failed"], remaining: [{ text: "FFmpeg is not installed" }] });
  assert.equal(bad.ok, false); assert.match(bad.text, /npm install failed; FFmpeg is not installed.*only does what is still missing/);
});
await test("the start file has CRLF and starts the tool in its own folder; the shortcut script never replaces an existing shortcut and escapes quotes", () => {
  const bat = SP.startBatContent();
  assert.match(bat, /^@echo off\r\ncd \/d "%~dp0"\r\n/); assert.ok(bat.includes("node bin\\dub-cli.js"));
  assert.ok(bat.includes('if not exist "node_modules\\chalk" goto setup') && bat.includes('call "%~dp0Install.bat"'), "the first start installs by itself — nobody types npm install");
  assert.ok(bat.includes("Close this window and open Awasil Dub again"), "a just-installed Node.js needs a new window");
  const ps = SP.shortcutScript({ target: "C:\\Users\\O'Neil\\Awasil Dub.bat", workDir: "C:\\Users\\O'Neil" });
  assert.ok(ps.includes("if (Test-Path $lnk) { Write-Output 'EXISTS'; exit 0 }"));
  assert.ok(ps.includes("O''Neil"), "a quote inside a path is doubled");
  assert.ok(!/Remove-Item|Delete|-Force/.test(ps));
  const withIcon = SP.shortcutScript({ target: "C:\\a\\Awasil Dub.bat", workDir: "C:\\a", icon: "C:\\a\\assets\\awasil-dub.ico" });
  assert.ok(withIcon.includes("if (Test-Path 'C:\\a\\assets\\awasil-dub.ico') { $s.IconLocation = 'C:\\a\\assets\\awasil-dub.ico' }"), "the shortcut gets the icon when the file exists");
  const ico = fs.readFileSync(path.join(root, "assets", "awasil-dub.ico"));
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 5], "a real .ico with 5 sizes");
  assert.equal(ico.subarray(ico.readUInt32LE(18), ico.readUInt32LE(18) + 4).toString("hex"), "89504e47", "the first image is a PNG (supported by Windows Vista and later)");
  assert.match(fs.readFileSync(path.join(root, "scripts/setup.mjs"), "utf8"), /icon: path\.join\(root, "assets", "awasil-dub\.ico"\)/);
  assert.match(fs.readFileSync(path.join(root, "src/web/index.html"), "utf8"), /rel="icon" type="image\/png" href="data:image\/png;base64,/, "the same picture is the browser tab icon");
});

await test("npm is started through the shell on Windows only (a .cmd file cannot be started without one); a failure is described by its real cause", () => {
  assert.deepEqual(SP.npmInvocation("win32"), { cmd: "npm", shell: true }); assert.deepEqual(SP.npmInvocation("linux"), { cmd: "npm", shell: false });
  assert.match(SP.describeFailure({ error: Object.assign(new Error("spawnSync npm.cmd EINVAL"), { code: "EINVAL" }) }), /EINVAL: spawnSync npm\.cmd EINVAL/);
  assert.equal(SP.describeFailure({ status: 1 }), "exit code 1");
  const src = read("scripts/setup.mjs"); assert.ok(src.includes("shell: npm.shell") && !src.includes('"npm.cmd"'));
});

console.log("install files — static checks (PowerShell itself is not available here)");
await test("install.ps1 is ASCII with CRLF, installs through winget only what is missing, never deletes, and ends by running scripts/setup.mjs", () => {
  const raw = fs.readFileSync(path.join(root, "install.ps1"));
  assert.ok(![...raw].some((b) => b > 127), "ASCII only");
  const t = raw.toString("latin1"); assert.ok(t.includes("\r\n") && !/[^\r]\n/.test(t), "CRLF everywhere");
  for (const id of Object.values(SP.WINGET)) assert.ok(t.includes(id), id + " is in install.ps1 (kept in step with setupPlan.js)");
  assert.match(t, /winget install -e --id \$m\.Id --accept-package-agreements --accept-source-agreements --silent/);
  assert.match(t, /node scripts\\setup\.mjs/);
  assert.ok(!/Remove-Item|rm -|rmdir|del /i.test(t), "the installer deletes nothing");
  const bat = fs.readFileSync(path.join(root, "Install.bat"), "latin1");
  assert.ok(/-ExecutionPolicy Bypass -File "%~dp0install\.ps1"/.test(bat) && bat.includes("\r\n"));
  assert.equal(fs.readFileSync(path.join(root, "Awasil Dub.bat"), "latin1"), SP.startBatContent("--web"), "the main start file opens the web page");
  assert.equal(fs.readFileSync(path.join(root, "Awasil Dub (terminal).bat"), "latin1"), SP.startBatContent());
  assert.ok(bat.includes("if not defined AWASIL_FROM_START pause"), "no double pause when started from the start file");
  assert.match(read(".gitattributes"), /\*\.bat -text[\s\S]*\*\.ps1 -text/, "line endings are kept exactly in the archive");
});
await test("scripts/setup.mjs --dry run: prints what is still to do, installs and writes nothing, and works before npm install (imports no npm package)", () => {
  const src = read("scripts/setup.mjs");
  assert.ok(!/from "chalk"|from "inquirer"/.test(src));
  assert.ok(!/fs\.rm|unlink|rmSync/.test(src), "setup never deletes");
  const before = fs.existsSync(path.join(root, "node_modules"));
  const r = spawnSync(process.execPath, [path.join(root, "scripts/setup.mjs")], { encoding: "utf8", env: { ...process.env, AWASIL_SETUP_DRYRUN: "1" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: nothing was installed or written\./);
  assert.equal(fs.existsSync(path.join(root, "node_modules")), before);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
