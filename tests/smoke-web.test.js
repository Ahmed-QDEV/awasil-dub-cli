// v1.5.0: the web frontend end to end — the real tool (stubbed chalk/inquirer) run with --web, driven by a client that does what the page does:
// reads the server-sent events, answers questions by index, fetches the full transcript.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dub-smokeweb-"));
const proj = path.join(tmp, "proj");
fs.cpSync(path.join(root, "src"), path.join(proj, "src"), { recursive: true });
fs.cpSync(path.join(here, "stubs"), path.join(proj, "node_modules"), { recursive: true });
fs.writeFileSync(path.join(proj, "package.json"), JSON.stringify({ type: "module" }));
process.env.JOBS_DIR = path.join(tmp, "Jobs");
process.env.DUB_SETTINGS_PATH = path.join(tmp, "settings.json");
process.env.AWASIL_SETTINGS_PATH = path.join(tmp, "keys.json");
fs.writeFileSync(process.env.AWASIL_SETTINGS_PATH, "{}");
globalThis.__ANSWERS = []; // the terminal stub must never be asked: everything goes to the page

const { main } = await import(pathToFileURL(path.join(proj, "src", "index.js")).href);
let url = null; const printed = [];
const done = main({ argv: ["--web"], port: 0, openBrowser: (u) => { url = u; return true; }, print: (t) => printed.push(t) });
for (let i = 0; i < 100 && !url; i++) await new Promise((r) => setTimeout(r, 20));
assert.ok(url && /^http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]{32}$/.test(url), String(url));
const u = new URL(url); const base = u.origin; const T = u.searchParams.get("t");
assert.match(printed.join("\n"), /Keep this window open/);

// ---- protection: no key, a wrong key, a foreign Host header
assert.equal((await fetch(`${base}/`)).status, 403);
assert.equal((await fetch(`${base}/api/log?t=wrong`)).status, 403);
const hostile = await new Promise((resolve) => { import("node:http").then(({ default: http }) => http.get({ host: "127.0.0.1", port: u.port, path: `/api/log?t=${T}`, headers: { host: "evil.example" } }, (r) => resolve(r.statusCode))); });
assert.equal(hostile, 403, "a request with a foreign Host header is refused");
const page = await fetch(url); assert.equal(page.status, 200);
const html = await page.text(); assert.ok(html.includes(`const TOKEN = "${T}"`) && html.includes("Copy terminal"), "the page carries the key and the copy button");

