// v0.11.0 batch C — automatic lip-sync through a service's API. NO real service is contacted: fetch is replaced by a small state machine that behaves like the
// documented Sync Labs API (models list, estimate, multipart send with an Idempotency-Key, polling PENDING → PROCESSING → COMPLETED, signed result address).
//   lipsyncProviders.js (request shapes) · lipsyncRun.js (state machine, resume, failures, stops) · lipsync.js maxLen (no clip longer than the limit)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

process.env.DUB_RETRY_DELAY_MS = "1";
process.env.DUB_SETTINGS_PATH = path.join(os.tmpdir(), "dub-v0_11-settings-unused.json");
const { LIPSYNC_PROVIDERS, mapSyncStatus, mapHeygenStatus, apiLipsyncProviders, SYNC_FALLBACK_MODELS, HEYGEN_RATES, HEYGEN_MODES } = await import("../src/api/lipsyncProviders.js");
const { runLipsyncApi, readJobs, pendingSegments, describeUpload, jobsPath } = await import("../src/api/lipsyncRun.js");
const { planSegments } = await import("../src/pipeline/lipsync.js");
const { probeDuration } = await import("../src/utils/ffmpeg.js");
const S = LIPSYNC_PROVIDERS.syncso;
const H = LIPSYNC_PROVIDERS.heygen;

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }
const ff = (a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const KEY = "sync-test-key-123456";
const settings = { lipsyncBaseUrl: "https://api.sync.so", lipsyncMaxWaitMin: 30 };
const noSleep = async () => {};

// ---- a folder of exported clips: 3 clips of 2 s
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-v0_11-"));
function makeDir(name, n = 3, durs = []) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, "done"), { recursive: true });
  const segments = [];
  for (let i = 1; i <= n; i++) {
    const stem = `seg_${String(i).padStart(3, "0")}`;
    const d = durs[i - 1] ?? 2;
    ff(["-f", "lavfi", "-i", `color=c=blue:s=160x120:r=25:d=${d}`, "-f", "lavfi", "-i", `sine=f=${300 + i * 40}:d=${d}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path.join(dir, `${stem}.mp4`)]);
    ff(["-f", "lavfi", "-i", `sine=f=${300 + i * 40}:d=${d}`, "-c:a", "libmp3lame", path.join(dir, `${stem}_audio.mp3`)]);
    segments.push({ n: i, start: i * 10, end: i * 10 + d, clips: [`u${i}`], file: `${stem}.mp4`, audio: `${stem}_audio.mp3`, duration: d });
  }
  return { dir, manifest: { source: "v.mp4", width: 160, height: 120, fps: 25, segments } };
}
// the "lip-synced" result a service returns: a real mp4 of the given length
const resultMp4 = path.join(tmp, "result2s.mp4");
ff(["-f", "lavfi", "-i", "color=c=red:s=160x120:r=25:d=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", resultMp4]);
const result5s = path.join(tmp, "result5s.mp4");
ff(["-f", "lavfi", "-i", "color=c=red:s=160x120:r=25:d=5", "-pix_fmt", "yuv420p", "-c:v", "libx264", result5s]);

// ---- the fake service
let calls;
let svc;
function resetSvc(over = {}) {
  calls = [];
  svc = { gens: {}, nextId: 1, polls: 2, failIds: new Set(), noopIds: new Set(), submitStatus: null, key: KEY, models: [{ id: "m1", name: "lipsync-2", type: "lipsync", version: "2" }, { id: "m2", name: "sync-3", type: "lipsync", version: "3" }], resultFile: resultMp4, ...over };
}
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const h = init.headers || {};
  calls.push({ url: u, method: init.method || "GET", headers: h, body: init.body });
  const j = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (u.startsWith("https://cdn.test/")) {
    if (h["x-api-key"]) return new Response("the key must not be sent here", { status: 400 });
    return new Response(fs.readFileSync(svc.resultFile));
  }
  if (h["x-api-key"] !== svc.key) return j({ error: `bad key ${h["x-api-key"]}` }, 401);
  if (u.endsWith("/v2/models")) return j(svc.models);
  if (u.endsWith("/v2/generations/estimate")) {
    const b = JSON.parse(init.body);
    if (b.duration > 1000) return j({ error: "cost_estimate_unavailable" }, 422);
    return j({ estimatedGenerationCost: b.duration * 0.1, estimatedCredits: null, durationCheck: { allowed: b.duration <= 60, limit: 60, requiredPlanType: "scale" } });
  }
  if (u.endsWith("/v2/generate") && init.method === "POST") {
    if (svc.submitStatus) return j({ error: `refused with ${h["x-api-key"]}` }, svc.submitStatus);
    const fd = init.body;
    assert.ok(fd instanceof FormData, "multipart body");
    const id = `g${svc.nextId++}`;
    svc.gens[id] = { n: 0, model: fd.get("model"), video: fd.get("video").name, audio: fd.get("audio").name, idem: h["Idempotency-Key"] };
    if (svc.dupIdem) { const prev = Object.entries(svc.gens).find(([k, g]) => k !== id && g.idem === h["Idempotency-Key"]); if (prev) { delete svc.gens[id]; svc.nextId--; return new Response(JSON.stringify({ id: prev[0], status: "PENDING" }), { status: 200, headers: { "Idempotency-Replayed": "true" } }); } }
    return j({ id, status: "PENDING" }, 201);
  }
  const m = u.match(/\/v2\/generate\/([^/?]+)$/);
  if (m && (init.method || "GET") === "GET") {
    const g = svc.gens[m[1]];
    if (!g) return j({ error: "unknown" }, 404);
    g.n++;
    if (svc.failIds.has(m[1]) && g.n > 1) return j({ id: m[1], status: "FAILED", error: "no face found", errorCode: "generation_no_face" });
    if (svc.noopIds.has(m[1]) && g.n > 1) return j({ id: m[1], status: "NO_OP" });
    if (g.n <= 1) return j({ id: m[1], status: "PENDING" });
    if (g.n <= svc.polls) return j({ id: m[1], status: "PROCESSING" });
    return j({ id: m[1], status: "COMPLETED", outputUrl: `https://cdn.test/${m[1]}.mp4`, outputDuration: 2 });
  }
  return j({ error: "no route " + u }, 404);
};

console.log("providers");
await test("the registry: Sync Labs and HeyGen have an API route; ElevenLabs does not (and says what to do by hand)", () => {
  assert.deepEqual(apiLipsyncProviders().map(([k]) => k).sort(), ["heygen", "syncso"]);
  const e = LIPSYNC_PROVIDERS.elevenlabs;
  assert.equal(e.api, false);
  assert.ok(e.manual.length >= 3 && e.manual.some((l) => /Pro plan/.test(l)) && e.manual.some((l) => /402/.test(l)) && e.manual.some((l) => /United States/.test(l)));
  assert.ok(SYNC_FALLBACK_MODELS.some((m) => m.name === "lipsync-2"));
});
await test("status mapping", () => {
  assert.deepEqual(["PENDING", "PROCESSING", "COMPLETED", "FAILED", "REJECTED", "NO_OP", "x"].map(mapSyncStatus), ["pending", "processing", "completed", "failed", "failed", "noop", "pending"]);
});
await test("listModels asks the service (GET /v2/models, x-api-key) and accepts a list or a wrapper object", async () => {
  resetSvc();
  const a = await S.listModels({ key: KEY, settings });
  assert.deepEqual(a.map((m) => m.name), ["lipsync-2", "sync-3"]);
  assert.equal(calls[0].url, "https://api.sync.so/v2/models");
  resetSvc({ models: { models: [{ name: "lipsync-2-pro" }] } });
  assert.deepEqual((await S.listModels({ key: KEY, settings })).map((m) => m.id), ["lipsync-2-pro"]);
});
await test("estimate: price and the plan's duration check; a 422 means 'no estimate' (not an error)", async () => {
  resetSvc();
  const e = await S.estimate({ key: KEY, settings, model: "lipsync-2", duration: 30, fps: 25 });
  assert.equal(e.usd, 3); assert.equal(e.allowed, true); assert.equal(e.limit, 60);
  assert.equal((await S.estimate({ key: KEY, settings, model: "lipsync-2", duration: 90 })).allowed, false);
  assert.equal(await S.estimate({ key: KEY, settings, model: "lipsync-2", duration: 5000 }), null);
  const body = JSON.parse(calls[0].body);
  assert.deepEqual(body, { model: "lipsync-2", duration: 30, fps: 25 });
});
await test("submit: multipart with the video file, the audio file and the model; the Idempotency-Key is stable per content", async () => {
  resetSvc();
  const { dir, manifest } = makeDir("shape", 2);
  const s1 = manifest.segments[0], s2 = manifest.segments[1];
  const a = await S.submit({ key: KEY, settings, model: "sync-3", videoFile: path.join(dir, s1.file), audioFile: path.join(dir, s1.audio) });
  const b = await S.submit({ key: KEY, settings, model: "sync-3", videoFile: path.join(dir, s1.file), audioFile: path.join(dir, s1.audio) });
  const c = await S.submit({ key: KEY, settings, model: "sync-3", videoFile: path.join(dir, s2.file), audioFile: path.join(dir, s2.audio) });
  assert.match(a.id, /^g\d+$/);
  const g = svc.gens[a.id];
  assert.deepEqual([g.model, g.video, g.audio], ["sync-3", "seg_001.mp4", "seg_001_audio.mp3"]);
  assert.equal(svc.gens[a.id].idem, svc.gens[b.id].idem, "same files + model → same key");
  assert.notEqual(svc.gens[a.id].idem, svc.gens[c.id].idem);
  assert.match(svc.gens[a.id].idem, /^[A-Za-z0-9._~-]{1,128}$/);
  assert.ok(!("Content-Type" in calls[0].headers), "fetch sets the multipart boundary itself");
});
await test("a replayed submit (same Idempotency-Key) returns the same generation: nothing is billed twice", async () => {
  resetSvc({ dupIdem: true });
  const { dir, manifest } = makeDir("replay", 1);
  const s1 = manifest.segments[0];
  const a = await S.submit({ key: KEY, settings, model: "m", videoFile: path.join(dir, s1.file), audioFile: path.join(dir, s1.audio) });
  const b = await S.submit({ key: KEY, settings, model: "m", videoFile: path.join(dir, s1.file), audioFile: path.join(dir, s1.audio) });
  assert.equal(a.id, b.id); assert.equal(b.replayed, true);
});
await test("download: no key is sent to the signed address; an empty file is an error", async () => {
  resetSvc();
  const dest = path.join(tmp, "dl", "x.mp4");
  await S.download({ url: "https://cdn.test/g1.mp4", dest });
  assert.ok(fs.statSync(dest).size > 1000);
  assert.equal(calls[0].headers["x-api-key"], undefined);
});

console.log("running a folder of clips");
await test("every clip: sent → polled (pending → processing → completed) → downloaded as done/seg_NNN.mp4; state in _jobs.json", async () => {
  resetSvc();
  const { dir, manifest } = makeDir("happy", 3);
  const prog = [];
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep, onProgress: (p) => prog.push(p) });
  assert.deepEqual(r.done, [1, 2, 3]); assert.deepEqual(r.failed, []); assert.equal(r.stopped, null); assert.deepEqual(r.warnings, []);
  for (let i = 1; i <= 3; i++) assert.ok(Math.abs((await probeDuration(path.join(dir, "done", `seg_00${i}.mp4`))) - 2) < 0.15);
  const st = readJobs(dir);
  assert.equal(st.provider, "syncso"); assert.equal(st.model, "lipsync-2");
  assert.deepEqual(Object.keys(st.jobs), ["seg_001", "seg_002", "seg_003"]);
  assert.ok(Object.values(st.jobs).every((j) => j.status === "completed" && j.jobId && j.submittedAt && j.finishedAt));
  assert.equal(prog.at(-1).done, 3);
  assert.equal(calls.filter((c) => c.method === "POST").length, 3, "exactly one send per clip");
  assert.deepEqual(pendingSegments(manifest, dir), []);
});
await test("resume: a clip with a result is skipped, a clip already SENT is polled but never sent again", async () => {
  resetSvc();
  const { dir, manifest } = makeDir("resume", 3);
  fs.copyFileSync(resultMp4, path.join(dir, "done", "seg_001.mp4")); // finished before
  fs.writeFileSync(jobsPath(dir), JSON.stringify({ provider: "syncso", model: "lipsync-2", jobs: { seg_002: { jobId: "g77", status: "processing", submittedAt: "2026-11-29T00:00:00Z" } } }));
  svc.gens.g77 = { n: 5 }; // the service already has it, finished
  svc.nextId = 100;
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
  assert.deepEqual(r.done, [2, 3]);
  const posts = calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 1, "only seg_003 was sent");
  assert.ok(calls.some((c) => c.url.endsWith("/v2/generate/g77")));
  assert.equal(readJobs(dir).jobs.seg_002.jobId, "g77");
});
await test("job ids of ANOTHER service are ignored, not trusted", async () => {
  resetSvc();
  const { dir, manifest } = makeDir("otherprov", 1);
  fs.writeFileSync(jobsPath(dir), JSON.stringify({ provider: "someone-else", jobs: { seg_001: { jobId: "zzz", status: "pending" } } }));
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
  assert.deepEqual(r.done, [1]);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
});
await test("the one-clip trial: only=[1] sends one clip and leaves the rest pending for the next call", async () => {
  resetSvc();
  const { dir, manifest } = makeDir("trial", 3);
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", only: [1], sleep: noSleep });
  assert.deepEqual(r.done, [1]);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
  assert.deepEqual(pendingSegments(manifest, dir).map((s) => s.n), [2, 3]);
  const r2 = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
  assert.deepEqual(r2.done, [2, 3]);
  assert.equal(calls.filter((c) => c.method === "POST").length, 3, "clip 1 was not sent a second time");
});
await test("one clip FAILS (and one finishes with NO_OP): recorded with the reason, the others still arrive", async () => {
  resetSvc({ failIds: new Set(["g1"]), noopIds: new Set(["g3"]) });
  const { dir, manifest } = makeDir("fail", 3);
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep, concurrency: 1 });
  assert.deepEqual(r.done, [2]);
  assert.deepEqual(r.failed.map((f) => f.n).sort(), [1, 3]);
  assert.match(r.failed.find((f) => f.n === 1).error, /no face found/);
  assert.match(r.failed.find((f) => f.n === 3).error, /changed nothing/);
  assert.equal(readJobs(dir).jobs.seg_001.status, "failed");
  assert.ok(!fs.existsSync(path.join(dir, "done", "seg_001.mp4")));
});
await test("a failed clip is sent again on the NEXT run (and only that one)", async () => {
  resetSvc({ failIds: new Set(["g1"]) });
  const { dir, manifest } = makeDir("refail", 2);
  await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep, concurrency: 1 });
  svc.failIds = new Set();
  const before = calls.filter((c) => c.method === "POST").length;
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
  assert.deepEqual(r.done, [1]);
  assert.equal(calls.filter((c) => c.method === "POST").length, before + 1);
});
await test("401 on the first send STOPS the run at once: no other clip is sent, the key never appears in the message", async () => {
  resetSvc({ key: "another-key-987654321" });
  const { dir, manifest } = makeDir("auth", 3);
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep, concurrency: 1 });
  assert.ok(r.stopped && /refused the key or the plan/.test(r.stopped));
  assert.ok(!r.stopped.includes(KEY));
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
  assert.deepEqual(r.done, []); assert.deepEqual(r.pending, [1, 2, 3]);
});
await test("402 (plan / payment required) stops the run with its own message; 403 too", async () => {
  for (const code of [402, 403]) {
    resetSvc({ submitStatus: code });
    const { dir, manifest } = makeDir(`stop${code}`, 2);
    const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep, concurrency: 1 });
    assert.ok(r.stopped, String(code));
    assert.equal(calls.filter((c) => c.method === "POST").length, 1);
    if (code === 402) assert.match(r.stopped, /plan or payment/);
    assert.ok(!r.stopped.includes(KEY));
  }
});
await test("a 5xx while sending is retried (http.js) and then succeeds", async () => {
  resetSvc();
  const real = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async (u, i) => ((String(u).endsWith("/v2/generate") && (i.method === "POST") && ++n < 3) ? new Response("boom", { status: 503 }) : real(u, i));
  try {
    const { dir, manifest } = makeDir("retry5xx", 1);
    const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
    assert.deepEqual(r.done, [1]);
  } finally { globalThis.fetch = real; }
});
await test("a clip that never finishes: the run gives up waiting, KEEPS the job id, and the next run keeps waiting (no new send)", async () => {
  resetSvc({ polls: 1e9 });
  const { dir, manifest } = makeDir("slow", 1);
  let t = 0;
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep, maxWaitMs: 1000, now: () => (t += 400) });
  assert.deepEqual(r.pending, [1]);
  assert.match(r.warnings[0], /still not finished/);
  const id = readJobs(dir).jobs.seg_001.jobId;
  assert.ok(id);
  svc.polls = 1; // now it completes
  const r2 = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
  assert.deepEqual(r2.done, [1]);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1, "never sent twice");
  assert.equal(readJobs(dir).jobs.seg_001.jobId, id);
});
await test("a result whose length differs from the clip by more than 0.3 s is saved and WARNED about", async () => {
  resetSvc({ resultFile: result5s });
  const { dir, manifest } = makeDir("len", 1);
  const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
  assert.deepEqual(r.done, [1]);
  assert.match(r.warnings[0], /clip 1: .*5\.0\d s.*2\.00 s/);
});
await test("the signed result address expires: a fresh one is asked for once", async () => {
  resetSvc();
  const real = globalThis.fetch;
  let first = true;
  globalThis.fetch = async (u, i) => (String(u).startsWith("https://cdn.test/") && first ? ((first = false), new Response("expired", { status: 403 })) : real(u, i));
  try {
    const { dir, manifest } = makeDir("expired", 1);
    const r = await runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: KEY, model: "lipsync-2", sleep: noSleep });
    // 403 is fatal in http.js (access refused) — the fresh-address retry still has to rescue the clip
    assert.deepEqual(r.done, [1], JSON.stringify(r));
  } finally { globalThis.fetch = real; }
});
await test("no key / a provider without an API route: refused before any request", async () => {
  resetSvc();
  const { dir, manifest } = makeDir("nokey", 1);
  await assert.rejects(runLipsyncApi({ manifest, dir, providerId: "syncso", settings, key: "", model: "m" }), /No Sync Labs/);
  await assert.rejects(runLipsyncApi({ manifest, dir, providerId: "elevenlabs", settings, key: KEY, model: "m" }), /no API route/);
  assert.equal(calls.length, 0);
});
await test("describeUpload: clips, billed seconds, bytes, longest", () => {
  const { dir, manifest } = makeDir("desc", 2, [2, 3.5]);
  const d = describeUpload(manifest.segments, dir);
  assert.equal(d.clips, 2); assert.equal(d.seconds, 5.5); assert.equal(d.longest, 3.5); assert.ok(d.bytes > 2000);
});

