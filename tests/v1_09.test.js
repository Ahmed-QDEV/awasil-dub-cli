// v1.5.2: the results preview (web/media.js + the server routes + the page), the Fish download through the runner, the partial update, the MCP server.
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http";
import * as M from "../src/web/media.js";
import * as V from "../src/web/server.js";
import * as S from "../src/web/session.js";
import crypto from "node:crypto";
import * as UP from "../src/utils/updatePlan.js";
import * as UR from "../src/utils/updateRun.js";
import { PassThrough } from "node:stream";
import * as MS from "../src/mcp/server.js";
import { TOOLS } from "../src/mcp/tools.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "awasil-v109-"));

console.log("media.js — what the page may see of the results");
/** Jobs/<id>/output/*.mp4 + the original outside the Jobs folder, as job.json records it. */
function makeJobs() {
  const base = tmp(); const jobs = path.join(base, "Jobs"); const src = path.join(base, "films"); fs.mkdirSync(src, { recursive: true });
  const original = path.join(src, "talk.mp4"); fs.writeFileSync(original, "ORIGINALVIDEO0123456789");
  const out = path.join(jobs, "2026-12-16_talk", "output"); fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(path.join(jobs, "2026-12-16_talk", "operations"), { recursive: true });
  fs.writeFileSync(path.join(jobs, "2026-12-16_talk", "operations", "job.json"), JSON.stringify({ id: "2026-12-16_talk", sourcePath: original }));
  fs.writeFileSync(path.join(out, "dub_ur_api_std.mp4"), "0123456789ABCDEFGHIJ");
  fs.writeFileSync(path.join(out, "dub_ur_api_std_lipsync (2).mp4"), "LIPSYNC");
  fs.writeFileSync(path.join(out, "dub_ur_api_std.mp3"), "AUDIO");
  fs.writeFileSync(path.join(out, "notes.txt"), "not media"); fs.writeFileSync(path.join(out, ".hidden.mp4"), "x");
  fs.mkdirSync(path.join(out, "old_drafts")); fs.writeFileSync(path.join(out, "old_drafts", "dub_old.mp4"), "old");
  fs.mkdirSync(path.join(jobs, "empty-job", "output"), { recursive: true });
  fs.writeFileSync(path.join(base, "secret.mp4"), "SECRET");
  return { base, jobs, original, out };
}
await test("listResults: only jobs with results; only media files at the top of output/; labels describe the dub; the original is offered", () => {
  const { jobs } = makeJobs();
  const l = M.listResults(jobs);
  assert.equal(l.length, 1); assert.equal(l[0].id, "2026-12-16_talk");
  assert.deepEqual(l[0].results.map((r) => r.name), ["dub_ur_api_std.mp3", "dub_ur_api_std.mp4", "dub_ur_api_std_lipsync (2).mp4"]);
  assert.equal(l[0].results[1].kind, "video"); assert.equal(l[0].results[0].kind, "audio");
  assert.match(l[0].results[2].label, /Urdu dub · API voice · standard style · lip-sync \(2\)/);
  assert.deepEqual({ name: l[0].original.name, kind: l[0].original.kind }, { name: "talk.mp4", kind: "video" });
  assert.deepEqual(M.listResults(path.join(jobs, "nope")), []);
});
await test("resolveMedia: a result, the recorded original — and nothing else (no traversal, no hidden files, no other types, no links out)", () => {
  const { jobs, base, out } = makeJobs();
  const id = "2026-12-16_talk";
  assert.equal(M.resolveMedia(jobs, id, "dub_ur_api_std.mp4").size, 20);
  assert.equal(M.resolveMedia(jobs, id, M.ORIGINAL).size, "ORIGINALVIDEO0123456789".length);
  for (const [j, f] of [[id, "../../secret.mp4"], [id, "..\\..\\secret.mp4"], [id, "old_drafts/dub_old.mp4"], [id, "notes.txt"], [id, ".hidden.mp4"], [id, ""], [id, "nope.mp4"], ["..", "secret.mp4"], [`../`, "x.mp4"], ["", "x.mp4"], [id, path.join(base, "secret.mp4")], ["empty-job", M.ORIGINAL], ["nope", M.ORIGINAL]])
    assert.equal(M.resolveMedia(jobs, j, f), null, `${j} | ${f}`);
  // a job.json that points at a non-media file is not served as the "original"
  fs.writeFileSync(path.join(jobs, id, "operations", "job.json"), JSON.stringify({ sourcePath: path.join(base, "Jobs", id, "operations", "job.json") }));
  assert.equal(M.resolveMedia(jobs, id, M.ORIGINAL), null);
  // a link inside output/ that leads out of it
  try { fs.symlinkSync(path.join(base, "secret.mp4"), path.join(out, "link.mp4")); assert.equal(M.resolveMedia(jobs, id, "link.mp4"), null, "symlink out of output/"); } catch (e) { if (e.code !== "EPERM") throw e; }
});
await test("parseRange: whole file, from-to, from-, last N bytes, and the invalid ones", () => {
  assert.equal(M.parseRange(undefined, 100), null); assert.equal(M.parseRange("items=0-5", 100), null); assert.equal(M.parseRange("bytes=-", 100), null);
  assert.deepEqual(M.parseRange("bytes=0-9", 100), { start: 0, end: 9 }); assert.deepEqual(M.parseRange("bytes=90-", 100), { start: 90, end: 99 });
  assert.deepEqual(M.parseRange("bytes=50-500", 100), { start: 50, end: 99 }); assert.deepEqual(M.parseRange("bytes=-10", 100), { start: 90, end: 99 });
  for (const bad of ["bytes=100-", "bytes=20-10", "bytes=-0"]) assert.equal(M.parseRange(bad, 100), "invalid", bad);
});

