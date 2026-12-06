// blocks.js — "big block" mode for the Urdu voice.
//
//   Instead of one audio file per Urdu piece (70–120 files), the pieces are grouped into a few BLOCKS
//   (each piece on its own line, ending with "۔" so any voice pauses there). You turn each block into ONE
//   audio file; the tool then finds where every piece ends and cuts the block back into pieces.
//
//   Finding the cuts (best method first):
//     1. ASR alignment — the block audio is transcribed (Urdu, word timestamps) ONLY to learn WHEN words were
//        spoken; those words are aligned to the known translation text, and each cut is snapped to the pause
//        between the last word of one piece and the first word of the next. The transcript itself is thrown away.
//     2. Silence + length — without ASR: pauses are matched to where each piece should end, judging by how long
//        its text is.
//   Every cut gets OK / CHECK, and the result is written to an editable cuts file.
import crypto from "node:crypto";
import { formatTime, parseTime, round3 } from "../utils/time.js";

const STRONG_PAUSE = 0.4; // a pause at least this long is a sentence-end pause, not a comma
const END_PUNCT = /[۔.!?؟…]["'”’)\]»]*\s*$/;
export const ensureEnd = (t) => {
  const s = String(t).trim();
  return END_PUNCT.test(s) ? s : s.replace(/[،,;:؛\-–—\s]+$/, "") + "۔";
};
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);
const clen = (s) => [...s].length;

// ------------------------------------------------------------------------------------------
// 1. grouping
// ------------------------------------------------------------------------------------------
function makeBlock(ps, i) {
  const text = ps.map((p) => ensureEnd(p.text)).join("\n\n") + "\n";
  return {
    id: `B${String(i + 1).padStart(2, "0")}`,
    pieces: ps.map((p) => ({ id: p.ttsId, text: p.text, lineId: p.lineId })),
    text, hash: sha(text), chars: clen(text),
  };
}

/** Groups consecutive Urdu pieces into blocks of ≤ maxChars, preferring to break between sentences/lines. */
// Batch v0.9.0: 2999 (was 2500). `len` counts the piece + its separator, so a block's text is always ≤ maxChars characters (code points) unless ONE piece alone is longer.
export function buildBlocks(pieces, { maxChars = 2999 } = {}) {
  const ur = pieces.filter((p) => p.type === "ur");
  const len = (p) => clen(ensureEnd(p.text)) + 2;
  const groups = [];
  let cur = [];
  let size = 0;
  for (const p of ur) {
    // Batch v0.9.0: `while`, not `if`. When a block is closed at the end of the last COMPLETE line, the rest of the current line is carried into the next block —
    // and that carry + the new piece could itself be over the limit (v0.8.0 made a 3819-character block with a 2500 limit; found by the random-layout test).
    while (cur.length && size + len(p) > maxChars) {
      let k = -1; // last piece of a completed line
      for (let i = cur.length - 1; i >= 0; i--) {
        const next = i + 1 < cur.length ? cur[i + 1] : p;
        if (cur[i].lineId !== next.lineId) { k = i; break; }
      }
      const kept = k >= 0 ? cur.slice(0, k + 1).reduce((a, x) => a + len(x), 0) : 0;
      if (k >= 0 && kept >= maxChars * 0.4) {
        groups.push(cur.slice(0, k + 1));
        cur = cur.slice(k + 1);
      } else {
        groups.push(cur);
        cur = [];
      }
      size = cur.reduce((a, x) => a + len(x), 0);
    }
    cur.push(p);
    size += len(p);
  }
  if (cur.length) groups.push(cur);
  return groups.map(makeBlock);
}

// ------------------------------------------------------------------------------------------
// 2. text normalisation & word alignment
// ------------------------------------------------------------------------------------------
const MAP = { "ي": "ی", "ى": "ی", "ې": "ی", "ێ": "ی", "ئ": "ی", "ك": "ک", "ڪ": "ک", "ه": "ہ", "ة": "ہ", "ۃ": "ہ", "ھ": "ہ", "ۂ": "ہ", "ؤ": "و", "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ۓ": "ے" };
const DIAC = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const DIGIT = (c) => (/[\u0660-\u0669]/.test(c) ? String(c.charCodeAt(0) - 0x660) : /[\u06F0-\u06F9]/.test(c) ? String(c.charCodeAt(0) - 0x6f0) : c);

