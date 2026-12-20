#!/usr/bin/env node
// Stand-in for whisper-ctranslate2 used by the smoke test: "detects" Arabic for high tones (880 Hz)
// and English for low tones (300 Hz), and writes <name>.json like the real engine.
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
if (argv.includes("--help")) {
  console.log("usage: fake-whisper audio [audio ...] --model M --language L --output_format F --output_dir D --verbose V" + (process.env.FAKE_HELP_MINIMAL ? "" : " --condition_on_previous_text C --word_timestamps W --initial_prompt P"));
  process.exit(0);
}
if (process.env.FAKE_ARGS_LOG) fs.appendFileSync(process.env.FAKE_ARGS_LOG, JSON.stringify(argv) + "\n");
const files = [];
for (const a of argv) { if (a.startsWith("--")) break; files.push(a); }
const opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const outDir = opt("output_dir");
const forced = opt("language");
fs.mkdirSync(outDir, { recursive: true });

function dominantHz(file) {
  const buf = fs.readFileSync(file);
  const data = buf.subarray(44); // canonical PCM wav header
  const n = data.length / 2;
  let zc = 0, prev = 0;
  for (let i = 0; i < n; i++) { const v = data.readInt16LE(i * 2); if (prev < 0 && v >= 0) zc++; prev = v; }
  return zc / (n / 16000);
}
let k = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const f of files) {
  if (process.env.FAKE_DELAY_MS) await sleep(Number(process.env.FAKE_DELAY_MS)); // Batch v0.9.0: one file "takes time", its JSON appears when it is done — like the real engine (time-left test)
  const hz = dominantHz(path.resolve(f));
  // v0.13.0: FAKE_LOW_LANG / FAKE_HIGH_LANG let a test pretend that the low tone is Spanish, the high tone Hebrew, …
  const trueLang = hz > 600 ? process.env.FAKE_HIGH_LANG || "ar" : process.env.FAKE_LOW_LANG || "en";
  const lang = forced || trueLang;
  const text = lang === "ar" ? process.env.FAKE_AR_TEXT || "الحمد لله" : lang === "en" ? `This is English sentence ${++k}.` : lang === "ur" ? "اردو" : `Esta es la frase ${lang} ${++k}.`;
  const dur = fs.statSync(f).size / 32000;
  // like the real engine: forcing the wrong language gives a poor-confidence result
  const logprob = forced && forced !== trueLang ? -1.6 : -0.2;
  const seg = { id: 0, start: 0, end: dur, text, avg_logprob: logprob, no_speech_prob: 0.01 };
  if (argv.includes("--word_timestamps") && process.env.FAKE_BLOCK_WORDS && fs.existsSync(process.env.FAKE_BLOCK_WORDS)) {
    const map = JSON.parse(fs.readFileSync(process.env.FAKE_BLOCK_WORDS, "utf8"));
    const key = path.parse(f).name.replace(/_16k$/, "");
    if (map[key]) { seg.words = map[key].map((w) => ({ word: w.word, start: w.start, end: w.end, probability: 0.9 })); seg.text = map[key].map((w) => w.word).join(" "); }
  }
  if (process.env.FAKE_CHUNK_TEXT && fs.existsSync(process.env.FAKE_CHUNK_TEXT)) {
    const t2 = JSON.parse(fs.readFileSync(process.env.FAKE_CHUNK_TEXT, "utf8"))[path.parse(f).name];
    if (t2) { seg.text = t2; }
  }
  const out = { text: seg.text, segments: [seg] };
  if (forced || !process.env.FAKE_NO_LANG) out.language = lang; // FAKE_NO_LANG=1 → unforced runs omit "language"
  fs.writeFileSync(path.join(outDir, `${path.parse(f).name}.json`), JSON.stringify(out));
  console.log(`[fake] ${f} -> ${lang}`);
}