console.log("server.js — /api/results and /media over real HTTP");
const get = (port, p, headers = {}, method = "GET") => new Promise((resolve, reject) => {
  const r = http.request({ host: "127.0.0.1", port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => { const bufs = []; res.on("data", (d) => bufs.push(d)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(bufs) })); });
  r.on("error", reject); r.end();
});
await test("results list needs the key; a media file comes whole or in pieces (206 + Content-Range); wrong names and no key are refused; downloads are attachments", async () => {
  const { jobs } = makeJobs(); const srv = await V.startWebServer({ session: S.createSession(), token: "k", jobsDir: jobs });
  try {
    const id = "2026-12-16_talk"; const q = (f, extra = "") => `/media?t=k&job=${encodeURIComponent(id)}&file=${encodeURIComponent(f)}${extra}`;
    assert.equal((await get(srv.port, "/api/results")).status, 403);
    const list = JSON.parse((await get(srv.port, "/api/results?t=k")).body.toString()); assert.equal(list.jobs[0].results.length, 3);
    let r = await get(srv.port, q("dub_ur_api_std.mp4")); assert.equal(r.status, 200); assert.equal(r.body.toString(), "0123456789ABCDEFGHIJ"); assert.equal(r.headers["content-type"], "video/mp4"); assert.equal(r.headers["accept-ranges"], "bytes");
    r = await get(srv.port, q("dub_ur_api_std.mp4"), { range: "bytes=5-9" }); assert.equal(r.status, 206); assert.equal(r.body.toString(), "56789"); assert.equal(r.headers["content-range"], "bytes 5-9/20");
    r = await get(srv.port, q("dub_ur_api_std.mp4"), { range: "bytes=-4" }); assert.equal(r.body.toString(), "GHIJ");
    r = await get(srv.port, q("dub_ur_api_std.mp4"), { range: "bytes=50-" }); assert.equal(r.status, 416);
    r = await get(srv.port, q(M.ORIGINAL)); assert.equal(r.body.toString(), "ORIGINALVIDEO0123456789");
    r = await get(srv.port, q("dub_ur_api_std.mp3"), {}, "HEAD"); assert.equal(r.status, 200); assert.equal(r.headers["content-length"], "5"); assert.equal(r.body.length, 0);
    r = await get(srv.port, q("dub_ur_api_std.mp3", "&dl=1")); assert.match(r.headers["content-disposition"], /^attachment; filename\*=UTF-8''dub_ur_api_std\.mp3$/);
    for (const f of ["../../secret.mp4", "notes.txt", "..%2F..%2Fsecret.mp4"]) assert.equal((await get(srv.port, `/media?t=k&job=${id}&file=${f}`)).status, 404, f);
    assert.equal((await get(srv.port, `/media?job=${id}&file=dub_ur_api_std.mp4`)).status, 403, "no key");
    assert.equal((await get(srv.port, q("dub_ur_api_std.mp4"), { host: "evil.example:80" })).status, 403, "wrong Host header");
  } finally { await srv.close(); }
  const none = await V.startWebServer({ session: S.createSession(), token: "k" });
  try { assert.deepEqual(JSON.parse((await get(none.port, "/api/results?t=k")).body.toString()).jobs, []); assert.equal((await get(none.port, "/media?t=k&job=a&file=b.mp4")).status, 404); } finally { await none.close(); }
});
await test("v1.5.3: no Results button — a result is a \"media\" entry of the session: items outside output/ are left out, two items = compare, the text form carries the full paths", () => {
  const { jobs, out, original } = makeJobs(); const id = "2026-12-16_talk";
  const items = M.mediaItems(jobs, id, [{ original: true, label: "Original" }, { path: path.join(out, "dub_ur_api_std.mp4"), label: "Dub" }, { path: path.join(out, "notes.txt"), label: "no" }, { path: path.join(out, "..", "..", "..", "secret.mp4"), label: "out" }, { path: path.join(out, "missing.mp4"), label: "gone" }, { label: "no path" }]);
  assert.deepEqual(items.map((i) => [i.label, i.file, i.kind, i.name, i.path]), [["Original", "@original", "video", "talk.mp4", fs.realpathSync(original)], ["Dub", "dub_ur_api_std.mp4", "video", "dub_ur_api_std.mp4", fs.realpathSync(path.join(out, "dub_ur_api_std.mp4"))]]);
  assert.deepEqual(M.mediaItems(jobs, "empty-job", [{ original: true, label: "x" }]), []);
  const s = S.createSession(); assert.equal(s.media([]), null);
  const e = s.media(items); assert.equal(e.kind, "media"); assert.equal(e.media.items.length, 2); assert.equal(s.snapshot().lines.at(-1).media.items[1].file, "dub_ur_api_std.mp4");
  assert.match(s.transcriptText(), /▶ Original: .*talk\.mp4\n▶ Dub: .*dub_ur_api_std\.mp4/);
  const h = read("src/web/index.html");
  assert.ok(!/id="rbtn"|id="results"|Results<|loadResults/.test(h), "the overlay and its button are gone");
  assert.ok(h.includes('e.kind === "media"') && /Show in folder/.test(h) && /Copy path/.test(h) && /"\/api\/reveal"/.test(h) && /Play both/.test(h) && !/innerHTML/.test(h));
  assert.match(read("src/web/start.js"), /jobsDir: config\.jobs\.dir/);
  for (const f of ["src/workflow/stages.js", "src/workflow/preview.js"]) assert.match(read(f), /say\.media\(job\.id,/, `${f} shows its results in the page`);
  assert.equal((read("src/workflow/stages.js").match(/say\.media\(job\.id,/g) || []).length, 4, "the dub (video, audio, audio-only) and the lip-synced video");
});
await test("an answer starts the loading line at once (\"Working — <the choice> …\"), the tool's own status replaces it, the next question or the end of a task removes it", async () => {
  const s = S.createSession(); const events = []; s.subscribe((ev) => ev.type === "status" && events.push(ev.text));
  const p = s.ask({ type: "menu", message: "Go?", choices: [{ name: "Make the dub", value: 1 }] }); s.answer(1, 0); await p;
  assert.deepEqual(events.slice(-1), ["Working — Make the dub …"]); assert.equal(s.snapshot().status, "Working — Make the dub …");
  s.status("Putting the audio on the video …"); assert.equal(s.snapshot().status, "Putting the audio on the video …");
  const q = s.ask({ type: "secret", message: "Key?" }); assert.equal(s.snapshot().status, null, "a question removes it"); s.answer(2, "sk-1"); await q;
  assert.equal(s.snapshot().status, "Working …", "a secret answer never shows in the line");
  s.status(null); assert.equal(s.snapshot().status, null);
});
await test("Show in folder: the route needs the key and a file the page may show; the command is the right one per system", async () => {
  const { jobs } = makeJobs(); const shown = [];
  const srv = await V.startWebServer({ session: S.createSession(), token: "k", jobsDir: jobs, reveal: (f) => { shown.push(f); return true; } });
  const post = (p, body, headers = {}) => new Promise((resolve, reject) => { const r = http.request({ host: "127.0.0.1", port: srv.port, path: p, method: "POST", headers: { host: `127.0.0.1:${srv.port}`, "content-type": "application/json", ...headers } }, (res) => { const b = []; res.on("data", (d) => b.push(d)); res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(b).toString() })); }); r.on("error", reject); r.end(JSON.stringify(body)); });
  try {
    const id = "2026-12-16_talk";
    let r = await post("/api/reveal?t=k", { job: id, file: "dub_ur_api_std.mp4" }); assert.equal(r.status, 200); assert.equal(JSON.parse(r.body).ok, true); assert.equal(shown.length, 1); assert.ok(shown[0].endsWith("dub_ur_api_std.mp4"));
    r = await post("/api/reveal?t=k", { job: id, file: "@original" }); assert.equal(r.status, 200);
    for (const bad of [{ job: id, file: "../../secret.mp4" }, { job: id, file: "notes.txt" }, { job: "..", file: "x.mp4" }, {}]) assert.equal((await post("/api/reveal?t=k", bad)).status, 404, JSON.stringify(bad));
    assert.equal((await post("/api/reveal", { job: id, file: "dub_ur_api_std.mp4" })).status, 403, "no key");
    assert.equal((await post("/api/reveal?t=k", { job: id, file: "dub_ur_api_std.mp4" }, { origin: "http://evil.example" })).status, 403, "foreign origin");
    assert.equal(shown.length, 2, "only the two good requests opened anything");
  } finally { await srv.close(); }
  const RV = await import("../src/web/reveal.js");
  assert.deepEqual(RV.revealCommand("C:\\a b\\x.mp4", "win32"), { cmd: "explorer.exe", args: ['/select,"C:\\a b\\x.mp4"'], opts: { windowsVerbatimArguments: true } });
  assert.deepEqual(RV.revealCommand("/a/b/x.mp4", "darwin"), { cmd: "open", args: ["-R", "/a/b/x.mp4"], opts: {} });
  assert.deepEqual(RV.revealCommand("/a/b/x.mp4", "linux"), { cmd: "xdg-open", args: ["/a/b"], opts: {} });
  const calls = []; assert.equal(RV.reveal("/a/b/x.mp4", { platform: "linux", spawnFn: (c, a, o) => { calls.push([c, a, o.detached, o.stdio]); return { on() {}, unref() {} }; } }), true); assert.deepEqual(calls, [["xdg-open", ["/a/b"], true, "ignore"]]);
  assert.equal(RV.reveal("/x", { spawnFn: () => { throw new Error("no"); } }), false);
});

