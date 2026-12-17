// updateScreen.js — v1.5.2: the screen side of the partial update (Settings → update, and the agent task "update"). The work is in utils/updateRun.js; this file
// only shows what will happen, asks, and finishes with ONE ✔/⚠ line. Nothing is changed before the person (or, in agent mode, the task's "apply": true) agrees.
import { say, status, askMenu, runInstall } from "../utils/ui.js";
import { runUpdate } from "../utils/updateRun.js";
import { npmInvocation } from "../utils/setupPlan.js";
import { PROJECT_ROOT } from "../config.js";

/** Installs the tool's packages again (a release can change them). @returns {Promise<boolean>} */
export async function installPackages(root = PROJECT_ROOT) {
  const n = npmInvocation();
  const r = await runInstall(n.cmd, ["install", "--no-audit", "--no-fund"], { cwd: root, shell: n.shell });
  return r.status === 0 && !r.error;
}

/**
 * @param {{current:string, mode?:"ask"|"plan"|"apply", root?:string, run?:typeof runUpdate, ask?:typeof askMenu, packages?:(root:string)=>Promise<boolean>}} o
 *   mode "ask": show the plan and ask (Settings) · "plan": only show it · "apply": do it without asking (agent task with "apply": true)
 * @returns {Promise<{ok:boolean, state:string, text:string, lines?:string[], restart?:boolean, latest?:string|null, replaced?:string[], added?:string[], savedNext?:string[], backupDir?:string}>}
 */
export async function updateScreen({ current, mode = "ask", root = PROJECT_ROOT, run = runUpdate, ask = askMenu, packages = installPackages }) {
  say.info("Looking for a newer version (asks GitHub; changes nothing yet) …");
  const look = await run({ root, current });
  if (look.state !== "plan") { say.final({ ok: look.ok, text: look.text }); return look; }
  say.plain(look.text); (look.lines || []).forEach((l) => say.plain(l));
  if (mode === "plan") { say.final({ ok: true, text: `${look.text} Nothing was changed. To update, ask again with apply = true (or use Settings → update).` }); return look; }
  if (mode === "ask") {
    const go = await ask("Update now?", [{ name: "Yes — replace only the changed files (the old ones are kept in the _backup folder)", value: true }, { name: "No — not now", value: false }]);
    if (!go) { say.final({ ok: true, text: "Not updated. Nothing was changed." }); return { ...look, ok: true, state: "declined", text: "Not updated." }; }
  }
  say.info("Downloading the changed files …");
  const r = await run({ root, current, apply: true, onProgress: (n, total, p) => status(`Downloaded ${n}/${total}: ${p}`) });
  status(null);
  if (!r.ok) { say.final({ ok: false, text: r.text }); return r; }
  let text = r.text; let ok = true;
  if (r.packagesChanged) {
    say.info("The tool's packages changed — installing them again …");
    ok = await packages(root);
    text += ok ? " The packages were installed again." : " The packages could not be installed again: run Install.bat once.";
  }
  if (r.savedNext?.length) say.warn(`Files you edited were kept; the release's version is next to them: ${r.savedNext.join(", ")}`);
  say.info(`Old copies are in ${r.backupDir}`);
  say.final({ ok, text });
  return { ...r, ok, text };
}
