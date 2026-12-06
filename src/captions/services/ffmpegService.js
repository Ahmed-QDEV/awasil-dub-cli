import fs from "node:fs/promises";
import path from "node:path";

/** Escapes a path to be put inside single quotation marks in an ffmpeg filter string (including Windows C:\) */
export function escapeFilterPath(p) {
  if (p.includes("'")) throw new Error(`path contains an apostrophe, unsupported by ffmpeg filters: ${p}`);
  return p.replace(/\\/g, "/").replace(/:/g, "\\:");
}

/**
 * The ass filter with fontsdir. We run ffmpeg with cwd = the folder of the ASS file and refer to the file by its name only,
 * so that no Windows paths and no spaces/symbols appear in the file name itself.
 */
export function buildAssFilter({ assName, fontsDir, cwd }) {
  let f = `ass=filename='${escapeFilterPath(assName)}'`;
  if (fontsDir) {
    let dir = path.relative(cwd, fontsDir);
    if (!dir || path.isAbsolute(dir) || /^[A-Za-z]:/.test(dir)) dir = fontsDir; // a different drive on Windows
    f += `:fontsdir='${escapeFilterPath(dir || ".")}'`;
  }
  return f;
}

export async function probeVideo(videoPath, { run, ffprobe = "ffprobe" }) {
  const { stdout } = await run(ffprobe, [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "stream=width,height:format=duration",
    "-of", "json",
    videoPath,
  ]);
  const data = JSON.parse(stdout);
  const stream = data.streams?.[0];
  const duration = parseFloat(data.format?.duration);
  if (!stream || !Number.isFinite(duration)) throw new Error("could not read video information (no video stream?)");
  return { duration, width: stream.width, height: stream.height };
}

const even = (n) => n - (n % 2);

/** The dimensions of the output video (and therefore the PlayRes of the ASS file) */
export function outputDims(src, frame) {
  if (frame === "vertical") return { width: 1080, height: 1920 };
  return { width: even(src.width), height: even(src.height) };
}

export function buildVideoFilter({ frame, src, assFilter }) {
  const chain = [];
  if (frame === "vertical") {
    // smart crop: enlarge to cover the frame, then crop from the center (faster than any face detection)
    chain.push("scale=1080:1920:force_original_aspect_ratio=increase", "crop=1080:1920");
  } else if (src.width % 2 || src.height % 2) {
    chain.push(`scale=${even(src.width)}:${even(src.height)}`);
  }
  chain.push(assFilter);
  return chain.join(",");
}

export function buildRenderArgs({ input, output, filter, start, end, quality = "high" }) {
  const args = ["-y"];
  if (start !== undefined) args.push("-ss", String(start));
  args.push("-i", input);
  if (end !== undefined) args.push("-t", String(end - (start ?? 0)));
  args.push(
    "-vf", filter,
    "-c:v", "libx264",
    "-preset", quality === "fast" ? "veryfast" : "medium",
    "-crf", quality === "fast" ? "24" : "20",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "128k",
    "-movflags", "+faststart",
    "-progress", "pipe:1",
    "-nostats",
    output
  );
  return args;
}

/** Cuts (optionally), burns the captions in and saves the video. onProgress(secondsDone) */
export async function renderVideo(
  { input, output, assPath, fontsDir, src, frame, start, end, quality, onProgress },
  { run, ffmpeg = "ffmpeg", dryRun = false }
) {
  await fs.mkdir(path.dirname(output), { recursive: true });
  if (dryRun) {
    await fs.writeFile(output, "MOCK VIDEO OUTPUT");
    return output;
  }
  const cwd = path.dirname(assPath);
  const assFilter = buildAssFilter({ assName: path.basename(assPath), fontsDir, cwd });
  const filter = buildVideoFilter({ frame, src, assFilter });
  const args = buildRenderArgs({ input, output, filter, start, end, quality });
  await run(ffmpeg, args, {
    cwd,
    onStdoutLine: (line) => {
      const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
      if (m && onProgress) onProgress(Number(m[1]) / 1e6);
    },
  });
  return output;
}

/** A single preview image with the captions at a given time */
export async function renderPreviewFrame(
  { input, output, assPath, fontsDir, src, frame, at },
  { run, ffmpeg = "ffmpeg", dryRun = false }
) {
  await fs.mkdir(path.dirname(output), { recursive: true });
  if (dryRun) {
    await fs.writeFile(output, "MOCK PREVIEW");
    return output;
  }
  const cwd = path.dirname(assPath);
  const assFilter = buildAssFilter({ assName: path.basename(assPath), fontsDir, cwd });
  const filter = buildVideoFilter({ frame, src, assFilter });
  await run(
    ffmpeg,
    // Batch 2: -copyts keeps the original time after seeking; otherwise the time returns to zero and does not match the ASS timing.
    ["-y", "-ss", String(Math.max(0, at)), "-copyts", "-i", input, "-vf", filter, "-frames:v", "1", output],
    { cwd }
  );
  return output;
}
