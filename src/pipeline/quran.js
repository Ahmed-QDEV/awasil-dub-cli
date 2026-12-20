// quran.js — v1.5.5: recognises Quranic verses in a transcript and gives back their EXACT text.
//
// The text is the Tanzil Project's Quran text (src/data/quran-uthmani.txt, Creative Commons Attribution 3.0), kept byte for byte as downloaded: the terms of use forbid changing it,
// and its copyright block stays inside the file. Nothing here writes to it; the letters are only READ, and a simplified copy of each word (no marks) lives in memory for the search.
//
// WHY A SEARCH AND NOT A LOOKUP: what the speech engine writes for a recitation is not the text of the Mushaf (missing marks, a letter heard wrongly, a word dropped or doubled, a pause
// cut in the middle of a verse). So a passage is matched like this:
//   1. every word is reduced to its letters (marks, tatweel, hamza and alef shapes unified) — the same reduction for the passage and for the Quran;
//   2. words that are rare in the Quran "vote" for the place of the passage (a seed per word, grouped by the diagonal they fall on);
//   3. around each of the best places the passage is aligned word by word with a local alignment that tolerates a wrong letter, a missing word or an extra word;
//   4. what is left over at the start or the end of the passage (a Basmala before a verse, a second verse) is aligned again, up to three pieces;
//   5. the result is accepted only when it covers most of the passage and most of its words really match. Otherwise it is NOT a verse (or not sure): nothing is replaced.
// Pure: no printing, no network. The file is read once (loadQuran).
import fs from "node:fs";

export const QURAN_CREDIT = "Quran text: Tanzil Project (https://tanzil.net), Creative Commons Attribution 3.0 — used unmodified.";
export const QURAN_FILE = new URL("../data/quran-uthmani.txt", import.meta.url);
export const QURAN_VERSES = 6236;

/** Thresholds (calibrated on perturbed verses and on ordinary Arabic prose in tests/v1_12.test.js). */
export const LIMITS = {
  minWords: 3, // a passage shorter than this cannot be told from ordinary words
  minMatched: 3, // aligned words that really match
  minCoverage: 0.8, // share of the passage's words inside the accepted pieces
  minPieceShare: 0.6, // inside one piece: share of its words that match
  minExtraPiece: 4, // matched words a second or third piece needs
  minSim: 0.7, // two words "match" from this similarity
  maxPieces: 3,
  commonWord: 250, // a word that occurs more often than this in the Quran is no seed
};

/** Parses the Tanzil text format: `sura|aya|text` lines; lines starting with # are the notice. @returns {{verses:{s:number,a:number,text:string}[], header:string[]}} */
export function parseTanzil(raw) {
  const verses = [];
  const header = [];
  for (const line of String(raw).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith("#")) { header.push(line); continue; }
    const m = line.match(/^(\d+)\|(\d+)\|(.*)$/);
    if (m) verses.push({ s: Number(m[1]), a: Number(m[2]), text: m[3].trim() });
  }
  return { verses, header };
}

