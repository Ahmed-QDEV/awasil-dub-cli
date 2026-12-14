// v0.11.0 (v0.15.0: now reached from STEP 4 "Video editing" → part 4, with the video chosen from the finished dubs): the AUTOMATIC lip-sync route through the real menus with a FAKE HeyGen (mocked fetch): key → modes → estimate → consent "No" sends NOTHING →
// again, consent "Yes" → ONE clip first → the rest → dub_fit_lipsync.mp4. Real ffmpeg; no network.
// Fully automatic path through the real menus: step 1 → 2 (human) → 3 with API translation → 4 with API voice.
// fetch is mocked: Claude "translates", ElevenLabs "speaks" (a real mp3 made by ffmpeg).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokeapi-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
for (const d of ["themes", "fonts"]) fs.cpSync(path.join(root, d), path.join(proj, d), { recursive: true }); // v0.15.0: Video editing reads its caption themes and fonts from the project folder
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);

const audioSrc = path.join(tmp, "lesson_audio.wav");
ff(["-f", "lavfi", "-i", "sine=f=300:d=3", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=880:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=1", "-f", "lavfi", "-i", "sine=f=300:d=2",
  "-filter_complex", "[0]aformat=channel_layouts=stereo,aresample=48000[a];[2]aformat=channel_layouts=stereo,aresample=48000[c];[4]aformat=channel_layouts=stereo,aresample=48000[e];[a][1][c][3][e]concat=n=5:v=0:a=1[o]", "-map", "[o]", audioSrc]);
const source = path.join(tmp, "lesson.mp4"); // a real video: the last question must be asked
ff(["-f", "lavfi", "-i", "color=c=gray:s=320x240:r=25:d=9", "-i", audioSrc, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", source]);
const speech = path.join(tmp, "speech.mp3");
ff(["-f", "lavfi", "-i", "sine=f=200:d=2", "-af", "volume=0.3", "-c:a", "libmp3lame", speech]);
const speechBytes = fs.readFileSync(speech);

process.env.WHISPER_BIN = path.join(here, "fake-whisper.js");
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
process.env.ANTHROPIC_API_KEY = "test-claude-key-123";
process.env.ELEVENLABS_API_KEY = "test-eleven-key-123";
delete process.env.HEYGEN_API_KEY; delete process.env.SYNC_API_KEY;
process.env.DUB_RETRY_DELAY_MS = "1";

const HK = "test-heygen-key-123456";
const hits = [];
const hg = { assets: {}, jobs: {}, n: 1 };
const HG = "https://api.heygen.com";
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  hits.push({ url: u, method: init.method || "GET", headers: init.headers || {} });
  const j = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { "content-type": "application/json" } });
  if (u.startsWith("https://api.anthropic.com")) {
    const user = JSON.parse(init.body).messages[0].content;
    const out = [...user.split("=== SCRIPT ===")[1].matchAll(/^\[(L\d+)\] (.*)$/gm)].map((m) => `[${m[1]}] یہ ترجمہ ہے۔`);
    return Response.json({ content: [{ type: "text", text: out.join("\n") }], stop_reason: "end_turn" });
  }
  if (u.startsWith("https://api.elevenlabs.io")) return new Response(speechBytes, { status: 200, headers: { "content-type": "audio/mpeg" } });
  if (u.startsWith("https://files.heygen.test/")) {
    if (init.headers && (init.headers["X-Api-Key"] || init.headers["x-api-key"])) return new Response("key leaked", { status: 400 });
    return new Response(hg.assets[u.split("/").pop().replace(".mp4", "")].buf);
  }
  if (u.startsWith(HG)) {
    if (init.headers["X-Api-Key"] !== HK) return j({ error: { message: "bad key" } }, 401);
    if (u.endsWith("/v3/assets")) {
      const f = init.body.get("file");
      const id = `a${hg.n++}`;
      hg.assets[id] = { name: f.name, buf: Buffer.from(await f.arrayBuffer()) };
      return j({ data: { asset_id: id } });
    }
    if (u.endsWith("/v3/lipsyncs") && init.method === "POST") {
      const b = JSON.parse(init.body);
      const id = `ls${hg.n++}`;
      hg.jobs[id] = { video: b.video.asset_id, mode: b.mode, polls: 0 };
      return j({ data: { lipsync_id: id } });
    }
    const g = u.match(/\/v3\/lipsyncs\/([^/]+)$/);
    if (g) {
      const job = hg.jobs[g[1]];
      job.polls++;
      return j({ data: job.polls < 2 ? { status: "running" } : { status: "completed", video_url: `https://files.heygen.test/${job.video}.mp4` } });
    }
  }
  throw new Error(`unexpected request ${u}`);
};
const heygenCalls = () => hits.filter((h) => h.url.startsWith(HG));

