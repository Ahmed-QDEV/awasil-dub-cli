// v0.9.0 batch A — what each item must do, tested where it lives (the menu flow itself is covered by the smoke tests):
//   A1 reply file "past here" · A2 large-v3 + settings migration · A3 time left · A4 loading animation + program output · A5 percentages · A6 2999 · A8 numbering
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v0_09-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.WHISPER_PROGRESS_MS = "40";
process.env.WHISPER_OUTPUT_GRACE_MS = "10";
process.env.WHISPER_BATCH_SIZE = "3";

// a copy of the project with the chalk/inquirer stubs, for the modules that draw on the screen
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
const inProj = (f) => import(pathToFileURL(path.join(proj, "src", f)).href);

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ============================== A1 — the reply file ==============================
console.log("A1 · reply file with “past here”");
const P = await import("../src/pipeline/promptBuilder.js");
const lines = [{ id: "L001" }, { id: "L002" }];
await test("the placeholder alone (or an empty file) is “not filled”; any real content is not", () => {
  for (const raw of ["past here", "past here\n", "  Past Here  \r\n", "", "\n\n", "```\npast here\n```"]) assert.equal(P.isUnfilled(raw), true, JSON.stringify(raw));
  for (const raw of ["[L001] x", "past here\n[L001] x", "something else"]) assert.equal(P.isUnfilled(raw), false, JSON.stringify(raw));
  assert.equal(P.PLACEHOLDER, "past here");
});
await test("the placeholder is never a translation: reply pasted under it, above it, or around it — the lines are read and the placeholder ignored", () => {
  const reply = "[L001] پہلا۔\n[L002] دوسرا۔";
  for (const raw of [`past here\n${reply}`, `${reply}\npast here`, `[L001] پہلا۔\npast here\n[L002] دوسرا۔`]) {
    const r = P.parseTranslation(raw, lines);
    assert.deepEqual(r.errors, [], raw);
    assert.equal(r.byId.get("L001"), "پہلا۔", "the placeholder was not glued to the last line");
    assert.equal(r.byId.get("L002"), "دوسرا۔");
    assert.equal(r.warnings.length, 0, "no 'Latin letters left' warning from the placeholder");
  }
  assert.equal(P.parseTranslation("past here\n", lines).byId.size, 0);
});
await test("a change of the English lines is reported (count, text) — and nothing when they are the same", () => {
  const a = P.buildScript([{ id: "u1", lang: "en", start: 0, end: 2, text: "One" }, { id: "u2", lang: "en", start: 3, end: 5, text: "Two" }]);
  const same = P.scriptChanges(a, a);
  assert.deepEqual([same.countChanged, same.textChanged], [false, 0]);
  const more = P.scriptChanges(a, [...a, { kind: "line", id: "L003", text: "Three" }]);
  assert.equal(more.countChanged, true); assert.equal(more.oldCount, 2); assert.equal(more.newCount, 3);
  const edited = P.scriptChanges(a, a.map((l) => (l.id === "L002" ? { ...l, text: "Two!" } : l)));
  assert.deepEqual([edited.countChanged, edited.textChanged], [false, 1]);
  assert.deepEqual(P.scriptChanges(null, a).oldCount, 0);
});
await test("building the request creates the file with “past here” and NEVER writes over an existing one (empty or full), and says when the lines changed", async () => {
  const { buildRequest } = await inProj("workflow/stages.js");
  const jobs = await inProj("jobs.js");
  const jobDir = path.join(process.env.JOBS_DIR, "2026-11-28_x");
  fs.mkdirSync(jobDir, { recursive: true });
  const job = { id: "2026-11-28_x", sourcePath: "x.wav", status: "reviewed" };
  fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify(job));
  const units = (extra = []) => [{ id: "u1", lang: "en", start: 0, end: 2, text: "One" }, { id: "u2", lang: "ar", start: 2.2, end: 3, text: "" }, { id: "u3", lang: "en", start: 3.2, end: 5, text: "Two" }, ...extra];
  const setUnits = (u) => fs.writeFileSync(path.join(jobDir, "units.json"), JSON.stringify(u));
  const out = [];
  const realLog = console.log;
  console.log = (...a) => out.push(a.join(" "));
  try {
    const J = jobs.listJobs().find((j) => j.id === job.id) || job;
    setUnits(units());
    const r1 = buildRequest(J);
    assert.equal(r1.created, true);
    const reply = path.join(jobDir, "translation_ur.txt");
    assert.equal(fs.readFileSync(reply, "utf8"), "past here\n");
    assert.ok(fs.existsSync(path.join(jobDir, "translation_request.txt")) && fs.existsSync(path.join(jobDir, "operations", "lines.json")));
    assert.match(out.join("\n"), /Translation request built/); assert.match(out.join("\n"), /past here/);
    // the user pastes the reply; a rebuild leaves it alone
    fs.writeFileSync(reply, "[L001] ایک۔\n[L002] دو۔\n");
    out.length = 0;
    const r2 = buildRequest(J);
    assert.equal(r2.created, false);
    assert.equal(fs.readFileSync(reply, "utf8"), "[L001] ایک۔\n[L002] دو۔\n");
    assert.ok(!/different|changed/.test(out.join("\n")), "same lines → no warning");
    // the review adds an English line: the reply no longer matches — warned, still untouched
    setUnits(units([{ id: "u4", lang: "en", start: 6, end: 8, text: "Three" }]));
    out.length = 0;
    buildRequest(J);
    assert.match(out.join("\n"), /number of English lines \(2 → 3\)/);
    assert.equal(fs.readFileSync(reply, "utf8"), "[L001] ایک۔\n[L002] دو۔\n");
    // an EMPTY file made by the user is also theirs: kept empty
    fs.writeFileSync(reply, "");
    buildRequest(J);
    assert.equal(fs.readFileSync(reply, "utf8"), "");
  } finally { console.log = realLog; }
});

