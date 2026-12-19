// updatePlan.js — v1.5.2: the PURE part of the partial update: which files of the tool a newer release changed, and what to do with each one. No network, no file access.
//
// The tool's files are compared by their git blob hash (the hash GitHub lists for every file of a release), so only files that really changed are fetched.
// Rules (nothing is ever deleted; nothing of the person's own data is ever touched):
//   • a file of the release that is not in the folder → "add"
//   • a file the release changed and the person never edited → "update" (the old copy is first moved to _backup/)
//   • a file the release changed that the person HAS edited → "edited": the person's file stays, the release's file is saved next to it as "<name>.new"
//   • a file the release did not change → "skip" (also when the person edited it: the edit stays)
//   • a file that already is the release's version → "same"
//   • the person's own data (settings, keys, Jobs, models, voices, logs, agent files, backups) → "protected": never added, replaced or listed
//   • a file the release no longer has is reported ("removed upstream") and KEPT.
// When the earlier release is unknown (no update record and no tag for the installed version) the person's edits cannot be told from the release's files:
// every file that differs is "update"d — with its old copy moved to _backup/ first, so nothing is lost.
import crypto from "node:crypto";
import path from "node:path";

/** Paths that belong to the person (or to the tool's own run), never to a release. Folder prefixes end with "/". */
export const PROTECTED = ["settings.json", "settings.vault", "Jobs/", "models/", "voices/", "logs/", "Captions/", "agent/", "node_modules/", "_backup/", "_update_tmp/", ".awasil-update.json", ".git/"];
export const isProtected = (p) => PROTECTED.some((x) => (x.endsWith("/") ? p === x.slice(0, -1) || p.startsWith(x) : p === x));
/** A path from the repository listing must stay inside the tool's folder. */
export const isSafePath = (p) => typeof p === "string" && p.length > 0 && p.length < 400 && !p.startsWith("/") && !/^[A-Za-z]:/.test(p) && !p.includes("\\") && !p.split("/").some((s) => s === ".." || s === "." || s === "") && !p.includes("\0");

/** The git blob hash of some bytes (the same value GitHub shows for the file). */
export const gitBlobSha = (buf) => crypto.createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");

/** Every hash a local copy may legitimately have: the bytes as they are, and with Windows line endings turned back into "\n" (a copy made by git on Windows). */
export function localShas(buf) {
  const set = new Set([gitBlobSha(buf)]);
  if (buf.includes(13)) set.add(gitBlobSha(Buffer.from(buf.toString("latin1").replace(/\r\n/g, "\n"), "latin1")));
  return set;
}

/**
 * @param {{remote: Map<string,string>, base: Map<string,string>|null, local: Map<string, Set<string>>}} o
 *   remote: path → hash in the new release · base: path → hash in the installed release (null = unknown) · local: path → the hashes of the file in the folder (absent = no such file)
 * @returns {{items: {path:string, action:"add"|"update"|"edited"|"same"|"skip", sha:string}[], removedUpstream:string[], baseKnown:boolean, counts:Record<string,number>, packagesChanged:boolean, restartFirst:string[]}}
 */
export function planUpdate({ remote, base, local }) {
  const items = [];
  for (const [p, sha] of remote) {
    if (!isSafePath(p) || isProtected(p)) continue;
    const mine = local.get(p);
    const was = base ? base.get(p) : undefined;
    let action;
    if (mine && mine.has(sha)) action = "same";
    else if (base && was === sha) action = "skip"; // the release did not change it (a missing or edited copy is the person's business)
    else if (!mine) action = "add";
    else if (!base) action = "update"; // earlier release unknown: the backup makes this safe
    else action = was && mine.has(was) ? "update" : "edited";
    items.push({ path: p, action, sha });
  }
  // the start files (.bat/.ps1) go last: Windows may be running one of them right now
  const last = (x) => /\.(bat|ps1)$/i.test(x.path);
  items.sort((a, b) => Number(last(a)) - Number(last(b)) || a.path.localeCompare(b.path));
  const counts = { add: 0, update: 0, edited: 0, same: 0, skip: 0 };
  for (const i of items) counts[i.action]++;
  const removedUpstream = base ? [...base.keys()].filter((p) => isSafePath(p) && !isProtected(p) && !remote.has(p)).sort() : [];
  const packagesChanged = items.some((i) => (i.path === "package.json" || i.path === "package-lock.json") && (i.action === "add" || i.action === "update"));
  return { items, removedUpstream, baseKnown: !!base, counts, packagesChanged, restartFirst: items.filter((i) => last(i) && (i.action === "update")).map((i) => i.path) };
}

/** The files that have to be downloaded. */
export const toFetch = (plan) => plan.items.filter((i) => i.action === "add" || i.action === "update" || i.action === "edited");

/** "x.js" → "x.js.new" (the first free name is chosen by the caller). */
export const newName = (p) => `${p}.new`;

/** One short, plain description of a plan (what the person is asked to accept). */
export function describePlan(plan, { current, latest } = {}) {
  const c = plan.counts;
  const lines = [];
  lines.push(`Update ${current ?? "?"} → ${latest ?? "?"}: ${c.update} file(s) replaced, ${c.add} added${c.edited ? `, ${c.edited} edited by hand (kept; the new copy is saved as “….new”)` : ""}; ${c.same + c.skip} unchanged.`);
  lines.push("Every replaced file is first moved to the _backup folder; nothing is deleted; your settings, keys, jobs and results are never touched.");
  if (!plan.baseKnown) lines.push("The installed release could not be looked up, so every differing file counts as changed (the old copies are kept in _backup).");
  if (plan.removedUpstream.length) lines.push(`No longer part of the release (kept as they are): ${plan.removedUpstream.slice(0, 6).join(", ")}${plan.removedUpstream.length > 6 ? ` … (+${plan.removedUpstream.length - 6})` : ""}.`);
  if (plan.packagesChanged) lines.push("The tool's packages changed: they are installed again after the update.");
  return lines;
}

/** The folder name of the backup of one update: "_backup/1.5.1-to-1.5.2". */
export const backupName = (current, latest) => path.posix.join("_backup", `${String(current).replace(/[^\w.-]/g, "_")}-to-${String(latest).replace(/[^\w.-]/g, "_")}`);
