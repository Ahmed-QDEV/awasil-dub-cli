import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { buildAss } from "../../src/captions/render/assBuilder.js";
import { STYLES, STYLE_IDS, SIZE_FACTOR } from "../../src/captions/render/styles.js";
import { loadThemes } from "../../src/captions/services/themeService.js";
import { distributeWords, setQuranFlag, reconcileCues, cuesInRange } from "../../src/captions/transcript.js";
import { FONT_PROFILES, resolveProfile, resolveFontChoice, LINE_HEIGHT } from "../../src/captions/services/fontService.js";
import { measureWords, estimateWidth, ESTIMATED_INK } from "../../src/captions/render/measure.js";
import { run } from "../../src/captions/utils/process.js";
import { DEFAULT_SETTINGS } from "../../src/captions/settings.js";
import { loadAssets, createAssFile } from "../../src/captions/pipeline.js";
import { scanFonts, resolveFontsDir } from "../../src/captions/services/fontService.js";
import { wrapRtl } from "../../src/captions/render/assBuilder.js";

const mk = (id, text, a, b, quran) => ({ id, start: a, end: b, text, words: distributeWords(text, a, b), ...(quran ? { quran: true } : {}) });
const AR = "مرحبا بكم في هذه المحاضرة المباركة اليوم سنتحدث عن أهم نقطة غيرت حياتي وهي أن النجاح ليس صدفة بل نتيجة عمل متواصل";
const QURAN = "إِنَّ ٱلَّذِينَ ءَامَنُوا۟ وَعَمِلُوا۟ ٱلصَّـٰلِحَـٰتِ لَهُمْ جَنَّـٰتُ تَجْرِى مِن تَحْتِهَا ٱلْأَنْهَـٰرُ";
const cues = [mk(1, AR, 0.5, 6), mk(2, QURAN, 6.5, 12, true)];

