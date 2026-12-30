// The captions wizard talks ONLY to an `io` object (print / title / ask / secret / choose / confirm / wait / progress), so it can be tested without a terminal.
// v0.15.0: the real io is built on the tool's own prompts (src/utils/ui.js) — arrow-key menus, coloured lines, the animated status line — exactly like steps 1–3.

/**
 * A message may start with a marker that decides how it is printed:
 *   ✔ success line · ❌ error line · ⚠️ warning line · ⏳ the animated status line (it is replaced by the next line or question)
 * Anything else is a normal line. Pure.
 */
export function classifyLine(line) {
  const m = /^(\s*)(✔|❌|⚠|⏳)️?\s*(.*)$/u.exec(String(line));
  if (!m) return { kind: "plain", text: String(line) };
  return { kind: { "✔": "ok", "❌": "err", "⚠": "warn", "⏳": "status" }[m[2]], text: m[3] };
}

/** The io of the real terminal. `ui` = the module src/utils/ui.js (passed in, so this file has no dependencies and tests can hand in a fake one). */
export function createPromptIo(ui) {
  const emit = (line) => {
    const { kind, text } = classifyLine(line);
    if (kind === "status") ui.status(text);
    else if (kind === "plain") ui.say.plain(text);
    else ui.say[kind](text);
  };
  return {
    print: (s = "") => String(s).split("\n").forEach(emit),
    title: (s) => ui.say.title(String(s)),
    ask: (q, def) => ui.askText(q, def === undefined ? "" : String(def)),
    secret: (q) => ui.askSecret(q),
    async choose(q, options, def) {
      const at = options.findIndex((o) => o.value === def);
      return ui.askMenu(q, options.map((o) => ({ name: o.label, value: o.value, ...(o.hint ? { hint: o.hint } : {}) })), at >= 0 ? at : 0);
    },
    confirm: (q, def = true) => ui.askConfirm(q, def),
    wait: (q) => ui.pause(q),
    image: (file, label) => ui.say.image?.(file, label), // the web page shows a picture; the terminal already printed its path
    progress: (text) => ui.status(String(text)),
    progressEnd: () => ui.status(null),
    close() {},
  };
}
