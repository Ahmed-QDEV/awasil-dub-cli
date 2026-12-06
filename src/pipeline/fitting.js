// fitting.js — v1.0.0: BALANCED fitting (owner 2026-12-04): the three levers — speeding the Urdu up (cap, default ×1.5), slowing the picture (never below ×0.85) and borrowing silence
// (up to half of it) — must not be pushed to their LIMIT one after another, because over-using any single one is audible/visible and sounds unprofessional.
// Instead every sentence gets the gentlest TIER that makes it fit; a tier allows each lever only a share t of its range:
//     speed ≤ 1 + t·(cap−1)     picture ≥ 1 − t·(1−minFactor)     borrow ≤ t × (half of the silence)
// With the defaults: t = 0.5 → ×1.25 / ×0.925 / quarter of the silence;  0.7 → ×1.35 / ×0.895;  0.85 → ×1.43 / ×0.873;  1 → the full limits (×1.5 / ×0.85 / half).
// Inside a tier the order is still: speed-up → slowed picture → silence → only then the ending is cut. A sentence is raised to the next tier only if it would still be cut.
import { planWithSlowdown } from "./slowdown.js";

export const TIER_SHARES = [0.5, 0.7, 0.85, 1];

/** The limits of one tier. Pure. */
export function tierLimits(t, { cap, minFactor }) {
  return { speed: 1 + t * (cap - 1), picture: 1 - t * (1 - Math.min(1, minFactor)), borrow: t };
}

/**
 * @param {object[]} events @param {Map<string,number>} durations @param {object} sched planSchedule options (cap included, without mode/audioDuration)
 * @param {number} audioDuration @param {number} minFactor lowest picture speed allowed (0.85) @param {boolean} allowSlow  may the picture be slowed (video result + consent)
 * @returns planWithSlowdown's result + { tiers: number[] per event (index into TIER_SHARES), tierCounts: number[] }
 */
export function planBalanced({ events, durations, sched, audioDuration, minFactor = 0.85, allowSlow = true }) {
  const mf = allowSlow ? minFactor : 1;
  const tiers = events.map(() => 0);
  let res = null;
  for (let round = 0; round < TIER_SHARES.length; round++) {
    const per = { caps: [], borrowShares: [], minFactors: [] };
    tiers.forEach((tier) => {
      const L = tierLimits(TIER_SHARES[tier], { cap: sched.cap, minFactor: mf });
      per.caps.push(L.speed); per.borrowShares.push(L.borrow); per.minFactors.push(L.picture);
    });
    res = planWithSlowdown({ events, durations, sched, audioDuration, minFactor: mf, perEvent: per });
    const idx = new Map(events.map((e, i) => [e.ttsId, i]).filter(([k]) => k));
    const cut = res.plan.filter((c) => c.status === "cut").map((c) => idx.get(c.ttsId)).filter((i) => i !== undefined && tiers[i] < TIER_SHARES.length - 1);
    if (!cut.length) break;
    // raise the sentences that are still cut, and the Urdu sentences just before them that share their wall (they are the ones that can give room)
    for (const i of cut) {
      tiers[i]++;
      for (let j = i - 1; j >= 0 && events[j].type !== "keep" && j >= i - 2; j--) if (events[j].type === "ur" && tiers[j] < tiers[i] - 1) tiers[j] = tiers[i] - 1;
    }
  }
  const tierCounts = TIER_SHARES.map((_, k) => events.filter((e, i) => e.type === "ur" && tiers[i] === k).length);
  return { ...res, tiers, tierCounts };
}

/** For the report: how many sentences needed which tier. Pure. */
export function tierSummary(r) {
  const names = ["gentle", "moderate", "firm", "full limits"];
  const parts = r.tierCounts.map((n, k) => (n ? `${n} ${names[k]}` : null)).filter(Boolean);
  return parts.length ? `Balance of the three levers (speed-up · slowed picture · borrowed silence), sentences by the gentlest tier that made them fit: ${parts.join(" · ")}.` : "";
}

