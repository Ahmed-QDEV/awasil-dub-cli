// clock.js — v1.0.0: the machine's clock, written when the tool starts, when a step starts, and after every operation that took more than a minute.
// (The maintainer leaves the tool running and comes back: the clock tells him when each long job ended.)
import { formatDuration } from "./time.js";

export const LONG_OPERATION_MS = 60_000;

const two = (n) => String(n).padStart(2, "0");

/** "14:05:09" — the LOCAL time of the computer. `withDate` adds "2026-12-02 ". Pure. */
export function clockText(date = new Date(), { withDate = false } = {}) {
  const t = `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
  return withDate ? `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${t}` : t;
}

/**
 * Runs `fn`; when it took more than `minMs` (default one minute) prints "<label> ended at 14:05:09 (took 3m 12s)" — also when it failed.
 * `print`, `now` and `clock` are injectable so the test needs no real waiting.
 */
export async function timed(label, fn, { print = () => {}, minMs = LONG_OPERATION_MS, now = () => Date.now(), clock = () => new Date() } = {}) {
  const t0 = now();
  try {
    return await fn();
  } finally {
    const ms = now() - t0;
    if (ms > minMs) print(`${label} ended at ${clockText(clock())} (took ${formatDuration(ms / 1000)})`);
  }
}
