// v0.12.0 — (1) the AI prompt and the reply reader, tested on the REAL broken reply an AI produced for the maintainer
//          (2) the job folder: everything the maintainer never touches lives in Jobs/<id>/operations/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v0_12-"));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
const { parseTranslation, renderRequest, buildScript, INSTRUCTIONS } = await import("../src/pipeline/promptBuilder.js");
const jobs = await import("../src/jobs.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exit(1); } }
const ids = (n) => Array.from({ length: n }, (_, i) => ({ id: `L${String(i + 1).padStart(3, "0")}` }));

// The real reply: ONE long line; markdown-escaped tags \[L002]; the first "[" missing (L001]); the whole translation twice — first with no spaces at all, then correctly spaced.
const SPACED = String.raw`L001] آئیے ایک مثال سے آغاز کرتے ہیں تاکہ سمجھ سکیں کہ کہاں رکنا اور کہاں سے شروع کرنا کتنا اہم ہے۔ \[L002] اگر میں یہ عبارت پڑھوں اور رک جاؤں \[L003] بالکل اس جگہ پر۔ \[L004] اگر میں کہوں \[L005] جس جگہ میں رکا، یا جہاں رکنے کا انتخاب کیا، وہ رکنے کی صحیح جگہ نہیں تھی۔ میں نے معنی بدل دیے۔ میں نے کہا: نماز کے قریب نہ جاؤ۔ \[L006] کیا یہ ممکن ہے؟ کیا آیت کا مطلب واقعی یہی ہے؟ یقیناً نہیں۔`;
const NOSPACE = SPACED.replace(/ (?!\\\[L)/g, "").replace(/ \\\[/g, "\\[");
const REAL = NOSPACE + SPACED;

console.log("the reply reader");
await test("the REAL broken reply (one line, \\[L002], lost '[', twice, first copy with no spaces) gives six good lines with normal spacing", () => {
  assert.ok(!/ /.test(NOSPACE.replace(/\\\[L\d+\]/g, "")), "the test data's first copy really has no spaces");
  const r = parseTranslation(REAL, ids(6));
  assert.deepEqual(r.errors, []);
  assert.equal(r.byId.size, 6);
  assert.equal(r.byId.get("L001"), "آئیے ایک مثال سے آغاز کرتے ہیں تاکہ سمجھ سکیں کہ کہاں رکنا اور کہاں سے شروع کرنا کتنا اہم ہے۔");
  assert.equal(r.byId.get("L003"), "بالکل اس جگہ پر۔");
  assert.ok(r.byId.get("L005").includes("نماز کے قریب نہ جاؤ"), "the sentence that contains a colon and a second sentence stays whole in L005");
  for (const [, t] of r.byId) assert.ok(!t.includes("\\") && !t.includes("[") && !t.includes("]"), t);
  assert.ok(r.warnings.some((w) => /L001: appeared 2 times/.test(w)), "the maintainer is told that the reply held the lines twice");
});
await test("only the no-space copy → an error that says what to ask the AI (never silently accepted)", () => {
  const r = parseTranslation(NOSPACE, ids(6));
  assert.ok(r.errors.length >= 1 && r.errors.every((e) => /joined together with no spaces/.test(e)), r.errors.join("\n"));
});
await test("a short line of one or two words is not mistaken for 'no spaces'", () => {
  const r = parseTranslation("[L001] شراب کی؟\n[L002] جی ہاں۔", ids(2));
  assert.deepEqual(r.errors, []);
});
await test("older tolerated shapes still work: **[L001]**, (L002), L003:, a continuation line, a code block, the placeholder", () => {
  const r = parseTranslation("past here\n```\n**[L001]** پہلی بات ہے۔\n(L002) دوسری بات یہ ہے کہ ہم\nآگے بڑھیں گے۔\nL003: تیسری۔\n```", ids(3));
  assert.deepEqual(r.errors, []);
  assert.equal(r.byId.get("L002"), "دوسری بات یہ ہے کہ ہم آگے بڑھیں گے۔");
  assert.equal(r.byId.get("L003"), "تیسری۔");
});
await test("a missing line is still reported, and a reply with the tags on separate lines is unchanged", () => {
  const r = parseTranslation("[L001] پہلی بات ہے۔\n[L003] تیسری بات ہے۔", ids(3));
  assert.deepEqual(r.errors, ["L002: missing from the reply."]);
});

console.log("the AI prompt");
await test("the prompt forbids exactly what went wrong, and says how many lines to give and where to stop", () => {
  const req = renderRequest(buildScript([
    { id: "u1", lang: "en", start: 0, end: 1, text: "Hello." },
    { id: "u2", lang: "ar", start: 1, end: 2, text: "" },
    { id: "u3", lang: "en", start: 2, end: 3, text: "Bye." },
  ]));
  const head = req.split("=== SCRIPT ===")[0];
  assert.match(head, /Write the answer ONCE/);
  assert.match(head, /OWN new line/);
  assert.match(head, /No backslashes/);
  assert.match(head, /space between EVERY pair of words/);
  assert.match(head, /exactly 2 lines: from \[L001\] to \[L002\]/);
  assert.match(head, /the last one starting with \[L002\], and nothing after it/);
  assert.ok(!/past here|translation_ur/i.test(head), "the prompt still never mentions the reply file");
  assert.ok(INSTRUCTIONS.length < 6000, "still short enough for any chat window");
});
await test("each part of a multi-part request states ITS OWN count", () => {
  const items = buildScript(Array.from({ length: 5 }, (_, i) => ({ id: `u${i}`, lang: "en", start: i * 2, end: i * 2 + 1, text: `Sentence ${i}.` })));
  const part = renderRequest(items.slice(2), { partIndex: 2, partCount: 2 });
  assert.match(part, /exactly 3 lines: from \[L003\] to \[L005\]/);
});

console.log("the job folder");
const TOP_OK = new Set(["review.txt", "translation_request.txt", "translation_ur.txt", "translation_ur.prev.txt", "output", "tts", "operations"]); // v1.0.0: lipsync/ went inside operations/ (tts/ stays at the top)
await test("a new job: job.json and work/ are inside operations/; jobPath sends every internal name there and every other name to the top", () => {
  const job = jobs.createJob("/x/My Lesson.mp4");
  const d = jobs.jobDir(job);
  assert.ok(fs.existsSync(path.join(d, "operations", "job.json")) && fs.existsSync(path.join(d, "operations", "work")));
  assert.ok(!fs.existsSync(path.join(d, "job.json")) && !fs.existsSync(path.join(d, "work")));
  for (const n of ["job.json", "original_audio.wav", "units.raw.json", "units.json", "lines.json", "timeline.json", "plan_fit.json", "lipsync"]) assert.equal(jobs.jobPath(job, n), path.join(d, "operations", n));
  assert.equal(jobs.jobPath(job, "tts", "u0001.mp3"), path.join(d, "tts", "u0001.mp3"), "tts/ stays at the top: the person works in it");
  assert.equal(jobs.jobPath(job, "work", "a", "b.wav"), path.join(d, "operations", "work", "a", "b.wav"));
  for (const n of ["review.txt", "translation_request.txt", "translation_ur.txt", "output"]) assert.equal(jobs.jobPath(job, n), path.join(d, n));
  assert.equal(jobs.jobPath(job, ""), path.join(d, ""), "the empty name is the job folder itself");
  jobs.writeJson(job, "timeline.json", [1]);
  assert.deepEqual(jobs.readJson(job, "timeline.json"), [1]);
  assert.ok(fs.existsSync(path.join(d, "operations", "timeline.json")));
  assert.deepEqual(jobs.listJobs().map((j) => j.id), [job.id]);
});
await test("a job made by an older version is tidied: internal files move, user files stay, nothing is overwritten, nothing is lost", () => {
  const d = path.join(process.env.JOBS_DIR, "2026-11-01_old");
  fs.mkdirSync(path.join(d, "work", "chunks"), { recursive: true });
  fs.mkdirSync(path.join(d, "output"), { recursive: true });
  fs.mkdirSync(path.join(d, "operations"), { recursive: true });
  fs.writeFileSync(path.join(d, "job.json"), JSON.stringify({ id: "2026-11-01_old", status: "dubbed", createdAt: "2026-11-01" }));
  for (const f of ["original_audio.wav", "lines.json", "timeline.json", "plan_fit.json", "units.json", "units.raw.json", "review.txt", "translation_ur.txt"]) fs.writeFileSync(path.join(d, f), f);
  fs.writeFileSync(path.join(d, "work", "chunks", "c1.wav"), "chunk");
  fs.writeFileSync(path.join(d, "output", "dub_fit.mp3"), "final");
  fs.writeFileSync(path.join(d, "operations", "units.json"), "ALREADY THERE"); // must not be replaced
  assert.equal(jobs.tidyAllJobs(), 1);
  const top = new Set(fs.readdirSync(d));
  for (const n of top) assert.ok(TOP_OK.has(n) || n === "units.json", `unexpected at the top: ${n}`);
  assert.equal(fs.readFileSync(path.join(d, "operations", "units.json"), "utf8"), "ALREADY THERE");
  assert.equal(fs.readFileSync(path.join(d, "units.json"), "utf8"), "units.json", "the older copy was left where it was, not deleted");
  assert.equal(fs.readFileSync(path.join(d, "operations", "work", "chunks", "c1.wav"), "utf8"), "chunk");
  assert.equal(fs.readFileSync(path.join(d, "review.txt"), "utf8"), "review.txt");
  assert.equal(fs.readFileSync(path.join(d, "output", "dub_fit.mp3"), "utf8"), "final");
  assert.equal(jobs.tidyAllJobs(), 0, "a second run changes nothing");
  const old = jobs.listJobs().find((j) => j.id === "2026-11-01_old");
  assert.equal(old.status, "dubbed");
  jobs.saveJob(old); // saves into operations/, no second job.json at the top
  assert.ok(!fs.existsSync(path.join(d, "job.json")) && fs.existsSync(path.join(d, "operations", "job.json")));
});
await test("an untidied old job (a file that could not be moved) is still found at its old place", () => {
  const d = path.join(process.env.JOBS_DIR, "2026-11-02_locked");
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "job.json"), JSON.stringify({ id: "2026-11-02_locked", status: "created", createdAt: "2026-11-02" }));
  fs.writeFileSync(path.join(d, "lines.json"), "[]");
  const job = jobs.loadJob("2026-11-02_locked");
  assert.equal(jobs.jobPath(job, "lines.json"), path.join(d, "lines.json"));
  assert.equal(jobs.jobPath(job, "timeline.json"), path.join(d, "operations", "timeline.json"), "a file that does not exist yet goes to operations/");
});

console.log(`\n${passed} tests passed`);
