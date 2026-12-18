// reveal.js — v1.5.3: "Show in folder" — opens the computer's file manager on the folder of a result, with the file selected where the system can do that.
// Only ever called by the web server for a file media.js has already verified; it opens nothing but a folder window and never changes a file.
import path from "node:path";
import { spawn } from "node:child_process";

/** The command that shows `file` in the file manager. @returns {{cmd:string, args:string[], opts:object}} */
export function revealCommand(file, platform = process.platform) {
  if (platform === "win32") return { cmd: "explorer.exe", args: [`/select,"${file}"`], opts: { windowsVerbatimArguments: true } }; // explorer wants /select,"path" exactly
  if (platform === "darwin") return { cmd: "open", args: ["-R", file], opts: {} };
  return { cmd: "xdg-open", args: [path.dirname(file)], opts: {} }; // Linux file managers have no common "select this file"
}

/** Starts it and does not wait (explorer.exe also ends with a non-zero code when it worked). @returns {boolean} false when the program could not be started */
export function reveal(file, { spawnFn = spawn, platform = process.platform } = {}) {
  try {
    const c = revealCommand(file, platform);
    const ch = spawnFn(c.cmd, c.args, { detached: true, stdio: "ignore", ...c.opts });
    ch.on?.("error", () => {}); ch.unref?.();
    return true;
  } catch { return false; }
}