globalThis.__LOG = [];
const jobsDir = process.env.JOBS_DIR;
const theJob = () => fs.readdirSync(jobsDir)[0];
const J = (...p) => path.join(jobsDir, theJob(), ...p);
const dubOut = (ext, lipsync = false) => { // v1.0.0 (update): the dub files are named after the choices (dub_ur_<source>_<style>…); find the newest one
  let list = []; try { list = fs.readdirSync(J("output")); } catch { /* no output folder yet */ }
  const hit = list.filter((f) => f.startsWith("dub_ur_") && f.endsWith("." + ext) && f.includes("_lipsync") === lipsync).sort()[0];
  return J("output", hit || `(no dub .${ext})`);
};
fs.writeFileSync(process.env.DUB_SETTINGS_PATH, JSON.stringify({ lipsyncMergeGapSec: 0, lipsyncPadSec: 0, videoSlow: false })); // two Urdu stretches → two clips
// v0.15.0: lip-sync is an option of STEP 4 "Video editing" → part 4 (export). Menu 4 → start → the finished dub from the Jobs list (so the lip-sync flow is NOT asked
// "which video") → language → parts 2 and 3 untouched → part 4 → lip-sync. The captions part runs in test mode (dryRun): no Whisper, no export.
const enterLipSync = () => [
  { match: /What do you want to do/, value: "4" },
  { match: /Video editing — what do you want to do/, value: "start" },
  { match: /Pick the video to edit/, value: "dub:0" },
  { match: /What language is spoken/, value: "ur" },
  { match: /use its own translated text/, value: true }, // v1.0.0: the captions come from the tool's own text, no Whisper
  { match: /What would you like to do\?/, value: "next" },
  { match: /What would you like to change/, value: "next" },
  { match: /What do you want to export/, value: "lipsync" },
];
// back out of the captions project (part 4 → 3 → 2 → 1 → cancel at the video question) and out of the Video editing menu; `check` runs on the way
const leaveCaptions = (check) => [
  { match: /What do you want to export/, value: () => { check?.(); return "back"; } },
  { match: /What would you like to change/, value: "back" },
  { match: /What would you like to do\?/, value: "back" },
  { match: /Pick the video to edit/, value: "cancel" },
  { match: /Video editing — what do you want to do/, value: "exit" },
];
globalThis.__ANSWERS = [
  { match: /What do you want to do/, value: "1" },
  { match: /Video or audio path/, value: source },
  { match: /Clean the recording/, value: "off" },
  { match: /Match tone and room/, value: "yes" },
  { match: /Dubbing style/, value: "standard" },
  { match: /Preview first/, value: "no" },
  { match: /What do you want to do/, value: "2" },
  { match: /Open it now/, value: false },
  { match: /Press Enter when you have saved/, value: "" },
  { match: /Translate automatically with an API/, value: "claude" },
  { match: /Continue to step 3/, value: true },
  { match: /audio come from/, value: "api" },
  // v1.2.3: with ONE video there is no "Which video?" question, and an API voice chosen at the provider is not asked "Copy the speaker's voice?" again
  { match: /Voice provider/, value: "elevenlabs" },
  { match: /ElevenLabs voice: how to choose/, value: "keep" },
  { match: /Try only the FIRST piece first/, value: false },
  { match: /^Go\?/, value: true },
  { match: /Result: video or audio/, value: "video" },
  // ---- step 4, first visit: everything up to the consent, then "No"
  ...enterLipSync(),
  { match: /Lip-sync — which way/, value: "api" },
  { match: /Which lip-sync service/, value: "heygen" },
  { match: /Paste your .* API key/, value: HK },
  { match: /Modes \/ models/, value: "speed" },
  { match: /Send them to .* now/, value: false },
  // ---- nothing may have left the computer
  ...leaveCaptions(() => {
      assert.equal(heygenCalls().length, 0, "answering No sent NOTHING to HeyGen: " + JSON.stringify(heygenCalls().map((h) => h.url)));
      assert.ok(fs.existsSync(J("operations", "lipsync", "segments.json")), "the clips were cut locally");
      assert.ok(!fs.existsSync(J("operations", "lipsync", "_jobs.json")));
  }),
  // ---- Wav2Lip (v1.2.0): not installed → the tool says what is missing and offers the install; "Not now" changes nothing on the computer
  ...enterLipSync(),
  { match: /Lip-sync — which way/, value: "local" },
  { match: /^Wav2Lip$/, value: "skip" },
  ...leaveCaptions(() => { assert.ok(!fs.existsSync(path.join(proj, "models", "wav2lip")), "declining the Wav2Lip install must download nothing"); }),
  ...enterLipSync(),
  { match: /Lip-sync — which way/, value: "api" },
  { match: /Which lip-sync service/, value: "heygen" }, // the key is now saved: no key question
  { match: /Modes \/ models/, value: "speed" },
  { match: /Send them to .* now/, value: true },
  { match: /Try only the FIRST clip first/, value: true },
  { match: /Send the remaining clips/, value: () => {
      const made = fs.readdirSync(J("operations", "lipsync", "done"));
      assert.deepEqual(made, ["seg_001.mp4"], "ONE clip before the user is asked about the rest");
      assert.equal(heygenCalls().filter((h) => h.url.endsWith("/v3/lipsyncs") && h.method === "POST").length, 1);
      return true;
  } },
  { match: /Put the lip-synced clips back/, value: true },
  ...leaveCaptions(),
  // ---- v1.2.3: the video is already lip-synced → the tool ASKS whether to do it again (it no longer says "nothing to do"). "No" keeps everything.
  ...enterLipSync(),
  { match: /Lip-sync — which way/, value: "api" },
  { match: /Do the lip-sync of this video again from the start\? .*_lipsync \(2\)\.mp4/, value: false },
  ...leaveCaptions(() => { assert.equal(heygenCalls().filter((h) => h.url.endsWith("/v3/lipsyncs") && h.method === "POST").length, 2, "No → nothing was sent again"); }),
  // ---- "Yes" → a NEW run: the first results are kept aside, the new video is "… (2).mp4", the first video is untouched
  ...enterLipSync(),
  { match: /Lip-sync — which way/, value: "api" },
  { match: /Do the lip-sync of this video again from the start\?/, value: true },
  { match: /Which lip-sync service/, value: "heygen" },
  { match: /Modes \/ models/, value: "speed" },
  { match: /Send them to .* now/, value: true },
  { match: /Try only the FIRST clip first/, value: false },
  { match: /Put the lip-synced clips back/, value: true },
  ...leaveCaptions(),
  { match: /What do you want to do/, value: "q" },
];
const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
const realLog = console.log;
const captured = [];
console.log = (...a) => { captured.push(a.join(" ")); };
try { await main({ captions: { deps: { dryRun: true, retryDelayMs: 0, root: proj } } }); } finally { console.log = realLog; }