const textEvents = (ass) =>
  ass.split("\n").filter((l) => l.startsWith("Dialogue") && !l.includes("\\p1")).map((l) => {
    const m = /pos\(([\d.]+),([\d.]+)\)/.exec(l);
    const sc = /fscx(\d+)\\fscy\d+\\t\(0,90,\\fscx(\d+)/.exec(l) ?? /fscx(\d+)/.exec(l);
    return { x: Number(m[1]), y: Number(m[2]), pct: sc ? Number(sc[2] ?? sc[1]) / 100 : 1, style: l.split(",")[3] };
  });

test("safe area (geometry): no text slot leaves the 20% left/right/bottom margins", async () => {
  const { themes } = await loadThemes();
  const fonts = { caption: { name: "A", lineHeight: 1.2 }, quran: { name: "B", lineHeight: 1.8 } };
  for (const [W, H] of [[1080, 1920], [1920, 1080], [1080, 1080]]) {
    for (const styleId of STYLE_IDS) {
      for (const position of ["bottom", "center", "top"]) {
        for (const size of ["S", "M", "L"]) {
          const theme = themes.find((t) => t.id === "box");
          const ass = buildAss({ cues, styleId, theme, fonts, width: W, height: H, widthOf: () => 200, options: { position, size } });
          const fs = Math.round(Math.min(W, H) * SIZE_FACTOR[size]);
          const layout = STYLES[styleId].layoutScale ?? 1;
          for (const e of textEvents(ass)) {
            const slotW = ((200 * fs) / 100) * layout; // the width of the word's slot
            const half = (slotW * Math.min(1, e.pct >= 1 ? 1 : e.pct)) / 2;
            const tag = `${W}x${H} ${styleId} ${position} ${size}`;
            assert.ok(e.x - half >= W * 0.2 - 1, `left overflow: ${tag}`);
            assert.ok(e.x + half <= W * 0.8 + 1, `right overflow: ${tag}`);
            assert.ok(e.y + fs * 0.45 <= H * 0.8 + 1, `bottom overflow: ${tag} y=${e.y}`);
          }
        }
      }
    }
  }
});

test("verses use the Quran style and line height 1.8 (captions 1.2)", async () => {
  const { themes } = await loadThemes();
  const fonts = { caption: { name: "Cap", lineHeight: LINE_HEIGHT.caption }, quran: { name: "Qur", lineHeight: LINE_HEIGHT.quran } };
  const long = (q) => mk(1, Array.from({ length: 16 }, (_, i) => `كلمة${i}`).join(" "), 0, 8, q);
  const gap = (q) => {
    const ass = buildAss({ cues: [long(q)], styleId: "sentence", theme: themes[0], fonts, width: 1080, height: 1920, widthOf: () => 120, options: { size: "M" } });
    const ys = [...new Set(textEvents(ass).map((e) => e.y))].sort((a, b) => a - b);
    assert.ok(ys.length >= 2, "sentence style should wrap to 2 lines");
    return { dy: ys[1] - ys[0], style: textEvents(ass)[0].style };
  };
  const cap = gap(false);
  const qur = gap(true);
  const fs = Math.round(1080 * SIZE_FACTOR.M);
  assert.equal(cap.style, "Caption");
  assert.equal(qur.style, "Quran");
  assert.ok(Math.abs(cap.dy - fs * 1.2) < 0.2, `caption line gap ${cap.dy}`);
  assert.ok(Math.abs(qur.dy - fs * 1.8) < 0.2, `quran line gap ${qur.dy}`);
});

test("Amiri profile: found by internal names, reports what is missing", () => {
  const amiriBold = { file: "Amiri-Bold.ttf", family: "Amiri", style: "Bold", fontName: "Amiri Bold" };
  const amiriReg = { file: "Amiri-Regular.ttf", family: "Amiri", style: "Regular", fontName: "Amiri" };
  const quran = { file: "AmiriQuran.ttf", family: "Amiri Quran", style: "Regular", fontName: "Amiri Quran" };
  assert.ok(FONT_PROFILES.amiri);
  const full = resolveFontChoice("@amiri", [amiriReg, amiriBold, quran]);
  assert.deepEqual(full.warnings, []);
  assert.equal(full.caption.name, "Amiri Bold"); // the bold one, not the regular
  assert.equal(full.quran.name, "Amiri Quran");
  assert.equal(full.caption.lineHeight, 1.2);
  assert.equal(full.quran.lineHeight, 1.8);
  const noQuran = resolveFontChoice("@amiri", [amiriBold]);
  assert.deepEqual(noQuran.warnings, ["profileQuranMissing"]);
  assert.equal(noQuran.quran.name, "Amiri Bold"); // falls back to the caption font
  const none = resolveFontChoice("@amiri", []);
  assert.deepEqual(none.warnings.sort(), ["profileCaptionMissing", "profileQuranMissing"]);
  assert.equal(resolveProfile("amiri", [amiriBold, quran]).missing.length, 0);
  assert.deepEqual(resolveFontChoice("", []).warnings, []);
  assert.deepEqual(resolveFontChoice("x.ttf", []).warnings, ["fontMissing"]);
});

test("Quran flag: set/unset, survives edits and range cutting; brackets mark verses", () => {
  const base = [mk(1, "a b c", 0, 2), mk(2, "d e f", 3, 5), mk(3, "g h i", 6, 8)];
  const marked = setQuranFlag(base, 2, 3, true);
  assert.deepEqual(marked.map((c) => Boolean(c.quran)), [false, true, true]);
  assert.deepEqual(setQuranFlag(marked, 3, 3, false).map((c) => Boolean(c.quran)), [false, true, false]);
  const edited = reconcileCues(marked, [{ start: 3, end: 5, text: "d e X" }, { start: 6, end: 8, text: "﴿ g h i ﴾" }, { start: 9, end: 10, text: "new" }]);
  assert.equal(edited[0].quran, true);
  assert.equal(edited[1].quran, true); // because of ﴿ ﴾
  assert.equal(edited[2].quran, undefined);
  assert.equal(cuesInRange(marked, 2.5, 5.5)[0].quran, true);
});

// ───────── a real pixel check (needs ffmpeg and a system font; skipped when absent) ─────────
const DEJAVU = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
async function pixelEnv() {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    await fs.access(DEJAVU);
    return true;
  } catch {
    return false;
  }
}

