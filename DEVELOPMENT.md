# Development notes

## Design in one paragraph
The video's own audio is the timeline and it never moves. English stretches are muted and filled with Urdu clips; every other sample (Arabic/Urdu speech,
pauses, music, noise) is copied unchanged. Urdu clips are placed by a pure scheduler (`schedule.js`) and mixed by a streaming mixer (`mixer.js`).
Nothing is concatenated, so no pause or kept sound can be shifted or shortened.

## Module map
```
bin/dub-cli.js              entry → src/index.js (main menu, Settings, API menu)
src/config.js               paths, env overrides, persisted-setting defaults
src/settings.js             settings.json (beside the tool) merged over defaults
src/jobs.js                 Jobs/<id>/job.json, statuses created→transcribed→reviewed→prompted→dubbed
src/workflow/stages.js      the interactive steps 1–3 (1 transcribe · 2 review + builds the request · 3 Urdu audio) + `lipSync()` (+ optional API branches, big-block flow). Menu 4 is src/captions (below); lip-sync is opened from inside it · v1.0.0: `askBeforeWork()` = the ONE stop (voice copy, result, picture slow-down, style, finish); `audioSourceChoices()` (local model first); the order of fitting is cap → `planWithSlowdown` → `borrowRoom` → cut; `removeDraftFiles()` at the very end
src/pipeline/               pure/mostly-pure logic — no prompts, no chalk
  chunker.js                silencedetect output → speech chunks cut inside pauses
  languages.js              the 18 dubbing languages (Whisper FLEURS error ≤ 10 %) + Arabic for the ignore list only (IGNORE_EXTRA) · script · resolveLangs → roles en (dubbed) / ar (ignored) · checkPair · jobLangs
  langPick.js               detected code → role (mapDetectedRoles) · uncertainty flags · merging · fallback scoring
  voiceLibrary.js           saved voices: voices/<name>/reference.wav + voice.json · safe names · never overwrites without `replace`
  stt.js                    whisper-ctranslate2 launcher (batches of bare file names) + JSON parser (segments, words)
  mixed.js                  script of a word; runs of English / Arabic inside a line (pure)
  keepPhrases.js            the Salam greeting (many Latin spellings) + user-listed phrases that stay in their original voice (pure)
  levels.js                 50 ms frame levels → silence level that fits the recording; sound that no line covers (English that slipped through)
  video.js                  probe the picture; put the dubbed audio on the original video (stream copy when possible)
  lipsync.js                clips for a lip-sync service (Urdu stretches only), and putting the returned clips back
  autofix.js                repairs mixed English+Arabic lines of the review file from text + pauses + the speaker's pace (step 2)
  (src/utils/opClock.js)    v1.2.0: clockText() · endLine(label, start, end, {failed}) · timedOp(label, fn, {print, clock}): prints NOTHING at the start and ONE line at the end ("<label> — started HH:MM:SS · ended HH:MM:SS (took …)"); errors are rethrown after the line is printed
  wav2lipPatch.js           v1.2.0: patches the cloned Wav2Lip inference.py (marker "# AWASIL-PATCH v1", original kept as inference.orig.py) to use wav2lip_io.py: ffmpeg reader/writer with explicit colour matrix/range and source colour tags, x264 at the chosen CRF, feathered mouth blend. QUALITY levels standard/high/maximum (setting wav2lipQuality)
  pauses.js                 v1.2.2: the voice's inner pauses: measurePauses (silencedetect), innerPauses, elasticOf, keepFor, squeezeGraph (ffmpeg concat of atrim segments, cuts inside silence only); schedule.js option `elastic` → clip field `squeezeSec`; assemble.js prepareUrdu({pauses}) / renderDub squeezes BEFORE atempo; promptBuilder.buildScript({joinGapSec, joinMaxSec, joinMaxLines}) joins close stretches
  (src/utils/hardware.js)   v1.2.1: gpuInfo() (nvidia-smi, then PowerShell / lspci / system_profiler), cachedGpu(), hardwareLines() — the three lines printed at start (say.hardware colours them)
  latentSyncSetup.js        v1.2.1: LatentSync (NVIDIA only; shown by localEngineChoices(gpu) ONLY when latentSyncVariant(gpu) is not null: ≥ 8 GB → 1.5, ≥ 18 GB → 1.6): setupCommands, weightsCommand (huggingface_hub), checkLatentSync, inferenceArgs, runLatentSync
  gfpganSetup.js            v1.2.1: optional GFPGAN for Wav2Lip: setupCommands (into wav2lip-env, torch/torchvision pinned together), patchBasicsr (functional_tensor import), checkGfpgan, enhanceEnv; the weights file has its SHA-256
  wav2lip_io.py            v1.2.0 (+ enhance() in v1.2.1): the helper copied beside inference.py as awasil_io.py (probe, Reader, Writer, blend; env AWASIL_CRF / AWASIL_PRESET / AWASIL_FEATHER)
  fitting.js                v1.0.0: BALANCED fitting by EFFORT e (0..1, step 0.1): speed 1+e(cap-1) and silence e·half are used together, the picture joins after e>0.4; the smallest e that fits per sentence; planBalanced raises only still-cut sentences (and their 2 predecessors). Forced shares go to planSchedule (minTempos, forceBorrows) and planWithSlowdown (initFactors)
  preview.js                v1.0.0: pickPreviewWindow — the ~30 s stretch with most Urdu sentences, whole sentences only (pure); workflow/preview.js runs it
  requirements.js           v1.0.0: recommended computer (estimates): PROFILES, TIMES, machineInfo, levelOf, requirementsLines (the Settings screen only; the start of the tool prints hardwareLines)
  lipsyncRuns.js            v1.2.3: a new lip-sync run keeps the first result: lipName, runNumber, archiveResults (done → "done (n)", _jobs.json → "_jobs (n).json"); the new video is "<dub>_lipsync (2).mp4"
  (src/utils/setupPlan.js)  v1.4.0: the pure plan of the Windows installer: planSteps (what is missing), WINGET ids (kept in step with install.ps1), startBatContent, shortcutScript (optional icon), setupFinal. assets/awasil-dub.ico|png: the temporary icon (shortcut + browser tab). scripts/setup.mjs runs it (dry run: AWASIL_SETUP_DRYRUN=1); install.ps1 + Install.bat only install the programs Node itself needs
  (src/web/session.js)      v1.5.0: the state of a web session without network code: lines, one open question, answers (a menu answer = index → the choice's value), the full transcript (secrets masked), snapshot for reloads
  (src/web/server.js)       v1.5.0: 127.0.0.1 server (random key, Host and Origin checks): page, server-sent events, answers, transcript, folder listing; openCommand / openBrowser; listFolder
  (src/web/index.html)      v1.5.0: the page (one file, no libraries; text only through textContent; "Copy terminal" button in the header)
  (src/web/start.js)        v1.5.0: startWebMode — server + browser + ui.js useWebFrontend(session); main() calls it for --web and finishes it at Quit. ui.js is the ONLY place that prints or asks, so every flow works unchanged in both frontends
  (src/agent/protocol.js)   v1.5.1: the file protocol of the agent mode (pure): parseTask, planForTask, checkSettingsPatch, questionView, isBlockedAnswer, stateDoc; no action can destroy the tool
  (src/agent/runner.js)     v1.5.1: the loop: tick() reads answer.json / task.json (MOVED to answers|tasks|rejected under free names), runs one task at a time, writes state.json + transcript.txt
  (src/agent/start.js)      v1.5.1: wires the handlers to the real stages (dub = autopilot runPlan) and keeps the process alive; "menu" opens the normal menu through the same session as the web page
  voiceCatalog.js           v1.5.3: PURE: the languages of every engine (LANGS, LOCAL_LANGS, API_MODELS with documented lists, AZURE_VOICE), supports/modelsForLanguage, pickerEntries/entryLabel (local first, then 🔑 API), languageLines, parseElevenModels/parseAzureVoices, planTargetChange (the settings patch + notices), targetSummary
  textVoice.js              v1.5.3: PURE (+ ffmpeg runner as a parameter): splitText (paragraphs → pieces), toItems, gapsFor, joinArgs/joinAudio (groups of 40 inputs → one MP3)
  (src/api/liveLanguages.js) v1.5.3: asks ElevenLabs (/v1/models) or Azure (voices/list) which languages a model speaks; never fatal, the key only in a header
  (src/workflow/targetScreen.js) v1.5.3: Settings screens: chooseTarget (language → model → key → the service's list) and showModelLanguages
  (src/workflow/textVoice.js) v1.5.3: the "Text to voice" main-menu entry (text → optional translation → local/API/own audio → one MP3)
  quran.js                  v1.5.5: PURE: the Tanzil Quran text (src/data/quran-uthmani.txt, never changed): parseTanzil, reduceWord/wordSim, buildIndex/loadQuran (memoized), matchQuran (seeds vote for a place, local word alignment, up to 3 pieces, limits in LIMITS), markVerses, releaseNonVerses, refMark/readRefMark, versesText
  verseSplit.js             v1.6.0: a verse recited INSIDE a sentence is cut out of its line (partsOf → placeCuts → splitUnit pure; splitEmbedded needs the original audio and ffmpeg): speech / verse / speech lines, cut times estimated from the text + the speaker's pace and snapped to real pauses, all marked uncertain
  langQuestions.js          v1.5.5: PURE: the three start questions — choices (audioLanguageChoices, keepChoices), wording, keepPatch/keepValueOf/keepSummary/keepProblem
  settingsLayout.js         v1.5.5: PURE: the Settings list — SECTIONS (heading + the entries under it, most-changed first), layoutSettings(entries, {tail}); an entry nobody placed goes under "More"
  (src/workflow/languageScreens.js) v1.5.5: the screens of the three questions (askAudioLanguage, askTargetLanguage = targetScreen.chooseTarget, askKeep) and welcomeQuestions() — called once from main() unless an assistant or an answers file runs the tool
  (languages.js engineLangs) v1.5.5: the pair the speech engine works with — Arabic is also searched for when only the verses are kept
  (numberedMenuCore.withHeadings) v1.5.5: `{heading}` entries become a `heading` on the next option; menuLines prints them (and "(continued)" at a page break); session.js/protocol.js pass them on
  (src/utils/vault.js)      v1.5.4: AES-256-GCM seal/open, the data key (Windows account via DPAPI/PowerShell, else a 0600 key file), openStore (atomic write, unreadable file moved aside)
  (src/utils/secretStore.js) v1.5.4: the paths of the keys store, the per-copy text store and the key record; one opened store per file
  (autopilotCore.planMap)   v1.5.4: the map of steps printed by autopilot.js printMap() right before the last confirmation
  (src/web/reveal.js)       v1.5.3: revealCommand/reveal — opens the folder with the file selected (explorer /select, open -R, xdg-open)
  (src/web/media.js)        v1.5.2: what the page may see of the results (output/ files of a job + the recorded original), strict names, Range parsing; server.js serves /api/results and /media with it
  (src/utils/updatePlan.js) v1.5.2: PURE: gitBlobSha, localShas (CRLF-tolerant), planUpdate (add/update/edited/skip/same, protected paths, removed upstream), describePlan, backupName
  (src/utils/updateRun.js)  v1.5.2: the partial update: latest release → commit → file hashes, base from .awasil-update.json or the installed version's tag, download + hash check into _update_tmp, apply with backup and rollback, record
  (src/workflow/updateScreen.js) v1.5.2: the screen/agent side of the update (ask | plan | apply), one final line, npm install when package.json changed
  (src/mcp/tools.js, server.js, start.js) v1.5.2: the MCP server (stdio JSON-RPC, no dependency): 13 tools = the agent actions + status/answer/transcript; one task at a time; start.js keeps stdout for the protocol only
  safeNames.js              v1.3.0: the never-replace rule: freeName / freeStem (" (2)", " (3)"), latestLipVideo, nextLipName — numbers come from the files that exist, never from a counter
  resultCache.js            v1.3.0: content-hash keys (digestFile, makeKey), lipsync/_cache/{stage1,final}, atomic ".part" copies; nothing in it is deleted
  lipsyncTag.js             v1.3.0: what a lip-synced video was made with (wav2lipTag, latentSyncTag, serviceTag, sameTag, describeTagChange) → settings-aware "again"
  wav2lip_stage2.py         v1.3.0: copied as awasil_stage2.py: rebuilds the picture from stage 1's saved face crops (+ optional GFPGAN) and encodes once; stage 1 is wav2lip_io.py with AWASIL_STAGE1
  readiness.js              v1.3.0: collectReadiness (tools, local models, live API checks via src/api/ping.js, disk) → rows + ready; rowLines / readinessFinal
  (src/api/ping.js)         v1.3.0: pingTranslate / pingTts / pingLipsync → {status ok|bad|unverified|missing|todo, text, fix}; a key that cannot be proven is never "ok"
  (src/utils/friendlyErrors.js) v1.3.0: hintFor / hintLines — "what is wrong / what to do" under known errors (hooked into say.err)
  (src/utils/updateCheck.js) v1.3.0: parseVersion / compareVersions / describeUpdate / checkForUpdate (GitHub, only when chosen; changes nothing)
  (src/workflow/autopilotCore.js) v1.3.0: the automatic mode without screen code: runPlan(deps), planProblems, fetchModels, downloadWhisperModel; autopilot.js asks and wires the real stages
  finalLine.js              v1.2.3: the LAST line of an operation — pure builders returning {ok, text} (lipSyncRun, transcribeDone, requestReady, audioMade, dubDone, composeDone, installDone, exportDone) + groupFailures/rangeText/commonReason; printed with say.final (✔ green / ⚠ yellow)
  summary.js                v1.0.0: the simple terminal report (stepReport, step3Facts) — also appended to timing_report.txt and printed at the end of step-4 operations
  (captions/ownText.js)     v1.0.0: Urdu cues for a tool-dubbed video from the tool's own translation + plan_fit.json timing (no Whisper)
  (src/utils/python.js)     picks the Python that really has the modules for helper scripts (DUB_PYTHON, py -3, python, python3)
  (src/utils/fishLocal.js)  commands / download for the local Fish Audio model (huggingface_hub with the right Python)
  transcribe.js             step 1 orchestration (passes + the time-left tracker)
  eta.js                    time left: etaFrom / formatEta / tracker (pure, injected clock)
  reviewFile.js             review.txt render/parse/validate
  invented.js               phrases the engine writes although nobody said them
  keyboard.js (utils)       yes/no and digits typed with an Arabic keyboard
  promptBuilder.js          script (line/keep items) · request text · tolerant reply parser/validator
  timeline.js               script + Urdu → events on the ORIGINAL timeline
  schedule.js               WHERE each Urdu clip goes and HOW MUCH it is sped up (test | fit | global) + recommendations
  report.js                 timing report built on schedule.js
  mixer.js                  streaming mix on the original timeline (mute spans, add clips, cut at a wall)
  voiceRef.js               Seed-VC reference sample: pickReference (pure, frame levels + script) · buildReference (ffmpeg → work/voice_ref.wav)
  seedVcSetup.js            where Seed-VC is · git clone/pip commands (pip reads requirements-awasil.txt: filterRequirements/applyPrepare drop resemblyzer) · checkSeedVc (inference.py, modules, device) — never ships its code
  voiceConvert.js           per-sentence Seed-VC → tts/_vc/ · fingerprint · resume · _stale · failure policy · applyConverted (the "findTtsAudio prefers _vc" rule)
  assemble.js               prepare Urdu (trim/level), render clips (tempo/gain), call the mixer, encode · removeDraftFiles(): deletes a leftover output/test_dub.mp3 once step 3 succeeded (v1.0.0; test_dub.mp3 is no longer built)
  analysisFilter.js         v1.0.0: step 1's cleaning question → FFmpeg filter for the 16 kHz ANALYSIS copy only (off | wind | noise)
  slowdown.js               v1.0.0: slow the PICTURE (≥ ×0.85) where the Urdu still does not fit at the cap: warp/plan (pure) + warped audio and video builders; the timeline is warped
  natgeo.js                 v1.0.0: dubbing styles (standard | natgeo): duck spans, ducks (attenuate the original instead of muting), broadcastNormalize (−24 LUFS / true peak ≤ −2 dBTP), summary
  downloads.js              v1.0.0: sizes (measured when installed, ESTIMATES when not), totals, removeCommand() per installed item — Settings → Downloads and disk space
  meanVcSetup.js            v1.0.0: the second voice-copy engine (MeanVC2 + audio.cpp, CPU): real sizes from the servers, download/unzip, check, per-sentence conversion command — never ships either project
  ttsExport.js              tts/uXXXX.txt, manifest (stale audio), helper scripts, audio lookup
  blocks.js                 big-block mode: grouping, Urdu normalisation, word alignment, cut finding, cuts file (pure)
  blockRun.js               big-block mode I/O: block texts, block audio lookup, split into tts/uXXXX.wav
src/api/                    optional automation
  keys.js                   env → encrypted keys store (migrates a readable "apiKeys" of older versions); OpenAI guard; protectionNote()
  http.js                   timeout, retry/back-off, credential redaction
  ttsProviders.js           elevenlabs · fishaudio · azure   (one text → one mp3; each also: check · identity · voiceLabel · restore)
  voiceLock.js              tts/_voice.json: the voice fingerprint, compare, restore, stale all audio
  ttsRun.js                 plan (characters) + polite generation (2 parallel, resume, abort on bad key) — per piece only
  aiProviders.js            claude · deepseek · kimi · ollama
  translateRun.js           part by part, validate, re-ask only failed lines (≤3 tries)
  lipsyncProviders.js       lip-sync services behind one interface (listModels · estimate · submit · poll · download): syncso · heygen · elevenlabs (api:false → manual steps)
  lipsyncRun.js             generic runner: lipsync/_jobs.json, content-derived Idempotency-Key, polling back-off, resume, stop on 401/402/403 and on 3 identical failures
src/captions/               STEP 4 "Video editing" = the Awasil Captions tool (v0.4.1) merged in v0.15.0; the wizard talks only to an injectable `io`, every external program goes through `deps`
  index.js                  entry for the main menu: defaultParts() (prompt io, integrated store, deps, hooks) · videoEditing(parts)   (tests replace any part)
  wizard.js                 the hub (lip-sync / add captions / settings / assets / back) and the two screens (choose the video → check and start; text and look are sub-menus); hooks.listDubbed() offers the finished dubs, hooks.lipSync({jobId}) opens the main tool's lip-sync — as the FIRST entry of the hub menu (asks which finished dub only when there are several)
  io.js                     createPromptIo(ui): print/title/ask/secret/choose/confirm/wait/progress on the tool's own prompts; classifyLine(): ✔ ❌ ⚠ ⏳ markers → ok / err / warn / status line
  i18n.js, languages.js     English-only messages (makeT) and the Whisper source-language menu (spokenLanguageLabel shows the measured error; NOT limited to 10 %)
  settings.js               DEFAULT_SETTINGS · mergeSettings · createIntegratedStore (settings.json → captionsTool; keys via getKey/setKey; Whisper model and ffmpeg paths from the tool) · createSettingsStore (stand-alone file, tests)
  dubbed.js                 listDubbedVideos(): every Jobs/*/output/dub_*.mp4 (lip-synced first); labels from naming.js describeDub
  pipeline.js, transcript.js   transcript → cues → .ass → export; cue model, word times, verse flag
  render/                   assBuilder (ASS text, RLM marks), measure (word widths), styles
  services/                 whisperService (locator shared with step 1) · ffmpegService · llmService + translateService (anthropic · deepseek · ollama) · fontService + fontEntries (locked defaults, user presets) · themeService
  utils/                    helpers · process (run) · retry · srt
```

