import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  PresetError, DEFAULT_APPEARANCE, validateAppearance, checkNewName, slugifyName, createPreset, updatePreset, deletePreset,
  loadUserPresets, buildEntries, findEntry, entryToTheme, resolveEntryFonts, builtinEntries, fileEntries, PRESET_SUFFIX,
} from "../../src/captions/services/fontEntries.js";
import { loadThemes } from "../../src/captions/services/themeService.js";
import { DEFAULT_SETTINGS } from "../../src/captions/settings.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "fe-"));
const fakeFonts = [{ file: "Foo-Bold.ttf", family: "Foo", style: "Bold", fontName: "Foo Bold" }];

test("settings no longer hold any direct look settings", () => {
  const c = DEFAULT_SETTINGS.captions;
  for (const k of ["theme", "size", "position", "maxWordsPerLine"]) assert.equal(k in c, false, k);
  assert.deepEqual(Object.keys(c).sort(), ["font", "frame", "manualArabicShaping", "safeMargin", "style"]);
});

test("appearance validation: ranges, colors and defaults", () => {
  assert.equal(validateAppearance({}).size, DEFAULT_APPEARANCE.size);
  assert.equal(validateAppearance({ colors: { active: "00ffaa" } }).colors.active, "#00FFAA");
  assert.throws(() => validateAppearance({ size: 40 }), PresetError);
  assert.throws(() => validateAppearance({ shadow: -1 }), /shadow/);
  assert.throws(() => validateAppearance({ colors: { text: "red" } }), /colors\.text/);
  assert.throws(() => validateAppearance({ position: "left" }), /position/);
  assert.equal(validateAppearance({ box: { color: "#101010", opacity: 0.5 } }).box.padX, 0.5);
});

test("default entries: system, amiri and every font file are locked", () => {
  const all = [...builtinEntries(), ...fileEntries(fakeFonts)];
  assert.deepEqual(all.map((e) => e.id), ["system", "amiri", "file:Foo-Bold.ttf"]);
  assert.ok(all.every((e) => e.locked && e.kind !== "user"));
});

test("names: must be new (case-insensitive), non-empty, slug-able", async () => {
  const dir = await tmp();
  const { entries } = await buildEntries({ fonts: fakeFonts, dir });
  assert.equal(checkNewName("", entries), "empty");
  assert.equal(checkNewName("!!!", entries), "invalid_name");
  assert.equal(checkNewName("foo bold", entries), "exists"); // an existing font name
  assert.equal(checkNewName("SYSTEM FONT (ARIAL)", entries), "exists");
  assert.equal(checkNewName("My Look", entries), null);
  assert.equal(slugifyName("  خطي  الجديد! "), "خطي-الجديد");
});

test("create → edit → persist → delete; defaults can never be edited or deleted", async () => {
  const dir = await tmp();
  let { entries } = await buildEntries({ fonts: fakeFonts, dir });
  const base = findEntry(entries, "amiri");
  const { themes } = await loadThemes();
  const neon = themes.find((t) => t.id === "neon");

  const made = await createPreset({ dir, name: "My Look", base, seedColors: neon, entries });
  assert.equal(made.id, "user:my-look");
  assert.equal(made.font, "@amiri");
  assert.equal(made.appearance.colors.active, neon.active.toUpperCase()); // seeded from the theme
  await fs.access(path.join(dir, `my-look${PRESET_SUFFIX}`));

  // the same name cannot be created twice
  ({ entries } = await buildEntries({ fonts: fakeFonts, dir }));
  await assert.rejects(createPreset({ dir, name: "my look", base, entries }), (e) => e.code === "exists");

  const edited = await updatePreset({ dir, entry: made, changes: { appearance: { shadow: 7, size: 6.5, colors: { text: "#abcdef" }, lineHeight: { quran: 2 } } } });
  assert.equal(edited.appearance.shadow, 7);
  assert.equal(edited.appearance.colors.active, made.appearance.colors.active); // what was not changed stays
  const reloaded = (await loadUserPresets(dir)).entries[0];
  assert.equal(reloaded.appearance.size, 6.5);
  assert.equal(reloaded.appearance.colors.text, "#ABCDEF");
  assert.equal(reloaded.appearance.lineHeight.quran, 2);

  // an invalid value is not saved
  await assert.rejects(updatePreset({ dir, entry: reloaded, changes: { appearance: { size: 99 } } }), PresetError);
  assert.equal((await loadUserPresets(dir)).entries[0].appearance.size, 6.5);

  // the locked entry: no editing and no deleting
  for (const locked of [findEntry(entries, "system"), findEntry(entries, "amiri"), findEntry(entries, "file:Foo-Bold.ttf")]) {
    await assert.rejects(updatePreset({ dir, entry: locked, changes: { appearance: { shadow: 1 } } }), (e) => e.code === "locked");
    await assert.rejects(deletePreset({ dir, entry: locked }), (e) => e.code === "locked");
  }
  assert.equal((await fs.readdir(dir)).filter((f) => f.endsWith(PRESET_SUFFIX)).length, 1);

  await deletePreset({ dir, entry: reloaded });
  assert.equal((await loadUserPresets(dir)).entries.length, 0);
});

