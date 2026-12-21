// v0.15.0 — (1) natural pauses around the Urdu  (2) the language list limited to ≤ 10 % error  (3) Awasil Captions merged into menu 4 (see tests/captions/*)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v0_15-"));
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
const { planSchedule } = await import("../src/pipeline/schedule.js");
const { analyzeTiming, formatReport } = await import("../src/pipeline/report.js");
const { default: config, SETTINGS_VERSION } = await import("../src/config.js");
const { migrateSettings } = await import("../src/settings.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exit(1); } }
const ur = (n, start, end) => ({ type: "ur", ttsId: `u${String(n).padStart(4, "0")}`, lineId: `L${String(n).padStart(3, "0")}`, start, end, text: "x" });
const keep = (start, end) => ({ type: "keep", lang: "ar", start, end });
const dur = (...xs) => new Map(xs.map((x, i) => [`u${String(i + 1).padStart(4, "0")}`, x]));
const NEW = { cap: 1.5, guard: 0.06, minGap: 0.3, audioDuration: 60, gapBetween: 0.3, gapBeforeKeep: 0.45, gapBeforeKeepMin: 0.15, gapAfterKeep: 0.3 };
const near = (a, b, m = "") => assert.ok(Math.abs(a - b) < 1e-9, `${m} ${a} ≠ ${b}`);

console.log("pauses");
await test("the pause before the recitation: the Urdu is sped up just enough to leave the wanted silence", () => {
  const ev = [ur(1, 0, 3), keep(3.2, 6)];
  const [c] = planSchedule(ev, dur(3.0), { ...NEW, mode: "fit" });
  near(c.end, 3.2 - 0.45, "ends 0.45 s before the recitation"); assert.equal(c.status, "sped"); near(c.tempo, 3.0 / 2.75);
  const [old] = planSchedule(ev, dur(3.0), { mode: "fit", cap: 1.5, guard: 0.06, minGap: 0.12, audioDuration: 60 });
  near(old.end, 3.0, "before v0.15.0 it ended 0.2 s before the recitation"); assert.equal(old.tempo, 1);
});
await test("when the cap is reached the pause shrinks, but never below the floor: 'tight'; beyond the floor the ending is cut (reported as before)", () => {
  const ev = [ur(1, 0, 3), keep(3.2, 6)];
  const [t] = planSchedule(ev, dur(4.5), { ...NEW, mode: "fit" }); // needs ×1.64, cap 1.5 → ends at 3.0: pause 0.2
  assert.equal(t.status, "tight"); near(t.tempo, 1.5); near(t.end, 3.0); assert.ok(3.2 - t.end >= 0.15 - 1e-9);
  const [k] = planSchedule(ev, dur(5.0), { ...NEW, mode: "fit" }); // ×1.5 → 3.33 s: past the floor (3.05)
  assert.equal(k.status, "cut"); near(k.end, 3.2 - 0.15); near(k.cutSec, 5 / 1.5 - 3.05);
});
await test("the Urdu never starts sooner than the pause after the recitation (it is delayed, borrowing from what follows)", () => {
  const ev = [keep(0, 5.5), ur(1, 5.6, 9), keep(12, 14)];
  const [c] = planSchedule(ev, dur(2.0), { ...NEW, mode: "fit" });
  near(c.start, 5.5 + 0.3); near(c.end, 5.8 + 2.0); assert.equal(c.status, "ok");
  const [o] = planSchedule(ev, dur(2.0), { mode: "fit", cap: 1.5, guard: 0.06, minGap: 0.12, audioDuration: 60 });
  near(o.start, 5.6, "unchanged when the option is not given");
});
await test("between two Urdu sentences: the wanted silence is kept; a sentence that must borrow pushes the next one by that silence", () => {
  const ev = [ur(1, 0, 3), ur(2, 3.1, 6)];
  const [a, b] = planSchedule(ev, dur(3.0, 2.0), { ...NEW, mode: "fit" });
  near(a.end, 3.1 - 0.3, "ends 0.3 s before the next sentence"); near(b.start, 3.1);
  const [c, d] = planSchedule(ev, dur(6.0, 2.0), { ...NEW, mode: "fit" }); // ×1.5 → 4 s: runs into the next one
  assert.equal(c.status, "spill"); near(d.start, c.end + 0.3);
});
await test("test mode: normal speed; 'tight' is reported, 'overlap' only past the floor", () => {
  const ev = [ur(1, 0, 3), keep(3.2, 6)];
  assert.equal(planSchedule(ev, dur(2.9), { ...NEW, mode: "test" })[0].status, "tight"); // ends 0.3 s before: wanted 0.45
  assert.equal(planSchedule(ev, dur(3.2), { ...NEW, mode: "test" })[0].status, "overlap");
  assert.equal(planSchedule(ev, dur(2.5), { ...NEW, mode: "test" })[0].status, "ok");
});
await test("property: over random layouts a clip never comes closer to kept speech than the floor, never starts sooner than the pause after it, order and clips are kept", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let round = 0; round < 300; round++) {
    const ev = []; let t = 0; let n = 0;
    for (let i = 0; i < 12; i++) {
      t += rnd() * 1.5;
      const len = 0.5 + rnd() * 4;
      if (rnd() < 0.35) ev.push(keep(t, t + len)); else ev.push(ur(++n, t, t + len));
      t += len;
    }
    const urs = ev.filter((e) => e.type === "ur");
    const d = new Map(urs.map((e) => [e.ttsId, (e.end - e.start) * (0.6 + rnd() * 1.4)]));
    const plan = planSchedule(ev, d, { ...NEW, audioDuration: t + 5, mode: "fit" });
    assert.equal(plan.length, urs.length);
    plan.forEach((c, i) => {
      assert.ok(i === 0 || c.start >= plan[i - 1].end - 1e-9, `round ${round}: order`);
      for (const k of ev.filter((e) => e.type === "keep")) {
        assert.ok(c.end <= k.start - 0.15 + 1e-6 || c.start >= k.end + 0.3 - 1e-6 || c.end <= c.start + 1e-9, `round ${round}: clip ${c.start.toFixed(2)}–${c.end.toFixed(2)} too close to kept ${k.start.toFixed(2)}–${k.end.toFixed(2)}`);
      }
    });
  }
});
await test("the defaults: 0.3 s between sentences · 0.45 s before the recitation (floor 0.15) · 0.3 s after it; the old minGapSec is gone; settings version 4", () => {
  const d = config.defaults;
  assert.deepEqual([d.pauseBetweenSec, d.pauseBeforeRecitationSec, d.pauseBeforeRecitationMinSec, d.pauseAfterRecitationSec], [0.3, 0.45, 0.15, 0.3]);
  assert.equal("minGapSec" in d, false); assert.equal(SETTINGS_VERSION, 6);
  const m = migrateSettings({ settingsVersion: 3, minGapSec: 0.12, tempoCap: 1.5 });
  assert.equal(m.settings.minGapSec, undefined); assert.equal(m.settings.settingsVersion, 6); assert.equal(m.changed, true);
});
await test("the timing report counts the 'tight' ones and says what to do", () => {
  const ev = [ur(1, 0, 3), keep(3.2, 6)];
  const a = analyzeTiming({ events: ev, urDur: dur(4.5), ...NEW });
  assert.equal(a.summary.fitTight, 1);
  assert.match(formatReport(a), /1 of them end closer to the Arabic recitation than the pause set in Settings/);
  assert.ok(!/closer to the Arabic recitation/.test(formatReport(analyzeTiming({ events: ev, urDur: dur(2.0), ...NEW }))));
});

