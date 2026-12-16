// v1.2.3: Wav2Lip picture reader that cannot silently return nothing, ONE ✔/⚠ summary line at the end of every operation (finalLine.js),
// no machine lines after operations, a menu without numbers of its own and without wrapped rows, fewer repeated questions.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { spawnSync } from "node:child_process";
import * as FL from "../src/pipeline/finalLine.js";
import * as WP from "../src/pipeline/wav2lipPatch.js";
import * as M from "../src/utils/numberedMenuCore.js";
import * as R from "../src/pipeline/lipsyncRuns.js";
import { describeDub } from "../src/pipeline/naming.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

console.log("wav2lip_io.py — a clip that cannot be decoded is reported, never turned into zero frames");
const havePy = (() => { const r = spawnSync("python3", ["-c", "import cv2, numpy"], { encoding: "utf8" }); const f = spawnSync("ffmpeg", ["-version"]); return !r.error && r.status === 0 && !f.error; })();
const py = (d, code) => spawnSync("python3", ["-I", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(d)})\n${code}`, d], { encoding: "utf8" });
if (!havePy) console.log("  - wav2lip_io.py tests skipped (need python3 with cv2 + numpy and ffmpeg)");
else {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "w2lio2-"));
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=25:duration=1", "-vf", "format=yuv420p", "-c:v", "libx264", path.join(d, "c.mp4")]);
  fs.writeFileSync(path.join(d, "bad.mp4"), "this is not a video");
  fs.copyFileSync(WP.HELPER_SOURCE, path.join(d, "wav2lip_io.py"));
  await test("the filter chain is the first one THIS ffmpeg accepts (a rejected option, e.g. an unknown filter option, falls through to a plainer chain)", () => {
    const r = py(d, `
import wav2lip_io as W
print(W._first_working(["scale=nosuchoption=1,format=bgr24", "format=bgr24"]))
print(W._first_working(["nosuchfilter", "alsonosuchfilter"]))
print(W._first_working(["scale=in_color_matrix=bt709:in_range=tv,format=bgr24", "format=bgr24"]))`);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), ["format=bgr24", "alsonosuchfilter", "scale=in_color_matrix=bt709:in_range=tv,format=bgr24"]);
  });
  await test("a clip that ffmpeg cannot decode raises ONE clear error with ffmpeg's own message (it used to give zero frames → 'integer division or modulo by zero' deep inside Wav2Lip)", () => {
    const r = py(d, `
