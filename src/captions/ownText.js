// ownText.js — v1.0.0: Urdu captions for a video THIS tool dubbed, from the tool's OWN translation and the timing it really used (plan_fit.json) — no second transcription with Whisper
// (owner 2026-12-04: "do not waste time with a second transcription"). Pure: the words of each sentence are spread over the sentence's real time, in proportion to their length.
import { distributeWords, segmentWords } from "./transcript.js";

/**
 * @param {{plan:object[], events:object[]}} o  plan = plan_fit.json's plan (start/end = where the Urdu really sits in the dub); events = timeline.json (type "ur" with ttsId and text)
 * @returns {{words:object[], cues:object[]}|null}  null when there is nothing usable (then the caller falls back to Whisper)
 */
export function ownUrduCues({ plan, events }) {
  const text = new Map((events || []).filter((e) => e.type === "ur" && e.ttsId).map((e) => [e.ttsId, String(e.text || "").trim()]));
  const words = [];
  for (const c of plan || []) {
    const t = text.get(c.ttsId);
    if (!t || !(c.end > c.start)) continue;
    words.push(...distributeWords(t, c.start, c.end));
  }
  return words.length ? { words, cues: segmentWords(words) } : null;
}
