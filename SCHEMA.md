# SCHEMA — data contracts of Awasil Dub CLI (v1.7.0)

Every file the tool reads or writes by itself. A change to any of these is a change to the contract: bump the version, say so in `CHANGELOG.md`
(under "Notes"), and keep reading the old shape where an older job folder may still hold it.

## 1. Job folder
```
Jobs/<YYYY-MM-DD>_<slug>/
  review.txt          the human-edited transcript (grammar in §2)
  translation_request[_partN].txt   what is sent to the AI (rebuilt on every run of step 2)
  translation_ur.txt  the AI's reply (+ .prev.txt backup). Created by step 2 with ONE line, `past here` (the exact wording), if it does not exist; never written over
                      afterwards (empty or full). The placeholder line is never a translation, wherever it is left; a file holding only it counts as "not filled yet".
  output/             dub_ur_<source>[_<copy>]_<style>[_slowed].mp3/.mp4 · <same>_lipsync.mp4 · timing_report.txt   (v1.0.0: no test_dub.mp3 any more — one left by an older version is removed when step 3 finishes successfully)
  tts/                uXXXX.txt → uXXXX.mp3|wav · _manifest.json · _voice.json (§8b) · _stale/ · helper scripts   (the person works here: audio goes here; tts/_vc/ = the copied voice, to compare)
  tts/blocks/         B01.txt → B01.<audio> · B01.cuts.txt · _manifest.json · _stale/
  tts/_vc/            converted sentences uXXXX.wav · _manifest.json · _stale/   (§8c; both voice-copy engines)
  # Top of the folder: only what the user reads, edits, pastes into or takes away (review.txt · translation_* · tts/ · output/). tts/ stays OUTSIDE operations/ on purpose: the person works in it and compares tts/_vc.
  operations/         EVERYTHING ELSE — the user never opens it (v0.12.0; lipsync/ moved in at v1.0.0)
    job.json            { id, sourcePath, duration, status, langs, analysisClean, voiceCopy, mixStyle, slowed, renamedFrom?, silenceDb?, stats?, createdAt, updatedAt } — see "job.json fields" below
    original_audio.wav  48 kHz stereo s16 — the base of every output
    units.raw.json      units exactly as produced by step 1, BEFORE the automatic split (used to read the text of hidden Arabic lines)
    units.json          validated units after step 2 (§3)
    lines.json          { items: [...] } the script, written at the end of step 2 (§4)
    timeline.json       ordered events (§6)
    plan_fit.json       the final schedule (§7)
    lipsync/            seg_001.mp4 · seg_001_audio.mp3 · segments.json · README.txt · done/   (§9; the tool prints the full path whenever the by-hand route needs it)
    work/               scratch: chunks, per-pass engine output, ur_raw/, autofix/, dub_fit.wav (the lossless final mix), review.before_*.txt backups
```
Code: every path goes through `jobPath(job, name, …)` (`src/jobs.js`): the names `job.json · original_audio.wav · units.raw.json · units.json · lines.json · timeline.json · plan_fit.json · work · lipsync` are routed to `operations/`, every other name to the top. A job made by an older version is **tidied** the first time a step lists jobs (`tidyAllJobs`): the files are *moved* (never copied over, never deleted; a name already present in `operations/` is left alone, and a file that cannot be moved is still found at its old place).

`status` ∈ `created → transcribed → reviewed → prompted → dubbed` (never goes backwards; later steps check `statusAtLeast`).

**job.json fields added in v1.0.0**
- `analysisClean` — `"off" | "wind" | "noise"`: the cleaning applied to the 16 kHz *analysis copy* made by step 1 (never to `original_audio.wav`, the kept Arabic or the final mix).
- `voiceCopy` — `null` or `{ engine:"seedvc"|"meanvc2", converted, total }`, written by step 3.
- `mixStyle` — `"standard" | "natgeo"` (step 3).
- `slowed` — `null` or `{ windows, minFactor, addedSec }`: the picture was slowed in `windows` places (never below `minFactor`), `addedSec` seconds longer.
- `renamedFrom` — set when the folder was renamed by hand: **the folder name is the job's id**; `loadJob(id)` corrects `job.id`, keeps the old one here and saves.
- The label shown in the job lists comes from `statusLabel(job)`: `Dubbed · voice copied (MeanVC2) · National Geographic style · picture slowed in places · lip-sync` — an extra appears only when it really happened (`dub_fit_lipsync.mp4` exists for «lip-sync»).

## 2. review.txt
One line per stretch: `[mm:ss.mmm - mm:ss.mmm] LANG[?] | text`
- times: `mm:ss.mmm` or `h:mm:ss.mmm` or plain seconds; minutes may exceed 59. `end > start`; lines may not overlap (an overlap with an `AR` line is an error).
- `LANG` ∈ the two-letter tag of the **language to dub** (default `EN`; e.g. `ES` for Spanish — replaced by Urdu) · the tag of the **language to ignore** (default `AR`; kept untouched; absent when `ignoreLang` is `off`) · `UR` (kept untouched) · `QR` (v1.5.5: a recognised Quranic verse, kept untouched, text shown — see "v1.5.5 additions"). The header of each review file explains the tags of that job. Inside the tool the roles stay `en` (dubbed) and `ar` (ignored) — see `job.json` → `langs`.
- `?` = the tool is unsure. It survives a rewrite of the file; the user removes it after checking.
- **v1.0.0:** the text of the ignored language is NEVER printed: every run of letters in its script (Arabic, Han, Hangul, Devanagari, Cyrillic, Thai) becomes `…` — in confident lines, in `?` lines and inside a dubbed-language line; letters typed or pasted there later become `…` too (`maskIgnoredScript`). `…` reads back as an empty text. The repair of mixed lines reads the text unmasked (`mask:false`) because it must SEE the Arabic letters inside a dubbed-language line.
- `EN` text `???` is an **error** (a line added for uncovered sound that was not filled in). An empty `EN` text is ignored with a warning.
- `#` starts a comment; blank lines are ignored.

## 3. units
`{ id:"u001", lang:"en"|"ar"|"ur", start, end, text, uncertain }` (seconds, ids renumbered after every rewrite).

