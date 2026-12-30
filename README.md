# Awasil Dub CLI — v1.7.0

Replaces the **speech of one language** in a video (or audio file) with **Urdu speech**. By default that language is English and the language left alone is Arabic, but both are settings: **18 languages** can be dubbed and many more can be left untouched (see *Which languages*). **Tested so far only with English, Arabic and Urdu**; the other languages are supported by design but are untested. Everything else in the original audio — the ignored language (e.g. Arabic recitation), the Salam greeting, pauses, music, any other sound —
stays exactly as it is, on the original timeline. Optionally puts the result back on the video. **STEP 4 · Video editing** then adds captions to the finished video (and holds the optional lip-sync).

## Quick start

**Windows 10/11 (one double-click):** unzip the folder, then double-click **`Awasil Dub.bat`** (opens the tool in your browser — see “Web page” below; `Awasil Dub (terminal).bat` opens the same tool in the black window) — the first time it runs **`Install.bat`** by itself (nobody has to type `npm install`); `Install.bat` can also be started directly. It installs only what is missing — Node.js, Python, FFmpeg and Git (through `winget`), the tool's own packages and the transcription engine — makes an **“Awasil Dub”** shortcut on the desktop (with the tool’s icon — that is the one to click), and ends with one ✔/⚠ line. Running it again is safe (it does only what is still missing and never deletes or replaces anything). Afterwards start the tool with the shortcut, or with `Awasil Dub.bat` in the folder. If `winget` is not available (older Windows 10), the installer lists what to install by hand. The installer itself has not been run on a real Windows computer by its author — see the CHANGELOG.

**By hand (any system):**
```bash
pip install -U whisper-ctranslate2      # transcription engine
# FFmpeg must also be installed:  ffmpeg -version
npm install
npm start
```
Node 18+. The only npm packages are `chalk` and `inquirer`. Tested here on Linux; the main target is Windows/PowerShell (not verified here) — see "Limits" below.

## The steps (main menu)
| # | Step | You do | Tool does |
|---|------|--------|-----------|
| 1 | Transcribe | pick a **video or an audio file**; answer ONE question: clean wind/noise from the copy used for finding the words? | silence level fitted to the recording → cut at pauses → language per chunk → transcribe each in its own language → split mixed English/Arabic lines and the Salam greeting (both halves) → `review.txt` |
| 2 | Review | edit `review.txt` (EN = replaced, AR/UR = kept) | offers to split older mixed lines, lists sound that no line covers, validates — then **builds the translation request by itself** (numbered English lines + Arabic as context, **short lines marked `SHORT`**) and creates `translation_ur.txt` holding `past here`; optional automatic translation with checking and retry |
| 3 | Urdu audio + assembly | paste the AI's reply into `translation_ur.txt`, then make the Urdu voice; **answer every question ONCE, at the start** | voice copy (optional) → loudness → fit → `dub_fit.mp3` → video/audio result → optional shutdown |
| 4 | **Video editing** | pick the finished dub (or any video) | **Lip-sync** (first entry of the menu) and **Awasil Captions**: choose the video → check and start |
| 5 | **Do everything automatically** | set it up ONCE (translation service, voice service, lip-sync); afterwards give only the video path and confirm once | checks every service LIVE and every local model; downloads missing local models first; says **“Everything is ready”** or what to fix; then transcribes (continuing an interrupted run), accepts the review file as it is, translates through the verified service, makes the Urdu voice and the dub, optionally lip-syncs, and ends with ONE ✔/⚠ line. It never confirms a destructive action and never replaces a result. |

Menu numbering history: before v0.9.0 "build the translation request" was its own step 3; until v0.14.0 menu 4 was lip-sync itself; since v0.15.0 it is *Video editing* and lip-sync is an option inside it (again the first entry of its menu since v1.0.0).

Step 1 starts with the one cleaning question (default **No**; the last answer becomes the next default) and shows a **time-left estimate** (`pass 2/3 · 41% · ≈ 12 min left`) with a loading animation. The Whisper models are **large-v3** (default) and **medium** — nothing smaller is offered (a saved smaller choice is moved to medium once). The first use of a model downloads it.
**The clock:** the tool prints the machine's time once when it starts (`🕐 The tool started at YYYY-MM-DD HH:MM:SS`). After every processing or download operation it prints ONE line with a clock icon: `🕐 <what> — started HH:MM:SS · ended HH:MM:SS (took 3m 12s)`. Nothing is printed when an operation starts; a failed operation ends with `stopped by an error` and the time.