## Job folder
```
Jobs/2026-11-21_my-lesson/       (v0.12.0: internal files live in operations/ — see SCHEMA §1; jobPath() routes by name; v1.0.0: lipsync/ is inside operations/, tts/ stays outside; renaming the folder by hand is followed by loadJob())
  operations/job.json              { id, sourcePath, duration, status, stats, … }
  operations/original_audio.wav    48 kHz stereo s16 — the base of the output
  review.txt            human-edited transcript          (step 1 → 2)
  operations/units.raw.json        what the tool produced
  operations/units.json            validated units after review     (step 2)
  operations/lines.json            { items: [line|keep …] }         (end of step 2)
  translation_ur.txt    the AI reply; created with "past here"  (end of step 2, never overwritten)
  translation_request[_partN].txt    translation_ur.txt [+ .prev.txt]
  operations/timeline.json         ordered events                   (step 3)
  tts/                  uXXXX.txt → uXXXX.mp3|wav · _manifest.json · _stale/ · helper scripts
  tts/blocks/           B01.txt → B01.mp3 · B01.cuts.txt · _manifest.json · _stale/ · make_blocks_audio.*
  output/               dub_ur_<source>[_<copy>]_<style>[_slowed].mp3/.mp4 · <same>_lipsync.mp4 · timing_report.txt   (no test_dub.mp3 since v1.0.0)
  tts/_vc/              converted sentences uXXXX.wav · _manifest.json (fingerprints) · _stale/   (v0.10.0, optional)
  operations/work/                 chunks, per-pass whisper JSON, ur_raw/, voice_ref.wav (v0.10.0), scratch
```