// ============================== A2 — large-v3 and the settings migration ==============================
console.log("A2 · large-v3 always, old saved defaults upgraded once");
const S = await import("../src/settings.js");
const { default: config, SETTINGS_VERSION, DEFAULT_WHISPER_MODEL } = await import("../src/config.js");
await test("all three Whisper defaults are large-v3, from ONE constant", () => {
  assert.equal(DEFAULT_WHISPER_MODEL, "large-v3");
  for (const k of ["whisperModel", "detectModel", "blockSplitModel"]) assert.equal(config.defaults[k], "large-v3", k);
  assert.equal(config.defaults.settingsVersion, SETTINGS_VERSION);
  assert.equal(config.defaults.blockChars, 2999);
});
await test("migration: the OLD defaults become large-v3; a value the user chose stays; a current file is untouched", () => {
  const old = { whisperModel: "medium", detectModel: "small", blockSplitModel: "medium", tempoCap: 1.5 };
  const m = S.migrateSettings(old);
  assert.equal(m.changed, true);
  assert.deepEqual([m.settings.whisperModel, m.settings.detectModel, m.settings.blockSplitModel], ["large-v3", "large-v3", "large-v3"]);
  assert.equal(m.settings.tempoCap, 1.5); assert.equal(m.settings.settingsVersion, SETTINGS_VERSION);
  const chosen = S.migrateSettings({ whisperModel: "large-v3", detectModel: "medium", blockSplitModel: "small" });
  assert.deepEqual([chosen.settings.whisperModel, chosen.settings.detectModel, chosen.settings.blockSplitModel], ["large-v3", "medium", "medium"], "other choices are kept (detectModel medium was NOT the old default small); a saved model below medium (blockSplitModel small) becomes medium now (settings version 5)");
  const current = { settingsVersion: SETTINGS_VERSION, whisperModel: "medium" };
  const c = S.migrateSettings(current);
  assert.equal(c.changed, false); assert.equal(c.settings.whisperModel, "medium", "a user who picks medium AFTER the upgrade keeps it");
  assert.deepEqual(S.migrateSettings(null), { settings: {}, changed: false });
});
await test("reading settings.json: a v0.8.0 file is upgraded and rewritten with the version; a new user simply gets the defaults; later choices stick", () => {
  const f = process.env.DUB_SETTINGS_PATH;
  fs.rmSync(f, { force: true });
  assert.equal(S.getSettings().whisperModel, "large-v3"); // first use
  assert.ok(!fs.existsSync(f), "reading alone creates nothing");
  fs.writeFileSync(f, JSON.stringify({ ...config.defaults, settingsVersion: undefined, whisperModel: "medium", detectModel: "small", blockSplitModel: "medium", languages: ["en", "ar", "ur"] }));
  const s = S.getSettings();
  assert.deepEqual([s.whisperModel, s.detectModel, s.blockSplitModel], ["large-v3", "large-v3", "large-v3"]);
  assert.deepEqual(s.languages, ["en", "ar", "ur"]);
  assert.equal(JSON.parse(fs.readFileSync(f, "utf8")).settingsVersion, SETTINGS_VERSION, "written back");
  S.saveSettings({ whisperModel: "medium" }); // an explicit choice after the upgrade
  assert.equal(S.getSettings().whisperModel, "medium");
  fs.rmSync(f, { force: true });
});

