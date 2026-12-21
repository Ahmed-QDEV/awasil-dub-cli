// promptBuilder.js — end of step 2: reviewed units → script → AI request, and (step 3) the AI's reply → validated Urdu lines.
//
// The reviewed transcript is a SCRIPT made of two kinds of items, in time order:
//   line  — one English stretch  (id L001…)  → translated, spoken in Urdu, put back exactly where the English was
//   keep  — Arabic (or Urdu) recorded speech → NOT translated, stays in the original audio untouched
// The AI sees the kept items only as context markers between the lines.
import { TARGET } from "./languages.js";
import { targetFor } from "./targets.js";


const pad = (n, w = 3) => String(n).padStart(w, "0");

/** v1.0.0: in the AI's reply a line written as just "=" is MERGED into the line before it (see rule 8 of the instructions and checkMerges). */
export const MERGE = "=";
export const SHORT_LINE_SEC = 1.5; // a line spoken in at most this many seconds is marked SHORT for the AI
export const MERGE_MAX_GAP_SEC = 1.0; // two lines may only be merged when the silence between them is at most this long
export const MERGE_MAX_GROUP = 5;

/**
 * v1.2.2: JOINING. English stretches that follow each other with at most `joinGapSec` of silence between them (nothing kept in between) become ONE line: they are one
 * breath of the speaker, and dubbed as separate little clips they sound chopped (a new intonation and a dead gap at every cut). One line = one translation = one voice
 * take, and the pauses the voice makes at the commas and full stops inside it are the natural ones. A line never grows past `joinMaxSec` seconds or `joinMaxLines` stretches.
 * joinGapSec 0 = off (every stretch is its own line, as before).
 * @returns {object[]} items in time order
 */
export function buildScript(units, { joinGapSec = 0, joinMaxSec = 12, joinMaxLines = 4 } = {}) {
  const items = [];
  let l = 0;
  let k = 0;
  for (const u of [...units].sort((a, b) => a.start - b.start)) {
    if (u.lang === "en") {
      const last = /** @type {any} */ (items[items.length - 1]);
      if (joinGapSec > 0 && last && last.kind === "line" && u.start - last.end <= joinGapSec + 1e-9 && u.end - last.start <= joinMaxSec + 1e-9 && (last.joined || 1) < joinMaxLines && last.text && u.text) {
        last.text = `${last.text} ${u.text}`.replace(/\s+/g, " ").trim();
        last.end = u.end;
        last.enSec = last.end - last.start;
        last.joined = (last.joined || 1) + 1;
        (last.unitIds ||= [last.unitId]).push(u.id);
        continue;
      }
      items.push({ kind: "line", id: `L${pad(++l)}`, unitId: u.id, start: u.start, end: u.end, text: u.text, enSec: u.end - u.start });
    } else {
      items.push({ kind: "keep", id: `K${pad(++k)}`, lang: u.lang, start: u.start, end: u.end, text: u.text || "" });
    }
  }
  return items;
}
export const linesOf = (items) => items.filter((i) => i.kind === "line");

