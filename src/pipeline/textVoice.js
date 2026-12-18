// textVoice.js — v1.5.3: "text to voice" needs no video and no transcription. A text is cut into pieces a voice can read in one go (a few sentences each), every piece is spoken
// by the same local or API voice machinery the dub uses, and the audio files are joined into ONE file with short pauses (a longer one between paragraphs).
// Pure apart from `joinAudio`, which takes the ffmpeg runner as a parameter.
import path from "node:path";
import fs from "node:fs";

export const MAX_PIECE_CHARS = 400;
const SENTENCE_END = /([.!?؟۔。！？…]+["'”’)\]»]*)(\s+)/g;

/** A sentence longer than `max` is cut at commas (also Arabic/Urdu ones), then at spaces. Never cuts inside a word. */
function breakLong(sentence, max) {
  if (sentence.length <= max) return [sentence];
  const out = [];
  let cur = "";
  for (const part of sentence.split(/(?<=[,،;؛:])\s+/)) {
    const words = part.length > max ? part.split(/\s+/) : [part];
    for (const w of words) {
      if (cur && cur.length + 1 + w.length > max) { out.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Cuts a text into the pieces to speak.
 * Paragraphs are separated by a blank line; a text without any blank line is read line by line when its lines end like sentences, and as one paragraph when it is hard-wrapped. Lines inside a paragraph are joined with spaces (a hard-wrapped file
 * stays whole sentences). Sentences are packed into pieces of at most `maxChars`.
 * @returns {{type:"ur", ttsId:string, text:string, endOfParagraph:boolean}[]} the shape the voice machinery already takes (`type` "ur" is the historical name of "speak this")
 */
export function splitText(raw, { maxChars = MAX_PIECE_CHARS } = {}) {
  const text = String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  let blocks;
  if (/\n[ \t]*\n/.test(text)) blocks = text.split(/\n[ \t]*\n/);
  else {
    // no blank line anywhere: lines that end like sentences are separate paragraphs (a list, subtitles); lines that do not are one hard-wrapped paragraph
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    const ended = lines.filter((l) => /[.!?؟۔。！？…:؛;"”’)\]»]$/.test(l)).length;
    blocks = lines.length <= 1 || ended / lines.length >= 0.5 ? lines : [lines.join(" ")];
  }
  const paragraphs = blocks.map((p) => p.replace(/\s*\n\s*/g, " ").replace(/[ \t]+/g, " ").trim()).filter(Boolean);
  const pieces = [];
  for (const para of paragraphs) {
    const sentences = para.replace(SENTENCE_END, "$1\u0000").split("\u0000").map((x) => x.trim()).filter(Boolean).flatMap((x) => breakLong(x, maxChars));
    let cur = "";
    const first = pieces.length;
    for (const sent of sentences) {
      if (cur && cur.length + 1 + sent.length > maxChars) { pieces.push({ text: cur }); cur = sent; } else cur = cur ? `${cur} ${sent}` : sent;
    }
    if (cur) pieces.push({ text: cur });
    if (pieces.length > first) pieces[pieces.length - 1].endOfParagraph = true;
  }
  return pieces.map((p, i) => ({ type: "ur", ttsId: `u${String(i + 1).padStart(4, "0")}`, text: p.text, endOfParagraph: !!p.endOfParagraph }));
}

/** Items in the form the translation request takes (one line per piece), so the existing translator and its validator can be used. */
export const toItems = (pieces) => pieces.map((p, i) => ({ kind: "line", id: `L${String(i + 1).padStart(3, "0")}`, text: p.text, enSec: 0 }));

/** The silence after each piece, in seconds: `between` inside a paragraph, `paragraph` after its last piece, none after the last piece of all. */
export function gapsFor(pieces, { between = 0.3, paragraph = 0.9 } = {}) {
  return pieces.map((p, i) => (i === pieces.length - 1 ? 0 : p.endOfParagraph ? Math.max(paragraph, between) : between));
}

const GROUP = 40; // inputs per ffmpeg call: a long text must not make a command line too long for Windows

/** The ffmpeg arguments that join `files` (each followed by its silence) into `out`. */
export function joinArgs(files, gaps, out, { codecArgs = ["-c:a", "pcm_s16le"] } = {}) {
  const inputs = files.flatMap((f) => ["-i", f]);
  const chain = files.map((_, i) => `[${i}:a]aformat=sample_rates=44100:channel_layouts=mono${gaps[i] > 0 ? `,apad=pad_dur=${gaps[i].toFixed(3)}` : ""}[a${i}]`);
  const filter = `${chain.join(";")};${files.map((_, i) => `[a${i}]`).join("")}concat=n=${files.length}:v=0:a=1[out]`;
  return [...inputs, "-filter_complex", filter, "-map", "[out]", ...codecArgs, out];
}

/**
 * Joins the audio files into one MP3. Long lists are joined in groups first.
 * @param {string[]} files in reading order · @param {number[]} gaps seconds of silence after each file · @param {string} out final .mp3 · @param {string} workDir for the temporary groups
 * @param {(args:string[])=>Promise<any>} run the ffmpeg runner
 */
export async function joinAudio(files, gaps, out, workDir, run) {
  if (!files.length) throw new Error("There is no audio to join.");
  if (files.length <= GROUP) { await run(joinArgs(files, gaps, out, { codecArgs: ["-c:a", "libmp3lame", "-q:a", "2"] })); return out; }
  fs.mkdirSync(workDir, { recursive: true });
  const parts = [];
  for (let i = 0, n = 0; i < files.length; i += GROUP, n++) {
    const part = path.join(workDir, `join_${String(n + 1).padStart(3, "0")}.wav`);
    await run(joinArgs(files.slice(i, i + GROUP), gaps.slice(i, i + GROUP), part));
    parts.push(part);
  }
  await run(joinArgs(parts, parts.map(() => 0), out, { codecArgs: ["-c:a", "libmp3lame", "-q:a", "2"] }));
  for (const p of parts) { try { fs.unlinkSync(p); } catch { /* a temporary file that cannot be removed is harmless */ } }
  return out;
}