// ---- the fake HeyGen service (documented shapes: POST /v3/assets → {data:{asset_id}}, POST /v3/lipsyncs → {data:{lipsync_id}}, GET /v3/lipsyncs/{id} → status/video_url/failure_message)
let hg;
function resetHg(over = {}) {
  calls = [];
  hg = { assets: {}, nextAsset: 1, jobs: {}, nextJob: 1, polls: 2, failJobs: new Set(), key: KEY, createStatus: null, resultFile: resultMp4, unwrap: false, ...over };
}
globalThis.fetch = (() => {
  const prev = globalThis.fetch;
  return async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith("https://api.heygen.com") && !u.startsWith("https://upload.test/") && !u.startsWith("https://files.heygen.test/")) return prev(url, init);
    const h = init.headers || {};
    calls.push({ url: u, method: init.method || "GET", headers: h, body: init.body });
    const j = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (u.startsWith("https://files.heygen.test/")) return h["X-Api-Key"] || h["x-api-key"] ? new Response("no key here", { status: 400 }) : new Response(fs.readFileSync(hg.resultFile));
    if (u.startsWith("https://upload.test/")) { hg.putBytes = (hg.putBytes || 0) + init.body.length; hg.putHeaders = h; return new Response("", { status: 200 }); }
    if ((h["X-Api-Key"] || h["x-api-key"]) !== hg.key) return j({ error: { code: "unauthorized", message: `Invalid key ${h["X-Api-Key"]}` } }, 401);
    if (u.endsWith("/v3/assets") && init.method === "POST") {
      const f = init.body.get("file");
      const id = `asset_${hg.nextAsset++}`;
      hg.assets[id] = { name: f.name, size: f.size };
      return j({ data: { asset_id: id, url: `https://files.heygen.test/${id}`, mime_type: f.type, size_bytes: f.size } });
    }
    if (u.endsWith("/v3/assets/direct-uploads")) {
      const b = JSON.parse(init.body);
      const id = `asset_${hg.nextAsset++}`;
      hg.assets[id] = { name: b.filename, size: b.size_bytes, direct: true };
      return j({ data: { asset_id: id, upload_url: "https://upload.test/put", upload_headers: { "Content-Type": b.content_type, "x-amz-test": "1" }, expires_in_seconds: 3600 } });
    }
    const done = u.match(/\/v3\/assets\/([^/]+)\/complete$/);
    if (done) { hg.assets[done[1]].completed = true; return j({ data: { asset_id: done[1] } }); }
    if (u.endsWith("/v3/lipsyncs") && init.method === "POST") {
      if (hg.createStatus) return j({ error: { code: "x", message: `refused ${h["X-Api-Key"]}` } }, hg.createStatus);
      const b = JSON.parse(init.body);
      assert.deepEqual(Object.keys(b).sort(), ["audio", "mode", "video"]);
      assert.equal(b.video.type, "asset_id"); assert.equal(b.audio.type, "asset_id");
      const id = `ls_${hg.nextJob++}`;
      hg.jobs[id] = { n: 0, mode: b.mode, video: b.video.asset_id, audio: b.audio.asset_id, idem: h["Idempotency-Key"] };
      return j({ data: { lipsync_id: id } });
    }
    const g = u.match(/\/v3\/lipsyncs\/([^/?]+)$/);
    if (g) {
      const job = hg.jobs[g[1]];
      if (!job) return j({ error: { code: "not_found" } }, 404);
      job.n++;
      const body = (o) => j(hg.unwrap ? o : { data: o });
      if (hg.failJobs.has(g[1]) && job.n > 1) return body({ status: "failed", failure_message: "no face detected" });
      if (job.n <= 1) return body({ status: "pending" });
      if (job.n <= hg.polls) return body({ status: "running" });
      return body({ status: "completed", video_url: `https://files.heygen.test/${g[1]}.mp4`, duration: 2 });
    }
    return j({ error: "no route " + u }, 404);
  };
})();

