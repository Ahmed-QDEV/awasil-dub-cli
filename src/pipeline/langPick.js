// langPick.js — decides which language a chunk is in, from the quick detection pass.
// Whisper's detector returns codes like "fa"/"ur"/"ps" for Arabic recitation and "de"/"id"
// for accented English; we fold those into the languages the user actually expects.

import { scriptOf, countScript } from "./languages.js";

const ARABIC_SCRIPT = new Set(["ar", "fa", "ur", "ps", "sd", "ug", "ckb", "ku", "az"]);

export function scriptRatio(text) {
  const t = String(text || "");
  const arabic = (t.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  const total = arabic + latin;
  return { arabic, latin, arabicRatio: total ? arabic / total : 0, latinRatio: total ? latin / total : 0 };
}

/**
 * @param {string|null} detected Whisper language code of the chunk
 * @param {string[]} candidates languages we expect, e.g. ["en","ar"]
 * @returns {{lang:string, exact:boolean}}
 */
export function mapDetected(detected, candidates) {
  const cands = candidates.length ? candidates : ["en", "ar"];
  if (detected && cands.includes(detected)) return { lang: detected, exact: true };
  if (detected && ARABIC_SCRIPT.has(detected)) {
    // Arabic-script neighbour: Arabic wins unless only Urdu is expected.
    if (cands.includes("ar")) return { lang: "ar", exact: false };
    if (cands.includes("ur")) return { lang: "ur", exact: false };
  }
  if (cands.includes("en")) return { lang: "en", exact: false };
  return { lang: cands[0], exact: false };
}

/**
 * v0.13.0: the same decision for ANY pair of languages. `L` comes from resolveLangs(); tags stay roles ("en" = dubbed language, "ar" = ignored one).
 * @returns {{lang:"en"|"ar", exact:boolean}}
 */
export function mapDetectedRoles(detected, L) {
  if (detected && detected === L.dub) return { lang: "en", exact: true };
  if (!L.off && detected && detected === L.ignore) return { lang: "ar", exact: true };
  if (!L.off && detected && L.scriptsDiffer) {
    // a neighbour in the ignored language's script (Persian/Pashto … for Arabic; Serbian/Ukrainian … for Russian) is most likely the ignored language
    const sameScriptAsIgnored = scriptOf(detected) === L.ignoreScript || (L.ignoreScript === "arabic" && ARABIC_SCRIPT.has(detected));
    if (sameScriptAsIgnored && scriptOf(detected) !== L.dubScript) return { lang: "ar", exact: false };
  }
  return { lang: "en", exact: false }; // anything else (accented speech detected as another language) is the language we dub — and is marked "?"
}

/** Flags a chunk the human should double-check. `L` (optional) is resolveLangs(); without it the old English/Arabic checks apply. */
export function isUncertain({ lang, exactDetect, text, avgLogprob, duration, L }) {
  if (!exactDetect) return true;
  if (duration < 0.8) return true;
  if (typeof avgLogprob === "number" && avgLogprob < -1.0) return true;
  const dubScript = L ? L.dubScript : "latin";
  const ignScript = L ? L.ignoreScript : "arabic";
  if (L && L.off) return false;
  if (dubScript === ignScript || dubScript === "unknown" || ignScript === "unknown") return false; // same letters: the text cannot tell them apart
  if (lang === "en" && countScript(text, ignScript) >= 2) return true; // letters of the ignored language inside a dubbed-language chunk
  if (lang === "ar" && countScript(text, dubScript) >= 3) return true; // words of the dubbed language inside an ignored-language chunk
  return false;
}

/** Joins neighbouring same-language chunks separated by short gaps. */
export function mergeUnits(units, { gap = 0.6, enMax = 45, arMax = 20 } = {}) {
  const out = [];
  for (const u of [...units].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    const max = u.lang === "ar" ? arMax : enMax;
    if (last && last.lang === u.lang && u.start - last.end <= gap && u.end - last.start <= max) {
      last.end = u.end;
      last.text = [last.text, u.text].filter(Boolean).join(" ");
      last.uncertain = last.uncertain || u.uncertain;
    } else {
      out.push({ ...u });
    }
  }
  return out.map((u, i) => ({ ...u, id: `u${String(i + 1).padStart(3, "0")}` }));
}

/**
 * Fallback when the engine does not report a language: the chunk was transcribed once per candidate
 * language; the best score wins. Text in the wrong script is penalised (forced English on Arabic audio
 * comes back low-confidence or in the wrong script).
 * @param {Record<string,{text:string, avgLogprob:number|null}>} results keyed by language code
 */
export function pickByScore(results, L = null) {
  let best = null;
  for (const [lang, r] of Object.entries(results)) {
    const text = r?.text || "";
    let score = typeof r?.avgLogprob === "number" ? r.avgLogprob : -1;
    if (!text) score -= 3;
    if (L) {
      // v0.13.0: penalise text written in the OTHER role's script (only when the two scripts differ)
      if (L.scriptsDiffer) {
        const own = lang === "en" ? L.dubScript : L.ignoreScript;
        const other = lang === "en" ? L.ignoreScript : L.dubScript;
        const a = countScript(text, own);
        const b = countScript(text, other);
        score -= (a + b ? b / (a + b) : 0) * 3;
      }
    } else {
      const s = scriptRatio(text);
      if (lang === "en") score -= s.arabicRatio * 3;
      else score -= s.latinRatio * 3;
    }
    if (!best || score > best.score) best = { lang, score };
  }
  return best ? best.lang : null;
}
