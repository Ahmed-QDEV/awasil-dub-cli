// config.js — central configuration. Everything resolves relative to the tool's own
// folder (never process.cwd()), and every value can be overridden by an env variable.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, "..");

/**
 * v1.2.0: where programs and models the tool downloads (Seed-VC, Wav2Lip, MeanVC2, Fish) live BY DEFAULT: a per-user data folder, like every other model
 * (Whisper's models are in the user's cache too), not inside the tool's own folder — so replacing or deleting the tool folder never loses or leaves them behind.
 * Windows %LOCALAPPDATA%\AwasilDubCLI · macOS ~/Library/Application Support/AwasilDubCLI · Linux $XDG_DATA_HOME or ~/.local/share/awasil-dub-cli.
 * `AWASIL_MODELS_DIR` overrides the whole models folder.
 */
export function userDataDir({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "AwasilDubCLI");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "AwasilDubCLI");
  return path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "awasil-dub-cli");
}
export const modelsHome = (opts = {}) => ((opts.env || process.env).AWASIL_MODELS_DIR ? path.resolve(PROJECT_ROOT, (opts.env || process.env).AWASIL_MODELS_DIR) : path.join(userDataDir(opts), "models"));
/**
 * The folder for one downloaded thing. A value the user typed in Settings (anything but empty or the old default "models/<name>") wins. Otherwise: a copy that an
 * older version already put inside the tool's folder keeps being used (nothing is stranded), else the per-user models folder.
 */
export function resolveModelDir(value, name, { exists = fs.existsSync, ...opts } = {}) {
  const v = String(value || "").trim();
  const old = path.join("models", name);
  if (v && path.normalize(v) !== old) return path.resolve(PROJECT_ROOT, v);
  const legacy = path.resolve(PROJECT_ROOT, old);
  return exists(legacy) ? legacy : path.join(modelsHome(opts), name);
}

// Batch v0.9.0: ONE place for the default Whisper model. large-v3 is used "always" (text, language detection and block listening).
export const DEFAULT_WHISPER_MODEL = "large-v3";
// Batch v0.9.0: bump when a default changes in a way that must reach people who already have a settings.json (see settings.js → migrateSettings).
export const SETTINGS_VERSION = 6;
// The defaults of v1.0/v1.1 — a saved value equal to one of these was never chosen by the user, so the migration may replace it.
// v0.14.0: the speed-up cap went from 1.35 to 1.5 (settings version 3).
export const OLD_TEMPO_CAP_DEFAULT = 1.35;
// v0.15.0 (settings version 4): minGapSec (0.12) became pauseBetweenSec; a saved 0.12 was never a choice, and the old key is dropped.
export const OLD_MODEL_DEFAULTS = { whisperModel: "medium", detectModel: "small", blockSplitModel: "medium" };
// v1.0.0 (settings version 5): the models below "medium" are no longer offered; a saved one becomes "medium" (the smallest allowed)
export const REMOVED_MODELS = ["tiny", "tiny.en", "base", "base.en", "small", "small.en"];
export const SMALLEST_MODEL = "medium";

