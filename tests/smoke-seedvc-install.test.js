// v0.14.0: the Seed-VC installer fixes the Python problem BY ITSELF — with FAKE git / python / py / winget programs on PATH (nothing real is downloaded or installed).
//   S1  only Python 3.13 on the computer, no installer possible here → says so, changes nothing, never touches the 3.13 Python
//   S2  Python 3.11 present → clone → separate environment (venv) → pip INSIDE it; the 3.13 Python is never asked to install anything
//   S3  Windows (mocked), no Python 3.10–3.12 → asks, installs Python 3.10 with winget, then the same as S2 (and: answering "no" runs nothing)
//   S4  "show me the commands" lists the venv step (and the winget step when Python is missing) and runs nothing
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-seedinst-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
delete process.env.DUB_PYTHON;
globalThis.__LOG = [];

const { offerSeedVcSetup } = await import(pathToFileURL(path.join(proj, "src", "workflow", "stages.js")).href);
const { default: config } = await import(pathToFileURL(path.join(proj, "src", "config.js")).href);
const realPath = process.env.PATH, realPlatform = process.platform;
const setPlatform = (p) => Object.defineProperty(process, "platform", { value: p, configurable: true });

const ENV_PY = `#!/bin/sh
ENV="$(cd "$(dirname "$0")/.." && pwd)"
case "$1" in
  -c) case "$2" in
        *sys.executable*) echo "$ENV/bin/python";;
        *version_info*) echo "3.10";;
        *torch.cuda*) echo "cpu";;
        import\\ *) [ -f "$ENV/.installed" ] || exit 1;;
      esac; exit 0;;
  -m) if [ "$2" = pip ]; then echo "ENVPIP $* (cwd $(pwd))" >> "$FAKE_LOG"; touch "$ENV/.installed"; exit 0; fi;;
esac
exit 0
`;
// a base Python that reports version $1 and can make a venv (which holds a copy of ENV_PY under bin/ and Scripts/)
const basePy = (version) => `#!/bin/sh
[ "\${1#-3.}" != "$1" ] && { V="\${1#-}"; shift; } || V="${version}"
case "$1" in
  -c) case "$2" in *version_info*) echo "$V";; *sys.executable*) echo "$0";; esac; exit 0;;
  -m) if [ "$2" = venv ]; then mkdir -p "$3/bin" "$3/Scripts"; cp "$FAKE_ENVPY" "$3/bin/python"; cp "$FAKE_ENVPY" "$3/Scripts/python.exe"; chmod +x "$3/bin/python" "$3/Scripts/python.exe"; echo "VENV by $V $3" >> "$FAKE_LOG"; exit 0; fi
      if [ "$2" = pip ]; then echo "WRONG-PIP in the base Python $V" >> "$FAKE_LOG"; exit 1; fi;;
esac
exit 0
`;
const GIT = `#!/bin/sh
case "$1" in
  clone) mkdir -p "$3"; echo "print('fake')" > "$3/inference.py"; printf "torch==2.4.0\\nresemblyzer\\nmunch==4.0.0\\n" > "$3/requirements.txt"; echo "GIT clone $3" >> "$FAKE_LOG";;
  -C) [ "$3" = rev-parse ] && echo "0123456789abcdef0123456789abcdef01234567";;
  checkout) echo "GIT checkout $2" >> "$FAKE_LOG";;
esac
exit 0
`;
const WINGET = `#!/bin/sh
[ "$1" = "--version" ] && { echo v1; exit 0; }
echo "WINGET $*" >> "$FAKE_LOG"
cp "$FAKE_BIN/_py_template" "$FAKE_BIN/py"; chmod +x "$FAKE_BIN/py"
exit 0
`;
const DEAD = "#!/bin/sh\nexit 127\n";

