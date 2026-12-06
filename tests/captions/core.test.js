import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseSrt, formatSrt } from "../../src/captions/utils/srt.js";
import { segmentWords, distributeWords, reconcileCues, replaceInCues, cuesInRange, setCueText } from "../../src/captions/transcript.js";
import { createSettingsStore, mergeSettings, DEFAULT_SETTINGS, SettingsError, defaultSettingsPath } from "../../src/captions/settings.js";
import { parseFontNames, scanFonts } from "../../src/captions/services/fontService.js";
import { loadThemes, validateTheme } from "../../src/captions/services/themeService.js";
import { buildAss, roundedRectDrawing, circleDrawing } from "../../src/captions/render/assBuilder.js";
import { STYLE_IDS } from "../../src/captions/render/styles.js";
import { escapeFilterPath, buildAssFilter, buildRenderArgs } from "../../src/captions/services/ffmpegService.js";
import { retry } from "../../src/captions/utils/retry.js";
import { MESSAGES } from "../../src/captions/i18n.js";
import { cleanPath, isRtlText } from "../../src/captions/utils/helpers.js";

const words = (s, t0 = 0) => s.split(" ").map((w, i) => ({ word: w, start: t0 + i * 0.5, end: t0 + i * 0.5 + 0.4 }));

test("srt roundtrip", () => {
  const cues = [{ start: 1.5, end: 3.25, text: "مرحبا بكم" }, { start: 4, end: 5, text: "Hello" }];
  const back = parseSrt("\uFEFF" + formatSrt(cues).replace(/\n/g, "\r\n"));
  assert.equal(back.length, 2);
  assert.equal(back[0].start, 1.5);
  assert.equal(back[0].text, "مرحبا بكم");
});

test("segmentWords splits on pause, length and sentence end", () => {
  const w = [...words("a b c d."), ...words("e f g", 20)];
  const cues = segmentWords(w);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, "a b c d.");
});

test("distributeWords covers the span; CJK splits per character", () => {
  const w = distributeWords("hello big world", 0, 3);
  assert.equal(w.length, 3);
  assert.equal(w[0].start, 0);
  assert.equal(w[2].end, 3);
  assert.equal(distributeWords("你好世界", 0, 2).length, 4);
});

test("typo fix keeps exact word timings; word count change redistributes", () => {
  const orig = segmentWords(words("one two three four"));
  const fixed = reconcileCues(orig, [{ start: orig[0].start, end: orig[0].end, text: "one 2 three four" }]);
  assert.deepEqual(fixed[0].words.map((x) => x.start), orig[0].words.map((x) => x.start));
  assert.equal(fixed[0].words[1].word, "2");
  const longer = setCueText(orig[0], "one two three four five");
  assert.equal(longer.words.length, 5);
});

test("replaceInCues counts occurrences", () => {
  const cues = segmentWords(words("foo bar foo"));
  const r = replaceInCues(cues, "foo", "baz");
  assert.equal(r.count, 2);
  assert.equal(r.cues[0].text, "baz bar baz");
});

test("cuesInRange shifts time to zero", () => {
  const cues = segmentWords(words("a b c d e f", 10), { maxChars: 100 });
  const r = cuesInRange(cues, 10.5, 12);
  assert.ok(r[0].words[0].start < 0.1);
  assert.ok(r[0].words.every((x) => x.end <= 1.55));
});

test("settings: defaults, merge, save/load, corrupted file is an error", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "set-"));
  const store = createSettingsStore({ filePath: path.join(dir, "s.json") });
  const s = await store.load();
  assert.equal(s.provider, "anthropic");
  s.providers.anthropic.apiKey = "k-123456789";
  await store.save(s);
  assert.equal((await store.load()).providers.anthropic.apiKey, "k-123456789");
  await fs.writeFile(store.path, "{oops");
  await assert.rejects(store.load(), SettingsError);
  const merged = mergeSettings(DEFAULT_SETTINGS, { provider: 5, whisper: { model: "small" }, junk: 1 });
  assert.equal(merged.provider, "anthropic"); // wrong type ignored
  assert.equal(merged.whisper.model, "small");
  assert.equal(merged.junk, undefined);
});

test("font name parsing matches real files, and scan finds them", async (t) => {
  const dir = "/usr/share/fonts/truetype/dejavu";
  try { await fs.access(dir); } catch { return t.skip("no system fonts"); }
  const info = parseFontNames(await fs.readFile(path.join(dir, "DejaVuSans-Bold.ttf")));
  assert.equal(info.family, "DejaVu Sans");
  assert.equal(info.full, "DejaVu Sans Bold");
  const { fonts } = await scanFonts(dir);
  assert.ok(fonts.length > 3);
  assert.equal(parseFontNames(Buffer.from("not a font")), null);
});

test("themes: builtin ones load; invalid ones are rejected", async () => {
  const { themes, warnings } = await loadThemes();
  assert.ok(themes.length >= 5);
  assert.deepEqual(warnings, []);
  assert.throws(() => validateTheme({ id: "x", text: "red", active: "#FFFFFF" }, "x.json"), /text/);
});

