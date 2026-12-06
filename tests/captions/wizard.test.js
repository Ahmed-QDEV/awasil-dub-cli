// STEP 4 "Video editing": the whole wizard with a scripted io and fake deps (no terminal, no ffmpeg, no AI).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runWizard } from "../../src/captions/wizard.js";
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
    confirm: async (q, def) => { const a = next("confirm", q); return a === "" ? def : a === "y"; },
    wait: async () => { next("wait"); },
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

test("full dry-run: 4 parts, translate, edit, style, export clips and full video — all inside Captions/", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "lecture.mp4");
  await fs.writeFile(video, "fake");
  const store = await standaloneStore(dir);
  const io = scriptedIo([
    "start",
    video, "ar",                      // part 1
    "translate", "en", "fiqh",         // translation
    "editLine", "1", "Fixed first line",
    "replace", "[EN]", "",
    "switch", "quran", "1-2", "on", "switch",
    "next",                            // → part 3
    "style", "circle",
    "addFont", "System font (Arial)", "My Gold", "amiri", "gold",   // the first name is a duplicate, so it is refused; the second is accepted
    "shadow", "5", "color:active", "#00ffaa", "size", "6.5",
    "box", "y", "#101010", "0.5", "words", "3", "done",
    "frame", "vertical", "preview", "next",
    "full", "", "", "high", "y", "y", // part 4: the full video
    "again",
    "clips", "2", "1", "10", "", "", "fast", "y", "y",
    "finish",
    "exit",
  ]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, retryDelayMs: 0, root: dir } });
  const text = io.out.join("\n");
  assert.match(text, /STEP 4 — Video editing/);
  assert.match(text, /part 1 of 4/);
  assert.match(text, /part 4 of 4/);
  assert.match(text, /already used/); // the duplicate name was refused
  assert.match(text, /Amiri/); // warning: the Amiri files are not in this temporary fonts folder
  const saved = await store.load();
  assert.equal(saved.captions.style, "circle");
  assert.equal(saved.captions.font, "user:my-gold");
  for (const k of ["theme", "size", "position", "maxWordsPerLine"]) assert.equal(k in saved.captions, false);
  const preset = JSON.parse(await fs.readFile(path.join(dir, "fonts", "my-gold.preset.json"), "utf8"));
  assert.equal(preset.shadow, 5);
  assert.equal(preset.size, 6.5);
  assert.equal(preset.colors.active, "#00FFAA");
  assert.equal(preset.box.color, "#101010");
  assert.equal(preset.maxWordsPerLine, 3);
  assert.equal(preset.font, "@amiri");
  // the look menu never offers direct look settings; editing needs a user-added font
  const menus = io.optionsLog.filter((o) => o.q.includes("What would you like to change"));
  assert.ok(menus.length >= 2);
  for (const m of menus) for (const forbidden of ["theme", "size", "position", "words", "shadow"]) assert.ok(!m.values.includes(forbidden), forbidden);
  assert.ok(!menus[0].values.includes("editFont"), "locked default font must not offer editing");
  assert.ok(menus[menus.length - 1].values.includes("editFont"), "a user-added font can be edited");
  // lip-sync is offered only when the main tool provides it
  const modeMenu = io.optionsLog.find((o) => o.q.includes("What do you want to export"));
  assert.ok(!modeMenu.values.includes("lipsync"));
  // everything the tool makes is under the tool's folder: videos + SRT + preview in Captions/, the rest in Captions/operations/
  const files = await fs.readdir(path.join(dir, "Captions"));
  assert.ok(files.includes("lecture_captioned.mp4"), files.join());
  assert.ok(files.includes("preview.png"));
  assert.ok(files.some((f) => f.endsWith(".en.srt")));
  assert.ok(files.filter((f) => f.endsWith(".mp4")).length >= 3); // full + two clips
  assert.equal(files.filter((f) => /\.(ass|json)$/.test(f)).length, 0, "internal files must not be next to the videos");
  assert.ok(await exists(path.join(dir, "Captions", "operations", "captions.ass")));
  assert.equal(await exists(path.join(dir, "output")), false);
  assert.equal(await exists(path.join(dir, "temp")), false);
  const srt = await fs.readFile(path.join(dir, "Captions", "lecture_captioned.en.srt"), "utf8");
  assert.match(srt, /Fixed first line/);
  assert.doesNotMatch(srt, /\[EN\]/);
});