// ---- a client that behaves like the page
const events = []; const waiters = [];
const ctl = new AbortController();
(async () => {
  const res = await fetch(`${base}/events?t=${T}`, { signal: ctl.signal });
  const dec = new TextDecoder(); let buf = "";
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i; while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const ev = /^event: (.*)$/m.exec(block)?.[1]; const data = /^data: (.*)$/m.exec(block)?.[1];
      if (ev && data) { events.push({ ev, data: JSON.parse(data) }); waiters.splice(0).forEach((w) => w()); }
    }
  }
})().catch(() => {});
const until = async (pred, what) => { for (let i = 0; i < 300; i++) { const hit = pred(); if (hit) return hit; await new Promise((r) => { waiters.push(r); setTimeout(r, 20); }); } assert.fail("timed out: " + what); };
let seen = 0;
const nextAsk = async () => { const e = await until(() => events.slice(seen).find((x) => x.ev === "ask" || (x.ev === "snapshot" && x.data.pending)), "a question"); seen = events.indexOf(e) + 1; return e.ev === "ask" ? e.data.ask : e.data.pending; };
const reply = async (id, value) => (await fetch(`${base}/api/answer?t=${T}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, value }) })).json();

// v1.5.5: the first start asks the three language questions in the page too (each can be skipped; nothing is saved by skipping)
const w1 = await nextAsk(); assert.equal(w1.type, "menu"); assert.match(w1.message, /^1 of 3 — Which language is spoken/);
assert.match(w1.choices.at(-1).name, /^Skip/);
await reply(w1.id, w1.choices.length - 1);
const w2 = await nextAsk(); assert.match(w2.message, /^Language to dub INTO/); assert.match(w2.choices.at(-1).name, /Cancel/);
await reply(w2.id, w2.choices.length - 1);
const w3 = await nextAsk(); assert.match(w3.message, /^3 of 3 — Is there anything/); assert.match(w3.choices[0].name, /^Quranic verses/);
await reply(w3.id, w3.choices.length - 1);

const main1 = await nextAsk();
assert.equal(main1.type, "menu"); assert.match(main1.message, /What do you want to do/);
assert.deepEqual(main1.choices.map((c) => c.name.split(/\s/)[0]), ["Transcribe", "Review", "I", "Text", "Video", "Do", "Settings", "Quit"]);
assert.ok(main1.choices.every((c) => !("value" in c)), "the page never gets the values behind the options");

// a wrong answer is refused, nothing happens
assert.equal((await reply(main1.id, 99)).ok, false);
assert.equal((await reply(main1.id + 5, 0)).ok, false, "an answer to a question that is not open is refused");

// Settings → one open list: sections with a heading (shown above their first option), the three language questions first, the red destroy entry last but one
assert.equal((await reply(main1.id, 6)).ok, true);
const set1 = await nextAsk(); assert.equal(set1.message, "Settings");
assert.equal(set1.choices.at(-2).danger, true); assert.match(set1.choices.at(-2).name, /^Destroy the tool/);
assert.ok(set1.choices.slice(0, 5).every((c) => !c.danger));
assert.deepEqual(set1.choices.slice(0, 3).map((c) => c.name.split(":")[0]), ["Language of the recording (translated and dubbed)", "Language to dub INTO (target)", "Kept exactly as recorded, not dubbed"]);
assert.match(set1.choices[0].heading, /^Languages/, "the first option carries the heading of its section");
assert.ok(!("heading" in set1.choices[1]), "only the first option of a section carries the heading");
const headings = set1.choices.filter((c) => c.heading).map((c) => c.heading);
assert.ok(headings.length >= 4 && new Set(headings).size === headings.length, headings.join(" | "));
// an entry opens its own screen directly (no group to open first) → back → back → Quit
const vi = set1.choices.findIndex((c) => /^Saved voices for the voice copy/.test(c.name)); assert.ok(vi >= 0, "a saved-voices entry exists");
await reply(set1.id, vi); const g3 = await nextAsk(); assert.match(g3.message, /Saved voices/);
await reply(g3.id, g3.choices.length - 1); const set2 = await nextAsk(); assert.equal(set2.message, "Settings");
await reply(set2.id, set2.choices.length - 1); const main2 = await nextAsk(); assert.match(main2.message, /What do you want to do/);

// the full transcript (what the corner button copies): lines, questions AND answers, in order
const txt = await (await fetch(`${base}/api/log?t=${T}`)).text();
for (const part of ["AWASIL DUB CLI", "The tool started at", "? What do you want to do?", "Welcome — three quick questions", "? 1 of 3 — Which language is spoken", "> Settings", "? Saved voices", "> ← Back"]) assert.ok(txt.includes(part), part + "\n" + txt.slice(0, 600));
assert.ok(txt.indexOf("> Settings") < txt.indexOf("? Saved voices"));

// the file chooser lists folders and only the accepted files; the page cannot read file contents
fs.mkdirSync(path.join(tmp, "Videos")); fs.writeFileSync(path.join(tmp, "Videos", "a.mp4"), "x"); fs.writeFileSync(path.join(tmp, "Videos", "notes.txt"), "x"); fs.writeFileSync(path.join(tmp, "Videos", ".hidden.mp4"), "x");
const ls = await (await fetch(`${base}/api/ls?t=${T}&dir=${encodeURIComponent(path.join(tmp, "Videos"))}&ext=.mp4,.mp3`)).json();
assert.deepEqual(ls.entries.map((e) => e.name), ["a.mp4"]); assert.equal(ls.parent, tmp);
assert.equal((await (await fetch(`${base}/api/ls?t=${T}&dir=${encodeURIComponent(path.join(tmp, "nope"))}`)).json()).ok, false);

// a page opened later (a reload) gets everything again, including the open question
const snap = await (async () => { const c2 = new AbortController(); const r = await fetch(`${base}/events?t=${T}`, { signal: c2.signal }); const rd = r.body.getReader(); const { value } = await rd.read(); c2.abort(); return new TextDecoder().decode(value); })();
assert.match(snap, /^event: snapshot/); assert.ok(snap.includes("What do you want to do?") && snap.includes('"pending":{'));

// Quit → the page is told, the server stops, main returns
await reply(main2.id, 7);
await until(() => events.find((e) => e.ev === "bye"), "the bye event");
await done;
ctl.abort();
await assert.rejects(() => fetch(`${base}/api/log?t=${T}`), "the server is stopped after Quit");
assert.ok(!/Unscripted/.test(JSON.stringify(globalThis.__LOG || [])));
console.log("smoke-web test passed — keyed local server (bad key / foreign host refused) → the three welcome questions (skipped) → page questions by index (no values leaked) → open settings list with headings and the red destroy entry → full transcript with answers → file chooser → reload snapshot → Quit stops the server");
