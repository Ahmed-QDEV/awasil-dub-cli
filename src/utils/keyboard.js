// keyboard.js — answers typed while the keyboard is still set to Arabic. Pure.
// v1.6.2: on the Arabic layout the Y key writes "غ" and the N key writes "ى"; both mean what the key says.

const YES = ["y", "yes", "غ", "نعم"];
const NO = ["n", "no", "ى", "لا"];

/** true / false for a yes-or-no answer, `def` for an empty one, null when it is neither (ask again). */
export function readYesNo(text, def) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t) return def;
  if (YES.includes(t)) return true;
  return NO.includes(t) ? false : null;
}

/** Arabic and Persian digits as 0-9; anything else unchanged. */
export const westernDigits = (text) => String(text ?? "").replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0xf));
