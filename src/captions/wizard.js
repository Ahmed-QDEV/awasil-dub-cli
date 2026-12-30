// STEP 4 of Awasil Dub CLI — "Video editing" (the Awasil Captions tool, merged in v0.15.0). From the video to the captioned video in two screens (v1.7.0):
//   1) Choose the video   2) Check and start (preview, text, look and short clips are reached from there). Lip-sync is the first entry of this menu.
// All input/output goes through `io` (injectable) and every external program through `deps`, so the whole flow runs in tests without a terminal.
// hooks (all optional): listDubbed() → videos made by steps 1–3 · ownUrdu(jobId) → the tool's own text of one · lipSync({}) → the lip-sync flow of the main tool.
import { exportDone } from "../pipeline/finalLine.js";
import { TARGET } from "../pipeline/languages.js";
import { stepReport } from "../pipeline/summary.js";
import fs from "node:fs/promises";
import path from "node:path";
import { makeT } from "./i18n.js";
import { LANGUAGES, languageLabel, spokenLanguageLabel } from "./languages.js";
import { STYLES, STYLE_IDS } from "./render/styles.js";
import {
  PROVIDERS, providerReady, providerNeedsKey, createLlmClient, createMockClient, AiError, selectClips,
} from "./services/llmService.js";
import { translateCues } from "./services/translateService.js";
import { FONT_PROFILES, PROFILE_PREFIX, resolveProfile } from "./services/fontService.js";
import {
  PresetError, POSITION_VALUES, DEFAULT_BOX, normalizeHex, checkNewName, createPreset, updatePreset, deletePreset, findEntry,
} from "./services/fontEntries.js";
import { PROJECT_ROOT } from "../config.js";
import { loadAssets, probe, prepareTranscript, makePreview, exportVideos } from "./pipeline.js";
import { reconcileCues, replaceInCues, setCueText, setQuranFlag } from "./transcript.js";
import { formatSrt, parseSrt } from "./utils/srt.js";
import { cleanPath, baseNameNoExt, formatClock } from "./utils/helpers.js";
import { maskKey } from "./settings.js";
import { timedOp as timedOperation } from "../utils/opClock.js";

const TOTAL_STEPS = 2;

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function parsePositiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