## Formats
**review.txt** — `[mm:ss.mmm - mm:ss.mmm] EN|AR|UR[?] | text`; `#` comments; minutes may exceed 59. Confident `AR` lines print `…` instead of the text (it reads back as empty); `AR?` lines and AR lines containing Latin letters keep it.
`EN` span = the part of the original that is muted and replaced. `AR`/`UR` = kept. Anything outside the lines = kept.

**units.json** — `[{ id:"u001", lang:"en"|"ar"|"ur", start, end, text, uncertain:false }]`

**lines.json** — `{ items: [ {kind:"line", id:"L001", unitId, start, end, text, enSec} | {kind:"keep", id:"K001", lang, start, end, text} ] }`
One `line` per English unit (1:1 with its original span). `keep` items reach the AI only as `>>> ARABIC RECITATION …` context markers.

**Translation reply** — one `[L001] <Urdu>` per line. Parser accepts markdown fences, bold, `L001:` prefixes, wrapped lines, spacing in ids; echoed `>>>` lines and stray `[AR1]`-style tokens are dropped.
Errors: missing line, empty text. Warnings: Latin letters or digits left in Urdu, unknown ids.

**timeline.json** — `[{ id, type:"ur", lineId, ttsId, text, start, end } | { id, type:"keep", lang, start, end }]`

## Mixed lines (`mixed.js`, `autofix.js` — offered at the start of step 2)
No engine, no new listening. `findMixedLines` reads the TEXT: words are classed by script (`wordScript`: Arabic vs Latin letters; neutral words join the previous one) into runs (`scriptRuns`;
a run with < 3 Latin / < 2 Arabic letters is absorbed). For a mixed line, `splitByText`:
1. `measurePace`: letters per second of **sound** for clean English lines and clean Arabic lines of the same file (≤ 14 per language, spread over the file; one short ffmpeg `silencedetect` each, pauses ≥ 0.15 s removed — `soundIntervals`).
   Arabic is counted by base letters only (no diacritics). The Arabic text of hidden lines is taken from `units.raw.json`. Needs ≥ 3 lines of a kind, else defaults (Arabic 2× slower).
