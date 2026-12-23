// protocol.js — v1.5.1: the file protocol of the AGENT MODE (pure functions; no screen, no network).
import { PRIVATE_TEXT } from "../settings.js";

// An AI assistant that can read and write files in the tool's folder (a filesystem connector, or a coding agent) controls the tool through the folder `agent/`:
//   agent/task.json     ← the assistant writes ONE task here (the tool picks it up and moves it to agent/tasks/)
//   agent/answer.json   ← the assistant answers the question that is waiting (the tool moves it to agent/answers/)
//   agent/state.json    → the tool says what it is doing, the open question, the last lines, the last result
//   agent/transcript.txt→ the whole session as text
// Total deletion of the tool is the one thing an assistant can never do (the person does it from Settings).

export const ACTIONS = Object.freeze(["dub", "check", "get-settings", "set-settings", "set-key", "list-jobs", "list-results", "version-check", "update", "menu"]);

const LIPSYNC = ["none", "wav2lip", "service"];
const isStr = (x) => typeof x === "string" && x.trim() !== "";

/** Reads the text of task.json. @returns {{ok:true, task:object}|{ok:false, error:string}} */
export function parseTask(text) {
  let t;
  try { t = JSON.parse(text); } catch (e) { return { ok: false, error: `task.json is not valid JSON (${e.message}). Write one JSON object, e.g. {"action":"check"}.` }; }
  if (!t || typeof t !== "object" || Array.isArray(t)) return { ok: false, error: "task.json must be one JSON object." };
  if (t.action === "destroy" || /destroy|uninstall|erase|wipe/i.test(String(t.action))) return { ok: false, error: "Total deletion of the tool is never done by an assistant. The person does it from Settings → Destroy the tool." };
  if (!ACTIONS.includes(t.action)) return { ok: false, error: `Unknown action "${t.action}". Actions: ${ACTIONS.join(", ")}.` };
  if (t.action === "dub") {
    if (!isStr(t.file)) return { ok: false, error: '"dub" needs "file": the full path of the video or audio.' };
    if (t.lipsync !== undefined && !LIPSYNC.includes(t.lipsync)) return { ok: false, error: `"lipsync" must be one of ${LIPSYNC.join(", ")}.` };
    if (t.lipsync === "service" && t.lipsyncProvider !== undefined && !isStr(t.lipsyncProvider)) return { ok: false, error: '"lipsyncProvider" must be a name such as "syncso".' };
  }
  if (t.action === "set-settings" && (!t.settings || typeof t.settings !== "object" || Array.isArray(t.settings))) return { ok: false, error: '"set-settings" needs "settings": an object of names and values (see get-settings).' };
  if (t.action === "update" && t.apply !== undefined && typeof t.apply !== "boolean") return { ok: false, error: '"apply" must be true or false (false or missing = only show what would change).' };
  if (t.action === "set-key" && (!isStr(t.provider) || !isStr(t.value))) return { ok: false, error: '"set-key" needs "provider" and "value".' };
  return { ok: true, task: t };
}

/** The copy of a task that is kept in agent/tasks/: a typed key is never stored. */
export const redactTask = (t) => (t && t.action === "set-key" ? { ...t, value: "********" } : t && t.action === "set-settings" && t.settings && typeof t.settings === "object"
  ? { ...t, settings: Object.fromEntries(Object.entries(t.settings).map(([k, v]) => [k, PRIVATE_TEXT.includes(k) && typeof v === "string" && v ? "********" : v])) } : t);

/** The plan for a "dub" task: the task's own choices over the saved automatic plan. @returns {{ok:true, plan:object}|{ok:false, error:string}} */
export function planForTask(task, saved) {
  const base = saved || {};
  const plan = {
    translateProvider: task.translateProvider ?? base.translateProvider ?? null,
    voiceProvider: task.voiceProvider ?? base.voiceProvider ?? null,
    lipsync: task.lipsync ?? base.lipsync ?? "none",
    lipsyncProvider: task.lipsyncProvider ?? base.lipsyncProvider ?? null,
  };
  if (!plan.translateProvider || !plan.voiceProvider) return { ok: false, error: 'No plan yet: give "translateProvider" and "voiceProvider" in the task (for example "deepseek" and "elevenlabs"), or let the person set the automatic mode up once.' };
  if (plan.lipsync !== "service") plan.lipsyncProvider = null;
  return { ok: true, plan };
}

/** Checks a settings patch against the defaults: known names only, same kind of value, never the settings version. */
export function checkSettingsPatch(patch, defaults) {
  const clean = {}; const errors = [];
  for (const [k, v] of Object.entries(patch)) {
    if (k === "settingsVersion") { errors.push("settingsVersion cannot be changed"); continue; }
    if (!Object.hasOwn(defaults, k)) { errors.push(`unknown setting "${k}"`); continue; }
    const d = defaults[k];
    const kind = (x) => (x === null ? "null" : Array.isArray(x) ? "array" : typeof x);
    if (d !== null && v !== null && kind(d) !== kind(v)) { errors.push(`"${k}" must be a ${kind(d)} (got ${kind(v)})`); continue; }
    clean[k] = v;
  }
  return { ok: errors.length === 0, clean, errors };
}

/** What the question that is waiting looks like in state.json. A choice that would destroy the tool is marked blocked. */
export function questionView(p) {
  if (!p) return null;
  return {
    id: p.id, type: p.type, message: p.message,
    choices: p.choices?.map((c, i) => ({ index: i, name: c.name, ...(c.heading ? { section: c.heading } : {}), ...(c.hint ? { hint: c.hint } : {}), ...(c.danger ? { blocked: "Total deletion is only done by the person" } : {}) })),
    default: p.def,
    howToAnswer: p.type === "menu" ? 'write agent/answer.json: {"id": <id>, "value": <index of the option>}'
      : p.type === "confirm" ? 'write agent/answer.json: {"id": <id>, "value": true or false}'
      : p.type === "pause" ? 'write agent/answer.json: {"id": <id>, "value": true}'
      : 'write agent/answer.json: {"id": <id>, "value": "<the text or number>"}' + (p.type === "file" ? " (a full path; empty = go back)" : ""),
  };
}

/** True when answering `value` to the open question would choose a blocked (destroying) option. */
export const isBlockedAnswer = (p, value) => Boolean(p && p.type === "menu" && p.choices?.[Number(value)]?.danger);

/** @param {{version:string, now:Date, task:object|null, busy:boolean, status:string|null, pending:object|null, lines:string[], result:object|null, queued:number, lastError?:string|null}} o */
export function stateDoc(o) {
  return {
    tool: "Awasil Dub CLI", version: o.version, mode: "agent", updated: o.now.toISOString(),
    busy: o.busy, task: o.task, working: o.status || null,
    question: questionView(o.pending), lastError: o.lastError || null,
    queuedTasks: o.queued, lastResult: o.result, lastLines: o.lines,
    files: { transcript: "agent/transcript.txt", instructions: "AGENT.md" },
  };
}
