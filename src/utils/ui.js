// ui.js — all terminal interaction in one place.
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import chalk from "chalk";
import inquirer from "inquirer";
import { numberedSelect } from "./numberedMenu.js";
import { readYesNo } from "./keyboard.js";
import { withHeadings } from "./numberedMenuCore.js";
import { scriptedPrompt } from "./scripted.js";
import { hintLines } from "./friendlyErrors.js";
import config from "../config.js";
import { mediaItems } from "../web/media.js";

// v1.1.0: with `--answers file.json` every question is answered from the file (see scripted.js) instead of the keyboard
let scripted = null;
export function useScriptedAnswers(script, log) { scripted = script ? scriptedPrompt(script, log) : null; }
/** v1.5.5: is this run answered from a file (--answers)? Nobody is there to answer the welcome questions. */
export const scriptedRun = () => Boolean(scripted);
const prompt = (qs) => (scripted ? scripted(qs) : inquirer.prompt(qs));
// v1.5.0: with the web frontend on (src/web/session.js), every line and every question goes to the browser page instead of the terminal.
let web = null;
export function useWebFrontend(session) { web = session; }
export const webActive = () => web !== null;
// v1.5.1: agent mode (an assistant controls the tool through files): the one thing it can never do is erase the tool
let agentOn = false;
export const setAgentMode = (v) => { agentOn = Boolean(v); };
export const agentMode = () => agentOn;
import { getSettings } from "../settings.js";

// ------------------------------------------------------------------------------------------
// Batch v0.9.0: the status line has a loading animation (braille dots) in front of its text.
//  • The timer only runs while there IS a status text; status(null) stops it. It is unref'd, so it can never keep the program alive.
//  • Every prompt (ask*) stops it first, and every say.* line clears the status line before printing, so nothing is drawn over a question or a message.
//  • Not a terminal (pipes, tests, logs) → no animation: the text is printed as before.
// ------------------------------------------------------------------------------------------
export const SPINNER_FRAMES = {
  braille: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
  ascii: ["|", "/", "-", "\\"],
};
export const SPINNER_INTERVAL_MS = 80;
/** Frame i of a style; an unknown style falls back to braille. Pure. */
export function spinnerFrame(i, style = "braille") {
  const f = SPINNER_FRAMES[style] || SPINNER_FRAMES.braille;
  return f[((i % f.length) + f.length) % f.length];
}
function spinnerStyle() {
  const env = String(process.env.DUB_SPINNER || "").toLowerCase();
  if (SPINNER_FRAMES[env]) return env;
  try {
    const st = getSettings().spinner;
    if (SPINNER_FRAMES[st]) return st;
  } catch { /* defaults */ }
  return "braille";
}

let lastLen = 0;
let currentText = null;
let timer = null;
let frameNo = 0;
let style = "braille";

function wipe() {
  if (lastLen) process.stdout.write("\r" + " ".repeat(lastLen) + "\r");
  lastLen = 0;
}
function draw() {
  if (currentText === null) return;
  const width = Math.max(10, (process.stdout.columns || 100) - 4);
  const t = currentText.length > width ? currentText.slice(0, width - 1) + "…" : currentText;
  const line = `${spinnerFrame(frameNo++, style)} ${t}`;
  process.stdout.write("\r" + chalk.gray(line) + (lastLen > line.length ? " ".repeat(lastLen - line.length) : ""));
  lastLen = line.length;
}
function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** One self-updating status line with an animation (cleared and stopped by status(null)). */
export function status(text) {
  if (web) return web.status(text);
  if (!process.stdout.isTTY) return text && console.log(chalk.gray(text));
  if (!text) {
    stopTimer();
    currentText = null;
    wipe();
    return;
  }
  currentText = String(text);
  if (!timer) {
    style = spinnerStyle();
    timer = setInterval(draw, SPINNER_INTERVAL_MS);
    timer.unref?.();
  }
  draw();
}
/** Shows `text` with the animation while `fn` runs; always stops it afterwards. */
export async function withSpinner(text, fn) {
  status(text);
  try {
    return await fn();
  } finally {
    status(null);
  }
}
// v1.0.0: a command the person has to TYPE is always yellow, so it stands out from the explanation around it.
//  • say.cmd(text) / cmd(text) colour a command explicitly;
//  • any line of a message that is only a command (indented, starting with a known program) is coloured automatically, so error texts and hints
//    that carry a command on their own line are covered too. isCommandLine() is pure (tests).
const COMMAND_START = /^\s{2,}(?:\.[\\/]|\$env:|(?:cd|pip3?|python3?|py|git|winget|npm|npx|huggingface-cli|ollama|brew|choco|scoop|Remove-Item|rm|unzip|Expand-Archive)(?=\s|$))/;
export const isCommandLine = (line) => COMMAND_START.test(String(line));
export const cmd = (t) => chalk.yellow(t);
const colourCommands = (s) => String(s).split("\n").map((l) => (isCommandLine(l) ? chalk.yellow(l) : l)).join("\n");
/** Any normal line first clears the status line (the next tick draws it again below), so the two never mix. */
const out = (s) => {
  if (process.stdout.isTTY && currentText !== null) wipe();
  console.log(colourCommands(s));
};