/** Strips diacritics/punctuation and folds Arabic/Urdu letter variants, so "کھانا"/"كهانا" compare equal. */
export function normalizeWord(w) {
  return [...String(w).normalize("NFKC").replace(DIAC, "")].map((c) => MAP[c] ?? DIGIT(c)).join("").replace(/[^\p{L}\p{N}]/gu, "");
}
export const tokenize = (text) => String(text).split(/\s+/).map(normalizeWord).filter(Boolean);

function lev(a, b) {
  if (a === b) return 0;
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}
export const similarity = (a, b) => (a === b ? 1 : 1 - lev(a, b) / Math.max(clen(a), clen(b)));

const GAP = 0.8;
const GOOD = 0.4;
/** Needleman–Wunsch over words. Returns, for every reference word, { j, sim } or null. */
export function alignWords(ref, asr) {
  const n = ref.length;
  const m = asr.length;
  const W = m + 1;
  const cost = new Float32Array((n + 1) * W);
  const dir = new Uint8Array((n + 1) * W); // 0 diag · 1 up (ref word skipped) · 2 left (asr word skipped)
  for (let i = 1; i <= n; i++) { cost[i * W] = i * GAP; dir[i * W] = 1; }
  for (let j = 1; j <= m; j++) { cost[j] = j * GAP; dir[j] = 2; }
  const sims = new Map();
  const sub = (i, j) => {
    const s = similarity(ref[i], asr[j]);
    sims.set(i * W + j, s);
    return s >= GOOD ? 1 - s : 1.5;
  };
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const d = cost[(i - 1) * W + j - 1] + sub(i - 1, j - 1);
      const u = cost[(i - 1) * W + j] + GAP;
      const l = cost[i * W + j - 1] + GAP;
      const best = Math.min(d, u, l);
      cost[i * W + j] = best;
      dir[i * W + j] = best === d ? 0 : best === u ? 1 : 2;
    }
  }
  const out = new Array(n).fill(null);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const d = dir[i * W + j];
    if (i > 0 && j > 0 && d === 0) { out[i - 1] = { j: j - 1, sim: sims.get((i - 1) * W + j - 1) }; i--; j--; }
    else if (i > 0 && (j === 0 || d === 1)) i--;
    else j--;
  }
  return out;
}

// ------------------------------------------------------------------------------------------
// 3. locating the cuts
// ------------------------------------------------------------------------------------------
/** First/last moments of actual sound, given the silences found in the block audio. */
export function speechBounds(silences, duration) {
  const s = [...silences].sort((a, b) => a.start - b.start);
  let start = 0;
  let end = duration;
  if (s.length && s[0].start <= 0.02) start = s[0].end;
  if (s.length && s[s.length - 1].end >= duration - 0.02) end = s[s.length - 1].start;
  return { start: Math.max(0, start), end: Math.max(start + 0.05, end) };
}

/** Silence whose middle is nearest to `t` within ±tol, preferring long ones. */
function silenceNear(silences, t, tol) {
  let best = null;
  for (const s of silences) {
    const mid = (s.start + s.end) / 2;
    const d = Math.abs(mid - t) - Math.min(0.3, s.end - s.start);
    if (Math.abs(mid - t) <= tol + (s.end - s.start) / 2 && (!best || d < best.d)) best = { s, d };
  }
  return best ? best.s : null;
}

/** Cuts from ASR word timestamps aligned to the known text. Returns null if the ASR is unusable. */
export function cutsByAsr({ pieces, asrWords, silences }) {
  const refs = [];
  const range = pieces.map((p) => {
    const toks = tokenize(p.text);
    const from = refs.length;
    refs.push(...toks);
    return { from, to: refs.length - 1 };
  });
  const asr = asrWords.map((w) => ({ ...w, n: normalizeWord(w.word) })).filter((w) => w.n);
  if (refs.length === 0 || asr.length < refs.length * 0.3) return null;
  const al = alignWords(refs, asr.map((w) => w.n));
  const rate = range.map(({ from, to }) => {
    let good = 0;
    for (let i = from; i <= to; i++) if (al[i] && al[i].sim >= GOOD) good++;
    return to >= from ? good / (to - from + 1) : 0;
  });
  const cuts = [];
  for (let k = 0; k < pieces.length - 1; k++) {
    let endA = null;
    for (let i = range[k].to; i >= range[k].from && endA === null; i--) if (al[i]) endA = asr[al[i].j].end;
    let startB = null;
    for (let i = range[k + 1].from; i <= range[k + 1].to && startB === null; i++) if (al[i]) startB = asr[al[i].j].start;
    let time = null;
    let silenceFound = false;
    if (endA !== null && startB !== null) {
      const lo = Math.min(endA, startB) - 0.12;
      const hi = Math.max(endA, startB) + 0.12;
      const inside = silences.filter((s) => s.end >= lo && s.start <= hi).sort((a, b) => b.end - b.start - (a.end - a.start))[0];
      if (inside) { time = (inside.start + inside.end) / 2; silenceFound = true; }
      else time = (endA + startB) / 2;
    } else if (endA !== null || startB !== null) {
      const anchor = endA ?? startB;
      const s = silenceNear(silences, anchor, 0.6);
      time = s ? (s.start + s.end) / 2 : anchor;
      silenceFound = Boolean(s);
    }
    const ok = time !== null && silenceFound && endA !== null && startB !== null && rate[k] >= 0.55 && rate[k + 1] >= 0.55;
    cuts.push({ time, status: ok ? "ok" : "check", method: "asr" });
  }
  return { cuts, rate };
}

