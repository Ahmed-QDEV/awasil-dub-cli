// session.js — v1.5.0: the state of one web session, without any network code (so it is tested directly).
// Everything the tool prints (say.*) and every question it asks (askMenu, askConfirm …) goes through ui.js; when the web frontend is on, ui.js hands them to
// this object. It keeps the WHOLE transcript (lines, questions and the answers given) so that
//   • the page can be reloaded or opened on another tab and gets everything again (snapshot()),
//   • the "Copy terminal" button gets the full text of the session (transcriptText()).
// Secrets (API keys typed into a hidden field) are never written to the transcript.
import fs from "node:fs";
import path from "node:path";
import { itemName, itemValue, isDanger } from "../utils/numberedMenuCore.js";

const ANSI = /\x1b\[[0-9;]*m/g;
export const stripAnsi = (s) => String(s ?? "").replace(ANSI, "");
export const MAX_LINES = 20000; // the oldest lines go first; a session that prints more than this is far beyond a normal run

/** @typedef {{n:number, kind:string, text:string, media?:{items:{label:string, job:string, file:string, kind:string, name:string, path:string}[]}}} Entry */

export function createSession({ now = () => new Date() } = {}) {
  /** @type {Entry[]} */ const entries = [];
  const listeners = new Set();
  let n = 0;
  let pending = null; // { id, spec, resolve }
  let statusText = null;
  let askSeq = 0;

  const emit = (ev) => listeners.forEach((fn) => { try { fn(ev); } catch { /* a closed browser tab must never stop the tool */ } });
  const push = (kind, text, extra = null) => {
    const e = { n: ++n, kind, text: stripAnsi(text), ...(extra || {}) };
    entries.push(e);
    if (entries.length > MAX_LINES) entries.splice(0, entries.length - MAX_LINES);
    emit({ type: "line", entry: e });
    return e;
  };

  /** What the page needs to draw a question — never the values behind the choices. */
  const view = (id, spec) => ({
    id, type: spec.type, message: stripAnsi(spec.message),
    choices: spec.choices?.map((c) => ({ name: stripAnsi(itemName(c)), danger: isDanger(c), ...(c && c.hint ? { hint: stripAnsi(String(c.hint)) } : {}), ...(c && c.more ? { more: true } : {}), ...(c && c.heading ? { heading: stripAnsi(String(c.heading)) } : {}) })),
    def: spec.type === "menu" ? spec.defIndex : spec.def, min: spec.min, max: spec.max, extensions: spec.extensions,
  });

  /** The index the arrow starts on (same rule as numberedMenuCore.startIndex, kept here so the page gets one number). */
  const startIdx = (choices, def) => {
    if (def === undefined) return 0;
    let i = choices.findIndex((c) => itemValue(c) === def);
    if (i >= 0) return i;
    if (typeof def === "number" && def >= 0 && def < choices.length) return def;
    i = choices.findIndex((c) => itemName(c) === def);
    return i >= 0 ? i : 0;
  };

  /** Pictures the page may show, in the order they were handed over. */
  const images = [];

  return {
    /** One printed line. `kind` decides the colour on the page: title info ok warn final-ok final-warn err hint plain cmd clock cpu ram gpu banner. */
    line: (kind, text) => push(kind, String(text ?? "")),
    /**
     * v1.5.3: a result shown where it was made — one item (a player) or two (side by side, to compare). Items come from media.js mediaItems(); the text form (the transcript,
     * the agent state) is one line per item with the full path.
     */
    media(items) {
      if (!Array.isArray(items) || !items.length) return null;
      return push("media", items.map((i) => `▶ ${i.label}: ${i.path}`).join("\n"), { media: { items: items.slice(0, 2) } });
    },
    /** v1.7.0: a PNG the tool made, shown in the page. Only files handed over here can be asked for, by their number. */
    image(file, label) {
      let real;
      try { real = fs.realpathSync(file); } catch { return null; }
      if (path.extname(real).toLowerCase() !== ".png") return null;
      const n = String(images.push(real) - 1);
      return push("media", `▶ ${label}: ${real}`, { media: { items: [{ label, job: "@image", file: n, kind: "image", name: path.basename(real), path: real }] } });
    },
    /** The file behind a picture number, or null. */
    imageFile: (n) => images[/^\d+$/.test(String(n)) ? Number(n) : -1] ?? null,
    status(text) { statusText = text ? stripAnsi(text) : null; emit({ type: "status", text: statusText }); },

    /**
     * Asks the person. spec: { type: "menu"|"confirm"|"text"|"secret"|"number"|"pause"|"file", message, choices?, def?, min?, max?, extensions? }.
     * Resolves with the value the tool expects (a menu → the chosen choice's value). Only one question is open at a time.
     */
    ask(spec) {
      if (pending) throw new Error("A question is already open");
      const s = { ...spec, choices: spec.choices?.filter((c) => c !== undefined && c !== null) };
      if (s.type === "menu") s.defIndex = startIdx(s.choices, s.def);
      const id = ++askSeq;
      return new Promise((resolve) => {
        pending = { id, spec: s, resolve };
        statusText = null; emit({ type: "status", text: null });
        push("ask", `? ${stripAnsi(s.message)}`);
        emit({ type: "ask", ask: view(id, s) });
      });
    },

    /** The page answers question `id`. @returns {{ok:boolean, error?:string}} */
    answer(id, raw) {
      if (!pending || pending.id !== Number(id)) return { ok: false, error: "That question is no longer open." };
      const { spec } = pending;
      let value; let shown;
      if (spec.type === "menu") {
        const i = Number(raw);
        if (!Number.isInteger(i) || i < 0 || i >= spec.choices.length) return { ok: false, error: "Choose one of the options." };
        value = itemValue(spec.choices[i]); shown = itemName(spec.choices[i]);
      } else if (spec.type === "confirm") { value = raw === true || raw === "true" || raw === "yes"; shown = value ? "Yes" : "No"; }
      else if (spec.type === "number") {
        const x = Number(raw);
        const lo = spec.min ?? -Infinity; const hi = spec.max ?? Infinity;
        if (String(raw).trim() === "" || !Number.isFinite(x) || x < lo || x > hi) return { ok: false, error: `Enter a number between ${lo} and ${hi}` };
        value = x; shown = String(x);
      } else if (spec.type === "pause") { value = undefined; shown = "(continued)"; }
      else { value = String(raw ?? "").trim(); shown = spec.type === "secret" ? "********" : value; }
      const done = pending; pending = null;
      push("answer", `> ${stripAnsi(shown)}`);
      emit({ type: "ask-closed", id: done.id });
      // v1.5.3: an answer that starts something long must FEEL like it started: the loading line appears at once (the tool's own status text replaces it, the next question removes it)
      statusText = spec.type === "secret" || spec.type === "pause" ? "Working …" : `Working — ${stripAnsi(shown).slice(0, 70)} …`; emit({ type: "status", text: statusText });
      done.resolve(value);
      return { ok: true };
    },

    /** Everything a page that has just opened needs. */
    snapshot: () => ({ lines: entries.slice(), pending: pending ? view(pending.id, pending.spec) : null, status: statusText }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get pending() { return !!pending; },

    /** The full session as plain text (what "Copy terminal" copies). */
    transcriptText({ header = true } = {}) {
      const lines = entries.map((e) => (e.kind === "title" ? `\n${e.text.replace(/^\n/, "")}` : e.text));
      const head = header ? [`Awasil Dub CLI — web session transcript (${now().toISOString()})`, ""] : [];
      return [...head, ...lines].join("\n") + "\n";
    },
  };
}
