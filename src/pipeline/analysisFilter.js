// analysisFilter.js — v1.0.0: optional cleaning of the ANALYSIS copy (16 kHz mono) before the words are extracted.
//
// Why: wind and rumble are loud at low frequencies and are mistaken for speech by the silence detector and by Whisper (invented words, wrong cuts).
// Only the copy that is used for FINDING speech is filtered. original_audio.wav, the kept Arabic parts and the final mix never go through it,
// so the sound the maintainer hears at the end is exactly as recorded.
//
// The filters are plain FFmpeg filters (highpass / afftdn). They are NOT a promise that every recording becomes easy: they were checked on synthetic
// signals only (a low rumble is attenuated, a speech-band tone is not) — see tests/v1_00.test.js.

export const CLEAN_MODES = {
  off: { filter: null, label: "No — use the recording as it is (default)" },
  wind: { filter: "highpass=f=120:poles=2", label: "Wind and low rumble — removes everything below about 120 Hz" },
  noise: { filter: "highpass=f=120:poles=2,afftdn=nr=12:nf=-30,lowpass=f=7000", label: "Wind + steady background noise (hiss, fan, traffic hum)" },
};

export const CLEAN_DEFAULT = "off";

/** Unknown / empty value → "off". Pure. */
export function normaliseCleanMode(mode) {
  const m = String(mode ?? "").trim().toLowerCase();
  return Object.hasOwn(CLEAN_MODES, m) ? m : CLEAN_DEFAULT;
}

/** The FFmpeg `-af` value for a mode, or null when nothing is to be filtered. Pure. */
export function buildAnalysisFilter(mode) {
  return CLEAN_MODES[normaliseCleanMode(mode)].filter;
}

/** Arguments for the ffmpeg call that makes the 16 kHz mono analysis copy from the 48 kHz original. Pure. */
export function analysisCopyArgs(original, analysis, mode) {
  const af = buildAnalysisFilter(mode);
  return ["-i", original, ...(af ? ["-af", af] : []), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", analysis];
}

/** Menu choices for the question in step 1. Pure. */
export function cleanChoices() {
  return Object.entries(CLEAN_MODES).map(([value, m]) => ({ name: m.label, value }));
}
