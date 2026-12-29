// invented.js — phrases the speech engine writes over silence or music although nobody said them. Pure.
// v1.6.2: left in, such a phrase ends up in the review file and, in an Arabic lecture, is translated and spoken.
import { reduceWord } from "./quran.js";

// compared letter by letter, without marks; longest first so a longer phrase is taken whole
const INVENTED = [
  "اشتركوا في القناة", "اشتركوا بالقناة", "اشترك في القناة", "لا تنسوا الاشتراك في القناة", "ولا تنسوا الاشتراك في القناة", "ترجمة نانسي قنقر",
].map((p) => p.split(" ").map(reduceWord)).sort((a, b) => b.length - a.length);

/** The text without those phrases. A text that holds none comes back exactly as it was. */
export function removeInventedText(text) {
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  const plain = words.map(reduceWord);
  const out = [];
  let removed = false;
  for (let i = 0; i < words.length;) {
    const hit = INVENTED.find((p) => p.every((x, k) => plain[i + k] === x));
    if (hit) { i += hit.length; removed = true; } else out.push(words[i++]);
  }
  if (!removed) return String(text ?? "");
  const rest = out.join(" ");
  return /[\p{L}\p{N}]/u.test(rest) ? rest : ""; // only punctuation left: nothing was said
}
