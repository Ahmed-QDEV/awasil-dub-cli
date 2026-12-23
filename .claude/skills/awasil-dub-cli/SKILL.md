---
name: awasil-dub-cli
description: Working guide for Awasil Dub CLI: layout, development loop, checks, documentation and release rules, user-experience rules, and the systems (verse recognition, languages, encrypted variables, interfaces).
---

# Awasil Dub CLI — working guide

## 0. Start of a new session (do this first)
- Work on branch `main` of the project's GitHub repository (see `git remote -v` for its address). If the working copy is missing, clone it. Read `CHANGELOG.md` (top entry), `DEVELOPMENT.md` (module list + numbered rules) and `AGENT.md` before changing anything. Do not rebuild a file from a truncated tool result.
- Current version: see `package.json` and the top CHANGELOG entry. Creating tags or GitHub releases may be refused in some session types: do not work around it; hand over the release description instead. Check `git tag` / the Releases page before assuming a release exists.

## 1. The project
Node 18+ ESM CLI (deps `chalk`, `inquirer`) that replaces the speech of one language in a video/audio with speech in a TARGET language. The language that is dubbed defaults to English and can be any of 18 languages at or under 10 % recognition error **plus Arabic** (1.6.1, deliberate exception: Arabic lectures). A second "kept" language (default Arabic) or the **Quranic verses** stay exactly as recorded. Urdu is the default and the only target tried end to end; since 1.5.3 Arabic (free local model) and any language of the voice catalog (about a hundred, API voices) are targets too.
Licence: source-available, permission required, free for personal/internal use; use contradicting Islamic law is prohibited. Never revive dropped ideas (Telegram bot / cloud-storage automation).

## 2. Users and replies
- Intended users are not programmers: Windows + PowerShell, often a CPU-only PC, often working from a phone. Design every screen for them.
- Reply style is set by the person you work with (so far: Arabic, short, phone-sized, answer first: done · assumptions · limits · not verified · what they must do). No unnecessary questions; no half-finished work; say which defaults were chosen.
- Be honest about causes inferred from source rather than reproduced, and about everything never run on real input (the sandbox has no Windows, no GPU, no Hugging Face).

## 3. Hard rules
- **Secrets:** never ask for, use, store or write a token/API key anywhere (files, git config, commits, logs, summaries, skills). Environment tokens may be invalid; do not work around a refused release.
- **Docs and code comments:** fully English; neutral product documentation (nothing about who asked for a change or how it came about).
- **Wording about stored variables:** README/CHANGELOG/release text say only that **the variables are encrypted** (AES-256-GCM; on Windows the key is protected by the Windows account), never "an encrypted file". Developer docs (SCHEMA, DEVELOPMENT) may document the on-disk format.
- **Never auto-confirm destructive actions**, also in scripted/agent mode. **Never replace or delete a result** (see §6).
- OpenAI/ChatGPT is not offered as a provider, on purpose.
- **Verse numbers:** the tool never shows or stores a Quran verse number (review file, report, statistics, docs). Only the SPOKEN words of a recognised recitation are shown, never the whole verse.
- Commit trailers and PR attribution follow the instructions the session gives.

## 4. Interfaces (all share one code path)
- **Terminal:** `bin/dub-cli.js`; `src/index.js` holds the menus. `src/utils/ui.js` is the ONLY place that prints or asks. Menus are numbered by the screen (`numberedSelect`); option names carry no numbers/letters of their own. A menu entry may be a `{ heading }` (1.5.5: shown above the next option, not counted).
- **Web page (default since 1.5.0):** `src/web/server.js` + `session.js` + `index.html`; the page mirrors the terminal session ("Copy terminal" button). Routes need the key `t`: `GET /api/results`, `GET|HEAD /media?job=&file=[&dl=1]`, `POST /api/reveal` (Show in folder). Finished dubs/voices appear as full players between the questions with path, Show in folder, Copy path, Download. After every answer a **"Working — <choice> …"** status line stays until the tool prints something.
- **Agent mode** (`--agent`, `src/agent/*`, `agent/` folder, manual `AGENT.md`): an assistant writes `task.json` actions (`dub`, `check`, `get-settings`, `set-settings`, `set-key`, `list-jobs`, `list-results`, `version-check`, `update`, `menu`). Keys never reach task copies or the transcript; private settings are shown as `(set — kept encrypted)`. The start questions are NOT asked in agent/MCP/`--answers` runs.
- **MCP server** (`--mcp`, `--mcp-config` prints the settings block): 13 tools over stdio, same handlers.
- **Windows start files:** `Awasil Dub.bat` (web), `Awasil Dub (terminal).bat`, `Awasil Dub (agent).bat`, `Awasil Dub (MCP setup).bat`; installer `Install.bat` + `install.ps1` (no .exe, no terminal shortcut; a temporary icon on the shortcut).
- **Updater** (Settings → The tool → Update): reads GitHub, shows what would change, replaces only changed files after agreement, moves old copies to `_backup/<from>-to-<to>/`, keeps a hand-edited file and saves the new one as `….new`, never touches settings/keys/jobs/results. `PROTECTED` in `src/utils/updatePlan.js` starts with `settings.json`, `settings.vault`, `Jobs/`.
- **Main menu (8 entries, 1.6.1 order):** **Do everything automatically** · Transcribe · Review/edit transcript · "I have the translation" · Text to voice · Video editing · Settings · Quit. Option names are short; a `hint` only where it helps a decision. Smoke tests that pick menus by index must be updated when the list changes.
- **Start questions (1.5.5):** once, at the first start (`welcomeQuestions()` in `main()`, guarded by `welcomeDone`, never in agent/`--answers` runs): the language spoken, the language wanted, what is to be left as recorded (a language, nothing, or the Quranic verses). They are also the first three entries of Settings. **Settings is ONE open list** with text headings (Languages · Online services · Voice and dubbing style · Transcription · Lip-sync · The tool), most-changed first (`src/pipeline/settingsLayout.js`: `SECTIONS`, `layoutSettings`). Smoke tests that call `main()` seed `welcomeDone: true`.