console.log("updatePlan.js / updateRun.js — the partial update");
const B = (t) => Buffer.from(t);
const sha1 = (t) => crypto.createHash("sha1").update(t).digest("hex");
/** A fake GitHub: releases = { tag: { "path": "content" } }; `latest` is the tag of the newest release (null = no release, "main" is then the newest). */
function fakeGithub({ releases, latest, main, corrupt = {}, down = false }) {
  const all = { ...releases, ...(main ? { main } : {}) };
  const commitOf = (ref) => sha1("commit:" + ref); const treeOf = (ref) => sha1("tree:" + ref);
  const refOfCommit = (c) => Object.keys(all).find((r) => commitOf(r) === c); const refOfTree = (t) => Object.keys(all).find((r) => treeOf(r) === t);
  const calls = [];
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body, arrayBuffer: async () => (Buffer.isBuffer(body) ? body.buffer.slice(body.byteOffset, body.byteOffset + body.length) : new ArrayBuffer(0)) });
  const fetchFn = async (url) => {
    calls.push(url); if (down) throw new Error("offline");
    let m;
    if (url.endsWith("/releases/latest")) return latest ? reply(200, { tag_name: latest }) : reply(404, {});
    if ((m = /\/commits\/([^/?]+)$/.exec(url))) { const ref = decodeURIComponent(m[1]); return all[ref] ? reply(200, { sha: commitOf(ref), commit: { tree: { sha: treeOf(ref) } } }) : reply(404, {}); }
    if ((m = /\/git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(url))) { const ref = refOfTree(m[1]); return ref ? reply(200, { truncated: false, tree: Object.entries(all[ref]).map(([p, t]) => ({ path: p, type: "blob", sha: UP.gitBlobSha(B(t)) })).concat([{ path: "src", type: "tree", sha: sha1("dir") }]) }) : reply(404, {}); }
    if ((m = /raw\.githubusercontent\.com\/[^/]+\/[^/]+\/([0-9a-f]{40})\/(.+)$/.exec(url))) { const ref = refOfCommit(m[1]); const p = decodeURIComponent(m[2]); if (ref && p in all[ref]) return reply(200, B(corrupt[p] ?? all[ref][p])); return reply(404, {}); }
    return reply(404, {});
  };
  return { fetchFn, calls };
}
const R1 = { "package.json": '{"version":"1.5.1","dependencies":{"a":"1"}}', "src/a.js": "A1\n", "src/b.js": "B1\n", "src/c.js": "C1\n", "removed.js": "R\n", "Awasil Dub.bat": "@echo v1\r\n" };
const R2 = { "package.json": '{"version":"1.5.2","dependencies":{"a":"2"}}', "src/a.js": "A2\n", "src/b.js": "B2\n", "src/c.js": "C1\n", "src/d.js": "D2\n", "Awasil Dub.bat": "@echo v2\r\n", "settings.json": "NOT MINE", "Jobs/x.mp4": "NO", "../evil.js": "NO" };
function folder(files, extra = {}) {
  const dir = tmp(); for (const [p, t] of Object.entries({ ...files, ...extra })) { const f = path.join(dir, ...p.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); } return dir;
}
const snap = (dir) => { const out = {}; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f).split(path.sep).join("/")] = fs.readFileSync(f, "utf8"); } })(dir); return out; };

