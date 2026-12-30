// STEP 4 "Video editing": the whole wizard with a scripted io and fake deps (no terminal, no ffmpeg, no AI).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runWizard } from "../../src/captions/wizard.js";
import { ownUrduCues } from "../../src/captions/ownText.js";
import { createSettingsStore, createIntegratedStore, SettingsError } from "../../src/captions/settings.js";

// Scripted io: every answer is a choice value or a text. choose() takes the value directly; "" = the default.
function scriptedIo(answers) {
  const out = [];
  const optionsLog = [];
  const next = (kind, q) => {
    if (!answers.length) throw new Error(`script exhausted at ${kind}: ${q}`);
    return answers.shift();
  };
  return {
    out,
    optionsLog,
    print: (s = "") => out.push(String(s)),
    ask: async (q, def) => { const a = next("ask", q); return a === "" ? def ?? "" : a; },
    choose: async (q, options, def) => {
      optionsLog.push({ q, values: options.map((o) => o.value), labels: options.map((o) => o.label), def });
      const a = next("choose", q);
      if (a === "") return def;
      assert.ok(options.some((o) => o.value === a), `"${a}" not among options of "${q}": ${options.map((o) => o.value)}`);
      return a;
    },
    confirm: async (q, def) => { optionsLog.push({ q, confirm: true, values: [], labels: [] }); const a = next("confirm", q); return a === "" ? def : a === "y"; },
    wait: async () => { next("wait"); },
    image: (file) => { out.push(`[image] ${file}`); },
    progress() {},
    progressEnd() {},
  };
}

const tmpDir = () => fs.mkdtemp(path.join(os.tmpdir(), "wiz-"));
const exists = (p) => fs.access(p).then(() => true, () => false);

async function standaloneStore(dir) {
  const store = createSettingsStore({ filePath: path.join(dir, "settings.json") });
  const initial = await store.load();
  initial.fontsDir = path.join(dir, "fonts"); // so no font files are written into the tool's own folder during the test
  await store.save(initial);
  return store;
}

const READY = "Ready. What now?";
const LANG_Q = /What language is spoken/;

test("full dry-run: text, look, preview, start, then short clips — nothing asked twice, all inside Captions/, nothing written over", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "lecture.mp4");
  await fs.writeFile(video, "fake");
  const store = await standaloneStore(dir);
  const io = scriptedIo([
    "settings", "clipLength", "1", "10", "back",
    "start",
    video, "ar",
    "text",
    "translate", "en", "fiqh",
    "editLine", "1", "Fixed first line",
    "replace", "[EN]", "",
    "switch", "quran", "1-2", "on", "switch",
    "back",
    "look",
    "style", "circle",
    "advanced", "System font (Arial)", "My Gold", "amiri", "gold",   // the default fonts are locked → straight to a new one; the first name is a duplicate
    "shadow", "5", "color:active", "#00ffaa", "size", "6.5",
    "box", "y", "#101010", "0.5", "words", "3", "done",
    "advanced", "back",
    "frame", "vertical", "preview", "back",
    "start",                          // the full video: no more questions
    "start", video, "ar", "",          // again: "start" is the default
    "start", video, "ar", "clips", "2",
    "exit",
  ]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, retryDelayMs: 0, root: dir } });
  const text = io.out.join("\n");
  assert.match(text, /STEP 4 — Video editing/);
  assert.match(text, /1 of 2: Choose the video/);
  assert.match(text, /2 of 2: Check and start/);
  assert.match(text, /already used/);
  assert.match(text, /Amiri/);
  assert.match(text, /\[image\] .*preview\.png/, "the page is handed the preview picture");
  assert.equal(io.optionsLog.filter((o) => o.confirm).length, 1, "the only yes/no is the background box inside the font editor");
  const ready = io.optionsLog.find((o) => o.q === READY);
  assert.deepEqual(ready.values, ["start", "preview", "text", "look", "clips", "back"]);
  assert.equal(ready.def, "start");
  const saved = await store.load();
  assert.equal(saved.captions.style, "circle");
  assert.equal(saved.captions.font, "user:my-gold");
  assert.equal(saved.captions.frame, "vertical");
  for (const k of ["theme", "size", "position", "maxWordsPerLine"]) assert.equal(k in saved.captions, false);
  const preset = JSON.parse(await fs.readFile(path.join(dir, "fonts", "my-gold.preset.json"), "utf8"));
  assert.equal(preset.shadow, 5);
  assert.equal(preset.size, 6.5);
  assert.equal(preset.colors.active, "#00FFAA");
  assert.equal(preset.box.color, "#101010");
  assert.equal(preset.maxWordsPerLine, 3);
  assert.equal(preset.font, "@amiri");
  const looks = io.optionsLog.filter((o) => o.q.includes("The look:"));
  assert.ok(looks.length >= 2);
  for (const m of looks) assert.deepEqual(m.values, ["style", "font", "frame", "preview", "advanced", "back"]);
  assert.ok(io.optionsLog.some((o) => o.values.includes("editFont")), "a user-added font can be edited");
  assert.ok(io.optionsLog.every((o) => !o.values.includes("lipsync")), "lip-sync is offered only when the main tool provides it");
  const files = await fs.readdir(path.join(dir, "Captions"));
  assert.ok(files.includes("lecture_captioned.mp4"), files.join());
  assert.ok(files.includes("lecture_captioned_2.mp4"), "the second run does not write over the first: " + files.join());
  assert.ok(files.includes("preview.png"));
  assert.ok(files.some((f) => f.endsWith(".en.srt")));
  assert.equal(files.filter((f) => f.endsWith(".mp4")).length, 4, files.join()); // two full + two clips
  assert.equal(files.filter((f) => /\.(ass|json)$/.test(f)).length, 0, "internal files must not be next to the videos");
  assert.ok(await exists(path.join(dir, "Captions", "operations", "captions.ass")));
  assert.equal(await exists(path.join(dir, "output")), false);
  assert.equal(await exists(path.join(dir, "temp")), false);
  const srt = await fs.readFile(path.join(dir, "Captions", "lecture_captioned.en.srt"), "utf8");
  assert.match(srt, /Fixed first line/);
  assert.doesNotMatch(srt, /\[EN\]/);
});

