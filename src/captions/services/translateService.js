// AI translation: batches of lines, keeping the numbering and the timing (the model never touches the timing).
import { completeJson, AiError } from "./llmService.js";
import { distributeWords } from "../transcript.js";
import { languageAiName } from "../languages.js";

export function chunkCues(cues, { maxCues = 40, maxChars = 5000 } = {}) {
  const chunks = [];
  let cur = [];
  let chars = 0;
  for (const c of cues) {
    if (cur.length && (cur.length >= maxCues || chars + c.text.length > maxChars)) {
      chunks.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(c);
    chars += c.text.length;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

// The prompt is written for the model only (no sentences addressed to the human user).
export function buildTranslatePrompt({ sourceLang, targetLang, lines, before = [], context = "" }) {
  const src = languageAiName(sourceLang);
  const dst = languageAiName(targetLang);
  return `You are a professional subtitle translator. Translate each numbered line from ${src} to ${dst}.

Rules:
- Return exactly one translation per input line, keeping the same id. Never merge, split, drop or reorder lines.
- Each line is a fragment of continuous speech: translate it so it reads naturally in sequence with its neighbors, but keep each translation inside its own line.
- Keep every line short and readable as an on-screen caption. Preserve the speaker's meaning, tone and register.
- Keep proper names, numbers and quoted religious or literary texts faithful to the source.
- Do not add explanations, notes or punctuation that is not natural in ${dst}.
${context ? `- Subject context to resolve ambiguity: ${context}\n` : ""}${before.length ? `\nPrevious lines, for context only (do not translate them):\n${before.map((t) => `- ${t}`).join("\n")}\n` : ""}
Reply with valid JSON only, in exactly this shape:
{"translations":[{"id":1,"text":"..."}]}

INPUT:
${JSON.stringify({ lines: lines.map((c) => ({ id: c.id, text: c.text })) })}`;
}

export function makeTranslationValidator(ids) {
  return (parsed) => {
    const list = parsed?.translations;
    if (!Array.isArray(list)) throw new Error('missing "translations" array');
    const byId = new Map(list.map((t) => [t.id, t.text]));
    for (const id of ids) {
      const text = byId.get(id);
      if (typeof text !== "string" || !text.trim()) throw new Error(`missing or empty translation for id ${id}`);
    }
    if (list.length !== ids.length) throw new Error(`expected ${ids.length} translations, got ${list.length}`);
  };
}

/**
 * Translates the lines. The timing stays as it is, and the word timings are spread proportionally over the new words.
 * Throws AiError if a batch fails after the retries are used up (no silent partial translation).
 */
export async function translateCues({ cues, sourceLang, targetLang, client, context = "", retries = 3, delayMs = 0, onProgress, onFailedAttempt }) {
  const chunks = chunkCues(cues);
  const out = [];
  let done = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const before = i > 0 ? chunks[i - 1].slice(-3).map((c) => c.text) : [];
    const prompt = buildTranslatePrompt({ sourceLang, targetLang, lines: chunk, before, context });
    const ids = chunk.map((c) => c.id);
    let parsed;
    try {
      parsed = await completeJson(client, prompt, makeTranslationValidator(ids), {
        retries,
        maxTokens: 4096,
        delayMs,
        onFailedAttempt,
      });
    } catch (e) {
      throw e instanceof AiError ? e : new AiError(e.message);
    }
    const byId = new Map(parsed.translations.map((t) => [t.id, t.text.trim().replace(/\s+/g, " ")]));
    for (const c of chunk) {
      const text = byId.get(c.id);
      out.push({ id: c.id, start: c.start, end: c.end, text, words: distributeWords(text, c.start, c.end) });
    }
    done += chunk.length;
    if (onProgress) onProgress(done, cues.length);
  }
  return out;
}
