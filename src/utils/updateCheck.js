// updateCheck.js — v1.3.0. Is there a newer version of the tool on GitHub? It only TELLS (with the link); nothing is downloaded or changed.
// Asked only when the person chooses it (Settings → Check for a new version, or inside Check everything) — never at start, never in the background.
// The newest version comes from the latest GitHub release; when the repository has no release yet, from the version in package.json on the main branch.
export const REPO = "Ahmed-QDEV/awasil-dub-cli";
export const RELEASES_URL = `https://github.com/${REPO}/releases`;
const API_LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const RAW_PACKAGE = `https://raw.githubusercontent.com/${REPO}/main/package.json`;

/** "v1.3.0" / "1.3.0" / "1.3" → [1,3,0]; anything else → null. Pure. */
export function parseVersion(v) {
  const m = /^\s*v?(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?\s*$/i.exec(String(v ?? ""));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : null;
}

/** -1 | 0 | 1 (a older / same / newer than b); null when one of them is not a version. Pure. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * The result of comparing the installed version with the newest one. Pure.
 * @returns {{state:"newer"|"same"|"ahead"|"unknown", current:string, latest:string|null, url:string, text:string}}
 */
export function describeUpdate(current, latest, url = RELEASES_URL) {
  const c = compareVersions(latest, current);
  if (c === null) return { state: "unknown", current, latest: latest || null, url, text: "Could not tell whether a newer version exists." };
  if (c > 0) return { state: "newer", current, latest, url, text: `A newer version is available: ${latest} (installed: ${current}).` };
  if (c === 0) return { state: "same", current, latest, url, text: `You have the newest version (${current}).` };
  return { state: "ahead", current, latest, url, text: `This copy (${current}) is newer than the newest release (${latest}).` };
}

async function getText(url, { fetchFn = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "awasil-dub-cli" }, signal: controller.signal });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks GitHub. Never throws: a failed look-up gives state "unknown" with the reason.
 * @param {{current:string, fetchFn?:Function, timeoutMs?:number}} o
 */
export async function checkForUpdate({ current, fetchFn, timeoutMs } = {}) {
  let latest = null;
  let url = RELEASES_URL;
  let reason = "";
  try {
    const j = JSON.parse(await getText(API_LATEST, { fetchFn, timeoutMs }));
    if (parseVersion(j.tag_name)) {
      latest = String(j.tag_name).replace(/^v/i, "");
      url = j.html_url || RELEASES_URL;
    }
  } catch (e) {
    reason = e.status === 404 ? "" : e.message; // 404 = no release published yet → the package file below decides
  }
  if (!latest) {
    try {
      const j = JSON.parse(await getText(RAW_PACKAGE, { fetchFn, timeoutMs }));
      if (parseVersion(j.version)) latest = String(j.version);
    } catch (e) {
      reason = reason || e.message;
    }
  }
  if (!latest) return { state: "unknown", current, latest: null, url, text: `Could not reach GitHub to look for a newer version${reason ? ` (${String(reason).slice(0, 80)})` : ""}.` };
  return describeUpdate(current, latest, url);
}
