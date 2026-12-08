// report.js — how the Urdu fits the original timing. Built on planSchedule (the same logic that renders the audio).
import { formatDuration } from "../utils/time.js";
import { planSchedule, recommend } from "./schedule.js";

const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)] : 0);
const pct = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);

/**
 * @param {object[]} events   from buildTimeline
 * @param {Map<string,number>} urDur  ttsId → seconds of (trimmed) Urdu at normal speed
 */
export function analyzeTiming({ events, urDur, cap = 1.35, guard = 0.06, minGap = 0.12, audioDuration, ...gaps }) {
  const opts = { cap, guard, minGap, audioDuration, ...gaps }; // v0.15.0: gapBetween / gapBeforeKeep / gapBeforeKeepMin / gapAfterKeep (the pauses)
  const test = planSchedule(events, urDur, { ...opts, mode: "test" });
  const fit = planSchedule(events, urDur, { ...opts, mode: "fit" });
  const rec = recommend(events, urDur, opts);
  const needs = test.map((c) => c.needTempo);
  const enTotal = test.reduce((a, c) => a + c.enSec, 0);
  const urTotal = test.reduce((a, c) => a + c.rawDur, 0);
  const text = new Map(events.filter((e) => e.type === "ur").map((e) => [e.ttsId, e.text]));
  const count = (arr, st) => arr.filter((c) => c.status === st).length;
  const keepSec = events.filter((e) => e.type === "keep").reduce((a, e) => a + e.end - e.start, 0);
  return {
    rows: fit.map((c, i) => ({ ...c, ratio: c.enSec > 0.2 ? c.rawDur / c.enSec : null, testStatus: test[i].status, text: (text.get(c.ttsId) || "").slice(0, 48) })),
    summary: {
      clips: test.length, enTotal, urTotal, overall: enTotal ? urTotal / enTotal : 1,
      medianNeed: median(needs), p90Need: pct(needs, 0.9), maxNeed: Math.max(1, ...needs),
      needSpeed: needs.filter((n) => n > 1.0005).length, overCap: needs.filter((n) => n > cap).length,
      fitSped: count(fit, "sped"), fitSpill: count(fit, "spill"), fitTight: count(fit, "tight"), fitCut: count(fit, "cut"), fitBorrowed: count(fit, "borrowed"), fitCutSec: fit.reduce((a, c) => a + c.cutSec, 0),
      testOverlap: count(test, "overlap"), cap, recommendedCap: rec.cap, recommendedGlobal: rec.globalTempo, keepSec, audioDuration,
    },
  };
}

export function formatReport(a) {
  const s = a.summary;
  const L = [];
  L.push("TIMING REPORT — the Urdu against the original timeline");
  L.push("The video's own audio never moves: English is replaced by Urdu; Arabic/Urdu speech, pauses and other sounds stay as they are.");
  L.push("");
  L.push(`Replaced English speech : ${formatDuration(s.enTotal)}   (${s.clips} stretches)`);
  L.push(`Urdu at normal speed    : ${formatDuration(s.urTotal)}   → ×${s.overall.toFixed(2)} (${s.overall >= 1 ? `${((s.overall - 1) * 100).toFixed(0)}% longer` : `${((1 - s.overall) * 100).toFixed(0)}% shorter`} than the English itself)`);
  L.push(`Untouched Arabic/Urdu   : ${formatDuration(s.keepSec)}`);
  L.push("");
  L.push("A stretch may use the pause that follows it. Speed needed for each stretch to fit that room:");
  L.push(`  needs a speed-up: ${s.needSpeed} of ${s.clips} · median ×${s.medianNeed.toFixed(2)} · 90th percentile ×${s.p90Need.toFixed(2)} · worst ×${s.maxNeed.toFixed(2)}`);
  L.push(`  needs more than the cap ×${s.cap.toFixed(2)}: ${s.overCap}`);
  L.push("");
  L.push(`Test audio (normal speed): ${s.testOverlap} stretch(es) run into the next Arabic/Urdu speech — in the test file they overlap it; the final exports never do.`);
  L.push(`First estimate with speed-up and borrowed silence only (cap ×${s.cap.toFixed(2)}): ${s.fitSped} sped up · ${s.fitSpill} borrow from the next stretch · ${s.fitCut} cut off${s.fitCut ? ` (${s.fitCutSec.toFixed(1)} s of Urdu lost)` : ""}`);
  if (s.fitBorrowed) L.push(`  ${s.fitBorrowed} of them fit only because they took part of the silence around them (at most half of it) — shorten their Urdu to leave the silence alone.`);
  if (s.fitTight) L.push(`  ${s.fitTight} of them end closer to the Arabic recitation than the pause set in Settings (still above the minimum pause) — shorten their Urdu to get the full pause.`);
  L.push(`Nothing cut off needs: cap ≥ ${s.recommendedCap ? "×" + s.recommendedCap.toFixed(2) : "more than ×2 (shorten the translation)"} · or one single speed ≥ ${s.recommendedGlobal ? "×" + s.recommendedGlobal.toFixed(2) : "more than ×2"}`);
  const worst = a.rows.filter((r) => r.status === "cut" || r.needTempo > s.cap).sort((x, y) => y.needTempo - x.needTempo).slice(0, 10);
  if (worst.length) {
    L.push("", "Tightest stretches (shorten their Urdu translation if you can):");
    for (const r of worst) L.push(`  ${r.lineId}  at ${r.origStart.toFixed(1)}s  english ${r.enSec.toFixed(1)}s · room ${r.slot.toFixed(1)}s · urdu ${r.rawDur.toFixed(1)}s → needs ×${r.needTempo.toFixed(2)}${r.status === "cut" ? `  CUT OFF by ${r.cutSec.toFixed(1)}s` : ""}  ${r.text}`);
  }
  return L.join("\n") + "\n";
}
