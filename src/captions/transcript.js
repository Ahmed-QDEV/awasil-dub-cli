// The transcript model: each "cue" = one timed caption line, with its words and their timings:
// { id, start, end, text, words: [{ word, start, end }] }
import { round3 } from "./utils/helpers.js";

const SENTENCE_END = /[.!?؟…。！？]["”')\]»]*$/;
const SOFT_BREAK = /[,،;؛、]$/;

const CJK_CHAR = /^[\u3040-\u30FF\u3400-\u9FFF\uFF00-\uFFEF\u3000-\u303F]$/;
/** Chinese/Japanese words are single characters: they are written WITHOUT spaces. */
export const isCjkWords = (words) => words.length > 0 && words.filter((w) => CJK_CHAR.test(w.word)).length >= words.length * 0.5;
const joinWords = (words) => words.map((w) => w.word).join(isCjkWords(words) ? "" : " ");

function makeCue(id, words) {
  return {
    id,
    start: words[0].start,
    end: words[words.length - 1].end,
    text: joinWords(words),
    words: words.map((w) => ({ ...w })),
  };
}

/**
 * Splits the raw words (from Whisper) into short caption lines that are ready for review:
 * It breaks at: excess length, excess duration, a long silence, the end of a sentence, or a comma after a suitable length.
 */
export function segmentWords(
  words,
  { maxChars = 42, maxDuration = 6, pause = 0.7, minWordsToBreakOnPunct = 3 } = {}
) {
  const cues = [];
  let cur = [];
  const flush = () => {
    if (cur.length) cues.push(makeCue(cues.length + 1, cur));
    cur = [];
  };

  for (const w of words) {
    if (cur.length) {
      const prev = cur[cur.length - 1];
      const textLen = (joinWords(cur).length + 1 + w.word.length) * (isCjkWords(cur) ? 2 : 1); // a Chinese character is about two Latin letters wide
      if (w.start - prev.end > pause || textLen > maxChars || w.end - cur[0].start > maxDuration) {
        flush();
      }
    }
    cur.push(w);
    const len = joinWords(cur).length * (isCjkWords(cur) ? 2 : 1);
    if (SENTENCE_END.test(w.word) && cur.length >= minWordsToBreakOnPunct) flush();
    else if (SOFT_BREAK.test(w.word) && len >= maxChars * 0.6) flush();
  }
  flush();
  return cues;
}

/** Splits text into tokens: words by spaces, or single characters for Chinese/Japanese. */
export function tokenize(text) {
  const t = String(text).trim().replace(/\s+/g, " ");
  if (!t) return [];
  const compact = t.replace(/\s/g, "");
  const cjk = (compact.match(/[\u3040-\u30FF\u3400-\u9FFF]/g) || []).length;
  if (cjk >= compact.length * 0.5) return Array.from(compact);
  return t.split(" ");
}

/** Spreads the time [start,end] over the words of a new text in proportion to the length of each word. */
export function distributeWords(text, start, end) {
  const tokens = tokenize(text);
  if (!tokens.length) return [];
  const weights = tokens.map((tk) => Math.max(1, Array.from(tk).length));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = Math.max(end - start, 0.01 * tokens.length);
  let cursor = start;
  return tokens.map((word, i) => {
    const s = cursor;
    cursor += (span * weights[i]) / total;
    return { word, start: round3(s), end: round3(i === tokens.length - 1 ? start + span : cursor) };
  });
}

/**
 * Rebuilds the words of a line after its text was edited: if the number of words is unchanged we keep the
 * original word timings exactly (a spelling fix); otherwise the time is spread proportionally.
 */
export function rebuildWords(cue, newText) {
  const tokens = tokenize(newText);
  if (cue.words?.length && cue.words.length === tokens.length) {
    return cue.words.map((w, i) => ({ ...w, word: tokens[i] }));
  }
  return distributeWords(newText, cue.start, cue.end);
}

export function setCueText(cue, newText) {
  const text = String(newText).trim().replace(/\s+/g, " ");
  return { ...cue, text, words: rebuildWords(cue, text) };
}

const timeKey = (c) => `${c.start.toFixed(2)}|${c.end.toFixed(2)}`;

/**
 * Matches the edited lines (imported from an SRT file after manual editing) with the original ones
 * by timing, so that the word timings stay exact when only the text changes.
 */
export function reconcileCues(original, edited) {
  const byTime = new Map(original.map((c) => [timeKey(c), c]));
  const out = [];
  for (const e of edited) {
    const text = String(e.text).trim().replace(/\s+/g, " ");
    if (!text) continue;
    const base = byTime.get(timeKey(e));
    const cue = { id: out.length + 1, start: e.start, end: e.end, text, words: [] };
    cue.words = base ? rebuildWords(base, text) : distributeWords(text, e.start, e.end);
    // Batch 3: the "verse" mark survives manual editing; ﴿ ﴾ in the text makes the line a Quran verse automatically.
    if (base?.quran || /[﴿﴾]/.test(text)) cue.quran = true;
    out.push(cue);
  }
  return out;
}

/** Search and replace across all lines. Returns {cues, count} */
export function replaceInCues(cues, find, replacement) {
  if (!find) return { cues, count: 0 };
  let count = 0;
  const next = cues.map((c) => {
    if (!c.text.includes(find)) return c;
    count += c.text.split(find).length - 1;
    return setCueText(c, c.text.split(find).join(replacement));
  });
  return { cues: next, count };
}

/** Copies the lines and renumbers them */
export function renumber(cues) {
  return cues.map((c, i) => ({ ...c, id: i + 1 }));
}

/**
 * Cuts out the lines that fall within [start,end] and shifts the time so that it starts from zero.
 * (For short clips: words outside the range are dropped.)
 */
export function cuesInRange(cues, start, end) {
  const out = [];
  for (const c of cues) {
    if (c.end <= start || c.start >= end) continue;
    const words = c.words
      .filter((w) => w.start >= start - 0.05 && w.end <= end + 0.05)
      .map((w) => ({
        word: w.word,
        start: round3(Math.max(0, w.start - start)),
        end: round3(Math.min(end - start, w.end - start)),
      }));
    if (!words.length) continue;
    out.push({
      id: out.length + 1,
      start: words[0].start,
      end: words[words.length - 1].end,
      text: words.map((w) => w.word).join(" "),
      words,
      ...(c.quran ? { quran: true } : {}),
    });
  }
  return out;
}

/** Joins all the words into a single list */
export function allWords(cues) {
  return cues.flatMap((c) => c.words);
}

/** Marks the lines from..to (numbering starts at 1) as Quran verses, or removes the mark. */
export function setQuranFlag(cues, from, to, flag) {
  return cues.map((c, i) => {
    if (i + 1 < from || i + 1 > to) return c;
    const { quran, ...rest } = c;
    return flag ? { ...rest, quran: true } : rest;
  });
}