## 5. User-experience rules for screens
- Every download/install/processing operation that needs a follow-up ends with ONE summary line (`say.final`, builders in `src/pipeline/finalLine.js`): ✔ went as planned / ⚠ needs attention; says what happened AND what to do next; nothing is printed after it; it comes after the clock line, report and per-item warnings. Declining an install is an answer, not a failure.
- After each processing operation print the time in one line with the clock icon. Machine info is printed once at start and in Settings → Recommended computer, never after operations.
- Never ask a question with one possible answer; never ask the same thing twice; give each menu its own title; offer known values (the video itself as a voice sample) instead of asking for a path. Long options wrap and stay complete (rows counted by terminal cells). Repeated identical failures become one grouped line (`clips 1–6: …`).
- Optional heavy engines are hidden when the hardware cannot run them (LatentSync only with a capable NVIDIA card). Pick the second-highest quality when the highest is a known poor default (GFPGAN default OFF; Wav2Lip quality `maximum`).
- Any step can be started first (1.5.3): a step that finds nothing ready offers "What now?" (`offerEarlier` in `stages.js`).
- **Target-language picker (1.5.3):** free local languages first (no key), then every API language, each with 🔑; choosing an API language → model → key (asked only if none saved) → the service is asked which languages that model speaks.
- **Automatic mode screen (1.5.4):** after the video is chosen, `printMap` prints `planMap(...)` (steps with short labels, `🔑 <service>` on steps sent to an online service, `· this computer` on the others); the "Start? It runs by itself…" confirmation is the very next statement (a test enforces it).
- **Review file (1.6.0):** `AR`/dubbed-language tag = dubbed, `QR` = kept recitation (spoken words only), `?` = unsure (also every cut that is an estimate); the ignored language's letters are `…`.