let n = 0;
/** a fresh fake computer: {bin, log, dir (where Seed-VC would go)} */
function computer({ python310 = false, python311 = false, winget = false } = {}) {
  n++;
  const bin = path.join(tmp, `bin${n}`);
  fs.mkdirSync(bin, { recursive: true });
  const put = (name, text) => { fs.writeFileSync(path.join(bin, name), text); fs.chmodSync(path.join(bin, name), 0o755); };
  const log = path.join(tmp, `log${n}.txt`);
  fs.writeFileSync(log, "");
  fs.writeFileSync(path.join(bin, "_env_py"), ENV_PY);
  put("git", GIT);
  put("python3", basePy("3.13")); put("python", basePy("3.13"));          // the maintainer's Python 3.13
  for (const v of ["3.10", "3.11", "3.12"]) put(`python${v}`, v === "3.10" && python310 ? basePy("3.10") : v === "3.11" && python311 ? basePy("3.11") : DEAD);
  put("_py_template", basePy("3.13"));                                     // what `py` becomes once winget "installs Python": it knows -3.10
  if (winget) put("winget", WINGET);
  process.env.PATH = `${bin}:${realPath}`;
  process.env.FAKE_LOG = log; process.env.FAKE_BIN = bin; process.env.FAKE_ENVPY = path.join(bin, "_env_py");
  fs.writeFileSync(process.env.DUB_SETTINGS_PATH, "{}");
  return { bin, log, dir: path.join(tmp, `models${n}`, "seed-vc"), read: () => fs.readFileSync(log, "utf8") };
}
async function run(comp, answers, platform = realPlatform) {
  globalThis.__ANSWERS = answers.slice();
  setPlatform(platform);
  const captured = [];
  const realLog = console.log;
  console.log = (...a) => captured.push(a.join(" "));
  let result;
  try { result = await offerSeedVcSetup(comp.dir, { ok: false, problems: [`inference.py was not found in ${comp.dir}`] }, { ...config.defaults, seedVcCommit: "" }); }
  finally { console.log = realLog; setPlatform(realPlatform); process.env.PATH = realPath; }
  assert.deepEqual(globalThis.__ANSWERS, [], "every scripted answer was used");
  const out = captured.join("\n");
  assert.ok(!/Unscripted/.test(out), out.match(/.*Unscripted.*/)?.[0]);
  return { result, out };
}
let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exit(1); } }
const INSTALL = { match: /^Seed-VC$/, value: "install" };

