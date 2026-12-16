// http.js — one place for every web call: timeout, retries with back-off on 429/5xx/network
// errors, and error messages that never contain the API key.
import config from "../config.js";
import { AppError } from "../utils/AppError.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Batch v0.11.0: the HTTP status travels with the error (402 "plan/payment required" must stop a lip-sync run, 422 means "this clip is refused" — different reactions)
const fail = (message, code, status) => Object.assign(new AppError(message, code), { status });

/**
 * @returns {Promise<{status:number, headers:Headers, buffer:Buffer, text:()=>string}>}
 * Throws AppError: code API_AUTH (401/403 — fatal, do not retry), API_HTTP (other 4xx), API_UNAVAILABLE (gave up).
 */
export async function request(url, { method = "POST", headers = {}, body, label = "API", retries: retriesOpt, timeoutMs: timeoutOpt } = {}) {
  // v1.3.0: a quick check (ping.js, the update check) asks for a short timeout and fewer tries; everything else keeps the settings of config.http
  const { baseDelayMs } = config.http;
  const retries = Number.isInteger(retriesOpt) ? retriesOpt : config.http.retries;
  const timeoutMs = Number.isFinite(timeoutOpt) ? timeoutOpt : config.http.timeoutMs;
  // Any credential we send is masked if a server echoes it back in an error body.
  const secrets = Object.entries(headers)
    .filter(([k]) => /key|auth|token/i.test(k))
    .map(([, v]) => String(v).replace(/^Bearer\s+/i, ""))
    .filter((v) => v.length >= 8);
  const redact = (t) => secrets.reduce((a, sec) => a.split(sec).join("***"), t);
  let lastErr = "";
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method, headers, body, signal: controller.signal });
      const buffer = Buffer.from(await res.arrayBuffer());
      const text = () => buffer.toString("utf8");
      if (res.ok) return { status: res.status, headers: res.headers, buffer, text };
      const snippet = redact(text().slice(0, 300).replace(/\s+/g, " "));
      if (res.status === 401 || res.status === 403) throw fail(`${label}: access refused (${res.status}). Check the API key / plan. ${snippet}`, "API_AUTH", res.status);
      if (res.status === 429 || res.status >= 500) {
        lastErr = `${res.status} ${snippet}`;
        const wait = Number(res.headers.get("retry-after")) * 1000 || baseDelayMs * 2 ** attempt;
        if (attempt < retries) await sleep(Math.min(wait, 30_000));
        continue;
      }
      throw fail(`${label}: ${res.status} ${snippet}`, "API_HTTP", res.status);
    } catch (e) {
      if (e instanceof AppError) throw e;
      lastErr = e.name === "AbortError" ? `timed out after ${Math.round(timeoutMs / 1000)}s` : e.message;
      if (attempt < retries) await sleep(baseDelayMs * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new AppError(`${label}: unavailable after ${retries + 1} tries (${lastErr}).`, "API_UNAVAILABLE");
}

export async function postJson(url, headers, body, label) {
  const r = await request(url, { headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), label });
  try {
    return JSON.parse(r.text());
  } catch {
    throw new AppError(`${label}: the reply was not valid JSON.`, "API_BAD_REPLY");
  }
}
