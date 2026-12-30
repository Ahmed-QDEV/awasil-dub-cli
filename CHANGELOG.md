# Changelog

Versions from newest to oldest.

## Milestones — the first complete output

| Milestone | Version | Date | Evidence |
|---|---|---|---|
| First complete output **in the tests** (synthetic data and a fake transcription engine) | 0.1.0 | 2026-11-21 | The full-path test ran the four stages through to `test_dub.mp3` |
| First complete output **with the current design** (the original audio is the timeline) | 0.4.0 | 2026-11-21 | The audio test: the part that is not replaced is byte-for-byte identical to the original |
| First complete output **on a real video** (124 Urdu sentences) | **0.6.0** | 2026-11-22 | In 0.5.0 the run stopped at the Urdu audio ("Audio still needed for 124 of 124" and then "No module named 'torch'"). After 0.6.0 the end of stage 4 appeared: "Saved: …\output\timing_report.txt" and the question "Listen to test_dub.mp3…", which means `test_dub.mp3` and the timing report were built. **A conclusion drawn from the run's output, not from a confirmed log.** |
| First **automatic** final file (`dub_fit.mp3` with no question) and first assembled **video** | 0.8.0 | 2026-11-25 | Before it, the final file was requested through a menu, and there was no video assembly |

Important: no result of running 0.8.0 on a real video has been received, so everything in it is "tested by simulation" until it is tried.

## [1.7.0] — 2026-12-30 — Captions in two screens

**Changed**
- Adding captions is now two screens: **choose the video**, then **check and start**. A normal run on a dubbed video is three choices (menu entry, video, Start) instead of about twelve questions.
- A video the tool dubbed is not asked for its spoken language or whether to use its own text; both are known. Listening to it again is under **Text**.
- Starting asks nothing: no confirmation, folder, file name, quality or subtitle questions, and no "what next?". A taken file name gets a number.
- Text and look are sub-menus opened only when wanted; font details are under **Look → Advanced**.
- Short clips ask only how many. Their length and shape (tall 9:16 by default) are in the step's Settings.
- Lip-sync is reached from the first entry of the Video editing menu only (no longer from inside a captions project).

**New**
- The preview picture is shown in the web page.
- Video editing Settings: quality, subtitle file, short-clip shape and length.

**Verification**
- The whole flow runs in tests with scripted answers and a fake engine (choose, text, look, preview, start, clips, settings), with the menu-level smoke tests and the picture-serving routes; the full test suite passes.

**Not tried**
- A real run with real FFmpeg export through the new screens, Windows, a phone browser.

Everything in 1.6.2 remains as it is.

## [1.6.2] — 2026-12-29 — the dubbed voice is heard

- **Silent dub (fixed).** The dubbed voice could be silent wherever speech had been replaced. Cause: when the recording's room was judged to ring, the reverb step returned only the processed sound, turned down by more than 50 dB, without the voice itself. The voice now passes through unchanged and short echoes are added, so the effect is lighter than before. The preview had the same fault. A sentence that would come out silent now stops the step and is named.
- **Arabic keyboard (fixed).** Y and N are understood when the keyboard writes "غ" and "ى", on the web page and in the terminal, and Arabic digits choose menu numbers. In a terminal a yes-or-no answer is now typed and confirmed with Enter.
- **Invented phrases (fixed).** "اشتركوا في القناة" and close variants, and "ترجمة نانسي قنقر", which the engine writes although nobody says them, are removed from the transcript.
- **Verification.** New `tests/v1_15.test.js` renders a dub with real ffmpeg 6.1 and measures that the voice is heard; the whole suite.
- **Not tried.** Windows, a real terminal with an Arabic keyboard, other ffmpeg versions, a real recording, listening to the new echo.

Everything else in 1.6.1 remains as it is.

## [1.6.1] — 2026-12-23 — Clearer menus

- **Short names, gray explanations (changed).** Menu and Settings entries have short names that say what they do; a gray line under an entry appears only where it can change the decision or explains something unclear. Model and engine names moved into that line. The terminal and the assistant interfaces show it too.
- **Main menu (changed).** "Do everything automatically" comes first. "Transcribe a video" names the spoken language and, under it, what is kept as recorded.
- **Languages (changed).** Accuracy is told in plain words instead of error rates. The target list has two headed groups; on the web page the online languages are folded behind "Show all", and every long list has a search box.
- **Web page (changed).** A normal font for the options, a narrower centred column on wide screens, more room for the options.
- **Hidden question (fixed).** A question could open scrolled out of view after a long list; it now stays at the top.
- **Verification.** New `tests/v1_14.test.js`; the whole suite; the page driven and photographed in a desktop browser at phone and computer sizes.
- **Not tried.** A real phone; a real terminal window on Windows.

Everything in 1.6.0 remains as it is.

## [1.6.0] — 2026-12-22 — Arabic as a source language, only the spoken words of a verse, verses inside sentences, no verse numbers, nothing can hang

- **Arabic can be dubbed (new).** Arabic is offered as the language of the recording although its error is above the 10 % limit (the list says so); Arabic lectures are dubbed into the target language and every recognised recitation stays in the original voice. The engine listens in Arabic for every chunk; the dubbed lines carry the tag `AR`, the kept recitation `QR`. A language can no longer be ignored next to itself (a kept Arabic is moved to the Quranic verses when Arabic becomes the dubbed language, with a notice), and question 3 explains how a verse inside a sentence is handled.
- **Only the spoken words are shown (changed).** A recognised recitation shows the exact Quran text of the words that were spoken, never the rest of the verse.
- **No verse number anywhere (changed).** Not in the review file, the step-1 report, the statistics or the documents; `job.stats.quranRefs` is gone. A review file from 1.5.5 that still has `﴿2:255﴾` is read and the number is dropped.
- **Verses one after the other (new).** Several verses recited in a row, also from different places, are recognised and kept together; short common phrases (the takbir, the tawhid, the tasbih, inshaa Allah) are still not mistaken for verses.
- **A verse inside a sentence is cut out (new).** `src/pipeline/verseSplit.js`: a line that holds a verse of at least five matching words is split into speech / verse / speech; the verse stays as recorded, the words around it are dubbed. The cut falls on the nearest real pause, or is estimated from the letters and the speaker's own pace. All new lines are marked `?`. In the "only the verses are kept" mode the Arabic words around a verse go back to the dubbed language, marked `?`.
- **Weak matches are always flagged (fixed).** A recognition with words missing, a loose match or fewer than four matched words is marked `?` even when the engine was sure of the line.
- **Nothing can hang (fixed).** Very long passages are checked in windows (a 1000-word passage went from about 12 s to a few milliseconds), a recited loop is never matched, each passage has a time limit, and the whole pass has a budget with a warning that says how many lines were skipped. A failure while cutting leaves the lines whole, with a warning.
- **The request for the AI (fixed).** With only the verses kept, the kept recitation is still shown to the AI between the lines (it was left out of the instructions before) and is named "Quranic recitation".
- **Project skill.** `.claude/skills/awasil-dub-cli/SKILL.md`: a working guide for a coding assistant.
- **Verification.** New `tests/v1_13.test.js` (26 tests): Arabic offered, labelled and kept out of its own ignore list; the clash rule and explanation; only the spoken words; consecutive verses; weak matches flagged; the takbir, the tawhid, the tasbih and inshaa Allah still unmatched; limits (1000 words, loops, budget, 300 lines); `partsOf`, `placeCuts`, `splitUnit`, `ratesFromMeasurements`; step 1 against the fake engine with an Arabic lecture (recitation, verse inside a sentence, plain speech) and with English dubbed; the review file read back and rendered identically; the AI request; no verse number in any file. `tests/v1_12.test.js` updated to the new behaviour (39 tests).
- **Not tried.** Real Arabic lecture audio and real speech-engine output (only the fake engine and tones with Quran text); the cut times of a verse inside a sentence are estimates (a real recording may need the times moved in step 2); a verse of fewer than five words inside a sentence is not cut out; readings other than Hafs (Warsh, Qalun) are not covered by the shipped text; Arabic accuracy is above the usual limit by design; the Quran file comes from a public mirror of the Tanzil download; Windows account protection of the encrypted variables (unchanged from 1.5.4).

Everything in 1.5.5 remains as it is.

## [1.5.5] — 2026-12-20 — Quranic verses recognised and kept, three questions at the start, Settings as one open list with headings

- **Quranic verses (new).** The tool carries the text of the Quran — the Tanzil Project's Uthmani text, byte for byte as distributed, with its copyright block, in `src/data/quran-uthmani.txt` (Creative Commons Attribution 3.0; credit in the README, in the review file and after step 1) — and recognises a recited verse in the transcription by its words (`src/pipeline/quran.js`): marks and the shapes of alef, ya, ta marbuta and hamza are ignored; rare words vote for the place in the Quran; the passage is then aligned word by word, so a wrong letter, a missing word or an extra word does not hide a verse; up to three pieces per passage (a Basmala before a verse, a second verse); accepted only when at least 80 % of the passage's words are covered and at least three words really match. A recognised passage gets the **exact text** of the Quran and its number and becomes a line tagged **`QR`** in the review file: `QR | ﴿2:255﴾ …` (kept as recorded like `AR`, its text shown, not masked; `QR?` when the passage stops inside the verse or the match is not perfect). A passage that is not recognised stays as it was.
- **Only the verses kept (new).** Question 3 can be *Quranic verses* with no language ignored (`ignoreQuran`): the speech engine then also listens for Arabic, the verses stay as recorded, and Arabic that is not a verse goes back to the dubbed language marked `?` with a warning (`releaseNonVerses`). With Arabic kept (the default) the verses among it are shown with their exact text. The explanation — verses are dubbed badly (stiff wording, wrong pronunciation), so the reciting voice is left and the rest is cut out and dubbed — is shown with the question.
- **Three questions at the start (new).** Once, when the tool first starts (never in an assistant or `--answers` run; each can be skipped): the language spoken, the language wanted, and what is to be left as recorded (a language, nothing, or the Quranic verses). They are also the first three entries of Settings (`src/pipeline/langQuestions.js`, `src/workflow/languageScreens.js`).
- **Settings is one open list (changed).** The group buttons are gone: every entry stands under a text heading that says what it belongs to — Languages · Online services · Voice and dubbing style · Transcription · Lip-sync · The tool — ordered by how likely a person is to change it (`src/pipeline/settingsLayout.js`). Menus support headings (numbering counts options only; a heading is repeated as "(continued)" at a page break); the web page shows them between the buttons and assistants see them as `section`.
- **Report (new).** After step 1: "Quranic verses recognised: …" with the credit line, and the final line counts the verse passages kept.
- **Verification.** New `tests/v1_12.test.js` (39 tests): the shipped Quran text (hash with line endings normalised, 6236 verses, the count of every checked sura, the copyright block); `parseTanzil`, `reduceWord`, `wordSim`; the matcher on exact verses, short verses, the Basmala (alone and before a verse), several verses in a row, two pieces, partial passages, 96 changed verses (a wrong letter, a dropped word, spelling without marks: all found), six ordinary Arabic sentences (none matched), passages under three words, a verse inside a long sentence (not matched), speed; `markVerses`, `releaseNonVerses`, `refMark`/`readRefMark`; the review file round trip in both modes; step 1 against the fake engine (verse recognised, ordinary Arabic left alone, only-verses mode with the verse kept and the rest sent back); the questions' choices and settings mapping; the layout of Settings (every entry in exactly one section, checked against `index.js`); headings in menu lines, the web page and the assistant view. The smoke tests of Settings, target language, web (the welcome questions answered in the page, the headings in the choices), agent and MCP were updated for the open list. A screenshot of the web page showed the headings above their entries.
- **Not tried.** Recognition on a real long recitation or on real speech-engine output (it was calibrated on perturbed verse text and on ordinary Arabic, not on audio); the Quran file was copied from a public mirror of the Tanzil file (the Tanzil site could not be reached from here) — its verse counts were checked and it was compared with a second mirror (differences only in marks), but it has not been compared with the download at tanzil.net; Arabic is not offered as a language to dub (its recognition error is above the 10 % limit), so a lecture in Arabic with verses is not covered; the Windows account protection of 1.5.4 has still never run on Windows.
- **Limits (by design).** A verse is looked up as a whole passage: a verse inside a long sentence with other words is not cut out, and two verses from different places spoken without a word between them may not be recognised — split the line in step 2.

Everything in 1.5.4 remains as it is.

## [1.5.4] — 2026-12-19 — Encrypted variables, a map of the automatic mode before the last confirmation

- **The variables are encrypted (new).** API keys and every text value typed or pasted in Settings (voice ids, reference ids, folders and addresses of the optional tools, vocabulary, keep-phrases, Ollama address) are stored encrypted with AES-256-GCM (authenticated; a new random nonce for every write). On Windows the key that opens them is protected by the Windows account (DPAPI, current-user scope); elsewhere, or if PowerShell cannot be used (a warning says so), it is kept in a file readable by its owner only. Values chosen from a fixed list (models, voices of a list, pinned commits) and all numbers and switches stay in `settings.json`; a test makes sure every text default is classified exactly once.
- **Updating is safe (new).** The keys live in the user profile, outside the tool's folder, and the private settings of a copy sit beside its `settings.json` where the updater already keeps its hands off, so updating the tool or unpacking a newer version over it never touches them. "Erase everything" lists the new storage with the keys.
- **Older values are moved (new).** A key saved as readable text by an older version (`apiKeys` in the shared settings file) and private text values in `settings.json` are written to the encrypted storage, read back and compared, and only then removed from the old file; the rest of those files is kept. If the storage cannot be opened, the readable value stays and keeps working. A storage that cannot be opened later (damaged, or made for another account) is never overwritten: it is moved aside under another name.
- **Assistants see no private value (changed).** The agent and MCP `get-settings` / `set-settings` answers show a private value as `(set — kept encrypted)`; archived `set-settings` tasks hide them as `set-key` tasks already did. Environment variables still take priority over saved keys.
- **A map before the last confirmation (new).** In *Do it all automatically → Run now* the tool prints the plan as a map: each step with a short name, a 🔑 beside every step that is sent to an online service (translation, API voice, lip-sync service) and "this computer" for the others, then a one-line legend, and asks "Start?" immediately below it (`planMap` in `autopilotCore.js`, `printMap` in `autopilot.js`).
- **Verification.** New `tests/v1_11.test.js` (17 tests: the cipher and every refusal — changed byte, other key, other format; the data key as a 0600 file and wrapped by a stand-in for DPAPI, with a fallback and the refusal of a foreign record; the store — nothing readable on disk, changes by another process noticed, unreadable file kept aside; keys — saved encrypted, migration verified before removal, no removal when the storage cannot be opened; settings — the classification, the split, migration, redaction; update and uninstall lists; the map and its place right before the last confirmation). The smoke tests of the target picker, captions, agent and MCP now check that a saved key reads back through the tool and appears as readable text in no file.
- **Not tried.** The real Windows account protection (the PowerShell call was exercised only through a stand-in here; it has never run on Windows), the "unpack a newer version over the old one" path on a real machine, and other programs that read the shared settings file themselves — after the move they no longer find a readable `apiKeys` there (environment variables still work).