**Wav2Lip picture quality:** Settings → *Wav2Lip picture quality* (standard / high / **maximum (default)**). The tool patches its own copy of Wav2Lip so the picture is not pushed through a lossy intermediate file, the source's colour labels are kept (same colours as the original), and the mouth is blended with a soft edge. The mouth model itself works at 96×96 pixels, so some softness is inherent. HDR / 10-bit videos get a warning before lip-sync.

**Web page (1.5.0):** `Awasil Dub.bat` (or `node bin/dub-cli.js --web`) shows the SAME tool in a browser page: every line the terminal would print, and every question as buttons (menus with numbers and arrow keys, Yes/No, text fields, a file chooser with “Browse …”). **The button in the top corner, “Copy terminal”, copies the whole session — lines, questions and your answers (typed keys are never included)** — so it can be pasted into a message; “Save” downloads it as a text file. The page works only on your own computer (`127.0.0.1`, a random key in the address); the terminal window must stay open. The progress of long installs (Wav2Lip, Seed-VC, GFPGAN, Python, Git) is shown in the page too.

**New in 1.7.0:** adding captions takes two screens instead of about twelve questions: choose the video, then check and press **Start**. A video this tool dubbed is not asked for its language, folder or file name; text, look and short clips are changed only if you open them; the preview picture is shown in the web page.

**New in 1.6.2:** the dubbed voice is no longer lost when the room is matched; Y, N and menu numbers work with the keyboard set to Arabic.

**New in 1.6.1:** clearer menus. Option names are short, with a gray explanation only where it helps a decision; long lists can be searched on the web page; automatic mode heads the main menu; a question on the page no longer opens scrolled out of view.

**New in 1.6.0:** **Arabic can be the language that is dubbed** — a lecture in Arabic is dubbed into the target language, with every Quranic recitation in it left in the original voice. **Only the words that are spoken are shown** for a recognised recitation (never the whole verse), and **no verse number is written anywhere** (review file, report, statistics). **Two verses recited one after the other are recognised**, and **a verse said inside a longer sentence is cut out** of it: the verse stays as recorded and the words around it are dubbed (the cut times are an estimate, so those lines are marked `?`). A recognition that is weak is always marked `?`, and the check can no longer hang: a very long passage, a recited loop and a pass over thousands of lines all have time limits.

**New in 1.5.5:** **Quranic verses are kept, not dubbed.** The tool now carries the text of the Quran (Tanzil Project, used unmodified) and recognises a recited verse in the transcription by its words — a wrong letter, a missing mark or a dropped word does not hide it. A recognised passage becomes a line tagged **QR** in the review file with its exact text (since 1.6.0 only the spoken words, and no number), is left in the original voice, and everything around it is dubbed. **Three questions start the tool** (asked once, each can be skipped): which language is spoken, which language you want, and whether anything is to be left as recorded — a language, or the **Quranic verses**. They are also the first three entries of **Settings**, which is now **one open list**: every entry stands under a text heading that says what it belongs to (Languages · Online services · Voice and dubbing style · Transcription · Lip-sync · The tool), most-changed first, and nothing is hidden behind a group button.

**New in 1.5.4:** **the variables are encrypted.** API keys and every text value you type or paste in Settings (voice ids, folders, addresses, vocabulary) are stored encrypted (AES-256-GCM); on Windows the key that opens them is protected by your Windows account, so the values cannot be read from the files and a copy of the folder is of no use to anyone else. They live outside the tool's folder, so **updating the tool or unpacking a newer version over it never touches your keys**, and a key you saved with an older version is moved over by itself the first time. In **Do everything automatically** the tool now prints a **map of the steps** — short names, a 🔑 beside every step that goes to an online service — and asks the last confirmation right under it.

