// finalLine.js — v1.2.3: the LAST line of an operation (a download, an install, a processing step) that needs something from the person afterwards:
// ONE easy-to-read sentence with a mark — ✔ everything went as planned, ⚠ something needs attention — saying what happened and what to do next.
// Pure: each function returns { ok, text }; the screen code prints it with say.ok / say.warn (see `sayFinal` in stages.js).

/** The most frequent first line among failures ([{error}] or strings), shortened, with the number of other reasons. Pure. */
export function commonReason(failed, max = 110) {
  const first = (x) => String(typeof x === "string" ? x : x?.error ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "unknown error";
  const count = new Map();
  for (const f of failed || []) count.set(first(f), (count.get(first(f)) || 0) + 1);
  if (!count.size) return "";
  const [[top]] = [...count].sort((a, b) => b[1] - a[1]);
  const text = top.length > max ? `${top.slice(0, max - 1)}…` : top;
  return count.size > 1 ? `${text} — and ${count.size - 1} other reason(s)` : text;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** [1,2,3,5,6,9] → "1–3, 5–6, 9". Pure. */
export function rangeText(numbers) {
  const a = [...new Set(numbers)].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i < a.length;) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j === i ? `${a[i]}` : j === i + 1 ? `${a[i]}, ${a[j]}` : `${a[i]}–${a[j]}`);
    i = j + 1;
  }
  return out.join(", ");
}

/** Failures with the same message become ONE entry: [{n, error}] → [{ns:[1,2,3], error}] (most frequent first). Pure. */
export function groupFailures(failed) {
  const by = new Map();
  for (const f of failed || []) {
    const e = String(f.error ?? "").split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "unknown error";
    by.set(e, [...(by.get(e) || []), f.n]);
  }
  return [...by].map(([error, ns]) => ({ ns, error })).sort((a, b) => b.ns.length - a.ns.length);
}

/** Lip-sync of the clips on this computer (or through a service): how many clips came back, and what that means. */
export function lipSyncRun({ engine, done, failed, total, reason = "", next = "next: put them back into the video." }) {
  const why = reason ? ` (${reason})` : "";
  if (!total) return { ok: false, text: `${engine}: there was nothing to lip-sync.` };
  if (!failed) return { ok: true, text: `${engine} lip-sync finished: all ${plural(done, "clip")} done — ${next}` };
  if (!done) return { ok: false, text: `${engine} lip-sync failed for ${failed === 1 ? "the clip" : `all ${failed} clips`}${why} — the video is unchanged. Details: the _error_ log files in the lipsync folder.` };
  return { ok: false, text: `${engine} lip-sync: ${done} of ${total} clips done, ${failed} failed${why} — the failed ones keep their original picture; run it again to retry only them.` };
}

/** The finished lip-synced video. */
export function composeDone({ file, lipsynced, kept = 0 }) {
  return kept
    ? { ok: false, text: `${file} is ready — ${plural(lipsynced, "clip")} lip-synced, ${kept} kept the original picture (no result for them).` }
    : { ok: true, text: `${file} is ready — all ${plural(lipsynced, "clip")} lip-synced. It is in output/ next to its dub.` };
}

/** Step 1. */
export function transcribeDone({ units, en, ar, uncertain = 0, dubName, ignoreName, off = false, quran = 0 }) {
  const parts = `${en} ${dubName}${off ? "" : `, ${ar} ${ignoreName}`}${quran ? `, ${quran} Quranic ${quran === 1 ? "verse passage" : "verse passages"} kept (QR)` : ""}`;
  return uncertain
    ? { ok: false, text: `Step 1 done: ${units} segments (${parts}); ${uncertain} marked "?" — listen to them in step 2 and fix what is wrong.` }
    : { ok: true, text: `Step 1 done: ${units} segments (${parts}) — next: step 2, review the text.` };
}

/** Step 2 (the translation request is built; the translation may already be there). */
export function requestReady({ lines, translated = false, replyFile, stale = false }) {
  if (stale) return { ok: false, text: `Step 2 done, but the translation file was made for older lines — ask the AI again for the changed part, then run step 3.` };
  if (translated) return { ok: true, text: `Step 2 done: ${plural(lines, "line")} translated — next: step 3, the Urdu audio.` };
  return { ok: true, text: `Step 2 done: the request for ${plural(lines, "line")} is ready — send it to the AI, paste the reply into ${replyFile}, then run step 3.` };
}

/** Audio made by a voice service or a local model for the pieces of one video. */
export function audioMade({ generated, requested, failed = 0, reason = "", firstOnly = false }) {
  const why = reason ? ` (${reason})` : "";
  if (failed) return { ok: false, text: `${generated} of ${requested} audio files created, ${failed} failed${why} — choose the same option again to retry only the missing ones.` };
  if (firstOnly) return { ok: true, text: `The first audio file is made — listen to u0001.mp3; if you like it, choose the same option again for the rest.` };
  return { ok: true, text: `All ${requested} audio files are made — the dub is assembled next.` };
}

/** Step 3 (the dub is finished). `cut` = sentences that do not fit even with every help. */
export function dubDone({ file, cut = 0, duration = "" }) {
  const at = duration ? ` (${duration})` : "";
  return cut
    ? { ok: false, text: `Step 3 done: ${file}${at} is ready, but ${plural(cut, "sentence")} ${cut === 1 ? "is" : "are"} cut off at the end — shorten ${cut === 1 ? "its" : "their"} Urdu translation and run step 3 again.` }
    : { ok: true, text: `Step 3 done: ${file}${at} is ready — nothing is cut off. Next (optional): lip-sync or captions in step 4.` };
}

/** Something installed or downloaded (a model, an environment, weights). `next` says what to do now. */
export function installDone({ name, ok, problem = "", next = "" }) {
  return ok
    ? { ok: true, text: `${name} is ready${next ? ` — ${next}` : "."}` }
    : { ok: false, text: `${name} was NOT installed${problem ? `: ${problem}` : ""}${next ? ` — ${next}` : ""}` };
}

/** Step 4 captions / short clips export. */
export function exportDone({ count, dir, failed = 0 }) {
  return failed
    ? { ok: false, text: `${count} of ${count + failed} videos written to ${dir}; ${failed} failed — see the messages above.` }
    : { ok: true, text: `${plural(count, "video")} written to ${dir}.` };
}
