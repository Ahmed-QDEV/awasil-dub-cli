// runner.js — v1.5.1: the loop of the AGENT MODE. `tick()` looks at the agent/ folder once (the real start calls it every second; tests call it directly).
// It never deletes or replaces a file of the assistant's: a task or an answer is MOVED to agent/tasks/ or agent/answers/ under a free name.
import fs from "node:fs";
import path from "node:path";
import { parseTask, redactTask, isBlockedAnswer, stateDoc } from "./protocol.js";
import { freeName } from "../pipeline/safeNames.js";

const stamp = (d) => d.toISOString().replace(/[:.]/g, "-");

/**
 * @param {{dir:string, session:ReturnType<import("../web/session.js").createSession>, handlers:Record<string,(task:object)=>Promise<{ok:boolean,text:string}>>, version:string, now?:()=>Date, tail?:number}} o
 */
export function createRunner({ dir, session, handlers, version, now = () => new Date(), tail = 40 }) {
  for (const d of ["", "tasks", "answers", "rejected"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  let current = null; let result = null; let lastError = null; let dirty = true;
  const queue = [];
  session.subscribe(() => { dirty = true; });

  const move = (name, sub, label, mutate) => {
    const from = path.join(dir, name); const text = fs.readFileSync(from, "utf8");
    const to = path.join(dir, sub, freeName(path.join(dir, sub), `${stamp(now())}-${label}.json`));
    let out = text;
    if (mutate) { try { out = JSON.stringify(mutate(JSON.parse(text)), null, 2); } catch { /* keep the text as it is */ } }
    fs.writeFileSync(to, out); fs.unlinkSync(from); // the file is MOVED: its content is kept in the target folder
    return text;
  };

  const writeState = () => {
    const snap = session.snapshot();
    const lines = snap.lines.slice(-tail).map((e) => e.text);
    const doc = stateDoc({ version, now: now(), task: current, busy: current !== null, status: snap.status, pending: snap.pending, lines, result, queued: queue.length, lastError });
    const f = path.join(dir, "state.json");
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(doc, null, 2)); fs.renameSync(`${f}.tmp`, f); // our own state file: replaced in one step
    fs.writeFileSync(path.join(dir, "transcript.txt"), session.transcriptText());
  };

  const start = (task) => {
    current = task; result = null; lastError = null;
    Promise.resolve().then(() => handlers[task.action](task)).then((r) => { result = { action: task.action, ...r }; }, (e) => { result = { action: task.action, ok: false, text: `The task stopped: ${String(e.message).slice(0, 300)}` }; })
      .finally(() => { current = null; dirty = true; session.status(null); }); // v1.5.3: the "Working …" line that an answer starts ends with the task
  };

  return {
    tick() {
      // 1 — an answer to the open question
      const af = path.join(dir, "answer.json");
      if (fs.existsSync(af)) {
        let a; let text;
        try { text = fs.readFileSync(af, "utf8"); a = JSON.parse(text); } catch { a = null; }
        const pending = session.snapshot().pending;
        if (!a || typeof a !== "object") { move("answer.json", "rejected", "answer", null); lastError = 'answer.json is not valid JSON. Write {"id": <question id>, "value": <answer>}.'; }
        else if (isBlockedAnswer(pending, a.value)) { move("answer.json", "rejected", "answer", null); lastError = "That option destroys the tool; only the person can choose it."; }
        else {
          const r = session.answer(a.id, a.value);
          move("answer.json", r.ok ? "answers" : "rejected", "answer", null);
          lastError = r.ok ? null : r.error;
        }
        dirty = true;
      }
      // 2 — a new task
      const tf = path.join(dir, "task.json");
      if (fs.existsSync(tf)) {
        const text = fs.readFileSync(tf, "utf8"); const p = parseTask(text);
        if (!p.ok) { move("task.json", "rejected", "task", null); lastError = p.error; }
        else { move("task.json", "tasks", p.task.action, redactTask); queue.push(p.task); lastError = null; }
        dirty = true;
      }
      if (!current && queue.length) { start(queue.shift()); dirty = true; }
      if (dirty) { dirty = false; writeState(); }
    },
    get busy() { return current !== null; },
    get queued() { return queue.length; },
    flush: writeState,
  };
}