await test("S1: only Python 3.13 and no installer → a clear message, nothing is run, the 3.13 Python is never asked to install", async () => {
  const c = computer();
  const { result, out } = await run(c, [INSTALL]);
  assert.equal(result, null);
  assert.match(out, /No Python 3\.10 \/ 3\.11 \/ 3\.12 was found/); assert.match(out, /3\.13/);
  assert.match(out, /python-31011/, "the download page is shown");
  assert.equal(c.read(), "", "git, pip, venv: nothing ran");
});
await test("S2: Python 3.11 present → clone, a separate environment, pip INSIDE it (never the 3.13 Python); the commit is remembered; the result points at the environment", async () => {
  const c = computer({ python311: true });
  const { result, out } = await run(c, [INSTALL]);
  assert.ok(result, out);
  assert.match(out, /own Python environment, made from Python 3\.11/);
  const log = c.read();
  assert.match(log, /GIT clone .*seed-vc/); assert.match(log, /VENV by 3\.11 .*seed-vc-env/);
  assert.match(log, /ENVPIP -m pip install -r requirements-awasil\.txt \(cwd .*seed-vc\)/, "pip ran with the environment's own python, inside the Seed-VC folder, from the filtered list");
  // v0.15.0: resemblyzer (evaluation-only; its webrtcvad needs the Windows SDK to compile) is left out of the copy; the project's own file is untouched
  const mine = fs.readFileSync(path.join(c.dir, "requirements-awasil.txt"), "utf8");
  assert.ok(!/resemblyzer/.test(mine) && /torch==2\.4\.0/.test(mine) && /munch==4\.0\.0/.test(mine), mine);
  assert.match(fs.readFileSync(path.join(c.dir, "requirements.txt"), "utf8"), /resemblyzer/);
  assert.ok(!/WRONG/.test(log), log);
  assert.ok(log.indexOf("GIT clone") < log.indexOf("VENV") && log.indexOf("VENV") < log.indexOf("ENVPIP"), "order: clone → environment → packages");
  assert.match(result.python.cmd, /seed-vc-env\/bin\/python$/);
  assert.equal(JSON.parse(fs.readFileSync(process.env.DUB_SETTINGS_PATH, "utf8")).seedVcCommit, "0123456789abcdef0123456789abcdef01234567");
  assert.ok(fs.existsSync(path.join(path.dirname(c.dir), "seed-vc-env", "bin", "python")));
});
await test("S2b: run again with the environment there → no new environment, pip tried again inside it (a retry after a network failure works)", async () => {
  const c = computer({ python311: true });
  await run(c, [INSTALL]);
  fs.rmSync(path.join(path.dirname(c.dir), "seed-vc-env", ".installed"));
  fs.writeFileSync(c.log, "");
  const { result } = await run(c, [INSTALL]);
  assert.ok(result);
  const log = c.read();
  assert.ok(!/VENV|GIT clone/.test(log), log); assert.match(log, /ENVPIP/);
});
await test("S3: Windows without a suitable Python → asks, winget installs Python 3.10, then the environment is made from it", async () => {
  const c = computer({ winget: true });
  const { result, out } = await run(c, [INSTALL, { match: /Install Python 3\.10 now/, value: true }], "win32");
  assert.ok(result, out);
  assert.match(out, /The tool can install Python 3\.10 for it/);
  const log = c.read();
  assert.match(log, /WINGET install -e --id Python\.Python\.3\.10 --accept-package-agreements --accept-source-agreements/);
  assert.match(log, /VENV by 3\.10 .*seed-vc-env/, "the environment is made by `py -3.10`");
  assert.ok(log.indexOf("WINGET") < log.indexOf("VENV") && log.indexOf("VENV") < log.indexOf("ENVPIP"));
  assert.match(result.python.cmd, /seed-vc-env\/Scripts\/python\.exe$/);
});
await test("S3b: the maintainer says no to installing Python → nothing runs", async () => {
  const c = computer({ winget: true });
  const { result } = await run(c, [INSTALL, { match: /Install Python 3\.10 now/, value: false }], "win32");
  assert.equal(result, null); assert.equal(c.read(), "");
});
await test("S3c: Windows without winget → says to install Python 3.10 from python.org; nothing runs", async () => {
  const c = computer();
  const { result, out } = await run(c, [INSTALL], "win32");
  assert.equal(result, null); assert.match(out, /could not be installed automatically/); assert.equal(c.read(), "");
});
await test("S4: 'show me the commands' prints the environment steps (and the winget step when Python is missing) and runs nothing", async () => {
  const a = computer({ python311: true });
  const r1 = await run(a, [{ match: /^Seed-VC$/, value: "show" }]);
  assert.equal(r1.result, null);
  assert.match(r1.out, /-m venv .*seed-vc-env/); assert.match(r1.out, /seed-vc-env\/bin\/python -m pip install -r requirements-awasil\.txt/); assert.match(r1.out, /Get-Content requirements\.txt.*resemblyzer.*Set-Content requirements-awasil\.txt/, "the manual route makes the same file"); assert.ok(!/winget/.test(r1.out));
  assert.equal(a.read(), "");
  const b = computer({ winget: true });
  const r2 = await run(b, [{ match: /^Seed-VC$/, value: "show" }], "win32");
  assert.match(r2.out, /winget install -e --id Python\.Python\.3\.10/); assert.match(r2.out, /py -3\.10 -m venv/);
  assert.equal(b.read(), "");
});
await test("skip → nothing runs", async () => {
  const c = computer({ python311: true });
  const { result } = await run(c, [{ match: /^Seed-VC$/, value: "skip" }]);
  assert.equal(result, null); assert.equal(c.read(), "");
});
console.log(`smoke-seedvc-install test passed (${passed})`);