test("safe area (pixels): nothing is drawn in the 20% margins on a solid background", async (t) => {
  if (!(await pixelEnv())) return t.skip("ffmpeg or DejaVu font not available");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "px-"));
  const fontsDir = path.join(dir, "fonts");
  await fs.mkdir(fontsDir);
  await fs.copyFile(DEJAVU, path.join(fontsDir, "DejaVuSans-Bold.ttf"));
  const { themes } = await loadThemes();
  const words = [...new Set(cues.flatMap((c) => c.words.map((w) => w.word)))];
  const m = await measureWords({ words, fontName: "DejaVu Sans Bold", fontsDir, workDir: dir, run });
  assert.ok(m.ink && m.ink.top > 0 && m.ink.bottom > 0, "ink extents should be measured");
  const fonts = { caption: { name: "DejaVu Sans Bold", lineHeight: 1.2 }, quran: { name: "DejaVu Sans Bold", lineHeight: 1.8 } };
  for (const [W, H] of [[540, 960], [960, 540]]) {
    // Batch 4: the settings became free inside the font entry, so the extreme values are tested too (size 15%, frame 20, shadow 10, a wide box)
    const extreme = { ...themes.find((x) => x.id === "gold"), outlineWidth: 20, shadow: 10, box: { color: "#000000", opacity: 0.6, padX: 2, padY: 1, radius: 1 } };
    for (const [styleId, themeId, size] of [["highlight", "gold", "L"], ["pill", "sunset", "L"], ["sentence", "box", "L"], ["circle", "gold", "M"], ["pop", "__extreme", 0.15], ["sentence", "__extreme", 0.15], ["highlight", "__extreme", 0.15]]) {
      const theme = themeId === "__extreme" ? extreme : themes.find((x) => x.id === themeId);
      const ass = buildAss({
        cues, styleId, theme, fonts, width: W, height: H,
        widthOf: (w) => m.widths.get(w) ?? estimateWidth(w), inkOf: () => m.ink ?? ESTIMATED_INK,
        options: { size, position: "bottom" },
      });
      await fs.writeFile(path.join(dir, "t.ass"), ass);
      const raw = execFileSync("ffmpeg", [
        "-v", "error", "-f", "lavfi", "-i", `color=c=0x303030:s=${W}x${H}:r=2:d=13`,
        "-vf", `ass=filename='t.ass':fontsdir='${fontsDir}'`, "-pix_fmt", "gray", "-f", "rawvideo", "-",
      ], { cwd: dir, maxBuffer: 1 << 28 });
      const frameSize = W * H;
      const n = Math.floor(raw.length / frameSize);
      const bg = raw[0];
      const left = Math.floor(W * 0.2);
      const right = Math.ceil(W * 0.8);
      const bottom = Math.ceil(H * 0.8);
      let withText = 0;
      for (let f = 0; f < n; f++) {
        const base = f * frameSize;
        let inMiddle = false;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            if (raw[base + y * W + x] === bg) continue;
            const inMargin = x < left || x >= right || y >= bottom;
            assert.ok(!inMargin, `${W}x${H} ${styleId}: ink at (${x},${y}) frame ${f} is inside a forbidden margin`);
            inMiddle = true;
          }
        }
        if (inMiddle) withText++;
      }
      assert.ok(withText >= 8, `${W}x${H} ${styleId}: expected text to be drawn (frames with text: ${withText})`);
    }
  }
});