console.log("languages (error rate ≤ 10 %)");
const L = await import("../src/pipeline/languages.js");
await test("every language offered for dubbing has a measured error of at most 10 % — Arabic is the one deliberate exception (v1.6.0: also to dub, for lectures), and it is labelled as such", () => {
  assert.equal(L.LISTED_MAX_ERROR, 10);
  assert.equal(L.LANGUAGES.length, 19);
  for (const l of L.LANGUAGES) assert.ok(L.languageError(l.code).wer <= 10 || L.DUB_EXCEPTIONS.has(l.code), `${l.code} ${L.languageError(l.code).wer}`);
  assert.ok(L.LANGUAGES.some((l) => l.code === "en"));
  assert.equal(L.isListed("ar"), true, "Arabic (16 %) can be chosen as the language to dub: the deliberate exception of v1.6.0");
  assert.equal(L.isIgnorable("ar"), true, "but it can be the ignored one: ignored speech is never translated");
  assert.ok(L.IGNORE_LANGUAGES.length > L.LANGUAGES.length);
  for (const l of L.IGNORE_LANGUAGES) assert.ok(L.isIgnorable(l.code), l.code);
  assert.match(L.accuracyLabel("ar", { ignore: true }), /letters differ/);
  assert.equal(L.isListed("ur"), false, "Urdu is the target, not a source to dub (22.6 % in Whisper)");
});
await test("checkPair refuses a source language above the limit and a pair that names the same language twice", () => {
  assert.equal(L.checkPair("en", "ar"), null);
  assert.equal(L.checkPair("en", "off"), null);
  assert.match(L.checkPair("hi", "en"), /Hindi is not offered: its speech-recognition error is above 10%/); assert.equal(L.checkPair("ar", "en"), null, "Arabic may be dubbed (v1.6.0)");
  assert.match(L.checkPair("en", "en"), /must be different/);
  assert.equal(L.checkPair("en", "hi"), null);
  assert.match(L.checkPair("ur", "ar"), /Urdu is the target language/);
});

