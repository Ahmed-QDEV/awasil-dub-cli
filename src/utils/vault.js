// vault.js — v1.5.4: API keys and the other text values are kept ENCRYPTED, never as readable text.
//
//   • Every value is sealed with AES-256-GCM (authenticated: a changed or foreign file is refused, never half-read). A fresh random nonce is used for every write.
//   • The 256-bit data key is random and is never stored in the clear on Windows: it is wrapped by the Windows account (DPAPI, CurrentUser scope, with an application-specific
//     entropy), so only the same person on the same computer can open it. On other systems (and if Windows refuses) the key is a separate file readable by its owner only.
//   • Nothing here prints. A store that cannot be opened is never overwritten: it is moved aside under a new name first.
//
// Key material: `<home>/.awasil-cli-vault-key` · stores: the API keys `<home>/.awasil-cli-vault` (shared by every copy of the tool) and, per copy of the tool, the other private
// text settings beside settings.json. Both stores use the same key.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const AAD = Buffer.from("awasil-vault-v1");
const ENTROPY_B64 = Buffer.from("awasil-dub-cli/data-key/v1").toString("base64");
const FORMAT = 1;

export class VaultError extends Error {
  /** @param {string} message @param {"UNREADABLE"|"FOREIGN_KEY"|"NO_KEY_STORE"} code */
  constructor(message, code) { super(message); this.name = "VaultError"; this.code = code; }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// the cipher
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/** Seals any JSON value. @param {unknown} value @param {Buffer} key 32 bytes */
export function seal(value, key, randomBytes = crypto.randomBytes) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("The data key must be 32 bytes.");
  const nonce = randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(AAD);
  const data = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return { format: FORMAT, alg: "aes-256-gcm", nonce: nonce.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}

/** Opens a sealed value. Throws VaultError("UNREADABLE") for a wrong key, a changed file or anything that is not a sealed value. */
export function open(env, key) {
  try {
    if (!env || env.format !== FORMAT || env.alg !== "aes-256-gcm") throw new Error("unknown format");
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(env.nonce, "base64"));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(env.tag, "base64"));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(env.data, "base64")), d.final()]).toString("utf8"));
  } catch {
    throw new VaultError("The stored values could not be opened (a different key, a different computer or a changed file).", "UNREADABLE");
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// where the data key is kept
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
const PS = "powershell.exe";
const psRun = (script, b64) => execFileSync(PS, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
  encoding: "utf8", windowsHide: true, timeout: 20_000, env: { ...process.env, AWASIL_B64: b64, AWASIL_ENT: ENTROPY_B64 },
}).trim();
const PS_PROTECT = "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String($env:AWASIL_B64), [Convert]::FromBase64String($env:AWASIL_ENT), [Security.Cryptography.DataProtectionScope]::CurrentUser))";
const PS_UNPROTECT = "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($env:AWASIL_B64), [Convert]::FromBase64String($env:AWASIL_ENT), [Security.Cryptography.DataProtectionScope]::CurrentUser))";

/** The Windows-account provider. `run(script, b64)` is injectable (tests). */
export const dpapiProvider = (run = psRun) => ({
  kdf: "dpapi",
  protect: (key) => run(PS_PROTECT, key.toString("base64")),
  unprotect: (blob) => Buffer.from(run(PS_UNPROTECT, blob), "base64"),
});
/** The key as a separate file readable by its owner only (every system without the Windows account protection). */
export const keyfileProvider = () => ({ kdf: "keyfile", protect: (key) => key.toString("base64"), unprotect: (blob) => Buffer.from(blob, "base64") });

const memo = new Map(); // keyFile → { key, method, warning }

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows: the folder's permissions apply */ }
}

/**
 * The data key of this user: read and unwrapped, or made now. Cached for the life of the process (unwrapping starts PowerShell once).
 * @returns {{key:Buffer, method:"windows-account"|"key-file", warning:string|null}}
 */
export function loadDataKey({ keyFile, platform = process.platform, providers = {}, randomBytes = crypto.randomBytes } = {}) {
  if (!keyFile) throw new Error("keyFile is required");
  const hit = memo.get(keyFile);
  if (hit) return hit;
  const dpapi = providers.dpapi || dpapiProvider();
  const keyfile = providers.keyfile || keyfileProvider();
  let out;
  if (fs.existsSync(keyFile)) {
    let rec;
    try { rec = JSON.parse(fs.readFileSync(keyFile, "utf8")); } catch { throw new VaultError("The key record is damaged.", "UNREADABLE"); }
    if (rec.kdf === "dpapi") {
      if (platform !== "win32" && !providers.dpapi) throw new VaultError("These values were saved by a Windows account and cannot be opened on this system.", "FOREIGN_KEY");
      let key;
      try { key = dpapi.unprotect(rec.blob); } catch { throw new VaultError("Windows refused to open the saved values (another Windows account or another computer).", "FOREIGN_KEY"); }
      out = { key, method: "windows-account", warning: null };
    } else if (rec.kdf === "keyfile") {
      out = { key: keyfile.unprotect(rec.blob), method: "key-file", warning: null };
    } else throw new VaultError("The key record is not understood.", "UNREADABLE");
    if (out.key.length !== 32) throw new VaultError("The key record is damaged.", "UNREADABLE");
  } else {
    const key = randomBytes(32);
    let rec;
    let warning = null;
    if (platform === "win32") {
      try { rec = { kdf: "dpapi", blob: dpapi.protect(key) }; } catch { warning = "The Windows account protection could not be used; the key is kept in a file only you can read."; }
    }
    rec ||= { kdf: "keyfile", blob: keyfile.protect(key) };
    writePrivate(keyFile, JSON.stringify({ format: FORMAT, ...rec }));
    out = { key, method: rec.kdf === "dpapi" ? "windows-account" : "key-file", warning };
  }
  memo.set(keyFile, out);
  return out;
}
export const forgetDataKeys = () => memo.clear(); // tests

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// a store = one sealed JSON object in a file
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
/**
 * @param {{file:string, keyFile:string, platform?:string, providers?:object, randomBytes?:Function, now?:()=>number}} o
 * @returns {{ exists():boolean, read():object, write(obj:object):void, method():string }}
 */
export function openStore(o) {
  const { file } = o;
  let cache = null; // { sig, value }
  const sig = () => { try { const s = fs.statSync(file); return `${s.mtimeMs}:${s.size}`; } catch { return null; } };
  const key = () => loadDataKey(o);
  return {
    exists: () => fs.existsSync(file),
    method: () => key().method,
    /** The stored object ({} when nothing is stored yet). Throws VaultError when the file cannot be opened. */
    read() {
      const s = sig();
      if (s === null) return {};
      if (cache?.sig === s) return structuredClone(cache.value);
      let env;
      try { env = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw new VaultError("The stored values are damaged.", "UNREADABLE"); }
      const value = open(env, key().key);
      cache = { sig: s, value };
      return structuredClone(value);
    },
    /** Replaces the stored object. A file that cannot be opened is moved aside (never overwritten) first. */
    write(obj) {
      const k = key().key; // before anything is moved: a key that cannot be had must not cost the old file
      try { this.read(); } catch (e) {
        if (!(e instanceof VaultError) || !fs.existsSync(file)) throw e;
        fs.renameSync(file, `${file}.unreadable-${(o.now || Date.now)()}`);
      }
      writePrivate(file, JSON.stringify(seal(obj, k, o.randomBytes)));
      cache = { sig: sig(), value: structuredClone(obj) };
    },
  };
}