test("a video the tool dubbed: choose it, start — no language, no confirmation, no folder or name questions", async () => {
  const dir = await tmpDir();
  const dubbed = path.join(dir, "dub_fit.mp4");
  const synced = path.join(dir, "dub_fit_lipsync.mp4");
  await fs.writeFile(dubbed, "fake");
  await fs.writeFile(synced, "fake");
  const store = await standaloneStore(dir);
  const calls = [];
  const hooks = {
    listDubbed: async () => [
      { path: synced, jobId: "2026-12-01_talk", base: "2026-12-01_talk_urdu_lipsync", label: "2026-12-01_talk — Urdu dub + lip-sync" },
      { path: dubbed, jobId: "2026-12-01_talk", base: "2026-12-01_talk_urdu", label: "2026-12-01_talk — Urdu dub" },
    ],
    ownUrdu: () => ownUrduCues({ plan: [{ ttsId: "a", start: 0, end: 2 }], events: [{ type: "ur", ttsId: "a", text: "سلام دنیا" }] }),
    lipSync: async (arg) => { calls.push(arg); },
  };
  const io = scriptedIo(["lipsync", "start", "dub:1", "start", "exit"]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, retryDelayMs: 0, root: dir }, hooks });
  assert.deepEqual(calls, [{}], "lip-sync is the hub's own entry");
  assert.deepEqual(io.optionsLog.map((o) => o.q), [io.optionsLog[0].q, io.optionsLog[0].q, "Pick the video to edit:", READY, io.optionsLog[0].q]);
  assert.deepEqual(io.optionsLog[2].values, ["dub:0", "dub:1", "file", "cancel"]);
  assert.match(io.out.join("\n"), /Text: Urdu.* · lines: 1 \(the tool's own text\)/);
  const files = await fs.readdir(path.join(dir, "Captions"));
  assert.ok(files.includes("2026-12-01_talk_urdu_captioned.mp4"), files.join());
});

test("a dubbed video without its own text is transcribed in the job's language; the text menu can listen again", async () => {
  const dir = await tmpDir();
  const dubbed = path.join(dir, "dub_fit.mp4");
  await fs.writeFile(dubbed, "fake");
  const store = await standaloneStore(dir);
  const hooks = { listDubbed: async () => [{ path: dubbed, jobId: "j1", base: "j1_fa", label: "j1", lang: "fa" }], ownUrdu: () => null };
  const io = scriptedIo(["start", "dub:0", "text", "again", "__cancel", "again", "", "back", "back", "cancel", "exit"]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, retryDelayMs: 0, root: dir }, hooks });
  const spoken = io.optionsLog.filter((o) => LANG_Q.test(o.q));
  assert.equal(spoken.length, 2, "asked only when listening again was chosen");
  assert.equal(spoken[0].def, "fa");
  assert.ok(spoken[0].labels.find((l) => l.startsWith("Arabic")).includes("%"), "the language menu shows the measured error");
  assert.ok(spoken[0].values.includes("__cancel"));
});