export async function runWizard({ io, settingsStore, deps, presetVideo, hooks = {} }) {
  const settings = await settingsStore.load();
  const t = makeT();
  const save = () => settingsStore.save(settings);
  const root = deps.root ?? PROJECT_ROOT; // output and work folders are relative to the tool's folder
  const WORK_DIR = path.join(root, "Captions", "operations"); // temp files (transcripts, .ass, edit files): never mixed with the videos
  const print = (s = "") => io.print(s);
  // v1.2.0: every operation ends with ONE line holding its start and end times ("🕐 The transcription — started 14:05:09 · ended 14:08:21 (took 3m 12s)"); deps.clock lets a test fix the time
  const timedOp = (key, fn) => timedOperation(t(key), fn, { print: (l) => print(`🕐 ${l}`), clock: deps.clock });
  const retryDelay = deps.retryDelayMs ?? 800;

  const header = (n) => (io.title ?? print)(t("step.header", { n, total: TOTAL_STEPS, title: t(`step.${n}.title`) }));

  const printWarnings = (codes) => [...new Set(codes)].forEach((c) => print(t(`warn.${c}`)));

  const trackLabel = (p, which) =>
    which === "translation" ? t("track.translation", { lang: languageLabel(p.tracks.translation.lang) })
      : t("track.original", { lang: languageLabel(p.tracks.original.lang) });

  // ───────────── AI: makes sure there is a key (asks for it and stores it in the tool's shared key store) ─────────────
  async function storeKey() {
    const key = (await (io.secret ?? io.ask)(t("ai.askKey"))).trim();
    if (!key) return false;
    settings.providers[settings.provider].apiKey = key;
    try {
      await save();
      return true;
    } catch (e) {
      settings.providers[settings.provider].apiKey = ""; // a refused key (e.g. an OpenAI key) must not stay in memory
      print(t("err.generic", { msg: e.message }));
      return false;
    }
  }

  async function getClient() {
    if (deps.dryRun) return createMockClient();
    if (!providerReady(settings)) {
      print(t("ai.needKey", { provider: settings.provider }));
      if (!(await storeKey())) return null;
    }
    return createLlmClient(settings, { fetchImpl: deps.fetch });
  }

  // ───────────── Part 1 ─────────────
  /** A video made by steps 1–3 of this tool (if there are any), or any file. Returns {path, base?, jobId?} or null. */
  async function pickVideo(p) {
    let candidate = p.presetVideo;
    p.presetVideo = undefined;
    if (candidate === undefined && hooks.listDubbed) {
      const dubbed = await hooks.listDubbed();
      if (dubbed.length) {
        const pick = await io.choose(t("s1.askSource"), [
          ...dubbed.map((d, i) => ({ value: `dub:${i}`, label: d.label })),
          { value: "file", label: t("s1.otherFile") },
          { value: "cancel", label: t("nav.cancel") },
        ], "dub:0");
        if (pick === "cancel") return null;
        if (pick !== "file") return dubbed[Number(pick.slice(4))];
      }
    }
    for (;;) {
      const raw = candidate ?? (await io.ask(t("s1.askVideo")));
      candidate = undefined;
      const clean = cleanPath(raw);
      if (!clean) return null;
      if (await exists(clean)) return { path: path.resolve(clean) };
      print(t("s1.notFound", { path: clean }));
    }
  }

  /** The language spoken in the video; `withCancel` adds a way out. null = cancelled. */
  async function askSpoken(def, withCancel = false) {
    // the language menu shows how well Whisper hears each language
    const lang = await io.choose(
      t("s1.askLang"),
      [{ value: "auto", label: t("lang.auto") }, ...LANGUAGES.map((l) => ({ value: l.code, label: spokenLanguageLabel(l.code) })), ...(withCancel ? [{ value: "__cancel", label: t("nav.cancel") }] : [])],
      def
    );
    return lang === "__cancel" ? null : lang;
  }

  /** Writes the text from the sound. An earlier transcription of the same video is reused unless `again`. @returns {Promise<boolean>} false = the person gave up */
  async function transcribe(p, language, again = false) {
    let useCache = !again;
    for (;;) {
      print(t("s1.transcribing", { model: settings.whisper.model }));
      try {
        const r = await timedOp("clock.transcription", () => prepareTranscript({ videoPath: p.video.path, language, settings, workDir: WORK_DIR, deps, useCache }));
        p.tracks = { original: { lang: r.language, cues: r.cues }, translation: null };
        p.active = "original";
        p.ownText = false;
        print(t("s1.done", { cues: r.cues.length, words: r.words.length }));
        return true;
      } catch (e) {
        print(t("err.generic", { msg: e.message }));
        if (/not found/i.test(e.message)) print(t("err.whisperHint"));
        const a = await io.choose(t("err.choice"), [
          { value: "retry", label: t("nav.retry") },
          { value: "cancel", label: t("nav.cancel") },
        ], "retry");
        if (a === "cancel") return false;
        useCache = false;
      }
    }
  }

  // v1.7.0: nothing is asked that the tool already knows. A video it dubbed has its own text, timing and language.
  async function chooseVideo(p) {
    header(1);
    const picked = await pickVideo(p);
    if (!picked) return "cancel";
    const videoPath = picked.path;
    let src;
    try {
      src = await probe(videoPath, settings, deps);
    } catch (e) {
      print(t("err.generic", { msg: e.message }));
      print(t("err.ffmpegHint"));
      return "cancel";
    }
    p.video = { path: videoPath, base: picked.base ?? baseNameNoExt(videoPath), src, jobId: picked.jobId };
    p.lang = picked.lang ?? TARGET.code;
    print(t("s1.info", { name: path.basename(videoPath), dur: formatClock(src.duration), w: src.width, h: src.height }));
    // protective warning: captions first, lip-sync after, would spoil the picture around the mouth — only for the plain dub (a lip-synced one is already past that point)
    if (hooks.lipSync && picked.jobId && /_urdu$/.test(picked.base ?? "")) print(t("s1.lipsyncAdvice"));

    const own = picked.jobId && hooks.ownUrdu ? hooks.ownUrdu(picked.jobId) : null;
    if (own?.cues.length) {
      p.tracks = { original: { lang: p.lang, cues: own.cues }, translation: null };
      p.active = "original";
      p.ownText = true;
      print(t("s1.ownDone", { cues: own.cues.length, words: own.words.length }));
      return "next";
    }
    const language = picked.jobId ? p.lang : await askSpoken(settings.whisper.language);
    return (await transcribe(p, language)) ? "next" : "cancel";
  }

  // ───────────── The text ─────────────
  async function doTranslate(p) {
    const orig = p.tracks.original;
    const choices = LANGUAGES.filter((l) => l.code !== orig.lang).map((l) => ({
      value: l.code,
      label: languageLabel(l.code),
    }));
    const target = await io.choose(
      t("s2.askTarget"),
      [...choices, { value: "__cancel", label: t("nav.cancel") }],
      orig.lang === "en" ? "ar" : "en"
    );
    if (target === "__cancel") return;
    const context = await io.ask(t("s2.askContext"), "");

    for (;;) {
      const client = await getClient();
      if (!client) return;
      print(t("s2.translating", { provider: client.provider, model: client.model }));
      try {
        const cues = await timedOp("clock.translation", () => translateCues({
          cues: orig.cues,
          sourceLang: orig.lang,
          targetLang: target,
          client,
          context,
          retries: settings.llmMaxRetries,
          delayMs: retryDelay,
          onProgress: (d, n) => io.progress && io.progress(t("s2.progress", { done: d, total: n })),
          onFailedAttempt: (e) => print(t("s2.attemptFailed", { n: e.attemptNumber, msg: e.message })),
        }));
        if (io.progressEnd) io.progressEnd();
        p.tracks.translation = { lang: target, cues };
        p.active = "translation";
        print(t("s2.translated", { count: cues.length }));
        return;
      } catch (e) {
        if (io.progressEnd) io.progressEnd();
        if (!(e instanceof AiError)) throw e;
        print(t("s2.translateFailed", { msg: e.message }));
        const a = await io.choose(t("err.choice"), [
          { value: "retry", label: t("nav.retry") },
          { value: "key", label: t("s2.changeKey") },
          { value: "cancel", label: t("nav.cancel") },
        ], "retry");
        if (a === "cancel") return;
        if (a === "key") await storeKey();
      }
    }
  }

  async function importTranslation(p) {
    const raw = cleanPath(await io.ask(t("s2.askSrt")));
    if (!raw) return;
    if (!(await exists(raw))) return print(t("s1.notFound", { path: raw }));
    const parsed = parseSrt(await fs.readFile(raw, "utf8"));
    if (!parsed.length) return print(t("s2.srtEmpty"));
    const lang = await io.choose(
      t("s2.askSrtLang"),
      LANGUAGES.map((l) => ({ value: l.code, label: languageLabel(l.code) })),
      "en"
    );
    p.tracks.translation = { lang, cues: reconcileCues([], parsed) };
    p.active = "translation";
    print(t("s2.imported", { count: p.tracks.translation.cues.length }));
  }

  async function editViaFile(p) {
    const track = p.tracks[p.active];
    await fs.mkdir(WORK_DIR, { recursive: true });
    const file = path.join(WORK_DIR, `${p.video.base}.${track.lang}.edit.srt`);
    await fs.writeFile(file, formatSrt(track.cues), "utf8");
    print(t("s2.fileWritten", { path: file }));
    await io.wait(t("s2.fileWait"));
    let parsed;
    try {
      parsed = parseSrt(await fs.readFile(file, "utf8"));
    } catch (e) {
      return print(t("err.generic", { msg: e.message }));
    }
    if (!parsed.length) return print(t("s2.srtEmpty"));
    track.cues = reconcileCues(track.cues, parsed);
    print(t("s2.fileLoaded", { count: track.cues.length }));
  }

  async function editLine(p) {
    const track = p.tracks[p.active];
    const n = parsePositiveInt(await io.ask(t("s2.askLine", { max: track.cues.length })), 0);
    if (n < 1 || n > track.cues.length) return print(t("s2.badLine"));
    const cue = track.cues[n - 1];
    print(`  ${n}  ${cue.text}`);
    const text = await io.ask(t("s2.askNewText"), "");
    if (!text.trim()) return;
    track.cues[n - 1] = setCueText(cue, text);
    print(t("s2.lineSaved"));
  }

  async function viewLines(p) {
    const track = p.tracks[p.active];
    const from = parsePositiveInt(await io.ask(t("s2.askFrom"), "1"), 1);
    const slice = track.cues.slice(from - 1, from - 1 + 25);
    slice.forEach((c, i) => print(`  ${String(from + i).padStart(3)}  ${formatClock(c.start)}  ${c.quran ? "[verse] " : ""}${c.text}`));
    if (from - 1 + 25 < track.cues.length) print(t("s2.more", { next: from + 25 }));
  }

  /** Everything about the words: correct, translate, mark verses, listen again. */
  async function textMenu(p) {
    for (;;) {
      const track = p.tracks[p.active];
      const hasTr = Boolean(p.tracks.translation);
      print(t("s2.current", { track: trackLabel(p, p.active), count: track.cues.length }));
      const options = [
        { value: "view", label: t("s2.view") },
        { value: "editLine", label: t("s2.editLine") },
        { value: "editFile", label: t("s2.editFile") },
        { value: "replace", label: t("s2.replace") },
        { value: "translate", label: t(hasTr ? "s2.retranslate" : "s2.translate") },
        { value: "import", label: t("s2.importSrt") },
        { value: "quran", label: t("s2.quran") },
      ];
      if (hasTr) {
        const to = p.active === "original" ? "translation" : "original";
        options.push({ value: "switch", label: t("s2.switch", { to: trackLabel(p, to) }) });
      }
      options.push({ value: "again", label: t(p.ownText ? "s2.listen" : "s2.listenAgain"), hint: t("s2.listenHint") }, { value: "back", label: t("nav.done") });

      const a = await io.choose(t("s2.menu"), options, "back");
      if (a === "back") return;
      if (a === "translate") await doTranslate(p);
      else if (a === "import") await importTranslation(p);
      else if (a === "view") await viewLines(p);
      else if (a === "editLine") await editLine(p);
      else if (a === "editFile") await editViaFile(p);
      else if (a === "switch") p.active = p.active === "original" ? "translation" : "original";
      else if (a === "again") {
        const language = await askSpoken(p.video.jobId ? p.lang : settings.whisper.language, true);
        if (language) await transcribe(p, language, true); // a failed attempt leaves the text as it was
      } else if (a === "quran") {
        const range = await io.ask(t("s2.askQuranRange"));
        const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(range);
        if (!m) continue;
        const from = Number(m[1]);
        const to = Number(m[2] ?? m[1]);
        const mark = await io.choose(t("s2.askQuranMark"), [
          { value: "on", label: t("s2.quranOn") },
          { value: "off", label: t("s2.quranOff") },
        ], "on");
        track.cues = setQuranFlag(track.cues, from, to, mark === "on");
        print(t("s2.quranDone"));
      } else if (a === "replace") {
        const find = await io.ask(t("s2.askFind"));
        if (!find) continue;
        const rep = await io.ask(t("s2.askReplace"), "");
        const r = replaceInCues(track.cues, find, rep);
        track.cues = r.cues;
        print(t("s2.replaced", { count: r.count }));
      }
    }
  }

  // ───────────── The look ─────────────
  // Batch 4: no direct look settings here — only the style and the frame. Size, shadow, colours… belong to the "font entry",
  // and the default entries are locked: to customise, add a new font under a new name and edit that.
  const entryName = (e) => `${e.name.en}${e.locked ? "  (locked)" : ""}`;

  const colorRows = [
    ["text", "s3.cText"], ["active", "s3.cActive"], ["outline", "s3.cOutline"], ["marker", "s3.cMarker"], ["pillText", "s3.cPill"],
  ];

  async function pickNumber(labelKey, current, min, max) {
    const raw = (await io.ask(t(labelKey), String(current))).replace(",", ".");
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min || n > max) {
      print(t("s3.badNumber", { min, max }));
      return undefined;
    }
    return n;
  }

  async function pickFontFile(p, titleKey, current, { allowProfile }) {
    const opts = [{ value: "", label: titleKey === "s3.fFont" ? t("s3.fontSystemShort") : t("s3.sameAsCaption") }];
    if (allowProfile) {
      Object.values(FONT_PROFILES).forEach((fp) => {
        const r = resolveProfile(fp.id, p.assets.fonts);
        opts.push({ value: `${PROFILE_PREFIX}${fp.id}`, label: `${fp.name.en} ${r.missing.length ? t("s3.profileMissing", { files: fp.files }) : "✔"}` });
      });
    }
    p.assets.fonts.forEach((f) => opts.push({ value: f.file, label: `${f.family} ${f.style} (${f.file})` }));
    return io.choose(t(titleKey), opts, current);
  }

  async function editFont(p) {
    const d = p.design;
    for (;;) {
      let entry = findEntry(p.assets.entries, d.font);
      if (!entry || entry.locked) return; // protected: never edited
      const a = entry.appearance;
      const menu = [
        { value: "base", label: t("s3.fFont") },
        { value: "quranFont", label: `${t("s3.fQuranFont")}: ${entry.quranFont || t("s3.sameAsCaption")}` },
        { value: "size", label: `${t("s3.size")}: ${a.size}%` },
        ...colorRows.map(([k, key]) => ({ value: `color:${k}`, label: `${t(key)}: ${a.colors[k]}` })),
        { value: "outlineWidth", label: `${t("s3.fOutlineW")}: ${a.outlineWidth}` },
        { value: "shadow", label: `${t("s3.fShadow")}: ${a.shadow}` },
        { value: "box", label: `${t("s3.fBox")}: ${a.box ? `${a.box.color} ${Math.round(a.box.opacity * 100)}%` : t("s3.off")}` },
        { value: "lhCaption", label: `${t("s3.fLhCaption")}: ${a.lineHeight.caption}` },
        { value: "lhQuran", label: `${t("s3.fLhQuran")}: ${a.lineHeight.quran}` },
        { value: "position", label: `${t("s3.position")}: ${t(`pos.${a.position}`)}` },
        { value: "words", label: `${t("s3.words")}: ${a.maxWordsPerLine}` },
        { value: "delete", label: t("s3.fDelete") },
        { value: "done", label: t("s3.fDone") },
      ];
      const choice = await io.choose(t("s3.editTitle", { name: entry.name.en }), menu, "done");
      if (choice === "done") return;
      try {
        let changes;
        if (choice === "delete") {
          if (await io.confirm(t("s3.fDeleteConfirm", { name: entry.name.en }), false)) {
            await deletePreset({ dir: p.assets.fontsDir, entry });
            d.font = "system";
            p.assets = await loadAssets(settings);
            print(t("s3.fDeleted"));
            return;
          }
          continue;
        } else if (choice === "base") changes = { font: await pickFontFile(p, "s3.fFont", entry.font, { allowProfile: true }) };
        else if (choice === "quranFont") changes = { quranFont: await pickFontFile(p, "s3.fQuranFont", entry.quranFont, { allowProfile: false }) };
        else if (choice === "size") {
          const n = await pickNumber("s3.askSize", a.size, 2, 15);
          if (n === undefined) continue;
          changes = { appearance: { size: n } };
        } else if (choice.startsWith("color:")) {
          const k = choice.slice(6);
          const hex = normalizeHex(await io.ask(t("s3.askColor"), a.colors[k]));
          if (!hex) {
            print(t("s3.badColor"));
            continue;
          }
          changes = { appearance: { colors: { [k]: hex } } };
        } else if (choice === "outlineWidth" || choice === "shadow") {
          const n = await pickNumber(choice === "shadow" ? "s3.askShadow" : "s3.askOutlineW", a[choice], 0, choice === "shadow" ? 10 : 20);
          if (n === undefined) continue;
          changes = { appearance: { [choice]: n } };
        } else if (choice === "box") {
          const on = await io.confirm(t("s3.askBoxOn"), Boolean(a.box));
          if (!on) changes = { appearance: { box: null } };
          else {
            const hex = normalizeHex(await io.ask(t("s3.askColor"), a.box?.color ?? DEFAULT_BOX.color));
            const op = await pickNumber("s3.askBoxOpacity", a.box?.opacity ?? DEFAULT_BOX.opacity, 0, 1);
            if (!hex || op === undefined) {
              print(t("s3.badColor"));
              continue;
            }
            changes = { appearance: { box: { ...DEFAULT_BOX, ...(a.box ?? {}), color: hex, opacity: op } } };
          }
        } else if (choice === "lhCaption" || choice === "lhQuran") {
          const k = choice === "lhCaption" ? "caption" : "quran";
          const n = await pickNumber("s3.askLineHeight", a.lineHeight[k], 0.8, 3);
          if (n === undefined) continue;
          changes = { appearance: { lineHeight: { [k]: n } } };
        } else if (choice === "position") {
          changes = { appearance: { position: await io.choose(t("s3.position"), POSITION_VALUES.map((v) => ({ value: v, label: t(`pos.${v}`) })), a.position) } };
        } else if (choice === "words") {
          const n = await pickNumber("s3.askWords", a.maxWordsPerLine, 1, 10);
          if (n === undefined) continue;
          changes = { appearance: { maxWordsPerLine: n } };
        }
        entry = await updatePreset({ dir: p.assets.fontsDir, entry, changes });
        p.assets = await loadAssets(settings);
      } catch (e) {
        if (!(e instanceof PresetError)) throw e;
        print(t("err.generic", { msg: e.message }));
      }
    }
  }

  async function addFont(p) {
    const d = p.design;
    let name;
    for (;;) {
      name = (await io.ask(t("s3.askNewName"), "")).trim();
      if (!name) return;
      const err = checkNewName(name, p.assets.entries);
      if (!err) break;
      print(t(`s3.nameErr.${err}`));
    }
    const base = await io.choose(
      t("s3.askBase"),
      p.assets.entries.map((e) => ({ value: e.id, label: entryName(e) })),
      d.font
    );
    const baseEntry = findEntry(p.assets.entries, base);
    const seed = await io.choose(t("s3.askSeed"), [
      { value: "__keep", label: t("s3.seedKeep") },
      ...p.assets.themes.map((th) => ({ value: th.id, label: th.name.en })),
    ], "__keep");
    try {
      const entry = await createPreset({
        dir: p.assets.fontsDir,
        name,
        base: baseEntry,
        seedColors: seed === "__keep" ? undefined : p.assets.themes.find((th) => th.id === seed),
        entries: p.assets.entries,
      });
      p.assets = await loadAssets(settings);
      d.font = entry.id;
      print(t("s3.fontAdded", { name }));
      await editFont(p);
    } catch (e) {
      if (!(e instanceof PresetError)) throw e;
      print(t("err.generic", { msg: e.message }));
    }
  }

  const currentEntry = (p) => {
    const entry = findEntry(p.assets.entries, p.design.font) ?? p.assets.entries[0];
    p.design.font = entry.id;
    return entry;
  };

  async function saveLook(p) {
    settings.captions = { ...settings.captions, style: p.design.style, font: p.design.font, frame: p.design.frame };
    await save();
  }

  async function preview(p) {
    print(t("s3.previewing"));
    try {
      const prev = await makePreview({
        videoPath: p.video.path,
        src: p.video.src,
        cues: p.tracks[p.active].cues,
        design: p.design,
        assets: p.assets,
        workDir: WORK_DIR,
        outPath: path.resolve(root, settings.export.outputDir, "preview.png"),
        lang: p.tracks[p.active].lang,
        settings,
        deps,
      });
      print(t("s3.previewSaved", { path: prev.path }));
      io.image?.(prev.path, t("s3.previewLabel")); // the web page shows the picture itself
      printWarnings(prev.warnings);
    } catch (e) {
      print(t("err.generic", { msg: e.message }));
    }
  }

  /** The default fonts are locked: for them "advanced" goes straight to making a new one. */
  async function advancedLook(p) {
    const entry = currentEntry(p);
    if (entry.locked) {
      print(t("s3.lockedNote"));
      return addFont(p);
    }
    const a = await io.choose(t("s3.advanced"), [
      { value: "editFont", label: t("s3.editFont", { name: entry.name.en }) },
      { value: "addFont", label: t("s3.addFont") },
      { value: "back", label: t("nav.back") },
    ], "editFont");
    if (a === "editFont") await editFont(p);
    else if (a === "addFont") await addFont(p);
  }

  async function lookMenu(p) {
    for (;;) {
      const entry = currentEntry(p);
      const d = p.design;
      const choice = await io.choose(t("s3.menu"), [
        { value: "style", label: `${t("s3.style")}: ${STYLES[d.style].name.en}` },
        { value: "font", label: `${t("s3.font")}: ${entry.name.en}` },
        { value: "frame", label: `${t("s3.frame")}: ${t(`frame.short.${d.frame}`)}` },
        { value: "preview", label: t("s3.preview") },
        { value: "advanced", label: t("s3.advanced"), hint: t("s3.advancedHint") },
        { value: "back", label: t("nav.done") },
      ], "back");
      if (choice === "back") return saveLook(p);
      if (choice === "style") {
        d.style = await io.choose(t("s3.style"), STYLE_IDS.map((id) => ({ value: id, label: `${STYLES[id].name.en} — ${STYLES[id].desc.en}` })), d.style);
      } else if (choice === "font") {
        p.assets = await loadAssets(settings); // re-scans the folder: a font that was just added shows up
        if (!p.assets.fonts.length) print(t("s3.noFonts", { dir: p.assets.fontsDir }));
        d.font = await io.choose(t("s3.font"), p.assets.entries.map((e) => ({ value: e.id, label: entryName(e) })), d.font);
      } else if (choice === "frame") {
        d.frame = await io.choose(t("s3.frame"), [
          { value: "original", label: t("frame.original") },
          { value: "vertical", label: t("frame.vertical") },
        ], d.frame);
      } else if (choice === "preview") await preview(p);
      else await advancedLook(p);
    }
  }

  // ───────────── Making the video ─────────────
  /** @param {"full"|"clips"} mode @returns {Promise<boolean>} true when the videos were made */
  async function make(p, mode, clipsCount = settings.export.clipsCount) {
    const e = settings.export;
    const design = { ...p.design };
    if (mode === "clips" && e.clipsVertical) design.frame = "vertical";
    await saveLook(p);
    const outDir = path.resolve(root, e.outputDir);
    const baseName = mode === "full" ? `${p.video.base}_captioned` : p.video.base; // a taken name gets a number (pipeline.js): nothing is written over
    const track = p.tracks[p.active];
    let clips = [];
    try {
      if (mode === "clips") {
        const client = await getClient();
        if (!client) {
          print(t("s4.noClient"));
          return false;
        }
        print(t("s4.selecting"));
        const sel = await selectClips({
          cues: track.cues,
          videoDuration: p.video.src.duration,
          clipsCount, minDuration: e.clipMin, maxDuration: e.clipMax,
          client,
          retries: settings.llmMaxRetries,
          delayMs: retryDelay,
          onFailedAttempt: (err) => print(t("s2.attemptFailed", { n: err.attemptNumber, msg: err.message })),
        });
        if (sel.isFallback) print(t("s4.fallback", { msg: sel.error?.message ?? "" }));
        clips = sel.clips;
        clips.forEach((c, i) => print(`  ${i + 1}. ${c.title}  [${formatClock(c.start_time)} → ${formatClock(c.end_time)}]`));
      }
      const { results, warnings } = await timedOp("clock.export", () => exportVideos({
        videoPath: p.video.path,
        src: p.video.src,
        cues: track.cues,
        lang: track.lang,
        design,
        assets: p.assets,
        workDir: WORK_DIR,
        outDir,
        baseName,
        mode,
        clips,
        quality: e.quality,
        saveSrt: e.saveSrt,
        settings,
        deps,
        onItem: (i, n) => print(t("s4.rendering", { i, n })),
        onProgress: (done, total) => io.progress && io.progress(`${Math.min(100, Math.round((done / total) * 100))}%`),
      }));
      if (io.progressEnd) io.progressEnd();
      printWarnings(warnings);
      print(`\n${t("s4.done", { count: results.length })}`);
      results.forEach((r) => {
        print(`  ${r.path}`);
        if (r.srtPath) print(`  ${r.srtPath}`);
      });
      // v1.0.0: the simple report at the end of the operation (what was made, how long)
      stepReport({ title: "video editing (step 4)", files: results.flatMap((r) => [r.path, r.srtPath].filter(Boolean)), facts: [`${results.length} video(s) written to ${outDir}.`] }).forEach((l) => print(l));
      print(`✔ ${exportDone({ count: results.length, dir: outDir }).text}`); // v1.2.3: the last line of the operation
      return true;
    } catch (err) {
      if (io.progressEnd) io.progressEnd();
      print(t("err.generic", { msg: err.message }));
      print(t("err.ffmpegHint"));
      return false;
    }
  }

  // v1.7.0: ONE screen after the video — what will be made, "start", and the few things that can be changed first.
  async function readyScreen(p) {
    header(2);
    p.design = p.design ?? { ...settings.captions };
    p.assets = await loadAssets(settings);
    [...p.assets.themeWarnings, ...p.assets.fontWarnings].forEach((w) => print(t("warn.line", { msg: w })));
    for (;;) {
      const entry = currentEntry(p);
      print(`\n  ${t("go.text", { track: languageLabel(p.tracks[p.active].lang), count: p.tracks[p.active].cues.length })}${p.active === "translation" ? t("go.translated") : p.ownText ? t("go.own") : ""}`);
      print(`  ${t("go.look", { style: STYLES[p.design.style].name.en, font: entry.name.en, frame: t(`frame.short.${p.design.frame}`) })}`);
      print(`  ${t("go.folder", { dir: path.resolve(root, settings.export.outputDir) })}`);
      const choice = await io.choose(t("go.menu"), [
        { value: "start", label: t("go.start") },
        { value: "preview", label: t("go.preview") },
        { value: "text", label: t("go.editText"), hint: t("go.editTextHint") },
        { value: "look", label: t("go.editLook"), hint: t("go.editLookHint") },
        { value: "clips", label: t("go.clips"), hint: t("go.clipsHint") },
        { value: "back", label: t("go.back") },
      ], "start");
      if (choice === "back") return "back";
      if (choice === "start" && (await make(p, "full"))) return "done";
      if (choice === "preview") await preview(p);
      else if (choice === "text") await textMenu(p);
      else if (choice === "look") await lookMenu(p);
      else if (choice === "clips") {
        const count = parsePositiveInt(await io.ask(t("s4.askCount"), String(settings.export.clipsCount)), settings.export.clipsCount);
        settings.export.clipsCount = count;
        if (await make(p, "clips", count)) return "done";
      }
    }
  }

  // ───────────── A new captioning project ─────────────
  async function newProject(preset) {
    const p = { presetVideo: preset };
    for (;;) {
      if ((await chooseVideo(p)) === "cancel") return;
      if ((await readyScreen(p)) === "done") return;
    }
  }

  // ───────────── Settings ─────────────
  async function settingsMenu() {
    for (;;) {
      const prov = settings.providers[settings.provider];
      const a = await io.choose(t("set.title", { path: settingsStore.path }), [
        { value: "provider", label: t("set.provider", { v: settings.provider }) },
        ...(providerNeedsKey(settings.provider)
          ? [{ value: "key", label: t("set.key", { v: maskKey(prov.apiKey) }) }]
          : [{ value: "url", label: t("set.url", { v: prov.baseUrl }) }]),
        { value: "model", label: t("set.model", { v: prov.model }) },
        { value: "wdevice", label: t("set.whisperDevice", { v: settings.whisper.device }) },
        { value: "wlang", label: t("set.whisperLang", { v: settings.whisper.language }) },
        { value: "fonts", label: t("set.fontsDir", { v: settings.fontsDir || t("set.default") }) },
        { value: "out", label: t("set.outDir", { v: settings.export.outputDir }) },
        { value: "quality", label: t("set.quality", { v: t(`quality.${settings.export.quality}`) }) },
        { value: "srt", label: t("set.srt", { v: t(settings.export.saveSrt ? "set.on" : "set.off") }) },
        { value: "clipFrame", label: t("set.clipFrame", { v: t(settings.export.clipsVertical ? "frame.short.vertical" : "frame.short.original") }) },
        { value: "clipLength", label: t("set.clipLength", { min: settings.export.clipMin, max: settings.export.clipMax }) },
        { value: "back", label: t("nav.back") },
      ], "back");
      if (a === "back") return;
      if (a === "provider") {
        settings.provider = await io.choose(t("set.pickProvider"), PROVIDERS.map((v) => ({ value: v, label: v })), settings.provider);
      } else if (a === "key") {
        await storeKey();
        continue; // storeKey() already saved (or refused) it
      } else if (a === "url") {
        prov.baseUrl = (await io.ask(t("set.askUrl"), prov.baseUrl)) || prov.baseUrl;
      } else if (a === "model") {
        prov.model = (await io.ask(t("set.askModel"), prov.model)) || prov.model;
      } else if (a === "wdevice") {
        settings.whisper.device = await io.choose(t("set.whisperDevice", { v: "" }), [
          { value: "cpu", label: "cpu" },
          { value: "cuda", label: "cuda" },
        ], settings.whisper.device);
      } else if (a === "wlang") {
        settings.whisper.language = await io.choose(
          t("set.whisperLang", { v: "" }),
          [{ value: "auto", label: t("lang.auto") }, ...LANGUAGES.map((l) => ({ value: l.code, label: languageLabel(l.code) }))],
          settings.whisper.language
        );
      } else if (a === "fonts") {
        settings.fontsDir = cleanPath(await io.ask(t("set.askFonts"), settings.fontsDir));
      } else if (a === "quality") {
        settings.export.quality = await io.choose(t("set.pickQuality"), [{ value: "high", label: t("quality.high") }, { value: "fast", label: t("quality.fast") }], settings.export.quality);
      } else if (a === "srt") {
        settings.export.saveSrt = !settings.export.saveSrt; // two values: choosing the line switches them
      } else if (a === "clipFrame") {
        settings.export.clipsVertical = !settings.export.clipsVertical;
      } else if (a === "clipLength") {
        settings.export.clipMin = parsePositiveInt(await io.ask(t("s4.askMin"), String(settings.export.clipMin)), settings.export.clipMin);
        settings.export.clipMax = Math.max(settings.export.clipMin, parsePositiveInt(await io.ask(t("s4.askMax"), String(settings.export.clipMax)), settings.export.clipMax));
      } else if (a === "out") {
        settings.export.outputDir = cleanPath(await io.ask(t("set.askOut"), settings.export.outputDir)) || settings.export.outputDir; // relative paths start at the tool's folder
      }
      await save();
    }
  }

  // ───────────── Styles, themes and fonts ─────────────
  async function assetsInfo() {
    const assets = await loadAssets(settings);
    print(`\n${t("assets.styles")}`);
    STYLE_IDS.forEach((id) => print(`  • ${STYLES[id].name.en} — ${STYLES[id].desc.en}`));
    print(`\n${t("assets.fonts", { dir: assets.fontsDir })}`);
    assets.entries.forEach((e) => print(`  • ${entryName(e)}`));
    if (!assets.fonts.length) print(`  ${t("assets.noFonts")}`);
    print(`\n${t("assets.themes", { dir: settings.themesDir || "themes/" })}`);
    assets.themes.forEach((th) => print(`  • ${th.name.en} (${th.id})`));
    [...assets.themeWarnings, ...assets.fontWarnings].forEach((w) => print(t("warn.line", { msg: w })));
  }

  // ───────────── The hub of step 4 ─────────────
  (io.title ?? print)(t("app.title"));
  if (presetVideo) await newProject(presetVideo);
  for (;;) {
    const a = await io.choose(t("menu.title"), [
      // lip-sync is an entry of its own, FIRST: it is done before the captions.
      ...(hooks.lipSync ? [{ value: "lipsync", label: t("menu.lipsync") }] : []),
      { value: "start", label: t("menu.start") },
      { value: "settings", label: t("menu.settings") },
      { value: "assets", label: t("menu.assets") },
      { value: "exit", label: t("menu.exit") },
    ], hooks.lipSync ? "lipsync" : "start");
    if (a === "exit") break;
    if (a === "lipsync") await hooks.lipSync({});
    else if (a === "start") await newProject();
    else if (a === "settings") await settingsMenu();
    else if (a === "assets") await assetsInfo();
  }
}