// ============================== A3 — time left ==============================
console.log("A3 · time left");
const E = await import("../src/pipeline/eta.js");
await test("formatEta: seconds, minutes, hours", () => {
  assert.equal(E.formatEta(0), "0 s"); assert.equal(E.formatEta(45), "45 s"); assert.equal(E.formatEta(125), "2 min");
  assert.equal(E.formatEta(3700), "1 h 02 min"); assert.equal(E.formatEta(-5), "0 s"); assert.equal(E.formatEta(NaN), "0 s");
});
await test("etaFrom: nothing before 3 % or 20 s; then the remaining time at the measured speed; steady speed → steady answer", () => {
  assert.equal(E.etaFrom([], 100), null);
  assert.equal(E.etaFrom([{ t: 0, done: 1 }], 100), null);
  assert.equal(E.etaFrom([{ t: 0, done: 1 }, { t: 2, done: 2 }], 1000), null, "0.2 % after 2 s: too early");
  // 1 s of audio per second: 20 s in, 21 done of 100 → 79 s left
  const steady = Array.from({ length: 21 }, (_, i) => ({ t: i, done: 1 + i }));
  const r = E.etaFrom(steady, 100);
  assert.ok(Math.abs(r - 79) < 0.5, String(r));
  assert.ok(E.etaFrom([{ t: 0, done: 5 }, { t: 2, done: 8 }], 100) !== null, "3 % reached → an answer");
});
await test("etaFrom: a sudden slow file does not make the number jump (smoothed)", () => {
  const s = Array.from({ length: 11 }, (_, i) => ({ t: i * 2, done: 1 + i * 2 })); // 1 audio s per s
  const before = E.etaFrom(s, 200);
  const after = E.etaFrom([...s, { t: 30, done: s[10].done + 1 }], 200); // 10 s for 1 s of audio
  assert.ok(after > before && after < before * 2, `${before} → ${after}`);
});
await test("tracker: counts down between files, shows the pass and percentage, estimates the coming pass by the same model's speed (≥ when unknown)", () => {
  let now = 0;
  const tr = E.createTracker({ clock: () => now });
  tr.begin({ index: 1, count: 2, model: "m", totalSec: 100, future: [{ model: "m", totalSec: 100 }] });
  assert.match(tr.line(), /^pass 1\/2 · 0% · estimating/);
  for (let i = 0; i <= 25; i++) { now = i; tr.report(1 + i * 2); } // 2 audio s per s
  const a = tr.remaining();
  assert.ok(Math.abs(a.sec - 74.5) < 2 && !a.lowerBound, JSON.stringify(a)); // (100-51)/2 = 24.5 left here + the next pass 100/2 = 50
  assert.match(tr.line(), /^pass 1\/2 · 51% · ≈ \d+ min left|pass 1\/2 · 51% · ≈ \d+ s left/);
  const b0 = tr.remaining().sec;
  now += 10; // no new file for 10 s: the figure keeps falling
  assert.ok(tr.remaining().sec < b0 - 9);
  // a coming pass with a model nobody has measured → only a lower bound
  tr.begin({ index: 1, count: 2, model: "m", totalSec: 100, future: [{ model: "other", totalSec: 100 }] });
  for (let i = 0; i <= 25; i++) { now = 100 + i; tr.report(1 + i * 2); }
  assert.equal(tr.remaining().lowerBound, true); assert.match(tr.line(), /≥/);
  tr.end();
  assert.ok(tr.speeds.m > 1.5 && tr.speeds.m < 2.5, "the pass speed is remembered (audio seconds per second)");
  assert.equal(tr.line(), "");
  // a saved hint gives the coming pass an estimate from the very start
  const t2 = E.createTracker({ hints: { other: 4 }, clock: () => now });
  t2.begin({ index: 1, count: 2, model: "m", totalSec: 100, future: [{ model: "other", totalSec: 100 }] });
  for (let i = 0; i <= 25; i++) { now = 200 + i; t2.report(1 + i * 2); }
  assert.equal(t2.remaining().lowerBound, false);
});
await test("a fake engine that takes time: progress goes up in steps to the total across batches, then the timer is really stopped", async () => {
  const stt = await import("../src/pipeline/stt.js");
  const dir = path.join(tmp, "chunks");
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (let i = 1; i <= 7; i++) {
    const n = `c${String(i).padStart(4, "0")}.wav`;
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=300:d=1", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", path.join(dir, n)]);
    files.push(n);
  }
  const durations = new Map(files.map((f, i) => [path.parse(f).name, i + 1])); // 1…7 s → total 28
  process.env.FAKE_DELAY_MS = "150";
  const seen = [];
  try {
    await stt.transcribeFiles({ files, dir, outDir: path.join(tmp, "out"), model: "large-v3", language: "en", durations, onProgress: (d, t) => seen.push([d, t]), onLine: () => {} });
  } finally { delete process.env.FAKE_DELAY_MS; }
  assert.ok(seen.length >= 4, `progress reported ${seen.length} times`);
  assert.ok(seen.every(([, t]) => t === 28));
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i][0] >= seen[i - 1][0], "never goes backwards");
  assert.ok(seen.some(([d]) => d > 0 && d < 28), "intermediate progress was seen, not just 0 → done");
  assert.equal(seen.at(-1)[0], 28);
  const n = seen.length;
  await sleep(250);
  assert.equal(seen.length, n, "the timer is stopped after the run");
});
await test("step 1 with the engine taking time: the status carries 'pass x/y · n% · …', and the measured speed comes back for the next run", async () => {
  const { transcribeJob } = await import("../src/pipeline/transcribe.js");
  const { createJob } = await import("../src/jobs.js");
  const src = path.join(tmp, "talk.wav");
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=300:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.6", "-f", "lavfi", "-i", "sine=f=300:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=0.6", "-f", "lavfi", "-i", "sine=f=300:d=2",
    "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", src]);
  process.env.FAKE_DELAY_MS = "400";
  const lines = [];
  let r;
  try {
    r = await transcribeJob({ job: createJob(src), settings: { ...config.defaults, silenceAuto: false, languages: ["en", "ar"] }, onLine: (l) => lines.push(l) });
  } finally { delete process.env.FAKE_DELAY_MS; }
  const prog = lines.filter((l) => /^pass \d\/\d · \d+% · /.test(l));
  assert.ok(prog.length >= 3, `status lines: ${lines.slice(0, 5)}`);
  assert.ok(prog.some((l) => /^pass 1\/\d/.test(l)) && prog.some((l) => /^pass 2\/\d/.test(l)), "the passes are numbered: detection, then the transcription");
  assert.ok(prog.every((l) => !/probability \d+\.\d+/.test(l)));
  assert.ok(r.units.length >= 1);
  assert.equal(typeof r.speeds, "object");
});

