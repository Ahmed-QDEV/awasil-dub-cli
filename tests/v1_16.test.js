// v1.7.0: the preview picture of the captions screen is shown in the web page — only pictures the session handed over can be asked for.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSession } from "../src/web/session.js";
import { startWebServer } from "../src/web/server.js";

let passed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.log(`  ✗ ${name}\n    ${e.stack || e}`); process.exitCode = 1; } }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubimg-"));
const picture = path.join(dir, "preview.png");
const secret = path.join(dir, "keys.json");
fs.writeFileSync(picture, "PNGDATA");
fs.writeFileSync(secret, "{}");

await test("a session hands over PNG files only, by number", () => {
  const session = createSession();
  assert.equal(session.image(secret, "Preview"), null);
  assert.equal(session.image(path.join(dir, "missing.png"), "Preview"), null);
  const entry = session.image(picture, "Preview");
  assert.deepEqual([entry.media.items[0].job, entry.media.items[0].file, entry.media.items[0].kind], ["@image", "0", "image"]);
  assert.match(entry.text, /Preview: .*preview\.png/);
  assert.equal(session.imageFile("0"), fs.realpathSync(picture));
  for (const bad of ["1", "-1", "0.0", "", "../keys.json", secret]) assert.equal(session.imageFile(bad), null, bad);
});

await test("the server serves a handed-over picture with the key, and nothing else", async () => {
  const session = createSession();
  session.image(picture, "Preview");
  const shown = [];
  const srv = await startWebServer({ session, token: "k", reveal: (f) => { shown.push(f); return true; } });
  try {
    const base = new URL(srv.url).origin;
    const ok = await fetch(`${base}/media?t=k&job=%40image&file=0`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/png");
    assert.equal(await ok.text(), "PNGDATA");
    assert.equal((await fetch(`${base}/media?t=no&job=%40image&file=0`)).status, 403);
    assert.equal((await fetch(`${base}/media?t=k&job=%40image&file=1`)).status, 404);
    assert.equal((await fetch(`${base}/media?t=k&job=%40image&file=${encodeURIComponent(secret)}`)).status, 404);
    const r = await fetch(`${base}/api/reveal?t=k`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "@image", file: "0" }) });
    assert.equal(r.status, 200);
    assert.deepEqual(shown, [fs.realpathSync(picture)]);
  } finally {
    await srv.close();
  }
});

await test("the page draws a picture for it and its script parses", () => {
  const html = fs.readFileSync(new URL("../src/web/index.html", import.meta.url), "utf8");
  assert.match(html, /it\.kind === "image"/);
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(m[1]);
});

console.log(`v1.7.0: ${passed} tests passed`);
process.exit(process.exitCode ?? 0);