## 4. lines.json
`{ items:[ {kind:"line", id:"L001", unitId, start, end, text, enSec} | {kind:"keep", id:"K001", lang, start, end, text} ] }`
One `line` per English unit (1:1 with its original span). In the AI request a line spoken in ≤ `shortLineSec` is shown as `[L004] (SHORT 0.4 s) text`; the marker lives only in the request file, not in `lines.json`. `keep` items reach the AI only as `>>> ARABIC RECITATION (stays as recorded)[: text]` context lines.

## 5. Translation reply
One `[L001] <Urdu>` per `line`. Accepted: markdown fences, bold, `L001:` / `[ L 2 ]` prefixes, wrapped lines; echoed `>>>`/`===`/`---` lines and stray `[AR1]`-style tokens are dropped.
**Joined lines (v1.2.2):** with `joinGapSec` > 0, `buildScript` already folds English units that follow each other within that gap (no `keep` between, at most `joinMaxLines` units / `joinMaxSec` seconds) into ONE line: `start` of the first, `end` of the last, `text` joined with a space, plus `joined` (number of units) and `unitIds`. So 1:1 with the original span no longer holds for joined lines.

**Merge mark (v1.0.0):** `[L004] =` means *this line is merged into the line before it* (the AI writes the whole merged Urdu sentence on the first line of the group). `checkMerges` accepts it only for neighbouring lines with nothing between them, at least one of the pair spoken in ≤ `shortLineSec` (1.5 s), with at most `mergeMaxGapSec` (1.0 s) of silence between them, in groups of at most 5; a first line cannot be `=`. Otherwise it is an error and nothing is written.
Errors (nothing is written): a missing line, an empty text (a lone `=` is not an empty text). Warnings: Latin letters or digits left in the Urdu; ids that are not lines.

## 6. timeline.json
`[ {id:"p0001", type:"ur", lineId, ttsId:"u0001", text, start, end, mergedLineIds?} | {id, type:"keep", lang, start, end} ]` — original timeline, English span in `start/end`.
v1.0.0: a line merged with `=` gets no event of its own: the event of the line before it grows (`start` of the first → `end` of the last; the little silence between them is muted with them), keeps the ONE Urdu text, and lists the folded lines in `mergedLineIds`. When the picture was slowed, `timeline.json` is rewritten on the **warped** timeline (the one the dub and the slowed video really have) so lip-sync cuts its clips right.

