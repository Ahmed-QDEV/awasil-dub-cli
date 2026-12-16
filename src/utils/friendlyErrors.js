// friendlyErrors.js — v1.3.0. Turns a raw error text into two plain sentences: WHAT is wrong and WHAT to do.
// The raw error is never hidden — the hint is printed under it (see say.err in ui.js). Pure: no I/O, no chalk, so it is unit-tested directly.
//
// Rules are checked in order; the FIRST match wins, so the specific ones come before the general ones.

/** @typedef {{ id: string, what: string, todo: string }} Hint */

const RULES = [
  {
    id: "disk-full",
    test: /ENOSPC|no space left|not enough space|disk (?:is )?full|There is not enough space on the disk/i,
    what: "The disk is full.",
    todo: "Free some space (Settings → Disk space shows what the tool uses and can delete), then run the same step again.",
  },
  {
    id: "file-locked",
    test: /EBUSY|EACCES|EPERM|Access is denied|WinError 32|being used by another process|Permission denied/i,
    what: "Windows would not let the tool use a file — it is open in another program or protected.",
    todo: "Close the player or editor that has the file open (and any antivirus scan of that folder), then try again.",
  },
  {
    id: "ffmpeg-missing",
    test: /(?:spawn )?ffmpeg(?:\.exe)?\b[^\n]*ENOENT|ffmpeg (?:was )?not found|'ffmpeg' is not recognized|ffprobe[^\n]*ENOENT/i,
    what: "ffmpeg (the program that reads and writes audio and video) was not found.",
    todo: "Install it with:\n  winget install Gyan.FFmpeg\nthen close this window and open a new one.",
  },
  {
    id: "ffmpeg-decode",
    test: /AWASIL: ffmpeg could not decode|ZeroDivisionError: (?:integer )?(?:division or )?modulo by zero|could not decode any picture/i,
    what: "ffmpeg could not read any picture from the video clip.",
    todo: "Make sure the video plays in a normal player. If it does, update ffmpeg (winget upgrade Gyan.FFmpeg) and run the lip-sync again.",
  },
  {
    id: "python-missing",
    test: /python(?:3)?(?:\.exe)?\b[^\n]*(?:ENOENT|is not recognized|not found)|No suitable Python|Python was not found/i,
    what: "Python was not found, or its version is not supported.",
    todo: "Install Python 3.10 or 3.11:\n  winget install Python.Python.3.11\nthen close this window and open a new one.",
  },
  {
    id: "git-missing",
    test: /git(?:\.exe)?\b[^\n]*(?:ENOENT|is not recognized)|git (?:was )?not found|Git is not installed/i,
    what: "Git (needed to download some models) was not found.",
    todo: "Install it with:\n  winget install Git.Git\nthen close this window and open a new one.",
  },
  {
    id: "whisper-missing",
    test: /transcription engine was not found|WHISPER_NOT_FOUND|whisper-ctranslate2[^\n]*(?:ENOENT|not found)/i,
    what: "The transcription engine is not installed.",
    todo: "Install it with:\n  pip install -U whisper-ctranslate2",
  },
  {
    id: "api-auth",
    test: /API_AUTH|\b(?:HTTP |status )?40[13]\b[^\n]*(?:unauthor|forbidden|invalid|key)|invalid (?:x-)?api[ -]?key|incorrect api key|authentication (?:failed|error)|unauthorized/i,
    what: "The service did not accept the API key (wrong, expired or without permission).",
    todo: "Open Settings → API keys, enter the key again (copy it fresh from the service's website), then use Check everything to confirm it.",
  },
  {
    id: "api-quota",
    test: /\b429\b|rate.?limit|too many requests|quota|insufficient[_ ](?:credit|balance|funds)|\b402\b|payment required|out of credits/i,
    what: "The service says the limit or the balance is used up.",
    todo: "Wait a few minutes and run the same step again — finished work is kept and the run continues from where it stopped. If it keeps happening, add credit on the service's website.",
  },
  {
    id: "network",
    test: /ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|fetch failed|socket hang up|timed? ?out|network is unreachable|API_UNAVAILABLE|getaddrinfo/i,
    what: "The internet connection failed, or the service did not answer in time.",
    todo: "Check the connection (or the VPN/proxy), then run the same step again — a download or a long run continues from where it stopped.",
  },
  {
    id: "huggingface",
    test: /huggingface|hf_hub|hf-mirror|snapshot_download|LocalEntryNotFoundError/i,
    what: "A model could not be downloaded from Hugging Face.",
    todo: "Check the internet connection and run the step again. If the site is blocked in your country, use a VPN for the download only.",
  },
  {
    id: "cuda-memory",
    test: /CUDA out of memory|out of memory|MemoryError|bad_alloc|Not enough memory|\bOOM\b/i,
    what: "The computer ran out of memory.",
    todo: "Close other programs (browser tabs, games) and run it again. For lip-sync choose a lower quality setting; for transcription choose a smaller model in Settings.",
  },
  {
    id: "pip-build",
    test: /Microsoft Visual C\+\+ 14\.0|error: command 'cl\.exe' failed|Failed building wheel|No matching distribution found|Could not find a version that satisfies/i,
    what: "A Python package could not be installed (no ready-made build for this Python version).",
    todo: "Use Python 3.10 or 3.11 (the tool's installer picks it automatically when it is present), then run the install again.",
  },
  {
    id: "json-bad",
    test: /Unexpected token|JSON\.parse|Unexpected end of JSON|is not valid JSON|SyntaxError: .*JSON/i,
    what: "A file or an answer from a service was cut off or damaged.",
    todo: "Run the same step again. If a file of the job is the cause, the message above names it — delete that file and run again.",
  },
];

/**
 * The hint for an error text, or null when nothing matches (the raw error is then shown alone).
 * @param {unknown} text
 * @returns {Hint | null}
 */
export function hintFor(text) {
  const s = String(text ?? "");
  if (!s.trim()) return null;
  for (const r of RULES) if (r.test.test(s)) return { id: r.id, what: r.what, todo: r.todo };
  return null;
}

/** The lines to print under an error: ["  What is wrong: …", "  What to do: …"] (a command inside `todo` stays on its own indented line). */
export function hintLines(text) {
  const h = hintFor(text);
  if (!h) return [];
  const todo = h.todo.split("\n");
  return [`  What is wrong: ${h.what}`, `  What to do: ${todo[0]}`, ...todo.slice(1).map((l) => (l.startsWith("  ") ? l : `  ${l}`))];
}

/** Ids of all rules (tests check that each one is reachable and that none shadows another). */
export const HINT_IDS = RULES.map((r) => r.id);
