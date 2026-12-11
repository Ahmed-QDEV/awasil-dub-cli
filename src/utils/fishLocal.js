// fishLocal.js — the Fish Audio model can run on your own computer (free for personal / research use; see its licence).
// Batch v0.8.0: new. The tool prints the exact commands, or downloads the weights with the Python that has huggingface_hub.
// Serving the model needs the Fish Speech project itself (GPU, its own setup): the tool does not install that; once a server answers,
// set "Fish Audio server address" in Settings → API and pick Fish Audio — no key is needed.
import path from "node:path";
import { spawn as nodeSpawn } from "node:child_process";
import { pickPython } from "./python.js";
import { PROJECT_ROOT } from "../config.js";

export const FISH_REPO = "fishaudio/s2-pro";
export const FISH_LINKS = {
  repo: "https://github.com/fishaudio/fish-speech",
  weights: "https://huggingface.co/fishaudio/s2-pro",
  selfHosting: "https://docs.fish.audio/developer-guide/self-hosting/introduction",
};
export const LICENCE_NOTE = "Licence (as quoted to the tool's author, not checked by the tool): the S2-Pro weights are free for research / non-commercial use; commercial use needs a licence from Fish Audio. Read the licence on the model page first.";

export const resolveDir = (dir) => path.resolve(PROJECT_ROOT, dir || "models/fish-s2-pro");

/** The commands a person can paste (also what the tool runs itself). */
export function suggestCommands(dir) {
  const d = resolveDir(dir);
  return [
    "pip install -U huggingface_hub",
    `python -c "from huggingface_hub import snapshot_download; snapshot_download(repo_id='${FISH_REPO}', local_dir=r'${d}')"`,
    `git clone ${FISH_LINKS.repo}   # then follow its README to start the local server`,
  ];
}

/**
 * Downloads the weights with a Python that has huggingface_hub.
 * @returns {Promise<{ok:boolean, reason?:string, python?:string, dir:string}>}
 */
export async function downloadFishModel({ dir, pick = pickPython, spawnFn = nodeSpawn } = {}) {
  const d = resolveDir(dir);
  const found = pick(["huggingface_hub"]);
  if (!found.ok) return { ok: false, reason: found.found.length ? "huggingface_hub is not installed in any Python found (pip install -U huggingface_hub)" : "Python was not found", dir: d };
  const py = found.python;
  const code = `from huggingface_hub import snapshot_download; snapshot_download(repo_id='${FISH_REPO}', local_dir=r'${d}')`;
  const exit = await new Promise((resolve) => {
    const ch = spawnFn(py.cmd, [...py.args, "-c", code], { stdio: "inherit" });
    ch.on("error", () => resolve(-1));
    ch.on("close", (c) => resolve(c));
  });
  return exit === 0 ? { ok: true, python: py.exe, dir: d } : { ok: false, reason: `the download stopped (exit ${exit}). If the model asks for a licence, accept it on ${FISH_LINKS.weights} and run: huggingface-cli login`, python: py.exe, dir: d };
}
