// timeline.js — script + Urdu translation → ordered events on the ORIGINAL timeline.
//   ur   : { id, type:"ur",   lineId, ttsId, text, start, end }  the English span that will be replaced by Urdu speech
//   keep : { id, type:"keep", lang, start, end }                 Arabic/Urdu speech that stays untouched
// Everything not covered by an event (pauses, music, noise, any other sound) is never touched.
// v1.0.0: lines the AI merged ("=" in its reply — see promptBuilder.checkMerges) do not get an event of their own: the event of the line before them grows to cover them
//   (start of the first → end of the last; the little silence between them is muted with them), and it keeps the ONE Urdu text of the group. `mergedLineIds` lists the lines folded in.
import { MERGE, isMergeMark } from "./promptBuilder.js";

export function buildTimeline(items, byId) {
  const events = [];
  let ur = 0;
  let n = 0;
  let prevKind = null;
  for (const it of items) {
    const kind = it.kind === "keep" ? "keep" : "line";
    if (kind === "line" && isMergeMark(byId.get(it.id)) && prevKind === "line" && events.length && events[events.length - 1].type === "ur") {
      const last = events[events.length - 1];
      last.end = Math.max(last.end, it.end);
      (last.mergedLineIds ||= []).push(it.id);
      continue; // prevKind stays "line": a third short line may be merged too
    }
    const id = `p${String(++n).padStart(4, "0")}`;
    if (it.kind === "keep") events.push({ id, type: "keep", lang: it.lang, start: it.start, end: it.end });
    else events.push({ id, type: "ur", lineId: it.id, ttsId: `u${String(++ur).padStart(4, "0")}`, text: (byId.get(it.id) === MERGE ? "" : byId.get(it.id)) || "", start: it.start, end: it.end });
    prevKind = kind;
  }
  return events;
}
