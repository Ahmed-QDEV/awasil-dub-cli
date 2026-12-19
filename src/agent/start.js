// start.js — v1.5.1: AGENT MODE (`node bin/dub-cli.js --agent`). The tool runs without a screen and is controlled through the folder `agent/` (see protocol.js and AGENT.md).
// Every line and question goes to a session (the same one the web page uses); runner.js writes it to agent/state.json and agent/transcript.txt.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSession } from "../web/session.js";
import { createRunner } from "./runner.js";
import { checkSettingsPatch, planForTask } from "./protocol.js";
import { useWebFrontend, setAgentMode, say } from "../utils/ui.js";
import config from "../config.js";
import { getSettings, saveSettings, redactSettings } from "../settings.js";
import { setKey, hasKey, KEY_PROVIDERS, maskKey } from "../api/keys.js";
import { listJobs, statusLabel } from "../jobs.js";
import { listResults } from "../web/media.js";
import { updateScreen } from "../workflow/updateScreen.js";
import { checkForUpdate } from "../utils/updateCheck.js";
import { collectReadiness, rowLines, readinessFinal } from "../pipeline/readiness.js";
import { runPlan, settingsForPlan } from "../workflow/autopilotCore.js";
import { realDeps } from "../workflow/autopilot.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const VERSION = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

/** The task handlers. `runMenu` (from index.js) opens the normal menu: every question then waits in state.json for an answer. */
export const makeHandlers = ({ runMenu }) => ({
  async dub(task) {
    const saved = getSettings().autoPlan;
    const p = planForTask(task, saved);
    if (!p.ok) { say.final({ ok: false, text: p.error }); return { ok: false, text: p.error }; }
    const r = await runPlan({ file: task.file, plan: p.plan, say, deps: realDeps() });
    return { ok: r.ok, text: r.text, uncertainLines: r.uncertain ?? null };
  },
  async check(task) {
    const s = getSettings(); const plan = task.useSavedPlan === false ? null : s.autoPlan;
    const res = await collectReadiness(plan ? settingsForPlan(s, plan) : s);
    const lines = res.rows.flatMap((r) => rowLines(r)); lines.forEach((l) => say.plain(l));
    const f = readinessFinal(res); say.final(f);
    return { ok: f.ok, text: f.text, rows: lines };
  },
  async "get-settings"() {
    const keys = Object.fromEntries(KEY_PROVIDERS.map((k) => [k, hasKey(k)])); // only whether a key is saved — never the key
    say.ok("Settings read."); return { ok: true, text: "Current settings.", settings: redactSettings(getSettings()), keysSaved: keys };
  },
  async "set-settings"(task) {
    const c = checkSettingsPatch(task.settings, config.defaults);
    if (!c.ok) { say.final({ ok: false, text: `Not changed: ${c.errors.join("; ")}.` }); return { ok: false, text: `Not changed: ${c.errors.join("; ")}.` }; }
    saveSettings(c.clean); say.final({ ok: true, text: `Saved: ${Object.keys(c.clean).join(", ") || "nothing"}.` });
    return { ok: true, text: `Saved: ${Object.keys(c.clean).join(", ")}.`, settings: redactSettings(getSettings()) };
  },
  async "set-key"(task) {
    if (!KEY_PROVIDERS.includes(task.provider)) { const t = `Unknown provider "${task.provider}". Known: ${KEY_PROVIDERS.join(", ")}.`; say.final({ ok: false, text: t }); return { ok: false, text: t }; }
    try { setKey(task.provider, task.value); } catch (e) { say.final({ ok: false, text: e.message }); return { ok: false, text: e.message }; }
    const t = `Key saved for ${task.provider} (${maskKey(task.value)}).`; say.final({ ok: true, text: t }); return { ok: true, text: t };
  },
  async "list-jobs"() {
    const jobs = listJobs().map((j) => ({ id: j.id, status: j.status, label: statusLabel(j), source: j.sourcePath || null }));
    say.final({ ok: true, text: `${jobs.length} job(s).` }); return { ok: true, text: `${jobs.length} job(s).`, jobs };
  },
  async "list-results"() {
    // the finished dubs of every job with their full paths (the web page shows each result where it is made)
    const jobs = listResults(config.jobs.dir).map((j) => ({ id: j.id, folder: path.join(config.jobs.dir, j.id, "output"), original: j.original?.name ?? null, results: j.results.map((r) => ({ file: r.name, path: path.join(config.jobs.dir, j.id, "output", r.name), what: r.label, kind: r.kind, bytes: r.size })) }));
    const n = jobs.reduce((a, j) => a + j.results.length, 0); say.final({ ok: true, text: `${n} result file(s) in ${jobs.length} job(s).` });
    return { ok: true, text: `${n} result file(s) in ${jobs.length} job(s).`, jobs };
  },
  async update(task) {
    // without "apply": true it only shows what would change; with it the changed files are replaced (the old ones kept in _backup) and the tool must be restarted
    const r = await updateScreen({ current: VERSION, mode: task.apply === true ? "apply" : "plan" });
    return { ok: r.ok, text: r.text, state: r.state, latest: r.latest ?? null, changes: r.lines ?? [], restartNeeded: Boolean(r.restart), savedNext: r.savedNext ?? [], backupDir: r.backupDir ?? null };
  },
  async "version-check"() {
    const r = await checkForUpdate({ current: VERSION }); say.final({ ok: r.state !== "unknown", text: r.text }); return { ok: r.state !== "unknown", text: r.text, latest: r.latest || null, url: r.url || null };
  },
  async menu() { await runMenu(); return { ok: true, text: "The menu was closed (Quit)." }; },
});

/** Starts the agent mode and keeps the process alive. */
export async function startAgentMode({ runMenu, dir = path.join(root, "agent"), every = 1000, print = (t) => console.log(t) } = {}) {
  const session = createSession();
  useWebFrontend(session); setAgentMode(true);
  const runner = createRunner({ dir, session, handlers: makeHandlers({ runMenu }), version: VERSION });
  const readme = path.join(dir, "README.txt");
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, "Agent folder of Awasil Dub CLI. The full instructions are in AGENT.md (in the tool's folder).\nWrite task.json here to give the tool a task; read state.json to see what it does.\n");
  print(`\nAwasil Dub — agent mode (v${VERSION}). Watching: ${dir}\nAn assistant with access to this folder can now write task.json (see AGENT.md). Keep this window open; Ctrl+C stops it.\n`);
  runner.tick();
  const timer = setInterval(() => { try { runner.tick(); } catch (e) { print(`agent: ${e.message}`); } }, every);
  await new Promise((resolve) => { process.once("SIGINT", resolve); process.once("SIGTERM", resolve); });
  clearInterval(timer);
}
