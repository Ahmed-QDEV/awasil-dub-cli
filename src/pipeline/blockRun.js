// blockRun.js — the file-touching half of big-block mode: write the block texts, find the block audio,
// split each block back into the individual Urdu pieces (tts/uXXXX.wav) and write the editable cuts file.
import fs from "node:fs";
import path from "node:path";
import { ffmpeg, probeDuration } from "../utils/ffmpeg.js";
import { AppError } from "../utils/AppError.js";
import { parseSilences } from "./chunker.js";
import { planCuts, renderCuts, parseCuts } from "./blocks.js";
import { transcribeFiles } from "./stt.js";
import { resolveWhisperInvocation } from "../utils/whisperLocator.js";
import { AUDIO_EXTS } from "./ttsExport.js";
import { TARGET } from "./languages.js";
import { targetFor } from "./targets.js";

/** Writes B01.txt …, README, helper scripts; block audio whose text changed is moved to _stale/. */
export function exportBlocks(blocks, blocksDir, { voice, rate }) {
  fs.mkdirSync(blocksDir, { recursive: true });
  const mPath = path.join(blocksDir, "_manifest.json");
  let old = {};
  try { old = JSON.parse(fs.readFileSync(mPath, "utf8")); } catch { /* first time */ }
  const manifest = {};
  const staled = [];
  const toStale = (id) => {
    for (const f of fs.readdirSync(blocksDir)) {
      if (f.startsWith(`${id}.`) && !f.endsWith(".txt")) {
        fs.mkdirSync(path.join(blocksDir, "_stale"), { recursive: true });
        fs.renameSync(path.join(blocksDir, f), path.join(blocksDir, "_stale", f));
        if (AUDIO_EXTS.some((e) => f.endsWith(e))) staled.push(id);
      }
    }
  };
  for (const b of blocks) {
    manifest[b.id] = { hash: b.hash, pieces: b.pieces.map((p) => p.id) };
    if (old[b.id] && old[b.id].hash !== b.hash) toStale(b.id);
    fs.writeFileSync(path.join(blocksDir, `${b.id}.txt`), b.text, "utf8");
  }
  for (const id of Object.keys(old)) if (!manifest[id]) { toStale(id); try { fs.unlinkSync(path.join(blocksDir, `${id}.txt`)); } catch { /* already gone */ } }
  fs.writeFileSync(mPath, JSON.stringify(manifest, null, 2));

  fs.writeFileSync(path.join(blocksDir, "README.txt"), [
    `This folder holds ${blocks.length} BLOCK text(s): ${blocks.map((b) => b.id + ".txt").join(", ")}`,
    "Each block is several Urdu pieces, one per paragraph, each ending with a full stop (۔) so any voice pauses there.",
    "",
    "1. Turn each block into ONE audio file with the same base name:  B01.txt → B01.mp3 (or .wav .m4a .ogg .opus .flac .aac).",
    "   Any Urdu voice works: a website/app (paste the whole text), make_blocks_audio.bat/.sh (edge-tts), or an API from the tool.",
    "   Do not edit the text. Keep the voice and speed the same inside one block.",
    "2. Back in the tool choose “split them now”. The tool listens to the block only to learn WHEN each piece ends,",
    "   cuts it into pieces, and writes B01.cuts.txt (editable) marking any cut it is unsure about.",
    "",
  ].join("\n"), "utf8");
  const bat = ["@echo off", "chcp 65001 >nul", `rem edge-tts (free, needs internet + pip install edge-tts) — one audio file per block, voice ${voice}`, "cd /d \"%~dp0\"",
    "set PY=python", "where py >nul 2>nul && set PY=py -3",
    "for %%f in (B*.txt) do (", "  if not exist \"%%~nf.mp3\" (", "    echo %%~nf",
    `    %PY% -m edge_tts --voice ${voice} --rate=${rate.replace(/%/g, "%%")} --file \"%%f\" --write-media \"%%~nf.mp3\"`, "  )", ")", "echo Finished.", "pause", ""].join("\r\n");
  const sh = ["#!/bin/sh", `# edge-tts (free, needs internet + pip install edge-tts) — one audio file per block, voice ${voice}`, "cd \"$(dirname \"$0\")\"",
    "for f in B*.txt; do", "  b=\"${f%.txt}\"", "  [ -f \"$b.mp3\" ] && continue", "  echo \"$b\"", `  python3 -m edge_tts --voice ${voice} --rate=${rate} --file "$f" --write-media "$b.mp3"`, "done", "echo Finished.", ""].join("\n");
  fs.writeFileSync(path.join(blocksDir, "make_blocks_audio.bat"), bat, "utf8");
  fs.writeFileSync(path.join(blocksDir, "make_blocks_audio.sh"), sh, { encoding: "utf8", mode: 0o755 });
  return { staled };
}