**New in 1.5.3:** the target language is chosen in one menu: the **free local** languages first (no key) and then every language an **API voice** can speak, each marked 🔑 — pick the language, then the model, then give the key, and the tool asks the service which languages that model really speaks. **Arabic** is a target now, and so is any other language an API voice speaks (about a hundred; only Urdu has been tried end to end). **Text to voice** speaks any text with no video and no transcription (translated first if you want). Every step can be started first: a step that finds nothing ready offers to do what is missing. Finished dubs and voices now appear **in the page, with a player, right where they are made** (the Results button is gone), with the file's path, a **Show in folder** button, Copy path and Download; after every answer a **Working — …** line shows that the tool is busy.

**New in 1.5.2:** the web page has a **▶ Results** button — play the finished dubs and the original, and put two of them side by side (play together, hear one at a time). **Settings → Update the tool** looks at the newest release on GitHub, shows what would change, and — after you agree — downloads only the files that changed; every replaced file is first moved to `_backup/`, a file you edited by hand is kept (the new copy is saved next to it as `….new`), nothing is deleted, and your settings, keys, jobs and results are never touched. Assistants that support **MCP** (Claude Desktop, Claude Code) can use the tool directly through `node bin/dub-cli.js --mcp` (`Awasil Dub (MCP setup).bat` copies the line to paste into their settings). The local Fish voice download now shows its progress in the page too.

**Use by an AI assistant (1.5.1):** an assistant that can read and write files in this folder (a filesystem connector, or a coding agent) can run the whole tool. The person double-clicks **`Awasil Dub (agent).bat`** once; the assistant then writes one task into `agent/task.json` (`check`, `dub`, `get-settings`, `set-settings`, `set-key`, `list-jobs`, `version-check`, or `menu` for everything else), reads `agent/state.json` for progress, the open question and the result, and answers questions with `agent/answer.json`. **`AGENT.md`** explains every file and field to the assistant. The one thing it can never do is destroy the tool: that is refused as a task and blocked in the menu.

**What 1.3.0 changes in daily use:**
- **Nothing is ever replaced or deleted.** A new video, dub, draft or lip-sync clip whose name is taken gets ` (2)`, ` (3)` …; exporting the clips again keeps the earlier results aside; the lip-sync put-back is automatic (no question).
- **Lip-sync works in two stages.** Stage 1 (the slow network) saves the face crops; stage 2 puts them back, with or without the enhancement. Changing only the enhancement, or running the same settings again, reuses what is already made (cache under `lipsync/_cache/`, never deleted). Same settings → the same result is expected, so “again” asks first; changed settings → a new version is made at once and saved as the next ` (n)`.
- **An interrupted transcription continues by itself** when the same file is started again (finished chunks are kept; nothing they depend on may have changed).
- **Settings are sorted by topic** (since 1.5.5 as one open list with headings: Languages · Online services · Voice and dubbing style · Transcription · Lip-sync · The tool); the destroy option is red and sits at the end.
- **Friendly error hints** (what is wrong / what to do) under known errors; **Settings → *Check everything*** (live checks of the services, the models and the disk) and **Update the tool** (asks GitHub only when chosen; updates only after you agree, and only the changed files).
- **News dubbing style** (Settings → *Dubbing style*): the original sound is pushed almost to silence (about 28 LU below the Urdu) while the Urdu speaks, then returns; same broadcast loudness as the National Geographic style. The depth is `newsBackgroundLu`.

**Clearer screens (1.2.3):** every download, install or processing operation ends with ONE summary line — ✔ it went as planned, ⚠ something needs you — saying what happened and what to do next; the machine's lines are shown once, at the start; the menus are numbered once; fewer repeated questions. Wav2Lip works again with newer ffmpeg builds.

**Smoother dubbing (1.2.2):** English stretches separated by 0.5 s or less (with nothing kept between them) are dubbed as ONE line — one translation, one voice take — so the speech does not sound chopped; and when a sentence is too long, the pauses the voice makes at commas and full stops are shortened (never below 0.18 s) before the voice is sped up. Both are in Settings → Fitting.

**Hardware at start:** after the start time the tool prints three lines, each in its own colour: processor, memory and graphics card.