// ============================== A4 — loading animation, program output ==============================
console.log("A4 · loading animation");
const UI = await inProj("utils/ui.js");
await test("frames: ten braille dots in a loop, an ASCII fallback, unknown style → braille", () => {
  assert.equal(UI.SPINNER_FRAMES.braille.join(""), "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏");
  assert.equal(UI.spinnerFrame(0), "⠋"); assert.equal(UI.spinnerFrame(10), "⠋"); assert.equal(UI.spinnerFrame(13), "⠸"); assert.equal(UI.spinnerFrame(-1), "⠏");
  assert.equal(UI.spinnerFrame(1, "ascii"), "/"); assert.equal(UI.spinnerFrame(2, "nonsense"), "⠹");
});
await test("not a terminal: no animation, the text is printed as before (and status(null) prints nothing)", () => {
  const out = [];
  const realLog = console.log;
  console.log = (...a) => out.push(a.join(" "));
  try { UI.status("Loading model …"); UI.status(null); } finally { console.log = realLog; }
  assert.deepEqual(out, ["Loading model …"]);
});
await test("in a terminal: frames turn in front of the text, a message clears the line, and status(null) stops the timer for good", async () => {
  const writes = [];
  const realWrite = process.stdout.write;
  const had = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  Object.defineProperty(process.stdout, "isTTY", { value: true, configurable: true });
  process.env.DUB_SPINNER = "braille";
  process.stdout.write = (c) => { writes.push(String(c)); return true; };
  const logs = [];
  const realLog = console.log;
  console.log = (...a) => logs.push(a.join(" "));
  try {
    UI.status("Loading model large-v3 …");
    await sleep(330);
    const drawn = writes.filter((w) => w.includes("Loading model large-v3"));
    assert.ok(drawn.length >= 3, `${drawn.length} redraws`);
    assert.ok(new Set(drawn.map((w) => w.match(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/)?.[0])).size >= 3, "the dots turn");
    UI.say.ok("a message");
    assert.ok(writes.at(-1).startsWith("\r") && writes.at(-1).trim() === "", "the status line was wiped before the message");
    assert.deepEqual(logs.slice(-1)[0].includes("a message"), true);
    UI.status(null);
    const n = writes.length;
    await sleep(250);
    assert.equal(writes.length, n, "nothing is drawn after status(null)");
  } finally {
    UI.status(null);
    process.stdout.write = realWrite;
    console.log = realLog;
    delete process.env.DUB_SPINNER;
    if (had) Object.defineProperty(process.stdout, "isTTY", had); else delete process.stdout.isTTY;
  }
});
const LS = await import("../src/utils/lineSplit.js");
await test("program output: real lines (\\n, \\r\\n) are kept; progress redraws (\\r) only update the status; split chunks and colour codes are handled", () => {
  const lines2 = [], prog = [];
  const sp = LS.createLineSplitter({ onLine: (l) => lines2.push(l), onProgress: (l) => prog.push(l) });
  sp.feed("Loading model\n  10%|█ |\r 20%|██ |\r 30%|███ |\r");
  sp.feed("\n");                       // the "\r" and the "\n" arrive in different chunks → one real line
  sp.feed("done 1\r\ndone 2\n\x1b[32mgreen\x1b[0m\npartial");
  sp.feed(" line");
  sp.flush();
  assert.deepEqual(lines2, ["Loading model", "30%|███ |", "done 1", "done 2", "green", "partial line"]);
  assert.deepEqual(prog, ["10%|█ |", "20%|██ |"]);
});