import wav2lip_io as W
r = W.Reader(sys.argv[1] + "/c.mp4"); r.info = dict(r.info)
r.proc.kill(); r.proc.wait()
import subprocess, tempfile
r2 = W.Reader.__new__(W.Reader)
r2.info = r.info; r2.size = r.info["w"] * r.info["h"] * 3; r2.path = "bad.mp4"; r2.frames = 0; r2.err = tempfile.TemporaryFile()
r2.proc = subprocess.Popen(["ffmpeg", "-v", "error", "-i", sys.argv[1] + "/bad.mp4", "-an", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"], stdout=subprocess.PIPE, stderr=r2.err)
try:
    r2.read(); print("NO ERROR")
except RuntimeError as e:
    print(str(e))`);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /AWASIL: ffmpeg could not decode any picture from bad\.mp4/);
    assert.doesNotMatch(r.stdout, /NO ERROR/);
  });
  await test("a good clip still gives all its frames, then a clean end (False, None)", () => {
    const r = py(d, `
import wav2lip_io as W
r = W.Reader(sys.argv[1] + "/c.mp4"); n = 0
while True:
    ok, f = r.read()
    if not ok: break
    n += 1
print(n, f is None)`);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "25 True");
  });
}

console.log("finalLine.js — the last line of an operation");
await test("lip-sync: all done ✔ · some failed ⚠ with the shared reason and 'keeps the original picture' · all failed ⚠ 'the video is unchanged'", () => {
  const all = FL.lipSyncRun({ engine: "Wav2Lip", done: 6, failed: 0, total: 6 });
  assert.equal(all.ok, true); assert.match(all.text, /Wav2Lip lip-sync finished: all 6 clips done — next: put them back/);
  const some = FL.lipSyncRun({ engine: "Wav2Lip", done: 4, failed: 2, total: 6, reason: "no face was found in this clip" });
  assert.equal(some.ok, false); assert.match(some.text, /4 of 6 clips done, 2 failed \(no face was found in this clip\) — the failed ones keep their original picture; run it again/);
  const none = FL.lipSyncRun({ engine: "Wav2Lip", done: 0, failed: 6, total: 6, reason: "ZeroDivisionError" });
  assert.equal(none.ok, false); assert.match(none.text, /failed for all 6 clips \(ZeroDivisionError\) — the video is unchanged/);
  assert.match(FL.lipSyncRun({ engine: "X", done: 1, failed: 0, total: 1, next: "look at the result." }).text, /all 1 clip done — look at the result\./);
  assert.equal(FL.lipSyncRun({ engine: "X", done: 0, failed: 0, total: 0 }).ok, false);
});
await test("six clips failing with the same message become ONE warning line: '1–6', and the most frequent reason is named", () => {
  const f = [1, 2, 3, 4, 5, 6].map((n) => ({ n, error: "ZeroDivisionError: integer division or modulo by zero" }));
  assert.deepEqual(FL.groupFailures(f), [{ ns: [1, 2, 3, 4, 5, 6], error: "ZeroDivisionError: integer division or modulo by zero" }]);
  assert.equal(FL.rangeText([1, 2, 3, 5, 6, 9]), "1–3, 5, 6, 9"); assert.equal(FL.rangeText([4]), "4"); assert.equal(FL.rangeText([2, 3]), "2, 3"); assert.equal(FL.rangeText([]), "");
  const mixed = [{ n: 1, error: "a\nmore" }, { n: 2, error: "b" }, { n: 3, error: "a" }];
  assert.deepEqual(FL.groupFailures(mixed).map((g) => [g.ns, g.error]), [[[1, 3], "a"], [[2], "b"]]);
  assert.equal(FL.commonReason(mixed), "a — and 1 other reason(s)"); assert.equal(FL.commonReason([]), "");
  assert.ok(FL.commonReason([{ error: "x".repeat(300) }]).length <= 110);
});
await test("steps 1–3, audio, composing, installs and exports each end with a ✔ or ⚠ sentence that says what happened AND what to do", () => {
  const t1 = FL.transcribeDone({ units: 26, en: 21, ar: 5, uncertain: 0, dubName: "English", ignoreName: "Arabic" });
  assert.deepEqual([t1.ok, /Step 1 done: 26 segments \(21 English, 5 Arabic\) — next: step 2/.test(t1.text)], [true, true]);
  assert.equal(FL.transcribeDone({ units: 26, en: 21, ar: 5, uncertain: 3, dubName: "English", ignoreName: "Arabic" }).ok, false);
  assert.match(FL.requestReady({ lines: 10, replyFile: "translation_ur.txt" }).text, /paste the reply into translation_ur\.txt, then run step 3/);
  assert.match(FL.requestReady({ lines: 10, translated: true }).text, /10 lines translated — next: step 3/);
  assert.equal(FL.requestReady({ lines: 10, stale: true }).ok, false);
  assert.equal(FL.audioMade({ generated: 10, requested: 10 }).ok, true);
  const a = FL.audioMade({ generated: 7, requested: 10, failed: 3, reason: "HTTP 429" }); assert.equal(a.ok, false); assert.match(a.text, /7 of 10 audio files created, 3 failed \(HTTP 429\)/);
  assert.match(FL.audioMade({ generated: 1, requested: 10, firstOnly: true }).text, /listen to u0001\.mp3/);
  assert.equal(FL.dubDone({ file: "a.mp4", cut: 0, duration: "1m 47s" }).ok, true);
  const cut = FL.dubDone({ file: "a.mp4", cut: 2 }); assert.equal(cut.ok, false); assert.match(cut.text, /2 sentences are cut off/);
  assert.match(FL.dubDone({ file: "a.mp4", cut: 1 }).text, /1 sentence is cut off .* its Urdu/);
  assert.equal(FL.composeDone({ file: "x_lipsync.mp4", lipsynced: 6 }).ok, true);
  assert.equal(FL.composeDone({ file: "x_lipsync.mp4", lipsynced: 4, kept: 2 }).ok, false);
  assert.match(FL.installDone({ name: "Wav2Lip", ok: true, next: "continuing." }).text, /^Wav2Lip is ready — continuing\.$/);
  assert.deepEqual([FL.installDone({ name: "Wav2Lip", ok: false }).ok, /NOT installed/.test(FL.installDone({ name: "Wav2Lip", ok: false }).text)], [false, true]);
  assert.equal(FL.exportDone({ count: 3, dir: "output" }).ok, true); assert.equal(FL.exportDone({ count: 1, dir: "output", failed: 1 }).ok, false);
});
await test("the screen code prints that line LAST: after the clock line, the report and the warnings — and installs print it through ONE wrapper", () => {
  const st = read("src/workflow/stages.js");
  assert.match(st, /say\.final\(FL\.audioMade\(/); assert.match(st, /say\.final\(FL\.dubDone\(/); assert.match(st, /say\.final\(FL\.transcribeDone\(/);
  assert.match(st, /say\.final\(FL\.composeDone\(/); assert.match(st, /say\.final\(FL\.requestReady\(/);
  for (const n of ["Wav2Lip", "LatentSync", "Seed-VC", "MeanVC2", "Face enhancement \\(GFPGAN\\)"]) assert.match(st, new RegExp(`endsWithSummary\\("${n}"`), `${n} install ends with the summary`);
  assert.doesNotMatch(st, /say\.ok\("(Wav2Lip is ready|LatentSync is ready|Face enhancement is ready)\.?"\)/);
  assert.match(read("src/captions/wizard.js"), /exportDone\(/);
  const ui = read("src/utils/ui.js"); assert.match(ui, /final: \(r\) =>/);
});

console.log("the machine's lines are shown once, at the start (and in Settings → Recommended computer) — never after an operation");
await test("no report and no menu loop prints 'This computer' / 'Recommended computer (estimate)' any more", () => {
  for (const f of ["src/index.js", "src/workflow/stages.js", "src/captions/wizard.js", "src/pipeline/summary.js"]) assert.doesNotMatch(read(f), /compactLines|machine: machineInfo/, f);
  const idx = read("src/index.js");
  assert.match(idx, /requirementsLines\(machineInfo\(\)\)/, "Settings → Recommended computer still shows the full screen");
  assert.match(idx, /hardwareLines\(\)/, "the start of the tool still shows the three hardware lines");
});

console.log("the numbered menu — no numbers of its own, one row per option");
await test("the main menu's names carry no '1  ', '4  ', 'S  ', 'Q  ' of their own (the screen numbers them)", () => {
  const idx = read("src/index.js");
  const main = idx.slice(idx.indexOf('askMenu("What do you want to do?"'), idx.indexOf('askMenu("What do you want to do?"') + 1800);
  assert.doesNotMatch(main, /name: [`"][0-9SQ]  /);
  for (const n of ["Transcribe a video", "Review / edit the transcript", "I have the Urdu translation", "Video editing", "Settings", "Quit"]) assert.ok(main.includes(`name: ${n === "Transcribe a video" ? "`" : '"'}${n}`), n);
});
await test("a long option is NOT cut: it wraps and stays readable; the rows it takes are counted by terminal cells (wide characters count 2), so the redraw erases exactly the menu", () => {
  const long = "x".repeat(200);
  const lines = M.menuLines({ message: "Pick", items: [{ name: "short", value: 1 }, { name: long, value: 2 }], cursor: 1 });
  assert.ok(lines.some((l) => l.includes(long)), "the full text is kept");
  assert.equal(M.rowsOf(["a".repeat(80)], 80), 1); assert.equal(M.rowsOf(["a".repeat(81)], 80), 2); assert.equal(M.rowsOf(["a".repeat(200)], 80), 3);
  assert.equal(M.rowsOf(["界".repeat(41)], 80), 2, "wide characters take two cells"); assert.equal(M.rowsOf([""], 80), 1);
  assert.equal(M.rowsOf(["\x1b[32m" + "a".repeat(80) + "\x1b[0m"], 80), 1, "colour codes take no room");
});
await test("fewer repeated questions: one video → no 'Which video?'; an API voice chosen at the provider → no second 'Copy the speaker's voice?'; the sample is the video itself, not a typed path; the lip-sync menu has its own title", () => {
  const st = read("src/workflow/stages.js");
  assert.match(st, /if \(jobs\.length === 1\)/);
  assert.match(st, /skipCopy = how === "api" && apiVoiceChosen && s\.voiceConvert !== "on"/);
  assert.match(st, /async function askVoiceSample\(sample, video\)/);
  assert.match(st, /askMenu\("Lip-sync — which way\?"/);
  assert.match(st, /lipVideoUpToDate\(ctx, manifest\)/);
});

console.log("lip-sync again — the first result stays, the new one gets (2)");
await test("names: run 1 is '<dub>_lipsync.mp4', the next runs are '<dub>_lipsync (2).mp4', '(3)' …; the run number comes from the archived folders", () => {
  assert.equal(R.lipName("dub_ur_x"), "dub_ur_x_lipsync.mp4"); assert.equal(R.lipName("dub_ur_x", 2), "dub_ur_x_lipsync (2).mp4"); assert.equal(R.lipName("dub_ur_x", 3), "dub_ur_x_lipsync (3).mp4");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "runs-"));
  assert.equal(R.runNumber(d), 1); assert.equal(R.runNumber(path.join(d, "missing")), 1);
  fs.mkdirSync(path.join(d, "done (1)")); assert.equal(R.runNumber(d), 2);
  fs.mkdirSync(path.join(d, "done (2)")); fs.mkdirSync(path.join(d, "done (x)")); assert.equal(R.runNumber(d), 3);
});
await test("archiveResults keeps the results and the job list aside (nothing is deleted) and leaves an empty done/ for the new run; twice → '(1)' then '(2)'", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "runs-"));
  fs.mkdirSync(path.join(d, "done")); fs.writeFileSync(path.join(d, "done", "seg_001.mp4"), "one"); fs.writeFileSync(path.join(d, "_jobs.json"), "{}"); fs.writeFileSync(path.join(d, "seg_001.mp4"), "clip");
  const a = R.archiveResults(d);
  assert.deepEqual(a, { run: 1, moved: ["done (1)", "_jobs (1).json"] });
  assert.equal(fs.readFileSync(path.join(d, "done (1)", "seg_001.mp4"), "utf8"), "one");
  assert.deepEqual(fs.readdirSync(path.join(d, "done")), []); assert.ok(!fs.existsSync(path.join(d, "_jobs.json"))); assert.ok(fs.existsSync(path.join(d, "seg_001.mp4")), "the cut clips are shared by every run");
  assert.equal(R.runNumber(d), 2);
  fs.writeFileSync(path.join(d, "done", "seg_001.mp4"), "two"); // the second run's result
  const b = R.archiveResults(d);
  assert.deepEqual(b, { run: 2, moved: ["done (2)"] }); assert.equal(fs.readFileSync(path.join(d, "done (1)", "seg_001.mp4"), "utf8"), "one"); assert.equal(R.runNumber(d), 3);
  assert.deepEqual(R.archiveResults(d), { run: 3, moved: [] }, "an empty done/ has nothing to keep");
});
await test("the list of dubbed videos names a '(2)' run: 'Urdu dub · … · lip-sync (2)'", () => {
  assert.equal(describeDub("dub_ur_api_eq_room_std_lipsync"), describeDub("dub_ur_api_eq_room_std_lipsync (2)").replace(" (2)", ""));
  assert.match(describeDub("dub_ur_api_eq_room_std_lipsync (2)"), /lip-sync \(2\)$/);
});
await test("the flow: asked only when the video is up to date (never 'nothing to do'), 'No' changes nothing, the results are moved only when the new run really starts", () => {
  const st = read("src/workflow/stages.js");
  assert.match(st, /\(c === "local" \|\| c === "api"\) && \(await askRedo\(ctx, [^\n]*\)\) === "stop"/);
  assert.match(st, /Do the lip-sync again from the start anyway\?/);
  assert.doesNotMatch(st, /Nothing to do/);
  assert.equal((st.match(/startRedo\(ctx\);\n  const todo = pendingSegments/g) || []).length, 2, "both the local and the service flow start the new run before they count the clips");
  assert.match(st, /nextLipName\(outDir, base\)/, "v1.3.0: the video's name comes from the files that really exist in output/ (a free name), never from a counter");
  assert.doesNotMatch(st, /lipName\(job\.dubBase \|\| "dub_fit", runNumber\(dir\)\)/);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
