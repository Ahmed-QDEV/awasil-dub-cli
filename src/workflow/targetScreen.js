// targetScreen.js — v1.5.3: the screens of "Language to dub INTO". One menu lists the free local languages first (no key) and then every language an API voice can speak
// (a key sign next to each; a language may appear in both groups). Choosing an API language leads to the model, then to the key, then the service is asked which languages
// that model really speaks. All decisions are made by the pure functions of pipeline/voiceCatalog.js; this file only asks and prints.
import { say, askMenu, askConfirm, askSecret, askText, status } from "../utils/ui.js";
import { getSettings, saveSettings } from "../settings.js";
import { hasKey, getKey, setKey } from "../api/keys.js";
import { TTS_PROVIDERS } from "../api/ttsProviders.js";
import { liveLanguages } from "../api/liveLanguages.js";
import {
  pickerEntries, entryLabel, modelsForLanguage, languagesOf, languageLines, supports, planTargetChange, targetSummary, langName, apiModel, LOCAL_LANGS, normalizeCode,
} from "../pipeline/voiceCatalog.js";
import { log } from "../utils/logger.js";

/** Asks the service (with the loading line on) which languages `model` speaks. Never throws: { live, error }. */
async function askService(provider, model, s) {
  const m = apiModel(provider, model);
  status(`Asking ${m?.providerLabel || provider} which languages ${m?.label || model} speaks …`);
  try {
    return { live: await liveLanguages({ provider, model, key: getKey(m?.keyName || provider), region: s.azureRegion }), error: null };
  } catch (e) {
    log(`live languages (${provider}) failed: ${e.message}`);
    return { live: null, error: e.message };
  } finally {
    status(null);
  }
}

/** Prints the languages of a model: the service's own list when it answered, else the documented one (with the reason). */
function showLanguages(provider, model, { live, error }) {
  if (error) say.warn(`Could not ask the service (${error}) — the documented list is shown instead.`);
  else if (!live) say.info("This provider has no language list to ask for — the documented list is shown.");
  languageLines(provider, model, live).forEach((l, i) => (i === 0 ? say.info(l) : say.plain(`  ${l}`)));
}

/** Settings → Step 2 → "Language to dub INTO". */
export async function chooseTarget() {
  const s0 = getSettings();
  const entries = pickerEntries();
  const v = await askMenu("Language to dub INTO", [
    ...entries.map((e, i) => ({
      name: entryLabel(e), value: `${e.kind}:${e.code}`,
      ...(e.kind === "api" ? { more: true } : {}),
      ...(e.kind !== entries[i - 1]?.kind ? { heading: e.kind === "local" ? "Free — on this computer" : "🔑 Online services — need a key" } : {}),
    })),
    { name: "← Cancel", value: null },
  ], `local:${normalizeCode(s0.targetLang)}`);
  if (!v) return;
  const [kind, code] = v.split(":");
  if (kind === "local") return applyChoice(s0, { kind: "local", code });

  // API: the model comes right after the language, the key right after the model
  const models = modelsForLanguage(code);
  if (!models.length) return say.err(`No API voice model is known for ${langName(code)}.`);
  const idx = await askMenu(`Voice model for ${langName(code)} — a key is asked next if none is saved`, [
    ...models.map((m, i) => ({ name: `${m.provider === "azure" ? "Microsoft neural voices" : m.note[0].toUpperCase() + m.note.slice(1)}${hasKey(m.keyName) ? " — key ✔ saved" : ""}`, value: i, hint: `${m.providerLabel} · ${m.label}` })),
    { name: "← Back", value: null },
  ]);
  if (idx === null || idx === undefined) return;
  const m = models[idx];
  let s = getSettings();
  if (!hasKey(m.keyName) && !TTS_PROVIDERS[m.provider].keyOptional?.(s)) {
    const key = await askSecret(`Paste your ${m.providerLabel} API key (saved on this computer only):`);
    try { setKey(m.keyName, key); } catch (e) { return say.err(e.message); }
    say.ok(`${m.providerLabel} key saved.`);
  }
  if (m.provider === "azure" && !s.azureRegion) s = saveSettings({ azureRegion: await askText("Azure Speech region (e.g. westeurope, uaenorth):") });
  const answer = await askService(m.provider, m.model, s);
  showLanguages(m.provider, m.model, answer);
  if (answer.live && supports(m.provider, m.model, code, languagesOf(m.provider, m.model, answer.live)) === false) {
    say.warn(`${m.providerLabel} says ${m.label} does not speak ${langName(code)}.`);
    if (!(await askConfirm("Use it anyway?", false))) return say.info("Nothing was changed.");
  }
  const extra = {};
  const own = answer.live?.voices?.get(normalizeCode(code));
  if (m.provider === "azure" && own?.length) extra.azureVoice = own[0]; // a voice the region really has
  return applyChoice(s, { kind: "api", code, provider: m.provider, model: m.model }, extra);
}

function applyChoice(s, choice, extra = {}) {
  const plan = planTargetChange(s, choice);
  if (!plan.ok) return say.warn(plan.problem);
  const saved = saveSettings({ ...plan.patch, ...extra });
  plan.notices.forEach((n) => say.info(n));
  say.ok(`Target language: ${targetSummary(saved)}. Applies to videos you prepare from now on; a video prepared for another language must be prepared again.`);
}

/** Settings → "Languages the chosen voice model speaks". */
export async function showModelLanguages() {
  const s = getSettings();
  if (s.targetEngine !== "api") {
    say.info(`The free local engine speaks: ${LOCAL_LANGS.map((c) => langName(c)).join(", ")}. Only Urdu has been tried end to end.`);
    return say.plain("  Choose “Language to dub INTO” and pick an entry with 🔑 to use an API model with many more languages.");
  }
  const provider = s.ttsProvider;
  const model = provider === "elevenlabs" ? s.elevenlabsModel : provider === "fishaudio" ? s.fishModel : "neural";
  if (!apiModel(provider, model)) return say.warn("The saved voice model is not in the tool's list. Choose the target language again.");
  showLanguages(provider, model, await askService(provider, model, s));
}
