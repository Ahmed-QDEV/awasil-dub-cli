// v0.15.0: STEP 4 "Video editing" through the real main menu (stubbed chalk/inquirer, temporary project copy): menu 4 → the styles/themes/fonts list →
// the settings of the step (the AI key goes to the tool's SHARED key file, never into settings.json) → one more visit shows the key is already known → back to the main menu.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokecap-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
for (const d of ["themes", "fonts"]) fs.cpSync(path.join(root, d), path.join(proj, d), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ welcomeDone: true })); // v1.5.5: the three welcome questions were answered already (they are asked once)
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "DEEPSEEK_API_KEY"]) delete process.env[k];
globalThis.__LOG = [];

const KEY = "sk-ant-smoke-key-98765";
globalThis.__ANSWERS = [
  { match: /What do you want to do/, value: "4" },
  { match: /Video editing — what do you want to do/, value: "assets" },
  { match: /Video editing — what do you want to do/, value: "settings" },
  { match: /Settings of this step/, value: "key" },
  { match: /Paste the API key/, value: KEY },
  { match: /Settings of this step/, value: "back" },
  { match: /Video editing — what do you want to do/, value: "start" },       // no finished dub in Jobs → straight to the path question; empty = cancel
  { match: /Path to the video file/, value: "" },
  { match: /Video editing — what do you want to do/, value: "exit" },
  { match: /What do you want to do/, value: "q" },
];

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
const captured = [];
console.log = (...a) => { captured.push(a.join(" ")); };
try { await main(); } finally { console.log = realLog; }
const out = captured.join("\n");
if (globalThis.__ANSWERS.length) console.error(out.slice(-2000));
assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
assert.ok(!/Unscripted/.test(out), out.match(/.*Unscripted.*/)?.[0]);

assert.match(out, /STEP 4 — Video editing/);
assert.match(out, /Caption styles:/);
assert.match(out, /Starting colors for new fonts/);
assert.match(out, /Amiri/, "the fonts that ship with the tool are listed");
assert.match(out, /Captions · 1 of 2: Choose the video/);

const { getKey } = await import(pathToFileURL(path.join(proj, "src", "api", "keys.js")).href);
assert.equal(getKey("claude"), KEY, "the key is in the tool's shared encrypted key store (the same one steps 2–3 use for translation)");
for (const n of fs.readdirSync(path.dirname(process.env.AWASIL_SETTINGS_PATH))) { const f = path.join(path.dirname(process.env.AWASIL_SETTINGS_PATH), n); if (fs.statSync(f).isFile()) assert.ok(!fs.readFileSync(f, "utf8").includes(KEY), `${n} holds the key as readable text`); }
const settingsText = fs.readFileSync(process.env.DUB_SETTINGS_PATH, "utf8");
assert.ok(!settingsText.includes(KEY), "the key is not in settings.json");
assert.ok(!out.includes(KEY), "the key is not shown on screen");
const saved = JSON.parse(settingsText);
assert.ok(saved.captionsTool, "the settings of this step live in settings.json under captionsTool");
assert.equal(saved.captionsTool.providers.anthropic.apiKey, "");
assert.equal("model" in saved.captionsTool.whisper, false, "the Whisper model is the tool-wide one (Settings in the main menu)");
for (const d of ["Captions"]) assert.equal(fs.existsSync(path.join(proj, d, "preview.png")), false);
console.log("smoke-captions test passed — menu 4 → assets → shared key → start/cancel → back to the main menu");