/** Cuts without ASR: pauses chosen so each piece ends where its text length says it should. */
export function cutsBySilence({ pieces, silences, duration }) {
  const N = pieces.length;
  if (N < 2) return { cuts: [] };
  const { start: s0, end: s1 } = speechBounds(silences, duration);
  const chars = pieces.map((p) => Math.max(1, clen(normalizeWord(p.text.replace(/\s+/g, "")) || p.text)));
  const total = chars.reduce((a, b) => a + b, 0);
  const expected = [];
  let acc = 0;
  for (let i = 0; i < N - 1; i++) { acc += chars[i]; expected.push(s0 + ((s1 - s0) * acc) / total); }
  const cand = silences
    .filter((s) => s.start > s0 + 0.05 && s.end < s1 - 0.05 && s.end - s.start >= 0.12)
    .map((s) => ({ mid: (s.start + s.end) / 2, dur: s.end - s.start }))
    .sort((a, b) => a.mid - b.mid);
  const S = cand.length;
  const proportional = () => ({ cuts: expected.map((t) => ({ time: t, status: "check", method: "length" })) });
  if (S < N - 1) return proportional();
  const c = (i, j) => (((cand[j].mid - expected[i]) / Math.max(1, s1 - s0)) * 25) ** 2 + Math.max(0, 0.5 - cand[j].dur);
  const INF = 1e12;
  const dp = Array.from({ length: N - 1 }, () => new Array(S).fill(INF));
  const from = Array.from({ length: N - 1 }, () => new Array(S).fill(-1));
  for (let j = 0; j < S; j++) dp[0][j] = c(0, j);
  for (let i = 1; i < N - 1; i++) {
    let bestPrev = INF;
    let bestIdx = -1;
    for (let j = 0; j < S; j++) {
      if (j > 0 && dp[i - 1][j - 1] < bestPrev) { bestPrev = dp[i - 1][j - 1]; bestIdx = j - 1; }
      if (bestIdx >= 0) { dp[i][j] = bestPrev + c(i, j); from[i][j] = bestIdx; }
    }
  }
  let j = 0;
  for (let k = 1; k < S; k++) if (dp[N - 2][k] < dp[N - 2][j]) j = k;
  if (dp[N - 2][j] >= INF) return proportional();
  const pick = new Array(N - 1);
  for (let i = N - 2; i >= 0; i--) { pick[i] = j; j = from[i][j]; }
  // Confidence: the structure is unambiguous when every piece holds exactly ONE sentence end and the audio has
  // exactly N-1 clear pauses — then the clear pauses ARE the boundaries. Otherwise only a very close fit is trusted.
  const sentenceEnds = pieces.reduce((a, p) => {
    const marks = (p.text.match(/[۔.؟?!…]+/g) || []).length;
    return a + (END_PUNCT.test(p.text.trim()) ? Math.max(1, marks) : marks + 1);
  }, 0);
  const strong = cand.filter((x) => x.dur >= STRONG_PAUSE).length;
  const unambiguous = sentenceEnds === N && strong === N - 1;
  return {
    cuts: pick.map((jj, i) => {
      const dev = Math.abs(cand[jj].mid - expected[i]) / Math.max(1, s1 - s0);
      const clear = cand[jj].dur >= STRONG_PAUSE;
      return { time: cand[jj].mid, status: clear && (unambiguous || dev < 0.015) ? "ok" : "check", method: "length" };
    }),
  };
}

/**
 * Turns cuts into per-piece time ranges and runs a plausibility check (speaking speed per piece).
 * @returns {{id:string,start:number,end:number,status:"ok"|"check",note:string}[]}
 */
