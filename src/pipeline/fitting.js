// fitting.js — v1.0.0: BALANCED fitting. The three levers — speeding the Urdu up (cap, default ×1.5), slowing the picture (never below ×0.85) and borrowing the silence before the
// sentence (up to half of it; the silence after it too as a last resort) — are used TOGETHER and a little each, never one after another up to its limit: over-using any single
// one is audible or visible and sounds unprofessional (maintainer, 2026-12-07).
//
// Every sentence that needs help gets an EFFORT e (0 … 1, in steps of 0.1) — the share of each lever's range that is used on purpose:
//     speed   ×(1 + e·(cap − 1))                       ← easy lever 1
//     silence e · (half of the silence before it)      ← easy lever 2
//     picture ×(1 − p·(1 − minFactor)),  p = (e − 0.4)/0.6 once e > 0.4    ← the third: joins only when the easy two are already at 40 %
// The effort is the SMALLEST that makes the sentence fit (and keeps its neighbours from being pushed into the kept speech). So a sentence that needs a lot takes e = 0.5: speed ×1.25,
// half of the silence's quarter… and the picture slowed only slightly — nothing at its maximum. Only a hopeless sentence (the worst case) ends at e = 1 with every lever at its limit,
// and if even that is not enough the ending is cut and reported. A sentence that fits at e = 0 may still be sped up "just enough" (up to ×1.15) as before.
import { planWithSlowdown } from "./slowdown.js";

export const EFFORT_STEP = 0.1;
export const EASY_BASE = 0.3; // sentences at effort 0 may still be sped "just enough" up to the speed of this effort (×1.15 with the default cap)
export const PICTURE_FROM = 0.4; // the picture joins when the easy two are used at least this much

/** The three lever limits of one effort level (e in 0..1). Pure. */
export function effortLevers(e, { cap, minFactor, allowSlow = true }) {
  const p = allowSlow && e > PICTURE_FROM ? (e - PICTURE_FROM) / (1 - PICTURE_FROM) : 0;
  return { speed: 1 + e * (cap - 1), silence: e, picture: 1 - p * (1 - Math.min(1, minFactor)), pictureShare: p, speedJustEnough: 1 + Math.max(e, EASY_BASE) * (cap - 1) };
}

/** From this effort on a sentence has no lead-in any more (it shrinks steadily before that). */
export const LEAD_IN_GONE_AT = 0.5;
/**
 * @param {object[]} events @param {Map<string,number>} durations @param {object} sched planSchedule options (cap included, without mode/audioDuration)
 * @param {number} audioDuration @param {number} minFactor lowest picture speed allowed (0.85) @param {boolean} allowSlow  may the picture be slowed (video result + consent)
 * @returns planWithSlowdown's result + { efforts: number[] per event, effortCounts: number[] }
 */
export function planBalanced({ events, durations, sched, audioDuration, minFactor = 0.85, allowSlow = true }) {
  const mf = allowSlow ? minFactor : 1;
  const efforts = events.map(() => 0);
  const idx = new Map(events.map((e, i) => [e.ttsId, i]).filter(([k]) => k));
  const maxRounds = Math.round(1 / EFFORT_STEP) * 2;
  let res = null;
  for (let round = 0; round < maxRounds; round++) {
    const per = { caps: [], borrowShares: [], minFactors: [], minTempos: [], forceBorrows: [], initFactors: [], startDelays: [] };
    efforts.forEach((e) => {
      const L = effortLevers(e, { cap: sched.cap, minFactor: mf, allowSlow });
      per.caps.push(L.speedJustEnough); per.minTempos.push(e > 0 ? L.speed : 1); per.borrowShares.push(e);
      per.forceBorrows.push(e); per.minFactors.push(L.picture); per.initFactors.push(L.picture);
      per.startDelays.push((sched.startDelay || 0) * Math.max(0, 1 - e / LEAD_IN_GONE_AT)); // the lead-in is the first thing given up when a sentence needs room
    });
    res = planWithSlowdown({ events, durations, sched, audioDuration, minFactor: mf, perEvent: per });
    const cut = res.plan.filter((c) => c.status === "cut").map((c) => idx.get(c.ttsId)).filter((i) => i !== undefined && efforts[i] < 1 - 1e-9);
    if (!cut.length) break;
    // raise the sentences that are still cut, and the Urdu sentences just before them (they share the wall and can give room) — the neighbours a step lower
    for (const i of cut) {
      efforts[i] = Math.min(1, +(efforts[i] + EFFORT_STEP).toFixed(2));
      for (let j = i - 1; j >= 0 && events[j].type !== "keep" && j >= i - 2; j--) if (events[j].type === "ur" && efforts[j] < efforts[i] - 2 * EFFORT_STEP) efforts[j] = +(efforts[i] - 2 * EFFORT_STEP).toFixed(2);
    }
  }
  const cls = (e) => (e <= 0 ? 0 : e <= 0.4 ? 1 : e <= 0.7 ? 2 : e < 1 - 1e-9 ? 3 : 4);
  const effortCounts = [0, 0, 0, 0, 0];
  events.forEach((ev, i) => { if (ev.type === "ur") effortCounts[cls(efforts[i])]++; });
  return { ...res, efforts, effortCounts };
}

/** For the report: how many sentences needed how much help. Pure. */
export function tierSummary(r) {
  const names = ["no extra help", "light", "medium", "strong", "all three at their limits"];
  const parts = r.effortCounts.map((n, k) => (n ? `${n} ${names[k]}` : null)).filter(Boolean);
  return parts.length ? `Balance of the three levers (speed-up · borrowed silence · slowed picture), used together and a little each — sentences by the help they needed: ${parts.join(" · ")}.` : "";
}