test("videos made by steps 1–3 are offered first; the language starts on Urdu; lip-sync opens from part 4 with the job", async () => {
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
    lipSync: async (arg) => { calls.push(arg); },
  };
  const io = scriptedIo([
    "start",
    "dub:1", "",                 // pick the plain dub; the language question starts on its default
    "next", "next",              // parts 2 and 3 untouched
    "lipsync",                   // part 4 → the lip-sync flow of the main tool
    "full", "", "", "high", "y", "y",
    "finish",
    "exit",
  ]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, retryDelayMs: 0, root: dir }, hooks });
  const source = io.optionsLog.find((o) => o.q === "Pick the video to edit:");
  assert.deepEqual(source.values, ["dub:0", "dub:1", "file", "cancel"]);
  const lang = io.optionsLog.find((o) => o.q.includes("What language is spoken"));
  assert.equal(lang.def, "ur");
  assert.ok(lang.labels.find((l) => l.startsWith("Arabic")).includes("%"), "the language menu shows the measured error");
  assert.ok(io.optionsLog.find((o) => o.q.includes("What do you want to export")).values.includes("lipsync"));
  assert.deepEqual(calls, [{ jobId: "2026-12-01_talk" }]);
  const files = await fs.readdir(path.join(dir, "Captions"));
  assert.ok(files.includes("2026-12-01_talk_urdu_captioned.mp4"), files.join());
});

test("a video chosen by path has no job: lip-sync is asked without one (the main tool then asks which video)", async () => {
  const dir = await tmpDir();
  const video = path.join(dir, "clip.mp4");
  await fs.writeFile(video, "fake");
  const store = await standaloneStore(dir);
  const calls = [];
  const hooks = { listDubbed: async () => [], lipSync: async (arg) => { calls.push(arg); } };
  const io = scriptedIo(["start", video, "ar", "next", "next", "lipsync", "full", "", "", "high", "y", "y", "finish", "exit"]);
  await runWizard({ io, settingsStore: store, deps: { dryRun: true, root: dir }, hooks });
  assert.deepEqual(calls, [{ jobId: undefined }]);
  assert.ok(!io.optionsLog.some((o) => o.q === "Pick the video to edit:"), "no dubbed videos → straight to the path question");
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

test("v1.0.0: transcription, translation and export that take more than a minute end with the computer's clock; quicker ones print nothing", async () => {
  const run = async (stepMs) => {
    const dir = await tmpDir();
    const video = path.join(dir, "lecture.mp4");
    await fs.writeFile(video, "fake");
    const store = await standaloneStore(dir);
    const io = scriptedIo(["start", video, "ar", "translate", "en", "fiqh", "next", "next", "full", "", "", "high", "y", "y", "finish", "exit"]);
    let t = 0;
    await runWizard({ io, settingsStore: store, deps: { dryRun: true, retryDelayMs: 0, root: dir, now: () => (t += stepMs), clock: () => new Date(2026, 11, 2, 14, 5, 9) } });
    return io.out.join("\n");
  };
  const slow = await run(100_000); // every clock reading is 100 s later than the one before
  assert.match(slow, /The transcription ended at 14:05:09 \(took 1m 40s\)/);
  assert.match(slow, /The translation ended at 14:05:09/);
  assert.match(slow, /The export ended at 14:05:09/);
  const quick = await run(10);
  assert.ok(!/ended at/.test(quick), "nothing is printed for an operation under a minute");
});
