// python.js — which Python should run a helper script?
// Several Pythons often coexist (python.org 3.13, Microsoft Store alias, py launcher …) and `pip` installs into ONE of them,
// while a bare `python` may start another. So every candidate is tried and the first one that really has the needed modules wins.
// DUB_PYTHON (full path to python.exe) is tried first and lets you pin the interpreter.
import { spawnSync } from "node:child_process";

export function pythonCandidates() {
  const list = [];
  if (process.env.DUB_PYTHON) list.push({ cmd: process.env.DUB_PYTHON, args: [] });
  if (process.platform === "win32") list.push({ cmd: "py", args: ["-3"] }, { cmd: "python", args: [] }, { cmd: "python3", args: [] });
  else list.push({ cmd: "python3", args: [] }, { cmd: "python", args: [] });
  return list;
}

/**
 * @param modules importable module names that must be present
 * @param opts.run  injectable spawnSync (tests)
 * @returns {{ok:boolean, python?:object, found:{cmd:string,args:string[],exe:string,missing:string[]}[]}}
 */
export function pickPython(modules, { candidates = pythonCandidates(), run = spawnSync } = {}) {
  const found = [];
  for (const c of candidates) {
    const r = run(c.cmd, [...c.args, "-c", "import sys; print(sys.executable)"], { encoding: "utf8" });
    if (r.error || r.status !== 0) continue; // not installed / a Store stub that does nothing
    const exe = String(r.stdout || "").trim().split(/\r?\n/).pop();
    if (!exe || found.some((f) => f.exe === exe)) continue;
    const missing = modules.filter((m) => run(c.cmd, [...c.args, "-c", `import ${m}`], { encoding: "utf8" }).status !== 0);
    const entry = { ...c, exe, missing };
    found.push(entry);
    if (!missing.length) return { ok: true, python: entry, found };
  }
  return { ok: false, found };
}