test("ass builder: every style builds with timing and Arabic RTL order", async () => {
  const { themes } = await loadThemes();
  const cues = segmentWords(words("مرحبا بكم في المحاضرة", 1));
  for (const styleId of STYLE_IDS) {
    for (const theme of themes) {
      const ass = buildAss({ cues, styleId, theme, fontName: "Arial", width: 1080, height: 1920, widthOf: () => 300, options: {} });
      assert.match(ass, /PlayResX: 1080/);
      assert.match(ass, /Dialogue: /);
      assert.doesNotMatch(ass, /NaN|undefined/);
    }
  }
  const theme = themes[0];
  const ass = buildAss({ cues, styleId: "sentence", theme, fontName: "A", width: 1000, height: 1000, widthOf: () => 100, options: {} });
  const x = (w) => Number(new RegExp(`pos\\(([\\d.]+),[\\d.]+\\).*}\\u200F?${w}\\u200F?$`, "m").exec(ass)[1]); // the Arabic word is surrounded by RLM
  assert.ok(x("مرحبا") > x("بكم")); // the first Arabic word is on the right
  const en = buildAss({ cues: segmentWords(words("one two", 0)), styleId: "sentence", theme, fontName: "A", width: 1000, height: 1000, widthOf: () => 100, options: {} });
  const ex = (w) => Number(new RegExp(`pos\\(([\\d.]+),[\\d.]+\\).*}\\u200F?${w}\\u200F?$`, "m").exec(en)[1]);
  assert.ok(ex("one") < ex("two"));
  assert.throws(() => buildAss({ cues, styleId: "nope", theme, fontName: "A", width: 10, height: 10, widthOf: () => 1 }), /unknown/);
});

test("highlight style: one slot per word, active word uses accent color", async () => {
  const { themes } = await loadThemes();
  const theme = themes.find((t) => t.id === "gold");
  const cues = segmentWords(words("a b c", 0));
  const ass = buildAss({ cues, styleId: "highlight", theme, fontName: "A", width: 1000, height: 1000, widthOf: () => 100, options: {} });
  assert.equal(ass.split("\n").filter((l) => l.startsWith("Dialogue")).length, 9); // 3 slots × 3 words
  assert.match(ass, /1c&H1FD2FF&/); // #FFD21F in BGR
});

test("drawings are well-formed", () => {
  assert.match(roundedRectDrawing(100, 40, 20), /^m 20 0 l 80 0 b /);
  assert.match(circleDrawing(10), /^m 0 10 b /);
});

test("ffmpeg helpers: escaping and args", () => {
  assert.equal(escapeFilterPath("C:\\fonts dir\\x"), "C\\:/fonts dir/x");
  assert.throws(() => escapeFilterPath("it's"), /apostrophe/);
  assert.equal(buildAssFilter({ assName: "c.ass", fontsDir: "/a/fonts", cwd: "/a/temp" }), "ass=filename='c.ass':fontsdir='../fonts'");
  const args = buildRenderArgs({ input: "in.mp4", output: "o.mp4", filter: "f", start: 5, end: 20, quality: "fast" });
  assert.ok(args.join(" ").includes("-ss 5 -i in.mp4 -t 15"));
  assert.ok(args.includes("veryfast"));
});

test("retry: total attempts = retries + 1", async () => {
  let n = 0;
  await assert.rejects(retry(async () => { n++; throw new Error("x"); }, { retries: 2 }));
  assert.equal(n, 3);
});

test("helpers", () => {
  assert.equal(cleanPath('"C:\\a b\\v.mp4"'), "C:\\a b\\v.mp4");
  assert.ok(isRtlText("مرحبا بكم") && !isRtlText("hello"));
});

test("i18n: every message is English text, every used key exists, no stale keys", async () => {
  for (const [k, v] of Object.entries(MESSAGES)) {
    assert.equal(typeof v, "string", k);
    assert.doesNotMatch(v, /[\u0600-\u06FF]/, `Arabic text in the English-only interface: ${k}`);
  }
  const src = await fs.readFile(new URL("../../src/captions/wizard.js", import.meta.url), "utf8");
  const keys = new Set([...src.matchAll(/\bt\("([\w.]+)"/g)].map((m) => m[1]));
  for (const k of keys) assert.ok(MESSAGES[k], `missing message: ${k}`);
  const prefixes = [];
  for (const m of src.matchAll(/\bt\(`([\w.]+)\$\{[^}]+\}[\w.]*`/g)) {
    prefixes.push(m[1]);
    assert.ok(Object.keys(MESSAGES).some((k) => k.startsWith(m[1])), `missing prefix ${m[1]}`);
  }
  // keys named by a variable ("s3.cText" in a table, titleKey...) are written as string literals in the source too
  const literals = new Set([...src.matchAll(/"([a-z0-9]+\.[\w.]+)"/gi)].map((m) => m[1]));
  const stale = Object.keys(MESSAGES).filter((k) => !keys.has(k) && !literals.has(k) && !prefixes.some((p) => k.startsWith(p)));
  assert.deepEqual(stale, [], `messages nobody uses: ${stale.join(", ")}`);
});

test("settings: new default file name, env override, and legacy file migration", async () => {
  assert.match(defaultSettingsPath({}, "/h"), /\.awasil-captions-settings\.json$/);
  assert.equal(defaultSettingsPath({ AWASIL_CAPTIONS_SETTINGS: "/x.json" }, "/h"), "/x.json");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mig-"));
  const legacy = path.join(dir, "old.json");
  await fs.writeFile(legacy, JSON.stringify({ providers: { anthropic: { apiKey: "OLDKEY" } } }));
  const store = createSettingsStore({ filePath: path.join(dir, "new.json"), legacyPath: legacy });
  const s = await store.load();
  assert.equal(s.providers.anthropic.apiKey, "OLDKEY");
  await store.save(s);
  await fs.rm(legacy);
  assert.equal((await store.load()).providers.anthropic.apiKey, "OLDKEY");
});
