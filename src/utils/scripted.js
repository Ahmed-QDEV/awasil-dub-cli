// scripted.js — v1.1.0 (in development): NON-INTERACTIVE runs. `awasil-dub --answers answers.json` answers every question from a file instead of the keyboard, so the tool can run
// where nobody can type: a Kaggle / Colab notebook cell, a server, a scheduled job. Pure logic here; ui.js plugs it in front of inquirer.
//
// answers.json:  { "answers": [ { "match": "What do you want to do", "value": "3" }, { "match": "PREVIEW", "value": "no" }, … ], "onMissing": "default" }
//   • "match" is a regular expression (case-insensitive) tested against the question text; the FIRST unused entry that matches answers it. "repeat": true keeps an entry for every later match.
//   • "value" for a menu is the value of a choice ("3", "q", "api"…) or the start of its visible text; for a yes/no question true/false/"yes"/"no"; for text/number the text/number.
//   • "onMissing": "default" (the default) = a question with no entry takes the default the keyboard would start on (yes/no and menus have one); "stop" = stop with a clear message.
//     A menu with no entry and no starting choice stops (except the main menu, which then quits — a run never loops). A password / key question never has a default: it needs an entry, or the key must already be saved in Settings.
export function parseAnswers(json) {
  const raw = typeof json === "string" ? JSON.parse(json) : json;
  const list = Array.isArray(raw) ? raw : raw?.answers;
  if (!Array.isArray(list)) throw new Error('The answers file must be a list, or { "answers": [ … ] }.');
  const entries = list.map((a, i) => {
    if (a == null || typeof a.match !== "string" || !("value" in a)) throw new Error(`Answer #${i + 1}: it needs "match" (text) and "value".`);
    let re;
    try { re = new RegExp(a.match, "i"); } catch { throw new Error(`Answer #${i + 1}: "${a.match}" is not a valid pattern.`); }
    return { re, value: a.value, repeat: a.repeat === true, used: false };
  });
  return { entries, onMissing: raw?.onMissing === "stop" ? "stop" : "default" };
}

const YES = new Set(["yes", "y", "true", "1", "ok", "نعم"]);
const NO = new Set(["no", "n", "false", "0", "لا"]);

/** The answer for question `q` (inquirer's shape) → { value } or throws. Pure apart from marking the entry used. */
export function answerQuestion(script, q) {
  const hit = script.entries.find((e) => (!e.used || e.repeat) && e.re.test(String(q.message)));
  if (!hit) return { value: fallback(script, q) };
  hit.used = true;
  return { value: convert(hit.value, q) };
}

function fallback(script, q) {
  if (script.onMissing !== "stop") {
    if (q.type === "confirm") return q.default ?? true;
    if (q.type === "list") {
      const ch = (q.choices || []).filter((c) => c && c.type !== "separator");
      const quit = ch.find((c) => String(c.value ?? c).toLowerCase() === "q");
      if (quit) return quit.value ?? quit; // the main menu with nothing left to do: finish cleanly (never loop)
      const d = q.default;
      if (typeof d === "number" && ch[d]) return ch[d].value ?? ch[d].name ?? ch[d];
      const named = ch.find((c) => d !== undefined && (c.value ?? c) === d);
      if (named) return named.value ?? named;
    }
    if (q.type === "input" && q.default !== undefined && q.default !== "") return q.default;
  }
  throw new Error(`No scripted answer for the question: "${q.message}". Add an entry {"match": "…", "value": …} to the answers file.`);
}

function convert(v, q) {
  if (q.type === "confirm") {
    if (typeof v === "boolean") return v;
    const s = String(v).trim().toLowerCase();
    if (YES.has(s)) return true;
    if (NO.has(s)) return false;
    throw new Error(`The answer "${v}" is not yes/no for: "${q.message}"`);
  }
  if (q.type === "list") {
    const ch = (q.choices || []).filter((c) => c && c.type !== "separator");
    const s = String(v).trim().toLowerCase();
    const byValue = ch.find((c) => String(c.value ?? c).toLowerCase() === s);
    if (byValue) return byValue.value ?? byValue;
    const byName = ch.find((c) => String(c.name ?? c).toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "").startsWith(s));
    if (byName) return byName.value ?? byName;
    throw new Error(`The answer "${v}" is not one of the choices for: "${q.message}"`);
  }
  return typeof v === "string" ? v : String(v);
}

/** An inquirer-like prompt([q]) function over a parsed script. `log(line)` (optional) records what was answered. */
export function scriptedPrompt(script, log = () => {}) {
  return async ([q]) => {
    const { value } = answerQuestion(script, q);
    log(`${q.message} → ${q.type === "password" ? "******" : typeof value === "object" ? JSON.stringify(value) : value}`);
    return { [q.name]: value };
  };
}