if (globalThis.__ANSWERS.length) console.error(captured.join("\n").slice(-2500));
assert.equal(globalThis.__ANSWERS.length, 0, `unused answers: ${globalThis.__ANSWERS.map((a) => a.match)}`);
const creates = heygenCalls().filter((h) => h.url.endsWith("/v3/lipsyncs") && h.method === "POST");
assert.equal(creates.length, 4, "one clip per Urdu stretch, each created once per run (2 runs)");
const doneFiles = fs.readdirSync(J("operations", "lipsync", "done")).sort();
assert.deepEqual(doneFiles, ["seg_001.mp4", "seg_002.mp4"], "the second run's results");
assert.deepEqual(fs.readdirSync(J("operations", "lipsync", "done (1)")).sort(), ["seg_001.mp4", "seg_002.mp4"], "the first run's results were kept, not deleted");
assert.ok(fs.existsSync(J("operations", "lipsync", "_jobs (1).json")) && fs.existsSync(J("operations", "lipsync", "_jobs.json")), "the first run's job list was kept aside");
assert.ok(fs.existsSync(dubOut("mp4", true)), "the lip-synced video was put together");
assert.ok(fs.existsSync(dubOut("mp4", true).replace(/_lipsync\.mp4$/, "_lipsync (2).mp4")), "the second run is saved as '… (2).mp4' and the first video is untouched");
assert.match(captured.join("\n"), /Kept: dub_\S+_lipsync\.mp4 in output\/ — nothing was changed\./);
assert.ok(!/Nothing to do/.test(captured.join("\n")), "the tool never says 'nothing to do' — it asks");
const { probeDuration } = await import(pathToFileURL(path.join(proj, "src", "utils", "ffmpeg.js")).href);
assert.ok(Math.abs((await probeDuration(dubOut("mp4", true))) - 9) < 0.2, "the video keeps its length");
assert.ok(heygenCalls().every((h) => h.headers["X-Api-Key"] === HK), "the key went only to HeyGen's API address");
assert.ok(hits.filter((h) => h.url.startsWith("https://files.heygen.test/")).every((h) => !h.headers["X-Api-Key"]), "no key to the result address");
const all = captured.join("\n") + JSON.stringify(JSON.parse(fs.readFileSync(path.join(tmp, "settings.json"), "utf8"))) + fs.readFileSync(J("operations", "lipsync", "_jobs.json"), "utf8");
assert.ok(!all.includes(HK), "the key is shown nowhere and not in settings or the job list");
assert.match(captured.join("\n"), /faces/);
assert.match(captured.join("\n"), /Rough estimate/);
// v1.2.3: every operation ends with ONE summary line (✔/⚠ + what happened + what next); the lip-synced video's line is the very last line of that operation
assert.match(captured.join("\n"), /✔ .*lip-sync finished: all 2 clips done/);
assert.match(captured.join("\n"), /✔ .*_lipsync\.mp4 is ready — all 2 clips lip-synced/);
assert.match(captured.join("\n"), /✔ .*_lipsync \(2\)\.mp4 is ready — all 2 clips lip-synced/);
assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "settings.json"), "utf8")).lipsyncProvider, "heygen");
console.log("smoke-lipsync test passed — key → modes → estimate → consent No sends nothing → Yes → ONE clip first → the rest → dub_fit_lipsync.mp4");