await test("planUpdate: add / update / edited / skip / same, protected and unsafe paths ignored, nothing is removed, start files last", () => {
  const remote = new Map(Object.entries(R2).map(([p, t]) => [p, UP.gitBlobSha(B(t))])); const base = new Map(Object.entries(R1).map(([p, t]) => [p, UP.gitBlobSha(B(t))]));
  const loc = (t) => UP.localShas(B(t));
  const local = new Map([["package.json", loc(R1["package.json"])], ["src/a.js", loc("A1\n")], ["src/b.js", loc("B1 edited by hand\n")], ["src/c.js", loc("C1 edited\n")], ["Awasil Dub.bat", loc("@echo v1\r\n")], ["settings.json", loc("MINE")]]);
  const plan = UP.planUpdate({ remote, base, local });
  const act = Object.fromEntries(plan.items.map((i) => [i.path, i.action]));
  assert.deepEqual(act, { "Awasil Dub.bat": "update", "package.json": "update", "src/a.js": "update", "src/b.js": "edited", "src/c.js": "skip", "src/d.js": "add" });
  assert.equal(plan.items.at(-1).path, "Awasil Dub.bat", "the start file is applied last"); assert.deepEqual(plan.restartFirst, ["Awasil Dub.bat"]);
  assert.deepEqual(plan.removedUpstream, ["removed.js"]); assert.equal(plan.packagesChanged, true); assert.equal(plan.baseKnown, true);
  assert.ok(!plan.items.some((i) => /settings\.json|Jobs|evil/.test(i.path)));
  // without a known earlier release every differing file is an update (backed up), never "edited"
  const blind = UP.planUpdate({ remote, base: null, local });
  assert.equal(blind.counts.edited, 0); assert.equal(blind.items.find((i) => i.path === "src/b.js").action, "update"); assert.equal(blind.items.find((i) => i.path === "src/c.js").action, "update"); assert.deepEqual(blind.removedUpstream, []);
  // a copy made by git on Windows (CRLF) is the same file
  assert.ok(UP.localShas(B("a\r\nb\r\n")).has(UP.gitBlobSha(B("a\nb\n"))));
  assert.equal(UP.gitBlobSha(B("hello\n")), "ce013625030ba8dba906f756967f9e9ca394464a", "the same value as `git hash-object`");
  for (const bad of ["/etc/passwd", "../x", "a/../b", "C:/x", "a\\b", "", "a//b", "./a"]) assert.equal(UP.isSafePath(bad), false, bad);
  for (const p of ["settings.json", "Jobs/a/b.mp4", "models/x", "voices/v.wav", "agent/task.json", "_backup/1/a", ".awasil-update.json", "node_modules/x/y.js"]) assert.equal(UP.isProtected(p), true, p);
  assert.equal(UP.isProtected("src/models.js"), false);
});