/** Splits the script into parts of roughly maxChars, only between lines; kept items travel with the next line. */
export function splitParts(items, maxChars = 4000) {
  const parts = [];
  let cur = [];
  let size = 0;
  let pending = []; // keep-items waiting for the next line
  for (const it of items) {
    if (it.kind === "keep") { pending.push(it); continue; }
    if (cur.some((x) => x.kind === "line") && size + it.text.length > maxChars) {
      parts.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(...pending, it);
    pending = [];
    size += it.text.length + 8;
  }
  if (cur.some((x) => x.kind === "line")) parts.push(cur);
  return parts;
}

const RAW_INSTRUCTIONS = `You are a professional ⟦T⟧ translator and voice-over script writer.

TASK
Below is the script of an Islamic educational video about Quran recitation (tajweed). The lines marked [L001], [L002] … are the English speech. Translate each of them into natural SPOKEN ⟦T⟧ (⟦SCRIPT⟧). A text-to-speech voice will read every ⟦T⟧ line aloud, replacing the English at exactly the same place in the video.

Between some lines you will see ">>> ARABIC RECITATION". That is a recording of Arabic that stays in the video untouched, exactly where it is shown. You do not translate it and you do not output it — it only tells you what is heard between two lines.

RULES
1. Translate by MEANING, not word for word. Write clear, simple, flowing ⟦T⟧ that sounds natural when spoken. Use respectful Islamic phrasing where appropriate.
2. Each line is spoken on its own and then the video continues (with the Arabic recording, if one follows). A sentence can continue after a recording, so make each line read naturally in that sequence — but keep each line's content inside that line. Do not move content to another line.
3. TIMING MATTERS. Each ⟦T⟧ line must be spoken in about the same time as the English it replaces. Prefer concise phrasing; do not add explanations, repetitions or extra courtesies. ⟦T⟧ should not be noticeably longer than the English.
4. Tajweed / Arabic terms written in Latin letters (ikhfa, idgham, ghunnah, madd, qalqalah, noon sakinah, letter names …) must be written in ⟦SCRIPT⟧ in their standard form (⟦TERMS⟧).
5. Write numbers as ⟦NUMBERS⟧. ⟦LATINRULE⟧
6. Use ⟦T⟧ punctuation ⟦PUNCT⟧ so the voice pauses naturally.
7. Reply with EXACTLY one line per [L…] line, in this form:
   [L001] <⟦T⟧ text>
   Do not split, skip, reorder or add lines (the only merging allowed is rule 8). Never output the ">>>" lines.
8. SHORT LINES. A line marked (SHORT 0.4 s) is spoken in under a second or two, so a whole ⟦T⟧ sentence cannot fit into it (the voice would have to be sped up 4–5 times). If such a line is only a filler or the start of the sentence of the line right before or right after it (Well, So, Okay, Now, And …), MERGE them: write the whole merged ⟦T⟧ sentence on the FIRST line of the group, and write each other line of the group as just a tag, a space and an equals sign:
   [L003] <the merged ⟦T⟧ sentence>
   [L004] =
   Merge only neighbouring lines with nothing between them, and only when one of them is short. Never merge two long lines. A short line that is a complete thought on its own is translated normally, as briefly as possible.

OUTPUT FORMAT (a program reads your reply, so these are strict)
- Write the answer ONCE. Do not repeat it, do not add a second copy, do not add a "clean" or "corrected" version after it.
- Every line starts at the beginning of its OWN new line with its tag exactly as given: an opening square bracket, the letter L, three digits, a closing square bracket, one space, then the ⟦T⟧ text. Never put two tags on one line.
- Plain text only. No backslashes (never \\[L001]), no bold or other markdown, no code block, no bullets, no numbering, no quotation marks around the lines. Do not drop the opening bracket.
- Write the ⟦T⟧ exactly as a native writer types it: ⟦SPACING⟧.
- No titles, notes, explanations, greeting or closing sentence — only the lines.
- Stop after the last line.`;

/** Fills the target-language tokens of the prompt text. */
function fillTarget(raw, t) {
  const latin = t.latinOk ? "Keep digits out of the output." : "Do not leave any Latin letters or digits in the output.";
  return raw.replaceAll("⟦LATINRULE⟧", latin).replaceAll("⟦SCRIPT⟧", t.scriptLabel).replaceAll("⟦TERMS⟧", t.terms).replaceAll("⟦PUNCT⟧", t.punct)
    .replaceAll("⟦NUMBERS⟧", t.numbers).replaceAll("⟦SPACING⟧", t.spacing).replaceAll("⟦T⟧", t.name);
}
/** The instructions for the default pair (English dubbed into Urdu, Arabic ignored) — the text the tests and the docs refer to. */
export const INSTRUCTIONS = fillTarget(RAW_INSTRUCTIONS, targetFor("ur"));

/**
 * v0.13.0: the instructions for the languages of THIS job (`L` from resolveLangs()). With English + Arabic it is exactly INSTRUCTIONS.
 * The words "English"/"Arabic" in the text mean the dubbed and the ignored language; with the ignored language off the paragraph about recordings is dropped.
 */
export function instructionsFor(L = null) {
  const target = targetFor(TARGET.code);
  if ((!L || (L.dub === "en" && L.ignore === "ar")) && target.code === "ur") return INSTRUCTIONS;
  let t = RAW_INSTRUCTIONS;
  if (L) {
    t = t.replaceAll("English", L.dubName);
    const marker = recordingMarker(L);
    if (L.off && L.quran) {
      // v1.6.0: nothing is ignored, but the recognised Quranic recitation stays in the video as recorded and is shown to the AI between the lines (it also covers Arabic that is itself dubbed)
      t = t.replace('">>> ARABIC RECITATION". That is a recording of Arabic that stays', `">>> ${marker}". That is a recording of the Quran being recited that stays`).replace("(with the Arabic recording, if one follows)", "(with the Quranic recitation, if one follows)");
    } else if (L.off) {
      t = t.replace(/Between some lines you will see[^\n]*\n\n/, "").replace(" (with the Arabic recording, if one follows)", "").replace(' Never output the ">>>" lines.', "");
    } else {
      t = t.replace('">>> ARABIC RECITATION". That is a recording of Arabic that stays', `">>> ${marker}". That is a recording in ${L.ignoreName} that stays`).replace("(with the Arabic recording, if one follows)", `(with the ${L.ignoreName} recording, if one follows)`);
    }
  }
  return fillTarget(t, target);
}
/** The label shown to the AI in place of a kept recording. */
export const recordingMarker = (L) => (!L || (L.dub === "en" && L.ignore === "ar") ? "ARABIC RECITATION" : L.off ? "QURANIC RECITATION" : `${String(L.ignoreName).toUpperCase()} SPEECH`);

export function renderRequest(partItems, { partIndex = 1, partCount = 1, L = null, shortSec = 0 } = {}) {
  const out = [instructionsFor(L), ""];
  if (partCount > 1) out.push(`(This is part ${partIndex} of ${partCount}. Translate only the lines of this part.)`, "");
  const ids = partItems.filter((it) => it.kind === "line").map((it) => it.id);
  // Batch v0.12.0: say how many lines to expect and where to stop — a model that knows the last tag does not loop or repeat the list
  if (ids.length) out.push(`This part has exactly ${ids.length} line${ids.length === 1 ? "" : "s"}: from [${ids[0]}] to [${ids[ids.length - 1]}]. Your reply must contain exactly ${ids.length} line${ids.length === 1 ? "" : "s"}, the last one starting with [${ids[ids.length - 1]}], and nothing after it.`, "");
  out.push("=== SCRIPT ===");
  for (const it of partItems) {
    if (it.kind === "line") out.push(`[${it.id}] ${shortSec > 0 && it.enSec > 0 && it.enSec <= shortSec ? `(SHORT ${it.enSec.toFixed(1)} s) ` : ""}${it.text}`);
    else out.push(`>>> ${recordingMarker(L)} (stays as recorded)${it.text ? `: ${it.text}` : ""}`);
  }
  out.push("", "=== END ===");
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------
// The reply file. Batch v0.9.0: it is created for the user with one line, `past here`, so there is something to paste INTO (the AI prompt never mentions it).
// ---------------------------------------------------------------------------------------
export const PLACEHOLDER = "past here"; // the exact wording — kept literally, even though the English word is "paste"
const PLACEHOLDER_LINE = /^[\s>*_\-•#]*(?:past|paste)\s+here\W*$/i;

/** True when the reply file holds nothing but the placeholder (or nothing at all): the AI's reply has not been pasted yet. */
export function isUnfilled(raw) {
  return !String(raw ?? "").replace(/^\uFEFF/, "").split(/\r?\n/).some((l) => {
    const t = l.trim();
    return t && !/^```/.test(t) && !PLACEHOLDER_LINE.test(t);
  });
}

/** What changed between the previous script (lines.json) and the new one — to warn that an existing translation may no longer match. Pure. */
export function scriptChanges(oldItems, newItems) {
  const o = linesOf(oldItems || []);
  const n = linesOf(newItems || []);
  const oldText = new Map(o.map((l) => [l.id, l.text]));
  const textChanged = n.filter((l) => oldText.has(l.id) && oldText.get(l.id) !== l.text).length;
  return { oldCount: o.length, newCount: n.length, countChanged: o.length !== n.length, textChanged };
}

// ---------------------------------------------------------------------------------------
// Reading the AI's reply
// ---------------------------------------------------------------------------------------
const LINE_START = /^[\s>*_\-•#]*\**\s*[\[(]?\s*(L\s?\d{1,5})\s*[\])]?\**\s*[:：.\-–—)]*\s*(.*)$/i;
const ECHO = /^\s*(>>>|===|---)/;
// An AI that echoes an Arabic marker or invents a token: remove it so only Urdu speech remains.
const STRAY = /(?:\[\[|⟦|【|\[)\s*AR[\s_-]*[0-9۰-۹٠-٩]+\s*(?:\]\]|⟧|】|\])/gi;
const clean = (t) => t.replace(/\*\*|__/g, "").replace(STRAY, " ").replace(/^\(\s*SHORT[^)]*\)\s*/i, "").replace(/\s+/g, " ").trim();

// Batch v0.12.0: a real reply came back as ONE long line, with the tags written \[L002] (markdown escapes), the very first "[" lost, and the whole translation twice
// (first a copy with no spaces, then a good one). So: un-escape, start a new line at every tag even in the middle of a line, and when an id appears more than once keep the copy that has normal spaces.
const INLINE_TAG = /(?<![A-Za-z0-9])\\?\[?[ \t]?(L\d{3,5})[ \t]?\]/g;
const spaceRatio = (t) => (t.match(/ /g) || []).length / Math.max(1, t.length);
const NO_SPACE_MIN_CHARS = 30; // shorter lines may legitimately be one or two words
const NO_SPACE_RATIO = 0.06; // Urdu prose runs near 0.15–0.20

/** @returns {{ byId: Map<string,string>, errors: string[], warnings: string[] }} */
export function parseTranslation(raw, lines) {
  const copies = new Map(); // id → every copy found, in order
  let lastId = null;
  const normalized = String(raw).replace(/^\uFEFF/, "").replace(/\\([\[\]])/g, "$1").replace(INLINE_TAG, "\n[$1] ");
  for (const rawLine of normalized.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^```/.test(line)) continue;
    if (PLACEHOLDER_LINE.test(line)) continue; // Batch v0.9.0: the placeholder is not a translation, wherever the user left it (above, below or between the pasted lines)
    if (ECHO.test(line)) { lastId = null; continue; }
    const m = line.match(LINE_START);
    if (m) {
      lastId = m[1].replace(/\s/g, "").toUpperCase().replace(/^L(\d+)$/, (_, d) => `L${pad(Number(d))}`);
      if (!copies.has(lastId)) copies.set(lastId, []);
      copies.get(lastId).push(clean(m[2]));
    } else if (lastId) {
      const list = copies.get(lastId);
      list[list.length - 1] = `${list[list.length - 1]} ${clean(line)}`.trim(); // a continuation line belongs to the copy being read
    }
  }
  const byId = new Map();
  const extra = [];
  for (const [id, list] of copies) {
    let best = list[0];
    if (targetFor(TARGET.code).spaced) for (const t of list) if (spaceRatio(t) >= spaceRatio(best)) best = t; // no-space scripts (Chinese): the first copy stands
    byId.set(id, best);
    if (list.length > 1) extra.push(`${id}: appeared ${list.length} times in the reply — used the copy with normal spacing.`);
  }

  const errors = [];
  const warnings = [];
  const tgt = targetFor(TARGET.code);
  const known = new Set(lines.map((l) => l.id));
  for (const l of lines) {
    const text = byId.get(l.id);
    if (text === undefined) { errors.push(`${l.id}: missing from the reply.`); continue; }
    if (isMergeMark(text)) continue; // "=": merged into the line before it — checked by checkMerges()
    if (!/[\p{L}\p{N}]/u.test(text)) { errors.push(`${l.id}: empty translation.`); continue; }
    if (tgt.spaced && text.length >= NO_SPACE_MIN_CHARS && spaceRatio(text) < NO_SPACE_RATIO) { errors.push(`${l.id}: the words are joined together with no spaces — the voice would misread it. Ask the AI to write it again with spaces between the words.`); continue; }
    const latin = tgt.latinOk ? 0 : (text.match(/[A-Za-z]+/g) || []).length;
    if (latin) warnings.push(`${l.id}: ${latin} Latin word(s) left in the ${tgt.name} text (the voice may misread them).`);
    if (/[0-9]/.test(text)) warnings.push(`${l.id}: contains digits (better written as ${tgt.name} words).`);
  }
  for (const id of byId.keys()) if (!known.has(id)) warnings.push(`${id}: not one of the lines — ignored.`);
  warnings.push(...extra.filter((w) => known.has(w.split(":")[0])));
  return { byId, errors, warnings };
}

/** "=", "＝" or "= =" (an AI may repeat it) → true. */
export const isMergeMark = (text) => /^[=＝\s]+$/.test(String(text ?? "")) && /[=＝]/.test(String(text));

/**
 * v1.0.0: are the "=" lines of the reply legal? A "=" line is merged into the line right before it: that must be a line (not a recording, not the first of the script),
 * the silence between them at most `maxGapSec`, and at least one of the two short (`shortSec`) — merging is only for short lines. A group has at most `maxGroup` lines.
 * Pure. @returns {{errors:string[], warnings:string[], groups:string[][]}}
 */
export function checkMerges(items, byId, { shortSec = SHORT_LINE_SEC, maxGapSec = MERGE_MAX_GAP_SEC, maxGroup = MERGE_MAX_GROUP } = {}) {
  const errors = [];
  const warnings = [];
  const groups = [];
  let prev = null;
  let group = null;
  for (const it of items) {
    if (it.kind !== "line") { prev = it; group = null; continue; }
    if (!isMergeMark(byId.get(it.id))) { prev = it; group = [it.id]; groups.push(group); continue; }
    if (!prev || prev.kind !== "line" || !group) {
      errors.push(`${it.id}: written as "=" (merged into the line before it), but the line before it is not a line to merge with (a recording lies between, or it is the first line). Ask the AI to translate ${it.id} on its own.`);
      prev = it;
      continue;
    }
    const gap = it.start - prev.end;
    if (gap > maxGapSec + 1e-6) errors.push(`${it.id}: merged into ${prev.id}, but ${gap.toFixed(1)} s of silence lie between them (at most ${maxGapSec} s). Ask the AI to translate ${it.id} on its own.`);
    else if (Math.min(prev.enSec, it.enSec) > shortSec + 1e-6) errors.push(`${it.id}: merged into ${prev.id}, but neither of them is short (at most ${shortSec} s). Ask the AI to translate ${it.id} on its own.`);
    else {
      group.push(it.id);
      if (group.length === maxGroup + 1) warnings.push(`${group[0]}: ${group.length} lines were merged into one — check that sentence.`);
    }
    prev = it;
  }
  return { errors, warnings, groups: groups.filter((g) => g.length > 1) };
}