**Sharper lip-sync (optional):** Wav2Lip's face can be redrawn with GFPGAN (Settings → *Wav2Lip face enhancement*: **off (default)** · standard · high · maximum). It is **off by default and not recommended for human faces**: it tends to make skin look waxy, and Wav2Lip's own soft mouth edge looks better — much sharper, but seconds per frame on a processor; switch it off there if you need speed. The default is the second-highest strength because the highest throws the original face away completely, which is where GFPGAN can change the person's look and make the skin waxy. On a computer with an NVIDIA card of 8 GB or more, the lip-sync menu also lists **LatentSync** (256×256 or 512×512 mouth instead of 96×96); on any other computer that option is not shown.

**Pinned upstream versions:** Wav2Lip, Seed-VC and LatentSync are downloaded at a pinned commit (settings `wav2lipCommit` / `seedVcCommit` / `latentSyncCommit`, empty = the pinned one). To depend on your own copy, fork them and set `wav2lipRepo` / `seedVcRepo` / `latentSyncRepo`.

## The job folder
Everything lives in `Jobs/<date>_<name>/`; each step can be run on a different day.
```
review.txt  translation_request*.txt  translation_ur.txt   ← you read / edit / paste
tts/                                                         ← you work in it (Urdu audio files; tts/_vc = the copied voice, to compare)
output/                                                      ← what you take away
operations/                                                  ← the tool's own files — do not open (job.json, work/, lipsync/ …)
```
`lipsync/` is inside `operations/`; `tts/` stays outside because you put audio files there and listen to `tts/_vc`. Folders made by an older version are tidied automatically (files are moved, never deleted).
**You may rename the job folder by hand** — the folder name IS the job's name: the tool follows it, corrects `job.json` and shows the new name everywhere. Each job in the lists shows what was done to it, e.g. `Dubbed · voice copied (MeanVC2) · National Geographic style · lip-sync`. Data contracts: [SCHEMA.md](SCHEMA.md).

## STEP 3 in detail — one stop, then the tool works alone
After the Urdu text and audio exist, the tool asks **everything at once** and then needs nobody:
1. make the Urdu sound like the speaker? (engine · whose voice · convert everything without stopping, or stop after ONE sentence so you can listen first)
2. the result: **video** or **audio only** (asked only when the source has a picture)
3. may the picture be slowed down where the Urdu still does not fit? (video result only)
4. dubbing style: **Standard** or **National Geographic**
5. a short **PREVIEW** first (about 30 s, `output/preview.mp3`, and `preview.mp4` for a video result)? "Yes" makes the tool stop **once** after it and ask whether to go on; the voice copies already made are reused by the whole run, nothing is done twice

