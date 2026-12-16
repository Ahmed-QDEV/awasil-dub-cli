// wav2lipPatch.js — v1.2.0: picture quality of Wav2Lip's output.
// The original inference.py reads frames with OpenCV, writes the WHOLE picture through a lossy DIVX .avi, re-encodes it again with default settings
// and no colour tags, and pastes the mouth area as a hard rectangle. That blurs/blocks the picture and can shift colours. The tool therefore puts a small
// helper (wav2lip_io.py) beside inference.py and makes a few exact-text changes to inference.py (a copy of the original is kept as inference.orig.py):
//   • frames are decoded and encoded by ffmpeg with the clip's own colour matrix/range, the result is encoded ONCE at high quality with the clip's colour tags;
//   • the pasted mouth area has a soft edge.
// If the upstream file does not look as expected (another version), nothing is changed and Wav2Lip runs as before; the caller says so.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const HELPER_SOURCE = path.join(HERE, "wav2lip_io.py");
export const MARKER = "# AWASIL-PATCH v2"; // v1.3.0: v2 passes the box of every face to blend(), so stage 1 can keep the crops (see wav2lip_io.py)
const OLD_MARKER = "# AWASIL-PATCH v1";
export const STAGE2_SOURCE = path.join(HERE, "wav2lip_stage2.py");

/** The quality levels: ffmpeg crf (lower = better, bigger), preset, soft mouth edge, and padding of the face box (top, bottom, left, right). */
export const QUALITY = {
  standard: { label: "Standard — fastest encode, small files", crf: "18", preset: "veryfast", feather: false, pads: null },
  high: { label: "High — one high-quality encode, soft mouth edge", crf: "12", preset: "medium", feather: true, pads: null },
  maximum: { label: "Maximum — near-lossless, slower; also takes in more of the chin (default, recommended)", crf: "8", preset: "slow", feather: true, pads: [0, 20, 0, 0] },
};
export const DEFAULT_QUALITY = "maximum"; // v1.3.0: the highest quality is the default (it costs a slower encode, not a slower network)
export const qualityOf = (settings = {}) => QUALITY[settings.wav2lipQuality] || QUALITY[DEFAULT_QUALITY];

/** Environment variables the helper reads. Pure. */
export function qualityEnv(q) {
  return { AWASIL_CRF: q.crf, AWASIL_PRESET: q.preset, AWASIL_FEATHER: q.feather ? "1" : "0" };
}

// [what to find, what to put there]. All must match, otherwise the file is left untouched.
const EDITS = [
  [/import torch, face_detection[ \t]*\r?\n/, (m) => `${m[0].replace(/\r?\n$/, "")}\nimport awasil_io  ${MARKER}\n`],
  [/cv2\.VideoCapture\(args\.face\)/, () => "awasil_io.Reader(args.face)"],
  [/cv2\.VideoWriter\(\s*'temp\/result\.avi',\s*cv2\.VideoWriter_fourcc\(\*'DIVX'\),\s*fps,\s*\(frame_w,\s*frame_h\)\)/, () => "awasil_io.Writer(args.outfile, args.audio, args.face, fps, frame_w, frame_h)"],
  [/f\[y1:y2, x1:x2\] = p\b/, () => "f[y1:y2, x1:x2] = awasil_io.blend(f[y1:y2, x1:x2], p, (y1, y2, x1, x2))"],
  [/command = 'ffmpeg -y -i \{\} -i \{\} -strict -2 -q:v 1 \{\}'\.format\(args\.audio, 'temp\/result\.avi', args\.outfile\)[ \t]*\r?\n[ \t]*subprocess\.call\(command, shell=platform\.system\(\) != 'Windows'\)/, () => "pass  # the picture and the sound were already written by awasil_io.Writer"],
];

/** Pure: the patched text, or why it cannot be done. */
export function patchSource(text) {
  if (text.includes(MARKER)) return { ok: true, already: true, text };
  let out = text;
  const missing = [];
  EDITS.forEach(([re, rep], i) => {
    const m = re.exec(out);
    if (!m) { missing.push(i + 1); return; }
    out = out.slice(0, m.index) + rep(m) + out.slice(m.index + m[0].length);
  });
  return missing.length ? { ok: false, missing, text } : { ok: true, text: out };
}

/** Puts the helper beside inference.py and patches inference.py. @returns {{ok:boolean, already?:boolean, reason?:string}} */
export function applyPatch(dir) {
  const entry = path.join(dir, "inference.py");
  try {
    if (!fs.existsSync(entry)) return { ok: false, reason: "inference.py was not found" };
    fs.copyFileSync(HELPER_SOURCE, path.join(dir, "awasil_io.py"));
    fs.copyFileSync(STAGE2_SOURCE, path.join(dir, "awasil_stage2.py"));
    let text = fs.readFileSync(entry, "utf8");
    // v1.3.0: a file patched by the first version of the patch is patched again from the kept original (the helper above is always the newest)
    const orig0 = path.join(dir, "inference.orig.py");
    if (text.includes(OLD_MARKER) && fs.existsSync(orig0)) text = fs.readFileSync(orig0, "utf8");
    const r = patchSource(text);
    if (!r.ok) return { ok: false, reason: `this version of inference.py is not the one the quality improvement was made for (${r.missing.length} place(s) not found)` };
    if (!r.already) {
      const orig = path.join(dir, "inference.orig.py");
      if (!fs.existsSync(orig)) fs.writeFileSync(orig, text, "utf8");
      fs.writeFileSync(entry, r.text, "utf8");
    }
    return { ok: true, already: !!r.already };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}
