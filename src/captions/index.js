// STEP 4 — Video editing (the Awasil Captions tool, merged into Awasil Dub CLI in v0.15.0). One entry point for the main menu; every part can be replaced for tests.
import config from "../config.js";
import { getSettings, saveSettings } from "../settings.js";
import { getKey, setKey } from "../api/keys.js";
import * as ui from "../utils/ui.js";
import { lipSync } from "../workflow/stages.js";
import { runWizard } from "./wizard.js";
import { createPromptIo } from "./io.js";
import { createIntegratedStore } from "./settings.js";
import { listDubbedVideos } from "./dubbed.js";
import { ownUrduCues } from "./ownText.js";
import { loadJob, readJson } from "../jobs.js";
import { run } from "./utils/process.js";

/** The real parts, built from the tool's own settings, key store and Jobs folder. Pure to build; nothing runs until the wizard uses them. */
export function defaultParts() {
  return {
    io: createPromptIo(ui),
    settingsStore: createIntegratedStore({
      get: getSettings,
      save: saveSettings,
      getKey,
      setKey,
      whisperModel: () => getSettings().whisperModel,
      binaries: { ffmpeg: config.audio.ffmpegBin, ffprobe: config.audio.ffprobeBin },
      filePath: config.settingsFile,
    }),
    deps: { run, fetch: globalThis.fetch, dryRun: false },
    hooks: {
      listDubbed: () => listDubbedVideos(), lipSync,
      // v1.0.0: the Urdu captions of a video this tool dubbed come from its own translation (no second transcription); null = not available
      ownUrdu: (jobId) => { try { const job = loadJob(jobId); return ownUrduCues({ plan: readJson(job, "plan_fit.json").plan, events: readJson(job, "timeline.json") }); } catch { return null; } },
    },
  };
}

/** Opens the "Video editing" hub. `parts` overrides any of io / settingsStore / deps / hooks / presetVideo (tests). */
export async function videoEditing(parts = {}) {
  await runWizard({ ...defaultParts(), ...parts });
}