test("each font keeps its own settings independently", async () => {
  const dir = await tmp();
  const { entries } = await buildEntries({ fonts: fakeFonts, dir });
  const base = findEntry(entries, "system");
  const a = await createPreset({ dir, name: "A", base, entries });
  const { entries: e2 } = await buildEntries({ fonts: fakeFonts, dir });
  const b = await createPreset({ dir, name: "B", base, entries: e2 });
  await updatePreset({ dir, entry: a, changes: { appearance: { shadow: 9 } } });
  const loaded = (await loadUserPresets(dir)).entries;
  assert.equal(loaded.find((e) => e.name.en === "A").appearance.shadow, 9);
  assert.equal(loaded.find((e) => e.name.en === "B").appearance.shadow, b.appearance.shadow);
  assert.equal(builtinEntries()[0].appearance.shadow, DEFAULT_APPEARANCE.shadow); // the default was not affected
});

test("corrupt preset files are reported, not fatal; legacy font values still resolve", async () => {
  const dir = await tmp();
  await fs.writeFile(path.join(dir, `bad${PRESET_SUFFIX}`), "{nope");
  await fs.writeFile(path.join(dir, `noname${PRESET_SUFFIX}`), JSON.stringify({ size: 5 }));
  const { entries, warnings } = await buildEntries({ fonts: fakeFonts, dir });
  assert.equal(warnings.length, 2);
  assert.equal(entries.filter((e) => e.kind === "user").length, 0);
  assert.equal(findEntry(entries, "").id, "system");
  assert.equal(findEntry(entries, "@amiri").id, "amiri");
  assert.equal(findEntry(entries, "Foo-Bold.ttf").id, "file:Foo-Bold.ttf");
  assert.equal(findEntry(entries, "user:ghost"), null);
});

test("entry → theme and fonts: colors, shadow and line heights come from the entry", async () => {
  const dir = await tmp();
  const { entries } = await buildEntries({ fonts: fakeFonts, dir });
  const made = await createPreset({ dir, name: "Look", base: findEntry(entries, "file:Foo-Bold.ttf"), entries });
  const e = await updatePreset({ dir, entry: made, changes: { appearance: { shadow: 6, lineHeight: { caption: 1.5, quran: 2.2 } }, quranFont: "Foo-Bold.ttf" } });
  const th = entryToTheme(e);
  assert.equal(th.shadow, 6);
  assert.equal(th.text, e.appearance.colors.text);
  const f = resolveEntryFonts(e, fakeFonts);
  assert.equal(f.caption.name, "Foo Bold");
  assert.equal(f.caption.lineHeight, 1.5);
  assert.equal(f.quran.lineHeight, 2.2);
  assert.deepEqual(f.warnings, []);
  assert.ok(resolveEntryFonts({ ...e, quranFont: "missing.ttf" }, fakeFonts).warnings.includes("fontMissing"));
});