// ---- the reduction of a word to its letters ------------------------------------------------------
const MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u08d3-\u08ff\u0640\u200b-\u200f\u202a-\u202e\u061c\ufeff]/g;
const KEEP = /[^\u0621-\u064a]/g;
/** The letters of a word without marks, with the shapes of alef, ya, ta marbuta and the hamza carriers unified. Pure. */
export function reduceWord(word) {
  return String(word ?? "")
    .normalize("NFKC")
    .replace(MARKS, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627") // آ أ إ ٱ → ا
    .replace(/\u0649/g, "\u064a") // ى → ي
    .replace(/\u0629/g, "\u0647") // ة → ه
    .replace(/\u0626/g, "\u064a") // ئ → ي
    .replace(/\u0624/g, "\u0648") // ؤ → و
    .replace(KEEP, "");
}
/** Words of a text, reduced; empty ones dropped. */
export const reduceText = (text) => String(text ?? "").split(/\s+/).map(reduceWord).filter(Boolean);
/** The skeleton used to find seeds: the reduced word without any alef (Uthmani writes some alefs as marks, the usual spelling writes them as letters). */
const skeleton = (w) => w.replace(/\u0627/g, "");

/** How alike two reduced words are, 0–1. Pure. */
export function wordSim(a, b) {
  if (a === b) return 1;
  const sa = skeleton(a);
  if (sa && sa === skeleton(b)) return 0.95;
  const n = a.length;
  const m = b.length;
  if (!n || !m) return 0;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[m] / Math.max(n, m);
}

// ---- the index ----------------------------------------------------------------------------------
const BASMALA = reduceText("بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ");
/**
 * @param {{s:number,a:number,text:string}[]} verses
 * @returns the search index: `words` (every reduced word of the Quran in order, with its verse and its place in the verse), `verses` (with the original words), `seeds` (skeleton → positions)
 */
export function buildIndex(verses) {
  const words = [];
  const vs = [];
  const seeds = new Map();
  const pairs = new Map(); // two neighbouring words → positions of the first (a short passage of common words is found by its pairs)
  for (const [vi, v] of verses.entries()) {
    const orig = v.text.split(/\s+/).filter(Boolean);
    const first = words.length;
    orig.forEach((o, oi) => {
      const n = reduceWord(o);
      if (!n) return; // a sign standing alone: stays in the original text, has no letters to search
      const pos = words.length;
      words.push({ n, vi, oi });
      const k = skeleton(n) || n;
      let list = seeds.get(k);
      if (!list) seeds.set(k, (list = []));
      list.push(pos);
    });
    // Tanzil writes the Basmala in front of the first verse of every sura except the first and the ninth: a recitation of that verse may or may not start with it
    const bas = v.a === 1 && v.s !== 1 && v.s !== 9 && BASMALA.every((b, i) => words[first + i]?.n === b);
    for (let p = first; p < words.length - 1; p++) { // the pairs inside this verse (the words array ends with it)
      const k2 = `${skeleton(words[p].n)} ${skeleton(words[p + 1].n)}`;
      let l2 = pairs.get(k2);
      if (!l2) pairs.set(k2, (l2 = []));
      l2.push(p);
    }
    vs.push({ s: v.s, a: v.a, orig, first, core: first + (bas ? BASMALA.length : 0), last: words.length - 1 });
  }
  return { words, verses: vs, seeds, pairs };
}

let cached = null;
/** Reads src/data/quran-uthmani.txt once and builds the index. @returns {ReturnType<typeof buildIndex> & {header:string[]}} */
export function loadQuran(file = QURAN_FILE) {
  if (cached && file === QURAN_FILE) return cached;
  const { verses, header } = parseTanzil(fs.readFileSync(file, "utf8"));
  const idx = { ...buildIndex(verses), header };
  if (file === QURAN_FILE) cached = idx;
  return idx;
}

// ---- the alignment ------------------------------------------------------------------------------
const GAP = -1;
const pairScore = (sim) => (sim >= 0.85 ? 2 : sim >= LIMITS.minSim ? 1.2 : sim >= 0.5 ? -0.2 : -1.2);

/** Local (Smith–Waterman) alignment of the passage words q[lo..hi] with the Quran words w0..w1. @returns the best piece or null */
function align(q, lo, hi, idx, w0, w1) {
  const n = hi - lo + 1;
  const m = w1 - w0 + 1;
  if (n < 1 || m < 1) return null;
  const H = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  const T = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1)); // 1 diagonal, 2 up (passage word without a partner), 3 left (Quran word without a partner)
  const S = Array.from({ length: n }, () => new Float32Array(m));
  let best = 0;
  let bi = 0;
  let bj = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sim = wordSim(q[lo + i - 1], idx.words[w0 + j - 1].n);
      S[i - 1][j - 1] = sim;
      const d = H[i - 1][j - 1] + pairScore(sim);
      const u = H[i - 1][j] + GAP;
      const l = H[i][j - 1] + GAP;
      const v = Math.max(0, d, u, l);
      H[i][j] = v;
      T[i][j] = v === 0 ? 0 : v === d ? 1 : v === u ? 2 : 3;
      if (v > best) { best = v; bi = i; bj = j; }
    }
  }
  if (best <= 0) return null;
  let i = bi;
  let j = bj;
  let matched = 0;
  let simSum = 0;
  let firstI = bi;
  let firstJ = bj;
  while (i > 0 && j > 0 && H[i][j] > 0) {
    const t = T[i][j];
    if (t === 1) {
      const s = S[i - 1][j - 1];
      if (s >= LIMITS.minSim) { matched++; simSum += s; }
      firstI = i; firstJ = j; i--; j--;
    } else if (t === 2) i--; else if (t === 3) j--; else break;
  }
  const qFrom = lo + firstI - 1;
  const qTo = lo + bi - 1;
  const span = qTo - qFrom + 1;
  return { qFrom, qTo, from: w0 + firstJ - 1, to: w0 + bj - 1, matched, share: matched / span, sim: matched ? simSum / matched : 0, score: best };
}