## 6. Systems
- **Pipeline:** step 1 transcribe (Whisper, per-passage language detection, mixed-line splitting by script, verse recognition) → `Jobs/<name>/review.txt`; step 2 review + translation request (`promptBuilder.js`); step 3 target audio (local model, API voice, hand-made audio, big-block mode, voice copy with Seed-VC/MeanVC2); step 4 mix/assemble (original audio is the timeline; mix styles `standard`, `natgeo`, `news`) and optional lip-sync/captions. Settings `whisperModel` etc. default large-v3.
- **Roles inside the tool:** unit `lang` `"en"` = the language that is dubbed, `"ar"` = kept as recorded (+ `"ur"`); tags come from `L.labels` (dub tag = code upper-case, `QR` = recognised recitation, role `"ar"`). `resolveLangs(dub, ignore, quran)`: ignore `off` (or equal to dub) = nothing ignored; `engineLangs(L)` = the pair the speech engine works with.
- **Quranic verses (1.5.5 → 1.6.0):** `src/data/quran-uthmani.txt` is the Tanzil text, byte for byte — NEVER edit (`.gitattributes` `-text`, a test hashes it; credit stays in README/review file/report). `src/pipeline/quran.js` (pure): reduceWord, seed votes on diagonals, local alignment, `matchQuran` → mode `whole` (a recitation, possibly several verses/pieces) or `embedded` (≥ 5 matched words inside a longer sentence); `markVerses` (candidates `lang==="ar"`, or `"en"` when Arabic is dubbed), `releaseNonVerses`, `stripVerseNumber`. The matcher still returns `ref` for tests/logs ONLY. Weak matches (coverage < 0.9, sim < 0.85, matched < 4) are always `?`. **Limits** in `LIMITS` (1500 ms per passage, 120-word windows, loop guard, 120 s pass budget → `skipped`): a new loop must check `ctx.late()`; the takbir/tawhid/tasbih/inshaa phrases are pinned to "no match" by tests. `src/pipeline/verseSplit.js`: a verse inside a sentence is cut out (`partsOf` → `placeCuts` → `splitUnit`, `splitEmbedded` uses the original audio): speech/verse/speech lines, cut from the letters at the speaker's own pace and snapped to real pauses, all `uncertain`; failures are caught in `transcribe.js` (lines stay whole, warning).
- **Modes of the kept-things setting:** A = a language is ignored (Arabic lines annotated by the matcher); B = only the verses kept, English etc. dubbed (engine listens for Arabic too; non-verse Arabic goes back to the dubbed role marked `?`); C (1.6.0) = **Arabic is dubbed** (`DUB_EXCEPTIONS`), recitations kept, every line is a candidate. A kept Arabic is moved to the verses when Arabic becomes the dubbed language (`keepAfterClash`).
- **Never-replace rule (1.3.0):** the tool never overwrites/deletes a result. Use `src/pipeline/safeNames.js` (`freeName`, `freeStem`, `nextLipName`, `latestLipVideo`) for every new output; numbers come from files that exist. Anything that must make room is MOVED aside (`archiveResults`, `output/old_drafts/`). `composeLipsync` throws `WOULD_OVERWRITE` as a safety net. Redo keeps the first result: new outputs get `(2)`, `(3)`.
- **Lip-sync:** Wav2Lip in two stages (`AWASIL_STAGE1`, `wav2lip_io.py`, `wav2lip_stage2.py`), results cached by content hash in `lipsync/_cache/`; services (sync.so, HeyGen) by API; settings-aware redo (`lipsyncTag.js`, `askRedo`).
- **Target languages:** `voiceCatalog.js` (pure), `targets.js`, `liveLanguages.js`, `targetScreen.js`. Settings `targetLang`, `targetEngine` (`local`|`api`).
- **Text to voice (1.5.3):** `src/workflow/textVoice.js` + `src/pipeline/textVoice.js`; job marked `kind: "text"`.
- **Automatic mode:** `autopilotCore.js` (pure: `runPlan`, `planProblems`, `planMap`) + `autopilot.js` (screens). Runs only after live checks (`readiness.js`, `src/api/ping.js`) are all ok; an unprovable key is never accepted; a lip-sync service is used only if its price is known and ≤ `autoMaxUsd` (default 10); ends with ONE ✔/⚠ line.
- **Encrypted variables (1.5.4):** `src/utils/vault.js` (AES-256-GCM, random nonce per write, random 256-bit data key; on Windows wrapped by DPAPI through `powershell.exe`, otherwise a 0600 key file; an unopenable store is moved aside, never overwritten) and `src/utils/secretStore.js`. `src/api/keys.js`: env var first → migrate legacy → store. `src/settings.js`: `PRIVATE_TEXT` (typed/pasted values → encrypted) vs `PLAIN_TEXT` (fixed-list choices, booleans, pinned commits → settings.json); every string default must be in exactly one list (test). Shared settings file `~/.awasil-cli-settings.json` (`AWASIL_SETTINGS_PATH`); per-copy `settings.json` (`DUB_SETTINGS_PATH`). Env vars: `ELEVENLABS_API_KEY`, `FISH_API_KEY`, `AZURE_SPEECH_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `KIMI_API_KEY`, `SYNC_API_KEY`, `HEYGEN_API_KEY`.
- `SETTINGS_VERSION` is 6; bump it and the tests that assert it when a default changes (`migrateSettings`).

## 7. Development loop
1. Put logic in a small PURE module (returns data, no printing); keep screen code thin. Unit tests must never import `src/utils/ui.js` (chalk is missing in the sandbox). Smoke tests copy `src` + `tests/stubs` into a temp project; scripted answers are matched by regex on the question text and an UNUSED answer fails the test (delete the answer when a question disappears; answers pick by choice VALUE). Tests that set env paths must set them BEFORE the dynamic `import()` of src modules.
2. Add tests in the newest `tests/vX_YY.test.js` (currently `v1_13`) and register it in `scripts/run-tests.mjs`. Every logic module under `src/pipeline|api|utils|captions` must be mentioned by some test (enforced by check-release).
3. Checks, in this order:
   - `node scripts/check-release.mjs`
   - tsc (must print nothing): `tsc --allowJs --checkJs --noEmit --noUnusedLocals --target es2022 --module nodenext --moduleResolution nodenext --skipLibCheck src/*.js src/*/*.js src/*/*/*.js bin/*.js scripts/setup.mjs 2>&1 | grep -E "TS6133|TS6192|TS6196|TS2304|TS2552|TS2551" | grep -v Buffer`
   - affected tests, then the whole suite: `(nohup timeout 590 node scripts/run-tests.mjs all > /tmp/x.log 2>&1 &)` then poll with `sleep` (≈200–300 s; keep each tool call under ~120 s). `node scripts/run-tests.mjs unit|smoke|all`.
4. Sandbox: real ffmpeg/ffprobe, python3 (numpy, cv2), Chrome + Playwright, GitHub reachable; no pip/npm installs (network off for Bash), no Hugging Face, no Windows/PowerShell/GPU. State plainly what was therefore not run for real.
5. Fake speech engine `tests/fake-whisper.js`: tones (880 Hz = Arabic, 300 Hz = English); env `FAKE_AR_TEXT` (text of every Arabic file), `FAKE_CHUNK_TEXT` (JSON file: chunk name such as `c0001` → text), `FAKE_ARGS_LOG`, `FAKE_LOW_LANG`/`FAKE_HIGH_LANG`.
6. Cast union-typed ids with `/** @type {any} */`; remove unused imports (noUnusedLocals); JSDoc braces such as `{ a, b }` in a comment are read as types (write `{{a:number}}`); `import config from "../src/config.js"; config.defaults`. Grep-style tests on `stages.js`/`index.js` text must be updated when wording changes.
7. Sub-agents may be rate-limited: do bulk edits by hand then.

## 8. Documentation layout
README (short; title `# Awasil Dub CLI — vX.Y.Z` and ONE "**New in X.Y.Z:**" paragraph per recent version) · USER_GUIDE (title `(vX.Y.Z)`; details per feature, in plain words for a non-programmer) · SCHEMA (`## vX.Y.Z additions`: formats, settings, routes) · DEVELOPMENT (module list — add every new module — and numbered rules/notes) · AGENT.md (assistant manual) · CHANGELOG (`## [x.y.z] — YYYY-MM-DD — title`, newest first, bullets **New / Changed / Fixed**, then **Verification** and an honest **Not tried**; ends with "Everything in <previous> remains as it is." when true).