/**
 * v1.5.2: runs a long program (an installer: pip, winget, git clone …) and shows its output where the person is looking. On the terminal it behaves as before (the
 * program writes straight to the window). With the web page or the agent mode on, its output is read line by line: finished lines are shown as lines, progress
 * updates (a line ended by "\r", or drawn with block characters) replace the status line instead of flooding the log.
 * @returns {Promise<{status:number|null, error?:Error}>}
 */
export function runInstall(cmd, args, opts = {}) {
  if (!web) { const r = spawnSync(cmd, args, { ...opts, stdio: "inherit" }); return Promise.resolve({ status: r.status, error: r.error }); }
  const page = web; // the frontend that was on when the program started
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] }); } catch (error) { return resolve({ status: null, error }); }
    const bufs = { out: "", err: "" }; // one buffer per stream: a line that is not finished on one stream must never be glued to the other
    const take = (which) => (chunk) => {
      let buf = bufs[which] + chunk.toString("utf8");
      let m;
      while ((m = /\r\n|\n|\r/.exec(buf))) {
        const seg = buf.slice(0, m.index); const end = m[0]; buf = buf.slice(m.index + end.length);
        const t = seg.replace(/\s+$/, "");
        if (!t.trim() || /^[-\\|/ ]+$/.test(t)) continue; // blank lines and spinner characters
        if (end === "\r" || /[█▒▓░]/.test(t)) page.status(t.slice(0, 200)); else page.line("plain", t.slice(0, 400));
      }
      bufs[which] = buf;
    };
    child.stdout.on("data", take("out")); child.stderr.on("data", take("err"));
    child.on("error", (error) => resolve({ status: null, error }));
    child.on("close", (status) => { for (const w of ["out", "err"]) if (bufs[w].trim()) take(w)("\n"); page.status(null); resolve({ status }); });
  });
}

/** One line (or several) to the screen: the terminal gets the coloured text, the web page gets the plain text and the kind (the page colours it). */
const emit = (kind, plain, coloured) => {
  if (!web) return out(coloured);
  String(plain).split("\n").forEach((l) => web.line(isCommandLine(l) ? "cmd" : kind, l));
};

export const say = {
  title: (t) => emit("title", "\n" + t, "\n" + chalk.bold.cyan(t)),
  info: (t) => emit("info", t, chalk.gray(t)),
  ok: (t) => emit("ok", "✔ " + t, chalk.green("✔ ") + t),
  warn: (t) => emit("warn", "⚠ " + t, chalk.yellow("⚠ ") + t),
  /** v1.2.3: the LAST line of an operation: {ok, text} from finalLine.js → ✔ (green) or ⚠ (yellow), always on its own line, nothing printed after it. */
  final: (r) => emit(r.ok ? "final-ok" : "final-warn", (r.ok ? "✔ " : "⚠ ") + r.text, r.ok ? chalk.green("✔ ") + chalk.bold(r.text) : chalk.yellow("⚠ ") + chalk.bold(r.text)),
  // v1.3.0: under every error a plain "what is wrong / what to do" (friendlyErrors.js); the raw error above stays unchanged. Nothing matched → only the error.
  err: (t) => {
    emit("err", "✖ " + t, chalk.red("✖ ") + t);
    say.hint(t);
  },
  /** v1.3.0: the "what is wrong / what to do" lines for an error text (nothing when no rule matches); a command line keeps the yellow colour. */
  hint: (t) => hintLines(t).forEach((l) => emit("hint", l, isCommandLine(l) ? l : chalk.gray(l))),
  plain: (t = "") => emit("plain", t, t),
  /** v1.0.0: one command to type, indented, yellow. Several lines → each one. */
  cmd: (t) => String(t).split("\n").forEach((l) => emit("cmd", "  " + l, "  " + chalk.yellow(l))),
  path: (t) => chalk.underline(t),
  /**
   * v1.5.3: a result shown where it was made. On the web page: a player (the file and, when given, the original beside it to compare) with its path and the buttons
   * "Show in folder" / "Copy path" / "Download". In the terminal and in the agent text it is only the path line(s), which the caller prints anyway: nothing is added there.
   * specs: [{ path | original:true, label }] — files directly in the job's output folder only; anything else is left out. @returns {boolean} true when the page got it
   */
  media: (jobId, specs) => { if (!web || !jobId) return false; return !!web.media(mediaItems(config.jobs.dir, String(jobId), specs)); },
  /** v1.7.0: a picture the tool just made, shown on the web page (the terminal has its path already). */
  image: (file, label) => Boolean(web?.image(file, label)),
  /** v1.0.0: a clock line ("🕐 14:05:09 …") — the tool start, a step start, the end of every operation that took more than a minute. */
  clock: (t) => emit("clock", "🕐 " + t, chalk.gray("🕐 ") + chalk.gray(t)),
  /** v1.2.1: one line of the computer's hardware at start; each kind has its own colour (processor cyan, memory magenta, graphics green). */
  hardware: (kind, t) => emit(kind === "cpu" ? "cpu" : kind === "ram" ? "ram" : "gpu", kind === "cpu" ? `🖥  ${t}` : kind === "ram" ? `🧠 ${t}` : `🎮 ${t}`,
    kind === "cpu" ? chalk.cyan(`🖥  ${t}`) : kind === "ram" ? chalk.magenta(`🧠 ${t}`) : chalk.green(`🎮 ${t}`)),
};
/** v1.0.0: gray text for a menu line (the summary totals in Settings). */
export const gray = (t) => chalk.gray(t);

