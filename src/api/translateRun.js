// translateRun.js — sends the script to an AI provider part by part, checks every reply with the SAME validator
// used for hand-pasted replies, and re-asks ONLY for the lines that failed (max 2 retries).
import { splitParts, renderRequest, parseTranslation, linesOf } from "../pipeline/promptBuilder.js";
import { callAI } from "./aiProviders.js";

const SYSTEM = "You are a careful translation engine. Follow the instructions in the user message exactly and output only the requested lines.";

export async function translateWithApi({ items, providerId, settings, L = null, onProgress = () => {} }) {
  const parts = splitParts(items, settings.promptPartChars);
  const accepted = new Map();
  const failed = new Map(); // lineId → last error text
  for (const [i, part] of parts.entries()) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const pending = linesOf(part).filter((l) => !accepted.has(l.id));
      if (!pending.length) break;
      onProgress(`Translating part ${i + 1}/${parts.length}${attempt > 1 ? ` — retrying ${pending.length} line(s)` : ""} …`);
      const retryItems = part.filter((it) => it.kind === "keep" || !accepted.has(it.id));
      const reply = await callAI(providerId, SYSTEM, renderRequest(retryItems, { partIndex: i + 1, partCount: parts.length, L, shortSec: settings.shortLineSec }), settings);
      const { byId, errors } = parseTranslation(reply.text, pending);
      const bad = new Map();
      for (const e of errors) {
        const id = e.match(/^(L\d+):/)?.[1];
        if (id) bad.set(id, e);
      }
      for (const l of pending) {
        if (byId.has(l.id) && !bad.has(l.id)) { accepted.set(l.id, byId.get(l.id)); failed.delete(l.id); }
        else failed.set(l.id, bad.get(l.id) || `${l.id}: missing from the reply.${reply.truncated ? " (the reply was cut off)" : ""}`);
      }
    }
  }
  const lines = linesOf(items);
  const text = lines.filter((l) => accepted.has(l.id)).map((l) => `[${l.id}] ${accepted.get(l.id)}`).join("\n") + "\n";
  return { text, accepted: accepted.size, failed: [...failed.values()], total: lines.length };
}