await test("update: only the changed files are fetched; the old ones go to _backup; an edited file stays and the new copy is saved as .new; data is untouched; nothing is deleted", async () => {
  const root = folder(R1, { "src/b.js": "B1 edited by hand\n", "settings.json": "MINE", "Jobs/x/out.mp4": "RESULT", "mine.txt": "my notes" });
  const gh = fakeGithub({ releases: { "v1.5.1": R1, "v1.5.2": R2 }, latest: "v1.5.2" });
  const before = snap(root);
  const look = await UR.runUpdate({ root, current: "1.5.1", fetchFn: gh.fetchFn });
  assert.equal(look.state, "plan"); assert.deepEqual(snap(root), before, "looking changes nothing"); assert.ok(!gh.calls.some((u) => u.includes("raw.githubusercontent")), "looking downloads no file");
  assert.match(look.lines.join("\n"), /3 file\(s\) replaced, 1 added, 1 edited by hand/);
  gh.calls.length = 0;
  const r = await UR.runUpdate({ root, current: "1.5.1", apply: true, fetchFn: gh.fetchFn });
  assert.equal(r.ok, true, r.text); assert.equal(r.state, "updated"); assert.equal(r.restart, true); assert.equal(r.packagesChanged, true);
  const raws = gh.calls.filter((u) => u.includes("raw.githubusercontent")).map((u) => decodeURIComponent(u.split("/").slice(6).join("/"))).sort();
  assert.deepEqual(raws, ["Awasil Dub.bat", "package.json", "src/a.js", "src/b.js", "src/d.js"], "src/c.js did not change: it is not downloaded");
  const now = snap(root);
  assert.equal(now["src/a.js"], "A2\n"); assert.equal(now["src/d.js"], "D2\n"); assert.equal(now["src/c.js"], "C1\n"); assert.equal(now["Awasil Dub.bat"], "@echo v2\r\n");
  assert.equal(now["src/b.js"], "B1 edited by hand\n"); assert.equal(now["src/b.js.new"], "B2\n");
  const bk = "_backup/1.5.1-to-1.5.2/"; assert.equal(now[bk + "src/a.js"], "A1\n"); assert.equal(now[bk + "Awasil Dub.bat"], "@echo v1\r\n"); assert.equal(now[bk + "package.json"], R1["package.json"]);
  assert.equal(now["settings.json"], "MINE"); assert.equal(now["Jobs/x/out.mp4"], "RESULT"); assert.equal(now["mine.txt"], "my notes"); assert.equal(now["removed.js"], "R\n", "a file the release dropped is kept");
  assert.ok(!Object.keys(now).some((k) => k.startsWith("_update_tmp")), "the temporary download folder is gone"); assert.ok(!fs.existsSync(path.join(root, "_update_tmp")));
  const rec = JSON.parse(now[".awasil-update.json"]); assert.equal(rec.version, "1.5.2"); assert.ok(rec.files["src/a.js"] && !rec.files["settings.json"]);
  for (const k of Object.keys(before)) assert.ok(k in now, `${k} still exists`);
  // up to date now → nothing to do
  assert.equal((await UR.runUpdate({ root, current: "1.5.2", apply: true, fetchFn: gh.fetchFn })).state, "current");
  // the next release uses the record: the edited b.js is "edited" again (a second .new), a.js (untouched since) is replaced
  const R3 = { ...R2, "src/a.js": "A3\n", "src/b.js": "B3\n" };
  const gh3 = fakeGithub({ releases: { "v1.5.2": R2, "v1.5.3": { ...R3, "package.json": '{"version":"1.5.3"}' } }, latest: "v1.5.3" });
  const r3 = await UR.runUpdate({ root, current: "1.5.2", apply: true, fetchFn: gh3.fetchFn }); assert.equal(r3.ok, true, r3.text);
  const n3 = snap(root); assert.equal(n3["src/a.js"], "A3\n"); assert.equal(n3["src/b.js"], "B1 edited by hand\n"); assert.equal(n3["src/b.js.new"], "B2\n", "the first .new is never replaced"); assert.equal(n3["src/b.js (2).new"] ?? n3["src/b.js.new (2)"], "B3\n");
});