export function banner() {
  if (web) return web.line("banner", "AWASIL DUB CLI  — replaces the English speech with Urdu; everything else stays as it is");
  console.log(chalk.bold.cyan("\n  AWASIL DUB CLI") + chalk.gray("  — replaces the English speech with Urdu; everything else stays as it is\n"));
}

/** `def` (v0.15.0, optional) = the value or the index the arrow starts on. */
export async function askMenu(message, rawChoices, def) {
  const choices = withHeadings(rawChoices); // v1.5.5: `{ heading }` entries become section titles above the option that follows
  status(null); // Batch v0.9.0: the animation must never run under a question
  if (web) return web.ask({ type: "menu", message, choices, def });
  const q = { type: "list", name: "v", message, choices: choices.map((c) => (c && c.danger ? { ...c, name: chalk.red(c.name) } : c)), pageSize: 12 };
  if (def !== undefined) q.default = def;
  // v1.2.0: with a real terminal every option shows its number and the arrow replaces the number (numberedMenu.js); scripted runs and pipes keep the plain list
  if (!scripted && process.stdin.isTTY && process.stdout.isTTY) return numberedSelect({ message, choices, def });
  const { v } = await prompt([q]);
  return v;
}
export async function askText(message, def = "", extra = {}) {
  status(null); // Batch v0.9.0: the animation must never run under a question
  if (web) return web.ask({ type: extra.type || "text", message, def, extensions: extra.extensions });
  const { v } = await prompt([{ type: "input", name: "v", message, default: def }]);
  return v.trim();
}
export async function askConfirm(message, def = true) {
  status(null); // Batch v0.9.0: the animation must never run under a question
  if (web) return web.ask({ type: "confirm", message, def });
  if (!scripted && process.stdin.isTTY) { // v1.6.2: typed by hand, so that an Arabic keyboard is understood too
    const { v } = await prompt([{ type: "input", name: "v", message: `${message} ${def ? "(Y/n)" : "(y/N)"}`, validate: (t) => readYesNo(t, def) !== null || "Type y or n" }]);
    return readYesNo(v, def);
  }
  const { v } = await prompt([{ type: "confirm", name: "v", message, default: def }]);
  return v;
}
export async function askNumber(message, def, { min = -Infinity, max = Infinity } = {}) {
  status(null); // Batch v0.9.0: the animation must never run under a question
  if (web) return web.ask({ type: "number", message, def, min, max });
  const { v } = await prompt([{
    type: "input", name: "v", message, default: String(def),
    validate: (x) => (Number.isFinite(Number(x)) && Number(x) >= min && Number(x) <= max) || `Enter a number between ${min} and ${max}`,
  }]);
  return Number(v);
}
export async function askSecret(message) {
  status(null); // Batch v0.9.0: the animation must never run under a question
  if (web) return web.ask({ type: "secret", message });
  const { v } = await prompt([{ type: "password", name: "v", message, mask: "*" }]);
  return v.trim();
}
export async function pause(message = "Press Enter to continue") {
  status(null); // Batch v0.9.0: the animation must never run under a question
  if (web) { await web.ask({ type: "pause", message }); return; }
  await prompt([{ type: "input", name: "v", message }]);
}

/** Accepts drag-and-dropped paths (quotes, trailing space, ~) and checks the file exists. */
export function cleanPath(raw) {
  let p = String(raw).trim().replace(/^["']|["']$/g, "").replace(/\\ /g, " ");
  if (p.startsWith("~")) p = path.join(os.homedir(), p.slice(1));
  return path.resolve(p);
}
export async function askFile(message, { extensions } = {}) {
  for (;;) {
    const raw = await askText(message, "", { type: "file", extensions });
    if (!raw) return null;
    const p = cleanPath(raw);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) { say.err(`File not found: ${p}`); continue; }
    if (extensions && !extensions.includes(path.extname(p).toLowerCase())) { say.err(`Unsupported file type. Supported: ${extensions.join(" ")}`); continue; }
    return p;
  }
}