Everything in 1.5.3 remains as it is.

## [1.5.3] — 2026-12-18 — Target-language picker (local without a key, API with one), Arabic, text to voice, results shown where they are made

- **Target-language picker (new).** Settings → Step 2 → *Language to dub INTO* is one menu: the free local languages first (no key), then every language an API voice can speak, each marked 🔑; a language can be in both groups. Choosing an API language leads to the **model** (only models that speak it), then the **key** (asked only when none is saved), then the service is asked which languages the model speaks. `targetEngine` records the choice; step 3 lists the chosen API voice first and offers no local model for a language that has none.
- **Arabic as a target (new)**, with a free local model name (`facebook/mms-tts-ara`) and Arabic edge/Azure voices; choosing it switches "keep Arabic as recorded" off and says so. Any other catalog language (about a hundred: ElevenLabs v3 85, Multilingual v2 29, Flash v2.5 32, Fish s2.1-pro 83, Azure voices) is a target with an API voice; its translation-request wording and default voice are generated from the catalog (`voiceCatalog.js`, `targets.js`).
- **The languages of the chosen model are shown (new).** The service's own list for ElevenLabs (model list) and Azure (voice list of the region) when a key is saved; the documented list otherwise (Fish Audio publishes no list endpoint and only part of its list is known here — the tool says so). *Settings → Languages the chosen voice model speaks* shows it again; step 3 warns before sending when the model is known not to speak the target.
- **Text to voice (new).** Main menu entry: a text file or typed text becomes ONE MP3 with no video and no transcription; optional translation first (API or by hand); the voice comes from the free local model, an API voice or audio files the person makes; paragraphs get longer pauses. The job is marked `kind: "text"`.
- **Steps can be started in any order (new).** A step with nothing ready offers "What now?": continue a video at the step it needs, start with step 1, or (step 3) speak a text.
- **Results appear in the page where they are made (changed).** The ▶ Results button of 1.5.2 is gone: a finished dub or voice is a full player between the questions, with its path, **Show in folder**, Copy path and Download; two versions of one video are side by side with Play both / Switch sound. New route `POST /api/reveal`.
- **A loading line after every answer (new).** *Working — <choice> …* stays until the tool prints something, so a slow option no longer looks like a frozen page; the agent and MCP runners clear it when a task ends.
- **Verification.** New `tests/v1_10.test.js` (catalog counts and rules, the picker, `planTargetChange`, Arabic and generated targets, the translation request and the written-form check per target, live-list parsing with a fake service, text splitting, real-ffmpeg joining incl. groups) and `tests/smoke-target.test.js` (the Settings flow with a fake ElevenLabs: local and API choices, key saved and never printed, the service's list, a refused model, a refused pair; Text to voice by file with a hand translation and by typed text; steps 2 and 3 started first). The older menu-position tests were updated for the new entry.
- **Not tried.** The real ElevenLabs and Azure language endpoints (written from their public descriptions; the tests use a fake service), speech from any provider in a language other than Urdu, the free local Arabic model (name from Meta's list, never downloaded here), Fish Audio's full 83-language list (only part is known), Windows *Show in folder*, browsers other than Chrome, and phones.

Everything in 1.5.2 remains as it is, except the Results button.

## [1.5.2] — 2026-12-17 — Results preview in the page, partial update, MCP server, Fish download progress

- **Results in the web page (new).** The **▶ Results** button lists the jobs that have finished dubs. Each dub (and the job's original video) is a card with a player and a download link; two cards can be put side by side: they play together, moving one moves the other, and one button switches which of the two is heard. The server serves only the audio/video files directly inside a job's `output/` folder and the original recorded in that job (`src/web/media.js`): names with path parts, hidden files, other file types, links that lead out of the folder and anything without the page's key are refused. Video can be played and jumped around in (HTTP `Range`). Checked in Chrome with real videos at desktop size and phone size.
- **Partial update (new).** Settings → The tool → **Update the tool**: asks GitHub for the newest release, shows what would change, and after the person agrees downloads only the files that differ (compared by git blob hash), checks each against the hash GitHub lists, and only then puts them in place. Replaced files are moved to `_backup/<from>-to-<to>/`; a file the person edited is kept and the release's copy is saved as `<name>.new`; nothing is deleted; settings, keys, jobs, results, models, voices, logs and the agent folder are never part of an update; a failure at any step leaves the folder as it was (the earlier steps are undone). If the packages changed they are installed again. The installed release is known from `.awasil-update.json` or, for a copy that never updated, from the release tag of its version; when neither exists every differing file is replaced with a backup. Agent task `update` (plan only unless `"apply": true`).
- **MCP server (new).** `node bin/dub-cli.js --mcp` makes the tool an MCP server on standard input/output (no package needed): 13 tools (`awasil_status`, `awasil_check`, `awasil_dub`, `awasil_answer`, `awasil_list_results`, `awasil_update` …). A long dub answers at once and is followed with `awasil_status`; one task runs at a time; the same guards as the agent mode (no total deletion, results never replaced, keys never shown). `--mcp-config` and `Awasil Dub (MCP setup).bat` print and copy the block to paste into the assistant's settings. Agent task `list-results` lists the finished dubs with their paths.
- **Fish local voice download shows its progress in the page and the agent state (fixed).** It was the last install that wrote only to the terminal window.
- **The terminal line at web start (changed).** It now says where to find the results button instead of the old note about install progress.
- **Verification.** New `tests/v1_09.test.js` (media listing and the traversal/hidden-file/link refusals, the HTTP routes with Range over a real server, the update rules and the whole update against a fake GitHub — only changed files fetched, backups, `.new`, data untouched, corrupted download, lost connection, rollback of a failed step, base from record/tag/unknown — and the MCP server talked to directly), `tests/smoke-mcp.test.js` (the real tool as a process over standard input/output: handshake, tools, key secrecy, the menu with the destroy entry refused, clean stdout), `tests/smoke-update.test.js` (the update screen), and `tests/fishlocal.test.js` extended.
- **Not tried.** The update against the real GitHub repository and on Windows (the tests use a fake GitHub on this system; a start file that is running while it is replaced is applied last but was not exercised); a real MCP client (Claude Desktop, Claude Code) — the server was tested with a scripted client that follows the protocol; Firefox, Safari and a real phone for the Results panel (Chrome desktop and phone size were opened); Edge.

Everything in 1.5.1 remains as it is.

## [1.5.1] — 2026-12-16 — An AI assistant can use the tool through files (agent mode)

- **Agent mode (new).** `Awasil Dub (agent).bat` (or `node bin/dub-cli.js --agent`) runs the tool without a screen and watches the folder `agent/`. An assistant that can read and write files there writes ONE task into `task.json`, reads `state.json` (what is running, the open question, the last 40 lines, the last result) and answers questions through `answer.json`. Tasks: `check` (live check of everything), `dub` (the whole job unattended, with the saved or a given plan), `get-settings`, `set-settings` (names and kinds of value checked against the defaults), `set-key`, `list-jobs`, `version-check`, and `menu` — the normal menu, so **everything the tool can do is reachable**, each menu and question waiting for an answer by option number.
- **`AGENT.md` (new).** The manual for the assistant: start, the four files, every action with its fields, questions and answers, examples, what is forbidden.
- **Total deletion is the one thing an assistant cannot do (new).** `destroy` and similar actions are refused as tasks, the "Destroy the tool" menu option is marked blocked and an answer that chooses it is refused, and the erase function itself refuses to run in agent mode.
- **Nothing the assistant writes is deleted or replaced.** A task or answer is moved to `agent/tasks/`, `agent/answers/` or (when it cannot be used, with the reason in `state.json`) `agent/rejected/`. A typed API key is stored only in the key file, never in a task copy, the transcript or `state.json`.
- **Installer progress shows in the page and in agent mode (fixed).** The long installs started from the menus (Python, Git, Seed-VC, LatentSync, GFPGAN, Wav2Lip) used to write only to the terminal window. They now go through `runInstall`: on the terminal nothing changes; with the web page or agent mode on, finished lines appear as lines, progress updates (`\r` or block-character bars) replace the live status line instead of flooding the log, the exit code and a missing program are reported as before.
- **A temporary icon (new).** `assets/awasil-dub.ico` (sound bars and a play triangle on a blue square; five sizes) is the icon of the desktop shortcut “Awasil Dub”, so it is easy to tell which one to click; the same picture is the browser tab icon. It is a placeholder drawn for the tool and can be replaced by putting another `.ico` at the same path. A shortcut that already exists is kept as it is (delete it and run `Install.bat` again to get the icon).
- **Desktop shortcut only for the web page (changed).** The installer makes one shortcut, “Awasil Dub” (the web page). `Awasil Dub (terminal).bat` and `Awasil Dub (agent).bat` are files in the folder with no shortcut.
- **Browser compatibility (checked as far as possible here).** The page script is checked to use no very new or engine-specific features and keeps a copy fallback for browsers without the clipboard API; it was opened in Chrome at desktop size and with iPhone 13 and Pixel 7 emulation (touch taps, the corner button inside the screen).
- **Verification.** New `tests/v1_08.test.js` (the protocol, the loop with the real session and stub handlers, the guards, `AGENT.md` covering every action) and `tests/smoke-agent.test.js` (the real tool started with `--agent` and controlled only through files: settings read and changed, key saved and never written out, a dub without a plan reported, destroy refused as a task and in the menu, the menu answered by index until Quit).
- **Not tried.** Firefox and Safari (no such browser here) and a real phone; Edge shares Chrome's engine but was not opened. The local Fish voice download still writes its progress to the terminal window. No real assistant has driven agent mode yet (the tests play that role). `dub` and `check` through the files were not run against real services. Only one task runs at a time; a running task cannot be cancelled from the files.

Everything in 1.5.0 remains as it is.

## [1.5.0] — 2026-12-16 — Web page: the same tool in the browser, with a "Copy terminal" button

- **Web frontend (new).** `Awasil Dub.bat` (or `node bin/dub-cli.js --web`) opens the tool in a browser page. Everything the terminal prints appears as coloured lines; every question is a control: menus as numbered buttons (click, ↑ ↓ + Enter, or type the number; the destroy entry is red), Yes/No buttons, text / number / hidden fields, a "Continue" button, and a file chooser (**Browse …** lists folders and only the accepted files). The time-left line shows as a live status under the log. Every step, setting and the automatic mode work unchanged because `ui.js` is the only place that prints or asks.
- **"Copy terminal" button in the top corner (new).** Copies the whole session — every line, every question and the answer given — as text; "Save" downloads it. Keys typed into hidden fields are written as `********`. A page opened or reloaded later shows everything again, including the open question.
- **Safe by design.** The server listens on `127.0.0.1` only, every request needs a random key from the printed address, the `Host` header and the `Origin` of every POST are checked, the page never receives the values behind menu options (an answer is the option's number), the page shows tool text only as text (never as HTML), and the folder chooser never sends file contents.
- **Start files (changed).** `Awasil Dub.bat` now opens the web page; `Awasil Dub (terminal).bat` is the previous black-window start. The installer makes a desktop shortcut for each.
- **Verification.** New `tests/v1_07.test.js` (session state, answers, transcript, secrets, folder listing, browser command, static checks of the page and `ui.js`) and `tests/smoke-web.test.js` (the real tool run with `--web` and driven like the page: refused requests, questions by index, settings groups with the red entry, the full transcript, the file chooser, reload snapshot, Quit stops the server). The page was also opened in a real Chrome here: menu rendering, keyboard selection, the folder chooser and the clipboard copy worked.
- **Not tried.** Only Chrome, only on Linux; not on Windows, not in Edge or Firefox, not on a phone browser. The long installs (Wav2Lip, Seed-VC, GFPGAN, Python, Git) still write their progress into the terminal window, not the page. A run longer than 20000 lines keeps the newest 20000 in the page and the copy.

Everything in 1.4.0 remains as it is.

## [1.4.0] — 2026-12-16 — Windows installer: one double-click, the first start installs by itself

- **`Awasil Dub.bat` (new).** The double-click file. The first time it finds the tool's packages or Node.js missing, it runs `Install.bat` by itself and then starts the tool — nobody has to type `npm install`. If Node.js was installed in that same window, it says to close the window and open the file again (Windows only updates the program list for new windows).
- **`Install.bat` (new).** Installs only what is missing — Node.js, Python 3.12, FFmpeg and Git through `winget` — then runs `scripts/setup.mjs`: the tool's own packages (`npm install`), the transcription engine (`pip install whisper-ctranslate2` into the Python that is found), the start file (kept if it exists) and an **“Awasil Dub”** desktop shortcut (kept if it exists). It ends with ONE ✔/⚠ line; running it again does only what is still missing. Nothing is deleted or replaced. It does not wait for a key when the start file called it.
- **`npm install` is started correctly on Windows (fixed).** npm is a `.cmd` file there, and current Node versions refuse to start such a file without a shell; the step failed at once and printed nothing. It is now started through the shell (fixed arguments), and a failed step names its real cause (its error or exit code) instead of a guess.
- **No winget (older Windows 10).** The installer lists what to install by hand, with the winget ids and download pages.
- **Plain message when started the old way (changed).** `node bin/dub-cli.js` without the packages says that first-time setup is needed and what to do, instead of a raw error.
- **Line endings.** `.gitattributes` keeps the CRLF of the Windows files exactly, so a downloaded archive works as is.
- **Verification.** New `tests/v1_06.test.js`: the plan (each missing item gets its own step), the final line, the start file's branches (as text), the npm invocation per platform, the failure sentence, the shortcut script (no replacement, quotes escaped), static checks of `install.ps1` (ASCII, CRLF, winget ids equal to the plan, no deletion), and a real run of `scripts/setup.mjs` in dry-run mode.
- **Not tried.** On a real Windows computer only a first run has been seen (through the log sent back: the `npm` step failed, which is fixed here). `install.ps1`'s winget part, the PATH refresh after it, and the `pip install` path have not been confirmed there. Wav2Lip, Seed-VC and the other local engines are still installed from inside the tool.

Everything in 1.3.0 remains as it is.

## [1.3.0] — 2026-12-15 — Results are never replaced · Wav2Lip in two stages with reuse · "Do it all automatically" · settings grouped by step · news style · friendly errors

- **Nothing is replaced or deleted (fixed).** Exporting the lip-sync clips by hand used to clear the `lipsync/` folder (finished results included) and restart the run counter, so a later video could be written over an earlier one. Now the earlier results are moved aside, only clip files are replaced, the next video takes the first free name (`…_lipsync.mp4`, `… (2).mp4` …) and the writer refuses to overwrite a file. A new dub, a leftover draft (`test_dub.mp3` is moved to `output/old_drafts/`) and the clips follow the same rule.
- **The "Put the lip-synced clips back…" question is gone (changed).** The video is built automatically.
- **Wav2Lip works in two stages (new).** Stage 1 runs the slow network and saves the face crops; stage 2 puts them back (with the enhancement if it is on) and encodes. Changing only the enhancement costs stage 2 only; the same settings again reuse the finished result (`lipsync/_cache/`). "Again" asks only when the settings are the same; changed settings make a new version at once.
- **Face enhancement (GFPGAN) is OFF by default; the picture-quality default is *maximum* (changed).** GFPGAN tends to make human faces waxy; the menu says so. A saved old default (`high`) is replaced once (settings version 6); explicit choices stay.
- **"Do it all automatically" — fifth main-menu entry (new).** Set up once (translation service, voice service, lip-sync), then only a video path and one confirmation. It checks every service live and every local model, downloads missing local models first, says "Everything is ready" or what to fix, and then runs by itself. A key that cannot be proven is not accepted; a lip-sync service needs a known price within `autoMaxUsd`; nothing destructive is confirmed automatically; lines marked `?` are counted at the end.
- **Interrupted transcription continues by itself (new).** Starting the same file again keeps the finished chunks when nothing they depend on changed, and the time left counts only the rest.
- **Settings grouped by step (changed).** Step 1 Transcribe · Step 2 Translate · Step 3 Urdu audio and dub · Step 4 Lip-sync · The tool. The destroy entry is red and outside the groups.
- **News dubbing style (new).** The original is pushed to about 28 LU below the Urdu while it speaks (deeper than the National Geographic style), same broadcast loudness. Depth: `newsBackgroundLu`.
- **Friendly error hints, Check everything, Check for a new version (new).** Under known errors the screen says what is wrong and what to do. The two checks are in Settings → The tool; the version check asks GitHub only when chosen and changes nothing.
- **Verification.** New `tests/v1_05.test.js` (names, cache, tags, migration, hints, update check, live checks with injected requests, resume, news style, red menu entry, the automatic chain with stubs, and a real python + cv2 + ffmpeg test that stage 2 reproduces stage 1's picture exactly with the audio kept). Older tests were adapted to the new defaults and menus.
- **Not tried.** Nothing was run against real services, real Wav2Lip with torch, or GFPGAN. The automatic chain was run with stubs only. HeyGen and Fish Audio voice checks are best effort. Whisper pre-download (one second of silence through the engine) was not run offline. Wav2Lip and Seed-VC installers stay manual. The news style's depth is a reasoned default, not a measured broadcaster specification. HTTP resume of interrupted model downloads and a per-clip time-left line are not included.

Everything in 1.2.3 remains as it is.

## [1.2.3] — 2026-12-13 — Wav2Lip works again with newer ffmpeg builds · every operation ends with one ✔/⚠ summary line · the machine is shown once · fewer repeated questions

- **Wav2Lip failed on every clip (fixed).** The helper that reads the clip's picture (`wav2lip_io.py`) asked ffmpeg for a colour conversion with an option value that older ffmpeg builds ignore but newer ones reject. ffmpeg then decoded nothing, Wav2Lip received zero frames and stopped deep inside its own code with `ZeroDivisionError: integer division or modulo by zero`, so every clip kept its original picture. Now the reader tries its filter chains from the most exact (the clip's own colour matrix and range) to the plainest, on one tiny test frame, and uses the first one this ffmpeg accepts; the writer does the same. If the clip still cannot be decoded, the error is ONE clear line with ffmpeg's own message (`AWASIL: ffmpeg could not decode any picture from …`) instead of a division by zero.
- **The last line of every download, install or processing operation is a summary (new).** One easy-to-read sentence with ✔ (it went as planned) or ⚠ (something needs you), saying what happened and what to do next: step 1, step 2, the Urdu audio (also when only the first piece was made), step 3, the lip-sync of the clips (any engine or service), putting the clips back, every install (Wav2Lip, LatentSync, GFPGAN, Seed-VC, MeanVC2) and the captions export. It is printed after the clock line, the report and the warnings. Several clips that fail with the same message are one warning line (`clips 1–6: …`), followed by the summary. Choosing "Not now" in an install question is an answer, not a failure: no ⚠ line.
- **The machine's lines are shown once (changed).** The processor, memory and graphics lines appear when the tool starts. The "Recommended computer (estimate)" and "This computer" lines no longer follow every report and every menu answer; they are still in Settings → Recommended computer.
- **The main menu is not numbered twice (fixed).** The options carried their own "1  ", "2  " … and the screen added "1.", "2." — it read "2. 2  Review …". The names are plain now. Long options stay complete and wrap onto the next row; the rows are now counted by terminal cells (wide characters count two), so the redraw erases exactly the menu and not a line above it (the graphics line had disappeared after the first answer).
- **Repeated questions removed.** With one video there is no "Which video?". After an API voice was chosen or cloned at the provider, "Copy the speaker's voice?" is not asked again (Settings → "Make the Urdu sound like the speaker: ON" still applies it). Cloning a voice offers the first minute of the video itself as the sample instead of asking for its path. The lip-sync menu has its own title ("Lip-sync — which way?") instead of the main menu's. When every clip already has its lip-synced result and the video is up to date, choosing lip-sync again does not rebuild the same video silently: it asks whether to do the lip-sync of the video again from the start (default No; No changes nothing). Yes starts a NEW run: the first video stays untouched, the first run's results move to `lipsync/done (1)` (and the service job list to `_jobs (1).json`) when the new run really starts, and the new video is saved as `<dub>_lipsync (2).mp4` (then `(3)` …). Nothing is deleted.
- **Verification.** New `tests/v1_04.test.js`: the reader against a real ffmpeg (a filter chain this ffmpeg rejects falls through; an undecodable clip raises the clear error; a good clip gives all its frames), every summary sentence (✔/⚠, numbers, next step), the grouping of identical failures, the menu width, and that the machine lines are gone from reports and menus. The lip-sync smoke test checks the two summary lines.
- **Not tried.** The Wav2Lip failure was traced from Wav2Lip's own source (zero frames → modulo by zero) and from the ffmpeg option; the failing ffmpeg build itself was not available here, so the fix is tested with an option that every ffmpeg rejects, not with that build. GFPGAN and Wav2Lip have not yet run on real clips by me. The menu cut was reasoned from the missing line, not reproduced on a real Windows terminal.

Everything in 1.2.2 remains as it is.

## [1.2.2] — 2026-12-12 — Close lines are joined into one voice take · the voice's own pauses are shortened before the voice is sped up

- **The cuts between sentences were audible, and why.** Every English stretch was dubbed as a separate clip: a new intonation at every cut, and between two clips a silence that was either the original gap (sometimes 0.1 s) or the fixed pause between sentences (0.3 s). When the speaker simply went on after a breath, the dub sounded chopped.
- **Joining (new).** When the translation request is built (end of step 2), English stretches that follow each other with at most **0.5 s** of silence between them and nothing kept (Arabic) in between become **one line**: one translation, one voice take. The voice then makes its own pauses at the commas and full stops inside it. A joined line never has more than **4** stretches or **12 s**. Settings → Fitting → "Join stretches closer than …" (`joinGapSec` 0 = off, `joinMaxLines`, `joinMaxSec`). The tool says how many lines were joined. The older rule (the AI may merge a SHORT line with a neighbour by writing `=`) stays as it was. Joining applies when the request is built, so a job that already has `lines.json` keeps its lines until step 2 is run again.
- **The voice's own pauses are used before the voice is sped up (new).** The pauses inside every Urdu clip (at least 0.15 s of silence in the middle of the clip) are measured once. When a sentence is longer than the room it has, the missing time is first taken out of the **middle of the longest pauses** — never below **0.18 s**, so a comma stays a comma and only the cut-down pauses are touched — and only what is still missing is made up by speeding the voice up. A pause of 0.6 s that becomes 0.4 s is not heard; a faster voice is. Cuts are made inside silence only, with a 4 ms fade at each join. The step-3 report says how many sentences were fitted this way and how many seconds were taken. Settings → Fitting → "Shorten the voice's own pauses …" (`squeezePauses`, `pauseFloorSec`). New module `src/pipeline/pauses.js`; `planSchedule` got the option `elastic` and every planned clip the field `squeezeSec`.
- **Verification.** New tests in `tests/v1_03.test.js`: joining (the gap, the limits, a kept recording in between, off), the pause arithmetic, a real-ffmpeg test (a generated tone–silence–tone clip: the pauses are measured, the cut removes exactly the requested time, no pause ends up below the floor), `prepareUrdu`, and the schedule (a clip 0.4 s too long: fits at normal speed with enough pause, is sped up less with a little, and the listening draft never touches pauses).
- **Not tried.** Not heard on real Urdu speech from a real voice model: the real pause lengths at ۔ and ، depend on the model and its settings, so the defaults (join at 0.5 s, floor 0.18 s) are reasoned values, not measured ones. The silence level used to find pauses (−42 dB) is the same for every voice; a very noisy clip may show no pauses (then nothing is shortened and the old behaviour remains). Joined lines mean longer sentences for the translator and for the lip-sync clips; very long joined lines are limited by `joinMaxSec`.

Everything in 1.2.1 remains as it is.

## [1.2.1] — 2026-12-12 — Hardware lines at start · LatentSync (only with a capable NVIDIA card) · optional GFPGAN face enhancement for Wav2Lip

- **Hardware at start.** Right after the start time the tool prints three lines, each in its own colour: processor (model and logical cores), memory (GB) and graphics card (name and video memory for NVIDIA; the adapter name otherwise; "none found" when there is none). Probes: `nvidia-smi` first, then PowerShell (Windows), `lspci` (Linux) or `system_profiler` (macOS). New module `src/utils/hardware.js`.
- **LatentSync (new local lip-sync engine, NVIDIA only).** A diffusion model that redraws the mouth at 256×256 (v1.5) or 512×512 (v1.6) instead of Wav2Lip's 96×96. Its own inference script puts the model on `cuda` and has no processor fallback, and the project states about 8 GB of video memory for v1.5 and about 18 GB for v1.6. So the option is **listed only when an NVIDIA card with enough memory is found** (≥ 8 GB → v1.5, ≥ 18 GB → v1.6); on any other computer the lip-sync menu goes straight to Wav2Lip, exactly as before. The tool installs it on request (git clone at a pinned commit, its own Python 3.10/3.11 environment, `requirements.txt`, the two weight files through the official `huggingface_hub` library) and runs it clip by clip with the same "first clip first" flow as Wav2Lip. Settings: `latentSyncDir`, `latentSyncCommit`, `latentSyncRepo`. New module `src/pipeline/latentSyncSetup.js`.
- **GFPGAN face enhancement for Wav2Lip (ON by default at the level `high`; Settings → "Wav2Lip face enhancement": off · standard 0.5 · high 0.7 · maximum 1.0).** The default is the second-highest strength on purpose: weight 1.0 discards the lip-synced face completely, which is where GFPGAN can change the person's look and make the skin waxy. Because it is on by default, the first Wav2Lip run offers to install it (about 1 GB, asked first) and warns about the speed. Wav2Lip draws the face at 96×96 pixels; every generated face is redrawn sharp by GFPGAN v1.4 (512×512) before it is blended into the frame. It is installed into Wav2Lip's own environment the first time it is needed: packages (torch and torchvision pinned together so pip does not replace torch), a one-line fix of `basicsr` (it imports a torchvision module that no longer exists), and the weights (348,632,874 bytes, accepted only when the SHA-256 matches). On a processor it takes seconds per frame; on an NVIDIA card it is fast. Frames are restored one by one, so fine detail can flicker a little. The helper never stops the lip-sync: if GFPGAN cannot start, it prints a line and the face is used as it is. New module `src/pipeline/gfpganSetup.js`; the helper `wav2lip_io.py` got `enhance()`.
- **Verification.** New tests in `tests/v1_02.test.js` (hardware parsing per platform, which version a card can run and when the option is hidden, install plans, checks, the runner with fake processes, the basicsr fix on Windows and Linux layouts, the enhancement environment, the Python helper with the enhancement off or unusable) and hardware-line assertions in `tests/smoke-style.test.js`.
- **Not tried.** None of LatentSync, GFPGAN or the new installers was run for real: the build environment has no graphics card, no access to Hugging Face and no package installs. The LatentSync weight files are not checked by SHA-256 (the digests could not be read); the official library checks sizes. Not tried on real Urdu speech or on Windows. LatentSync works at 25 frames per second and its output has not been checked against this tool's clip compositing. The GFPGAN speed on a processor is an estimate, not a measurement.

Everything in 1.2.0 remains as it is.

## [1.2.0] — 2026-12-11 — Free Wav2Lip · numbered menus · per-user models folder · complete uninstall · Wav2Lip picture quality · clock lines

- **Wav2Lip (free, automatic):** choose it in the lip-sync menu and the tool does everything: downloads the code (git), makes a private Python environment (3.10–3.12, installing 3.10 through winget when needed), installs the packages (CPU-only PyTorch unless an NVIDIA card is found), and downloads the two weight files from public mirrors **with a SHA-256 check** (any different file is rejected and the next mirror is tried). Then it runs it on every clip (the first one first, with a time estimate), skips what is finished, reports the clips that have no face, and offers to put the clips back into the video. Nothing is uploaded to any service. Not tried on the real Wav2Lip or on the real downloads; the speed on a processor is not measured.
- **Wav2Lip picture quality (new setting `wav2lipQuality`: standard · high · maximum; default high).** The original `inference.py` decodes frames with OpenCV, writes the WHOLE picture through a lossy DIVX `.avi`, encodes it again with default settings and no colour labels, and pastes the mouth area as a hard rectangle: the picture is blurred or blocky and colours can shift. The tool now copies a small helper (`wav2lip_io.py`) beside `inference.py` and makes five exact-text changes to it (the original is kept as `inference.orig.py`): frames are decoded and encoded by ffmpeg with the clip's own colour matrix and range, the result is encoded **once** with the clip's own colour labels (high: crf 12; maximum: crf 8, a slower preset and `--pads 0 20 0 0`; standard: crf 18), and the pasted area gets a soft edge. If the file is not the expected version nothing is changed and the tool says so. Colour labels of the source (matrix, primaries, transfer, range) are also kept on the cut clips and on the final video, and a warning is printed for HDR or more-than-8-bit sources. Measured with real ffmpeg on a synthetic test pattern (no model involved): a plain round trip keeps 35–44 dB PSNR against the source, where the original method gave about 26 dB and lost the colour labels. Not run with the real Wav2Lip model. The mouth area itself is still drawn by the model at 96 × 96 pixels and can look soft on HD video.
- **Pinned upstream versions and own-repository settings.** A fresh download of Wav2Lip and of Seed-VC is checked out at a pinned commit (the repository's last commit when this release was made, read from GitHub; not tested here); an existing folder is not moved. New settings `wav2lipRepo` and `seedVcRepo` let you point to your own copy (fork) so nothing depends on the upstream staying; `wav2lipCommit` and `seedVcCommit` pin another version.
- **Clock lines rebuilt from scratch.** The old start/step lines were removed. The tool prints its own start time once when it starts. Every processing or download operation (transcription, voice copy, audio building, mixing, installs, downloads, lip-sync, clip cutting, caption transcription, translation and export) now prints nothing when it starts and ONE line when it ends, beginning with a clock icon and holding both times and the duration: `🕐 Voice copy — started 14:05:09 · ended 14:08:21 (took 3m 12s)`; an operation that fails ends with "stopped by an error" instead of "ended"; another day adds the date to the end time (`opClock.js`).
- **Documentation is now entirely in English.**
- **Numbered menus:** every option starts with a number (`1.` `2.` …) so you can see how many options there are, and the arrow takes the place of the number of the option it points at. A number can be typed to jump to it. In the non-interactive mode (`--answers`) or without a terminal the old list remains.
- **Wav2Lip is out of the services list:** it became a separate option at the top of the lip-sync menu ("on this computer, free"), and only HeyGen, Sync.so and ElevenLabs remain in the services list.
- **Models folder on the computer:** Seed-VC, Wav2Lip, MeanVC2 and local Fish are downloaded by default to the user's data folder (Windows `%LOCALAPPDATA%\AwasilDubCLI\models`) and not to the tool's folder; it can be changed with the variable `AWASIL_MODELS_DIR` or by typing a path in the settings. What was downloaded earlier inside `models/` in the tool's folder stays in use as it is.
- **"Destroy the tool completely" (Settings → the end of the list):** shows everything that will be erased with its sizes (the downloaded models and environments, the user data folder, the keys, the saved jobs and voices, then the tool's own folder), and requires typing the word `DELETE` and then a final confirmation; any other answer cancels without deleting. It erases only what lies in the tool's known places, refuses broad paths (a drive root, the user's folder or anything above it), and leaves any other folder alone and names it. The tool's folder is deleted by a separate helper after the program exits; on Windows an empty folder may remain if PowerShell is open inside it, and it is then deleted by hand. Not tried on a real computer.

Everything in 1.1.0 remains as it is.

## [1.1.0] — 2026-12-09 — Non-interactive mode `--answers` · target language · tone and room matching

- **Running without a keyboard:** `awasil-dub --answers answers.json` answers every question from the file (for servers and GitHub Actions). The file is a list of `{match, value, repeat}` or `{answers:[…], onMissing}`; `match` is a pattern matched against the question text, without a match the default value is used, and the main command menu exits with `q` instead of repeating. Passwords do not appear in the log.
- **Automatic check on GitHub Actions:** `.github/workflows/ci.yml` on Linux (Node 18 and 20); Windows in stage 2.
- **Target language (dub INTO):** a new setting `targetLang` in Settings. Urdu is the default, and Persian, Russian and English were added **by design only — not tried**. What changes with the language: the translation instructions for the AI (letters, punctuation, numbers, terms), the reply check, the edge-tts and Azure voices, the local MMS model, the listening language, and the file name `dub_<code>_…`. A job keeps its language in `job.json` and step 3 stops if the language was changed in the settings.
- **Captions (the caption tool, any language):** Chinese and Japanese are written without spaces and their lines are split shorter, and the caption of the private text uses the target language. The default Amiri font does not cover Chinese; add a suitable font (such as Noto Sans) to `fonts/` and choose it. Chinese is not a dubbing target language.
- **Voice copy failure:** the last lines of the program's own message appear and the full log is kept in `tts/_vc/_error_<id>.log`, and if it printed nothing a marker appears instead of an empty line.
- **Room noise and reverb:** room noise = a real quiet passage repeated under the muted parts (standard only); reverb = an RT60 time estimated from how the original fades after speech (≥ 3 pauses) and a similar artificial reverb. Automatic with the local voice and asked with the API; the settings `toneMatch` `toneMatchApi` `roomMatch` `noiseMatch`. The matching notes are written to `timing_report.txt`. Approximate, not tried on a real video.
- **ElevenLabs without knowing the id:** a list of the account's voices, or cloning from a sample, or typing the id, or keeping the default voice. Not tried on the real service.
- **Question wording:** every question's idea is understood from its first words, and the details come after.

- **Fewer questions in step 3:** the question "how is the voice copy checked" was removed (a full conversion is the default; the test with one sentence became the setting `voiceCheck: "listen"`), and the question "slowing the picture" (it became the setting `videoSlow`, default yes), and the question "save the voice" moved to the end of the step. And the step 3 questions were reworded so they are understood from the first five words.
- **National Geographic style:** the original is heard at full volume at the start of the sentence (up to 0.8 s, and at most a quarter of the sentence), then the Urdu starts and the original is lowered smoothly (0.3 s) and deeper (15 LU instead of 12), following the "UN-style voice-over" practice. The delay is the first thing given up when time is tight. Not yet heard on a real video.
- **Silence while the lips move:** an Urdu sentence shorter than the English it replaces is slowed slightly (down to ×0.88) to cover the mouth movement; cancelled with the setting `fillShort: false`.
- **Fish Audio without knowing the id:** a list of your voices, a search of the public library, cloning a voice from a sample (a voice of your own on Fish), or typing an id. Not tried with the real service.
- **Tone matching (EQ only):** it measures the spectrum of the original and adjusts the dubbed audio (up to ±6 dB) without changing the loudness; automatic for the local voice and for your own files, and asked with an API voice. It does not copy the room's reverb or the noise (not implemented). The file name carries `eq`.

## [1.0.0] — 2026-12-04 — One stop with all the questions · merging short lines by the AI · fitting: speed-up, then slowing the picture, then borrowing silence · National Geographic style · a second voice-copy engine (MeanVC2) · sizes and removal commands · the clock and shutdown · no test_dub.mp3

One collecting release for everything added since 0.15.0. **RVC was left out on purpose** (see "What was removed").

### Why
- The tool is left to work alone (with the computer on), so a question must not appear in the middle or at the end of stage 3.
- A short phrase such as "Well" comes on a separate line lasting a fraction of a second; translating it as a whole Urdu sentence needs a speed-up of ×4 or ×5, which is not acceptable. **This is a gap in our own design**, not a fault in the recording.
- In the previous release the lip-sync option was buried at the end of part 4 after three caption parts (**a mistake in the tool**, not a deliberate removal), so it was put back at the top of the Video editing menu.
- The second half of the greeting ("wa rahmatullahi wa barakatuh") sometimes came in a separate passage and so was counted as English and translated.
- The letters of the ignored language (Arabic and others) sometimes appeared in `review.txt`.
- `npm test` stopped at the first failure and so hid the rest.

### What changed
- **One stop (stage 3).** After the Urdu audio exists, **all the questions are asked together**: the voice copy (the engine · whose voice · the check "all without stopping" or "one sentence first") · the output **video or audio** · slowing the picture · the dubbing style · **a short preview yes/no**. Then nothing is asked. Your last answers become the next defaults. The question "video or audio" is no longer at the end of the stage.
- **The audio-source menu:** "Run the free LOCAL model for me" first (the install phrase is dropped if it is installed and the tool confirmed it), then the API with the three models, then the blocks, then a file per passage.
- **Merging short lines:** the request marks every line lasting ≤ 1.5 s with `(SHORT 0.4 s)` and lets the AI merge it with its neighbour if the silence is ≤ 1 s (the whole sentence on the first line and `=` on the rest). `checkMerges` checks and explains the error exactly, and `buildTimeline` makes the group one event.
- **The fitting order:** speed-up up to ×1.5 → **slowing the picture down to ×0.85** (for video only and with your approval; the video is re-encoded and the following events and the original audio are shifted with it) → **borrowing silence** (up to half of the shorter neighbour and then half of the other; the status `borrowed` in the report) → cutting last. **The resulting audio is never longer than the original** (for audio only as well).
- **Loudness after the voice copy:** every sentence is measured again and automatically adjusted to the level of the rest.
- **National Geographic style** (optional): the original sound stays **quiet** under the Urdu (12 LU lower, not muted) and the whole output is −24 LUFS with a true peak ≤ −2 dBTP. **No official dubbing document of the channel is adopted here; the numbers are general broadcast values and research and not its specification.** They can be changed in the settings.
- **Two voice-copy engines:** Seed-VC (the larger, ≈ 5.6 GB by estimate) and **MeanVC2** (small, ≈ 0.4 GB by estimate, runs on the processor through audio.cpp). Settings → Voice-copy engine. **Settings → Downloads and disk space:** everything the tool downloaded with its size (measured if installed, an estimate if not, the totals in grey) and a copyable **yellow** removal command; the tool deletes nothing by itself. The install questions show the size before approval.
- **Step 1:** accepts an **audio file** as well as a video; and one question about **cleaning the analysis copy** of wind/noise (the analysis copy only, not your original sound or the output).
- **Hiding:** all the letters of the ignored language become `…` in `review.txt` (Arabic, Chinese, Korean, Hindi, Cyrillic and Thai in hiding; but **choosing** Chinese/Korean/Hindi as an ignored language was still forbidden by the ≤ 10% rule). And the second half of "Assalamu alaikum" stays Arabic.
- **The clock:** the computer's clock at the start of every stage, and "ended at HH:MM:SS (took …)" for every operation over a minute. **There is no shutdown option**: all that is needed is that the computer stays on until the operation ends, and the tool says so. (Replaced by the rebuilt clock lines in 1.2.0.)
- **Job lists:** a mark of what was done (`Dubbed · voice copied (MeanVC2) · National Geographic style · …`). **Renaming a folder inside Jobs by hand** is followed by the tool, which corrects its record.
- **Step 4:** lip-sync is the **first option** in Video editing (and it is still in part 4).
- **The work folder:** `lipsync/` inside `operations/`, and **`tts/` stayed outside** because it is what you work with and `tts/_vc` is compared.
- **No `test_dub.mp3`** (2026-12-04): it is no longer built (it was a complete second assembly that could overlap the Arabic), and if a file of it remains from an older version **the tool deleted it when stage 3 completed successfully** (and only that name). And it is not moved into the outputs because it can overlap the Arabic, so it is not suitable as a complete output.
- **Models:** only large-v3 and medium; anything smaller became medium once (`settingsVersion` 5).
- **Code and tests:** all code comments are in English; `npm test` and `npm run smoke` run **all** the files and do not stop at the first failure (`scripts/run-tests.mjs`); all the report files were updated in detail.

### What was removed
- **Building `test_dub.mp3`** (see "No `test_dub.mp3`" above). Models smaller than medium from the lists.
- **RVC was not added** on purpose: it needs training for every voice on a graphics card, and the tool works from one short sample on a computer without NVIDIA. MeanVC2 is the small alternative engine.
- The question "video or audio" at the end of stage 3 (moved to the one stop).

### Additions of the second round (inside 1.0.0 itself — the version number did not change until the upload to GitHub)
- **The ignored language by script:** any language whose letters differ from the dubbing language's is ignored whatever its error (Chinese, Korean and Hindi became choosable), and splitting mixed lines and hiding work for any two scripts. **Transcription success rate** (100 − WER) beside every language. **Balancing** between ×1.5, ×0.85 and half the silence: the tools are used **together and a little of each** (an effort e from 0 to 1): speed-up and silence together first, the picture joins after 40%, and nothing reaches its limit except in the worst cases (corrected on 2026-12-07; the first reading filled one tool before the other inside each degree). **Preview** (about 30 s) is a question in the one stop, and after it "continue?" is asked; and a full test of stopping and restarting (resuming). **A check of the API path** (the key, the voice/region, the price, "start?") inside the one stop. **A simple report** on the screen at the end of stage 3 and at the end of the stage 4 operations, and at the end of `timing_report.txt`; and the lip-sync file `dub_fit_lipsync.mp4` in `output/`. **The caption of the dubbed video** from the tool's text and timing without a second Whisper transcription. **The recommended computer** (an estimate) in the tool's interface, the reports and the settings. **The computer shutdown option was removed.** **`.gitignore`** ready for the upload (the licence is decided separately, and CI is optional).
- **File names that describe what was done:** `dub_ur_<audio source>[_<voice copy>]_<style>[_slowed]` (such as `dub_ur_local_seedvc_natgeo_slowed.mp4`) instead of `dub_fit`, which used to be erased when running again with other choices. Different choices = different files, and the same choices = replace their copy. Lip-sync adds `_lipsync`, and stage 4 shows all the files with their descriptions. **No freezing in the voice copy:** the line is renewed every second (the current sentence and the time); it used to look frozen for hours on a slow processor because the screen did not change until the first sentence ended. And the CPU warning now states the measured figure (about two hours per minute). **Fixes from the first real run:** counting "at normal speed" in the report was wrong (it is now at the actual speed), small file sizes in KB, the naming of the "first estimate" in the timing report, and a correction of the transcription time estimate (measured: 70 s of video = 7 min on 12 cores without a graphics card, about 6 times the duration) and a note that Seed-VC practically needs an NVIDIA card.

### Limits
- **National Geographic:** there is no adopted official specification here; the numbers are optional and adjustable.
- Slowing the picture re-encodes the video (libx264) and lip-sync works on the slowed copy.
- Slowing the picture re-encodes the **whole** video (partial encoding was considered and not implemented). The sizes of what is not installed are **estimates**.
- Chinese/Japanese written without spaces: splitting mixed lines is less accurate with them. And the recommended-computer figures are **estimates** and the sources for processor speed disagree.
- The API path may ask inside the run for a key or a voice if they are missing.
- The wind/noise cleaning was tried on synthetic signals only.

### Not tried
- **The real MeanVC2 / audio.cpp** (not on Urdu and not on Windows), and Seed-VC, HeyGen, Sync Labs and the real API providers.
- **Anything on Windows or on real hardware** — the tests use a fake transcription engine, synthetic audio and a real FFmpeg on Linux.
- winget.
- The case of a failure of the final assembly while the draft remains: the code deletes only after success (the structure of the code), and the failure was not simulated.
- Manual interaction in a real terminal.

### Verification done
**24 quick test files and 10 smoke files — all passing** (`npm test` and `npm run smoke`; among them `tests/v1_00.test.js` with 34 tests and `tests/smoke-style.test.js` for the whole of stage 3 with the one stop, slowing the picture and the National Geographic style). The audio with real FFmpeg on synthetic signals: the part that is not replaced is identical to the original, the audio is not longer than the original, the measurement of loudness and peak for the National Geographic style, and the deletion of the old `test_dub.mp3` on success without touching anything else. Also: `node --check` for all the files, a `tsc` check for unused variables and imports (an unused import was removed), the release guard (`npm run check`), and a search for secrets in the files (nothing). **None of this on Windows.**

### What is needed
- `npm install`, then try **a short clip** first.
- In the first run of stage 3 you will find the one stop: answer all its questions and then leave the tool.
- **Do not paste an API key in any public place**; if it is exposed, revoke it.

### The next update (not yet implemented)
1. That it works on **Linux and Hugging Face**. 2. That it is ready to be exported as **a package independent of any runner**. 3. That it is ready **to upload to GitHub**. The plan is in DEVELOPMENT.md → Roadmap.

## [0.15.0] — 2026-12-01 — Logical silence between sentences · step 4 "Video editing" (the complete Captions tool, with lip-sync inside it) · languages with error ≤ 10% · fixing the Seed-VC install on Windows

### Why
- Speech that runs together with no silence sounds bad, and sometimes the Urdu ended and the verse started immediately.
- The Captions tool was a separate tool with a different user experience; it was merged with all its rules into step 4 with the main tool's experience and in English, and lip-sync was moved into it.
- The error rate of the languages must not exceed 10%.
- In the PowerShell log of a real run the Seed-VC install stopped at `webrtcvad` with the error `Cannot open include file: 'io.h'`.

### What changed
- **Logical silence between sentences** — four settings instead of `minGapSec`: **0.3 s** between two Urdu sentences · **0.45 s** before the remaining speech (the verse) with a minimum of **0.15 s** · **0.3 s** after it. The tool aims at the required silence **by speeding up the Urdu within the allowed limit** and not by cutting it; if the speed-up is not enough the silence shrinks down to the minimum (the status `tight`), and the passage is cut only if it exceeds the minimum. The settings version became 4 (an old file is migrated automatically).
- **Step 4 became "Video editing"** = the Awasil Captions tool (0.4.1) **with all its rules**: the locked default fonts and the look settings attached to the font, the 20% safe area, RTL marks, verse marking, AI caption translation (Claude · DeepSeek · Ollama), manual review, short clips. With the main tool's experience: menus with arrows, `say` lines, the loading icon, **English only**. The main tool shares: the Whisper engine and its model, ffmpeg, the **API keys** (the shared keys file, and they are not written in settings.json), and the settings (`settings.json` → `captionsTool`). The outputs are in `Captions/` (and the internal in `Captions/operations/`). And the video choice shows the finished dubs from `Jobs/`.
- **Lip-sync** moved to **part 4 (Export)** of Video editing and works on the dubbed video chosen in it without the question "which video". Because it produces a new video (`dub_fit_lipsync.mp4`) the safest order is: **lip-sync first and then the caption last**.
- **Languages ≤ 10%**: the dubbing-language list became **18 languages** (Whisper error ≤ 10%). **Arabic is a deliberate exception in the ignore list only** (19 languages): ignored speech is not translated at all, and Arabic is the main case. Languages are chosen from a list and are not typed by code. The transcription-language list in Video editing is **unrestricted** (it shows each language's measured error) because Arabic is its main use.
- **Seed-VC fix on Windows**: the install now skips the `resemblyzer` package (used by `eval.py` for evaluation only, and it pulls in `webrtcvad`, which has no ready build on Windows and needs the Windows SDK to build). The tool runs `pip install` on a filtered copy of the project's requirements (`requirements-awasil.txt`) without touching its original file.
- **Merging the report files**: README, USER_GUIDE, SCHEMA, DEVELOPMENT and this log now cover the Captions tool, and the release guard (`npm run check`) checks that every module in `src/captions/` has a test.
- **The hint of step 3** now points to "Video editing" for lip matching.

### What was removed
- `minGapSec` (replaced by the four silence settings).
- The dubbing languages whose error is over 10% from the list (26 languages); and typing the language code by hand.
- From the separate Captions tool: the Arabic/English interface (it became English only), its own settings and keys file (they became shared), and running it as a separate command.

### Limits
- Seed-VC without an NVIDIA card is very slow.
- The Video editing tool does not yet build the caption from an Urdu text produced by the main tool; it transcribes the video's audio with Whisper, and its error on Urdu is about **22.6%**, so check part 2 (Review) well.
- The language error measurements come from FLEURS figures for the large-v2 model; large-v3 (the tool's default) was not measured here.

### Not tried
- **The real Seed-VC** on Windows: the `webrtcvad` fix was tested with fake programs only, and another package may fail to build.
- The real Whisper and AI models inside Video editing, exporting a long video, and Windows/Mac.
- Manual interaction in a real terminal (the tests use scripted input).

### Verification done
More than 300 passing automatic tests (`npm test`, among them 53 for the Video editing tool by `node --test`, including a real pixel check of the safe area with ffmpeg) and 9 smoke tests (`npm run smoke`: the main menu → 4 → the parts, lip-sync from inside it, the Seed-VC install with fake programs), a type check (`tsc`) with no unused variables, a leaked-keys check, and the release guard (`npm run check`).

### What is needed
- `npm install` first (before `npm start` the message "chalk not found" appears).
- Run step 3 again and choose **Install** for Seed-VC.
- Try a short clip first.
- If an API key is exposed, revoke it and create another.

## [0.14.0] — 2026-12-01 — The tool solves the Python problem in the Seed-VC install automatically + a speed-up limit of 1.5

### Why
In a real run the Seed-VC code was downloaded but `pip install` failed with `ResolutionImpossible`: its requirements file pins `torch==2.4.0`, and that version does not exist for Python 3.13, which was in use (it exists up to 3.12). The problem was the Python version, not the internet or the graphics card.

### What changed
- **Seed-VC is installed in a Python environment of its own** (`models/seed-vc-env`) built from Python **3.10**, then 3.11, then 3.12 (whichever the tool finds on the computer). From now on the tool installs nothing in the global Python (so the PyTorch used by the local Urdu voice model is not affected).
- If there is no Python 3.10–3.12: the tool asks, and with approval installs **Python 3.10** through `winget` (the official Windows tool) without touching the current Python, and then continues. If winget is not available it shows the download link. If it says it was installed and cannot find it, close PowerShell and open it again.
- "Show me the commands" now shows the environment steps (and the winget step if needed).
- The Seed-VC check tries its environment first. Retrying after a network failure does not rebuild the environment.
- **The default speed-up limit is 1.5** instead of 1.35. If a settings file holds exactly 1.35 (the old value) it is replaced once by 1.5; any other value that was chosen stays. It can still be changed in the settings (up to 2).

### A note about sentence L013
It needs ×1.71, so the limit 1.5 **does not suffice alone** and it will be cut by a smaller amount (about 0.27 s instead of 0.4). The surest fix: shorten its translation and run step 3 again (or set the limit to 1.8, but the voice becomes fast).

### Limits
- The branch that installs Python with winget was tested by simulation (fake programs), not on a real Windows; and the winget package names (`Python.Python.3.10`) were verified to exist by searching, not by running.
- Seed-VC on a processor without an NVIDIA card is still very slow, and this version does not change that.
- The real Seed-VC was not tried after the install (a PyTorch download of several gigabytes).

## [0.13.0] — 2026-11-30 — Selectable source languages (dub / ignore or off) + saved Seed-VC voices

### What changed
- **Two new settings.** "The language to translate and dub" (`dubLang`, default English) and "the language to ignore" (`ignoreLang`, default Arabic, or **off** to dub the whole recording with no language detection). The list is 44 languages from Whisper's own table (error ≤ 30%: English, Spanish, Arabic, Urdu, Russian, Turkish, Hindi, Chinese, Japanese …). Persian, Hausa and the like are above the limit and are not shown. **The understanding of the requirement:** the two settings are for the **source** language, and the **target language stays Urdu**.
- The review file's marks changed according to the two languages (ES and AR, for example) and the file header explains them; and the AI instructions name the source language and the language of the recording that is left alone (and its whole passage is dropped with off). With English + Arabic **the text is literally as it was**.
- Every job keeps the pair of languages it started with (`job.langs`), so changing the settings later does not confuse an old job.
- **Saved Seed-VC voices.** A voice is not saved as text; Seed-VC takes a reference recording every time, so saving the voice is saving the reference recording (15–25 s) in `voices/<name>/` on the computer. After the test sentence is accepted the tool offers to save the sample; and in the settings you add from a file, delete and choose the default; and stage 3 asks whose voice it is if saved voices exist. A saved voice is not replaced without confirmation, names are cleaned of path characters, and only what the tool made is deleted.

### Removed
The old setting `languages` (an array). An old settings file that holds it does not break; the field is ignored.

### Limits
- The target language is Urdu only.
- Automatic splitting of a mixed line (and the greeting phrase) works only for a language written in Latin letters together with Arabic; for others a warning is given and you split by hand in stage 2. And with `off` the greeting is not specially kept.
- The accuracy figures are from large-v2 on clean read speech; large-v3 (the default) was not measured here, and the accuracy of real lesson speech is lower.
- Some messages in stage 3 and after still say "English/Arabic".
- Seed-VC on the processor is very slow.

### Not tried
The real Whisper in languages other than English/Arabic · the real Seed-VC (its download failed in a real run because of the network/DNS, not the card, and without NVIDIA it will be slow) · the real HeyGen and Sync Labs · arranging an old job folder on Windows.

## [0.12.0] — 2026-11-29 — A more exact prompt (a damaged AI reply) + an `operations` folder for everything the user does not touch

### What changed
- **An AI reply that showed a problem.** It came from a model: one long line, the brackets written `\[L002]` (markdown escaping), the first `[L001]` bracket lost, and the whole translation **duplicated** (the first copy with no space between words, then a correct copy). **The cause** is that the prompt said "a line for every sentence" and did not forbid duplication or escaping or words stuck together, and that the reader assumed a line per tag (so it would have read everything as L001 and asked for the rest as missing). The handling:
- **The prompt (`promptBuilder.js`):** a strict "OUTPUT FORMAT" section: the reply once with no second "polished" copy; every tag at the start of a new line in square brackets with no backslash; plain text with no markdown or code block or numbering; **an ordinary space between every two words**; no introduction or conclusion; stop after the last line. And it adds for every part: "This part has exactly N lines, from [L001] to [L013], and the last starts with [L013] and nothing after it".
- **The reader (`parseTranslation`):** removes the escape `\[ \]`, starts a new line at every tag even in the middle of a long line or if its first bracket was lost, and if the tag repeats takes the copy **with ordinary spaces** and tells you the reply came duplicated, and if the words are stuck together (a text of 30 characters or more with a space ratio below 0.06) it **rejects it** with a message saying what to ask the AI. The old tolerated forms (`**[L001]**`, `(L002)`, `L003:`, the code block and the `past here` line) remain.

- **The `operations` folder.** Inside `Jobs/<id>/` only what you read, edit or take stays at the top: `review.txt` · `translation_request.txt` · `translation_ur.txt` · `output/`, together with `tts/` and `lipsync/` because the **manual** path in stages 3 and 4 needs you to reach them. Everything else became part of `operations/`: `job.json` · `original_audio.wav` · `units.raw.json` · `units.json` · `lines.json` · `timeline.json` · `plan_fit.json` · `work/`. All the paths pass through one function (`jobPath`), so nothing changed in the rest of the code. **Old folders are arranged automatically** the first time a video is chosen (files are moved, not copied nor deleted and no existing file is replaced, and if a file cannot be moved it is still read from its old place) and one message says so.

### Why
This improvement came to avoid repeating the mistake: a more exact prompt, that the user is not puzzled by many files, and that nothing is tampered with that spoils the operation.

### What was removed
Nothing. (The old test paths for `job.json`, `work` and others were corrected to `operations/`.)

### Known limits
- The prompt **does not guarantee** that the model complies; so the reader tolerates, rejects and reports. Not tried on a real model.
- `tts/` and `lipsync/` stayed at the top for the need of the manual path, and they hold internal files (`_manifest.json`, `_vc/`, `_jobs.json` …) whose names start with an underscore or are known by name. Hiding them too requires changing the manual paths (a decision to be made).
- External programs that were pointed by hand at `...\work\...` or `...\job.json` need the new path.
- The threshold of "stuck words" is an estimate (30 characters and 0.06); a very long line of a single word would be rejected by mistake (this was not seen in ordinary Urdu).

### The tests
`tests/v0_12.test.js` (10): a real damaged AI reply is read as six sound lines with a duplication warning, the copy without spaces alone is rejected, a short line of two words is not rejected, the old forms remain, the prompt text and the counter of each part, path routing, arranging an old folder without replacement or loss, and a file that was not moved is still read from its place. And the full-path test makes sure the top of the operation folder holds only the permitted files.

### Not tried
- The new prompt on a real AI model (does it stop duplicating?).
- Arranging an old folder on **Windows** with files open in another program (the test is on Linux).
- Real old folders (tested on a synthetic folder that imitates their structure).

## [0.11.0] — 2026-11-29 — Automatic lip-sync through an API (HeyGen and Sync Labs, and a manual ElevenLabs path), for the Urdu clips only

> **None of it was run on a real service.** Everything in it is "tested with a fake service" that follows what is in the services' documents. Trying one short clip first is advised (the tool itself does that and asks).

### What changed
**Stage 4 got three options:** sending the clips **automatically** to a service (API) · exporting them to send **by hand** (as before) · putting the synchronised clips back into the video. The Arabic and the pauses are never sent, so the price is lower and the real lips remain.

**The services (`src/api/lipsyncProviders.js`)** — one interface per service: a list of models · a price estimate · send · query · download:
- **HeyGen** (the default): uploads the video and the audio as "assets" (an ordinary upload up to 32 MB, and above it a direct upload and then completion), then `POST /v3/lipsyncs` with the mode `speed` or `precision`. **It has no endpoint for a model list or for the price**, so the two modes are from its documents and the price is an approximate calculation from its price published on the developers page ($0.0333/s for speed and $0.0667/s for precision) **and the tool warns you that its pages disagree** ($0.84 or $2.00 per minute for speed): check your account's price.
- **Sync Labs** (`api.sync.so`): **the service itself is asked** which models exist (`GET /v2/models`) and a price estimate is requested (`POST /v2/generations/estimate`) and it tells you if your plan does not allow the length of the longest clip. The file limit is 20 MB: it stops before sending with a message saying what to change (`lipsyncMaxSegSec`).
- **ElevenLabs**: **they have no API route for lip-syncing an existing video** (according to their documents), and it needs a Pro plan, so the tool prints the manual steps only and does not pretend otherwise.

**The run (`src/api/lipsyncRun.js`)** always goes in this order: the service → the key → the models (the service is asked if possible) → the price estimate → **a notice that the faces and the dubbed audio will leave the computer + explicit approval (the default is "no")** → **one clip first** → you look at the result → the rest → offering the assembly. Before approval only the key, the model name and the duration leave (the models and estimate endpoints), and nothing of the picture. The results are saved as `lipsync/done/seg_NNN.mp4`, so the old assembly works as it is.
- **Resuming with no repeated sending:** `lipsync/_jobs.json` keeps the number of each job and its status (no keys in it), and an `Idempotency-Key` header is derived from the clip's content. A job whose wait timed out (`lipsyncMaxWaitMin`, 30 min) stays pending and its waiting resumes in the next run.
- **Stopping:** 401/403/402 stops everything and says what to do by hand; and three identical refusal messages with no success at all stop the run (such as an exhausted balance) instead of trying all the clips; and a clip that came back with a length that differs from the original by more than 0.3 s shows a warning.
- **Protection:** re-cutting the clips erases `done/` and `_jobs.json`, so the tool asks before it (the default is "no").
- **`lipsyncMaxSegSec`**: the longest clip that is sent (0 = no limit); a sentence is not cut from its middle, so a sentence longer than the limit stays whole and is marked.

**New settings:** `lipsyncProvider` (heygen) · `lipsyncModel` · `lipsyncBaseUrl` · `heygenBaseUrl` · `lipsyncMaxSegSec` · `lipsyncMaxWaitMin`. **Keys:** `SYNC_API_KEY` and `HEYGEN_API_KEY` (or `apiKeys` in `~/.awasil-cli-settings.json`). `src/api/http.js`: errors carry the status code (`status`).

### Why
The need was automatic lip-sync with **all the possibilities provided for, without assuming a Pro plan**, and showing the available services if the API allows it. So the tool was built on a provider registry: where a service offers a model list (Sync) we ask it, and where it does not (HeyGen) we wrote its two modes from its documents and said so explicitly.

### What was removed
Nothing. (The old single-provider input test now expects two API providers.)

### Known limits
- ElevenLabs: no automatic route (manual only).
- HeyGen's prices disagree between its pages; the tool does not claim a price, only an approximate estimate.
- Sync files are under 20 MB; use `lipsyncMaxSegSec` for shorter clips.
- **Lip-sync depends on the face:** clips without a clear face may be rejected or come back unchanged (`NO_OP` at Sync) — counted as a failure for that clip only.
- In `planSegments` an overlap of fractions of a millisecond (2 ms at most) with kept speech may appear because of rounding; it is smaller than one frame (40 ms). It was found in a random test (1 of 300 rounds) and it predates this batch, so a 2 ms tolerance in the test was enough.

### The tests
31 unit tests in `tests/v0_11.test.js` (a fake Sync service and a fake HeyGen service: models, estimate, request shapes, small and direct upload, resuming without repetition, 401, three identical refusals, the 20 MB limit, the clip length limit) + `tests/smoke-lipsync.test.js`: the whole path through the menus; **the answer "no" at the approval sends nothing to HeyGen**, then "yes" → one clip → the rest → `dub_fit_lipsync.mp4`, and the key appears nowhere.

### Not tried
- **Any real service** end to end (Sync and HeyGen).
- The upload (multipart) field names at Sync, and the shape of the direct-upload reply at HeyGen, and that their `GET` reply is inside `data`.
- The behaviour of the two services when the balance runs out (402 or otherwise).
- **The quality of lip-sync on faces and Urdu speech** and on real videos.
- **The real prices**; check them in your account before approving.

## [0.10.0] — 2026-11-29 — The Urdu audio in the speaker's own voice (Seed-VC, local and optional)

> It runs for the first time on a real video after the trial of 0.9.0. Lip-sync through ElevenLabs is not done.

### What changed
**One question, once, before the assembly.** After an Urdu audio exists for all the passages (by any method) and before preparation and assembly, stage 3 asks: "Make the Urdu sound like the speaker (Seed-VC)?" — **yes / not now / never**. The answer is saved in the setting `voiceConvert` (`ask` or `on` or `off`). After the conversion the chain continues as it is: preparing the Urdu → matching loudness (LUFS) → scheduling → assembly. Nothing changed for the Arabic, "Assalamu alaikum" and the pauses.

**The reference sample `voiceRef.js`.** It is cut automatically from the speaker's cleanest English speech: lines that do not touch the Arabic (a margin of 0.15 s), judged by the difference between the loudness of the speech and its pauses and what surrounds it, 1–3 lines are chosen whose total is **15–25 s** (a longer line is cut to 25) with 0.2 s of silence between them, and `work/voice_ref.wav` is written (mono 24 kHz) and its path is printed. If there is less than 15 s a warning is printed, and below 5 s no sample is cut and your own sample is requested. The setting `voiceRefFile` allows your own file.

**The install `seedVcSetup.js`.** Nothing of Seed-VC is inside the tool. If it is not there the tool offers: installing it now (`git clone` into `models/seed-vc` and then `pip install -r requirements.txt` with the Python chosen by `pickPython`) or printing the commands for you to run or skipping. It warns about the size and the need for a GPU. **Pinning the version:** the first `git clone` saves the commit number in `seedVcCommit`, and any later install runs `checkout` for it, and a warning if the version differs. (No commit number is written in advance because it was not verified.) `checkSeedVc` checks that `inference.py` exists and that the Python packages import and detects the device (cuda/mps/cpu).

**The conversion `voiceConvert.js`.** Sentence by sentence, locally: `tts/u0001.mp3` → `tts/_vc/u0001.wav`, and the original is **never touched** (so "not now" and "never" are safe). `--length-adjust 1.0` is fixed. **The first step is always one sentence:** it is converted and its paths (the converted and the original), its time and the estimate for all are printed, and then it asks before the rest. After that a bar "Converting the voice 3/40 · ≈ 2 min left". **Resuming:** `tts/_vc/_manifest.json` holds a fingerprint for every sentence (the content of the source audio + the content of the sample + the steps); what changed is moved to `tts/_vc/_stale/` and converted again. **Failure:** a failed sentence → a warning and it keeps its original voice; three consecutive failures with no success → the conversion stops (Seed-VC does not work) and it continues with the original. No long file is converted: the conversion always happens after cutting into sentences.

**New settings:** `voiceConvert` · `voiceRefFile` · `seedVcDir` · `seedVcCommit` · `vcSteps` (25). And a "Seed-VC" item in the Settings menu.

### Why
The aim is for the Urdu voice to come close to the speaker's tone instead of a general TTS voice, and for the tool to stay local so the voice is not sent to any service. Seed-VC works without training from a sample of 1–30 seconds (according to its project's README).

### What was removed
Nothing. (The old full-path tests now answer "not now" to the new question.)

### Known limits
- **Seed-VC is a separate project** licensed GPL-3.0 according to a mirror of it, and its repository is archived (read-only according to the plan; the archiving was not verified). So it is **not bundled and its weights are not included** in the zip. Added to the README: "use voices you have the right to use".
- On a CPU it can be very slow (the test sentence reveals that before the rest). And `pip install` on Windows may install PyTorch without GPU support; the tool shows an example CUDA command taken from a copy of the project's requirements file (an example, not confirmed).
- The sample choice depends on loudness and does not detect **quiet music** at the level of speech or a second voice; so the path is printed and you are asked to listen.
- There is no `scripts/seedvc_batch.py` (loading the model once): the loading time was not measured and `inference.py` was not read, so every sentence runs with a separate command (the model is loaded every time). The test sentence gives an approximate time for all; if it is slow because of the loading, this is what will be improved later.
- The name of Seed-VC's output file is not documented, so the tool takes the largest audio file it wrote in an empty temporary folder.

### The tests
20 new unit tests in `tests/v0_10.test.js` (a reference sample on synthetic frames, building the command with paths holding spaces and Arabic, the fingerprint, resuming, `_stale`, a failed sentence, three failures, Python missing, a zero exit with no file) + a full-path test `tests/smoke-vc.test.js` through the menus (a question → a sample from the video → a test sentence → the rest → assembly with the converted voice → a second run converts nothing). All with a **fake Seed-VC** (`tests/fake-seedvc/`: imitates the interface and writes a copy of the source).
During the test a mistake in the selection was found and fixed: digital-silence pauses (-100 dB) were being dropped so the noise estimate was lost and clean speech was rejected.

### Not tried
- **The real Seed-VC** entirely: its install, the actual `requirements.txt` and the Python version (the project suggests 3.10), downloading the weights, and that the argument `--fp16 False` on a CPU is accepted.
- **The quality of the Urdu after conversion** (the project did not document its performance on Urdu).
- **The speed on the computer in use** and the model loading time for each sentence.
- **The licence**: GPL-3.0 was learned from a mirror page, not from the original repository; check it before any distribution.
- Paths with Arabic letters with the real Python on Windows (tested with a fake copy only).
- The sample choice on a real recording (tested on synthetic frames and a synthetic video).

## [0.9.0] — 2026-11-29 — The reply file `past here` and automatic building of the request, large-v3 always, remaining time and a loading icon, percentages, 2999 blocks, menu renumbering, and Fish voice consistency

> An interface and settings batch with no new external features (Seed-VC and ElevenLabs for lip-sync are postponed to 0.10.0 and 0.11.0 according to the plan).

### What changed
**Stage 2 builds the request by itself (A1 and A7).**
- After the review is checked the translation request is built **without a question** and its path is printed. "Build the translation request now?" no longer remains.
- `translation_ur.txt` is created holding a single line `past here` (literally in this wording, even though the correct English word is paste). **It never writes over an existing file**, neither empty nor full. And if the request is rebuilt after the review was edited and the number or text of the English lines changed, a warning is printed that the translation that exists may not match.
- The `past here` line is not counted as a translation **wherever you leave it** (above the reply or below it or between its lines); so pasting the reply below it without deleting it works. And stage 3 on a file that was not filled in gives **one message** ("The translation file is not filled in yet …") instead of a list of all the missing lines; and a file that has no line in the `[L001]` form also gives one message.
- The AI prompt **did not change** and does not mention the file (the release test guards it, and I added a confirmation of it in the full-path test).
- The translation by API (`offerAutoTranslate`) is as it was, and does not back up a file that holds `past here` alone.

**large-v3 always.** It became the default for the text, for language detection and for listening to the blocks, from one constant `DEFAULT_WHISPER_MODEL`. **A one-time migration:** an old `settings.json` holds medium/small/medium as if you had chosen them, so the new defaults do not reach it; so `settingsVersion` was added, and what equals the old default **exactly** becomes large-v3, and any other value stays. And one line was added before the first transcription: "First use of large-v3 downloads the model (several GB) …" (it disappears after the first successful measured run).

**No "Start?" + remaining time.** The transcription starts as soon as the file is chosen. The progress = the seconds of the passages whose JSON the engine finished writing, weighted by their length, counted every second in a `unref` timer that is always stopped in `finally`. The form: `pass 2/3 · 41% · ≈ 12 min left`. No number before 3% or 20 seconds (it writes "estimating …"), and the count starts from the first actual progress, not from loading the model, and the **speed** is smoothed (not the remaining time, which decreases by itself so its smoothing lags) so the number does not jump, and it keeps descending between two files. The coming passes are estimated with the speed of the same model measured in this run, otherwise with what is saved in `speedHints`, otherwise the number is written "≥" (a minimum). The measured speed is saved for next time.

**The Braille icon.** `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏` rotates in front of the status text every 80 milliseconds, and stops at `status(null)` and before any question, and every ordinary message clears the status line before it is printed. Outside an interactive terminal there is no animation. It appears at the start of every transcription batch ("loading model large-v3 …"), and after choosing the local/API/blocks audio in "How do you want to get the Urdu audio?". A fallback: `spinner: "ascii"` or `DUB_SPINNER=ascii`. **The local model** no longer writes directly to the terminal (`stdio: "inherit"`); its output passes through a line splitter: the real line is printed, and a progress-bar redraw (`\r`) is shown in the status line only.

**Percentages.** `probability 1.000000` → `probability 100%` (and 0.9876 → 99%, and below 1% → `<1%`). For display only; the `logs/` log keeps the raw line.

**2999 blocks.** `blockChars` from 2500 to 2999. `promptPartChars` stayed 4000 (it was not requested).

**Menu numbering.** The menu: 1 transcription · 2 review (and it builds the request) · 3 Urdu audio · 4 lip-sync · S · Q. All the texts and documents were adjusted. The `job.status` values did not change.

**Fish voice consistency and the other providers.**
- Cloud Fish **needs a `reference_id`**: if it is empty it is rejected **before any sending** with a message explaining why. The tool asks for it at the first generation and saves it. The local server stays optional.
- Every request in the run carries **the same id, the same model header and the same parameters**; and cloud Fish now sends `temperature`, `top_p`, `latency` and `prosody` **explicitly with their documented default values** so that a change by them to their defaults does not change your voice between two runs. The `references` field is never sent (a test guards that). ElevenLabs sends a fixed `seed`.
- The settings are read as **one snapshot** at the start of the run (a test: changing the setting during the run does not reach the remaining sentences).
- Before "Go?" a line: `Voice: <id> · model: s2.1-pro-free`.
- **`tts/_voice.json`:** the voice fingerprint (the provider, the model, the id, the address, the format, the parameters, the date) is written at the first generation and compared at every run. If it differs **and audio from the old one exists** the run stops with a question: "regenerate everything (the old to `_stale`)" or "go back to the old setting" (restores the recorded settings). There is no secret in the file.
- **What was verified in Fish's documents (2026-11-27):** there is no `seed` parameter in the cloud TTS interface, so nothing is sent. And the documents do not state a specific format for `reference_id` (their example is 32 hexadecimal characters), so the tool **warns and does not reject** if the id looks unusual and asks "Use it anyway?". As for `seed` at ElevenLabs, it is documented as "best effort", not a guarantee.

### Why (the root causes)
- **Voices differing between sentences:** `reference_id` was empty by default so no voice was sent, and nothing compared one run with another. This is a gap in our design, not in Fish.
- **A mistake of ours, found by the new random test:** `buildBlocks` moved the rest of the incomplete line to the next block and then added the new piece **without re-checking the limit**, so a block longer than the limit came out (3819 characters with a limit of 2500 in a synthetic plan). It existed since blocks 1.0.x. It was fixed (`while` instead of `if`) and the limit is now guarded by a property test on 60 random plans.
- **The silent upgrade:** the new defaults do not reach whoever has a saved settings file, so it needed a migration.
- **The late time estimate:** smoothing the "remaining time" itself (the first attempt) always lags because it decreases as the work passes; so the smoothing became on the speed.

### What was removed
- The question "Start? (a long video can take a while)" and the question "Build the translation request now (step 3)?", and the main-menu option "3 Build the translation request".
- Nothing else; and no user file was deleted.

### Known limits
- **The only exception to "what you chose stays":** whoever chose medium by hand in 0.8.0 cannot be told apart from whoever left it as the default, so it changes once to large-v3 (change it afterwards from Settings).
- `large-v3` on a CPU is very slow, and language detection with it runs on every passage (set it to small from Settings if you want).
- The constant `FISH_CLOUD_PARAMS` (0.7/0.7/balanced) are the documented defaults, not "better" values; and the character of the voice does not change.
- The voice fingerprint does not prevent changing the voice **from the Fish dashboard itself** (a model edited behind the id).
- The curriculum file was not available when this was written, so the summary of it in the plan (§1 and §9) was followed. Check the formatting against the original.

### The tests
171 unit tests (20 of them new in `tests/v0_09.test.js` and 7 in `tests/api.test.js`) + a `fallback` test + 4 full-path tests (smoke, updated for the new menu), and the guard `npm run check`, and a `tsc` check for undefined names and unused imports (zero).

### Not tried
- **The real Whisper:** it is assumed to write a JSON file for each audio file after finishing it (this is how the fake engine works); if it writes them all at the end the number will not descend gradually inside the batch (the batches advance every 60 files). **This needs to be verified on a real copy.**
- The exact download size of large-v3 (written as "several gigabytes").
- The Braille animation on an old Windows terminal (try `spinner: "ascii"` if squares appear).
- The real local-model progress bar (tqdm) through the splitter; tested with simulated text only.
- A real cloned Fish voice (no key), ElevenLabs's acceptance of `seed` with the v3 model, and Fish's acceptance of the explicit parameters.

## [0.8.0] — 2026-11-25 — The final file always and a last question, the loudness of the Urdu matches the Arabic, "Assalamu alaikum" stays in its voice, detecting missed English words, lip-sync, and free local Fish Audio

### Stage 4: the end with no menus
- **No choice menu from now on.** `test_dub.mp3` is built (for listening and comparing) and then **always `dub_fit.mp3`**: every sentence is sped up only as much as needed, up to `tempoCap`.
- Sentences that do not fit even so are printed with their numbers, times and the needed speed, with the advice: shorten their translation and run stage 4 again (the audio of only the sentences whose text changed is requested).
- **One last question:** "video or audio only?". Video = `output/dub_fit.mp4`: the original video **with its picture and no re-encoding** (`-c:v copy`) with the dubbed audio; if the container does not allow it, it is re-encoded (x264, high quality) and you are told. If the source is audio only it is not asked.
- The uncompressed mix `work/dub_fit.wav` and the scheduling plan `plan_fit.json` are saved for use by step 5.

### The loudness of the Urdu
- The measurement became **EBU R128 (LUFS)** instead of the average decibel (which is affected by silence inside the passage). The reference: **the kept Arabic/Urdu**, otherwise the replaced English, otherwise -20 LUFS. Every Urdu passage is raised or lowered (±15 decibels) to match, then a peak limiter. The kept audio is not touched (still byte-for-byte identical).
- **Why:** the reference was the average loudness of the replaced English and not the Arabic next to it, so the sound could jump at every transition.

### "Assalamu alaikum" stays in its original voice
- The `keepPhrases.js` module recognises the greeting in its forms: Assalamu alaikum, As-salamu alaykum, Assalamualaikum, Salam alaikum, wa rahmatullahi wa barakatuh (joined or separate), wa alaikum assalam. And it ignores ordinary "salam" ("the word salam means peace").
- It is separated from the English line **as a kept Arabic passage** (the position is estimated from the text and the pauses, like the mixed lines), and a line that is entirely a greeting is re-marked Arabic. And Settings has a field for extra phrases kept in their own voice (such as Subhanallah).
- **Why:** Whisper writes the greeting in Latin letters, and the tool was deciding the language by the kind of letters only, so it was classed as English and translated and replaced. This was an error in judging the language.
- The separation (for the greeting and for the mixed lines) became **automatic in stage 1** after it had been shown in stage 2; stage 2 still shows it for older files.

### English words that may be missed
- None of the reasons was identified as the cause of the two missed words (their position is unknown), so the three possible reasons were handled:
  1. **The fixed silence threshold (-35 dB)** counted a faint word as silence so it stayed English. It became **automatic**: measured from the recording's noise and the speech level (frames of 50 milliseconds, `levels.js`), and stored in `job.json`. Manual fixing is still available from Settings.
  2. **Passages shorter than 0.25 s** were dropped as if they were clicks; it became 0.15 s.
  3. **A safety net:** every **sound that no line covers** is detected (and what is much quieter than ordinary speech is ignored). It appears in stage 2 with its times, and can be added as `EN? | ???` lines in which you write the word or delete the line if it was noise. **And the tool does not accept `???`** when you finish.

### Step 5 (new): lip-sync — optional
- **Export** of clips for the Urdu only to `lipsync/` (`seg_001.mp4` with the picture and the dubbed audio, and `seg_001_audio.mp3`), with `segments.json` and instructions. The Arabic and the silences are not sent so they keep their real lips and the cost goes down (the services charge by the minute). Nearby clips (up to 1.5 s, with no Arabic between them) are merged, and those shorter than a second are widened, **and no clip contains frames of kept speech** (a random test of 200 layouts).
- **Re-assembly:** put the returned clips in `lipsync/done/` with the same name, and the frames of those periods alone are replaced in the original video, and the audio is always our dubbed audio. What was not returned stays as it is.

### Fish Audio
- The default model became **`s2.1-pro-free`** (the free model for developers, according to the provider's documents and examples).
- **Why the protection:** Fish's documents say that any unknown or missing model name is converted **silently to the paid `s2.1-pro`**. So the tool rejects an undocumented name before sending, and it is chosen from a list in Settings.
- **The server address can be changed** (`fishBaseUrl`): the tool can be pointed to a local Fish server (such as `http://127.0.0.1:8080`) **without a key**.
- **The local model:** Settings → API → "Fish Audio on THIS computer" prints the commands (installing `huggingface_hub`, downloading `fishaudio/s2-pro`, the project repository) and downloads the weights with the right Python version if you approve. **The running itself** (the Fish Speech server, which needs a GPU) is from their project and the tool does not install it.

### Security
- No API key is written in any file of the tool (the code, the tests, the documents and the zip file). The keys stay in `~/.awasil-cli-settings.json` or environment variables. **If a key is exposed, revoke it and create another.**

### Documentation and the guard (applying the method's rules)
- A new `SCHEMA.md`: the contracts of all the files the tool writes (the settings table is generated from the code).
- `scripts/check-release.mjs`: it fails if the number in `package.json` differs from the README title or from the newest entry here, or the headings are malformed or their dates are not descending, or a document is missing, or a logic module remains without a test. And it is the first thing that runs in `npm test`.
- A new test: the AI prompt holds no words addressed to humans (the tool, the user, the step, the menu, file…).
- A programmatic check with `tsc` for unused imports and variables and undefined names: it found an unused import and variable (fixed). "Why" comments in the code are marked `// Batch vX.Y.Z:`.

### What was removed
- The choice menu of the final form (three options and the manual speed and the single speed) and with it `dub_xN.NN.mp3`: nobody produces them any more.
- The function `speechTargetDb` and the `meanVolume` measurement for matching (replaced by LUFS). And the question "Split them now?" now appears only for older files.

### Known limits
- Separating mixed lines and "Assalamu alaikum" is an **estimate** from the text and the pauses; so the lines are marked `?`; listen to them. A long line with no nearby pause may be wrong by a second or more.
- The background sound **under** the English speech (music) is muted with it.
- Assembling the video by re-encoding (when needed, and in step 5) is slow on a long video.
- Detecting "uncovered sound" may show noise (a cough, a click) in a noisy recording: you delete it from the file.
- The only reference for the loudness of the Urdu is the average of the kept Arabic; if the Arabic loudness varies a lot in the video the Urdu does not adapt locally.

### Notes
- **Not tried:** the real Whisper (simulated); a real recording for detecting uncovered sound and for the automatic threshold (tried on a synthetic sound with a faint word ≈ -40 dB); any lip-sync service (the cutting and assembly were tried with coloured synthetic frames only); a long video (an hour); Windows; the local Fish model and its download (the test is by simulation, and nothing was downloaded); the actual Fish interface (the request is tested with a simulated network); the position of two missed English words is unknown.
- The licence of Fish's weights (research/non-commercial, and commercial needs a licence) is **information not documented here and not verified**; read the licence on the model's page before commercial use.

### The tests
- `npm test`: the guard and then 145 tests in 14 files (the counts: pure 31, release 4, mixed 18, autofix 5, levels 10, python 4, fishlocal 3, mixed-step1 5, blocks 16, audio 15, lipsync 11, blocks-audio 5, api 18) in addition to the `fallback` test.
- `npm run smoke`: four full paths through the menus (manual, automatic by API with a real video through to `dub_fit.mp4`, blocks, repair).
- The real-audio tests (ffmpeg): the part that is not replaced is byte-for-byte identical; the loudness of the Urdu within 1.5 LU of the Arabic although the raw Urdu is more than 10 higher; assembling the video by copying the picture; replacing the lip-sync frames with checked colours; a faint word under the fixed threshold is detected.

## [0.7.0] — 2026-11-22 — The final-form question explains itself

### Stage 4
- The last question in stage 4 ("Listen to test_dub.mp3, then choose") was not understandable. It now prints before it an explanation in words: why the Urdu is sped up (the sound keeps its original timing), and what each option does, and it shows **the sentences that will be cut** with the line number, the time and the needed speed, with the advice to shorten their translation. The option names are clearer ("Recommended — …").

### Why
- A wording mistake of ours: the question assumed you know the meaning of "cap" and "fit" without explanation.

### Notes
- **Not tried** on a real video. This menu was cancelled in 0.8.0.

## [0.6.0] — 2026-11-22 — Fixing "No module named 'torch'" and measuring the speaker's speed on the sound time

### The local audio (Python)
- The error was: `torch` is installed with `pip` and succeeds, and then the script failed with "No module named 'torch'". **The cause:** there are several copies of Python on the computer; `pip` installed into `Python313` while the tool called `python` which ran another copy. And the message said "install the requirements" while they were installed, and did not say which copy was used. **This was a mistake in the tool.**
- Now: `utils/python.js` tries every copy (`DUB_PYTHON`, then `py -3`, then `python`, then `python3`) and runs the script with the first copy that really has the libraries, and prints its path; and if none exists it shows every copy and what it lacks and the right command `<that copy> -m pip install …`. The `make_*.bat` files prefer the `py` launcher.

### Fixing the mixed lines
- Measuring the speaker's speed became in letters per second of the **sound time** (without the pauses and breaths) and not of the whole line's time; because slow recitation is full of pauses, so the Arabic looked four times slower on a real file (3.5 letters/s).
- The Arabic letters are counted as **base letters only** (without diacritics): "وَقَالُوا" was counted as 9 letters and it is 6, and the Arabic lines in the file have no diacritics so the measurement was inconsistent.
- The estimate is distributed on the sound time and not the total time, and the safety margin toward the English grows with the length of the line, and the degree of certainty appears beside every cut ("at a pause" or "estimate ±N s").

### Notes
- **Not tried:** the local voice model (MMS) itself; and the accuracy of the cut on real sound is unknown. The test is by a simulation that reproduces the situation (a copy without torch and another with the libraries).
- The first complete output on a real video is estimated to have been with this version (see "Milestones").

## [0.5.0] — 2026-11-21 — Lines that mix English with Arabic are repaired from the text, hiding the Arabic text, and a vocabulary hint

### What was found on the first real recording (10:29)
- Three lines would have spoiled the aim "the Arabic is not touched": a recitation inside a line marked English (06:40) so it is muted and replaced, and English inside a line marked Arabic (06:57) so it stays English, and a sentence ending with an Arabic word (03:36) not marked. **The cause:** the language was decided for the whole passage by one voice.
- **The solution:** Whisper writes Arabic in Arabic letters and English in Latin letters, so the text itself shows. The mixed lines are split **from their text and from the pauses of the original sound with no new listening**, and marked `?`. (This solution went through a first attempt with the timing of the words inside the transcription itself, replaced on the same day after it was noted that re-listening wastes time.)

### Other
- **The review file does not print the Arabic text** (not needed for dubbing, its position is needed) except in the lines marked `?` or that contain English letters; and the `?` marks remain after the file is rewritten.
- Any Arabic letters inside an English passage (even one word) or English inside an Arabic one mark the line `?` (it was at a higher ratio).
- An Islamic **vocabulary hint** is given to Whisper in the English transcription only (ayah used to be heard as eye/air/A).
- The engine's optional options (`--initial_prompt`, `--condition_on_previous_text`) are passed only if `--help` mentions them, otherwise they are skipped with a warning instead of stage 1 failing.

### Notes
- **Not tried** the real Whisper. And in this version the `torch` error appeared at the first real run (fixed by 0.6.0).

## [0.4.0] — 2026-11-21 — The first release: the original audio is the timeline

> (A historical note: in this version it was decided that the tool is new and has no relation to its predecessor.)

### The assembly
- **Nothing is joined any more.** The assembly (2.x) used to build a new file by joining the passages with fixed gaps, so the silences were scattered and the sync with the picture was lost. Now the original audio is the timeline: the English passages alone are muted and the Urdu is put in their place, and every other sample (the Arabic, the silences, any sound) is copied as it is (identical byte-for-byte). The file's length = the original's length.
- The Urdu passage starts where the English started and uses the silence after it; it is sped up as much as needed (up to `tempoCap`), and it may borrow from the following English passage, **and never enters kept speech** (it is cut and stated in the report). A normal-speed test file is built first with a timing report.

### The prompt and the transcription
- A numbered line for every English passage matching its time, and the Arabic is a context marker `>>> ARABIC RECITATION` between the lines (without `[[ARn]]` symbols). The prompt asks for brief Urdu to suit the time.
- Merging adjacent English passages was reduced (0.6 → 0.15 s) so real silences remain silences.

### What was removed
- Joining passages with fixed gaps (`gapWithinLineSec`, `gapBetweenLinesSec`), and the `[[ARn]]` symbols inside sentences, and the blocks option with the API (the API is sentence by sentence and automatic assembly).

### Notes
- **Not tried** on a real sound with the real transcription.

## [0.3.0] — 2026-11-21 — The big-blocks mode for the Urdu audio

### The Urdu audio
- Instead of making 70–120 audio files, the Urdu passages are gathered into **blocks** (every passage in a paragraph ending with "۔"): you make one audio file for every block, and the tool listens to it (Urdu with word timing), and matches what it heard with **the saved translation text** to know where each passage ends, and cuts it. And if Whisper is absent or the words do not match it moves to "pauses + text length" with a notice.
- An editable cut file `B01.cuts.txt` with a status OK/CHECK for every passage, and a speaking-speed check, and re-cutting from your edited file.
- Generating the blocks by API (cancelled later in 0.4.0).

### Fix
- The number of existing block audio files was counted at the moment the menu was shown, so if the file was put in while it stayed open it said "no audio". The check is now repeated at the choice (a mistake in the tool, revealed by the full-path test).

### Notes
- **Not tried** the real Whisper on Urdu.

## [0.2.0] — 2026-11-21 — Automation by API (translation and audio), and an alternative for a missing language field

### Automation (optional)
- **Translation:** Claude, DeepSeek, Kimi and local Ollama; it checks every reply and asks again for **the failed lines only** (up to three attempts).
- **The Urdu audio:** ElevenLabs (`eleven_v3`: the only one of theirs that supports Urdu, according to their documents), Fish Audio and Azure Speech; it shows the number of characters before sending and suggests trying the first passage, and it resumes, and stops when the key is rejected.
- The keys: environment variables first and then `~/.awasil-cli-settings.json` (only `apiKeys` is touched in it). **OpenAI/ChatGPT is forbidden on purpose** at every level (it was forbidden in the older tool).

### The transcription
- If the engine does not return the passage's language stage 1 moves to an alternative: every passage is transcribed once in each language and the best is chosen by the result and the kind of letters, and the lines are marked `?` with a warning.

### Fixes
- The failure of all the automatic translation lines used to write **an empty translation file over the user's file**. Now nothing is written unless at least one line succeeds (a mistake in the tool, revealed by a test).
- The API key is masked from error messages if the server returns it in its reply (the test claimed this without the code doing it).
- The documents: `README.md` and `DEVELOPMENT.md`.

### Notes
- **Not tried** any real server (a simulated network only). No real keys were used.

## [0.1.0] — 2026-11-21 — The first version: bilingual transcription, review, a prompt, and assembly

It was built on the structure of `awasil-cli-factory 0.8.0` (the whisper path selector, `AppError`, the stage menu) for an entirely different function.

### The four stages
- **1 Transcription:** cuts the audio at the silences, detects the language of every passage with a fast model, then transcribes it with the text model in its language (English/Arabic, and Urdu is possible). An editable `review.txt`.
- **2 Review** and **3 translation prompt** (the Arabic as `[[ARn]]` symbols inside the sentence) and **4 Urdu audio** by hand (`tts/uXXXX.txt` texts and edge-tts helper scripts and a local model) and then the assembly by joining the passages (a design replaced in 0.4.0).
- A normal-speed test file and a report of the speed-up ratios, then a final export at a speed you choose.

### What was removed from the older tool
- Cloud upload and the logic of councils and chains and provider automation.

### Notes
- **Not tried** the real Whisper (tests with a fake engine and synthetic audio). The first complete output in the tests is here.

## History of the Awasil Captions tool before the merge (for reference)

> These are the records of the separate tool (0.2.0 → 0.4.1) as they were written at the time. **Things changed at the merge in 0.15.0:** the interface became English only (no Arabic/English), and the keys and settings are shared with the main tool (no settings file of its own), and the main tool depends on `chalk` and `inquirer`. The version numbers here belong to the Captions tool alone and not to the main tool, and their headings use `###` so the release guard does not read them.

### [0.4.1] — 2026-12-01 — Amiri fonts included, and fixing the direction of Arabic punctuation marks

**What changed**
- **The Amiri fonts were included in `fonts/`**: `Amiri-Bold.ttf` and `AmiriQuran-Regular.ttf`, with their two licences `OFL-Amiri.txt` and `OFL-AmiriQuran.txt` (SIL OFL 1.1 requires keeping the licence with the font). The other weights in the two uploaded files (Regular, Italic and BoldItalic) were not included because the specifications do not use them, and `Amiri.zip` was a duplicate copy of the content of the first file. The "Amiri" entry now works directly with no missing-file notice.
- **Fixing a real direction defect**: libass was resolving a single Arabic word as if it were left to right, so the final punctuation mark ("،" "." "؟") appeared at the right end of the word instead of the left. Every Arabic word is now wrapped with an invisible RTL direction mark (U+200F) in drawing and measuring together. (The defect did not appear before because the earlier tests did not include punctuation marks inside words or the real Amiri font.)
- **The default size of the Amiri entry is 7%** (instead of 5.8%): its letters are visually smaller at the same size. The entry is locked like the others, and for any other size you add a new font from it.

**Known limits**
- The size 7% for the Amiri entry is an estimated decision made from the actual rendering and not from a specification (which did not state a size); another number can be chosen.
- The two fonts add about 0.5 MB to the package size.
- The other Amiri fonts (Regular/Italic) are not included, as stated above.

**Not tested**
- The real Whisper and AI, Windows and Mac, and the edit menus by manual typing in an interactive terminal (as in 0.4.0).
- Long videos (an hour+) and the speed of measuring thousands of words with the Amiri font.

**Verification done**: 44 automatic tests passing (`npm test`), among them: the presence of the two fonts and the two licences and the file recognising them, and a pixel check of the safe area with the **real Amiri font** (a caption and voweled verses, 5 styles, vertical and horizontal), and the test of wrapping with RLM. And a manual check: the libass log proves the selection of `Amiri-Bold` and `AmiriQuran-Regular` with no substitute; and 20 extreme combinations on the real Amiri (size 15%, frame 20, shadow 10, a wide box, line height 3) with not one pixel in the margins; and a visual preview of the position of the comma before and after the fix.

### [0.4.0] — 2026-11-30 — Look settings attached to the font: locked default fonts and fonts you add yourself

**What changed**
- **No direct look settings any more.** The size, shadow, colours (text/spoken word/frame/circle/capsule text), frame thickness, box, line height, position, number of words and the verse font are all now **inside the chosen "font file"**, and every font has its own independent settings.
- **The default fonts are locked**: "the system font", and "Amiri Bold + Amiri Quran", and every font file in `fonts/`. They cannot be edited or deleted (enforced in the code and not in the interface only, `PresetError: locked`), and the edit option does not appear for them in the menu.
- **To customise anything: "➕ Add a new font"** with a new name (unique and case-insensitive) → choosing a base font (its font and look are copied) → starting colours (from a theme or from the base) → editing what you want. After that it can be edited or deleted. It is saved as a file `fonts/<name>.preset.json`.
- **Themes** became "starting colours" chosen only when adding a new font (they are no longer chosen directly).
- Values are governed by ranges (size 2–15% of the shorter side, shadow 0–10, frame 0–20, ...) and any invalid value is rejected with a message and not saved.
- **The 20% safe area remains guaranteed with any settings**: the box padding is restricted, and the widest word is shrunk; and the extreme values (size 15%, frame 20, shadow 10, a wide box) were tested by pixel.

- **A fix in the input**: reading from the terminal used to drop lines that arrive at once (pasting several lines or piped input); it now uses a line queue that keeps them in order. (An old defect since 0.2.0 discovered by trying the real command line, and the scripted-input tests would not have caught it.)

**What was removed**
- From step 3 and from the settings file: choosing the theme, size, position and number of words (`captions.theme/size/position/maxWordsPerLine`); they are ignored automatically when an old settings file is read, and the default values return (gold, size 5.8%, bottom, 4 words). The old `captions.font` (`""` or `@amiri` or a file name) is still understood.

**What remained direct (an assumption made)**: the **style** (the way the words appear: sentence/highlight/Pop/circle/capsule) and the **frame** (original/vertical), because they are not properties of the font. And if tying the style to the font as well is wanted, it is a small change.

**Known limits**
- The locked default font always appears in the default look; to change it add a new font from it.
- No renaming of an added font: delete it and add another with a new name.
- The `.preset.json` file can be edited by hand but it is not recommended; a damaged one is ignored with a warning.
- The Amiri files are not shipped with the tool (placed in `fonts/` by the user).

**Not tested**
- The edit menus in a real interactive terminal with manual typing (the basic path was tried with piped input only), and Windows and Mac.
- **The actual Amiri**; the tests used the substitute DejaVu and FreeSerif fonts.
- The real Whisper and AI, as in the previous versions.

**Verification done**: 41 automatic tests passing (`npm test`), among them a regression test for the input, and tests of the font entries (locking the default, uniqueness, saving and loading, the independence of each font, damaged files, compatibility with old values) and a test of the wizard adding a font and editing the shadow, colour, size, box and words per line and then exporting, making sure that the step 3 menu shows no direct look setting. And a real ffmpeg comparison between a default font and a new edited font (size, shadow, frame, colour), and a pixel check of the safe area with the extreme values, and running the real `node src/cli.js --dry-run` with piped input from the main menu to the resulting file.

### [0.3.0] — 2026-11-30 — Amiri/Amiri Quran font, marking verses, a 20% safe area

**What changed**
- **Renaming the tool to Awasil Captions**: the package name `awasil-captions` (it was `ai-shorts-generator`), the command `awasil-captions`, the settings file `~/.awasil-captions-settings.json`, and the optional environment variable `AWASIL_CAPTIONS_SETTINGS`. If the old settings file `~/.ai-shorts-settings.json` exists it is read automatically once (the keys move over) and saved under the new name at the first save.
- **The font profile `@amiri`**: the caption in Amiri Bold (700) with a line height of 1.2, and the verses in Amiri Quran Regular (400) with a line height of 1.8, and RTL direction. The two fonts are found by their internal name in `fonts/` and a ✔ or a notice of the missing files appears. The highlight with all the spoken-word styles works with it as with any font.
- **Marking the Quranic lines** in step 2 (a number or a range), and the mark remains after manual editing, and ﴿ ﴾ in the text counts automatically as a verse mark. Verses are measured and drawn with their own font.
- **A 20% safe area** (left/right/bottom, `captions.safeMargin`): no text, box, capsule or shadow appears inside it, vertically and horizontally. The line width and position are calculated from the ink actually measured (width and height), and a word wider than the area is shrunk automatically.
- The line height became part of the font's specification (1.2 / 1.8) instead of one constant.

**Why**: a requested specification for a reels caption font and keeping text away from the screen edges (the platforms' interface zones). Measuring the vertical extent is necessary because Amiri and voweled verses are taller than ordinary fonts, so an approximate calculation is not enough.

**Known limits**
- **The Amiri files are not shipped with the tool** (no network in the development environment): the user places them in `fonts/`.
- Changing the stacked-vowel mark of the phrase "يغرّك" in titles (a reels note) does not apply here because the tool does not write titles on the video.
- The order of the verses depends on the user's marking or on ﴿ ﴾; there is no automatic detection of verses from the sound.

**Not tested**
- **The actual Amiri font**: the layout and the safe area were tested with two substitute fonts (DejaVu Sans Bold for the caption and FreeSerif for the verses). The real Amiri measurements may change the look slightly, but the calculations rely on actual measuring and not on fixed numbers.
- Windows and Mac, and the real Whisper and AI, as in 0.2.0.

**Verification done**: 31 automatic tests passing (`npm test`), among them a geometric check and a real pixel check of the safe area. And a wider manual check: 120 combinations (5 styles × two themes × 3 positions × two sizes × vertical/horizontal) on a solid background, with no pixel appearing in the 20% margins. The check revealed three defects that were fixed before the release: a pixel or two overflowing at the bottom limit (a margin for faint ink edges was added), and the enlarged Pop word exceeding its reservation horizontally and vertically.

### [0.2.0] — 2026-11-29 — Captions in 4 steps, translation, review, styles, themes and fonts

**What changed (by area)**
- **A new flow of 4 steps** (video and transcription → translation and review → caption look → export) with "back" in every step. Its basic function now: a full video with a caption; and extracting short clips became an option in step 4.
- **Settings inside the tool** (`~/.ai-shorts-settings.json`) instead of `.env`: the keys, the provider, Whisper, the folders, the interface language (Arabic/English).
- **Translation by AI** (Anthropic / DeepSeek / Ollama) in batches with the timing preserved, an optional topic context, and importing a ready SRT translation.
- **Manual review**: show, edit a line, edit all the text in an SRT file, search and replace. Spelling correction preserves the exact word timing.
- **5 caption styles**: a full sentence that switches, a colour highlight, Pop, a circle above the word, a capsule behind the word.
- **5 themes** as JSON files in `themes/` (added without code), and a **fonts folder** `fonts/` that the tool inspects and shows its content.
- **An image preview** in the current style before export; a **cache** for the transcription; saving the SRT beside the video.
- Choosing the short clips now sends the model **the text with its timings** and then rounds the start/end to line boundaries.

**Why (the root causes)**
- The prompt was sending text with no timings so the model could not actually determine the clips' times.
- The lines were arranged inside libass and swapped by the size of the active word so the line jittered. Now every word has fixed coordinates, and its width is measured by libass itself (including the Arabic vowel marks and the chosen font), so the circle and the capsule are placed accurately.
- During the test a defect in retrying appeared: the wrong-key error (401) was retried 4 times; it was fixed (`noRetry`).

**What was removed**
- `.env` and `dotenv`, and all the dependencies (`commander`, `execa`, `fs-extra`, `chalk`, `ora`, `p-retry`, `inquirer`, `@anthropic-ai/sdk`, `arabic-reshaper`, `bidi-js`): replaced by Node's built-in modules. No `npm install` needed.
- Manual RTL ordering and letter shaping (it was the default): libass+HarfBuzz+FriBidi now handle them. The option `captions.manualArabicShaping` is available for whoever has an old ffmpeg (needs `npm i arabic-reshaper`).
- The old command-line arguments; use is now through the wizard.

**Known limits**
- The timing of the translation words is **distributed proportionally** over the sentence (there is no word-by-word match with the original).
- The vertical frame is cropped from the middle only (no face tracking).
- Variable fonts may not match by full name.
- The image preview needs opening the file by hand (the terminal does not show images).
- The default model `claude-sonnet-5-5` can be changed from the settings.

**Not tested**
- The real Whisper (`whisper-ctranslate2` is not installed in the development environment; the test is with fake transcription and by reading the JSON output in its known form).
- Any real AI provider (the tests use a fake fetch; no network and no keys).
- Windows (`C:\` paths and escaping them in the ffmpeg filter were tested as a function only), and Mac.
- Real custom Arabic fonts (only DejaVu Sans Bold was tried), and long videos (an hour+), and the speed of measuring thousands of words.
- The box style with several lines on a horizontal video, and the other themes visually (gold, sunset and box were tried).
- The real interactive terminal (readline); the tests use scripted input.

**Verification done**: 25 automatic tests passing (`npm test`), and an actual export with ffmpeg 6.1 (a full vertical video + a shifted clip) with a visual check of the five styles in Arabic and English.