await test("update: a corrupted download, a lost connection, an unreadable answer → the folder stays exactly as it was and the reason is plain", async () => {
  const mk = () => folder(R1);
  let root = mk(); let before = snap(root);
  let r = await UR.runUpdate({ root, current: "1.5.1", apply: true, fetchFn: fakeGithub({ releases: { "v1.5.1": R1, "v1.5.2": R2 }, latest: "v1.5.2", corrupt: { "src/a.js": "TAMPERED" } }).fetchFn });
  assert.equal(r.ok, false); assert.match(r.text, /src\/a\.js did not arrive intact/); assert.deepEqual(snap(root), before); assert.ok(!fs.existsSync(path.join(root, "_update_tmp")));
  r = await UR.runUpdate({ root, current: "1.5.1", apply: true, fetchFn: fakeGithub({ releases: {}, latest: null, down: true }).fetchFn });
  assert.equal(r.ok, false); assert.match(r.text, /Could not look up the newest release/); assert.deepEqual(snap(root), before);
  // no release published yet → main is the newest; main with the same version → nothing to do
  r = await UR.runUpdate({ root, current: "1.5.1", fetchFn: fakeGithub({ releases: { "v1.5.1": R1 }, latest: null, main: R2 }).fetchFn }); assert.equal(r.state, "plan"); assert.equal(r.latest, "1.5.2");
  r = await UR.runUpdate({ root, current: "1.5.1", fetchFn: fakeGithub({ releases: { "v1.5.1": R1 }, latest: "v1.5.1" }).fetchFn }); assert.equal(r.state, "current");
  r = await UR.runUpdate({ root, current: "1.9.0", fetchFn: fakeGithub({ releases: { "v1.5.1": R1 }, latest: "v1.5.1" }).fetchFn }); assert.equal(r.state, "ahead");
});

await test("update: a file that cannot be put in place → what was already done is undone (the originals come back), and the folder is as before", async () => {
  const root = folder(R1); const before = snap(root);
  const gh = fakeGithub({ releases: { "v1.5.1": R1, "v1.5.2": R2 }, latest: "v1.5.2" });
  const real = fs.renameSync; let n = 0; let thrown = false;
  fs.renameSync = (a, b) => { if (!thrown && String(b).endsWith(path.join("src", "b.js")) && !String(b).includes("_backup")) { thrown = true; throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); } n++; return real(a, b); };
  let r; try { r = await UR.runUpdate({ root, current: "1.5.1", apply: true, fetchFn: gh.fetchFn }); } finally { fs.renameSync = real; }
  assert.equal(r.ok, false); assert.match(r.text, /was not applied.*put back/);
  const after = snap(root); for (const k of Object.keys(before)) assert.equal(after[k], before[k], `${k} is as before`);
  assert.ok(!("src/d.js" in after), "a file this update had added is gone again"); assert.ok(n > 0);
});

await test("update: the installed release is read from its tag when there is no record; when that is unknown too, every differing file is replaced WITH a backup", async () => {
  const root = folder(R1, { "src/b.js": "B1 edited by hand\n" });
  const gh = fakeGithub({ releases: { "v1.5.2": R2 }, latest: "v1.5.2" }); // no tag for 1.5.1 at all
  const r = await UR.runUpdate({ root, current: "1.5.1", apply: true, fetchFn: gh.fetchFn }); assert.equal(r.ok, true, r.text);
  const now = snap(root); assert.equal(now["src/b.js"], "B2\n"); assert.equal(now["_backup/1.5.1-to-1.5.2/src/b.js"], "B1 edited by hand\n", "the person's edit is in the backup");
  assert.match(r.lines.join("\n"), /could not be looked up/);
});

