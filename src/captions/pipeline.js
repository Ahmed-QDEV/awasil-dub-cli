// The link between the services: transcript → (translation / review) → caption building → export.
// The wizard calls these functions; the tests call them directly with fake deps.
import fs from "node:fs/promises";
import path from "node:path";
import { segmentWords, cuesInRange } from "./transcript.js";
import { formatSrt } from "./utils/srt.js";
import { slugify } from "./utils/helpers.js";
import { NO_SPACE_LANGS } from "./languages.js";
import { buildAss } from "./render/assBuilder.js";
import { measureWords, estimateWidth, ESTIMATED_INK } from "./render/measure.js";
import { renderVideo, renderPreviewFrame, outputDims, probeVideo } from "./services/ffmpegService.js";
import {
  transcribeVideo,
  transcriptCacheKey,
  readTranscriptCache,
  writeTranscriptCache,
} from "./services/whisperService.js";
import { loadThemes } from "./services/themeService.js";
import { scanFonts, resolveFontsDir } from "./services/fontService.js";
import { buildEntries, findEntry, entryToTheme, resolveEntryFonts } from "./services/fontEntries.js";

export async function loadAssets(settings) {
  const fontsDir = resolveFontsDir(settings);
  const { fonts, warnings: fontWarnings } = await scanFonts(fontsDir);
  const { themes, warnings: themeWarnings } = await loadThemes(settings.themesDir ? path.resolve(settings.themesDir) : undefined);
  if (!themes.length) throw new Error("no valid caption themes found in the themes folder");
  // Batch 4: font entries (locked defaults + the ones the user added) — the source of every appearance setting.
  const { entries, warnings: presetWarnings } = await buildEntries({ fonts, dir: fontsDir });
  return { fonts, fontWarnings: [...fontWarnings, ...presetWarnings], themes, themeWarnings, fontsDir, entries };
}

export async function probe(videoPath, settings, deps) {
  if (deps.dryRun) return { duration: 600, width: 1920, height: 1080 };
  return probeVideo(videoPath, { run: deps.run, ffprobe: settings.ffprobe });
}

/**
 * Step 1: transcribe the audio. Uses a cache when an earlier transcript exists for the same video/language/model.
 * @returns {{words, cues, cached:boolean, key:string}}
 */
export async function prepareTranscript({ videoPath, language, settings, workDir, deps, useCache = true }) {
  const key = deps.dryRun ? "dry" : await transcriptCacheKey(videoPath, { language, model: settings.whisper.model });
  if (useCache && !deps.dryRun) {
    const hit = await readTranscriptCache(workDir, key);
    if (hit) return { words: hit.words, cues: segmentWords(hit.words), cached: true, key, language: hit.language ?? language };
  }
  const { words, detectedLanguage } = await transcribeVideo(
    {
      videoPath,
      workDir,
      language,
      model: settings.whisper.model,
      device: settings.whisper.device,
      command: settings.whisper.command,
    },
    { run: deps.run, dryRun: deps.dryRun }
  );
  // Batch 2: when "auto" is chosen we save the language Whisper detected, so that the translation uses it.
  const resolved = language === "auto" ? detectedLanguage ?? "auto" : language;
  if (!deps.dryRun) await writeTranscriptCache(workDir, key, { words, language: resolved });
  return { words, cues: segmentWords(words), cached: false, key, language: resolved };
}

async function loadReshaper() {
  try {
    const mod = await import("arabic-reshaper");
    const fn = typeof mod.default === "function" ? mod.default : mod.default?.reshape ?? mod.reshape;
    return typeof fn === "function" ? fn : null;
  } catch {
    return null;
  }
}

/**
 * Builds the ASS file for the lines and saves it. Measures the word widths and the ink extent through libass; if the measuring fails
 * it falls back to an estimate. warnings are codes translated in the interface: estimate / shaping / fontMissing /
 * profileCaptionMissing / profileQuranMissing.
 */
export async function createAssFile({ cues, design, assets, dims, workDir, assName, lang, settings, deps, onProgress }) {
  // The whole appearance comes from the chosen font entry (design.font = the entry id), not from direct settings.
  const found = findEntry(assets.entries, design.font);
  const entry = found ?? assets.entries[0];
  const theme = entryToTheme(entry);
  const fonts = resolveEntryFonts(entry, assets.fonts);
  const warnings = [...fonts.warnings];
  if (!found) warnings.push("fontMissing");

  let transformWord = (w) => w;
  if (design.manualArabicShaping) {
    const reshape = await loadReshaper();
    if (reshape) transformWord = (w) => reshape(w);
    else warnings.push("shaping");
  }

  // Batch 3: verses use a different font, so their words are measured with their own font (the two fonts may differ in width and height).
  const shownByKind = { caption: new Set(), quran: new Set() };
  for (const c of cues) for (const w of c.words) shownByKind[c.quran ? "quran" : "caption"].add(transformWord(w.word));

  const measured = { caption: { widths: new Map(), ink: null }, quran: { widths: new Map(), ink: null } };
  let estimated = deps.dryRun;
  if (!deps.dryRun) {
    for (const kind of ["caption", "quran"]) {
      if (!shownByKind[kind].size) continue;
      try {
        measured[kind] = await measureWords({
          words: [...shownByKind[kind]],
          fontName: fonts[kind].name,
          fontsDir: assets.fontsDir,
          workDir,
          run: deps.run,
          ffmpeg: settings.ffmpeg,
          onProgress,
        });
      } catch {
        estimated = true;
      }
    }
  }
  if (estimated) warnings.push("estimate");
  const widthOf = (w, kind = "caption") => measured[kind].widths.get(w) ?? estimateWidth(w);
  const inkOf = (kind = "caption") => measured[kind].ink ?? ESTIMATED_INK;

  const text = buildAss({
    cues,
    styleId: design.style,
    theme,
    fonts,
    width: dims.width,
    height: dims.height,
    widthOf,
    inkOf,
    options: {
      size: entry.appearance.size / 100,
      position: entry.appearance.position,
      maxWordsPerLine: entry.appearance.maxWordsPerLine,
      safeMargin: design.safeMargin ?? 0.2,
      noSpace: NO_SPACE_LANGS.has(lang),
      transformWord,
    },
  });
  await fs.mkdir(workDir, { recursive: true });
  const assPath = path.join(workDir, assName);
  await fs.writeFile(assPath, text, "utf8");
  return { assPath, warnings };
}