## 9. Release and upload procedure
1. Bump only when a new version is wanted ("on the same version" = amend that version's CHANGELOG entry). The version must agree in: `package.json`, README title, USER_GUIDE and SCHEMA titles, `tests/release.test.js` (`assert.equal(pkg.version, …)`), and the newest CHANGELOG heading (dates non-increasing). `check-release` verifies this.
2. Run the checks of §7 (all green) → `git add -A` → commit → `git push origin main`.
3. Zip: `git archive --format=zip --prefix=awasil-dub-cli/ -o ../awasil-dub-cli-X.Y.Z.zip HEAD`; rebuild after any amendment.
4. Tags/releases may be refused in some session types: do not work around it. Every delivered version comes with a copyable English release description (title line + New / Changed / Fixed + Tests + Not tried), created in GitHub → Releases → Draft a new release → tag `vX.Y.Z` → target `main`.
5. Release text follows §3 (the variables are encrypted; no mention of an encrypted file).

## 10. Known pitfalls
- Wav2Lip (pinned commit `bac9a81e…`): an empty frame list makes `datagen` fail (`integer division or modulo by zero`); the patched reader in `wav2lip_io.py` tests filter chains on a tiny frame and raises a clear error. Older ffmpeg accepts unknown scale colour names silently; newer builds reject them: never use undocumented option values.
- GFPGAN made human faces waxy → default OFF (keep the warning text).
- The shared settings file may be read by other programs: after the 1.5.4 migration they no longer find a readable `apiKeys` (environment variables still work).
- DPAPI (Windows account protection) has never run on real Windows; tests use a stand-in runner. On a vault error on Windows ask for the exact message and check `loadDataKey` (fallback to the key file with a warning).
- Never run on real input: the verse recognition on a long real recitation / real engine output, the cut times of a verse inside a sentence (estimates), Warsh/Qalun readings (the shipped text is Hafs), Arabic lecture audio, 1.5.3's real ElevenLabs/Azure language endpoints, speech in languages other than Urdu, the local Arabic model, Windows Show in folder, phones.
- The Quran file came from a public mirror of the Tanzil download (tanzil.net was unreachable from the sandbox).
- Menu positions shift when a main-menu entry is added: update smoke-web/agent/mcp tests. Adding a language to the question-1 list changes what the web smoke test sees.