console.log("HeyGen");
await test("modes are the two documented ones; the estimate is computed from the published per-second rates and is labelled as such", async () => {
  assert.deepEqual((await H.listModels()).map((m) => m.name), ["speed", "precision"]);
  assert.deepEqual(HEYGEN_MODES.map((m) => m.id), ["speed", "precision"]);
  const e = await H.estimate({ model: "speed", duration: 60 });
  assert.equal(e.usd, Math.round(HEYGEN_RATES.speed * 60 * 100) / 100);
  assert.equal(e.source, "published rates");
  assert.ok((await H.estimate({ model: "precision", duration: 60 })).usd > e.usd);
  assert.equal(await H.estimate({ model: "nonsense", duration: 5 }), null);
  assert.deepEqual(["pending", "running", "completed", "failed", "?"].map(mapHeygenStatus), ["pending", "processing", "completed", "failed", "pending"]);
});
await test("submit: both files uploaded as assets (multipart 'file'), then POST /v3/lipsyncs with asset ids and the mode — nothing else in the body; X-Api-Key; stable Idempotency-Key", async () => {
  resetHg();
  const { dir, manifest } = makeDir("hg-shape", 2);
  const g = manifest.segments[0];
  const a = await H.submit({ key: KEY, settings: {}, model: "precision", videoFile: path.join(dir, g.file), audioFile: path.join(dir, g.audio) });
  const b = await H.submit({ key: KEY, settings: {}, model: "precision", videoFile: path.join(dir, g.file), audioFile: path.join(dir, g.audio) });
  assert.match(a.id, /^ls_\d+$/);
  const job = hg.jobs[a.id];
  assert.equal(job.mode, "precision");
  assert.deepEqual([hg.assets[job.video].name, hg.assets[job.audio].name], ["seg_001.mp4", "seg_001_audio.mp3"]);
  assert.equal(hg.jobs[a.id].idem, hg.jobs[b.id].idem);
  assert.match(job.idem, /^[A-Za-z0-9_:.-]{1,255}$/);
  const first = calls[0];
  assert.equal(first.headers["X-Api-Key"], KEY);
  assert.ok(!("Content-Type" in first.headers), "multipart boundary is set by fetch");
});
await test("a clip over 32 MB goes through the DIRECT upload: presigned address, PUT with the given headers and NO key, then /complete", async () => {
  resetHg();
  const { dir, manifest } = makeDir("hg-big", 1);
  const g = manifest.segments[0];
  const big = path.join(dir, g.file);
  fs.appendFileSync(big, Buffer.alloc(33 * 1024 * 1024)); // trailing bytes: still the same "clip" for the test's purposes
  const r = await H.submit({ key: KEY, settings: {}, model: "speed", videoFile: big, audioFile: path.join(dir, g.audio) });
  const videoAsset = hg.jobs[r.id].video;
  assert.equal(hg.assets[videoAsset].direct, true);
  assert.equal(hg.assets[videoAsset].completed, true);
  assert.ok(hg.putBytes > 33 * 1024 * 1024);
  assert.equal(hg.putHeaders["x-amz-test"], "1");
  assert.equal(hg.putHeaders["X-Api-Key"], undefined, "the key is not sent to the storage address");
  assert.ok(!hg.assets[hg.jobs[r.id].audio].direct, "the small audio file used the normal upload");
});
await test("a whole folder with HeyGen: sent → pending → running → completed → downloaded (no key to the result address); also when the reply is not wrapped in data", async () => {
  for (const unwrap of [false, true]) {
    resetHg({ unwrap });
    const { dir, manifest } = makeDir(`hg-run-${unwrap}`, 2);
    const r = await runLipsyncApi({ manifest, dir, providerId: "heygen", settings: {}, key: KEY, model: "speed", sleep: noSleep });
    assert.deepEqual(r.done, [1, 2], JSON.stringify(r));
    assert.equal(readJobs(dir).provider, "heygen");
    assert.ok(Math.abs((await probeDuration(path.join(dir, "done", "seg_001.mp4"))) - 2) < 0.15);
    assert.equal(calls.filter((c) => c.url.endsWith("/v3/lipsyncs") && c.method === "POST").length, 2);
  }
});
await test("HeyGen: a failed clip carries HeyGen's failure_message; 401 stops everything and never shows the key", async () => {
  resetHg({ failJobs: new Set(["ls_1"]) });
  const { dir, manifest } = makeDir("hg-fail", 2);
  const r = await runLipsyncApi({ manifest, dir, providerId: "heygen", settings: {}, key: KEY, model: "speed", sleep: noSleep, concurrency: 1 });
  assert.deepEqual(r.done, [2]);
  assert.match(r.failed[0].error, /no face detected/);
  resetHg({ key: "different-key-123456" });
  const d2 = makeDir("hg-auth", 3);
  const r2 = await runLipsyncApi({ manifest: d2.manifest, dir: d2.dir, providerId: "heygen", settings: {}, key: KEY, model: "speed", sleep: noSleep, concurrency: 1 });
  assert.ok(r2.stopped && !r2.stopped.includes(KEY));
  assert.equal(calls.filter((c) => c.url.endsWith("/v3/lipsyncs")).length, 0, "nothing was created");
});
await test("the same refusal three times with no success stops the run (e.g. no credits) instead of trying every clip", async () => {
  resetHg({ createStatus: 400 });
  const { dir, manifest } = makeDir("hg-same", 6);
  const r = await runLipsyncApi({ manifest, dir, providerId: "heygen", settings: {}, key: KEY, model: "speed", sleep: noSleep, concurrency: 1 });
  assert.match(r.stopped, /same message/);
  assert.equal(calls.filter((c) => c.url.endsWith("/v3/lipsyncs")).length, 3);
  assert.ok(!r.stopped.includes(KEY));
});
await test("HeyGen resume: a clip already created is polled, never created twice", async () => {
  resetHg();
  const { dir, manifest } = makeDir("hg-resume", 2);
  fs.writeFileSync(jobsPath(dir), JSON.stringify({ provider: "heygen", model: "speed", jobs: { seg_001: { jobId: "ls_77", status: "running" } } }));
  hg.jobs.ls_77 = { n: 9 };
  hg.nextJob = 100;
  const r = await runLipsyncApi({ manifest, dir, providerId: "heygen", settings: {}, key: KEY, model: "speed", sleep: noSleep });
  assert.deepEqual(r.done, [1, 2]);
  assert.equal(calls.filter((c) => c.url.endsWith("/v3/lipsyncs") && c.method === "POST").length, 1);
});
await test("Sync Labs refuses a clip of 20 MB or more with a message that says what to change", async () => {
  resetSvc();
  const { dir, manifest } = makeDir("sync-big", 1);
  const g = manifest.segments[0];
  fs.appendFileSync(path.join(dir, g.file), Buffer.alloc(21 * 1024 * 1024));
  await assert.rejects(S.submit({ key: KEY, settings, model: "lipsync-2", videoFile: path.join(dir, g.file), audioFile: path.join(dir, g.audio) }), /limited to 20 MB.*lipsyncMaxSegSec/);
  assert.equal(calls.length, 0);
});

