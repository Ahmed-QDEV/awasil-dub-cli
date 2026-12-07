// summary.js — v1.0.0: the SIMPLE REPORT printed on the terminal at the end of step 3 and at the end of each operation of step 4, and written at the end of
// output/timing_report.txt. It lists what was made (name, length, size), the counts that matter, how long it took and — as the maintainer asked on 2026-12-05 — the recommended
// computer (an estimate). Pure: files are read through the injected fs.
import fs from "node:fs";
import path from "node:path";
import { formatDuration } from "../utils/time.js";
import { compactLines } from "./requirements.js";

export const sizeOf = (bytes) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(2)} GB` : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** One line per existing file: "  ✔ name — 12.3 MB (length)". A missing file is skipped. `lengths` = {name: seconds} (optional). */
export function fileLines(files, { lengths = {}, fsImpl = fs } = {}) {
  const out = [];
  for (const f of files) {
    try {
      const st = fsImpl.statSync(f);
      const name = path.basename(f);
      out.push(`  ✔ ${name} — ${sizeOf(st.size)}${lengths[name] != null ? ` · ${formatDuration(lengths[name])}` : ""}`);
    } catch { /* not made: not listed */ }
  }
  return out;
}

/**
 * @param {{title:string, files:string[], lengths?:object, facts?:string[], tookSec?:number|null, machine?:object|null, fsImpl?:object}} o
 * @returns {string[]} the lines of the report
 */
export function stepReport({ title, files, lengths, facts = [], tookSec = null, machine = null, fsImpl }) {
  const list = fileLines(files, { lengths, fsImpl });
  const L = [`REPORT — ${title}`];
  L.push(list.length ? "Made:" : "Nothing new was made.", ...list);
  if (facts.length) L.push("", ...facts.map((x) => `• ${x}`));
  if (tookSec != null) L.push("", `Time taken: ${formatDuration(tookSec)}`);
  if (machine) L.push("", ...compactLines(machine));
  return L;
}

/** The facts of step 3 from the final plan. Pure. */
export function step3Facts({ plan, slowed, voiceCopy, tierLine, cap, preview }) {
  const total = plan.length;
  const cut = plan.filter((c) => c.status === "cut").length;
  const kept = plan.filter((c) => c.status !== "cut");
  const sped = kept.filter((c) => c.tempo > 1.0005).length; // by the real speed, not by the status (a sentence can be sped up AND borrow silence)
  const borrowed = plan.filter((c) => c.status === "borrowed").length;
  const facts = [`${total} Urdu sentence(s): ${kept.length - sped} at normal speed · ${sped} sped up (never above ×${cap}) · ${borrowed} used part of a silence · ${cut} cut off${cut ? " (shorten their translation)" : ""}.`];
  facts.push(slowed ? `Picture slowed in ${slowed.windows.length} stretch(es), never below ×${slowed.minFactorUsed.toFixed(2)}, ${slowed.addedSec.toFixed(1)} s added in total.` : "The picture was not slowed.");
  if (voiceCopy) facts.push(`Voice copy: ${voiceCopy.converted} of ${voiceCopy.total} sentence(s) converted with ${voiceCopy.engine}.`);
  if (tierLine) facts.push(tierLine);
  if (preview) facts.push("A preview was made first (output/preview.mp3).");
  return facts;
}
