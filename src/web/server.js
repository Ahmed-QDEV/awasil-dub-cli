// server.js — v1.5.0: the local web server of the web frontend. It listens on 127.0.0.1 ONLY, needs a random token in every request, checks the Host
// header (against DNS-rebinding) and the Origin of every POST. It sends file contents only for the results preview (v1.5.2, media.js: the audio/video files of a
// job's output/ folder and the job's recorded original, nothing else); for the file chooser it sends folder listings only.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { listResults, resolveMedia, parseRange } from "./media.js";
import { reveal as defaultReveal } from "./reveal.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const HTML_FILE = path.join(here, "index.html");

/** The command that opens a page in the person's default browser, per platform. Pure. */
export function openCommand(url, platform = process.platform) {
  if (platform === "win32") return { cmd: "cmd", args: ["/c", "start", "", url] };
  if (platform === "darwin") return { cmd: "open", args: [url] };
  return { cmd: "xdg-open", args: [url] };
}
export function openBrowser(url, { platform = process.platform, run = spawn } = {}) {
  try { const c = openCommand(url, platform); const ch = run(c.cmd, c.args, { stdio: "ignore", detached: true }); ch.on?.("error", () => {}); ch.unref?.(); return true; } catch { return false; }
}

/** Lists one folder for the file chooser: folders first, then the files whose extension is accepted. dir "" = the start (the home folder; on Windows the drives). */
export function listFolder(dir, exts = [], { home = os.homedir(), platform = process.platform, existsDrive = (d) => fs.existsSync(d) } = {}) {
  if (!dir && platform === "win32") {
    const drives = []; for (const c of "CDEFGHIJKLMNOPQRSTUVWXYZ") { const d = `${c}:\\`; if (existsDrive(d)) drives.push({ name: d, path: d, dir: true }); }
    return { ok: true, dir: "", parent: null, entries: [{ name: "Home folder", path: home, dir: true }, ...drives] };
  }
  const target = path.resolve(dir || home);
  let names;
  try { names = fs.readdirSync(target, { withFileTypes: true }); } catch (e) { return { ok: false, error: `Cannot open ${target}: ${e.code || e.message}` }; }
  const ok = new Set(exts.map((x) => x.toLowerCase()));
  const entries = [];
  for (const d of names) {
    if (d.name.startsWith(".")) continue;
    const p = path.join(target, d.name);
    if (d.isDirectory()) entries.push({ name: d.name, path: p, dir: true });
    else if (d.isFile() && (!ok.size || ok.has(path.extname(d.name).toLowerCase()))) { let size = 0; try { size = fs.statSync(p).size; } catch { /* vanished */ } entries.push({ name: d.name, path: p, dir: false, size }); }
  }
  entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) : a.dir ? -1 : 1));
  const parent = path.dirname(target) === target ? (platform === "win32" ? "" : null) : path.dirname(target);
  return { ok: true, dir: target, parent, entries };
}

/**
 * @param {{session: ReturnType<import("./session.js").createSession>, port?: number, token?: string, html?: () => string, jobsDir?: string|null, reveal?: (file:string)=>boolean}} o  jobsDir: the Jobs folder the results preview reads (null = no preview)
 * @returns {Promise<{url:string, port:number, token:string, close:()=>Promise<void>, bye:()=>void}>}
 */