// ───────── the fonts shipped with the project (Amiri) ─────────
test("bundled Amiri fonts: found by the profile, licenses shipped", async () => {
  const { fonts } = await scanFonts(resolveFontsDir(DEFAULT_SETTINGS));
  const r = resolveProfile("amiri", fonts);
  assert.deepEqual(r.missing, [], "Amiri Bold + Amiri Quran must be in fonts/");
  assert.equal(r.caption.fontName, "Amiri Bold");
  assert.equal(r.quran.fontName, "Amiri Quran Regular");
  const dir = resolveFontsDir(DEFAULT_SETTINGS);
  for (const f of ["OFL-Amiri.txt", "OFL-AmiriQuran.txt"]) await fs.access(path.join(dir, f)); // the OFL requires the license to be included
});

test("RTL words are wrapped with RLM so trailing punctuation lands on the correct side", async () => {
  assert.equal(wrapRtl("المباركة،"), "\u200Fالمباركة،\u200F");
  assert.equal(wrapRtl("hello,"), "hello,");
  const { themes } = await loadThemes();
  const ass = buildAss({ cues: [mk(1, "المباركة، hello", 0, 2)], styleId: "sentence", theme: themes[0], fonts: { caption: { name: "A", lineHeight: 1.2 }, quran: { name: "A", lineHeight: 1.8 } }, width: 1080, height: 1920, widthOf: () => 200 });
  assert.match(ass, /\u200Fالمباركة،\u200F/);
  assert.match(ass, /\}hello\n/);
});

test("safe area with the REAL Amiri fonts (pixels): captions + diacritized verses, both orientations", async (t) => {
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { return t.skip("ffmpeg not available"); }
  const settings = structuredClone(DEFAULT_SETTINGS);
  const assets = await loadAssets(settings);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "amiri-"));
  const real = [mk(1, "أهلاً بكم في هذه الحلقة المباركة، سنتحدث اليوم عن نعمة الصبر والاستقامة", 0.5, 6), mk(2, "إِنَّ مَعَ ٱلْعُسْرِ يُسْرًا ۝ فَإِذَا فَرَغْتَ فَٱنصَبْ ۝ وَإِلَىٰ رَبِّكَ فَٱرْغَب", 6.5, 12, true)];
  for (const [W, H] of [[540, 960], [960, 540]]) {
    for (const style of ["highlight", "pop", "circle", "pill", "sentence"]) {
      const { assPath, warnings } = await createAssFile({
        cues: real, design: { style, font: "amiri", frame: "original", safeMargin: 0.2 }, assets, dims: { width: W, height: H },
        workDir: dir, assName: "a.ass", lang: "ar", settings, deps: { run, dryRun: false },
      });
      assert.ok(!warnings.includes("estimate") && !warnings.includes("profileCaptionMissing"), `${style}: ${warnings}`);
      const raw = execFileSync("ffmpeg", [
        "-v", "error", "-f", "lavfi", "-i", `color=c=0x303030:s=${W}x${H}:r=2:d=13`,
        "-vf", `ass=filename='a.ass':fontsdir='${assets.fontsDir}'`, "-pix_fmt", "gray", "-f", "rawvideo", "-",
      ], { cwd: path.dirname(assPath), maxBuffer: 1 << 28 });
      const fsz = W * H;
      const bg = raw[0];
      const left = Math.floor(W * 0.2), right = Math.ceil(W * 0.8), bottom = Math.ceil(H * 0.8);
      let withText = 0;
      for (let f = 0; f < Math.floor(raw.length / fsz); f++) {
        let any = false;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          if (raw[f * fsz + y * W + x] === bg) continue;
          assert.ok(!(x < left || x >= right || y >= bottom), `${W}x${H} ${style}: ink at (${x},${y}) frame ${f} in a forbidden margin`);
          any = true;
        }
        if (any) withText++;
      }
      assert.ok(withText >= 8, `${W}x${H} ${style}: text not drawn (${withText})`);
    }
  }
});
