// keepPhrases.js — Arabic phrases that Whisper writes in LATIN letters inside an English line.
// Batch v0.8.0: the Salam greeting ("Assalamu alaikum wa rahmatullahi wa barakatuh") must keep its original voice. Whisper spells it in Latin
// letters, so the line was classed English and the greeting was translated and replaced. Found here from the text, in the many spellings
// Whisper produces, and split out of the line as KEPT speech (autofix.js does the splitting).

const norm = (w) => String(w).toLowerCase().replace(/[^a-z]/g, "");

// salam / assalamu / as-salamu / assalaam / salaam …
const SALAM = /^(?:as|al)?sa+la+a?m+u?$/;
// alaikum / alaykum / aleikum / alekum / alaikom …
const ALAIKUM = /^a?l[ae][iy]?k[uo]m$/;
// glued forms: assalamualaikum, salamalaikum, wa-alaikum-assalam written as one word
const SALAM_ALAIKUM = /^(?:as|al)?sa+la+a?m+u?a?l[ae][iy]?k[uo]m$/;
const RAHMA = /^(?:wa)?rahmat(?:u|ul)?lah[iu]?$/; // rahmatullahi / warahmatullahi
const BARAKA = /^(?:wa)?barakat(?:u|uh|uhu)?$/;
const BARAKATUH = /^(?:wa)?barakat(?:uh|uhu)$/;
const WA = /^wa$/;

/** Length (in words) of a greeting starting at words[i], 0 if none. */
function greetingAt(words, i) {
  const n = (k) => (i + k < words.length ? norm(words[i + k]) : "");
  let len = 0;
  if (SALAM_ALAIKUM.test(n(0))) len = 1; //  assalamualaikum
  else if (SALAM.test(n(0)) && ALAIKUM.test(n(1))) len = 2; //  assalamu alaikum
  else if (WA.test(n(0)) && ALAIKUM.test(n(1)) && SALAM.test(n(2))) len = 3; //  wa alaikum assalam
  else if (/^(?:wa)?alaikum$/.test(n(0)) && SALAM.test(n(1))) len = 2; //  waalaikum assalam
  else if (/^waalaikumsalam$|^waalaikumussalam$|^waalaykumassalam$/.test(n(0))) len = 1;
  // v1.0.0: the SECOND half of the greeting when Whisper put it in a segment of its own ("wa rahmatullahi wa barakatuh", "wa barakatuh"): it must stay Arabic too.
  // (A bare "barakat" is NOT matched — it is also a family name; only the -uh / -uhu endings are the blessing.)
  else if (RAHMA.test(n(0))) len = 1;
  else if (WA.test(n(0)) && RAHMA.test(n(1))) len = 2;
  else if (BARAKATUH.test(n(0))) len = 1;
  else if (WA.test(n(0)) && BARAKATUH.test(n(1))) len = 2;
  else return 0;
  // the usual continuation: wa rahmatullahi (wa barakatuh)
  let k = len;
  if (RAHMA.test(n(k))) k += 1;
  else if (WA.test(n(k)) && RAHMA.test(n(k + 1))) k += 2;
  const BL = k > len ? BARAKA : BARAKATUH; // after "rahmatullahi" a bare "barakat" is part of the greeting; otherwise only the -uh/-uhu blessing counts
  if (BL.test(n(k))) k += 1;
  else if (WA.test(n(k)) && BL.test(n(k + 1))) k += 2;
  return k;
}

/** "Subhanallah, ma sha Allah" → [["subhanallah"], ["ma","sha","allah"]] */
export function parseCustomPhrases(setting) {
  return String(setting || "").split(/[,\n؛;]/).map((p) => p.trim().split(/\s+/).map(norm).filter(Boolean)).filter((p) => p.length);
}

/**
 * @param words   the words of a line
 * @param custom  parseCustomPhrases(...) — extra phrases to keep (matched on lower-case letters only)
 * @returns {{from:number,to:number}[]}  word ranges [from, to) to keep in the original voice
 */
export function findKeepPhrases(words, custom = []) {
  const out = [];
  for (let i = 0; i < words.length; ) {
    let len = greetingAt(words, i);
    for (const p of custom) {
      if (p.length > len && p.every((w, k) => i + k < words.length && norm(words[i + k]) === w)) len = p.length;
    }
    if (len) { out.push({ from: i, to: i + len }); i += len; } else i++;
  }
  return out;
}
