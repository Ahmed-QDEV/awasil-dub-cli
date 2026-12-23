// numberedMenuCore.js — v1.2.0: a list menu where EVERY option starts with its number, so the person can see how many there are, and where the arrow
// REPLACES the number of the highlighted option:
//      1. Transcribe a video
//   ❯     Review / edit the transcript        ← the arrow stands where "2." would be
//      3. I have the Urdu translation
// Keys: ↑ ↓ (wrap around), Home/End, typing a number jumps to that option, Enter chooses. Pure logic (`menuLines`, `moveCursor`, `jumpTo`) is tested;
// the terminal handling is in numberedMenu.js (needs a real terminal; otherwise ui.js falls back to inquirer).

export const itemName = (c) => (typeof c === "string" ? c : String(c?.name ?? c?.value ?? ""));
/** v1.3.0: a choice with `danger: true` (the option that erases things) is drawn in red. */
export const isDanger = (c) => typeof c === "object" && !!c?.danger;
export const itemValue = (c) => (typeof c === "string" ? c : c?.value !== undefined ? c.value : c?.name);

/**
 * v1.5.5: section headings. A menu may hold `{ heading: "LANGUAGES" }` entries (no name, no value): they are NOT options. This turns them into a `heading` on the option that follows,
 * so every later step (numbering, the arrow, the page, the assistant's view) sees only real options and the numbers never count a heading. Pure.
 */
export function withHeadings(choices) {
  const out = [];
  let pending = null;
  for (const c of choices || []) {
    if (c && typeof c === "object" && c.heading !== undefined && c.name === undefined && c.value === undefined) { pending = pending ? `${pending} · ${c.heading}` : String(c.heading); continue; }
    if (c === undefined || c === null) continue;
    out.push(pending ? { ...(typeof c === "string" ? { name: c, value: c } : c), heading: pending } : c);
    pending = null;
  }
  return out;
}
/** The heading in force at option `i` (the nearest one at or before it), or null. Pure. */
export function headingAt(items, i) {
  for (let k = Math.min(i, items.length - 1); k >= 0; k--) if (items[k]?.heading) return items[k].heading;
  return null;
}

/** The width the number column needs ("1." → 2, "10." → 3) plus the gap. Pure. */
export const numberWidth = (count) => String(count).length + 1;

/** The visible window of items around the cursor. Pure. */
export function windowOf(count, cursor, pageSize) {
  if (count <= pageSize) return { start: 0, end: count };
  let start = Math.min(Math.max(0, cursor - Math.floor(pageSize / 2)), count - pageSize);
  return { start, end: start + pageSize };
}

/** The new cursor after an arrow key. Pure. */
export function moveCursor(cursor, count, key) {
  if (!count) return 0;
  if (key === "up") return (cursor - 1 + count) % count;
  if (key === "down") return (cursor + 1) % count;
  if (key === "home") return 0;
  if (key === "end") return count - 1;
  return cursor;
}

/** Typing digits: the typed text so far → { typed, cursor }. A number that does not exist starts again from the last digit. Pure. */
export function jumpTo(typed, digit, count, cursor) {
  let t = typed + digit;
  if (!(Number(t) >= 1 && Number(t) <= count)) t = digit;
  const n = Number(t);
  return n >= 1 && n <= count ? { typed: t, cursor: n - 1 } : { typed: "", cursor };
}

/** The index the arrow starts on: `def` is a value, a name, or an index. Pure. */
export function startIndex(items, def) {
  if (def === undefined) return 0;
  const byValue = items.findIndex((c) => itemValue(c) === def);
  if (byValue >= 0) return byValue;
  if (typeof def === "number" && def >= 0 && def < items.length) return def;
  const byName = items.findIndex((c) => itemName(c) === def);
  return byName >= 0 ? byName : 0;
}

const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, "");
/** Terminal cells of one character: wide characters (CJK, most emoji) take 2, combining marks 0, the rest 1. Pure. */
export const cellWidth = (ch) => {
  const c = ch.codePointAt(0);
  if (c >= 0x300 && c <= 0x36f || c === 0x200d || c >= 0xfe00 && c <= 0xfe0f) return 0;
  return c >= 0x1100 && (c <= 0x115f || c >= 0x2e80 && c <= 0xa4cf || c >= 0xac00 && c <= 0xd7a3 || c >= 0xf900 && c <= 0xfaff || c >= 0xfe30 && c <= 0xfe6f || c >= 0xff00 && c <= 0xff60 || c >= 0x1f300 && c <= 0x1faff) ? 2 : 1;
};
/** How many terminal rows these lines take: long lines WRAP onto the next row and all their text stays readable; the count decides how far up the menu is erased. Pure. */
export const rowsOf = (lines, columns) => lines.reduce((a, l) => a + Math.max(1, Math.ceil([...stripAnsi(l)].reduce((w, ch) => w + cellWidth(ch), 0) / Math.max(10, columns || 80))), 0);

/** Cuts a plain text to `max` visible characters, ending with "…". Pure. */
export const fit = (text, max) => { const a = [...String(text)]; return !Number.isFinite(max) || a.length <= max ? String(text) : `${a.slice(0, Math.max(1, max - 1)).join("")}…`; };

/**
 * The lines of the menu. `style` = { green, bold, gray, cyan } functions (identity by default, so tests need no colours). Pure.
 * `columns` (the terminal width): an option longer than one row is cut with "…", so every option is exactly ONE row and the menu can be erased and redrawn
 * without counting wrapped rows (a wrong count erased the line above the menu).
 */
export function menuLines({ message, items, cursor, pageSize = 12, style = {}, columns = Infinity }) {
  const id = (x) => x;
  const { green = id, bold = id, gray = id, cyan = id, red = id } = style;
  const w = numberWidth(items.length);
  const names = items.map((c) => fit(itemName(c), columns - w - 3)); // "❯ " + the text + one spare column
  const { start, end } = windowOf(names.length, cursor, pageSize);
  const lines = [`${green("?")} ${bold(message)} ${gray("(↑↓ or type a number, Enter)")}`];
  if (start > 0) lines.push(gray(`  ${start} more above`));
  for (let i = start; i < end; i++) {
    // v1.5.5: a section heading stands above its first option; when the window starts inside a section, that section's heading is repeated so the list is never read without it
    const head = items[i]?.heading || (i === start && start > 0 ? headingAt(items, i) : null);
    if (head) lines.push(bold(cyan(fit(`  ${items[i]?.heading ? "" : "(continued) "}${String(head).toUpperCase()}`, columns - 1))));
    const on = i === cursor;
    const mark = on ? "❯".padEnd(w) : `${i + 1}.`.padEnd(w);
    const danger = isDanger(items[i]);
    lines.push(on ? (danger ? bold(red(`${mark} ${names[i]}`)) : cyan(`${mark} ${names[i]}`)) : `${gray(mark)} ${danger ? red(names[i]) : names[i]}`);
    // v1.6.1: the gray explanation under an option (only options that need one carry it)
    if (items[i]?.hint) lines.push(gray(`${" ".repeat(w + 1)}${fit(items[i].hint, columns - w - 3)}`));
  }
  if (end < names.length) lines.push(gray(`  ${names.length - end} more below`));
  return lines;
}
