// Measures the width of words in pixels through libass itself (ffmpeg + the bbox filter), so it includes:
// the shaping of Arabic, the font actually chosen, and any ligatures — with no external measuring library.
import fs from "node:fs/promises";
import path from "node:path";
import { buildAssFilter } from "../services/ffmpegService.js";
import { wrapRtl } from "./assBuilder.js";

export const BASE_SIZE = 100;
const FPS = 25;
const BATCH = 4000;

/** A rough (fallback) estimate if the measuring is impossible */
export function estimateWidth(word) {
  return Array.from(word).length * BASE_SIZE * 0.5;
}

/** The rough (fallback) vertical ink bounds relative to the line center at size 100 */
export const ESTIMATED_INK = { top: 60, bottom: 45 };

const ANCHOR_Y = 200; // the center of the word on the measuring canvas (its height is 400)

function measureAss(fontName, words) {
  const safe = String(fontName).replace(/,/g, " ");
  const lines = words.map((w, i) => {
    const s = i / FPS;
    const e = s + 0.03;
    const t = (x) => {
      const cs = Math.round(x * 100);
      return `0:${String(Math.floor(cs / 6000)).padStart(2, "0")}:${String(Math.floor((cs % 6000) / 100)).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
    };
    const text = wrapRtl(w.replace(/\\/g, "＼").replace(/[{}]/g, "")); // the same direction handling that is used in the drawing
    return `Dialogue: 0,${t(s)},${t(e)},M,,0,0,0,,{\\an5\\pos(960,${ANCHOR_Y})}${text}`;
  });
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 400

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: M,${safe},${BASE_SIZE},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lines.join("\n")}
`;
}

/**
 * @returns {Promise<{widths: Map<string, number>, ink: {top:number, bottom:number}|null}>}
 *   widths: word → ink width at size 100.
 *   ink: the maximum ink extent above/below the line center (including diacritics) at size 100.
 *   Batch 3: the vertical extent is measured for real so that the ink does not exceed the safe area with fonts
 *   of a large height (such as Amiri) or with vowelled verses.
 */
export async function measureWords({ words, fontName, fontsDir, workDir, run, ffmpeg = "ffmpeg", onProgress }) {
  const unique = [...new Set(words)].filter(Boolean);
  const result = new Map();
  let top = -Infinity;
  let bottom = -Infinity;
  await fs.mkdir(workDir, { recursive: true });

  for (let from = 0; from < unique.length; from += BATCH) {
    const batch = unique.slice(from, from + BATCH);
    const assName = "measure.ass";
    await fs.writeFile(path.join(workDir, assName), measureAss(fontName, batch), "utf8");
    const filter = `${buildAssFilter({ assName, fontsDir, cwd: workDir })},bbox=min_val=40`;
    const widths = new Map();
    const heights = new Map();
    await run(
      ffmpeg,
      [
        "-hide_banner", "-nostats", "-loglevel", "info",
        "-f", "lavfi", "-i", `color=c=black:s=1920x400:r=${FPS}:d=${(batch.length + 2) / FPS}`,
        "-vf", filter,
        "-f", "null", "-",
      ],
      {
        cwd: workDir,
        onStderrLine: (line) => {
          const m = /bbox.*\bn:(\d+)\b.*\by1:(\d+)\s+y2:(\d+)\s+w:(\d+)\b/.exec(line);
          if (m) {
            widths.set(Number(m[1]), Number(m[4]));
            heights.set(Number(m[1]), [Number(m[2]), Number(m[3])]);
          }
        },
      }
    );
    batch.forEach((w, i) => {
      if (widths.has(i)) result.set(w, widths.get(i));
      if (heights.has(i)) {
        const [y1, y2] = heights.get(i);
        top = Math.max(top, ANCHOR_Y - y1);
        bottom = Math.max(bottom, y2 + 1 - ANCHOR_Y);
      }
    });
    if (onProgress) onProgress(Math.min(unique.length, from + BATCH), unique.length);
  }
  return { widths: result, ink: Number.isFinite(top) ? { top, bottom } : null };
}
