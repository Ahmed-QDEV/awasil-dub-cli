// server.js — v1.5.2: the MCP server (Model Context Protocol over stdio, JSON-RPC 2.0, one JSON message per line). No package is needed: only what this tool uses —
// initialize, ping, tools/list, tools/call. It drives the SAME handlers as the agent mode (src/agent/start.js makeHandlers), one task at a time; a long task
// (a dub) answers at once and is followed with awasil_status. `handle(message)` is pure apart from the handlers, so the tests talk to it directly.
import { redactTask, isBlockedAnswer, stateDoc } from "../agent/protocol.js";
import { TOOLS, toTask } from "./tools.js";

export const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = "Awasil Dub replaces the speech of one language in a video with speech in another (default English → Urdu). Start with awasil_status, then awasil_check; then awasil_dub with the video's full path. A running task is followed with awasil_status; a question that waits is answered with awasil_answer. Total deletion of the tool and deleting or replacing results are not possible through these tools.";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{handlers:Record<string,(task:object)=>Promise<any>>, session:ReturnType<import("../web/session.js").createSession>, version:string, now?:()=>Date, wait?:(ms:number)=>Promise<void>, tail?:number}} o
 */
export function createMcpServer({ handlers, session, version, now = () => new Date(), wait = sleep, tail = 40 }) {
  let current = null; let result = null; let lastError = null;

  const next = (state) => state.question ? "A question is waiting: call awasil_answer with its id and value."
    : state.busy ? "Still running: call awasil_status again in a few seconds."
    : state.lastResult ? "Finished: read lastResult (ok / text)." : "Idle: start a task.";
  const stateOf = () => {
    const snap = session.snapshot();
    const doc = stateDoc({ version, now: now(), task: redactTask(current), busy: current !== null, status: snap.status, pending: snap.pending, lines: snap.lines.slice(-tail).map((e) => e.text), result, queued: 0, lastError });
    return { ...doc, next: next({ question: doc.question, busy: doc.busy, lastResult: doc.lastResult }) };
  };
  const text = (obj, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }], ...(isError ? { isError: true } : {}) });

  /** Waits until the running task has finished, a question is waiting, or `ms` passed. */
  async function settle(ms, { sinceQuestion = null } = {}) {
    const t0 = Date.now();
    const q = () => session.snapshot().pending?.id ?? null;
    while (Date.now() - t0 < ms) {
      if (current === null) break;
      const id = q(); if (id !== null && id !== sinceQuestion) break;
      await wait(100);
    }
  }

  function start(task) {
    current = task; result = null; lastError = null;
    Promise.resolve().then(() => handlers[task.action](task))
      .then((r) => { result = { action: task.action, ...r }; }, (e) => { result = { action: task.action, ok: false, text: `The task stopped: ${String(e.message).slice(0, 300)}` }; })
      .finally(() => { current = null; session.status(null); });
  }

  async function callTool(name, args) {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return null;
    if (name === "awasil_status") return text(stateOf());
    if (name === "awasil_transcript") { const n = Number.isInteger(args?.lines) ? Math.min(500, Math.max(1, args.lines)) : 80; return text({ lines: session.transcriptText({ header: false }).split("\n").filter(Boolean).slice(-n) }); }
    if (name === "awasil_answer") {
      const pending = session.snapshot().pending;
      if (!pending) return text({ ok: false, error: "No question is waiting.", ...stateOf() }, true);
      if (isBlockedAnswer(pending, args?.value)) { lastError = "That option destroys the tool; only the person can choose it."; return text({ ok: false, error: lastError }, true); }
      const r = session.answer(args?.id, args?.value);
      if (!r.ok) { lastError = r.error; return text({ ok: false, error: r.error, ...stateOf() }, true); }
      lastError = null; await settle(tool.waitMs, { sinceQuestion: pending.id }); await wait(0);
      return text(stateOf());
    }
    if (current !== null) return text({ ok: false, error: `A task is running (${current.action}). Follow it with awasil_status${session.snapshot().pending ? " and answer the waiting question with awasil_answer" : ""}.`, ...stateOf() }, true);
    const t = toTask(tool, args);
    if (!t.ok) return text({ ok: false, error: t.error }, true);
    start(t.task); await settle(tool.waitMs);
    const st = stateOf();
    return text(st, st.lastResult ? st.lastResult.ok === false : false);
  }

  /** One incoming message → the response object (null for a notification). */
  async function handle(msg) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } };
    const { id, method, params } = msg;
    const isNote = id === undefined || id === null;
    const ok = (res) => (isNote ? null : { jsonrpc: "2.0", id, result: res });
    const fail = (code, message) => (isNote ? null : { jsonrpc: "2.0", id, error: { code, message } });
    try {
      if (method === "initialize") {
        const asked = params?.protocolVersion;
        return ok({ protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "awasil-dub", title: "Awasil Dub CLI", version }, instructions: INSTRUCTIONS });
      }
      if (method === "ping") return ok({});
      if (method === "tools/list") return ok({ tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })) });
      if (method === "tools/call") {
        if (!params || typeof params.name !== "string") return fail(-32602, "tools/call needs a tool name");
        const r = await callTool(params.name, params.arguments);
        return r ? ok(r) : fail(-32602, `Unknown tool: ${params.name}`);
      }
      if (typeof method === "string" && method.startsWith("notifications/")) return null;
      return fail(-32601, `Method not found: ${method}`);
    } catch (e) { return fail(-32603, `Internal error: ${String(e.message).slice(0, 200)}`); }
  }
  return { handle, state: stateOf };
}

/** Reads one JSON message per line from `input` and writes each response as one line to `write`. Resolves when the input ends. */
export function serveStdio({ server, input = process.stdin, write }) {
  return new Promise((resolve) => {
    let buf = "";
    const pending = new Set();
    const one = async (line) => {
      if (!line.trim()) return;
      let msg; try { msg = JSON.parse(line); } catch { write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n"); return; }
      const r = Array.isArray(msg) ? null : await server.handle(msg);
      if (r) write(JSON.stringify(r) + "\n");
    };
    input.setEncoding?.("utf8");
    input.on("data", (chunk) => { buf += chunk; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); const p = one(line).finally(() => pending.delete(p)); pending.add(p); } });
    input.on("end", async () => { if (buf.trim()) await one(buf); await Promise.all([...pending]); resolve(undefined); });
  });
}