/** A single preview image in the current style. Returns {path, warnings}. */
export async function makePreview({ videoPath, src, cues, design, assets, workDir, outPath, lang, settings, deps }) {
  const dims = outputDims(src, design.frame);
  // lines with many words give a clearer preview: we take the first line of average length
  const cue = cues.find((c) => c.words.length >= 4) ?? cues[0];
  const mid = cue.words[Math.min(cue.words.length - 1, 1)];
  const at = (mid.start + mid.end) / 2;
  const { assPath, warnings } = await createAssFile({
    cues: [cue],
    design,
    assets,
    dims,
    workDir,
    assName: "preview.ass",
    lang,
    settings,
    deps,
  });
  await renderPreviewFrame(
    { input: videoPath, output: outPath, assPath, fontsDir: assets.fontsDir, src, frame: design.frame, at },
    { run: deps.run, ffmpeg: settings.ffmpeg, dryRun: deps.dryRun }
  );
  return { path: outPath, warnings };
}

async function uniquePath(p) {
  const ext = path.extname(p);
  const base = p.slice(0, p.length - ext.length);
  let candidate = p;
  for (let i = 2; ; i++) {
    try {
      await fs.access(candidate);
      candidate = `${base}_${i}${ext}`;
    } catch {
      return candidate;
    }
  }
}

/**
 * Step 4: export.
 * mode "full": the whole video with captions. mode "clips": several clips (clips = [{title,start_time,end_time}]).
 * @returns {{results: Array<{path:string,title?:string,srtPath?:string}>, warnings: string[]}}
 */
export async function exportVideos({
  videoPath, src, cues, lang, design, assets, workDir, outDir, baseName, mode, clips = [],
  quality, saveSrt, settings, deps, onProgress, onItem,
}) {
  await fs.mkdir(outDir, { recursive: true });
  const dims = outputDims(src, design.frame);
  const results = [];
  const warnings = new Set();
  const renderDeps = { run: deps.run, ffmpeg: settings.ffmpeg, dryRun: deps.dryRun };

  if (mode === "clips") {
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const clipCues = cuesInRange(cues, clip.start_time, clip.end_time);
      if (!clipCues.length) continue;
      if (onItem) onItem(i + 1, clips.length, clip);
      const made = await createAssFile({
        cues: clipCues, design, assets, dims, workDir, assName: `clip_${i + 1}.ass`, lang, settings, deps,
      });
      made.warnings.forEach((w) => warnings.add(w));
      const assPath = made.assPath;
      const out = await uniquePath(path.join(outDir, `${baseName}_${slugify(clip.title, i)}.mp4`));
      await renderVideo(
        {
          input: videoPath, output: out, assPath, fontsDir: assets.fontsDir, src, frame: design.frame,
          start: clip.start_time, end: clip.end_time, quality,
          onProgress: (s) => onProgress && onProgress(s, clip.end_time - clip.start_time),
        },
        renderDeps
      );
      let srtPath;
      if (saveSrt) {
        srtPath = out.replace(/\.mp4$/, `.${lang}.srt`);
        await fs.writeFile(srtPath, formatSrt(clipCues), "utf8");
      }
      results.push({ path: out, title: clip.title, srtPath });
    }
    return { results, warnings: [...warnings] };
  }

  if (onItem) onItem(1, 1, null);
  const made = await createAssFile({
    cues, design, assets, dims, workDir, assName: "captions.ass", lang, settings, deps,
  });
  made.warnings.forEach((w) => warnings.add(w));
  const assPath = made.assPath;
  const out = await uniquePath(path.join(outDir, `${baseName}.mp4`));
  await renderVideo(
    {
      input: videoPath, output: out, assPath, fontsDir: assets.fontsDir, src, frame: design.frame, quality,
      onProgress: (s) => onProgress && onProgress(s, src.duration),
    },
    renderDeps
  );
  let srtPath;
  if (saveSrt) {
    srtPath = out.replace(/\.mp4$/, `.${lang}.srt`);
    await fs.writeFile(srtPath, formatSrt(cues), "utf8");
  }
  results.push({ path: out, srtPath });
  return { results, warnings: [...warnings] };
}