/** The best place for the passage words q[lo..hi]: seeds vote for a diagonal, the best few diagonals are aligned. */
function bestPiece(q, lo, hi, idx) {
  const n = hi - lo + 1;
  const votes = new Map();
  for (let qi = lo; qi <= hi; qi++) {
    const k = skeleton(q[qi]) || q[qi];
    const list = idx.seeds.get(k);
    if (!list || list.length > LIMITS.commonWord) continue;
    const w = 1 / Math.log(2 + list.length);
    for (const p of list) {
      const bin = Math.round((p - (qi - lo)) / 4);
      votes.set(bin, (votes.get(bin) || 0) + w);
    }
  }
  for (let qi = lo; qi < hi; qi++) {
    const list = idx.pairs.get(`${skeleton(q[qi])} ${skeleton(q[qi + 1])}`);
    if (!list || list.length > LIMITS.commonWord) continue;
    const w = 2 / Math.log(2 + list.length);
    for (const p of list) {
      const bin = Math.round((p - (qi - lo)) / 4);
      votes.set(bin, (votes.get(bin) || 0) + w);
    }
  }
  const top = [...votes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  let best = null;
  for (const [bin] of top) {
    const d = bin * 4;
    const w0 = Math.max(0, d - 10);
    const w1 = Math.min(idx.words.length - 1, d + n + 10);
    const piece = align(q, lo, hi, idx, w0, w1);
    if (piece && (!best || piece.score > best.score)) best = piece;
  }
  return best;
}

const refOf = (idx, p0, p1) => {
  const a = idx.verses[idx.words[p0].vi];
  const b = idx.verses[idx.words[p1].vi];
  if (a === b) return `${a.s}:${a.a}`;
  return a.s === b.s ? `${a.s}:${a.a}-${b.a}` : `${a.s}:${a.a}-${b.s}:${b.a}`;
};
/** The exact words of the Quran from word position p0 to p1 (the original letters, marks included). */
function exactText(idx, p0, p1) {
  const out = [];
  let vi = idx.words[p0].vi;
  let oi = idx.words[p0].oi;
  const endV = idx.words[p1].vi;
  const endO = idx.words[p1].oi;
  for (;;) {
    const orig = idx.verses[vi].orig;
    const stop = vi === endV ? endO : orig.length - 1;
    out.push(...orig.slice(oi, stop + 1));
    if (vi === endV) break;
    vi++; oi = 0;
  }
  return out.join(" ");
}
const isPartial = (idx, p0, p1) => {
  const v0 = idx.verses[idx.words[p0].vi];
  return (p0 !== v0.first && p0 !== v0.core) || p1 !== idx.verses[idx.words[p1].vi].last;
};

/**
 * Is this passage a recitation of the Quran? @param {string} text what the speech engine wrote
 * @returns {null | {ref:string, text:string, partial:boolean, coverage:number, sim:number, pieces:{ref:string,text:string,partial:boolean}[]}}
 *   `text` = the EXACT Quran text of the pieces found, in the order of the passage; `ref` = e.g. "2:255" or "2:255-256" (pieces joined by " + ")
 */
export function matchQuran(text, idx = loadQuran()) {
  const q = reduceText(text);
  if (q.length < LIMITS.minWords) return null;
  const pieces = [];
  const walk = (lo, hi) => {
    if (pieces.length >= LIMITS.maxPieces || hi - lo + 1 < LIMITS.minWords) return;
    const p = bestPiece(q, lo, hi, idx);
    if (!p || p.matched < LIMITS.minMatched || p.share < LIMITS.minPieceShare) return;
    if (pieces.length && p.matched < LIMITS.minExtraPiece) return; // a second or third piece must be a real stretch, or a few common words would be taken for a verse
    pieces.push(p);
    walk(lo, p.qFrom - 1);
    walk(p.qTo + 1, hi);
  };
  walk(0, q.length - 1);
  if (!pieces.length) return null;
  pieces.sort((a, b) => a.qFrom - b.qFrom);
  const covered = pieces.reduce((a, p) => a + (p.qTo - p.qFrom + 1), 0);
  const coverage = covered / q.length;
  const matched = pieces.reduce((a, p) => a + p.matched, 0);
  if (coverage < LIMITS.minCoverage || matched < LIMITS.minMatched) return null;
  // a piece that is only the Basmala of some sura is the Basmala of the Fatiha (1:1): the same words, one reference
  for (const p of pieces) {
    const v = idx.verses[idx.words[p.from].vi];
    if (v.core > v.first && p.to < v.core && p.from >= v.first) { const k = p.from - v.first; p.to = idx.verses[0].first + (p.to - v.first); p.from = idx.verses[0].first + k; }
  }
  const out = pieces.map((p) => ({ ref: refOf(idx, p.from, p.to), text: exactText(idx, p.from, p.to), partial: isPartial(idx, p.from, p.to) }));
  const simSum = pieces.reduce((a, p) => a + p.sim * p.matched, 0);
  return {
    ref: out.map((p) => p.ref).join(" + "), text: out.map((p) => p.text).join(" "), partial: out.some((p) => p.partial),
    coverage: Math.round(coverage * 100) / 100, sim: Math.round((simSum / matched) * 100) / 100, pieces: out,
  };
}

/** The text of whole verses `s:a` … `s:b` (for a reference typed by hand). @returns {string|null} */
export function versesText(s, a, b = a, idx = loadQuran()) {
  const list = idx.verses.filter((v) => v.s === Number(s) && v.a >= Number(a) && v.a <= Number(b));
  return list.length ? list.map((v) => v.orig.join(" ")).join(" ") : null;
}

/**
 * Marks the verses among the units of a transcript. A unit is a candidate when `isCandidate(unit)` (default: the unit is Arabic speech kept as recorded). A recognised unit gets
 * `quran: {ref, partial, coverage, sim}` and its text becomes the exact Quran text; a doubtful match is marked uncertain. Pure: returns new objects.
 * @returns {{units:object[], found:{id:string, ref:string}[], checked:number}}
 */
export function markVerses(units, { idx = loadQuran(), isCandidate = (u) => u.lang === "ar" } = {}) {
  const found = [];
  let checked = 0;
  const out = units.map((u) => {
    if (!isCandidate(u) || !u.text) return u;
    checked++;
    const m = matchQuran(u.text, idx);
    if (!m) return u;
    found.push({ id: u.id, ref: m.ref });
    return { ...u, text: m.text, quran: { ref: m.ref, partial: m.partial, coverage: m.coverage, sim: m.sim }, uncertain: Boolean(u.uncertain) && (m.partial || m.coverage < 0.9 || m.sim < 0.8) };
  });
  return { units: out, found, checked };
}

/**
 * Only Quranic verses are kept (no language is ignored): Arabic that was NOT recognised as a verse is not kept. It goes back to the dubbed language and is marked uncertain, so the person
 * listens to it in step 2 (changing its tag to QR keeps it). An Arabic unit without any text stays kept (nothing can be dubbed from it). Pure.
 * @returns {{units:object[], back:number}}
 */
export function releaseNonVerses(units) {
  let back = 0;
  const out = units.map((u) => (u.lang === "ar" && !u.quran && u.text ? (back++, { ...u, lang: "en", uncertain: true }) : u));
  return { units: out, back };
}

/** `﴿2:255﴾` — how a reference is written in front of the text of a verse line. */
export const refMark = (ref) => `\ufd3f${ref}\ufd3e`;
/** Reads `﴿…﴾` at the start of a line's text → { ref, rest } or null. */
export function readRefMark(body) {
  const m = String(body ?? "").match(/^\s*[\ufd3f(]\s*(\d{1,3}:\d{1,3}(?:-\d{1,3}(?::\d{1,3})?)?(?:\s*\+\s*\d{1,3}:\d{1,3}(?:-\d{1,3}(?::\d{1,3})?)?)*)\s*[\ufd3e)]\s?(.*)$/s);
  return m ? { ref: m[1].replace(/\s+/g, ""), rest: m[2] } : null;
}