// ============================== A5 — probability as a percentage ==============================
console.log("A5 · probability as a percentage");
const { humanizeEngineLine } = await import("../src/pipeline/stt.js");
await test("probability 1.000000 → 100% · 0.9876 → 99% · below 1 % → <1% · other lines untouched · two numbers", () => {
  assert.equal(humanizeEngineLine("Detected language 'en' with probability 1.000000"), "Detected language 'en' with probability 100%");
  assert.equal(humanizeEngineLine("Detected language 'ar' with probability 0.9876"), "Detected language 'ar' with probability 99%");
  assert.equal(humanizeEngineLine("probability 0.004"), "probability <1%");
  assert.equal(humanizeEngineLine("probability 0"), "probability 0%");
  assert.equal(humanizeEngineLine("[00:00.000 --> 00:03.000] hello"), "[00:00.000 --> 00:03.000] hello");
  assert.equal(humanizeEngineLine("a probability 0.5 and again probability 0.25"), "a probability 50% and again probability 25%");
  assert.equal(humanizeEngineLine("probability 7"), "probability 7", "not a probability → left alone");
});

// ============================== A6 — 2999 characters ==============================
console.log("A6 · block size 2999");
const B = await import("../src/pipeline/blocks.js");
await test("random layouts: every block ≤ 2999 characters unless ONE piece alone is longer; order kept; no piece lost", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let round = 0; round < 60; round++) {
    const n = 5 + Math.floor(rnd() * 120);
    const pieces = Array.from({ length: n }, (_, i) => {
      const len = 1 + Math.floor(rnd() * (round % 6 === 0 ? 3500 : 400)); // some rounds contain a piece longer than the limit
      return { type: "ur", ttsId: `u${String(i + 1).padStart(4, "0")}`, lineId: `L${String(1 + Math.floor(i / 2)).padStart(3, "0")}`, text: "ا".repeat(len) };
    });
    const blocks = B.buildBlocks(pieces); // the default
    assert.deepEqual(blocks.flatMap((b) => b.pieces.map((p) => p.id)), pieces.map((p) => p.ttsId), "order kept, nothing lost or doubled");
    for (const b of blocks) {
      const real = [...b.text].length;
      assert.equal(real, b.chars);
      if (b.pieces.length > 1) assert.ok(real <= 2999, `${b.id}: ${real} characters`);
    }
  }
  assert.equal(config.defaults.blockChars, 2999);
});

