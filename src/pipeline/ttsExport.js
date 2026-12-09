// ttsExport.js — Step 3a: writes one small text file per Urdu piece (tts/u0001.txt …) plus
// optional HELPER SCRIPTS. The tool never fetches speech by itself: you decide how the audio is
// made (any website/app, the edge-tts script, a local model …) and drop u0001.mp3 etc. into tts/.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const AUDIO_EXTS = [".mp3", ".wav", ".m4a", ".ogg", ".opus", ".flac", ".aac"];
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);

/** Writes the text files; audio whose text changed since last time is moved to tts/_stale/. */
export function exportTtsTexts(pieces, ttsDir) {
  fs.mkdirSync(ttsDir, { recursive: true });
  const manifestPath = path.join(ttsDir, "_manifest.json");
  let old = {};
  try {
    old = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    /* none yet */
  }
  const manifest = {};
  const staled = [];
  for (const p of pieces.filter((x) => x.type === "ur")) {
    manifest[p.ttsId] = sha(p.text);
    fs.writeFileSync(path.join(ttsDir, `${p.ttsId}.txt`), p.text + "\n", "utf8");
    if (old[p.ttsId] && old[p.ttsId] !== manifest[p.ttsId]) {
      for (const ext of AUDIO_EXTS) {
        const a = path.join(ttsDir, p.ttsId + ext);
        if (fs.existsSync(a)) {
          fs.mkdirSync(path.join(ttsDir, "_stale"), { recursive: true });
          fs.renameSync(a, path.join(ttsDir, "_stale", p.ttsId + ext));
          staled.push(p.ttsId);
        }
      }
    }
  }
  // Pieces that no longer exist (translation shrank) leave stray files — remove their texts.
  for (const f of fs.readdirSync(ttsDir)) {
    const m = f.match(/^(u\d{4})\.txt$/);
    if (m && !manifest[m[1]]) fs.unlinkSync(path.join(ttsDir, f));
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return { count: Object.keys(manifest).length, staled };
}

/** ttsId → audio path for every piece that has audio; `missing` lists the rest. */
export function findTtsAudio(pieces, ttsDir) {
  const found = new Map();
  const missing = [];
  for (const p of pieces.filter((x) => x.type === "ur")) {
    const ext = AUDIO_EXTS.find((e) => fs.existsSync(path.join(ttsDir, p.ttsId + e)));
    if (ext) found.set(p.ttsId, path.join(ttsDir, p.ttsId + ext));
    else missing.push(p.ttsId);
  }
  return { found, missing };
}

export function writeReadme(ttsDir, count) {
  fs.writeFileSync(
    path.join(ttsDir, "README.txt"),
    [
      `This folder holds ${count} short Urdu texts:  u0001.txt, u0002.txt, …`,
      "",
      "Turn EACH text into one audio file with the SAME base name and put it here:",
      "  u0001.txt → u0001.mp3 (or .wav .m4a .ogg .opus .flac .aac)",
      "",
      "Ways to do it:",
      "  1. Any Urdu text-to-speech website/app you trust, one text at a time (manual, fully in your control).",
      "  2. make_audio.bat / .sh  — runs the free edge-tts voices (needs internet + `pip install edge-tts`).",
      "  3. make_audio_local.py   — runs a free LOCAL model (MMS-TTS, offline after the first download).",
      "",
      "The scripts skip files that already exist, so you can re-run them after a network error.",
      "When all files are here, go back to the tool and press Enter.",
      "",
    ].join("\n"),
    "utf8"
  );
}

export function writeHelperScripts(ttsDir, { voice, rate, mms = "facebook/mms-tts-urd-script_arabic", langName = "Urdu" }) {
  const bat = [
    "@echo off",
    "chcp 65001 >nul",
    `rem Generates tts\\uXXXX.mp3 for every tts\\uXXXX.txt with the free edge-tts voice ${voice}.`,
    "rem Requires:  pip install edge-tts   (and an internet connection)",
    "cd /d \"%~dp0\"",
    "set PY=python",
    "where py >nul 2>nul && set PY=py -3",
    "for %%f in (u*.txt) do (",
    "  if not exist \"%%~nf.mp3\" (",
    "    echo %%~nf",
    `    %PY% -m edge_tts --voice ${voice} --rate=${rate.replace(/%/g, "%%")} --file \"%%f\" --write-media \"%%~nf.mp3\"`,
    "  )",
    ")",
    "echo.",
    "echo Finished. Re-run this file if some audio is missing.",
    "pause",
    "",
  ].join("\r\n");
  const sh = [
    "#!/bin/sh",
    `# Generates uXXXX.mp3 for every uXXXX.txt with the free edge-tts voice ${voice}.`,
    "# Requires:  pip install edge-tts   (and an internet connection)",
    "cd \"$(dirname \"$0\")\"",
    "for f in u*.txt; do",
    "  b=\"${f%.txt}\"",
    "  [ -f \"$b.mp3\" ] && continue",
    "  echo \"$b\"",
    `  python3 -m edge_tts --voice ${voice} --rate=${rate} --file "$f" --write-media "$b.mp3"`,
    "done",
    "echo Finished. Re-run if some audio is missing.",
    "",
  ].join("\n");
  const py = [
    `# Local, free, offline-after-first-run ${langName} speech with Meta's MMS-TTS model.`,
    "# Requires:  pip install transformers torch scipy",
    "import glob, os, torch, scipy.io.wavfile",
    "from transformers import VitsModel, AutoTokenizer",
    "",
    "here = os.path.dirname(os.path.abspath(__file__))",
    `name = '${mms}'`,
    "tok = AutoTokenizer.from_pretrained(name)",
    "model = VitsModel.from_pretrained(name)",
    "for f in sorted(glob.glob(os.path.join(here, 'u*.txt'))):",
    "    out = f[:-4] + '.wav'",
    "    if os.path.exists(out):",
    "        continue",
    "    text = open(f, encoding='utf-8').read().strip()",
    "    print(os.path.basename(f))",
    "    with torch.no_grad():",
    "        wav = model(**tok(text, return_tensors='pt')).waveform",
    "    scipy.io.wavfile.write(out, model.config.sampling_rate, wav.squeeze().numpy())",
    "print('Finished.')",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(ttsDir, "make_audio.bat"), bat, "utf8");
  fs.writeFileSync(path.join(ttsDir, "make_audio.sh"), sh, { encoding: "utf8", mode: 0o755 });
  if (mms) fs.writeFileSync(path.join(ttsDir, "make_audio_local.py"), py, "utf8"); // no local model known for some languages (none for some languages)
}