With an API route, the key, the voice/region, the price and "Go?" are checked inside this same stop. **There is no shutdown option:** the computer must simply stay ON and awake (no sleep or automatic shutdown in the system's power settings) until the step says it is finished.

**Resume:** stop the run (or answer "no" after the preview) and run step 3 again: everything already made is reused — the Urdu audio in `tts/`, the copied voices in `tts/_vc` — and the audio-source question is not asked again (covered by a smoke test).

The audio-source menu (before the stop) is: **Run the free LOCAL model for me** first (the "pip install …" phrase is shown only while it is not installed — the tool checks) · generate with an API (ElevenLabs / Fish Audio / Azure, the three models) · big blocks · one file per piece · check again.

### How the audio is built
The video's own audio is the timeline. Only the English stretches are muted and filled with Urdu; every other sample is copied unchanged. The Urdu is made as loud as the Arabic that stays (EBU R128); **after a voice copy every sentence is measured again** and brought to that level automatically.
Fitting an Urdu sentence into the room of its English one is **balanced — the three levers are used together and a little each**: **speed-up** (cap ×1.5, pitch kept), **borrowed silence** (up to half of the silence before the sentence; the one after it as a last resort) and the **slowed picture** (never below ×0.85; video result and your consent only). They are never pushed to their limit one after another, because over-using one is audible or visible. A sentence that needs help gets the *smallest effort* `e` (0 … 1, steps of 0.1) that makes it fit: speed ×(1 + e·0.5) and `e` × half of the silence are used **together**; the picture is the third lever and **joins only when the easy two are already at 40 %** (then ×(1 − p·0.15), p = (e − 0.4)/0.6). Examples with the defaults: a sentence that needs ×1.30 by speed alone gets ≈ ×1.15 and 20 % of its silence; a harder one e = 0.6 → ×1.30 speed · 60 % silence · picture ×0.95. **Only a hopeless sentence (the worst case) reaches e = 1** — every lever at its limit — and if even that is not enough its ending is **cut** and reported. A sentence that fits as it is stays untouched. The report says how many sentences needed how much help.

**The dub is never longer than the original** (audio-only results included: a clip that would run past the end is faded out there). The kept speech is never moved or covered.
**Short lines:** a line spoken in under ~1.5 s cannot hold a whole Urdu sentence (it would need ×4–5). The AI request marks such lines `(SHORT 0.4 s)` and the AI may merge them with a neighbour (`[L003] <whole sentence>` then `[L004] =`); the tool checks the merge (neighbours only, one of them short, silence ≤ 1 s) and the timeline gets one event over the whole group.
**Natural pauses:** 0.3 s between Urdu sentences · 0.45 s before the Arabic recitation (floor 0.15 s) · 0.3 s after it (Settings → Pauses). The timing report counts the stretches that ended closer than asked.
**National Geographic style:** the original stays **faintly** under the Urdu (12 LU quieter, not muted) and the whole mix is brought to broadcast loudness **−24 LUFS, true peak ≤ −2 dBTP**. **Honest note:** National Geographic's own dubbing document is not public — I did not find it. The numbers are the public broadcast values plus research on voice-over; they are editable (Settings → Dubbing style and fitting). If your channel gives you its delivery spec, put its numbers there.
**Files in `output/`:** `dub_ur_<source>[_<voice copy>]_<style>[_slowed].mp3` · `.mp4` (video result) · `timing_report.txt` · `<same name>_lipsync.mp4` (step 4). **The name says what was done** — source of the Urdu voice (`local` · `api` · `blocks` · `own`), voice copy (`seedvc` · `meanvc2`), style (`std` · `natgeo`), `slowed` if the picture was slowed — e.g. `dub_ur_local_seedvc_natgeo_slowed.mp4`. Different choices make different files (none overwrites another); the same choices replace their own earlier file. Step 4 lists them all. There is **no `test_dub.mp3` any more** (it was a second full render that could overlap the Arabic and nobody listens to it in an unattended run); one left by an older version is removed when step 3 finishes successfully.

## STEP 4 — Video editing
Opened from main menu → Video editing. **Lip-sync is the first entry of its menu** (it makes a new video, `<dub name>_lipsync.mp4` — **lip-sync first, captions last**). Adding captions takes two screens, in **English only**.
| Screen | What happens |
|---|---|
| 1 · Choose the video | one of the videos steps 1–3 made (the newest is already selected) or any file. Only a video the tool did not dub is asked for its spoken language |
| 2 · Check and start | a short summary (text, look, save folder), then **Start** (already selected) · **Preview** one picture · **Text**: correct, translate with AI (Claude · DeepSeek · local Ollama — **the same keys as step 2**), import an SRT, mark Quran verses, listen again · **Look**: style, font, tall or as the video, advanced font settings · **Short clips** (asks only how many) |

* **Captions for a video this tool dubbed use the tool's OWN translated text and the timing it really used** (`plan_fit.json`) — no second transcription (**Text → Listen to the video** transcribes it instead, which also hears the kept Arabic). A transcript is cached per video + language + model.
* **Nothing is asked at export.** Files go to `Captions/`; a taken name gets a number, so nothing is written over. Quality, the `.srt` file, the folder and the short-clip length and shape are in this step's Settings.
* **All look settings live in the font entry.** The default entries (system font, *Amiri Bold + Amiri Quran*, every file in `fonts/`) are **locked**; to customise, add a new font under a new name. Themes (`themes/*.json`) are only *starting colours*.
* Amiri fonts ship in `fonts/` with their licences (SIL OFL 1.1 — keep the two `OFL-*.txt` files). **Safe area:** no caption ink inside 20 % of the left, right and bottom edges.
* Results go to **`Captions/`**; internals in **`Captions/operations/`**. The AI keys are kept encrypted and shared by all the steps, not in `settings.json`.
* Urdu transcription is the weakest spot (Whisper large-v2 ≈ 22.6 % word error on clean speech): read part 2 carefully, or import an SRT.

## Which languages
Settings has two source-language options. **Language to translate and dub** (default English) and **Language to ignore** (default Arabic — kept exactly as recorded; **off** = dub the whole recording). The target is always Urdu. The dubbing list has the **18 languages** Whisper transcribes at **≤ 10 % error** on clean read speech. **Arabic is added to it as an exception (1.6.0)**: lectures are given in Arabic and the Quranic recitation in them is kept in the original voice; its error is above the limit, so the list says so and the transcript should be checked carefully in step 2. **Every language is shown with its transcription success rate** (100 − WER; CER for Japanese/Chinese/Thai), e.g. `Spanish — 97.0% transcribed correctly — excellent`.
**The principle for the ignored language is the script:** a language whose letters are easy to tell apart from the dubbed language's letters can be ignored even above 10 % error (Arabic, Chinese, Korean, Hindi, Hebrew, Greek, Thai, Tamil, Bulgarian, Macedonian …), because it is never translated and the letters themselves tell the two apart — which makes the automatic hiding (`…` in `review.txt`) and the automatic split of lines that mix the two easy and reliable. A language written in the **same** letters as the dubbed one (English + French) can only be ignored if it is itself ≤ 10 %, and mixed lines are then not split automatically (you split them by hand in step 2). Urdu, the target, can never be the ignored language. The split works for any two scripts (Latin, Arabic, Cyrillic, Han, Hangul, Devanagari, Greek, Hebrew, Thai …); Chinese/Japanese written without spaces are split less precisely.

## Voice copy — two engines (optional, local)
Step 3 asks once whether the Urdu should sound like the speaker. Two engines, both local and **neither bundled** (Settings → Voice-copy engine):
| Engine | Size | Needs | Note |
|---|---|---|---|
| **Seed-VC** (default) | ≈ 5.6 GB (estimate) | its own Python environment (3.10–3.12), an NVIDIA card recommended | GPL-3.0 as listed by a mirror; repository archived; installs without `resemblyzer` (Windows build error) |
| **MeanVC2** | ≈ 0.4 GB (estimate; the install question shows the servers' real sizes) | nothing else; runs on the processor through `audio.cpp` (Apache-2.0) | small and made to be fast. **Not tested here on real Urdu or on Windows** — listen to the trial sentence |

Everything it copies goes to `tts/_vc/`; the originals in `tts/` are never touched. A saved voice (`voices/<name>/`, a 15–25 s recording on your computer only) can be reused. Use only voices you have the right to use. RVC is deliberately **not** offered (it needs per-voice training on a GPU — not suited to a tool that must work from one short sample on a machine without an NVIDIA card).
**Settings → Downloads and disk space** lists everything the tool downloaded or installed with its size (measured when installed, estimated otherwise; totals in gray) and, for each installed item, a **yellow, copyable removal command**. The tool deletes nothing by itself, except through the explicit "Destroy the tool completely" button in Settings.

## Optional: automatic lip-sync (STEP 4 → Lip-sync, HeyGen · Sync Labs)
Only the Urdu stretches are sent (never Arabic, never pauses). Key → models → price estimate → **a warning that faces and the dubbed audio leave your computer and your consent (default: No)** → **ONE clip first** → the rest → put back into the video. Nothing is sent twice if you stop and run again. ElevenLabs has no public route for lip-syncing an existing video (the tool prints the manual steps). HeyGen has no price endpoint — the number shown is a rough estimate. Keys: `HEYGEN_API_KEY` / `SYNC_API_KEY` or the shared key file. **Never paste a key into a chat; if you did, revoke it.** Not yet tried against the real services.

## Optional automation (Settings → API)
Off by default; the manual route always works. **Translation:** Claude, DeepSeek, Kimi, local Ollama. **Urdu voice:** ElevenLabs (Eleven v3), Fish Audio, Azure Speech (ur-PK) — sentence by sentence; **one voice for every sentence** (`tts/_voice.json` stops a later run with other settings from mixing voices). **OpenAI/ChatGPT is deliberately unsupported.** The text you send goes to the provider you choose; the tool shows the character count and offers one piece first.

## Recommended computer (estimates)
Also printed at the start of the tool, at the end of every report (step 3, step 4, `timing_report.txt`) and in Settings → *Recommended computer*. **All figures are estimates** — published CPU speeds of the speech-recognition model disagree (0.5×–2.5× the audio length). Without a graphics card:
| Level | Processor | Memory | Free disk |
|---|---|---|---|
| minimum | 4 cores | 8 GB | 15 GB |
| **recommended** | 8 cores | 16 GB | 30 GB |
| comfortable | 12 cores | 32 GB | 60 GB + an NVIDIA card with 8 GB (makes transcription ≈ 10–15× and Seed-VC practical; **measured on one CPU-only PC: Seed-VC on a CPU-only PC took about 12 hours for 10 minutes of speech**) |
A 10-minute video on the recommended computer takes roughly: step 1 text 10–40 min (large-v3) · step 3 local Urdu voice 1–5 min · fitting + mixing + video 2–8 min. The computer must stay on and awake the whole run.

## Limits (read these)
* Everything was tested with a fake transcription engine, synthetic audio and real FFmpeg **on Linux**. **Nothing was run on your Windows machine, on real hardware, or with the real MeanVC2 / Seed-VC / HeyGen / Sync Labs / provider servers.**
* National Geographic style: the official spec was not found (see above). Picture slow-down re-encodes the **whole** video (re-encoding only the stretches that need it was considered and NOT done: it risks a broken join).
* Download sizes not yet installed are estimates. Cleaning wind/noise for the analysis copy was checked on synthetic signals only.
* The API route may still ask for a key or a voice inside the run if they are missing (the single stop covers the questions of the tool, not a missing key).

## Next update (requested, NOT done in 1.0.0)
1. Works on **Linux and Hugging Face** (Spaces). 2. Ready to export as a **package independent of any runner** (a self-contained folder / installable package). 3. Ready to **upload to GitHub** (`.gitignore` is in place; a LICENSE and a CI workflow are included). Details in [DEVELOPMENT.md](DEVELOPMENT.md) → Roadmap.

## Checks
`npm test` runs the release guard (`scripts/check-release.mjs`: version = README title = newest CHANGELOG heading, docs present, every logic module has a test) and then **every** unit test file — it does not stop at the first failure and prints a summary at the end. `npm run smoke` runs **every** whole-menu-flow test the same way; `npm run test:all` runs both; `npm run check` runs the release guard alone.
Docs: [USER_GUIDE.md](USER_GUIDE.md) (Arabic) · [SCHEMA.md](SCHEMA.md) · [DEVELOPMENT.md](DEVELOPMENT.md) · [CHANGELOG.md](CHANGELOG.md) (Arabic, every version and the milestones).

## Credits
The text of the Quran used to recognise verses is the Tanzil Quran text (Uthmani, version 1.0.2) of the **Tanzil Project**, https://tanzil.net, licensed under Creative Commons Attribution 3.0. It is included **unmodified**, with its copyright block, in `src/data/quran-uthmani.txt`, and is only read, never changed. The copy was taken from a public GitHub mirror of the Tanzil file; compare it with the download at tanzil.net if you need the original.

## License
Source-available, **permission required**: use by you or by your own company/organization is free; selling it, offering it to others as a service, redistribution or derivative works need the copyright holder's written permission or agreement. The tool must **not** be used for anything that contradicts Islamic law (Sharia). See [`LICENSE`](LICENSE). Third-party programs and fonts keep their own licenses.

## Non-interactive mode (v1.1.0)

`awasil-dub --answers answers.json` answers every question from a file instead of the keyboard:
`[{"match":"PREVIEW","value":"no"},{"match":"style","value":"natgeo"}]` (or `{"answers":[…],"onMissing":"stop"}`).
`match` is a regular expression on the question text; each entry answers once unless `"repeat":true`.
Unmatched questions take the keyboard default; the main menu quits (`q`); key questions stop with a clear message.

**CI:** `.github/workflows/ci.yml` runs the tests on Linux (Node 18 and 20).

## Target language (v1.1.0)

The language the speech is dubbed INTO is a setting (Settings → *Language to dub INTO*): **Urdu** (default, the only one tested end to end), Persian, Russian, English and (1.5.3) Arabic with a free local voice, and — with an API voice — any language of the voice catalog (`src/pipeline/voiceCatalog.js`: about a hundred languages; **not tested yet**).
It changes the translation prompt (script, punctuation, numbers, Arabic terms), the checks on the AI's reply (spaces between words, Latin letters), the default edge-tts/Azure voice, the local MMS model (`targets.js`), the language used to listen to the finished speech, and the file names (`dub_fa_…`).
The translation file keeps the name `translation_ur.txt` whatever the target. A job remembers its target; if Settings change, step 3 stops and says so.
Captions (separate tool, any language): Chinese/Japanese text is split into short lines without spaces. The default Amiri font does not cover Chinese (and may not cover Cyrillic): put a suitable font (e.g. Noto Sans / Noto Sans CJK) into `fonts/` and choose it in the captions tool.

## Dubbing style, gaps and tone (v1.1.0)
- **National Geographic style** follows UN-style voice-over practice: the original is heard at full level for a moment (up to 0.8 s, at most a quarter of the sentence), then the Urdu starts and the original is ducked (15 LU below, 0.3 s fade). The lead-in is the first thing given up when a sentence needs room. Numbers are settings.
- **No silent mouth movement:** a sentence shorter than the English it replaces is slowed a little (to ×0.88 at most). Setting `fillShort: false` turns it off.
- **Tone and room matching:** automatic for a local or own voice; asked for an API voice ("Match tone and room?"). (1) Tone: equalisation only, ±6 dB, loudness unchanged. (2) Room tone: a real quiet stretch of the original is looped under the muted English spans (standard style only), so the background does not drop to digital silence. (3) Reverb: the room's RT60 is estimated from how the original decays after speech stops (needs ≥ 3 pauses) and a few short echoes are added to the dubbed voice, which itself is left as it is. All three are approximations, not a copy of the microphone or the room; noise inside the original speech is not reproduced. Settings `toneMatch`, `toneMatchApi`, `roomMatch`, `noiseMatch` (set to `false` to turn off).
- **ElevenLabs:** the voice is chosen from your account's voices, cloned from a sample, typed as an id, or the stock one is kept (asked once). Not yet tried against the real service.
- **Wav2Lip (free lip-sync, automatic):** choose it in the lip-sync menu and the tool does everything: `git clone`, its own Python environment (3.10–3.12; installs 3.10 with winget if none), the packages (CPU-only PyTorch unless an NVIDIA card exists), the two weight files from public mirrors **accepted only if their SHA-256 matches**, then runs it clip by clip (first clip first, with a time estimate), skips finished clips, reports clips with no face, and offers to put the results back. Nothing is uploaded. Not tested against the real Wav2Lip or the real downloads; speed on a CPU is unmeasured; licence limits commercial use.
- **Numbered menus:** every option starts with its number so you can see how many there are; the arrow replaces the number of the option it points at, and typing a number jumps to it.
- **Models live in a per-user folder** (Windows `%LOCALAPPDATA%\AwasilDubCLI\models`, override with `AWASIL_MODELS_DIR`), not inside the tool's folder; an older install under `models/` keeps working. Wav2Lip is its own lip-sync entry ("on this computer, free"), not an API service.
- **Settings → "Destroy the tool completely":** lists everything it would erase (downloads, per-user data, saved keys, jobs, voices, then the tool's own folder) with sizes; needs the word `DELETE` and a final yes; anything else cancels. It only touches the tool's known places and refuses broad paths. Not run on a real machine yet.
- **Fish Audio:** pick one of your voices, search the public library, clone a voice from a sample (private, on your Fish account), or type an id. Not yet tried against the real service.
- **Fewer questions:** every question now starts with a short, self-explaining phrase (the first words say what is asked); 
   voice-copy checking (`voiceCheck`) and picture slow-down (`videoSlow`) are settings, saving a voice is offered at the end.