2. expected sound time of each run = its letters / that pace; the span's real sound time is shared in those proportions and mapped back to the clock (`timeAtSound`), so breaths inside a recitation do not shift the estimate.
3. each cut snaps to the nearest silence ≥ 0.05 s within ±max(0.5 s, 12 % of the span) (longer pauses preferred) — middle of the pause; with none, the estimate, moved toward the English side by clamp(4 % of the span, 0.15, 0.8) s (Arabic protected).
Parts tile the span exactly and are marked uncertain; the file is rewritten via `renderReview` (backup in `work/`), `?` marks are preserved (`parseReview` keeps them).
Optional engine flags are filtered against `--help` (`optionalArgs` in `stt.js`); skipped ones surface as warnings.

## Scheduling rules (`planSchedule`)
For each `ur` event *i* (in order): `start = max(orig start, prevEnd + minGap, lastKeepEnd + gapAfterKeep)`; `nextStart` = start of the next event of any kind; `keepStart` = start of the next **keep** event (or the audio end).
v0.15.0 — two walls in front of kept speech: `wallSoft = keepStart − gapBeforeKeep` (the pause set in Settings, default 0.45 s) and `wallHard = keepStart − gapBeforeKeepMin` (the floor, 0.15 s; `guard` where there is no kept speech). `gapBetween` (0.3 s) is the wanted silence between two Urdu sentences (`margin` of the slot).
* `slot = nextStart − margin − start`, where `margin` is `gapBeforeKeep` before a kept event, `gapBetween` before another Urdu clip, `guard` at the end · `tempo = clamp(urduSeconds / slot, 1, cap)` (fit) · same value for all (global) · 1 (test). So the wanted pause is *aimed at by speeding up*, never by cutting.
* `end = start + urduSeconds/tempo`. fit/global: `end > wallHard` ⇒ `cut` (clip faded out at `wallHard`, `cutSec` reported); `wallSoft < end ≤ wallHard` ⇒ `tight` (the cap was reached, the pause shrank but stays ≥ the floor); `end > nextStart − margin` ⇒ `spill` (it pushes the next clip later). test: never cut; `tight` is reported and `overlap` only past the floor.
* Old callers that pass none of the new options get the old behaviour (`gapBetween = guard`, `gapBeforeKeep = guard`, `gapAfterKeep = 0`). The settings are `pauseBetweenSec` · `pauseBeforeRecitationSec` · `pauseBeforeRecitationMinSec` · `pauseAfterRecitationSec`; `minGapSec` was removed (settings version 4).
* `recommend()` binary-searches the smallest global speed and the smallest cap that produce no `cut`; `null` if even ×2 is not enough.
* The kept speech and everything outside English spans is never moved — enforced structurally (the mixer only writes inside English spans and clip extents).
* **v1.0.0 — the order when a sentence does not fit:** (1) tempo up to `cap`; (2) `planWithSlowdown` (slowdown.js, video result + consent): the picture window of the sentence is stretched (factor ≥ `videoSlowMin`, only as much as needed; room is taken from the sentence's own window first, then from the Urdu events that follow before the next kept speech); every later event is moved by `warpTime`; the original audio is warped with it (the Arabic kept lies outside the slowed windows, so it is moved, never stretched); (3) `borrowRoom` (`silenceBorrow`): up to half of the shorter of the two silences next to the sentence, then half of the other (status `borrowed`); (4) `cut` at the wall. `mixTimeline(limitToOriginal:true)` always applies: a clip that would run past the end of the original is faded out there.
* **Merged lines** are one event (timeline.js) — the scheduler sees one longer English span and one Urdu text; `mergedLineIds` lists the folded lines.

## Mixer (`mixTimeline`)
Streams the original WAV in 5 s chunks. Outside `mutes` the original samples pass through (Float32 holds s16 exactly ⇒ bit-identical). Inside a mute: 8 ms fade **inside** the span, then 0.
Clips (48 kHz stereo s16 WAV) are added with 5 ms fade-in, 10 ms fade-out (40 ms when cut at `maxEnd`). Output length = max(original, last clip end) — only the test file can exceed the original.
Level: Urdu is gain-matched (±12 dB, limiter) to the mean level of the English it replaces (`speechTargetDb`).

## Big-block mode (step 3, manual route)
1. `buildBlocks` groups the Urdu pieces that still lack audio into blocks ≤ `blockChars`. Block text = one piece per paragraph, each forced to end with `۔`. Block id/hash is kept in `tts/blocks/_manifest.json`; changed text ⇒ old audio moved to `_stale/`.
2. The user produces `B01.<ext>`. `splitBlock` decodes it (48 kHz for cutting, 16 kHz mono for analysis) and runs `silencedetect` (`blockSilenceDb`, default −40 dB).
3. **Finding cuts** (`planCuts`):
   * *listening*: Whisper `--language ur --word_timestamps True` (`blockSplitModel`). Words are normalised (`normalizeWord`) and aligned to the known piece texts (Needleman–Wunsch; similarity ≥ 0.4 = good).
     Each cut = the middle of the longest silence between the last aligned word of piece *k* and the first of *k+1*. Rejected (→ fallback) if the engine heard < 30 % as many words as the text has.
   * *pauses + length*: dynamic programming picks N−1 pauses matching each piece's expected end.
   * Status `ok` only when evidence agrees (aligned neighbours ≥ 55 % matched + a real pause; or an unambiguous pause structure: one sentence end per piece and exactly N−1 pauses ≥ 0.4 s). A speaking-speed sanity check (0.5×–1.9× block median) adds `check`.
4. `B01.cuts.txt` (`id  start - end  OK|CHECK | text`) is editable; `splitBlock(useCutsFile:true)` re-cuts from it. Pieces are written as `tts/uXXXX.wav`.
The API route does **not** use blocks (sentence by sentence is safer and faster; nothing to review).

## API providers (as implemented; verify before relying on them)
| Provider | Request | Notes |
|---|---|---|
| ElevenLabs | `POST api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_128`, `xi-api-key`, `{text, model_id, seed}` (same seed every request; ElevenLabs documents it as best-effort determinism) | Urdu: **Eleven v3** only (their docs: v2 / Flash lack Urdu) |
| Fish Audio | `POST api.fish.audio/v1/tts`, `Authorization: Bearer`, header `model: s2.1-pro-free`, `{text, format, mp3_bitrate, reference_id, temperature, top_p, latency, prosody}` — the last four are Fish's documented defaults sent EXPLICITLY on the cloud | docs checked 2026-11-27: **no `seed` parameter, and no stated format for `reference_id`** (their example is 32 hex characters → only a warning); cloud REQUIRES a voice id; Urdu quality unverified |
| Azure Speech | `POST {region}.tts.speech.microsoft.com/cognitiveservices/v1`, SSML, `Ocp-Apim-Subscription-Key` | voices `ur-PK-AsadNeural` / `UzmaNeural`; written from knowledge, not re-checked |
| Claude | `POST api.anthropic.com/v1/messages` | default model `claude-sonnet-5-5` (editable) |
| DeepSeek / Kimi / Ollama | OpenAI-*compatible* chat schema / `/api/chat` | — |

Add a voice provider: entry in `TTS_PROVIDERS` (`label`, `note`, `keyName`, `check(settings)`, `identity(settings)`, `voiceLabel(settings)`, `restore(identity)`, `synth(text, settings, key) → Buffer`), its key name in `ENV_NAMES` (`keys.js`), defaults in `config.js`. OpenAI/ChatGPT must not be added (`assertNotOpenAi`).

## Tests
| Script | Covers |
|---|---|
| `tests/pure.test.js` | time, chunker, language logic, review file, script/prompt/reply parsing, timeline, **scheduler**, report, tts export |
| `tests/levels.test.js` | frame levels, auto silence level, uncovered sound (a quiet word under the old fixed threshold is found), LUFS |
| `tests/lipsync.test.js` | clip planning (200 random layouts: never over kept speech), probe, copy-mux, export, compose with real frame colours |
| `tests/fishlocal.test.js` | suggested commands, download with an injected Python |
| `tests/release.test.js` | version contract, the guard fails when it should, the AI prompt speaks only to the AI |
| `tests/mixed.test.js` | script of a word, the three real mixed lines found, this speaker's pace, cut placement with a pause / without / mis-measured pace / three stretches |
| `tests/autofix.test.js` | real audio, **no engine installed**: a mixed line split in its real pause, other lines untouched, `?` survives the file round trip, pace measured on sound time |
| `tests/python.test.js` | picking the interpreter that has torch (simulated machine: `python` without it, `py -3` with it), none found, dedupe, `DUB_PYTHON` |
| `tests/mixed-step1.test.js` | step 1 with a fake engine: mixed line reported not changed, hidden Arabic text, vocabulary hint only on the English pass, unsupported flags skipped |
| `tests/blocks.test.js` | grouping, normalisation, alignment with misheard/missing words, cuts by listening and by pauses, ambiguity → CHECK, cuts file |
| `tests/audio.test.js` | real ffmpeg: **untouched audio bit-identical**, original length kept, Urdu placed/sped/cut, test mode overlaps, WAV reader |
| `tests/blocks-audio.test.js` | real ffmpeg: a synthetic block split by pauses and by (fake) word timestamps, fallback, edited/invalid cuts file, stale handling |
| `tests/api.test.js` | mocked `fetch`: request shapes, retry, redaction, OpenAI block, resume, failures, translation retry, **one voice**: same voice id/params in every request, no `references`, empty Fish id refused, `_voice.json` |
| `tests/v0_09.test.js` | v0.9.0: "past here" reply file, large-v3 + settings migration, time left (pure + fake engine that takes time), loading animation + program output splitter, probability %, block size 2999 (random layouts), menu numbering |
| `tests/v0_10.test.js` | v0.10.0: reference sample on synthetic frames (cleanest, ≤ 25 s, no Arabic), command building with spaces/Arabic, fingerprint, resume, `_stale`, one failing sentence, 3 failures in a row, Python missing — with the FAKE Seed-VC in `tests/fake-seedvc/` |
| `tests/v0_11.test.js` | v0.11.0: planSegments maxLen, Sync Labs and HeyGen with FAKE services (models, estimate, request shapes, small and direct upload, resume without a second create, 401, 3 identical failures, 20 MB limit) |
| `tests/smoke-lipsync.test.js` | (reached through menu 4 → Video editing → Lip-sync) the lip-sync menu flow with a fake HeyGen: key → modes → estimate → consent "No" sends NOTHING → "Yes" → ONE clip → the rest → dub_fit_lipsync.mp4; the key appears nowhere |
| `tests/v0_12.test.js` | v0.12.0: the REAL broken AI reply (one line, `\[L002]`, lost `[`, twice, no spaces in the first copy) · "no spaces" error · prompt rules and per-part line count · `operations/` routing · tidying an old job (nothing overwritten or lost) · an untidied file still found |
| `tests/v0_14.test.js` | v0.14.0: compatible-Python search (3.10 → 3.11 → 3.12; 3.13 refused) · environment paths and commands · planSetup · winget command · cap 1.5 and its one-time settings migration · cap 1.5 vs ×1.45/×1.71 sentences |
| `tests/smoke-seedvc-install.test.js` | v0.14.0 (+ v0.15.0: pip reads `requirements-awasil.txt` — resemblyzer left out, the original untouched; the manual route prints the same step): the installer with FAKE git/python/py/winget on PATH: only 3.13 → clear message; 3.11 → clone → venv → pip inside it (never the base Python); retry; Windows mocked: winget installs 3.10; declined / no winget; "show commands"; skip |
| `tests/v0_13.test.js` | v0.13.0: language table and pair rules · role mapping (en+ar unchanged, es+ar, en+ru, off) · review file with other tags · AI instructions (default byte-identical, other pairs, off) · step 1 with a fake engine for es+ar, off, es+fr · saved voices (names, save/list/remove safety, reference priority, fingerprint) |
| `tests/v0_15.test.js` | v0.15.0: pauses (wanted pause by speeding up; floor and `tight`; pause after the recitation; between sentences; 200 random layouts never closer than the floor; defaults and settings version 4; the report) · languages (18 at ≤ 10 %, Arabic only for ignore, `checkPair`) · Seed-VC list filter (`filterRequirements`, `applyPrepare`, `commandText`) · `listDubbedVideos` |
| `tests/captions/*.test.js` (`node --test`) | Video editing: `core` (SRT, transcript model, settings store + migration, fonts/themes, ASS, English-only messages: every used key exists, none unused) · `ai` (LLM client, JSON contract, translation chunks, clips) · `fontentries` (locked/user fonts, names, validation) · `safearea` (real ffmpeg pixel check of the 20 % margin with Amiri) · `io` (marker lines, the prompt adapter) · `whisper` (engine located like step 1, arguments, cache) · `wizard` (whole flow in test mode incl. files only under `Captions/`; dubbed list; lip-sync hook with/without the job; the shared key store, a refused key) |
| `tests/smoke-captions.test.js` | v0.15.0: main menu → 4 → styles/themes/fonts → settings: the key lands in the shared encrypted key store, not in settings.json → start/cancel → back |
| `tests/fallback.test.js` | engine without a language field → per-language scoring, `?` marks, warning |
| `tests/smoke-vc.test.js` | the menu flow with the Seed-VC step answered Yes: question → reference cut from the video → ONE trial sentence → the rest → assembly uses the converted audio → second run converts nothing |
| `tests/smoke-settings.test.js` | v0.13.0: Settings → the two language options (off, refused pairs, mixed-split note) → saved voices (rights confirm, cleaned name, mono 24 kHz, default). `smoke-vc` also covers: save offer after the trial · "Whose voice?" → saved voice → nothing converted again |
| `tests/v1_00.test.js` | v1.0.0 (34 tests): yellow commands · downloads/sizes/removal commands · MeanVC2 (fake servers, fake program) · Salam fragments · hiding the ignored script (Arabic/Han/Hangul/Devanagari/Cyrillic/Thai) · analysis cleaning on synthetic signals · clock · borrowRoom · picture slow-down (warp, plan, real ffmpeg) · never longer than the original · short-line merging (`checkMerges`, `buildTimeline`) · NatGeo ducks + loudness (real ffmpeg) · status labels · renamed job folders · lip-sync entry first in the Video-editing hub · audio-source order · removal of a leftover test_dub.mp3 |
| `tests/v1_00b.test.js` | v1.0.0 second round (8 tests): balanced fitting (effort) · preview window · requirements · mixed split for any two scripts · own-text captions · the simple report |
| `tests/smoke-preview.test.js` | v1.0.0: step 3 with a PREVIEW, the user answers "stop", then runs step 3 again (resume: Urdu audio reused, audio-source question not asked again) |
| `tests/smoke-style.test.js` | v1.0.0: the whole step 3 with the ONE stop: every question answered once at the start, result video, picture slowed, National Geographic style, `plan_fit.json` (`plan`, `slowed`, `mixStyle`), job label |
| `scripts/run-tests.mjs` | v1.0.0: `unit` · `smoke` · `all` — runs every file one by one, does NOT stop at the first failure, prints a summary, exit code 1 if any failed (the lists UNIT and SMOKE are the one place that names the files) |
| `tests/smoke*.test.js` | whole menu flow with stubbed chalk/inquirer, fake engine, real ffmpeg: manual · automatic API · big-block · step-2 repair |

**Not covered (v1.0.0 adds):** the real MeanVC2 / audio.cpp (a fake program stands in; how it handles Urdu is unknown) · winget · the real timings behind `requirements.js` (estimates; sources disagree) · re-encoding only the slowed stretches of the picture (considered, NOT done: risk of a broken join) · the National Geographic delivery spec (not found; the numbers are public broadcast values) · wind/noise cleaning on real recordings (synthetic signals only) · everything on Windows and on real hardware. **Not covered:** the real whisper-ctranslate2 (also in Video editing, and Whisper on Urdu captions); a real AI translating captions; a real `pip install -r` of Seed-VC on Windows (only fake programs on PATH) and which other package might fail to build there; the real export of a long video; the real (a fake engine stands in; its JSON fields `language`, `avg_logprob`, and `words[]` with `--word_timestamps` are assumptions with fallbacks) — in particular how well
Whisper transcribes **Urdu** speech; real provider servers; Windows; real inquirer/chalk rendering; real music/noise under English speech.

## Project decisions (standing)
1. **The final version is always "speed up each stretch only as much as needed" (an .mp3 named by `dubBaseName`, e.g. `dub_ur_local_std.mp3`). No question.** The only last question is video or audio only.
2. **The Urdu is matched to the loudness of the Arabic that stays** (LUFS), not to the English it replaces.
3. **Arabic, the Salam greeting, pauses and every other sound stay untouched, on the original timeline.** Arabic text is not printed in the review file (only where it helps to check).
4. **No re-listening for mixed English/Arabic lines** (it wastes time): split from the text, this speaker's pace and the audio's own pauses.
5. **API voice = sentence by sentence, assembled automatically.** Blocks are only for the manual route.
6. **OpenAI/ChatGPT is never used** (`assertNotOpenAi`, tested).
7. **Never write a secret into the repo, tests, docs or a zip.** Keys live in the encrypted store (`src/utils/vault.js`) or environment variables; text settings that are private go to the same kind of store (`settings.js` → `PRIVATE_TEXT`). A key that was exposed anywhere is treated as compromised: revoke it.
8. **Fish Audio: only documented model names are sent** (anything else makes the server use the paid model); the free model is `s2.1-pro-free`.
9. **Lip-sync touches only the Urdu stretches**; kept speech keeps its real lips.
10. **One voice for every sentence (v0.9.0).** Every request of a run carries the same voice id and the same explicit parameters (Fish: `reference_id`, never an inline `references`); the settings are read once per run; a Fish cloud request without a voice id is refused before it is sent; `tts/_voice.json` makes a later run with another voice stop and ask (regenerate all → old audio to `_stale`, or go back).
11. **The Whisper models are large-v3 by default — "always"** (text, language detection, block listening). A saved settings.json that still holds the OLD defaults is upgraded once; a value the user chose stays (`settingsVersion`).
12. **Step 1 starts without a question; step 2 builds the translation request without a question**; `translation_ur.txt` is created holding `past here` and is **never written over** (the AI prompt never mentions it). The menu numbering since v0.9.0: 1 Transcribe · 2 Review · 3 Urdu audio · 4 Lip-sync — and since v0.15.0: 4 **Video editing** (lip-sync is the first entry of its menu).
13. Numbering: the newest release carries the highest number; earlier releases are 0.x in time order (0.1.0 first … 0.15.0, then 1.0.0). Test files carry the version they were written for (`v0_09` … `v0_15`, `v1_00`, `v1_01`). Do not renumber existing releases.
14. **Voice conversion is optional and never blocks the core path (v0.10.0).** Seed-VC is local (no data leaves the machine except its own model download), never bundled (GPL-3.0 as listed by a mirror; repository archived), asked once per run (Yes / Not now / Never → `voiceConvert`), always starts with ONE sentence the user can listen to, never touches `tts/uXXXX.*`, and any problem (no Python/GPU/Seed-VC, a failed sentence) falls back to the original voice with a clear message. Arabic/Salam/pauses are unchanged (decision 3). `--length-adjust` stays 1.0.

15. **Nothing is sent to a lip-sync service without explicit consent (v0.11.0).** Order, every time: key → models (asked of the service when it can be) → estimate → a warning that faces and audio leave the computer → consent (default No) → ONE clip first → the rest. Only Urdu stretches are ever sent. Prices are never claimed, only estimated. Resume never re-sends; 401/402/403 and 3 identical failures stop the run. ElevenLabs has no API route (manual steps only). No third-party code is bundled.

16. **The job folder shows only what the user uses (v0.12.0).** At the top: `review.txt`, `translation_request*.txt`, `translation_ur.txt`, `output/` — and `tts/` (the person works in it, and compares `tts/_vc`). Everything else is in `operations/` (v1.0.0: `lipsync/` moved in; `tts/` was moved in and **taken out again on purpose**) (`jobPath()` is the only place that knows this). Older jobs are moved there on first use: never overwrite, never delete. The AI prompt must forbid exactly the failures seen in real replies (repeat, escaped tags, joined words), and the reader must survive them or refuse with a message the user can act on.

17. **The two source-language settings (v0.13.0).** *Language to translate and dub* (`dubLang`, default English) and *language to ignore* (`ignoreLang`, default Arabic, or **off** = dub the whole recording). The target stays Urdu. The dubbing list holds only languages Whisper handles at **≤ 10 %** error on clean read speech (v0.15.0; was ≤ 30 %; large-v2 numbers; large-v3, the tool's default, was not measured here) — **Arabic (16 %) is the one deliberate exception, only in the ignore list** (`IGNORE_EXTRA`): ignored speech is never translated, and Arabic is the user's core case. Languages are picked, not typed. Inside the tool the role tags stay `en`/`ar`; real languages appear only at the edges (Whisper `--language`, review tags, the AI request, messages). Automatic splitting of mixed lines exists only for a Latin-script dubbed language + Arabic ignored language.
18. **Saved voices (v0.13.0).** A voice cannot be saved "as text": Seed-VC is zero-shot and needs a 15–25 s recording each time, so a saved voice IS that recording, stored only on the user's computer, offered as a choice at step 3 and optionally as the default. The tool reminds the user to use only voices they have the right to use.

19. **Seed-VC in its own environment (v0.14.0).** Seed-VC pins PyTorch 2.4.0 (wheels for Python ≤ 3.12), so on Python 3.13 pip failed with ResolutionImpossible. The installer now never installs into a system Python: it makes `models/seed-vc-env` (venv) from Python 3.10 → 3.11 → 3.12, and on Windows offers `winget install Python.Python.3.10` when none exists (asked first). This also keeps the pinned PyTorch away from the one the local Urdu voice model uses. The speed-up cap default is 1.5; a saved 1.35 migrates once.
20. **Natural pauses (v0.15.0).** Four settings (0.3 between sentences · 0.45 before the recitation, floor 0.15 · 0.3 after it). The scheduler speeds the Urdu up (within the cap) to *aim at* the wanted pause and lets it shrink to the floor rather than cutting; only past the floor does it cut. `minGapSec` is gone.
21. **STEP 4 is "Video editing" (v0.15.0)** = the Awasil Captions tool, merged with its rules unchanged (locked default fonts, look settings only inside a font entry, 20 % safe area, RTL marks, verses, the AI contract). Its look and feel is the main tool's: arrow-key menus, `say` lines, the status animation, English only. Integration: same Whisper engine and model, same ffmpeg, **same API keys** (shared key file; they are never written into settings.json), settings under `captionsTool`, output in `Captions/` with internals in `Captions/operations/`. The Whisper *source-language* menu of this step is not limited to 10 % (Arabic is its main use) but shows each language's measured error.
22. **Lip-sync is the first entry of the Video editing menu** (`lipSync({})` asks which dub only when there are several). It makes a new video, so the order of work is lip-sync first, captions last.
23. **Seed-VC installs without `resemblyzer` (v0.15.0)** — it is imported only by the project's `eval.py`; its dependency `webrtcvad` has no Windows wheel and its compile needs the Windows SDK (a real install stopped at `io.h`). The installer works from a filtered copy (`requirements-awasil.txt`) and never edits the project's file.

24. **ONE stop with ALL the questions, at the start of step 3 (v1.0.0.** After the Urdu audio exists the tool asks everything together — voice copy (engine, whose voice, convert all without stopping | stop after ONE sentence), video or audio result, picture slow-down, dubbing style, preview yes/no (the finish/shutdown question was REMOVED) — and then asks NOTHING, so the run is unattended while the computer stays on. No "last touch" question at the end. The last answers become the next defaults (`lastResult`, `voiceCheck`, `videoSlow`, `mixStyle`); the shutdown choice is never saved.
25. **Short lines are merged by the AI, not crammed (v1.0.0).** A line spoken in ≤ 1.5 s is marked `(SHORT x s)` in the request; the AI may merge it with a neighbour (silence ≤ 1 s) by writing the whole Urdu sentence on the first line and `=` on the others; `checkMerges` validates; `buildTimeline` makes one event.
26. **Balanced fitting (v1.0.0; corrected 2026-12-07):** the levers are NOT used one after another up to a limit (that was the first, wrong, reading: tiers with speed → picture → silence inside each tier). They are used TOGETHER: effort e per sentence → speed 1+e(cap−1), silence e·half, picture only when e>0.4 (the easy two first); nothing reaches its limit except at e=1 (worst case, then cut + report). **The dub is never longer than the original** (also for audio only).
27. **Never show the ignored language's letters (v1.0.0):** every run of its script becomes `…` (any script the masking knows, not only Arabic). **Superseded:** the rule for the ignored language is the SCRIPT — `isIgnorable(code, dub)`: WER ≤ 10 % OR a script different from the dubbed language's (Urdu never). The mixed-line split and the masking work for any two scripts (`scripts: {dub, ignore}`; `mixed.js` `wordScript`/`scriptRuns`). Known limit: CJK text without spaces splits less precisely.
29. **File names say what was done (v1.0.0 update, first real run):** `naming.js` `dubBaseName` → `dub_ur_<source>[_<copy>]_<style>[_slowed]`; same choices = same name (replaced), different choices = separate files; lip-sync adds `_lipsync` to `job.dubBase`. **Voice-copy progress:** `convertAll` calls `onProgress({starting:true})` before each sentence and step 3 refreshes the status line every second (a CPU run takes minutes per sentence — it must never look frozen). **First-run findings fixed:** report counted "normal speed" wrongly (now by real tempo), sizes under 1 MB in KB, the "first estimate" label, honest Seed-VC-on-CPU and transcription-time figures (measured).
28. **No shutdown option (v1.0.0):** the only requirement is that the computer stays on/awake; `finish.js` was deleted. **Preview** is a question of the single stop; after it the tool asks once whether to go on. **API pre-flight** (`apiPreflight`) runs inside the stop. **Reports:** the simple terminal report (step 3, step 4 export, lip-sync) carries the recommended computer; `dub_fit_lipsync.mp4` is in `output/`. **Captions** of a tool-dubbed video come from `ownUrduCues` (no second transcription). **Version stays 1.0.0 until the GitHub upload.** `.gitignore` is in place.
28. **National Geographic dubbing style (v1.0.0):** the original is ducked (not muted) 12 LU under the Urdu and the mix is normalised to −24 LUFS, true peak ≤ −2 dBTP. The official spec was not found — say so and keep the numbers editable.
29. **Whisper models: only large-v3 and medium (v1.0.0).** A saved smaller choice becomes medium once (`settingsVersion` 5).
30. **A job folder renamed by hand is followed (v1.0.0):** the folder name is the id; `loadJob` corrects `job.json` and keeps `renamedFrom`.
31. **Job labels (v1.0.0):** `Dubbed · voice copied (engine) · National Geographic style · picture slowed in places · lip-sync` — an extra only when it really happened.
32. **Captions are two screens (v1.7.0):** choose the video, then check and start. Ask nothing the tool already knows, nothing at export time (those choices live in the step's Settings), and keep text and look behind their own sub-menus.
33. **No `test_dub.mp3` (v1.0.0:** the tool no longer builds it (a second full render that could overlap the Arabic); one left by an older version is deleted when step 3 has finished successfully — only then, only that name. It was not renamed into the outputs because it may overlap kept speech and is not a complete result.
34. **RVC is deliberately not added (v1.0.0):** it needs per-voice training on a GPU; the tool works from one short sample. MeanVC2 is the second, small engine.
35. **Docs are part of every release:** README, USER_GUIDE, SCHEMA, DEVELOPMENT and CHANGELOG are all updated with every detail; code comments are English; `npm test` never stops at the first failure.

## Roadmap for the NEXT update. NOT started in 1.0.0.
1. **Works on Linux and Hugging Face.** Already portable: Node ESM, all paths relative to the tool's folder (`PROJECT_ROOT`) with env overrides, FFmpeg/Whisper through configurable binaries, tests run on Linux. Windows-only today and to be handled: the winget Python install and the PowerShell removal commands in `downloads.js`, the audio.cpp *Windows* CPU package in `meanVcSetup.js` (needs a Linux asset and a platform switch), `py -3` lookups in `python.js`. Hugging Face Spaces adds: no interactive terminal (a thin web/HTTP front or non-interactive flags over the same workflow functions), ephemeral disk (jobs and models must live in a mounted/persistent path), the model cache through `HF_HOME`, port 7860, no GPU on the free tier (CPU engines only).
2. **Ready to export as a package independent of any runner.** `bin` is already declared in `package.json`; to do: a self-contained distributable (`npm pack` contents list, or a Docker image with Node + FFmpeg + whisper-ctranslate2, or a Node single-executable build), a documented `DUB_*` environment/config surface, no reliance on the current directory or on a particular shell, fonts/themes bundled, and a check that it runs from a clean folder.
3. **Ready to upload to GitHub (done).** `.gitignore`, LICENSE (source-available, permission required), CI workflow and a GitHub-facing README exist. Never commit a key (decision 7).
4. **Other target languages (idea, NOT started).** Today the target is ALWAYS Urdu (only the source language and the ignored language are settings). Dubbing into another language means: a voice engine for it (local model or API voice), the translation request/reply wording and the language tag, captions fonts/themes and right-to-left handling for that script, the speed hints and the Urdu-specific checks (script masks, Salam handling), and a target-language setting with its own accuracy/voice notes. Test each new target on real speech before listing it.
Order suggested: (3) first — it is only files; then (1) the platform switches; then (2) the package, because it should be built from the Linux-tested tree.

## Conventions and release
- Plain semver. Newest CHANGELOG entry first; heading `## [x.y.z] — YYYY-MM-DD — title`; English; what changed by area, why (root cause — say plainly when it was our own mistake), what was removed, known limits, and a closing "Not tried" list. All documentation is written in English.
- README title carries the version (`# Awasil Dub CLI — vX.Y.Z`); `tests/release.test.js` asserts `package.json`; `scripts/check-release.mjs` ties README, CHANGELOG, docs and tests together (`npm run check`).
- Every non-obvious change carries a short comment `// Batch vX.Y.Z: why` (this tool's releases are its batches).
- Program-level check before release (not shipped — `tsc` is a developer tool): `tsc --allowJs --checkJs --noEmit --noUnusedLocals …` over `src/` and `bin/`; fix unused imports/locals and undefined names. Then `node --check`, `npm test`, `npm run smoke`.
- Destructive file rewrites back up first (`work/review.before_*.txt`, `translation_ur.prev.txt`) and ask first; unreadable/invalid AI replies are errors, never silently repaired.
- Release: bump `package.json` + README title + the version test, add the CHANGELOG entry at the TOP, run the checks, zip as `awasil-dub-cli-vX_Y_Z.zip` without `node_modules`/`Jobs`/`logs`/`settings.json`, delete superseded zips.

## Target languages (v1.1.0)
- `src/pipeline/targets.js` is the only table of per-target data (prompt words, voices, MMS model, ASR code, spacing rule). `languages.js` keeps a live `TARGET` object; `getSettings()` syncs it with `settings.targetLang`, so every reader sees the same target.
- Internal names stay as they were: event type `"ur"`, ids `u0001`, `translation_ur.txt`. They mean "a dubbed sentence", not "Urdu".
- Only Urdu is tested. Persian, Russian, English need a real run each: translation quality, voices, caption fonts (Cyrillic). Chinese was removed as a target (no MMS model, needs a CJK font); `targets.js` can take it back as one more entry with `spaced: false`.
- Shared across targets: Seed-VC (the voice copy is language-independent), fitting, mixing.

## Dubbing style, gaps, tone, Fish voices (v1.1.0)
- `schedule.js`: `fillMin` (slow a short clip to fill its English, floor ×0.88), `startDelay`/`startDelays` (lead-in; `fitting.js` reduces it with effort and drops it at effort ≥ 0.5, `LEAD_IN_GONE_AT`). `natgeo.js` ducks from the clip's real start.
- `toneMatch.js`: 7 octave bands, gains from the average difference, clamped ±6 dB, re-centred; applied in `renderDub` through `toneEq`. The room is handled by `roomMatch.js`.
- `roomMatch.js`: `matchRoom` finds the quietest real gap (`findGaps`/`pickQuietest`) → looped room tone laid under muted English spans (`makeToneFill`, standard style only); RT60 from the median decay slope after speech stops in ≥ 3 pauses (`rt60From`) → a few short echoes (`reverbFilter`, ffmpeg `aecho` with 1:1 gains; together they carry `wet`² of the voice energy, `wet = 0.08 + 0.22·RT60`, max 0.35). `renderDub` refuses a sentence that comes out silent (`clipPeak`). Do not use a filter that replaces the direct voice. Computed once before timing analysis (stages.js), applied in `renderDub` (`room`) and in the preview. Settings `roomMatch` (reverb) / `noiseMatch` (room tone). Approximations; never judged by ear.
- `utils/numberedMenuCore.js` (pure layout/keys) + `utils/numberedMenu.js` (terminal prompt) — numbered menus used by `askMenu` on a real terminal; scripted mode and non-TTY use inquirer. `pipeline/uninstall.js` — Settings → "Destroy the tool completely": `planUninstall` (known places only, `isSafeTarget`, `isToolFolder`), `executeUninstall` (removes items, then a detached helper removes the tool folder after exit; never runs from scripted defaults — the word `DELETE` is required). `config.js` `userDataDir`/`modelsHome`/`resolveModelDir` decide where models live (legacy `<tool>/models/<name>` still honoured). Wav2Lip is its own menu entry, not an API provider.
- `wav2lipSetup.js` + `wav2lipFlow`/`offerWav2LipSetup` (stages.js), (local, not an API provider): `setupCommands` (git clone → venv from Python 3.10–3.12 → pip: `torch>=2.1,<2.6`, `librosa==0.9.2`, `numpy<2`, numba, scipy, opencv-python, scikit-image, tqdm; CPU index unless `nvidia-smi` sees a GPU), `fetchWeights` (mirrors in order, `.dl` file renamed only when SHA-256 matches: wav2lip_gan.pth `ca9ab7b7…c3d8`, s3fd `619a3168…3543` — digests read from the mirrors' file pages), `runWav2Lip` (one `inference.py` per clip, `temp/` created first, `--face_det_batch_size 4` on CPU, errors logged to `_error_wav2lip_<n>.log`). Settings: `wav2lipDir`, `wav2lipCommit`. Tested with fakes only (fake fetch, fake spawn); the real program and downloads were never run.
- `api/elevenVoices.js`: `GET /v1/voices` and `POST /v1/voices/add` (multipart, header `xi-api-key`); picker `pickElevenVoice` in stages.js; setting `elevenlabsVoiceChosen`. Written from the API description; never run against the service.
- `api/fishVoices.js`: `GET /model` (self, title, language, page_size, page_number) and `POST /model` (multipart, private, train_mode fast). Written from the docs; never run against the service.
- Sources for the style: UN-style voice-over practice (original at full level 1–2 s, then ducked), AES papers on ducking (≥ 7 LU for voice over voice; about 15 LU over ambience).

## v1.5.5 notes
- **Never edit `src/data/quran-uthmani.txt`.** The Tanzil terms allow verbatim copies only. `tests/v1_12.test.js` hashes it (line endings normalised); a change fails the test. To update it, download the file from tanzil.net (Uthmani, text format with the pause marks, "txt-2") and replace it as is.
- **The matcher's limits** (`LIMITS` in `quran.js`) were calibrated on perturbed verses (a wrong letter, a dropped word, spelling without marks: ≥ 95 % found, the rest are phrases that occur in several places) and on ordinary Arabic prose and hadith (no false match). Change them only together with the tests that pin the behaviour. A match always replaces the unit text with the exact verses, so a wrong match would put a wrong text into the review file: prefer "no match" when in doubt.
- **Settings is one flat list** laid out by `settingsLayout.js`; to add a setting, add its entry in `settingsEntries` (or `apiEntries` / `fittingEntries`) AND its value to one section of `SECTIONS` (a test fails otherwise), then handle it in `handleSetting`.
- **Smoke tests** that call `main()` seed `welcomeDone: true` in `settings.json` (the welcome questions are asked once, and not in `--answers` runs).

## v1.6.1 notes
- **Option texts:** the name says what the option does, in few words; `hint` only when it can change the decision or explains an unclear term. Technical names (models, engines) belong in the hint.

## v1.6.0 notes
- **Arabic as the language to dub** is an exception to the 10 % rule (`DUB_EXCEPTIONS` in `languages.js`): the tool is needed for Arabic lectures, so the list shows Arabic with an honest label instead of hiding it. Any other language above the limit stays hidden. A language cannot be ignored next to itself: `resolveLangs` reads `dub === ignore` as `off`, and `askAudioLanguage` moves a kept Arabic to the Quranic verses (`keepAfterClash`).
- **Verse text and numbers:** the tool never shows or stores a verse number. `matchQuran` returns a `ref` for tests and logs only; `markVerses` does not copy it into a unit; `reviewFile.js` writes the spoken words only. The matcher's job is to say WHICH WORDS are a verse, not where the verse is.
- **Three kinds of candidate** (`markVerses`): whole recitation (the unit becomes a kept line), embedded verse (listed in `embedded` for `verseSplit.js`), nothing. For dubbed Arabic the candidates are the dubbed lines (`role en`); for the other modes the Arabic lines (`role ar`). After the cut, `releaseNonVerses` sends the speech parts of an Arabic line back to the dubbed role in the "only the verses are kept" mode.
- **Never hang:** every limit lives in `LIMITS` (`quran.js`); a new loop over words must check `ctx.late()`. `splitEmbedded` failures are caught in `transcribe.js` (the lines stay whole, with a warning).
- **Calibration:** raising a limit that lets more passages through can turn a common phrase into a verse; the tests pin the takbir, the tawhid, the tasbih and inshaa Allah to "no match". Re-run `tests/v1_12.test.js` and `tests/v1_13.test.js` after any change.
- **Fake engine:** `FAKE_AR_TEXT` (one text for every Arabic file) and `FAKE_CHUNK_TEXT` (a JSON file mapping a chunk name such as `c0001` to its text) let a test put real Quran words into step 1.
- **Project skill:** `.claude/skills/awasil-dub-cli/SKILL.md` is the working guide for a coding assistant (layout, loop, release procedure, user-experience rules); keep it in step with the version.
