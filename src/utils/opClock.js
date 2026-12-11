// opClock.js — v1.2.0: the computer's clock for every processing or download operation.
// Nothing is printed when an operation starts. When it ENDS, ONE line carries both times:  🕐 Voice copy — started 14:05:09 · ended 14:08:21 (took 3m 12s)
// (an operation that fails ends the same way, with "stopped by an error" instead of "ended"). The clock icon is added by the printer (say.clock).
// The tool's own start time is printed once, when the program starts (index.js).
import { formatDuration } from "./time.js";

const two = (n) => String(n).padStart(2, "0");
const day = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** "14:05:09" — the LOCAL time of the computer. Pure. */
export function clockText(date = new Date()) {
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

/** The ONE line printed when it ends: both times and the duration; the date is added to the end time when it falls on another day. Pure. */
export function endLine(label, start, end, { failed = false } = {}) {
  const sec = Math.max(0, (end.getTime() - start.getTime()) / 1000);
  const at = day(end) === day(start) ? clockText(end) : `${day(end)} ${clockText(end)}`;
  return `${label} — started ${clockText(start)} · ${failed ? "stopped by an error" : "ended"} ${at} (took ${formatDuration(sec)})`;
}

/**
 * Runs `fn`, prints the ONE end line above and returns its result (an error is rethrown after its line is printed). `print` and `clock` are injectable,
 * so a test needs no real waiting.
 */
export async function timedOp(label, fn, { print = () => {}, clock = () => new Date() } = {}) {
  const start = clock();
  try {
    const r = await fn();
    print(endLine(label, start, clock()));
    return r;
  } catch (e) {
    print(endLine(label, start, clock(), { failed: true }));
    throw e;
  }
}