const config = {
  whisper: {
    // whisper-ctranslate2 (faster-whisper backed):  pip install -U whisper-ctranslate2
    bin: process.env.WHISPER_BIN || "whisper-ctranslate2",
    progressMs: parseInt(process.env.WHISPER_PROGRESS_MS, 10) || 1000, // Batch v0.9.0: how often the finished files are counted for the time estimate
    outputGraceMs: parseInt(process.env.WHISPER_OUTPUT_GRACE_MS, 10) || 800,
    // Files per engine launch. Chunk names are short and relative (c0001.wav) so the
    // command line stays far below Windows' 8191-character limit.
    batchSize: parseInt(process.env.WHISPER_BATCH_SIZE, 10) || 60,
    // v1.0.0: models smaller than medium were removed (they mishear too much to be worth the saved time)
    modelChoices: ["large-v3", "medium"],
  },
  audio: {
    extensions: [".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac", ".wma", ".amr", ".mp4", ".mov", ".mkv", ".webm", ".avi"],
    ffmpegBin: process.env.FFMPEG_BIN || "ffmpeg",
    ffprobeBin: process.env.FFPROBE_BIN || "ffprobe",
    mixRate: 48000,
  },
  http: {
    timeoutMs: parseInt(process.env.DUB_HTTP_TIMEOUT_MS, 10) || 180_000,
    retries: parseInt(process.env.DUB_HTTP_RETRIES, 10) || 3,
    baseDelayMs: process.env.DUB_RETRY_DELAY_MS !== undefined ? parseInt(process.env.DUB_RETRY_DELAY_MS, 10) : 1500,
  },
  ai: {
    maxTokens: { claude: 16384, deepseek: 8192, kimi: 8192, ollama: 8192 },
  },
  jobs: { dir: path.resolve(PROJECT_ROOT, process.env.JOBS_DIR || "Jobs") },
  voices: { dir: path.resolve(PROJECT_ROOT, process.env.VOICES_DIR || "voices") }, // v0.13.0: saved voices (reference recordings) for Seed-VC
  settingsFile: path.resolve(PROJECT_ROOT, process.env.DUB_SETTINGS_PATH || "settings.json"),
  // Persisted (and editable in Settings). Plain numbers/strings only.
  defaults: {
    settingsVersion: SETTINGS_VERSION, // Batch v0.9.0: lets the tool upgrade old saved defaults once (never an explicit choice)
    whisperModel: DEFAULT_WHISPER_MODEL, // the model that writes the text
    detectModel: DEFAULT_WHISPER_MODEL, // decides the language of each chunk — runs on EVERY chunk, so it is the slow one; "medium" is the fastest model still offered
    analysisClean: "off", // v1.0.0: step 1 asks whether to clean wind/noise from the copy used for finding the words (off | wind | noise); the last answer is the next default
    speedHints: {}, // Batch v0.9.0: measured speed per model (seconds of audio per second of work) → a first time estimate next run
    targetLang: "ur", // v1.1.0: the language the speech is dubbed INTO (ur | fa | ru | en | ar, and — with an API voice — any language of pipeline/voiceCatalog.js; only Urdu is tested)
    targetEngine: "local", // v1.5.3: "local" (the free model on this computer, no key) | "api" (the voice provider/model chosen together with the language; needs a key)
    dubLang: "en", // v0.13.0: the language that is translated and dubbed (the language of the speech to replace)
    ignoreLang: "ar", // the language that is left exactly as recorded; "off" = nothing is ignored, the whole recording is dubbed
    welcomeDone: false, // v1.5.5: the three language questions at the start were answered (or skipped)
    ignoreQuran: false, // v1.5.5: Quranic verses (recognised from their text) are kept as recorded and the rest is dubbed — used when no language is ignored
    // Spelling hint given to Whisper for the ENGLISH pass only (Islamic terms it otherwise mishears: ayah → "eye"/"air"). Empty = off.
    vocabulary: "Quran, ayah, ayat, surah, tajweed, Allah, Prophet Muhammad, sunnah, waqf, madd, ghunnah, ikhfa, idgham, qalqalah, mushrikeen, Iblis, Jahannam, Assalamu alaikum wa rahmatullahi wa barakatuh.",
    lipsyncPadSec: 0.25, // extra picture before/after each Urdu stretch sent to a lip-sync service
    lipsyncMergeGapSec: 1.5, // stretches closer than this (with no Arabic between) are sent as one clip
    keepPhrases: "", // extra phrases to keep in the original voice, comma-separated (the Salam greeting is always kept)
    silenceAuto: true, // pick the silence level from this recording's own noise floor and speech level
    silenceDb: -35, // used when silenceAuto is off (raise to -30 for noisy recordings) and as the fallback
    minPauseSec: 0.35, // a pause at least this long may separate two chunks
    mergeGapSec: 0.15, // same-language chunks closer than this are joined (kept small so real pauses stay pauses)
    maxChunkSec: 28, // Whisper works best on windows below 30 s
    shortLineSec: 1.5, // v1.0.0: a line spoken in at most this long is marked SHORT in the AI request, and the AI may merge it with its neighbour
    joinGapSec: 0.5, // v1.2.2: English stretches closer than this (nothing kept between them) become ONE line — one translation, one voice take (0 = off)
    joinMaxSec: 12, // …but a joined line never grows past this many seconds
    joinMaxLines: 4, // …or past this many stretches
    squeezePauses: true, // v1.2.2: when an Urdu clip is too long, shorten the voice's own pauses (commas, full stops) before speeding the voice up
    pauseFloorSec: 0.18, // …never below this
    mergeMaxGapSec: 1.0, // …only when the silence between the two is at most this long
    silenceBorrow: true, // v1.0.0: last resort before a sentence is cut off: take up to half of the shorter silence next to it, then half of the other
    videoSlowMin: 0.85, // v1.0.0: the picture may be slowed down to this speed where the Urdu still does not fit at the cap (video results only)
    videoSlow: true,
    lastResult: "video", // v1.0.0: the last answer to "What do you want as the result?" (video | audio) — the next default
    previewSec: 30, // v1.0.0: length of the optional preview made before the whole dub (asked in the single stop of step 3)
    voiceCheck: "auto", // v1.0.0: how the voice copy is checked — "auto" (convert everything without stopping) | "listen" (stop after ONE sentence)
    mixStyle: "standard", // v1.0.0: "standard" or "natgeo" (the National Geographic style)
    natgeoBackgroundLu: 15,
    natgeoTargetLufs: -24,
    natgeoTruePeakDb: -2,
    tempoCap: 1.5, // never speed Urdu up beyond this when fitting it into the original timing
    guardSec: 0.06, // safety margin kept before the next Arabic/Urdu speech
    // v0.15.0 — natural pauses (speech running straight into speech sounds bad). The tool speeds the Urdu up (≤ the cap) to keep them.
    pauseBetweenSec: 0.3, // silence wanted between two Urdu sentences (also the push distance when a sentence had to borrow time) — replaces minGapSec (0.12)
    pauseBeforeRecitationSec: 0.45, // silence wanted between the end of the Urdu and the start of the Arabic recitation that follows
    pauseBeforeRecitationMinSec: 0.15, // the smallest such pause ever accepted; past it the Urdu ending is cut off (as before)
    pauseAfterRecitationSec: 0.3, // the Urdu never starts sooner than this after the recitation ended
    ttsVoice: "ur-PK-AsadNeural", // used only by the generated edge-tts helper script
    ttsRate: "+0%",
    promptPartChars: 4000, // size of each part of the translation request
    // ---- big-block mode (Urdu voice in a few large audio files) ----
    blockChars: 2999, // Batch v0.9.0: was 2500 — size of each block of Urdu text (text-to-speech sites cap at about 3000 characters)
    blockUseAsr: true, // listen to each block (Urdu, word timestamps) to find the cuts; false = pauses + text length only
    blockSplitModel: DEFAULT_WHISPER_MODEL, // Whisper model used for that listening
    blockSilenceDb: -40, // pause level inside the (clean) block audio
    // ---- optional API automation (all off until you pick a provider) ----
    translateProvider: null, // "claude" | "deepseek" | "kimi" | "ollama"
    claudeModel: "claude-sonnet-5-5",
    deepseekModel: "deepseek-chat",
    kimiModel: "moonshot-v1-128k",
    ollamaModel: "llama3.1",
    ollamaUrl: "http://localhost:11434",
    // ---- v1.3.0: the automatic mode (main menu, fifth entry) is set up once; the plan is saved here ----
    autoPlan: null, // { voiceProvider, translateProvider, lipsync: "none" | "wav2lip" | "service", lipsyncProvider } — null until set up
    autoMaxUsd: 10, // a lip-sync service is used by the automatic mode only when its price is known and at most this much
    ttsProvider: null, // "elevenlabs" | "fishaudio" | "azure"
    elevenlabsVoiceId: "JBFqnCBsd6RMkjVDRZzb", // any voice id from your ElevenLabs library
    elevenlabsVoiceChosen: false, // true once a voice was chosen/cloned in the picker (the stock id above is only a placeholder)
    elevenlabsModel: "eleven_v3", // v3 is the ElevenLabs model that supports Urdu
    fishModel: "s2.1-pro-free", // Batch v0.8.0: the free developer model (from the provider's own example). A wrong/missing value makes the server use the PAID s2.1-pro — see FISH_MODELS
    fishBaseUrl: "https://api.fish.audio", // a self-hosted local server (e.g. http://127.0.0.1:8080) can be used instead; it needs no key
    fishLocalDir: "", // where the local model is downloaded (empty = the per-user models folder; see userDataDir in config.js)
    fishReferenceId: "", // optional Fish Audio voice id (empty = default voice)
    azureRegion: "", // e.g. "westeurope", "uaenorth"
    azureVoice: "ur-PK-AsadNeural",
    azureRate: "+0%",
    // ---- Batch v0.10.0: make the Urdu sound like the speaker (Seed-VC, local, optional) ----
    voiceConvert: "ask", // "ask" (asked once per run) | "on" | "off" ("Never")
    voiceRefFile: "", // your own reference recording (15–25 s of the speaker). Empty = the tool cuts one from the video
    voiceProfile: "", // v0.13.0: name of the saved voice to use every time (empty = ask when voices are saved, otherwise cut a sample from the video)
    seedVcDir: "", // where Seed-VC is downloaded (empty = the per-user models folder, see userDataDir; its Python environment is next to it)
    seedVcCommit: "", // empty = the pinned version (SEEDVC_COMMIT); a value here pins another one
    seedVcRepo: "", // empty = the original repository; put the address of your own copy (fork) here to depend on nothing upstream
    wav2lipDir: "", // where Wav2Lip is downloaded (empty = the per-user models folder; its Python environment is next to it)
    wav2lipCommit: "", // empty = the version the tool was made for (WAV2LIP_COMMIT); a value here pins another one
    wav2lipRepo: "", // empty = the original repository; put the address of your own copy (fork) here to depend on nothing upstream
    wav2lipQuality: "maximum", // standard | high | maximum — picture quality of the lip-synced clips (see wav2lipPatch.js)
    wav2lipEnhance: "off", // off | standard | high | maximum — GFPGAN face restoration strength on the lip-synced face (default OFF since v1.3.0: it makes human faces waxy; slower on a processor; see gfpganSetup.js)
    latentSyncDir: "", // where LatentSync is downloaded (empty = the per-user models folder). The option is only offered when an NVIDIA card with enough memory is found
    latentSyncCommit: "", // empty = the pinned version (LATENTSYNC_COMMIT)
    latentSyncRepo: "", // empty = the original repository; put the address of your own copy (fork) here
    vcSteps: 25, // Seed-VC diffusion steps: 25 default · 30–50 best quality · 4–10 fastest
    // ---- v1.0.0: a second voice-copy engine, and a record of what the TOOL installed (so Settings can show how to remove it) ----
    voiceEngine: "seedvc", // "seedvc" (default, as before) | "meanvc2" (small; runs on the CPU through audio.cpp — see src/pipeline/meanVcSetup.js)
    meanvcDir: "", // where the tool puts the MeanVC2 runner and model (empty = the per-user models folder)
    meanvcExe: "", // empty = look for audiocpp_cli(.exe) inside meanvcDir; or the full path of one you installed yourself
    meanvcModel: "", // empty = meanvcDir/MeanVC2-GGUF/meanvc2-120ms-40ms-fp32.gguf; or the full path of a .gguf you downloaded yourself
    meanvcBackend: "cpu", // audio.cpp --backend: cpu (works everywhere) | vulkan (any graphics card, needs the Vulkan build) | cuda (NVIDIA, needs the CUDA build) | best
    installedByTool: {}, // things the tool itself installed outside its own folders, e.g. { python310: true } (Windows winget) — shown in Settings → Downloads with the removal command
    // ---- Batch v0.11.0: send the lip-sync clips to a service automatically (optional) ----
    lipsyncProvider: "heygen", // the service the API route uses (see src/api/lipsyncProviders.js)
    lipsyncModel: "lipsync-2", // a model name from the service's own list (the tool asks the service which ones exist)
    lipsyncBaseUrl: "https://api.sync.so", // Sync Labs
    heygenBaseUrl: "https://api.heygen.com", // HeyGen
    lipsyncMaxSegSec: 0, // longest clip sent to the service, in seconds (0 = no limit). A clip is only ever split at a pause between sentences
    lipsyncMaxWaitMin: 30, // give up waiting for ONE clip after this long (the job id is kept, so the next run keeps waiting for it)
    spinner: "braille", // Batch v0.9.0: loading animation — "braille" or "ascii" (old Windows consoles may not draw braille); env DUB_SPINNER wins
  },
};

export default config;