console.log("Seed-VC installation");
const SV = await import("../src/pipeline/seedVcSetup.js");
await test("filterRequirements: only resemblyzer goes; comments, options and every other package (even with extras / markers) stay", () => {
  const text = ["--extra-index-url https://download.pytorch.org/whl/cu121", "# evaluation", "torch==2.4.0", "resemblyzer", "Resemblyzer>=0.1 ; python_version>'3'", "resemblyzer[x]==0.1.4", "munch==4.0.0", "", "resemblyzer-extra"].join("\n");
  const out = SV.filterRequirements(text).split("\n");
  assert.deepEqual(out, ["--extra-index-url https://download.pytorch.org/whl/cu121", "# evaluation", "torch==2.4.0", "munch==4.0.0", "", "resemblyzer-extra"]);
  assert.equal(SV.filterRequirements("a\r\nresemblyzer\r\nb"), "a\nb");
  assert.deepEqual(SV.SEEDVC_SKIP_PACKAGES, ["resemblyzer"]);
});
await test("applyPrepare writes requirements-awasil.txt next to the project's file and never touches the original", () => {
  const dir = fs.mkdtempSync(path.join(tmp, "sv-"));
  fs.writeFileSync(path.join(dir, "requirements.txt"), "torch==2.4.0\nresemblyzer\nmunch==4.0.0\n");
  const [c] = SV.setupCommands({ dir, have: true, python: { cmd: "python", args: [] } });
  assert.deepEqual(c.args.slice(-2), ["-r", "requirements-awasil.txt"]);
  assert.equal(SV.applyPrepare(c), 1);
  assert.equal(fs.readFileSync(path.join(dir, "requirements-awasil.txt"), "utf8"), "torch==2.4.0\nmunch==4.0.0\n");
  assert.equal(fs.readFileSync(path.join(dir, "requirements.txt"), "utf8"), "torch==2.4.0\nresemblyzer\nmunch==4.0.0\n");
  assert.equal(SV.applyPrepare({ cmd: "x", args: [], cwd: dir }), 0, "a command without `prepare` does nothing");
  assert.throws(() => SV.applyPrepare({ ...c, cwd: path.join(dir, "nope") }), /ENOENT/);
  assert.match(SV.commandText(c), /Get-Content requirements\.txt.*notmatch '\^\\s\*resemblyzer'.*Set-Content requirements-awasil\.txt; .*pip install -r requirements-awasil\.txt/);
});

console.log("Video editing (menu 4)");
const { listDubbedVideos } = await import("../src/captions/dubbed.js");
await test("the videos of steps 1–3: every dub a job holds (named after what was done), lip-synced first; preview.mp4 and broken job folders are skipped", () => {
  const jobs = [{ id: "A" }, { id: "B" }, { id: "C" }];
  const files = { A: ["dub_ur_local_std.mp4", "dub_ur_local_seedvc_natgeo_slowed.mp4", "dub_ur_local_std_lipsync.mp4", "preview.mp4", "dub_ur_local_std.mp3"], C: ["dub_fit.mp4"] };
  const list = listDubbedVideos({ jobs, readdir: (d) => { const id = d.split("/")[2]; if (!files[id]) throw new Error("none"); return files[id]; }, pathOf: (j, d, f) => `/j/${j.id}/${d}${f ? "/" + f : ""}` });
  assert.deepEqual(list.map((v) => v.path), ["/j/A/output/dub_ur_local_std_lipsync.mp4", "/j/A/output/dub_ur_local_seedvc_natgeo_slowed.mp4", "/j/A/output/dub_ur_local_std.mp4", "/j/C/output/dub_fit.mp4"]);
  assert.deepEqual(list.map((v) => v.base), ["A_dub_ur_local_std_lipsync", "A_dub_ur_local_seedvc_natgeo_slowed", "A_dub_ur_local_std", "C_dub_fit"]);
  assert.match(list[0].label, /^A\s+—\s+Urdu dub · local Urdu model · standard style · lip-sync$/);
  assert.match(list[1].label, /voice copied with Seed-VC · National Geographic style · picture slowed/);
  assert.match(list[3].label, /^C\s+—\s+Urdu dub$/);
  assert.equal(list.every((v) => v.jobId), true);
  assert.deepEqual(listDubbedVideos({ jobs: [] }), []);
});

console.log(`\n${passed} tests passed`);
