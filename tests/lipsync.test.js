// Video: the dubbed audio onto the original picture, and the lip-sync clips (only where Urdu replaced English).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { planSegments, exportSegments, findDone, composeLipsync } = await import("../src/pipeline/lipsync.js");
const { probeVideo, muxDub } = await import("../src/pipeline/video.js");
const { ffmpeg, probeDuration, measureLufs } = await import("../src/utils/ffmpeg.js");

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack}`); process.exitCode = 1; } }
const ev = (type, start, end, extra = {}) => ({ type, start, end, ...extra });
const clip = (id, start, end) => ({ ttsId: id, start, end });

console.log("planning the clips");
await test("close Urdu stretches merge; Arabic between them keeps them apart; the picture of kept speech is never included", () => {
  const events = [ev("ur", 2, 5), ev("ur", 5.4, 8), ev("keep", 9, 12), ev("ur", 13, 15), ev("ur", 16, 17)];
  const plan = [clip("u1", 2, 5), clip("u2", 5.4, 8), clip("u3", 13, 15), clip("u4", 16, 17)];
  const segs = planSegments({ plan, events, audioDuration: 30 });
  assert.deepEqual(segs.map((s) => [s.start, s.end, s.clips]), [[1.75, 8.25, ["u1", "u2"]], [12.75, 17.25, ["u3", "u4"]]]);
});
await test("a clip right next to Arabic is cut before it (guard), and no merge crosses it", () => {
  const events = [ev("ur", 8.3, 8.9), ev("keep", 9, 11), ev("ur", 11.1, 12)];
  const segs = planSegments({ plan: [clip("a", 8.3, 8.9), clip("b", 11.1, 12)], events, audioDuration: 30 });
  assert.equal(segs.length, 2); assert.ok(segs[0].end <= 9 - 0.03 + 1e-9, segs[0].end); assert.ok(segs[1].start >= 11 + 0.03 - 1e-9, segs[1].start);
});
await test("a very short stretch is widened to at least 1 s into the free room around it", () => {
  const s = planSegments({ plan: [clip("a", 20, 20.4)], events: [ev("ur", 20, 20.4)], audioDuration: 40 });
  assert.equal(s.length, 1); assert.ok(Math.abs(s[0].end - s[0].start - 1.0) < 0.01, JSON.stringify(s));
});
await test("property: over random layouts no clip ever overlaps kept speech, order is kept, clips never lost", () => {
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let round = 0; round < 200; round++) {
    const events = []; const plan = []; let t = rnd() * 2;
    for (let i = 0; i < 12; i++) {
      const d = 0.4 + rnd() * 3;
      if (rnd() < 0.35) events.push(ev("keep", t, t + d)); else { events.push(ev("ur", t, t + d)); plan.push(clip(`u${i}`, t, t + d * (0.7 + rnd() * 0.3))); }
      t += d + rnd() * 2.2;
    }
    const segs = planSegments({ plan, events, audioDuration: t + 2 });
    const keeps = events.filter((e) => e.type === "keep");
    for (const s of segs) for (const k of keeps) assert.ok(s.end <= k.start + 1e-6 || s.start >= k.end - 1e-6, `round ${round}: segment ${s.start}-${s.end} overlaps keep ${k.start}-${k.end}`);
    for (let i = 1; i < segs.length; i++) assert.ok(segs[i].start >= segs[i - 1].end - 1e-6);
    assert.deepEqual(segs.flatMap((s) => s.clips).sort(), plan.map((c) => c.ttsId).sort());
  }
});

console.log("real video");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-video-"));
const src = path.join(tmp, "src.mp4");
await ffmpeg(["-f", "lavfi", "-i", "color=c=red:s=320x240:r=25:d=8", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=8,volume=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src]);
const dub = path.join(tmp, "dub.wav"); // the "dubbed audio": quiet 200 Hz, 8 s
await ffmpeg(["-f", "lavfi", "-i", "sine=f=200:r=48000:d=8,volume=0.5", "-ac", "2", "-c:a", "pcm_s16le", dub]);
const vid = await probeVideo(src);
await test("probeVideo: a real video has a picture; an audio file does not", async () => {
  assert.equal(vid.hasVideo, true); assert.deepEqual([vid.width, vid.height], [320, 240]); assert.match(vid.fps, /^25/);
  assert.equal((await probeVideo(dub)).hasVideo, false);
});
await test("muxDub: the original picture is COPIED (not re-encoded) and the sound is the dubbed audio, not the video's own", async () => {
  const out = path.join(tmp, "mux.mp4");
  const r = await muxDub({ video: src, audio: dub, outPath: out });
  assert.equal(r.reencoded, false);
  assert.ok(Math.abs((await probeDuration(out)) - 8) < 0.2);
  const own = await measureLufs(src), now = await measureLufs(out);
  assert.ok(own - now > 8, `the video's loud 440 Hz must be gone: ${own} vs ${now}`);
});