export function planCuts({ pieces, silences, duration, asrWords = null }) {
  const b = speechBounds(silences, duration);
  let res = asrWords ? cutsByAsr({ pieces, asrWords, silences }) : null;
  let method = "asr";
  if (!res) { res = cutsBySilence({ pieces, silences, duration }); method = "length"; }
  // boundaries ASR could not place → spread by text length between their neighbours
  const chars = pieces.map((p) => Math.max(1, clen(p.text.replace(/\s+/g, ""))));
  const t = [b.start, ...res.cuts.map((c) => c.time), b.end];
  for (let i = 1; i < t.length - 1; i++) {
    if (t[i] !== null) continue;
    let lo = i - 1;
    let hi = i + 1;
    while (t[hi] === null) hi++;
    const share = chars.slice(lo, i).reduce((a, x) => a + x, 0) / chars.slice(lo, hi).reduce((a, x) => a + x, 0);
    t[i] = t[lo] + (t[hi] - t[lo]) * share;
  }
  for (let i = 1; i < t.length; i++) if (t[i] < t[i - 1] + 0.05) t[i] = t[i - 1] + 0.05; // keep order
  const rates = pieces.map((p, i) => chars[i] / Math.max(0.05, t[i + 1] - t[i]));
  const med = [...rates].sort((a, c) => a - c)[Math.floor((rates.length - 1) / 2)];
  return pieces.map((p, i) => {
    const before = i > 0 ? res.cuts[i - 1]?.status : "ok";
    const after = i < pieces.length - 1 ? res.cuts[i]?.status : "ok";
    const odd = rates[i] < med * 0.5 || rates[i] > med * 1.9;
    const notes = [];
    if (before === "check" || after === "check") notes.push("unsure cut");
    if (odd) notes.push("speaking speed looks odd");
    return { id: p.id, start: round3(t[i]), end: round3(t[i + 1]), status: notes.length ? "check" : "ok", note: notes.join(", "), method };
  });
}

// ------------------------------------------------------------------------------------------
// 4. the editable cuts file
// ------------------------------------------------------------------------------------------
export function renderCuts(block, plan, { audio, duration, method }) {
  const head = [
    `# Cuts for block ${block.id}   (audio: ${audio}, length ${formatTime(duration)}, found by: ${method === "asr" ? "listening + text alignment" : "pauses + text length"})`,
    "# One line per Urdu piece:  id  start - end  STATUS | beginning of its text",
    "# CHECK = the tool is not sure about this piece's cuts. Listen to the block around that time.",
    "# To fix a cut, change the END of one line AND the START of the next to the same time (mm:ss.mmm).",
    "# Then choose “re-cut with my edited cuts” in the tool. Parts between two lines are simply dropped.",
    "",
  ];
  const text = new Map(block.pieces.map((p) => [p.id, p.text]));
  const body = plan.map((p) => `${p.id}  ${formatTime(p.start)} - ${formatTime(p.end)}  ${p.status === "ok" ? "OK   " : "CHECK"} | ${text.get(p.id).replace(/\s+/g, " ").slice(0, 50)}${p.note ? `   (${p.note})` : ""}`);
  return head.concat(body).join("\n") + "\n";
}

export function parseCuts(text, block, duration) {
  const issues = [];
  const out = [];
  for (const [i, raw] of String(text).split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(u\d{4})\s+([\d:.]+)\s*[-–—]\s*([\d:.]+)/);
    if (!m) { issues.push({ line: i + 1, level: "error", message: `Cannot read: ${line.slice(0, 50)}` }); continue; }
    const start = parseTime(m[2]);
    const end = Math.min(parseTime(m[3]), duration);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { issues.push({ line: i + 1, level: "error", message: `${m[1]}: invalid time range.` }); continue; }
    out.push({ id: m[1], start, end });
  }
  const want = block.pieces.map((p) => p.id);
  for (const id of want) if (!out.some((o) => o.id === id)) issues.push({ line: 0, level: "error", message: `${id} is missing from the file.` });
  for (const o of out) if (!want.includes(o.id)) issues.push({ line: 0, level: "error", message: `${o.id} does not belong to block ${block.id}.` });
  const ordered = want.map((id) => out.find((o) => o.id === id)).filter(Boolean);
  for (let i = 1; i < ordered.length; i++) if (ordered[i].start < ordered[i - 1].end - 0.02) issues.push({ line: 0, level: "error", message: `${ordered[i].id} starts before ${ordered[i - 1].id} ends.` });
  return { plan: ordered, issues };
}