await test("the update is offered in Settings (check for a new version), in agent mode (update, plan first) and never talks to any other host", () => {
  const idx = read("src/index.js"); const ag = read("src/agent/protocol.js"); const run = read("src/utils/updateRun.js");
  assert.match(idx, /updateScreen\(/); assert.match(ag, /"update"/); assert.match(read("src/agent/start.js"), /updateScreen\(\{ current: VERSION, mode: task\.apply === true/);
  assert.deepEqual([...new Set((run.match(/https:\/\/[a-z.]+/g) || []))].sort(), ["https://api.github.com", "https://raw.githubusercontent.com"]);
  assert.match(read(".gitignore"), /_backup\//); assert.match(read(".gitignore"), /\.awasil-update\.json/);
});

console.log("mcp/server.js — the MCP server (talked to directly, without a process)");
const rpc = (srv, method, params, id = 1) => srv.handle({ jsonrpc: "2.0", id, method, params });
const body = (r) => JSON.parse(r.result.content[0].text);
function mcpWith(handlers) { const session = S.createSession(); const srv = MS.createMcpServer({ handlers, session, version: "9.9.9", wait: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))) }); return { srv, session }; }

await test("handshake: the asked protocol version is answered when supported (else the newest); notifications get no answer; unknown methods and tools are errors", async () => {
  const { srv } = mcpWith({});
  let r = await rpc(srv, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "x", version: "1" } });
  assert.equal(r.result.protocolVersion, "2024-11-05"); assert.equal(r.result.serverInfo.name, "awasil-dub"); assert.equal(r.result.serverInfo.version, "9.9.9"); assert.ok(r.result.capabilities.tools); assert.match(r.result.instructions, /awasil_status/);
  assert.equal((await rpc(srv, "initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion, "2025-06-18");
  assert.equal(await srv.handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  assert.deepEqual((await rpc(srv, "ping")).result, {});
  assert.equal((await rpc(srv, "nope")).error.code, -32601); assert.equal((await rpc(srv, "tools/call", { name: "awasil_nope" })).error.code, -32602); assert.equal((await rpc(srv, "tools/call", {})).error.code, -32602);
  assert.equal((await srv.handle(null)).error.code, -32600);
});
await test("tools: every tool has a schema and a description; each maps to an agent action; none can destroy or delete", async () => {
  const { srv } = mcpWith({}); const list = (await rpc(srv, "tools/list")).result.tools;
  assert.deepEqual(list.map((t) => t.name).sort(), ["awasil_answer", "awasil_check", "awasil_dub", "awasil_get_settings", "awasil_list_jobs", "awasil_list_results", "awasil_menu", "awasil_set_key", "awasil_set_settings", "awasil_status", "awasil_transcript", "awasil_update", "awasil_version_check"]);
  for (const t of list) { assert.equal(t.inputSchema.type, "object"); assert.ok(t.description.length > 20, t.name); assert.equal(t.annotations.destructiveHint, false, t.name); assert.ok(!/destroy|uninstall|erase|wipe|delete/i.test(t.name), t.name); }
  const { ACTIONS } = await import("../src/agent/protocol.js");
  for (const t of TOOLS) if (t.action) assert.ok(ACTIONS.includes(t.action), t.action);
  for (const a of ACTIONS) assert.ok(TOOLS.some((t) => t.action === a), `${a} has a tool`);
});
await test("a quick action answers with its result; a bad call is an error result with the reason; the key never shows in the state", async () => {
  const seen = [];
  const { srv } = mcpWith({ "get-settings": async () => ({ ok: true, text: "Current settings.", settings: { a: 1 } }), "set-key": async (t) => { seen.push(t.value); return { ok: true, text: "saved" }; }, dub: async () => ({ ok: true, text: "x" }) });
  let r = await rpc(srv, "tools/call", { name: "awasil_get_settings", arguments: {} }); let b = body(r); assert.equal(r.result.isError, undefined); assert.equal(b.busy, false); assert.deepEqual(b.lastResult.settings, { a: 1 }); assert.match(b.next, /Finished/);
  r = await rpc(srv, "tools/call", { name: "awasil_dub", arguments: {} }); assert.equal(r.result.isError, true); assert.match(body(r).error, /needs "file"/);
  r = await rpc(srv, "tools/call", { name: "awasil_dub", arguments: { file: "a.mp4", lipsync: "magic" } }); assert.match(body(r).error, /lipsync/);
  r = await rpc(srv, "tools/call", { name: "awasil_set_key", arguments: { provider: "deepseek", value: "sk-secret-123" } }); assert.deepEqual(seen, ["sk-secret-123"]);
  assert.ok(!JSON.stringify(body(r)).includes("sk-secret-123") && !JSON.stringify(body(await rpc(srv, "tools/call", { name: "awasil_status", arguments: {} }))).includes("sk-secret-123"));
});
await test("a long task answers at once; a second task is refused while it runs; status shows the question; answers go through; destroying is refused; the result arrives", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const { srv, session } = mcpWith({ dub: async () => { const v = await session.ask({ type: "menu", message: "Which voice?", choices: [{ name: "Anna", value: "a" }, { name: "Destroy the tool", value: "d", danger: true }] }); await gate; return { ok: true, text: `Done with ${v}.` }; }, "list-jobs": async () => ({ ok: true, text: "0", jobs: [] }) });
  let b = body(await rpc(srv, "tools/call", { name: "awasil_dub", arguments: { file: "a.mp4", translateProvider: "deepseek", voiceProvider: "elevenlabs" } }));
  assert.equal(b.busy, true); assert.equal(b.question.message, "Which voice?"); assert.match(b.next, /awasil_answer/); assert.equal(b.question.choices[1].blocked.length > 0, true);
  const busy = await rpc(srv, "tools/call", { name: "awasil_list_jobs", arguments: {} }); assert.equal(busy.result.isError, true); assert.match(body(busy).error, /A task is running \(dub\)/);
  const bad = await rpc(srv, "tools/call", { name: "awasil_answer", arguments: { id: b.question.id, value: 1 } }); assert.equal(bad.result.isError, true); assert.match(body(bad).error, /destroys the tool/);
  assert.equal(session.pending, true, "the question is still open");
  assert.equal((await rpc(srv, "tools/call", { name: "awasil_answer", arguments: { id: 99, value: 0 } })).result.isError, true);
  b = body(await rpc(srv, "tools/call", { name: "awasil_answer", arguments: { id: b.question.id, value: 0 } })); assert.equal(b.question, null); assert.equal(b.busy, true); assert.match(b.next, /Still running/);
  release(); await new Promise((r) => setTimeout(r, 30));
  b = body(await rpc(srv, "tools/call", { name: "awasil_status", arguments: {} })); assert.equal(b.busy, false); assert.equal(b.lastResult.text, "Done with a."); assert.ok(b.lastLines.some((l) => /Anna/.test(l)));
  assert.equal((await rpc(srv, "tools/call", { name: "awasil_answer", arguments: { id: 1, value: 0 } })).result.isError, true, "no question is waiting any more");
  const t = body(await rpc(srv, "tools/call", { name: "awasil_transcript", arguments: { lines: 3 } })); assert.ok(t.lines.length <= 3);
});
await test("a task that throws is a failed result, not a crashed server", async () => {
  const { srv } = mcpWith({ check: async () => { throw new Error("boom"); } });
  const r = await rpc(srv, "tools/call", { name: "awasil_check", arguments: {} }); assert.equal(r.result.isError, true); assert.match(body(r).lastResult.text, /The task stopped: boom/);
  assert.equal((await rpc(srv, "ping")).result !== undefined, true);
});
await test("stdio: one JSON message per line in, one per line out; a broken line is a parse error and the server goes on; the end of input ends it", async () => {
  const { srv } = mcpWith({}); const input = new PassThrough(); const out = [];
  const done = MS.serveStdio({ server: srv, input, write: (l) => out.push(l) });
  input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\nnot json\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":3,"meth'); input.write('od":"ping"}'); input.end();
  await done;
  const msgs = out.map((l) => { assert.ok(l.endsWith("\n") && !l.slice(0, -1).includes("\n")); return JSON.parse(l); });
  assert.deepEqual(msgs.map((m) => m.id ?? "x").sort(), [1, 2, 3, null].map((x) => x ?? "x").sort()); assert.equal(msgs.find((m) => m.id === null).error.code, -32700); assert.equal(msgs.find((m) => m.id === 2).result.tools.length, 13);
});
await test("MCP is wired: --mcp starts it, --mcp-config prints the settings line, the Windows helper copies it; the guide explains it", () => {
  const idx = read("src/index.js"); assert.match(idx, /argv\.includes\("--mcp"\)/); assert.match(idx, /argv\.includes\("--mcp-config"\)/);
  const start = read("src/mcp/start.js"); assert.match(start, /process\.stdout\.write = /); assert.match(start, /setAgentMode\(true\)/);
  const bat = fs.readFileSync(path.join(root, "Awasil Dub (MCP setup).bat"), "utf8"); assert.ok(bat.includes("\r\n") && !/[^\r]\n/.test(bat), "CRLF"); assert.match(bat, /--mcp-config/); assert.match(bat, /clip/);
  assert.match(read("USER_GUIDE.md"), /MCP server/);
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
