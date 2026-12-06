// eta.js — Batch v0.9.0: "about how long is left" for the transcription passes. Pure: the clock is injected, nothing here touches the disk or the screen.
//
// The work of a pass = the seconds of audio in its chunks. The engine writes one JSON per finished file, so progress = seconds of the finished files
// (stt.js watches the folder). Time spent loading the model is left out: counting starts at the FIRST real progress.

/** 45 → "45 s", 125 → "2 min", 3700 → "1 h 02 min". */
export function formatEta(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/**
 * Seconds left, from samples [{ t, done }] (t = clock seconds, done = seconds of audio finished), ascending. `total` = seconds of audio in the pass.
 * The first sample is the baseline (the first real progress). Returns null until there is enough to say anything: the pass is at least `minFrac`
 * done OR `minSec` seconds have passed since the baseline. The speed is smoothed (exponential, `alpha`) so the number does not jump.
 */
export function etaFrom(samples, total, { alpha = 0.3, minFrac = 0.03, minSec = 20 } = {}) {
  if (!Array.isArray(samples) || samples.length < 2 || !(total > 0)) return null;
  const base = samples[0];
  let rate = null; // smoothed SPEED (audio seconds per second). The remaining time itself falls as work gets done, so smoothing IT would always lag behind.
  let done = 0;
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - base.t;
    const dd = samples[i].done - base.done;
    if (!(dt > 0) || !(dd > 0)) continue;
    if (samples[i].done / total < minFrac && dt < minSec) continue;
    const r = dd / dt;
    rate = rate === null ? r : rate + alpha * (r - rate);
    done = samples[i].done;
  }
  return rate === null ? null : Math.max(0, (total - done) / rate);
}

/** Speed of a pass: seconds of audio finished per second of work, or null when it cannot be measured. */
export function speedOf(samples) {
  if (!samples || samples.length < 2) return null;
  const a = samples[0];
  const b = samples[samples.length - 1];
  return b.t - a.t >= 1 && b.done > a.done ? (b.done - a.done) / (b.t - a.t) : null;
}

/**
 * Follows the passes of one transcription. `begin()` at the start of each pass, `report(doneSec)` as files finish (and every second, so the number keeps
 * counting down between files), `line()` for the status text:  "pass 2/3 · 41% · ≈ 12 min left".
 * Passes still to come are estimated at the speed measured for the SAME model (this run), else the saved hint, else unknown → the figure is shown as "≥".
 */
export function createTracker({ hints = {}, clock = () => Date.now() / 1000 } = {}) {
  const speeds = { ...hints };
  let pass = null;

  const speedFor = (model) => (pass && model === pass.model && speedOf(pass.samples)) || speeds[model] || null;

  return {
    speeds,
    begin({ index, count, model, totalSec, future = [] }) {
      pass = { index, count, model, totalSec, future, samples: [], done: 0, anchor: null };
    },
    report(doneSec) {
      if (!pass) return;
      pass.done = Math.min(Math.max(0, doneSec), pass.totalSec);
      const last = pass.samples[pass.samples.length - 1];
      if (pass.done <= 0 || (last && last.done === pass.done)) return; // nothing new → the displayed time just keeps counting down
      const t = clock();
      pass.samples.push({ t, done: pass.done });
      const rem = etaFrom(pass.samples, pass.totalSec);
      if (rem !== null) pass.anchor = { t, rem };
    },
    /** Closes the pass and remembers the model's measured speed (seconds of audio per second of work). */
    end() {
      if (!pass) return;
      const v = speedOf(pass.samples);
      if (v) speeds[pass.model] = speeds[pass.model] > 0 ? (speeds[pass.model] + v) / 2 : v; // blended with what was known: one odd run does not rule
      pass = null;
    },
    /** Seconds left in total (null while unknown) and whether it is only a lower bound (a coming pass has no known speed). */
    remaining() {
      if (!pass || !pass.anchor) return null;
      let sec = Math.max(0, pass.anchor.rem - (clock() - pass.anchor.t));
      let lowerBound = false;
      for (const f of pass.future) {
        const sp = speedFor(f.model);
        if (sp) sec += f.totalSec / sp;
        else lowerBound = true;
      }
      return { sec, lowerBound };
    },
    line() {
      if (!pass) return "";
      const pct = pass.totalSec > 0 ? Math.min(100, Math.floor((100 * pass.done) / pass.totalSec)) : 0;
      const r = this.remaining();
      return `pass ${pass.index}/${pass.count} · ${pct}% · ${r ? `${r.lowerBound ? "≥" : "≈"} ${formatEta(r.sec)} left` : "estimating …"}`;
    },
  };
}
