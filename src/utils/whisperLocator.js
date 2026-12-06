// whisperLocator.js
// -----------------------------------------------------------------------
// Works out how to actually invoke whisper-ctranslate2 on this machine,
// once per process (cached), so the pre-flight check and every run in a
// batch agree on the same command.
//
// Why it exists: a very common case (especially on Windows) is that
// `pip install` succeeds yet the console-script isn't on PATH. Many such
// packages can also run as `python -m <module>`, which only needs Python.
// (Caveat: `-m whisper_ctranslate2` is a best-effort fallback — the direct
// command remains the primary, confirmed method.)
//
// Each attempt is classified as exactly one of: not on PATH (ENOENT),
// found-but-crashed (a real dependency problem), or found-and-working.
// "Not installed" and "installed but broken" need completely different
// fixes — telling someone to reinstall a package that's already installed
// and merely crashing on an import is a dead loop. diagnoseKnownIssue()
// recognises common crash signatures and names the REAL broken dependency.
// -----------------------------------------------------------------------

import { execFileSync } from "node:child_process";
import config from "../config.js";

let cachedResolution; // undefined = not yet resolved

/**
 * @returns {{ found: boolean, command?: string, prefixArgs?: string[], mode?: 'direct'|'module',
 *             attempts: Array<{command:string,args:string[],reason:string,crashed:boolean,rawText:string,ok:boolean}> }}
 */
export function resolveWhisperInvocation() {
  if (cachedResolution !== undefined) return cachedResolution;

  const attempts = [];

  const direct = tryRun(config.whisper.bin, ["--help"]);
  attempts.push({ command: config.whisper.bin, args: ["--help"], ...direct });
  if (direct.ok) {
    cachedResolution = { found: true, command: config.whisper.bin, prefixArgs: [], mode: "direct", attempts };
    return cachedResolution;
  }

  const pythonCandidates = [process.env.PYTHON_BIN, "python", "py", "python3"].filter(Boolean);
  for (const py of pythonCandidates) {
    const result = tryRun(py, ["-m", "whisper_ctranslate2", "--help"], { moduleName: "whisper_ctranslate2" });
    attempts.push({ command: py, args: ["-m", "whisper_ctranslate2", "--help"], ...result });
    if (result.ok) {
      cachedResolution = { found: true, command: py, prefixArgs: ["-m", "whisper_ctranslate2"], mode: "module", attempts };
      return cachedResolution;
    }
  }

  cachedResolution = { found: false, attempts };
  return cachedResolution;
}

/** Forces the next resolve to re-probe (used after the auto-installer succeeds, and by tests). */
export function resetCache() {
  cachedResolution = undefined;
}

function tryRun(command, args, options = {}) {
  try {
    execFileSync(command, args, {
      stdio: "pipe",
      // Windows' legacy console codepage can't print some characters the
      // engine's --help emits; force UTF-8 so the *check* itself can't crash.
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
    return { ok: true, crashed: false, reason: "OK", rawText: "" };
  } catch (err) {
    if (err.code === "ENOENT") {
      return { ok: false, crashed: false, reason: "not found on PATH (ENOENT)", rawText: "" };
    }
    if (typeof err.status === "number") {
      const combined = [err.stderr ? err.stderr.toString() : "", err.stdout ? err.stdout.toString() : ""]
        .filter(Boolean)
        .join("\n")
        .trim();

      // `python -m <missing>` prints a one-liner ("No module named X") rather
      // than a traceback — that means "not installed", not "broken".
      if (options.moduleName) {
        const notFound = new RegExp(`No module named ['"]?${escapeRegExp(options.moduleName)}['"]?`, "i");
        if (notFound.test(combined)) {
          return {
            ok: false,
            crashed: false,
            reason: `Python module "${options.moduleName}" is not installed for this interpreter (equivalent to not found)`,
            rawText: combined,
          };
        }
      }

      // The real exception is on the LAST lines of a Python traceback.
      const tail = combined.length > 1200 ? "... (truncated) ...\n" + combined.slice(-1200) : combined;
      return {
        ok: false,
        crashed: true,
        reason: `ran but exited with code ${err.status}${tail ? `\n${tail}` : " (no error output captured)"}`,
        rawText: combined,
      };
    }
    return { ok: false, crashed: true, reason: err.message || String(err), rawText: err.message || "" };
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const KNOWN_ISSUES = [
  {
    test: (text) => /UnicodeEncodeError/i.test(text) && /charmap/i.test(text),
    diagnose: () => ({
      title: "Windows console encoding (cp1252) cannot print a character the engine tried to output",
      fix: `$env:PYTHONIOENCODING="utf-8"; ${config.whisper.bin} --help`,
      explanation:
        "Python defaults to a legacy Windows codepage on some systems. This tool already sets " +
        "PYTHONIOENCODING=utf-8 for the real run — this fix is only needed if you run the command yourself.",
    }),
  },
  {
    test: (text) => /numba[^\n]*numpy|numpy[^\n]*numba/i.test(text) && /(unsupported|requires|needs)/i.test(text),
    diagnose: () => ({
      title: "Version conflict: numpy is newer than the installed numba supports",
      fix: 'pip install "numpy<2.2"',
      explanation:
        "numba (a dependency of the engine) hasn't caught up with the newest numpy. Downgrading numpy fixes it — " +
        "no need to touch whisper-ctranslate2 itself.",
    }),
  },
  {
    test: (text) => /DLL load failed while importing/i.test(text),
    diagnose: (text) => {
      const m = text.match(/DLL load failed while importing (\w+)/i);
      return {
        title: `A native dependency ("${m ? m[1] : "a native module"}", likely CTranslate2/PyTorch) failed to load a required DLL`,
        fix: "pip uninstall torch -y\npip install torch --index-url https://download.pytorch.org/whl/cpu",
        explanation:
          "Usually a native dependency that doesn't match your Python/CPU, or a missing Microsoft Visual C++ " +
          "Redistributable. Reinstalling the CPU-only PyTorch build (no GPU drivers needed) resolves most cases.",
      };
    },
  },
  {
    test: (text) => /ModuleNotFoundError: No module named/i.test(text),
    diagnose: (text) => {
      const m = text.match(/ModuleNotFoundError: No module named ['"]([\w.]+)['"]/i);
      const mod = m ? m[1].split(".")[0] : null;
      return {
        title: mod ? `A required Python package ("${mod}") is missing` : "A required Python package is missing",
        fix: mod ? `pip install ${mod}` : "Re-run: pip install -U whisper-ctranslate2",
        explanation: "A dependency the engine needs at runtime isn't installed in this Python environment.",
      };
    },
  },
];

/** Returns an actionable { title, fix, explanation } for a recognised crash, or null. */
export function diagnoseKnownIssue(rawText) {
  if (!rawText) return null;
  for (const issue of KNOWN_ISSUES) {
    if (issue.test(rawText)) return issue.diagnose(rawText);
  }
  return null;
}