## 7. plan_fit.json
`{ audioDuration, plan:[ {ttsId, lineId, origStart, origEnd, nextStart, start, end, maxEnd, tempo, status, cutSec, overlapSec, needTempo, rawDur, enSec, slot, borrowedSec} ], slowed:[ {start, end, factor, eventId} ], mixStyle }`
`audioDuration` = the length of the dub (the original's plus what the slowed picture added — never more than the picture). `status` ∈ `ok · sped · tight · borrowed · spill · cut`: `tight` = the pause before the recitation shrank but stayed ≥ the floor; **`borrowed` (v1.0.0)** = it fits only because it took part of the silence around it (`borrowedSec`, at most half of the shorter silence, then half of the other). `start/end` are where the clip actually sits after speed-up and borrowing; `maxEnd` is set only for a clip cut at the wall. The order of fitting: speed-up to `tempoCap` → slowed picture (`slowed`, factor ≥ `videoSlowMin`) → borrowed silence → cut.
`slowed` is `[]` when the picture was not slowed; `mixStyle` is `"standard"` or `"natgeo"` (the National Geographic style: the original is attenuated `natgeoBackgroundLu` LU under the Urdu instead of muted, then the mix is normalised to `natgeoTargetLufs` with a true-peak ceiling `natgeoTruePeakDb`).

## 8. tts and blocks
- `tts/_manifest.json`: `{ "u0001": "<sha1[:12] of its text>" }` — audio whose text changed is moved to `tts/_stale/`.
- `tts/blocks/_manifest.json`: `{ "B01": { hash, pieces:[ttsId…] } }`.
- `B01.cuts.txt`: `uXXXX  mm:ss.mmm - mm:ss.mmm  OK|CHECK | text` — editable; ids complete, no overlaps, times inside the audio.

## 8b. tts/_voice.json — the voice fingerprint (v0.9.0)
Written at the first API generation, from exactly what is sent; compared at every later one. A difference with audio from the old voice present stops the run (regenerate all → old audio to `tts/_stale/`, or restore the recorded settings). No secret is ever in it.
- Fish Audio: `{ provider:"fishaudio", model, referenceId, baseUrl, format:"mp3", bitrate:128, params:{temperature,top_p,latency,prosody}|null, createdAt }` (`params` only on the cloud)
- ElevenLabs: `{ provider:"elevenlabs", model, voiceId, format:"mp3_44100_128", seed, createdAt }`
- Azure: `{ provider:"azure", voice, rate, region, format, createdAt }`
`createdAt` is not compared.

## 8c. Voice conversion — `tts/_vc/` and `work/voice_ref.wav` (v0.10.0; two engines since v1.0.0)
Engine = `voiceEngine` (`seedvc` default | `meanvc2`). Both write the same `tts/_vc/` files and use the same manifest; the fingerprint includes the engine and its model when the engine is not Seed-VC (a result made by Seed-VC keeps its old fingerprint, so nothing converted before v1.0.0 is redone), so changing the engine converts again. MeanVC2 runs the `audio.cpp` program (`audiocpp_cli`, backend `meanvcBackend`) with the GGUF model on the processor; its folder is `meanvcDir`.
- `work/voice_ref.wav`: the reference voice for Seed-VC — mono WAV, 24 kHz, 15–25 s (never less than 5 s), cut from `original_audio.wav` out of 1–3 clean English lines with 0.2 s of silence between them. Or the file named by `voiceRefFile`. Replace/delete it freely: the fingerprint notices.
- `tts/_vc/uXXXX.wav`: the converted sentence (mono, PCM). The source `tts/uXXXX.*` is never changed or removed.
- `tts/_vc/_manifest.json`: `{ "u0001": { "fp": "<sha1[:16] of source audio bytes + reference bytes + steps + cfg + length>" } }`. A result is used only while its fingerprint matches; otherwise it is moved to `tts/_vc/_stale/` and converted again.
- `tts/_vc/_tmp/` exists only while a sentence is being converted.
- Seed-VC is called per sentence: `inference.py --source <wav> --target <voice_ref.wav> --output <tmp dir> --diffusion-steps <vcSteps> --length-adjust 1.0 --inference-cfg-rate 0.7` (+ `--fp16 False` on CPU), run with the Seed-VC folder as the working directory. The output file name is not documented, so the tool takes the audio file Seed-VC wrote into that empty temp folder.

## 9. lipsync
The folder is `Jobs/<id>/operations/lipsync/` (v1.0.0; in a job made by an older version it is moved there, and a folder that cannot be moved is still found at its old place). Below, paths are relative to it.
`lipsync/segments.json`: `{ source, width, height, fps, segments:[ {n, start, end, clips:[ttsId…], file:"seg_001.mp4", audio:"seg_001_audio.mp3", duration} ] }`.
A returned clip is `lipsync/done/seg_001.<mp4|mov|mkv|webm>` — **same stem**. A segment never overlaps kept speech.

`lipsync/_jobs.json` (v0.11.0, the automatic route): `{ provider, model, jobs: { "seg_001": { jobId, status: "pending|processing|completed|failed|noop", submittedAt, error? } } }`. It holds **no key**. A clip with a `jobId` is polled again, never created twice; a changed provider or model starts a new list. Cutting the clips again deletes it (after a question).
Results go to `lipsync/done/seg_NNN.mp4` (the same names as a by-hand return).

## 10. Settings (`settings.json` beside the tool; defaults from `src/config.js`)
| key | type | default |
|---|---|---|
| `settingsVersion` | number | `5` |
| `whisperModel` | string | `"large-v3"` |
| `detectModel` | string | `"large-v3"` |
| `analysisClean` | string | `"off"` |
| `speedHints` | object | `{}` |
| `dubLang` | string | `"en"` |
| `ignoreLang` | string | `"ar"` |
| `ignoreQuran` | boolean | `false` |
| `welcomeDone` | boolean | `false` |
| `voiceProfile` | string | `""` |
| `vocabulary` | string | `"Quran, ayah, ayat, surah, tajweed, Allah, Prophet Muhammad, sunnah, waqf, madd, ghunn…"` |
| `lipsyncPadSec` | number | `0.25` |
| `lipsyncMergeGapSec` | number | `1.5` |
| `keepPhrases` | string | `""` |
| `silenceAuto` | boolean | `true` |
| `silenceDb` | number | `-35` |
| `minPauseSec` | number | `0.35` |
| `mergeGapSec` | number | `0.15` |
| `maxChunkSec` | number | `28` |
| `tempoCap` | number | `1.5` |
| `guardSec` | number | `0.06` |
| `shortLineSec` | number | `1.5` |
| `mergeMaxGapSec` | number | `1` |
| `joinGapSec` | number | `0.5` (0 = never join; stretches closer than this become one line) |
| `joinMaxSec` | number | `12` |
| `joinMaxLines` | number | `4` |
| `squeezePauses` | boolean | `true` (shorten the voice's own pauses before speeding it up) |
| `pauseFloorSec` | number | `0.18` |
| `silenceBorrow` | boolean | `true` |
| `videoSlow` | boolean | `true` |
| `videoSlowMin` | number | `0.85` |
| `previewSec` | number | `30` (config default, length of the optional preview; not saved in settings.json) |
| `lastResult` | string | `"video"` |
| `voiceCheck` | string | `"auto"` |
| `mixStyle` | string | `"standard"` |
| `natgeoBackgroundLu` | number | `15` |
| `targetLang` | string | `"ur"` (also `fa`, `ru`, `en`; only Urdu tested) |
| `fillShort` | boolean | `true` (set `false`: do not slow short clips) |
| `toneMatch` | boolean | `true` (set `false`: no EQ for local/own voices) |
| `toneMatchApi` | boolean | `false` (the last answer for API voices) |
| `roomMatch` | boolean | `true` (set `false`: no reverb) |
| `noiseMatch` | boolean | `true` (set `false`: no room tone under muted spans) |
| `elevenlabsVoiceChosen` | boolean | `false` (true once a voice was chosen/cloned) |
| `wav2lipDir` | string | `""` (empty = the per-user models folder, `<modelsHome>/wav2lip`; its Python environment is `wav2lip-env` beside it) |
| `wav2lipCommit` | string | `""` (empty = the pinned version; a value is checked out on a fresh download) |
| `wav2lipRepo` | string | `""` (empty = the official repository; set to your own fork) |
| `wav2lipQuality` | string | `"high"` (`standard` / `high` / `maximum`) |
| `wav2lipEnhance` | string | `"high"` (`off` / `standard` 0.5 / `high` 0.7 / `maximum` 1.0 = GFPGAN restoration weight; an old saved `"on"` means `high`; needs its packages and weights, installed on first use) |
| `latentSyncDir` | string | `""` (empty = the per-user models folder) |
| `latentSyncCommit` | string | `""` (empty = the pinned version) |
| `latentSyncRepo` | string | `""` (empty = the official repository; set to your own fork) |
| `natgeoTargetLufs` | number | `-24` |
| `natgeoTruePeakDb` | number | `-2` |
| `pauseBetweenSec` | number | `0.3` |
| `pauseBeforeRecitationSec` | number | `0.45` |
| `pauseBeforeRecitationMinSec` | number | `0.15` |
| `pauseAfterRecitationSec` | number | `0.3` |
| `ttsVoice` | string | `"ur-PK-AsadNeural"` |
| `ttsRate` | string | `"+0%"` |
| `promptPartChars` | number | `4000` |
| `blockChars` | number | `2999` |
| `blockUseAsr` | boolean | `true` |
| `blockSplitModel` | string | `"large-v3"` |
| `blockSilenceDb` | number | `-40` |
| `translateProvider` | object | `null` |
| `claudeModel` | string | `"claude-sonnet-5-5"` |
| `deepseekModel` | string | `"deepseek-chat"` |
| `kimiModel` | string | `"moonshot-v1-128k"` |
| `ollamaModel` | string | `"llama3.1"` |
| `ollamaUrl` | string | `"http://localhost:11434"` |
| `ttsProvider` | object | `null` |
| `elevenlabsVoiceId` | string | `"JBFqnCBsd6RMkjVDRZzb"` |
| `elevenlabsModel` | string | `"eleven_v3"` |
| `fishModel` | string | `"s2.1-pro-free"` |
| `fishBaseUrl` | string | `"https://api.fish.audio"` |
| `fishLocalDir` | string | `""` (empty = `<modelsHome>/fish-s2-pro`) |
| `fishReferenceId` | string | `""` |
| `azureRegion` | string | `""` |
| `azureVoice` | string | `"ur-PK-AsadNeural"` |
| `azureRate` | string | `"+0%"` |
| `voiceConvert` | string | `"ask"` |
| `voiceRefFile` | string | `""` |
| `seedVcDir` | string | `""` (empty = `<modelsHome>/seed-vc`) |
| `seedVcCommit` | string | `""` (empty = the pinned version) |
| `seedVcRepo` | string | `""` (empty = the official repository; set to your own fork) |
| `vcSteps` | number | `25` |
| `voiceEngine` | string | `"seedvc"` |
| `meanvcDir` | string | `""` (empty = `<modelsHome>/meanvc2`) |
| `meanvcExe` | string | `""` |
| `meanvcModel` | string | `""` |
| `meanvcBackend` | string | `"cpu"` |
| `installedByTool` | object | `{}` |
| `lipsyncProvider` | string | `"heygen"` |
| `lipsyncModel` | string | `"lipsync-2"` |
| `lipsyncBaseUrl` | string | `"https://api.sync.so"` |
| `heygenBaseUrl` | string | `"https://api.heygen.com"` |
| `lipsyncMaxSegSec` | number | `0` |
| `lipsyncMaxWaitMin` | number | `30` |
| `spinner` | string | `"braille"` |

Notes (v1.0.0): `settingsVersion` 5 — a saved `whisperModel` / `detectModel` / `blockSplitModel` of `tiny`/`base`/`small` (and their `.en` forms) becomes `medium` once (only `large-v3` and `medium` are offered; `config.whisper.modelChoices`). `analysisClean` — the last answer to step 1's cleaning question (`off` · `wind` = high-pass 120 Hz · `noise` = high-pass + `afftdn` + low-pass 7 kHz), applied to the analysis copy only. `shortLineSec` / `mergeMaxGapSec` — when a line is marked `SHORT` for the AI and how far apart two lines may be to be merged. `silenceBorrow` — the last resort before a sentence is cut (up to half of the shorter silence next to it, then half of the other). `videoSlow` / `videoSlowMin` — the picture may be slowed down to ×`videoSlowMin` (never below ×0.5 whatever is typed; menu limit 0.5–0.99) where the Urdu still does not fit at `tempoCap`; video results only; the last answer is the next default. `lastResult` (`video`|`audio`), `voiceCheck` (`auto` = convert everything without stopping | `listen` = stop after ONE sentence), `mixStyle` — the last answers of the single stop at the start of step 3. `natgeo*` — the National Geographic style numbers (the official spec was not found; these are public broadcast values and research: 12 LU under the Urdu, −24 LUFS, true peak ≤ −2 dBTP). `voiceEngine` / `meanvc*` — the second voice-copy engine (`meanvcBackend` ∈ `cpu · vulkan · cuda · best`; the tool downloads only the CPU package). `installedByTool` — things the TOOL installed outside its own folders (e.g. `{ python310: true }` after a Windows winget install), so Settings → Downloads and disk space can show the removal command. The shutdown choice is never saved (asked every run, default «do nothing»).

Notes (v1.2.0): models folder. `modelsHome` = `AWASIL_MODELS_DIR` if set, else `<per-user data folder>/models` (Windows `%LOCALAPPDATA%\AwasilDubCLI`, macOS `~/Library/Application Support/AwasilDubCLI`, Linux `$XDG_DATA_HOME` or `~/.local/share/awasil-dub-cli`). A folder setting that is empty or still the old `models/<name>` means "not chosen": an existing `<tool folder>/models/<name>` keeps being used, otherwise the per-user folder is used. A typed absolute path always wins.

Notes (v0.15.0): `pauseBetweenSec` (0.3) · `pauseBeforeRecitationSec` (0.45) · `pauseBeforeRecitationMinSec` (0.15, the floor when the cap is reached) · `pauseAfterRecitationSec` (0.3) replace `minGapSec`, which is deleted from an older settings file (`settingsVersion` 4). `captionsTool` — the settings of STEP 4 *Video editing* (see §12). A packaged copy of Seed-VC's list: `<seedVcDir>/requirements-awasil.txt` (written by the installer; `resemblyzer` left out).

Notes (v0.14.0): `tempoCap` default 1.5 (was 1.35; a saved 1.35 is replaced once, settings version 3). Seed-VC's Python lives in `models/seed-vc-env` (a venv beside `seedVcDir`, made from Python 3.10 → 3.11 → 3.12; the tool checks it first, then the usual Pythons).

Notes (v0.10.0): `voiceConvert` — `"ask"` (asked once per run) · `"on"` · `"off"` ("Never"); "Yes" stores `"on"`, and even then ONE sentence is converted and listened to first when nothing is converted yet. `voiceRefFile` — your own reference recording (empty = cut from the video). `seedVcDir` — relative to the tool's folder. `seedVcCommit` — the commit that was downloaded first; a later install checks it out again, and a different folder version prints a warning. `vcSteps` — diffusion steps (25 default; 30–50 best quality; 4–10 fastest). Notes (v0.9.0): the table is generated from `config.defaults`. `settingsVersion` — a saved file with an older value is upgraded once (`migrateSettings`): a Whisper model equal to the OLD default (medium / small / medium) becomes `large-v3`; any other value is the user's choice and stays. `speedHints` — `{ "<model>": <audio seconds per second of work> }`, measured by step 1, used only for the first time estimate of the next run. `spinner` — `"braille"` or `"ascii"`. `blockChars` is the limit of a block's text in characters (code points); a block is longer only when ONE piece alone is longer.

Notes (v0.11.0): `lipsyncProvider` — `heygen` · `syncso` · `elevenlabs` (manual steps only). `lipsyncModel` — the last model chosen (Sync's names come from its own list; HeyGen has `speed` and `precision`). `lipsyncMaxSegSec` — longest clip in seconds, 0 = no limit; one sentence is never cut, so a longer sentence stays whole. `lipsyncMaxWaitMin` — how long to wait for ONE clip before leaving it pending.

## 11. Keys and environment
- Keys: environment variables first (`ELEVENLABS_API_KEY`, `FISH_API_KEY`, `AZURE_SPEECH_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `KIMI_API_KEY`, `SYNC_API_KEY`, `HEYGEN_API_KEY`), else the encrypted keys store (see *v1.5.4 additions*; a readable `apiKeys` object left by an older version in `~/.awasil-cli-settings.json` is migrated, then removed). OpenAI/ChatGPT is blocked everywhere.
- `DUB_SPINNER` (`braille`|`ascii`, wins over the setting), `WHISPER_PROGRESS_MS` (how often finished files are counted for the time estimate; default 1000).
- `WHISPER_BIN`, `FFMPEG_BIN`, `FFPROBE_BIN`, `JOBS_DIR`, `DUB_SETTINGS_PATH`, `AWASIL_SETTINGS_PATH`, `DUB_PYTHON`, `DUB_HTTP_TIMEOUT_MS`, `DUB_HTTP_RETRIES`, `DUB_RETRY_DELAY_MS`.

## 8d. Source languages and saved voices (v0.13.0)
- `dubLang` — Whisper code of the speech that is **translated and dubbed into Urdu** (default `en`). One of the 18 languages of `src/pipeline/languages.js` (every one at or under 10 % error in Whisper's own FLEURS table, large-v2) **plus `ar`** (v1.6.0, `DUB_EXCEPTIONS`: offered although above the limit). Never `ur` (Urdu is the target).
- `ignoreLang` — Whisper code of the speech that **stays untouched** (default `ar`), or `off` = the whole recording is dubbed, no language detection. Must differ from `dubLang` (v1.6.0: when both hold the same code, `resolveLangs` treats it as `off`). v1.0.0: ignorable when its error is ≤ 10 % **or its script differs from the dubbed language's script** (so `ar`, `zh`, `ko`, `hi`, `he`, `el`, `th` … are allowed next to a Latin-script `dubLang`); Urdu never. 27 languages with the default `en`.
- `job.json` → `langs: { dub, ignore }` — the pair used by step 1 of that job; later steps read it from there, so changing the settings afterwards never changes an existing job.
- `voices/<name>/reference.wav` (mono, 24 kHz) + `voices/<name>/voice.json` `{ name, seconds, note, createdAt }` — a saved voice for Seed-VC (folder: `VOICES_DIR`, default `voices/` beside the tool; never zipped). `voiceProfile` = the name of the default saved voice (empty = none). Reference priority: `voiceRefFile` (own file) → `voiceProfile` → cut from the video. Replacing a saved voice changes the Seed-VC fingerprint, so already converted sentences are redone (old ones move to `tts/_vc/_stale/`).


## 12. Video editing — Awasil Captions (v0.15.0)
Folders (relative to the tool's folder): `Captions/` = what you take away (`<name>_captioned.mp4`, `<name>_clipN.mp4`, `<name>.<lang>.srt`, `preview.png`; the folder is `captionsTool.export.outputDir`) · `Captions/operations/` = internal (transcript cache, `.ass` files, `<name>.<lang>.edit.srt`) — never edit. `fonts/` (font files + `<slug>.preset.json`) and `themes/*.json` stay beside `src/`.

**Settings — `settings.json` → `"captionsTool"`** (defaults in `src/captions/settings.js`, `DEFAULT_SETTINGS`; unknown keys are dropped, wrong types fall back to defaults). It does NOT store: the API keys (shared key file, §11 — provider names there: `anthropic` → `claude`, `deepseek`), the Whisper model (`whisperModel`, the tool-wide setting) and the ffmpeg / ffprobe paths (`FFMPEG_BIN` / `FFPROBE_BIN`). Stored: `provider`, `providers.*.model/baseUrl`, `whisper.device` (`cpu` | `cuda`), `whisper.language` (default `ar`; `auto` = detect), `captions.{style,frame,font,safeMargin,manualArabicShaping}`, `export.*`, `fontsDir`, `themesDir`, `llmMaxRetries`. `whisper.command` is `""` = found like steps 1–3 (`resolveWhisperInvocation`).

**Cue** (internal transcript model)
```json
{ "id": 1, "start": 1.2, "end": 3.9, "text": "…", "quran": true, "words": [{ "word": "…", "start": 1.2, "end": 1.6 }] }
```
`quran` is optional (true = Quran verse: Quran font, line height 1.8). It survives manual edits (matched by time); a line containing ﴿ or ﴾ is treated as a verse. Times in seconds. After an edit that keeps the word count, word times are kept; otherwise the cue span is split proportionally to word length. Translations keep the source cue timing.

**SRT exchange file** — standard SRT: manual review (`Captions/operations/<name>.<lang>.edit.srt`), importing a ready translation, and the sidecar output (`Captions/<name>_captioned.<lang>.srt`). Edited cues are matched to originals by start/end time (rounded to 10 ms).

**Transcript cache** — `Captions/operations/transcript-<key>.json` = `{ "words": [...], "language": "ur" }`. Key = sha1(path | size | mtime | language | whisper model).

**Videos offered on the first screen** (`src/captions/dubbed.js`): for each job, every `Jobs/<id>/output/dub_*.mp4` (lip-synced ones first; the label is read from the name, e.g. "Urdu dub · local Urdu model · voice copied with Seed-VC · National Geographic style · picture slowed") — v1.0.0 update: names come from `src/pipeline/naming.js`; `job.json` keeps `dubBase` (the newest dub's name) and `ttsSource`. (Output names of captioned videos: `<jobId>_<dub name>`.)

**Font entries** — `captions.font` holds an **entry id**; there are no global size / colour / shadow / position / words-per-line settings. Ids: `system` · `amiri` (Amiri Bold + Amiri Quran, found by internal family name; bundled in `fonts/`; default size 7 %) · `file:<name inside fonts/>` · `user:<slug>`. `system`, `amiri` and every `file:*` entry are **locked** (never editable or deletable, enforced in code: `PresetError` code `locked`). `captions.style` (how words appear) and `captions.frame` stay direct choices. `captions.safeMargin` (default 0.2) = fraction of width (each side) and height (bottom) where no caption ink may appear.

**User font — `fonts/<slug>.preset.json`** (made from the tool; the name must be new, case-insensitively)
```json
{ "version": 1, "name": "My Gold",
  "font": "@amiri",            // base: "" system | "@amiri" profile | a file name in fonts/
  "quranFont": "",             // "" = same as caption/profile default | a file name in fonts/
  "size": 5.8,                 // % of the video's shorter side, 2–15
  "colors": { "text": "#FFFFFF", "active": "#FFD21F", "outline": "#000000", "marker": "#FFD21F", "pillText": "#111111" },
  "outlineWidth": 4,           // 0–20
  "shadow": 2,                 // 0–10
  "box": null,                 // or { "color": "#000000", "opacity": 0.6, "padX": 0.5, "padY": 0.18, "radius": 0.35 } (multiples of font size)
  "lineHeight": { "caption": 1.2, "quran": 1.8 },   // 0.8–3
  "position": "bottom",        // bottom | center | top
  "maxWordsPerLine": 4         // 1–10 (word-level styles)
}
```
Invalid files are reported as warnings and skipped. Whatever the values, the safe area is enforced (box padding is clamped, over-wide words shrink).

**Theme — `themes/*.json`** (starting colours only; they seed the colours / outline / shadow / box of a **new** font)
```json
{ "id": "gold", "name": { "ar": "…", "en": "…" },
  "text": "#FFFFFF", "active": "#FFD21F", "outline": "#000000", "outlineWidth": 4, "shadow": 2,
  "pillText": "#111111", "marker": "#FFD21F",
  "box": { "color": "#000000", "opacity": 0.6, "padX": 0.5, "padY": 0.18, "radius": 0.35 } }
```
Required: `id`, `text`, `active` (#RRGGBB). `box` is optional. The `ar` name is kept in the files for the stand-alone tool; the interface shows `en`.

**AI contract** — translation: reply `{"translations":[{"id":1,"text":"…"}]}`, every input id exactly once, non-empty. Clips: reply `{"clips":[{"title","hook","start_time","end_time","reason"}]}` (seconds, snapped to caption-line boundaries). Invalid JSON → the model is asked again (up to `llmMaxRetries`), then a clear error; content is never repaired silently.

## v1.1.0 additions
- `settings.json`: `targetLang` (`ur` default | `fa` | `ru` | `en`).
- `job.json`: `targetLang` — the target of this job; step 3 refuses to run when it differs from the setting.
- File names: `dub_<targetLang>_<source>[_<copy>]_<style>[_slowed]`.
- `tts/_vc/_error_<id>.log`: full output of a failed voice-copy run.
- `--answers FILE`: JSON list `[{match, value, repeat?}]` or `{answers, onMissing}`.


## v1.3.0 additions

- `settings.json`: `autoPlan` (`null` or `{translateProvider, voiceProvider, lipsync: "none"|"wav2lip"|"service", lipsyncProvider}`), `autoMaxUsd` (number), `mixStyle` may be `"news"`, `newsBackgroundLu` (optional number), `wav2lipEnhance` default `"off"`, `wav2lipQuality` default `"maximum"`, `settingsVersion` 6 (a saved old default `high` for either Wav2Lip setting is replaced once; any other value stays).
- `job.json`: `lipsyncRuns` = `{ "<video file name>": { engine, … } }` — what each lip-synced video was made with (`engine`, and `enhance`/`quality` for Wav2Lip, `version` for LatentSync, `model` for a service).
- `work/resume.json` (transcription): a fingerprint of the source file, the chunks and the settings the finished passes depend on.
- `lipsync/_cache/stage1/<key>/` (`000000.png` … face crops, `boxes.json` written last) and `lipsync/_cache/final/<key>/<file>`; keys are content hashes. Nothing in `_cache` is deleted by the tool.
- `output/old_drafts/` receives a leftover `test_dub.mp3` instead of deleting it.


## v1.4.0 additions

- No data-format changes. New files in the tool's folder: `Install.bat`, `install.ps1`, `scripts/setup.mjs`, `Awasil Dub.bat`, `.gitattributes` (keeps the Windows files' line endings). Environment variable `AWASIL_SETUP_DRYRUN=1` makes `scripts/setup.mjs` print what is missing and change nothing.


## v1.5.0 additions

- No data-format changes. New command-line flag `--web`. Web endpoints (all need the `t` key printed at start; only `127.0.0.1`): `GET /` page, `GET /events` (server-sent events: `snapshot`, `line`, `status`, `ask`, `ask-closed`, `bye`), `POST /api/answer {id, value}` (a menu answer is the INDEX of the option; values stay in the tool), `GET /api/log` (the full transcript as text), `GET /api/ls?dir=&ext=` (folder listing; never file contents).
- New start files: `Awasil Dub.bat` now starts with `--web`; `Awasil Dub (terminal).bat` is the previous behaviour.


## v1.5.1 additions

- Command-line flag `--agent`. Folder `agent/` (next to `package.json`): `task.json` (one object: `{action, …}`; actions `dub`, `check`, `get-settings`, `set-settings`, `set-key`, `list-jobs`, `list-results`, `version-check`, `update`, `menu`), `answer.json` (`{id, value}`; a menu answer is the option's index), `state.json` (`{tool, version, mode:"agent", updated, busy, task, working, question:{id,type,message,choices:[{index,name,blocked?}],default,howToAnswer}|null, lastError, queuedTasks, lastResult, lastLines, files}`), `transcript.txt`, and the moved copies in `tasks/`, `answers/`, `rejected/`. A `set-key` task's value is stored as `********`.
- New start file `Awasil Dub (agent).bat` and the assistant's manual `AGENT.md`.

## v1.5.3 additions

- Setting `targetEngine`: `"local"` (the free model on this computer; default) | `"api"` (the provider and model saved with the language: `ttsProvider` + `elevenlabsModel` / `fishModel`). `targetLang` accepts any code of `src/pipeline/voiceCatalog.js` (`LANGS`); `ignoreLang` is set to `"off"` when the target equals it.
- Job field `kind: "text"` (a job made by Text to voice: status stays `created`; the video steps skip it). Files: `input.txt` (the text as given), `translation_request.txt` / `translation_ur.txt` (only for a hand translation), `tts/u0001.txt …` (the pieces), `output/voice_<lang>_<source>.mp3`.
- Web session entry `kind: "media"`: `{ media: { items: [{ label, job, file, kind: "video"|"audio", name, path }] } }` (at most two items; only files directly in `Jobs/<job>/output/` or the recorded original). Route `POST /api/reveal?t=<key>` with `{ job, file }` (same-origin and key checked; the file must be allowed by the same rule) → `{ ok, path }`; it opens the folder with the file selected on the computer that runs the tool. `GET /api/results` and `GET|HEAD /media` are unchanged.
- Live language lists: ElevenLabs `GET /v1/models` (`[{ model_id, languages:[{ language_id }] }]`) and Azure `GET https://<region>.tts.speech.microsoft.com/cognitiveservices/voices/list` (`[{ ShortName, Locale }]`), read leniently (`parseElevenModels`, `parseAzureVoices`).

## v1.5.2 additions

- Agent actions `list-results` (→ `{jobs:[{id, folder, original, results:[{file, path, what, kind, bytes}]}]}`) and `update` (`{apply?: boolean}` → `{ok, text, state, latest, changes[], restartNeeded, savedNext[], backupDir}`; without `apply: true` nothing is changed).
- Web server routes (all need the key `t`): `GET /api/results` → `{ok, jobs:[{id, title, original:{name,kind,size}|null, results:[{name, label, kind, size, mtimeMs}]}]}`; `GET|HEAD /media?job=<id>&file=<name>[&dl=1]` — the file as `video/*` or `audio/*` with `Range` support (`206`), `file` is a name in `Jobs/<id>/output/` or `@original` (the job's recorded source). Any other name is `404`.
- Update record `.awasil-update.json` (next to `package.json`): `{version, commit, updatedAt, files:{<path>: <git blob hash>}}` — the hashes of the installed release (the starting point of the next update). `_backup/<from>-to-<to>/` keeps the replaced files with their folder layout; `_update_tmp/` is the temporary download folder (removed after every update). Files of a release that were edited locally are kept and the release's copy is written as `<name>.new` (`<name>.new (2)` …).
- MCP server (`node bin/dub-cli.js --mcp`; `--mcp-config` prints the settings block): JSON-RPC 2.0, one message per line on standard input/output; protocol versions `2025-06-18`, `2025-03-26`, `2024-11-05`; methods `initialize`, `ping`, `tools/list`, `tools/call`. Tools: `awasil_status`, `awasil_check`, `awasil_dub`, `awasil_get_settings`, `awasil_set_settings`, `awasil_set_key`, `awasil_list_jobs`, `awasil_list_results`, `awasil_version_check`, `awasil_update`, `awasil_menu`, `awasil_answer`, `awasil_transcript`. Every tool result is one JSON text: the status document of the agent mode (`busy`, `working`, `question`, `lastResult`, `lastLines`, `next`); `isError` is true when the task failed or the call was refused. One task runs at a time.

## v1.5.4 additions

- **Encrypted stores** (`src/utils/vault.js`, paths in `src/utils/secretStore.js`). Each is one JSON file: `{format:1, alg:"aes-256-gcm", nonce, tag, data}` (base64; a new random 12-byte nonce for every write; the additional authenticated data is `awasil-vault-v1`); `data` decrypts to a JSON object. Written atomically (temporary file + rename). A store that cannot be opened (damaged, another key) is never overwritten: it is moved aside as `<file>.unreadable-<timestamp>`.
  - keys store `<folder of the shared settings path>/.awasil-cli-vault` → `{ keys: { <provider>: "<key>" } }`, shared by every copy of the tool;
  - text store `<settings.json without .json>.vault` (e.g. `settings.vault`) → `{ texts: { <setting>: "<value>" } }`, one per copy of the tool, kept by updates.
- **Key record** `<folder of the shared settings path>/.awasil-cli-vault-key`: `{format:1, kdf:"dpapi"|"file", blob}` — the random 256-bit data key. `dpapi` (Windows): the key wrapped by the Windows account (`ProtectedData`, scope `CurrentUser`, with an application-specific entropy; the data reach PowerShell through environment variables, never the command line); `file`: the key itself in a file readable by its owner only (mode 0600). If PowerShell cannot be used, `file` is used and a warning is shown. A `dpapi` record is refused on another system or account (error code `FOREIGN_KEY`), never replaced.
- **Settings split** (`src/settings.js`): `PRIVATE_TEXT` (typed or pasted values) go to the text store and are absent from `settings.json`; `PLAIN_TEXT` (values chosen from a list, pinned commits) and all numbers/booleans stay in `settings.json`. A value equal to its default is not stored. Every string default is in exactly one list (a test enforces it).
- **Migration:** readable `apiKeys` in the shared settings file and readable private values in `settings.json` are written to the store, read back, compared and only then removed from the old file; everything else in those files is kept. If the store cannot be opened the readable values stay and are still used.
- **Redaction:** `redactSettings` replaces private values with `(set — kept encrypted)` in agent/MCP `get-settings` and `set-settings` answers; archived `set-settings` tasks show `********` for private values (as for `set-key`).
- **Update and uninstall:** `settings.vault` is a protected file for the updater; the uninstall plan lists the keys store and the key record next to the keys file.
- **Automatic mode map:** `planMap({fileName, from, to, translate:{label,api}, voice:{label,api}, lipsync:{label,api}|null})` returns the lines printed before the final confirmation (pure; `src/workflow/autopilotCore.js`).

## v1.5.5 additions

- **Quran text** `src/data/quran-uthmani.txt`: the Tanzil Quran text (Uthmani, version 1.0.2, Creative Commons Attribution 3.0), byte for byte as distributed (CRLF line endings; `.gitattributes` marks it `-text`). Its own copyright block (`#` lines) stays in the file; the terms forbid changing the text. Lines: `sura|aya|text`; 6236 verses. In this file the Basmala is part of the text of verse 1 of every sura except 1 and 9. Read by `src/pipeline/quran.js` (`parseTanzil`, `loadQuran`); nothing writes to it.
- **Settings:** `ignoreQuran` (boolean, default `false`) — only meaningful with `ignoreLang: "off"`: the Quranic verses are the only thing kept as recorded. `welcomeDone` (boolean, default `false`) — the three start questions were asked. Both are booleans, so they stay in `settings.json` (not in the encrypted stores).
- **`job.json` → `langs`:** `{ dub, ignore }` as before, plus `quran: true` **only** when `ignoreQuran` was set for that job (the key is absent otherwise, so older jobs and tests are unchanged).
- **Unit field `quran`** (in `units` while step 1/2 run): `{ ref, partial, coverage, sim }` on a unit whose role is `ar` that was recognised as a verse. `ref` = `sura:aya`, a range `sura:aya-aya` (or `sura:aya-sura:aya`), or several pieces joined with ` + `; `partial` = the passage starts or ends inside a verse (the Basmala in front of verse 1 does not count as inside); `coverage` = the share of the passage's words inside the accepted pieces (≥ 0.8); `sim` = the mean similarity of the matched words. The unit's `text` is replaced by the exact Quran text of the pieces; `uncertain` stays only when `partial`, `coverage < 0.9` or `sim < 0.8`.
- **review.txt, tag `QR`:** `[start - end] QR[?] | ﴿ref﴾ <exact Quran text>`. Same role as `AR` (kept untouched; may not overlap EN lines), but its text is **not masked**. The reference in `﴿ ﴾` (or typed in round brackets) is read back as `quran: {ref}`; a `QR` line without a reference is a kept Arabic unit without a recognised verse (text `…`). When a file has at least one verse line, the last line is a comment `# Quran text: Tanzil Project (https://tanzil.net), Creative Commons Attribution 3.0 — used unmodified.` (`QURAN_CREDIT`). `AR` and `QR` are both read as `ar`; `EN` text that is only Arabic letters stays an error/warning as before.
- **Roles with only the verses kept** (`ignoreLang: "off"` and `ignoreQuran`): the speech engine works with the pair (dubbed language, `ar`) (`engineLangs`), the passages recognised as verses keep role `ar` and tag `QR`, and every other Arabic unit with text goes back to role `en`, `uncertain: true` (`releaseNonVerses`), with a warning. `job.stats` gains `quran` (count), `quranRefs` (list) and `quranBack` (count of passages sent back).
- **Menu choices** may carry a `heading` (`{ heading }` entries, no name and no value, are folded into the next option by `withHeadings`; numbering and answers count real options only). The web page receives `heading` on the first option of a section; `agent/state.json` → `question.choices[].section` carries the same text for assistants. `index` always counts real options.

## v1.6.1 additions

A menu choice may carry `hint` (a short gray explanation shown under the name; also in the agent question view) and `more` (the web page folds such choices behind "Show all"). Neither changes the choice's index or value.

## v1.6.0 additions

- **Dubbing from Arabic:** `dubLang: "ar"` is valid (`DUB_EXCEPTIONS` in `languages.js`). With it nothing is ignored (`ignoreLang` is `off`, or the same code, which `resolveLangs` reads as off); every transcribed line has the role `en` (tag `AR` in `review.txt`), and with `ignoreQuran: true` the recognised recitation becomes role `ar` (tag `QR`). The speech engine works with the pair as it is, so every pass is forced to `ar`. `job.json` → `langs` = `{ "dub": "ar", "ignore": "off", "quran": true }`.
- **Unit field `quran`** is now `{ partial, coverage, sim }` (no `ref`: verse numbers are never stored or shown), plus `embedded: true` on a part that was cut out of a longer line. `partial` = the passage starts or ends inside a verse; `coverage` = the share of the passage's words inside the accepted pieces; `sim` = the mean similarity of the matched words. A recognition with `coverage < 0.9`, `sim < 0.85` or fewer than 4 matched words always has `uncertain: true`. The matcher itself (`matchQuran`) still returns `ref` for the tests and the log; nothing displays it.
- **Text of a `QR` unit:** only the words that were spoken, taken from the Quran text (never the rest of the verse). `matchQuran` modes: `whole` (the passage is recitation: the line is kept as a whole; several verses in a row or from different places give several `pieces`) and `embedded` (a verse inside a longer sentence; at least 5 matched words; the line is cut by `verseSplit.js`).
- **Cut lines (`verseSplit.js`):** a line with an embedded verse becomes speech / verse / speech lines that cover the original times without a gap; the verse part is role `ar` with `quran.embedded: true`, the speech parts keep the role of the line; all are `uncertain: true` and carry `snapped` (the cut fell on a real pause) and `uncertainty` (seconds the cut may be off). Where the cut falls is estimated from the letters of each stretch at the speaker's own pace (measured on the other lines of the job; a recitation is about twice as slow as speech by default) and moved to the nearest pause found with ffmpeg `silencedetect`.
- **review.txt, tag `QR`:** `[start - end] QR[?] | <spoken words, exact Quran text>`. No number, no `﴿ ﴾`. A file written by 1.5.5 (`﴿2:255﴾ …`) is still read: the leading `﴿…﴾` (or `(…)`) with a verse number is dropped (`stripVerseNumber`) and the line becomes `quran: {}`. A `QR` line whose text is `…` is a kept Arabic unit without a recognised verse. The credit comment is written when any `QR` line with text exists.
- **`job.stats`:** `quran` (kept verse stretches, including parts cut out of sentences), `quranSplit` (lines that held a verse inside a sentence), `quranSkipped` (lines not checked because the time budget was spent), `quranBack` (as before). `quranRefs` is gone.
- **Limits in `quran.js` (`LIMITS`):** `maxMs` 1500 per passage, `maxWords` 120 per window (stride 100), a loop guard (30+ words with less than a quarter distinct → no match), a pass budget of 120 s (`markVerses` → `skipped`), `minVote`, `maxPieces` 4, `minMatchedShare` 0.6, `minSolidPiece` 5 / `minSolidTotal` 8 for several pieces, `snapFrom` 5.
- **The request for the AI:** with `ignoreLang: off` and `ignoreQuran`, the paragraph about recordings stays and the marker of a kept line is `>>> QURANIC RECITATION (stays as recorded): <text>` (`recordingMarker`).

## v1.6.2 additions

- `room.reverb` is `{ rt60, wet }`; no impulse response file is written. The effect is the ffmpeg filter `aecho` with unity input and output gain.
- A dubbed sentence whose rendered file peaks below about -60 dBFS stops the render with the error `DUB_SILENT`.
- Yes-or-no answers typed in a terminal are read as text: `y`, `yes`, `غ`, `نعم` / `n`, `no`, `ى`, `لا`.

## v1.7.0 additions
- `captionsTool.export.mode` is gone (the screen decides: **Start** = full video, **Short clips** = clips). New: `captionsTool.export.clipsVertical` (default `true`, short clips are 9:16; the saved caption frame is not changed). `export.quality`, `export.saveSrt`, `export.clipMin` and `export.clipMax` are now changed in the step's Settings instead of being asked at each export.
- A dubbed-video entry carries `lang` (the job's target language) when the job has one.
- Web page: an entry of kind `media` may hold an item `{ label, job: "@image", file: "<n>", kind: "image", name, path }`. `GET|HEAD /media?job=@image&file=<n>` and `POST /api/reveal` accept only PNG files the running session handed over, by number.
