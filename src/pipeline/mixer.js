// mixer.js — builds the dubbed audio ON THE ORIGINAL TIMELINE.
//   • outside the replaced spans every original sample is copied unchanged (bit-identical);
//   • inside a replaced span the original is muted (8 ms fade INSIDE the span, so nothing outside is touched) — or, in the National Geographic style, ducked (see `gain`/`fade` below);
//   • Urdu clips (48 kHz stereo s16 WAV) are added at their start times; a clip with `maxEnd` is faded out and cut there.
// Streams in 5-second chunks, so memory stays small however long the video is.
import fs from "node:fs";
import { AppError } from "../utils/AppError.js";

export function readWavInfo(fd) {
  const head = Buffer.alloc(12);
  fs.readSync(fd, head, 0, 12, 0);
  if (head.toString("ascii", 0, 4) !== "RIFF" || head.toString("ascii", 8, 12) !== "WAVE") throw new AppError("Not a WAV file.", "BAD_WAV");
  let pos = 12;
  let fmt = null;
  const size = fs.fstatSync(fd).size;
  const ch = Buffer.alloc(8);
  while (pos + 8 <= size) {
    fs.readSync(fd, ch, 0, 8, pos);
    const id = ch.toString("ascii", 0, 4);
    let len = ch.readUInt32LE(4);
    if (id === "fmt ") {
      const f = Buffer.alloc(16);
      fs.readSync(fd, f, 0, 16, pos + 8);
      fmt = { channels: f.readUInt16LE(2), rate: f.readUInt32LE(4), bits: f.readUInt16LE(14) };
    } else if (id === "data") {
      if (!fmt) throw new AppError("WAV has no fmt chunk.", "BAD_WAV");
      if (len === 0xffffffff || pos + 8 + len > size) len = size - (pos + 8); // streamed files
      return { ...fmt, dataOffset: pos + 8, dataBytes: len };
    }
    pos += 8 + len + (len % 2);
  }
  throw new AppError("WAV has no data chunk.", "BAD_WAV");
}

const wavHeader = (frames, rate) => {
  const b = Buffer.alloc(44);
  const bytes = frames * 4;
  b.write("RIFF", 0); b.writeUInt32LE(36 + bytes, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28);
  b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(bytes, 40);
  return b;
};

function loadClip(file) {
  const fd = fs.openSync(file, "r");
  try {
    const info = readWavInfo(fd);
    if (info.channels !== 2 || info.bits !== 16) throw new AppError(`Clip must be 16-bit stereo: ${file}`, "BAD_WAV");
    const buf = Buffer.alloc(info.dataBytes);
    fs.readSync(fd, buf, 0, info.dataBytes, info.dataOffset);
    return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(info.dataBytes / 2));
  } finally {
    fs.closeSync(fd);
  }
}

/** The largest sample (0–32767) of a 16-bit stereo WAV. */
export const clipPeak = (file) => loadClip(file).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/**
 * @param {{originalWav:string, outWav:string,
 *          clips:{file:string,start:number,maxEnd?:number|null}[],
 *          mutes:{start:number,end:number,gain?:number,fade?:number}[], limitToOriginal?:boolean, onProgress?:(done:number,total:number)=>void}} p
 * @returns {{frames:number, rate:number}}
 */