// ============================== A8 — numbering ==============================
console.log("A8 · menu numbering");
await test("the main menu is 1 Transcribe · 2 Review · 3 Urdu audio · 4 Video editing (v0.15.0; was Lip-sync, now an option inside it) · S · Q — no old step 5, no separate 'build the request' item", () => {
  const idx = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  const menu = [...idx.slice(idx.indexOf('"What do you want to do?"'), idx.indexOf('value: "q"') + 10).matchAll(/value: "([1-5sq])"/g)].map((m) => m[1]).filter((v) => "12345sq".includes(v));
  // v1.2.3: the screen numbers the options itself ("1.", "2." …) — the names must NOT carry a number or a letter of their own
  assert.ok(idx.includes('{ name: "I have the Urdu translation') && idx.includes('{ name: "Video editing') && !/name: [`"][0-9SQ]  /.test(idx));
  assert.ok(menu.join() === "5,1,2,3,4,s,q" && idx.includes('Do everything automatically') && !/Build the translation request for your AI/.test(idx), menu.join());
  for (const f of ["src/workflow/stages.js", "src/index.js", "src/pipeline/lipsync.js"]) {
    const t = fs.readFileSync(path.join(root, f), "utf8");
    const code = t.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n"); // comments may say "was step 5 before v0.9.0"
    assert.ok(!/\bstep 5\b|menu 5/i.test(code), `${f} still talks about step/menu 5`);
  }
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
