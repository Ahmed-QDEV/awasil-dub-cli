// video.js — the dubbed audio back onto the original video.
import { run, ffmpeg } from "../utils/ffmpeg.js";
import config from "../config.js";

/** @returns {{hasVideo:boolean, width?:number, height?:number, fps?:string, duration?:number}} */
export async function probeVideo(file) {
  const r = await run(config.audio.ffprobeBin, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate,codec_name,pix_fmt,color_space,color_primaries,color_transfer,color_range:format=duration", "-of", "json", file]);
  try {
    const j = JSON.parse(r.stdout);
    const v = j.streams?.[0];
    if (!v || !v.width) return { hasVideo: false };
    // a cover-art "video" stream of an mp3 has no real frame rate
    const rate = v.avg_frame_rate && v.avg_frame_rate !== "0/0" ? v.avg_frame_rate : v.r_frame_rate;
    if (!rate || rate === "0/0") return { hasVideo: false };
    return { hasVideo: true, width: v.width, height: v.height, fps: rate, codec: v.codec_name, pixFmt: v.pix_fmt, colorSpace: v.color_space, colorPrimaries: v.color_primaries, colorTransfer: v.color_transfer, colorRange: v.color_range, duration: parseFloat(j.format?.duration) || undefined };
  } catch {
    return { hasVideo: false };
  }
}

const known = (x) => x && x !== "unknown" && x !== "unspecified";

/**
 * ffmpeg output options that keep the SOURCE picture's colour labels (matrix, primaries, transfer, range) on a re-encoded file, so a player shows the same
 * colours as in the original. Only labels the source really has are passed (nothing is guessed). Pure.
 */
export function colorArgs(video = {}) {
  return [
    ...(known(video.colorSpace) ? ["-colorspace", video.colorSpace] : []),
    ...(known(video.colorPrimaries) ? ["-color_primaries", video.colorPrimaries] : []),
    ...(known(video.colorTransfer) ? ["-color_trc", video.colorTransfer] : []),
    ...(known(video.colorRange) ? ["-color_range", video.colorRange] : []),
  ];
}

/** A short warning when the picture is something Wav2Lip's 8-bit SDR path cannot keep exactly (HDR or more than 8 bits), else "". Pure. */
export function colorWarning(video = {}) {
  const hdr = /smpte2084|arib-std-b67/.test(video.colorTransfer || "");
  const deep = /10|12|16/.test(String(video.pixFmt || "").replace(/^yuv\d+p/, ""));
  return hdr || deep ? "This video is HDR / more than 8 bits per colour. The lip-sync clips are 8-bit, so their colours can differ from the rest of the picture. For the closest match, make an 8-bit SDR copy of the video first." : "";
}

/**
 * Original video + dubbed audio. The picture is copied untouched (no re-encode) when the container allows it,
 * otherwise re-encoded with high quality. The video's own audio is replaced by the dubbed mix.
 */
export async function muxDub({ video, audio, outPath }) {
  const base = ["-i", video, "-i", audio, "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart"];
  try {
    await ffmpeg([...base, "-c:v", "copy", outPath]);
    return { reencoded: false };
  } catch {
    await ffmpeg([...base, "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", outPath]);
    return { reencoded: true };
  }
}