export function findBlockAudio(blocks, blocksDir) {
  const found = new Map();
  const missing = [];
  for (const b of blocks) {
    const ext = AUDIO_EXTS.find((e) => fs.existsSync(path.join(blocksDir, b.id + e)));
    if (ext) found.set(b.id, path.join(blocksDir, b.id + ext));
    else missing.push(b.id);
  }
  return { found, missing };
}

/**
 * Splits one block's audio into tts/uXXXX.wav.
 * useCutsFile = take the times from the (edited) B01.cuts.txt instead of finding them again.
 */
export async function splitBlock({ block, audioPath, ttsDir, blocksDir, workDir, settings, useCutsFile = false, onStatus = () => {}, log = () => {} }) {
  fs.mkdirSync(workDir, { recursive: true });
  const wav = path.join(workDir, `${block.id}.wav`);
  const a16 = path.join(workDir, `${block.id}_16k.wav`);
  onStatus(`${block.id}: reading the audio …`);
  await ffmpeg(["-i", audioPath, "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", wav]);
  await ffmpeg(["-i", wav, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", a16]);
  const duration = await probeDuration(wav);
  const cutsFile = path.join(blocksDir, `${block.id}.cuts.txt`);
  const warnings = [];
  let plan;
  let method;

  if (useCutsFile && fs.existsSync(cutsFile)) {
    const parsed = parseCuts(fs.readFileSync(cutsFile, "utf8"), block, duration);
    const errors = parsed.issues.filter((i) => i.level === "error");
    if (errors.length) throw new AppError(`${path.basename(cutsFile)}:\n  ` + errors.map((e) => (e.line ? `line ${e.line}: ` : "") + e.message).join("\n  "), "CUTS_INVALID");
    plan = parsed.plan.map((p) => ({ ...p, status: "ok", note: "" }));
    method = "manual";
  } else {
    const sd = await ffmpeg(["-i", a16, "-af", `silencedetect=noise=${settings.blockSilenceDb}dB:d=0.12`, "-f", "null", "-"]);
    const silences = parseSilences(sd.stderr, duration);
    let asrWords = null;
    if (settings.blockUseAsr) {
      if (!resolveWhisperInvocation().found) warnings.push(`${block.id}: the transcription engine was not found, so pauses + text length were used (less reliable).`);
      else {
        try {
          onStatus(`${block.id}: listening to find where each piece ends (${settings.blockSplitModel}) …`);
          const res = await transcribeFiles({
            files: [path.basename(a16)], dir: workDir, outDir: path.join(workDir, "asr"), model: settings.blockSplitModel,
            language: targetFor(TARGET.code).asr, extraArgs: ["--word_timestamps", "True"], onLine: onStatus, log,
          });
          asrWords = res.get(`${block.id}_16k`)?.words || null;
          if (!asrWords || !asrWords.length) warnings.push(`${block.id}: the engine returned no word timestamps; used pauses + text length (less reliable).`);
        } catch (e) {
          warnings.push(`${block.id}: listening failed (${String(e.message).split("\n")[0]}); used pauses + text length.`);
        }
      }
    }
    plan = planCuts({ pieces: block.pieces, silences, duration, asrWords });
    method = plan[0]?.method || "length";
    if (asrWords && method === "length") warnings.push(`${block.id}: what the engine heard did not match the text well enough to use; used pauses + text length.`);
    fs.writeFileSync(cutsFile, renderCuts(block, plan, { audio: path.basename(audioPath), duration, method }), "utf8");
  }

  onStatus(`${block.id}: cutting ${plan.length} piece(s) …`);
  for (const p of plan) {
    await ffmpeg(["-ss", String(p.start), "-t", String(Math.max(0.05, p.end - p.start)), "-i", wav, "-c:a", "pcm_s16le", path.join(ttsDir, `${p.id}.wav`)]);
  }
  return { plan, method, warnings, cutsFile, flagged: plan.filter((p) => p.status === "check").length, duration };
}