export function mixTimeline({ originalWav, outWav, clips, mutes, limitToOriginal = false, onProgress = () => {} }) {
  const fd = fs.openSync(originalWav, "r");
  const out = fs.openSync(outWav, "w");
  try {
    const info = readWavInfo(fd);
    if (info.channels !== 2 || info.bits !== 16) throw new AppError("The original audio must be 16-bit stereo (the tool extracts it that way).", "BAD_WAV");
    const rate = info.rate;
    const origFrames = Math.floor(info.dataBytes / 4);
    const FADE_IN = Math.round(0.005 * rate);
    const FADE_END = Math.round(0.01 * rate);
    const FADE_CUT = Math.round(0.04 * rate);

    // v1.0.0: a "mute" may also be a DUCK: `gain` (0 = silent, the default; 0.25 = a quarter of the level) and its own `fade` in seconds (default 8 ms).
    const mu = [...mutes].map((m) => ({ a: Math.round(m.start * rate), b: Math.round(m.end * rate), gain: Math.min(1, Math.max(0, m.gain ?? 0)), fade: Math.round((m.fade ?? 0.008) * rate) })).filter((m) => m.b > m.a).sort((x, y) => x.a - y.a);
    const cl = [...clips].map((c) => ({ file: c.file, s: Math.round(c.start * rate), limit: c.maxEnd != null ? Math.round(c.maxEnd * rate) : Infinity, data: null, frames: 0 })).sort((x, y) => x.s - y.s);
    // v1.0.0: the dub is NEVER longer than the original (limitToOriginal): a clip that would run past the end is faded out and cut there
    if (limitToOriginal) for (const c of cl) c.limit = Math.min(c.limit, origFrames);
    for (const c of cl) { // length known up front → total output length
      const f = fs.openSync(c.file, "r");
      try { c.frames = Math.floor(readWavInfo(f).dataBytes / 4); } finally { fs.closeSync(f); }
      c.e = Math.min(c.s + c.frames, c.limit);
    }
    const totalFrames = limitToOriginal ? origFrames : Math.max(origFrames, ...cl.map((c) => c.e));
    fs.writeSync(out, wavHeader(totalFrames, rate));

    const CH = rate * 5;
    const inBuf = Buffer.alloc(CH * 4);
    let nextClip = 0;
    let active = [];
    let mi = 0;
    for (let f0 = 0; f0 < totalFrames; f0 += CH) {
      const n = Math.min(CH, totalFrames - f0);
      const f1 = f0 + n;
      const mix = new Float32Array(n * 2);
      const avail = Math.max(0, Math.min(n, origFrames - f0));
      if (avail > 0) {
        fs.readSync(fd, inBuf, 0, avail * 4, info.dataOffset + f0 * 4);
        const src = new Int16Array(inBuf.buffer, inBuf.byteOffset, avail * 2);
        for (let i = 0; i < avail * 2; i++) mix[i] = src[i];
      }
      // mute the replaced English (fade inside the span)
      while (mi < mu.length && mu[mi].b <= f0) mi++;
      for (let k = mi; k < mu.length && mu[k].a < f1; k++) {
        const { a, b, gain } = mu[k];
        const fade = Math.min(mu[k].fade, Math.floor((b - a) / 2));
        for (let f = Math.max(a, f0); f < Math.min(b, f1); f++) {
          const r = f - a < fade ? (f - a) / fade : b - f <= fade ? (b - f) / fade : 1; // 0 at the edges of the span → 1 in the middle
          const g = 1 - r * (1 - gain);
          mix[(f - f0) * 2] *= g;
          mix[(f - f0) * 2 + 1] *= g;
        }
      }
      // add Urdu clips
      while (nextClip < cl.length && cl[nextClip].s < f1) active.push(cl[nextClip++]);
      active = active.filter((c) => c.e > f0);
      for (const c of active) {
        if (!c.data) c.data = loadClip(c.file);
        const cut = c.limit < c.s + c.frames;
        const fadeOut = cut ? FADE_CUT : FADE_END;
        for (let f = Math.max(c.s, f0); f < Math.min(c.e, f1); f++) {
          const i = f - c.s;
          let g = 1;
          if (i < FADE_IN) g = i / FADE_IN;
          if (c.e - f <= fadeOut) g = Math.min(g, (c.e - f) / fadeOut);
          mix[(f - f0) * 2] += c.data[i * 2] * g;
          mix[(f - f0) * 2 + 1] += c.data[i * 2 + 1] * g;
        }
        if (c.e <= f1) c.data = null;
      }
      const o = new Int16Array(n * 2);
      for (let i = 0; i < n * 2; i++) o[i] = mix[i] > 32767 ? 32767 : mix[i] < -32768 ? -32768 : Math.round(mix[i]);
      fs.writeSync(out, Buffer.from(o.buffer, o.byteOffset, o.byteLength));
      onProgress(Math.min(f1, totalFrames), totalFrames);
    }
    return { frames: totalFrames, rate };
  } finally {
    fs.closeSync(fd);
    fs.closeSync(out);
  }
}
