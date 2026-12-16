// setup.mjs — v1.4.0: finishes the installation once Node.js exists (install.ps1 calls it). Does only what is still missing; running it again is safe.
// It never deletes or replaces a file: an existing start file or desktop shortcut is kept.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { pickPython } from "../src/utils/python.js";
import { planSteps, startBatContent, shortcutScript, setupFinal, npmInvocation, describeFailure, PIP_PACKAGES } from "../src/utils/setupPlan.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", cwd: root, shell: false, ...opts });
const has = (cmd, args = ["--version"]) => { const r = run(cmd, args); return !r.error && r.status === 0; };
const say = (t) => console.log(t);

const facts = () => {
  const py = pickPython(PIP_PACKAGES.map((p) => p.replace(/-/g, "_")));
  const any = py.found[0] || null;
  return {
    node: true, // this script is running in it
    nodeModules: fs.existsSync(path.join(root, "node_modules", "chalk")) && fs.existsSync(path.join(root, "node_modules", "inquirer")),
    python: py.ok || !!any, pythonModules: py.ok ? [] : (any ? any.missing : PIP_PACKAGES), ffmpeg: has("ffmpeg", ["-version"]), git: has("git"),
    _py: py.ok ? py.python : any,
  };
};

const failed = [];
let f = facts();
let steps = planSteps(f);
say(steps.length ? `Still to do: ${steps.map((s) => s.text).join("; ")}.` : "Everything the tool needs is already installed.");
if (process.env.AWASIL_SETUP_DRYRUN === "1") { say("Dry run: nothing was installed or written."); process.exit(0); }

if (steps.some((s) => s.id === "npm")) {
  say("Installing the tool's own packages (npm install) …");
  const npm = npmInvocation();
  const r = run(npm.cmd, ["install", "--no-audit", "--no-fund"], { stdio: "inherit", shell: npm.shell });
  if (r.error || r.status) failed.push(`npm install failed (${describeFailure(r)}) — is the internet on?`);
}
if (steps.some((s) => s.id === "pip") && f._py) {
  say("Installing the transcription engine (pip) — a few minutes …");
  const r = run(f._py.cmd, [...f._py.args, "-m", "pip", "install", "-U", ...PIP_PACKAGES], { stdio: "inherit" });
  if (r.error || r.status) failed.push(`the transcription engine could not be installed (${describeFailure(r)})`);
}

// the start file (kept if it exists) and the desktop shortcut (Windows only; kept if it exists)
// "Awasil Dub" opens the tool in the browser (the web page); "Awasil Dub (terminal)" is the same tool in the black window
// only "Awasil Dub" (the web page) gets a desktop shortcut; "Awasil Dub (terminal).bat" and "Awasil Dub (agent).bat" (an AI assistant controls the tool, AGENT.md) are files in the folder
for (const [file, args, name] of [["Awasil Dub.bat", "--web", "Awasil Dub"], ["Awasil Dub (terminal).bat", "", null], ["Awasil Dub (agent).bat", "--agent", null]]) {
  const bat = path.join(root, file);
  if (!fs.existsSync(bat)) fs.writeFileSync(bat, startBatContent(args));
  if (process.platform === "win32" && name) {
    const r = run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", shortcutScript({ target: bat, workDir: root, name, icon: path.join(root, "assets", "awasil-dub.ico") })]);
    if (r.error || r.status) say(`The desktop shortcut “${name}” could not be made; use “${file}” in this folder.`);
    else say(String(r.stdout).includes("EXISTS") ? `The desktop shortcut “${name}” already exists — kept.` : `Desktop shortcut made: ${name}.`);
  }
}

f = facts();
steps = planSteps(f).filter((s) => s.id !== "npm" || !f.nodeModules);
const fin = setupFinal({ failed, remaining: steps });
console.log(`\n${fin.ok ? "✔" : "⚠"} ${fin.text}`);
process.exitCode = fin.ok ? 0 : 1;