export function startWebServer({ session, port = 0, token = crypto.randomBytes(16).toString("hex"), html = () => fs.readFileSync(HTML_FILE, "utf8"), jobsDir = null, reveal = defaultReveal }) {
  const clients = new Set();
  let boundPort = 0;
  const hostOk = (h) => h === `127.0.0.1:${boundPort}` || h === `localhost:${boundPort}`;
  const json = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (!hostOk(req.headers.host || "")) { res.writeHead(403); return res.end("Forbidden"); }
    if (u.searchParams.get("t") !== token) { res.writeHead(403); return res.end("Open the address the tool printed (it contains the key)."); }
    if (req.method === "POST") {
      const origin = req.headers.origin;
      if (origin && origin !== `http://127.0.0.1:${boundPort}` && origin !== `http://localhost:${boundPort}`) { res.writeHead(403); return res.end("Forbidden"); }
    }
    if (req.method === "GET" && u.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(html().replace("__TOKEN__", token));
    }
    if (req.method === "GET" && u.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send("snapshot", session.snapshot());
      const off = session.subscribe((ev) => send(ev.type, ev));
      const beat = setInterval(() => res.write(": keep-alive\n\n"), 15000); beat.unref?.();
      const c = { res, send }; clients.add(c);
      req.on("close", () => { off(); clearInterval(beat); clients.delete(c); });
      return undefined;
    }
    if (req.method === "POST" && u.pathname === "/api/answer") {
      let body = ""; req.on("data", (d) => { body += d; if (body.length > 1e6) req.destroy(); });
      req.on("end", () => { try { const j = JSON.parse(body || "{}"); json(res, 200, session.answer(j.id, j.value)); } catch { json(res, 400, { ok: false, error: "Bad request" }); } });
      return undefined;
    }
    if (req.method === "POST" && u.pathname === "/api/reveal") {
      // "Show in folder": opens the file manager on this computer for a result the page may show (the same strict check as for playing it)
      let body = ""; req.on("data", (d) => { body += d; if (body.length > 1e5) req.destroy(); });
      req.on("end", () => {
        let j; try { j = JSON.parse(body || "{}"); } catch { return json(res, 400, { ok: false, error: "Bad request" }); }
        const m = lookup(String(j.job || ""), String(j.file || ""));
        if (!m) return json(res, 404, { ok: false, error: "That file is not available." });
        return json(res, 200, reveal(m.file) ? { ok: true, path: m.file } : { ok: false, error: "The folder could not be opened. The path is shown under the player." });
      });
      return undefined;
    }
    if (req.method === "GET" && u.pathname === "/api/log") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      return res.end(session.transcriptText());
    }
    if (req.method === "GET" && u.pathname === "/api/ls") {
      const ext = (u.searchParams.get("ext") || "").split(",").filter(Boolean);
      return json(res, 200, listFolder(u.searchParams.get("dir") || "", ext));
    }
    if (req.method === "GET" && u.pathname === "/api/results") return json(res, 200, { ok: true, jobs: jobsDir ? listResults(jobsDir) : [] });
    if ((req.method === "GET" || req.method === "HEAD") && u.pathname === "/media") return sendMedia(req, res, u);
    res.writeHead(404); res.end("Not found");
    return undefined;
  });

  /** A result or original of a job, or (v1.7.0) a picture the session handed over. */
  function lookup(job, file) {
    if (job !== "@image") return jobsDir ? resolveMedia(jobsDir, job, file) : null;
    const picture = session.imageFile(file);
    try { return picture ? { file: picture, size: fs.statSync(picture).size, type: "image/png" } : null; } catch { return null; }
  }

  /** One result (or the original) of a job, in pieces when the browser asks for a Range (needed to play and to jump around in a video). */
  function sendMedia(req, res, u) {
    const m = lookup(u.searchParams.get("job") || "", u.searchParams.get("file") || "");
    if (!m) { res.writeHead(404); return res.end("Not found"); }
    const range = parseRange(req.headers.range, m.size);
    if (range === "invalid") { res.writeHead(416, { "content-range": `bytes */${m.size}` }); return res.end(); }
    const head = { "content-type": m.type, "accept-ranges": "bytes", "cache-control": "no-store" };
    if (u.searchParams.get("dl")) head["content-disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(m.file))}`;
    const piece = range ? { start: range.start, end: range.end } : { start: 0, end: Math.max(0, m.size - 1) };
    res.writeHead(range ? 206 : 200, { ...head, "content-length": m.size ? piece.end - piece.start + 1 : 0, ...(range ? { "content-range": `bytes ${piece.start}-${piece.end}/${m.size}` } : {}) });
    if (req.method === "HEAD" || !m.size) return res.end();
    const rs = fs.createReadStream(m.file, piece);
    rs.on("error", () => res.destroy());
    res.on("close", () => rs.destroy());
    return rs.pipe(res);
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      boundPort = server.address().port;
      resolve({
        url: `http://127.0.0.1:${boundPort}/?t=${token}`, port: boundPort, token,
        bye: () => clients.forEach((c) => { try { c.send("bye", {}); } catch { /* closed */ } }),
        close: () => new Promise((r) => { clients.forEach((c) => c.res.end()); server.close(() => r()); server.closeAllConnections?.(); }),
      });
    });
  });
}