const events = [ev("ur", 1, 3), ev("keep", 3.2, 3.9), ev("ur", 4.2, 5.6)];
const plan = [clip("u0001", 1, 3), clip("u0002", 4.2, 5.6)];
const segs = planSegments({ plan, events, audioDuration: 8 });
const dir = path.join(tmp, "lipsync");
const { manifest } = await exportSegments({ segments: segs, sourceVideo: src, dubWav: dub, outDir: dir, video: vid });
await test("exported clips: each has the picture AND the dubbed audio, with the right length; a manifest and instructions are written", async () => {
  assert.equal(segs.length, 2);
  for (const s of manifest.segments) {
    const f = path.join(dir, s.file);
    assert.ok(Math.abs((await probeDuration(f)) - s.duration) < 0.15, `${s.file}: ${await probeDuration(f)} vs ${s.duration}`);
    assert.ok((await probeVideo(f)).hasVideo); assert.ok(fs.existsSync(path.join(dir, s.audio)));
  }
  assert.ok(fs.existsSync(path.join(dir, "done")) && fs.existsSync(path.join(dir, "segments.json")) && /done\//.test(fs.readFileSync(path.join(dir, "README.txt"), "utf8")));
  assert.ok(segs[0].end <= 3.2 - 0.03 + 1e-9 && segs[1].start >= 3.9 + 0.03 - 1e-9); // the kept stretch is not in either clip
});

// what a lip-sync service would return for clip 1: a different picture (blue), same length
await ffmpeg(["-f", "lavfi", "-i", `color=c=blue:s=320x240:r=25:d=${manifest.segments[0].duration}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "done", "seg_001.mp4")]);
const found = findDone(manifest, dir, fs);
await test("findDone: the returned clip is found, the other is reported missing", () => {
  assert.deepEqual(found.found.map((f) => f.n), [1]); assert.deepEqual(found.missing, [2]);
});
const out = path.join(tmp, "lipsync.mp4");
await composeLipsync({ sourceVideo: src, dubWav: dub, clips: found.found, video: vid, workDir: path.join(tmp, "wc"), outPath: out });
const pixel = async (t) => { const f = path.join(tmp, `px_${t}.raw`); await ffmpeg(["-ss", String(t), "-i", out, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", f]); const b = fs.readFileSync(f); return [b[0], b[1], b[2]]; };
await test("the lip-synced clip replaces the picture exactly over its stretch (blue); everywhere else the original stays (red)", async () => {
  const inside = await pixel(2.0), before = await pixel(0.3), middle = await pixel(3.5), second = await pixel(5.0), end = await pixel(7.5);
  assert.ok(inside[2] > 150 && inside[0] < 100, `inside ${inside}`);
  for (const [n, p] of [["before", before], ["kept speech", middle], ["second stretch (no clip returned)", second], ["end", end]]) assert.ok(p[0] > 150 && p[2] < 100, `${n}: ${p}`);
});
await test("the sound of the composed video is OUR dubbed audio (quiet 200 Hz), never the service's or the original's; length unchanged", async () => {
  assert.ok(Math.abs((await probeDuration(out)) - 8) < 0.2);
  assert.ok((await measureLufs(src)) - (await measureLufs(out)) > 8);
});
await test("no returned clips → a clear error, nothing is written", async () => {
  await assert.rejects(composeLipsync({ sourceVideo: src, dubWav: dub, clips: [], video: vid, workDir: path.join(tmp, "w0"), outPath: path.join(tmp, "none.mp4") }), /No lip-synced clips/);
  assert.ok(!fs.existsSync(path.join(tmp, "none.mp4")));
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
