// tools.js — v1.5.2: the tools the MCP server offers (pure data + one mapping function). Each tool is one action of the agent protocol (src/agent/protocol.js);
// there is NO tool for total deletion of the tool and none that deletes or replaces a result.
import { parseTask } from "../agent/protocol.js";

const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const ACT = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

/** @type {{name:string, action:string|null, title:string, description:string, inputSchema:object, annotations:object, waitMs:number}[]} waitMs: how long a call waits for the task to finish before it answers "still running" */
export const TOOLS = [
  { name: "awasil_status", action: null, title: "Status", annotations: READ, waitMs: 0, inputSchema: obj(),
    description: "What the tool is doing now: whether a task is running, the progress line, the question that is waiting (with its id and options), the last result and the last lines. Call this first, and again whenever a task is running." },
  { name: "awasil_check", action: "check", title: "Check everything", annotations: READ, waitMs: 25000, inputSchema: obj({ useSavedPlan: { type: "boolean", description: "Check the saved automatic plan (default true)." } }),
    description: "Live check of everything the tool needs (programs, local models, API keys with a real call, disk). Ends ✔ ready or ⚠ what to fix. Do this before awasil_dub." },
  { name: "awasil_dub", action: "dub", title: "Dub a video", annotations: ACT, waitMs: 3000, inputSchema: obj({
    file: { type: "string", description: "Full path of the video or audio file." },
    translateProvider: { type: "string", description: 'For example "deepseek". Omit to use the plan the person saved (main menu 5).' },
    voiceProvider: { type: "string", description: 'For example "elevenlabs". Omit to use the saved plan.' },
    lipsync: { type: "string", enum: ["none", "wav2lip", "service"] }, lipsyncProvider: { type: "string", description: 'A lip-sync service name such as "syncso" (only with lipsync "service").' } }, ["file"]),
    description: "The whole job unattended: transcribe → translate → Urdu voice → dub → optional lip-sync. It takes minutes to hours: the call returns at once, then poll awasil_status. A question may appear while it runs: answer it with awasil_answer." },
  { name: "awasil_get_settings", action: "get-settings", title: "Read settings", annotations: READ, waitMs: 10000, inputSchema: obj(), description: "All settings and which API keys are saved (never the keys)." },
  { name: "awasil_set_settings", action: "set-settings", title: "Change settings", annotations: ACT, waitMs: 10000, inputSchema: obj({ settings: { type: "object", description: "Names and values, exactly as awasil_get_settings shows them." } }, ["settings"]), description: "Changes settings. Unknown names or values of the wrong kind are refused and nothing is saved." },
  { name: "awasil_set_key", action: "set-key", title: "Save an API key", annotations: ACT, waitMs: 10000, inputSchema: obj({ provider: { type: "string" }, value: { type: "string" } }, ["provider", "value"]), description: "Saves an API key for a provider. The key is never written to the status, the transcript or the task copies." },
  { name: "awasil_list_jobs", action: "list-jobs", title: "List jobs", annotations: READ, waitMs: 10000, inputSchema: obj(), description: "The jobs (one per video) and how far each one is." },
  { name: "awasil_list_results", action: "list-results", title: "List finished dubs", annotations: READ, waitMs: 10000, inputSchema: obj(), description: "The finished dubs of every job: output folder, each file's full path, what it is (voice, style, lip-sync) and its size. The person can play and compare them in the web page." },
  { name: "awasil_version_check", action: "version-check", title: "Is there a newer version?", annotations: READ, waitMs: 25000, inputSchema: obj(), description: "Asks GitHub whether a newer version exists. Changes nothing." },
  { name: "awasil_update", action: "update", title: "Update the tool", annotations: ACT, waitMs: 120000, inputSchema: obj({ apply: { type: "boolean", description: "false or missing: only show what would change. true: replace the changed files (old copies go to _backup; files the person edited are kept)." } }),
    description: "Shows (or, with apply true, does) a partial update: only the files the newest release changed. Nothing is deleted; settings, keys, jobs and results are never touched. After an update, ask the person to close and reopen the tool." },
  { name: "awasil_menu", action: "menu", title: "Open the menu", annotations: ACT, waitMs: 3000, inputSchema: obj(), description: "Opens the tool's normal menu. Everything the tool can do is reachable through it: each menu and question then waits for awasil_answer. Total deletion is blocked." },
  { name: "awasil_answer", action: null, title: "Answer the waiting question", annotations: ACT, waitMs: 3000, inputSchema: obj({ id: { type: "integer", description: "The id of the question (from awasil_status)." }, value: { description: "A menu: the index of the option (number). A confirm: true or false. Text, number or file: the text, number or full path (empty text = go back). A pause: true.", oneOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] } }, ["id", "value"]),
    description: "Answers the question that is waiting (see awasil_status → question). An answer to an old question is refused; an option that would destroy the tool is refused." },
  { name: "awasil_transcript", action: null, title: "Read the session text", annotations: READ, waitMs: 0, inputSchema: obj({ lines: { type: "integer", minimum: 1, maximum: 500, description: "How many of the last lines (default 80)." } }), description: "The last lines of the whole session as text (every line, question and answer)." },
];

/** A tool call → the agent task (validated by the same parser as agent/task.json). @returns {{ok:true, task:object}|{ok:false, error:string}} */
export function toTask(tool, args) {
  const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  return parseTask(JSON.stringify({ ...a, action: tool.action }));
}
