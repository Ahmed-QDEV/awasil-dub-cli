// lipsyncTag.js — v1.3.0: WHAT a lip-synced video was made with (engine + the settings that change the picture), recorded in job.json next to the video's name.
// With it the tool knows whether doing the lip-sync "again" would give the same result (then nothing is repeated) or a different one (then a new version is made
// and every finished stage that still applies is reused). Pure.
import { enhanceLevelOf } from "./gfpganSetup.js";
import { qualityOf, DEFAULT_QUALITY, QUALITY } from "./wav2lipPatch.js";

/** The tag of a Wav2Lip run with these settings. */
export function wav2lipTag(settings = {}) {
  const q = Object.keys(QUALITY).find((k) => QUALITY[k] === qualityOf(settings)) || DEFAULT_QUALITY;
  return { engine: "wav2lip", enhance: enhanceLevelOf(settings), quality: q };
}
export const latentSyncTag = (variant) => ({ engine: "latentsync", version: variant?.id || "?" });
export const serviceTag = (providerId, model) => ({ engine: providerId, model: model || "" });

const KEYS = { enhance: "face enhancement", quality: "picture quality", version: "LatentSync version", model: "model", engine: "engine" };

/** Same engine and same settings. A missing tag (a video made by an older version) is never "the same". */
export const sameTag = (a, b) => !!a && !!b && JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
function sortKeys(o) { return Object.fromEntries(Object.entries(o).sort(([x], [y]) => x.localeCompare(y))); }

/** "face enhancement high → off, picture quality high → maximum" — what is different between two tags (empty when the same). */
export function describeTagChange(oldTag, newTag) {
  if (!oldTag || !newTag) return "";
  const out = [];
  for (const k of new Set([...Object.keys(oldTag), ...Object.keys(newTag)])) {
    if (oldTag[k] !== newTag[k]) out.push(`${KEYS[k] || k} ${oldTag[k] ?? "—"} → ${newTag[k] ?? "—"}`);
  }
  return out.join(", ");
}