console.log("clip length limit (planSegments maxLen)");
await test("property: over random layouts no clip is longer than maxLen unless ONE sentence is; never over kept speech; no sentence lost; splits fall between sentences", () => {
  let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const ev = (type, start, end) => ({ type, start, end });
  for (let round = 0; round < 300; round++) {
    const events = []; const plan = []; let t = rnd() * 2;
    for (let i = 0; i < 14; i++) {
      const d = 0.4 + rnd() * 5;
      if (rnd() < 0.3) events.push(ev("keep", t, t + d)); else { events.push(ev("ur", t, t + d)); plan.push({ ttsId: `u${i}`, start: t, end: t + d * (0.7 + rnd() * 0.3) }); }
      t += d + rnd() * 1.0;
    }
    const maxLen = 6 + rnd() * 8;
    const segs = planSegments({ plan, events, audioDuration: t + 5, maxLen });
    const keeps = events.filter((e) => e.type === "keep");
    assert.deepEqual(segs.flatMap((s) => s.clips).sort(), plan.map((p) => p.ttsId).sort(), "a sentence was lost");
    for (const s of segs) {
      if (s.end - s.start > maxLen + 1e-6) assert.ok(s.long === true && s.clips.length === 1, `round ${round}: ${s.end - s.start} > ${maxLen} with ${s.clips.length} clips`);
      for (const k of keeps) assert.ok(k.end <= s.start + 0.002 || k.start >= s.end - 0.002, "overlaps kept speech"); // 2 ms = rounding to milliseconds, far below one frame (40 ms)
    }
    const none = planSegments({ plan, events, audioDuration: t + 5 });
    assert.ok(none.every((s) => !("long" in s)), "no limit → no flag");
    assert.ok(segs.length >= none.length, "a limit can only split, never merge more");
  }
});
await test("a limit splits two close sentences into two clips (in the pause between them)", () => {
  const events = [{ type: "ur", start: 2, end: 8 }, { type: "ur", start: 8.4, end: 14 }];
  const plan = [{ ttsId: "a", start: 2, end: 8 }, { ttsId: "b", start: 8.4, end: 14 }];
  assert.equal(planSegments({ plan, events, audioDuration: 30 }).length, 1);
  const s = planSegments({ plan, events, audioDuration: 30, maxLen: 8 });
  assert.equal(s.length, 2);
  assert.ok(s.every((x) => !x.long));
});

console.log(`\n${passed} tests passed`);