test("own settings are used without asking: quality, no subtitle file, save folder", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "clip.mp4");
  await fs.writeFile(video, "fake");
  const store = await standaloneStore(dir);
  const io = scriptedIo(["settings", "quality", "fast", "srt", "out", "Mine", "back", "start", video, "ar", "start", "exit"]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, root: dir } });
  const saved = await store.load();
  assert.equal(saved.export.quality, "fast");
  assert.equal(saved.export.saveSrt, false);
  const files = await fs.readdir(path.join(dir, "Mine"));
  assert.ok(files.includes("clip_captioned.mp4"), files.join());
  assert.ok(!files.some((f) => f.endsWith(".srt")), files.join());
});

test("settings: the API key goes to the shared key store, never into settings.json, and is masked on screen", async () => {
  const dir = await tmpDir();
  const mem = { stored: {}, keys: {} };
  const store = createIntegratedStore({
    get: () => mem.stored,
    save: (patch) => { mem.stored = { ...mem.stored, ...patch }; },
    getKey: (name) => mem.keys[name] ?? "",
    setKey: (name, value) => { mem.keys[name] = value; },
    whisperModel: () => "medium",
    binaries: { ffmpeg: "my-ffmpeg", ffprobe: "my-ffprobe" },
    filePath: path.join(dir, "settings.json"),
  });
  const io = scriptedIo(["settings", "key", "sk-ant-secret-1234", "back", "exit"]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, root: dir } });
  assert.equal(mem.keys.claude, "sk-ant-secret-1234");
  assert.ok(!JSON.stringify(mem.stored).includes("sk-ant-secret-1234"), "the key must not be written into settings.json");
  assert.ok(!io.out.join("\n").includes("sk-ant-secret-1234"));
  assert.ok(io.optionsLog.some((o) => o.labels.some((l) => l.startsWith("API key: sk-a••••234"))));
  const again = await store.load();
  assert.equal(again.providers.anthropic.apiKey, "sk-ant-secret-1234"); // a key entered anywhere in the tool is already here
  assert.equal(again.whisper.model, "medium"); // the tool-wide Whisper model
  assert.equal(again.ffmpeg, "my-ffmpeg");
  assert.equal(again.ffprobe, "my-ffprobe");
  assert.equal("model" in mem.stored.captionsTool.whisper, false);
  assert.equal("ffmpeg" in mem.stored.captionsTool, false);
});

test("settings: a refused key (e.g. an OpenAI key) is reported and not kept", async () => {
  const dir = await tmpDir();
  let saved = {};
  const store = createIntegratedStore({
    get: () => saved,
    save: (patch) => { saved = { ...saved, ...patch }; },
    getKey: () => "",
    setKey: () => { throw new Error("OpenAI keys are not accepted"); },
    whisperModel: () => "large-v3",
    filePath: path.join(dir, "settings.json"),
  });
  const io = scriptedIo(["settings", "key", "sk-proj-abc", "back", "exit"]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, root: dir } });
  assert.match(io.out.join("\n"), /OpenAI keys are not accepted/);
  assert.equal((await store.load()).providers.anthropic.apiKey, "");
  assert.ok(SettingsError);
});

test("v1.2.0: transcription, translation and export each end with ONE clock line (start · end · duration), nothing at their start", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "lecture.mp4");
  await fs.writeFile(video, "fake");
  const store = await standaloneStore(dir);
  const io = scriptedIo(["start", video, "ar", "text", "translate", "en", "fiqh", "back", "start", "exit"]);
  let k = 0;
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, retryDelayMs: 0, root: dir, clock: () => new Date(2026, 11, 2, 14, 5, 9 + 100 * (k++ % 2)) } });
  const out = io.out.join("\n");
  for (const what of ["The transcription", "The translation", "The export"]) {
    assert.match(out, new RegExp(`🕐 ${what} — started 14:05:09 · ended 14:06:49 \\(took 1m 40s\\)`));
    assert.ok(!new RegExp(`🕐 ${what} — started \\d\\d:\\d\\d:\\d\\d$`, "m").test(out), "no start-only line");
  }
});
