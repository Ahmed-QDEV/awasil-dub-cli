# Awasil Dub CLI — User Guide (v1.6.2)

A local tool that **replaces the speech of one language (English by default, set in Settings; 18 languages) in a video (or an audio file) with Urdu speech (tested so far only on English, Arabic and Urdu), and keeps everything else as it is**: the Arabic, "Assalamu alaikum", the silences, the music, and any other sound.

## How the sound is assembled (the most important principle)
The original video's audio is the timeline, and nothing in it moves:
- **Only the English passages** are muted and the Urdu is put in their place.
- **Arabic, the original Urdu, "Assalamu alaikum", silences and any other sound** are copied sample by sample as they are (verified by test to be byte-for-byte identical).
- The output is exactly as long as the original, so it stays in sync with the picture.
- An Urdu passage starts where the English one started, and may use **the silence that follows it**. If that is not enough, the following order applies (**new in 1.0.0**; each step only if the one before did not suffice): **① speed-up** by only as much as needed, up to `tempoCap` (×1.5, pitch preserved) → **② slowing the picture** around the sentence down to ×0.85 at most (for the "video" output only, with your approval in the first question; the video is re-encoded) → **③ borrowing silence**: up to half of the shorter neighbouring silence (before/after), and if that is not enough, up to half of the other side → **④ finally, cutting** the end and naming it in the report so you can shorten its translation. Urdu **never** enters speech that is kept. **The resulting audio is never longer than the original** (even when the output is audio only).
- **Logical silence between sentences (new in 0.15.0):** Settings → "Pauses" holds four numbers: **0.3 s between two Urdu sentences** · **0.45 s before the Arabic verse** (the Urdu is sped up as much as needed to leave this silence, within the speed-up limit; if the limit is reached the silence may get shorter but **never below 0.15 s**) · **0.3 s after the verse** (the Urdu starts slightly late and borrows from the time that follows it). Before 0.15.0 the gap was only 0.12 s, so the Urdu ended and the verse started immediately. The timing report counts the passages that ended closer than you asked (`tight`).
- **After the voice copy (Seed-VC or MeanVC2) the level of every sentence is measured again and adjusted automatically** to the level of the other sentences (new in 1.0.0), without any question.
- **Dubbing style (new in 1.0.0):** "Standard" (the English is muted so only the Urdu is heard) or **"National Geographic"**: the original sound stays **quiet** under the Urdu (12 LU below it, not muted), and then the whole output is set to the broadcast loudness **−24 LUFS** with a true peak **≤ −2 dBTP**. **Plainly:** National Geographic's official dubbing document is not published and I could not find it; these numbers are general broadcast values and research on sound over sound, and they can be changed (Settings → Dubbing style and fitting). If your channel gives you its specification, put its numbers there.
- **Hardware at start (new in 1.2.1):** under the start time the tool prints three lines, each in its own colour: processor (model, logical cores), memory (GB) and graphics card (name and video memory for NVIDIA).
- **The clock:** the tool prints its own start time once, when it starts. Every processing or download operation ends with ONE line that holds its start time, end time and duration, beginning with a clock icon: `🕐 Voice copy — started 14:05:09 · ended 14:08:21 (took 3m 12s)`. Nothing is printed when an operation starts. An operation that fails ends with the same line, saying "stopped by an error".
- **The loudness of the Urdu matches the loudness of the Arabic that is left** (EBU R128 measurement), so the sound does not jump at each transition. If no Arabic is left in the video, the reference is the English that was replaced.
- Known limit: background sound **under** the English speech (music, for example) is muted with it, because separating it from the speech is not possible.

## Setup (once)
1. Node.js 18+ and FFmpeg (`ffmpeg -version` must work).
2. The transcription engine: `pip install -U whisper-ctranslate2`
3. Inside the tool's folder: `npm install` and then `npm start`

## The stages
| Menu | What it does |
|---|---|
| **1** | You choose a **video or an audio file** (1.0.0) and answer **one question**: "Should the recording be cleaned of wind or noise before the words are extracted?" (the default is **no**, and your last answer becomes the next default; cleaning is applied to the **analysis copy only**, and your original sound never changes). Then the tool measures the recording's noise to set the silence threshold on it, cuts the sound at the silences, detects the language of every passage and transcribes it in its own language, **and automatically splits** the lines that mix English with Arabic and "Assalamu alaikum" (into its two halves). The output is `Jobs/<name>/review.txt`. While it works, the **estimated remaining time** appears with a loading icon |
| **2** | You edit `review.txt`. The tool also shows **the sounds that no line covers** (they may be English words it missed). It checks the file when you press Enter. **Then it builds the request by itself without asking**: `translation_request.txt` (a numbered line for every English passage, Arabic as a context marker between the lines, **and the very short lines marked `SHORT` so the AI can merge them**) and creates `translation_ur.txt`, which contains the two words `past here` for you to paste the reply over. It can also translate for you through an API |
| **3** | The Urdu audio: **first** you choose the source (**"Run the free LOCAL model for me" is the first**, then the API with the three models, then big blocks, then one file per passage). **Then one stop at the start of the stage in which all the questions are answered together** (voice copy · output video or audio · slowing the picture · dubbing style · short preview yes/no), and then the tool works alone until `dub_ur_….mp3` (and a video if you chose it) |
| **4** | **Video editing**: the first option in its menu is **Lip-sync** (optional, and done **before** the captions), then the complete caption tool (video → transcription → translation and review → caption look → export). The details are in the "Stage 4" section below |

> **Name change in 0.15.0:** menu **4** used to be lip-sync; it became **Video editing**, and lip-sync became an option inside it (part 4 → export). Stage 3 is the one that outputs the dubbed video.

> **Numbering change in 0.9.0:** "building the translation request" used to be a separate option (3), so the audio was 4 and lip-sync 5. The building now happens at the end of stage 2, so the audio is **3** and lip-sync **4**.

**Remaining time and the icon:** it looks like `⠹ pass 2/3 · 41% · ≈ 12 min left`. The numbers are estimates: they are computed from the finished transcription files and the model's speed in this run, so no number appears before 3% or 20 seconds (it says "estimating …"), and if the next pass has a model whose speed has not been measured yet, the number is written with "≥". The measured speed is kept in `settings.json` (`speedHints`) for a first estimate next time. If the Braille shape does not show in your terminal, set `spinner` to `ascii` in `settings.json` or the environment variable `DUB_SPINNER=ascii`. Outside an interactive terminal there is no animation.

**The models:** the default is **large-v3** for everything (the text, language detection, listening to the blocks), and the other option is **medium** (faster). **Models smaller than medium were removed** (1.0.0) because they make many mistakes; if an old `settings.json` held a smaller model, it became `medium` once. Language detection runs on every passage, so it is the slowest; choose `medium` for it in Settings to save time. The first use downloads the model (several gigabytes). What you chose stays.

## The review file (stage 2)
```
[00:05.120 - 00:09.800] EN  | Welcome to this lesson on tajweed.
[00:10.300 - 00:12.050] AR? | الحمد لله
```
- `EN` English: **this part of the original sound is replaced by Urdu** (the line's timing = what is muted).
- `AR` Arabic and `UR` original Urdu: **they stay as they are** and are not touched. **The text of the ignored language never appears (1.0.0): all its letters become `…`** (Arabic, or any other language you choose in its place in Settings, by its script: Chinese, Korean, Hindi, Russian, Thai) in all lines, even those marked `?`, and anything of it that you type or paste later becomes `…` as well. Listening to the passage is enough to know it.
- `QR` (1.5.5) **Quranic recitation**: kept exactly as recorded, like `AR`, but its text is **shown** — the exact text of the Quran for **the words that are spoken** (never the whole verse, and no verse number, since 1.6.0). If it is wrong, change the tag to the tag of the dubbed language (it is dubbed) or fix the times. See "Quranic verses" below.
- `?` after the language: the tool is not sure; check the line and then delete the mark. The mark stays if the file is rewritten.
- **Set the timing of the EN lines on the speech alone**; what is outside them, silences and background, is not touched. To split a line, copy it and give each copy its timing.

### "Assalamu alaikum" stays in its original voice
Whisper writes it in Latin letters inside an English line ("…in this video. Assalamu alaikum wa rahmatullahi wa barakatuh."), so it used to be translated and replaced. Now the tool recognises it in its forms (Assalamu alaikum, As-salamu alaykum, Assalamualaikum, wa rahmatullahi wa barakatuh, wa alaikum assalam…) and separates it from the line **as a kept Arabic passage**; if the whole line is a greeting it is marked Arabic. The reply greeting "wa alaikum assalam" is handled the same way. To add other phrases that are kept in their own voice (such as Subhanallah): Settings → "Extra phrases to keep". **(1.0.0)** And if Whisper puts **the second half** of the greeting on a line of its own ("wa rahmatullahi wa barakatuh" or "wa barakatuh"), it also stays Arabic in its original voice.

### Lines that mix English and Arabic without a pause
Whisper writes Arabic words in Arabic letters and English in Latin letters, so the text itself shows which is which. The tool (automatically in stage 1, and in stage 2 for old files):
- **splits the line from its text** according to the letters of the words, **with no new listening** and no transcription engine.
- **estimates the point of change** with the speaking rate of **this same speaker**: it measures it from the clean lines of your file in letters per second **of actual speech time without the pauses and breaths**, and then **snaps it to the nearest real pause** in the original sound. If no pause is near, it uses the estimate leaning slightly toward the English so the start of the recitation is not cut.
- The resulting lines are marked `?` with the degree of certainty written beside them ("at a pause" or "estimate ±N s"): **this is an estimate, so listen** and adjust its timing if needed. A copy of your file is kept before any change (`work/review.before_autofix.txt`).

### English words that may be missed
If an English word remains in the output, the reason is usually that it **fell in no line**:
1. **The silence threshold became automatic** (from the recording's noise and the speaker's speech level), so a faint word at the end of a sentence is no longer counted as silence. It can be fixed by hand in Settings.
2. Very short words ("So", "Well") are no longer dropped as if they were clicks.
3. **A safety net in stage 2:** the tool shows every sound that no line covers, with its time, and asks you: do you want to add it as `EN? | ???` lines in which you write the word (or delete the line if it was noise); and the tool does not accept `???` when you finish.
- **The vocabulary hint** (Settings): Islamic words given to Whisper in English transcription only, to correct mistakes such as ayah → "eye/air/A".

## The AI's reply (stage 2 → 3)
A line for every English passage in the form `[L001] the Urdu text`. The Arabic passages appear in the request between the lines like this `>>> ARABIC RECITATION`, so the translator knows what is heard between two lines and their translation comes out connected, without translating or writing the Arabic.

**Joining close lines (new in 1.2.2).** When the speaker goes on after a breath, the English was cut into several little pieces and each was dubbed on its own, which sounds chopped (a new intonation and a dead gap at every cut). Now, when the request is built, pieces that follow each other with **at most 0.5 s** of silence between them (and no Arabic in between) become **one line**: the AI translates them together and the voice reads them in one take, making its own pauses at the commas and full stops. A line has at most 4 pieces / 12 seconds. Change or switch it off in Settings → Fitting → "Join stretches closer than …". It applies when the request is built (step 2); a video prepared earlier keeps its lines until you run step 2 again. The tool tells you how many lines were joined.

**Pauses before speed (new in 1.2.2).** When an Urdu sentence is longer than the time it has, the tool first shortens the pauses the voice made inside it (at commas and full stops), never below 0.18 s, and only then speeds the voice up for what is still missing. A shorter pause is not noticed; a faster voice is. The step-3 report says how many sentences were fitted this way. Settings → Fitting → "Shorten the voice's own pauses …".

**Merging the short lines (1.0.0):** a phrase like "Well" sometimes comes on a line of its own, 0.4 s long, which cannot hold a whole Urdu sentence (it needed a speed-up of ×4 or ×5). So the request marks every line **1.5 s or shorter** with `(SHORT 0.4 s)` and lets the AI merge it with its neighbour **if the silence between them is ≤ 1 s**: it writes the whole Urdu sentence on the **first line** of the group, and only `=` on every merged line after it:
```
[L003] a complete Urdu sentence
[L004] =
```
The tool checks the merge (adjacent lines, one of them short, no more than 5 in a group) and otherwise tells you exactly what is wrong; then the group becomes one event on the timeline. The limits 1.5 s and 1 s are in Settings → Dubbing style and fitting.
- The prompt asks for **brief Urdu** that suits the English timing, because this is what reduces the speed-up.
- The reply file `translation_ur.txt` **exists from the end of stage 2** and holds `past here`: replace it with the reply, or paste the reply below it, which is also valid (the tool does not count it as a translation wherever it is). **The tool never writes over this file** (empty or full); and if you rebuild the request after editing the review and the number or text of the English lines changed, it warns you that the translation that exists may not match.
- If you run stage 3 and the file is not filled in yet, **one message** appears ("The translation file is not filled in yet …"), not a list of the missing lines.
- If there are several parts (`translation_request_part1.txt` …) paste **all the replies one after the other in this one file**.
- The tool tolerates the reply's formatting (markdown, `L001:` …) and tells you exactly which line is missing or empty.
- **Since 0.12.0** the prompt explicitly asks for: the reply **only once**, every `[L001]` on a **new first line** with no backslash or markdown, **and a space between every two words**, and it states the number of expected lines and the last tag. The tool itself understands the reply even if it comes on one line or with brackets `\[L002]` or with its first bracket lost; and if the reply comes **duplicated** it takes the copy with ordinary spaces and tells you. But if the words are **stuck together with no spaces** it rejects it and asks you to ask the AI to write it again.

## Where are my files? (since 0.12.0)
Inside `Jobs/<date>_<name>/`, only **what you read, edit, take or work in** stays at the top: `review.txt` (the review) · `translation_request.txt` (the request to the AI) · `translation_ur.txt` (its reply) · **`tts/`** (the Urdu audio files, and in it `tts/_vc` so you can compare the copied voice with the original — **it stayed outside on purpose** because you work with it) · `output/` (the final outputs).
Everything else is in the **`operations/`** folder: do not open it, edit it or delete from it (the internal transcription, the original audio, the timeline, the temporary files). Tampering with it can spoil the operation.
Folders created by an older version are **arranged automatically** the first time you choose a video: their internal files are moved to `operations/` without deleting anything and without replacing any file.

**`lipsync/` moved inside `operations/` (1.0.0)** — the tool prints its full path whenever you need it. **Folder names:** if you rename a folder inside `Jobs/` by hand, the tool **follows the new name**, corrects its record and shows it everywhere. In the job lists there is a mark of what was done, such as: `Dubbed · voice copied (MeanVC2) · National Geographic style · lip-sync`.

## The Urdu audio (stage 3)
**The audio-source menu (1.0.0), in this order:** ① **Run the free LOCAL model for me** — the free local model (the phrase "pip install …" disappears when the tool confirms that it is installed) ② generation by API: ElevenLabs / Fish Audio / Azure (the three models) ③ big blocks ④ a file per passage ⑤ "I made the files — check again" ⑥ back.

**1) Big blocks — the recommended manual method.** The Urdu passages are gathered into 3–7 blocks (about 2999 characters, because text-to-speech sites limit to about 3000): `tts/blocks/B01.txt` …, every passage in a paragraph ending with "۔". You make **one audio file for every block** with the same name (`B01.mp3`) with any site/app/script, and do not edit the text. Then "Split…": the tool listens to the file with Whisper (Urdu + word timing) and matches what it heard with **the translation text it has saved** to know where each passage ends, and cuts. `B01.cuts.txt` is written with a status **OK/CHECK** for each passage, and you edit the timing and choose "Re-cut…" if a cut was wrong.

**2) A file per passage** (`tts/u0001.txt` → `u0001.mp3`) with a site/app, or `make_audio.bat/.sh` (free edge-tts), or `make_audio_local.py` (a free local model: needs `pip install transformers torch scipy`).

**3) API — sentence by sentence and automatically.** You choose the provider and the tool generates each passage separately and then assembles. (Blocks are not used with the API.)

**The local model and the "No module named 'torch'" problem:** several copies of Python may exist on your computer; `pip` installs into one, and the `python` command alone may run another. The tool tries every copy (`py -3`, then `python`, then `python3`) and runs the script with the first copy that really has the libraries, and prints its path. To fix one particular copy: `setx DUB_PYTHON "C:\...\python.exe"` and then open a new terminal.

## Making the Urdu sound like the speaker (two optional local engines: Seed-VC or MeanVC2)
In the **one stop** at the start of stage 3 (1.0.0) you are asked: "Make the Urdu sound like the speaker?" — **yes / not now / never**, then whose voice it is for, then **how it is checked**: "convert all without stopping" (the default; you hear the result after it finishes in `tts/_vc/`, which allows leaving the computer to work alone until it is switched off) or "stop after one sentence so I can listen to it" (a question appears in the middle). If you chose yes:
1. **The reference sample:** the tool cuts 15–25 seconds from the cleanest English speech of the speaker (from 2–3 lines, away from the Arabic) into `work/voice_ref.wav` and prints its path. **Listen to it once**: it must be one clean voice with no music. The tool judges by the difference between the loudness of the speech and the loudness of its pauses and what surrounds it, and cannot detect quiet music at the level of the speech. If you do not like it, delete it or put your own file in the settings (Seed-VC).
2. **One sentence first, always:** the tool converts one sentence and prints its path and the path of the original so you can compare, and estimates the total time, then asks you to continue or keep the original voice.
3. The results are in `tts/_vc/` and the originals in `tts/` **are not touched**; so "not now" and "never" are always safe. The conversion resumes if it was interrupted, and what changed its source or sample is converted again (and the old one goes to `_stale`).
4. **Seed-VC is not part of the tool:** if it is not installed the tool offers to download it (`git clone` then `pip install`: **several gigabytes** by estimate, and an NVIDIA card is strongly recommended; on the processor it can be very slow, and the test sentence reveals that), or shows the commands for you to run yourself. The project is licensed GPL-3.0 according to a mirror of it, and its repository is archived. **(0.14.0)** The tool solves the Python problem automatically: Seed-VC does not work with Python 3.13 (it asks for PyTorch 2.4.0), so it builds **a separate environment** for it (`seed-vc-env`, next to the Seed-VC folder) from Python 3.10 (or 3.11/3.12) that it finds on your computer, and if it does not find one it asks you and installs Python 3.10 through `winget` (the official Windows tool) without touching your current Python. If it tells you it was installed and cannot find it, close PowerShell and open it again and repeat step 3.
5. **(0.15.0) Windows installation:** `pip` used to stop at the `webrtcvad` package with the message `Cannot open include file: 'io.h'` because it has no ready build for Windows, so it tries to build it and the Windows SDK package is missing. This package comes from `resemblyzer`, which only Seed-VC's **evaluation** script (`eval.py`) uses, not the conversion. So the tool installs from a copy of the list without `resemblyzer` (`requirements-awasil.txt`), and does not change the original project file.
6. **Use only voices you have the right to use.** And none of this disables the basic path: at any problem the original voice remains with a clear message.

### The two engines and their sizes (1.0.0) — Settings → Voice-copy engine
| The engine | Size | Needs | Notes |
|---|---|---|---|
| **Seed-VC** (the default) | ≈ 5.6 GB (estimate) | its own Python environment (3.10–3.12), and an NVIDIA card is recommended | The largest and usually the most accurate; very slow on the processor |
| **MeanVC2** | ≈ 0.4 GB (estimate; the install question shows the real size from the servers) | nothing extra: it runs on the **processor** through the `audio.cpp` program (Apache-2.0) | Small and designed for speed. **It was not tried here on real Urdu or on Windows** — listen to the test sentence |

**RVC was left out on purpose:** it needs training for every voice on a graphics card, and does not suit a tool that works from one short sample on a computer with no NVIDIA card.

**Settings → Downloads and disk space:** a list of everything the tool downloaded or installed with its size (**measured** if installed, **estimate** if not, and the totals in grey) and under every installed item a **removal command in yellow** that you copy into PowerShell. Only the explicit "Destroy the tool completely" button erases things by itself (see the last section).

### Saved voices (new in 0.13.0)
A voice cannot be saved "as text": Seed-VC needs a reference recording (15–25 seconds) every time, so saving the voice = saving this recording. After you accept the test sentence the tool offers to save the sample under a name you choose in the `voices/` folder on your computer only. In Settings → "Saved voices for Seed-VC": add a voice from a file, delete, or make a voice the **default**. If you have no private file and no default voice, stage 3 asks you whose voice it should be: this video's speaker or one of the saved voices. The tool does not replace a saved voice without your confirmation. Use only voices you have the right to use.

## Speech languages (0.13.0, and the principle was changed in 1.0.0)
Settings has two options: **the language to translate and dub** (the default English) and **the language to ignore** (the default Arabic, which stays as recorded; set it to **off** to dub the whole recording). The target language remains Urdu always. The dubbing list has **18 languages** that Whisper transcribes with an error of no more than **10%** on clean read speech (large-v2 numbers; the tool uses large-v3 and it was not measured here). **Beside each language is its transcription success rate** (100 − the error rate), for example: "Spanish — 97.0% transcribed correctly — excellent".
**The principle of the ignored language is the script (1.0.0):** any language **whose letters differ easily from the letters of the dubbing language** can be ignored even if its error is above 10% (Arabic, Chinese, Korean, Hindi, Hebrew, Greek, Thai …), because it is not translated at all and the letters themselves tell the two languages apart, so automatic hiding (`…` in `review.txt`) and automatic splitting of mixed lines are easy. A language with the same letters as the dubbing language (English + French) is ignored only if it is itself ≤ 10%, and then mixed lines are not split automatically (you split them by hand in stage 2). Urdu (the target) is never ignored. The splitting works for any two scripts (Latin, Arabic, Cyrillic, Chinese, Korean, Devanagari, Greek, Hebrew, Thai); Chinese/Japanese written without spaces are split less accurately. The review file's marks follow the two languages (such as ES and AR). The languages are chosen from the list and are not typed by their code.

## The one stop, the report and the final file (stage 3)
**The one stop (1.0.0):** after all the Urdu audio exists, **all the questions are asked together once**, and then nothing else is asked until the end, so you can leave, **as long as the computer stays on (no sleep or automatic shutdown from the power settings)** until the tool says the stage is finished. **There is no option to switch the computer off.**
1. Voice copy (the engine · whose voice · the check: all without stopping or one sentence first).
2. The output: **video** (the original video with the dubbed audio) or **audio only** (an mp3 file named after what was done, such as `dub_ur_local_std.mp3`) — not asked if the source has no picture.
3. If you chose video: should the scene be slowed where the Urdu does not fit, down to ×1.5 (no lower than ×0.85, and the video is re-encoded)?
4. The dubbing style: Standard or National Geographic.
5. A short **preview** first (about 30 seconds: `output/preview.mp3`, and `preview.mp4` for a video result)? If you choose "yes" the tool stops **once** after it to ask: continue the whole dubbing? The audio of the sentences whose voice was copied is reused, so nothing is done again. With the API path the key, the voice/region, the price and the "start?" question are checked inside this same stop.
Your last answers become the next defaults.

**The simple report:** at the end of stage 3 a report is printed on the screen (and at the end of `timing_report.txt`) with the files that were made, their sizes and lengths, the number of sentences (normal / sped up / borrowed silence / cut), the time taken **and a summary of the recommended computer**. The same at the end of every operation in stage 4 (caption export, lip-sync). The lip-sync file is `output/<dub name>_lipsync.mp4` and it is named in the report.

**Balancing three tools (1.0.0, adjusted 2026-12-07):** speeding up the audio (up to ×1.5), borrowing silence (up to half of it) and slowing the picture (no lower than ×0.85) **are used together and a little of each**, not one after another up to its limit, because overdoing any one of them is visible and annoying. A sentence that needs help takes the **smallest "effort"** e (from 0 to 1 in steps of 0.1) that makes it fit: a speed-up of ×(1 + e×0.5) is used together with e × half of the silence; and **the picture is the third tool and joins only when the two easy tools reach 40%**. Examples with the default settings: a sentence that needs ×1.30 by speed-up alone takes about ×1.15 with 20% of its silence; and a harder sentence (e = 0.6) takes ×1.30 and 60% of the silence and a picture of ×0.95. **Nothing reaches its maximum except in the worst cases** (e = 1); if that is not enough, the end of the sentence is cut and you are told. A sentence that fits as it is is not touched. The report says how many sentences needed how much help.

**Resuming:** if you stopped the run (or answered "no" after the preview) and then run stage 3 again, everything that was made is reused (the audio in `tts/` and the copied voices in `tts/_vc`) and the audio source is not asked again; there is a full test for this.

**The recommended computer (an estimate):** it appears at the start of the tool, in the reports, and in Settings → Recommended computer. The minimum: 4 cores, 8 GB of memory and 15 GB of disk; **the recommended: 8 cores, 16 GB and 30 GB without a graphics card**; the comfortable: 12 cores, 32 GB and 60 GB with an NVIDIA card of 8 GB memory (it speeds up the transcription about 10–15 times and makes Seed-VC practical). A 10-minute video on the recommended computer: the transcription (large-v3) about 10–40 minutes, the local Urdu audio 1–5 minutes, the adjusting, mixing and video 2–8 minutes. **A measured figure: the voice copy with Seed-VC on a computer without a graphics card took about 12 hours for 10 minutes** (so use it with an NVIDIA card or only for short clips). **All of these are estimates**, and the sources for processor speed disagree (0.5×–2.5× the length of the audio). **The computer must stay on during the whole run.**

**Dubbing file names (updated 1.0.0):** the name describes what was actually done: `dub_ur_<audio source>[_<voice copy>]_<style>[_slowed]`. The source: `local` the local model · `api` an API voice · `blocks` the blocks · `own` your files. Then `seedvc` or `meanvc2` if the speaker's voice was copied, then `std` (standard) or `natgeo`, then `slowed` if the picture was slowed. Example: `dub_ur_local_seedvc_natgeo_slowed.mp4`. **Different choices = different files; one does not erase the other.** And if you run again with the same choices the new copy replaces only its previous copy. Lip-sync adds `_lipsync` to the same dub name. Stage 4 shows all the existing files with their descriptions.

**The voice copy does not look frozen (updated 1.0.0):** the line is renewed every second: "Converting the voice: sentence 1/12 · 3 min on this one · 3 min in total — working, not frozen", so it does not look as if the tool hung on a slow computer.

**The detailed report:** `output/timing_report.txt` holds the ratio of the Urdu to the English, how many passages needed a speed-up or slow-down or borrowed silence, the tightest passages, and those that were cut. **The final file `dub_ur_….mp3` is always built without asking**, and what does not fit even after all the steps (their order is at the start of this guide) is printed with its numbers and times: **shorten its translation** (or let the AI merge the short lines) and run stage 3 again (only the sentences whose text changed are asked for again). **The final file never overlaps the Arabic and is never longer than the original.**

**The video:** the original picture **without re-encoding** with the dubbed audio (`output/dub_ur_….mp4` — its name describes what was done, see below), and if the container does not allow it or the picture was slowed in places it is re-encoded (libx264 at high quality) and you are told.

**The `test_dub.mp3` file is no longer built (1.0.0)** — it was a complete second assembly at normal speed that could overlap the Arabic, and nobody listens to it in a run that works alone, so it was a waste of time and space. If a file of it remains from an older version, the tool deletes it **when stage 3 completes successfully** (and only then, and it touches nothing else in `output/`). It was not moved or renamed into the outputs because it can overlap the Arabic, so it is not suitable as a complete output.

## Stage 4 — Video editing: captions on the video (new in 0.15.0)
**(1.0.0) The caption of a video that the tool dubbed is built from the tool's own Urdu text and from the timing it actually used (`plan_fit.json`) — with no second transcription by Whisper** (a time saving; say "no" if you want to transcribe again, which also hears the kept Arabic). And at the end of every export and every lip-sync operation a simple report is printed.
This is the complete **Awasil Captions** tool with all its rules (from its version 0.4.1), which became the fourth stage of the main menu. It burns a caption on the video — usually the dubbed video that stage 3 produced — in **4 parts**, with the same screens as the tool (menus with arrows, ✔ ⚠ ✖ lines, the waiting animation) **and in English only**. The first menu: add a caption to a video · this stage's settings · show the styles, themes and fonts · back to the main menu.

1. **Video & transcription.** The tool first shows the videos that stages 1–3 made (dubbed Urdu, or Urdu + lip-sync) so you choose without typing a path, or "Another video file" (drag the file into the terminal). Then the speech language: the list shows Whisper's measured error for each language, and starts on Urdu for the dubbed video. The transcription uses the same engine as stage 1 and the same Whisper model (from Settings in the main menu), and is kept temporarily so working on the same video again is instant. **A warning: Urdu is the weakest language here (an error of about 22.6% on clean speech in Whisper's table)**, so check the text in part 2 or import a ready SRT. (The tool does not yet use your ready Urdu text for the caption.)
2. **Translation & review.** Repeat as much as you want before continuing: AI translation (Claude · DeepSeek · local Ollama — **the same key that stage 2 uses**; it is asked for at first use and hidden when pasted) with an optional topic of the video · importing an SRT · editing a line by its number or editing all the text in a file and then Enter · search and replace · marking lines as verses (`[verse]` appears beside them and they are drawn with the Amiri Quran font and a line height of 1.8; putting ﴿ ﴾ around the verse is enough) · switching between the original text and the translation: **the text chosen when you continue is the one written on the video**. An incomplete translation is never applied.
3. **Caption look.** The **style** (full sentence / highlight / Pop / circle / capsule) and the **frame** (original / vertical) and the **font**, then a preview (`Captions/preview.png`). **All the look settings are inside the "font file"** (size, colours, frame, shadow, box, line height, position, number of words, verse font). The default fonts (shown `(locked)`) are locked and cannot be edited; **to customise anything** choose add a new font → a new name → the base font → starting colours (a theme) → edit what you want, and you can edit or delete it later. No part of the caption appears within **20%** of the left, right and bottom of the video whatever the settings. The two Amiri fonts are included in `fonts/` (OFL licence: keep the two `OFL-*.txt` files with them).
4. **Export.** A full video with the caption · short clips chosen by the AI (Shorts) · an SRT file optionally · **or "Lip-sync the dubbed video"** (see the lip-sync section below).

**Where are the files?** `Captions/` = what you take (`<name>_captioned.mp4`, the Shorts clips, the SRT files and `preview.png`). `Captions/operations/` = internal, do not open it. This stage's settings are in `settings.json` under `captionsTool`, while the **AI keys** are kept encrypted and shared (one key serves all the stages).

**The best order of work:** stage 3 (the dubbed video) → [optional] lip-sync → **then the caption on the last video**. Because lip-sync makes a new video (`<dub name>_lipsync.mp4`) that does not carry a caption made earlier; and after it, it appears in the list of part 1 for you to choose.

**Adding a theme (starting colours):** copy any file from `themes/`, change the `id` and the colours, and save it; it appears when adding a new font without changing any code (the format is in SCHEMA.md §12).

**Common problems:**
- *"The transcription engine is missing"*: `pip install -U whisper-ctranslate2` (stages 1–3 use the same engine).
- *I cannot find the option to edit size/shadow*: the chosen font is locked `(locked)`; add a new font from it and then edit that.
- *The font name is rejected*: it is already used (case-insensitively) or has no letters/numbers.
- *The translation failed*: it is retried automatically and then you are given the choice (retry / change the key / cancel). OpenAI keys are rejected on purpose.
- *The font does not change*: make sure it appeared in the font list and that the file is sound; variable fonts may not match.
- *Arabic appears cut up/reversed in the terminal*: it is only the terminal's display; the resulting video is sound.

## Lip-sync (the first option in the stage 4 menu — Video editing; optional)
Lip-sync services charge by the minute and redraw the mouth; Urdu alone needs that. In the main menu → Video editing choose the **first option "Lip-sync a dubbed video"** (1.0.0; it used to be hidden at the end of part 4 so you did not find it, and it is still available there too) and choose the finished dub from the job list, and then there are the options: **lip-sync on this computer, free (Wav2Lip)** · **send automatically to a service (API)** · **export for manual sending** · **put the clips back into the video**.

### Wav2Lip on this computer (free)
Wav2Lip is not an online service: the tool installs it on your computer and runs it, and nothing is uploaded (its code, a separate Python environment, its packages and its weights with a check of their fingerprint, then the clips are put back into the video). On a processor without a graphics card it is slow (the speed was not measured, so the first clip is the test). Its licence limits commercial use.
- **Picture quality (new in 1.2.0).** Settings → "Wav2Lip picture quality": **Standard** · **High** (the default) · **Maximum**. The original Wav2Lip program decodes the picture with OpenCV, writes the WHOLE picture through a lossy DIVX file, then encodes it again with default settings and without colour labels, and pastes the mouth area as a hard rectangle; this blurs the picture and can shift colours. The tool puts a small helper beside Wav2Lip's `inference.py` and changes a few exact lines in it (the original is kept as `inference.orig.py`): the picture is decoded and encoded by ffmpeg with the colour matrix and range of the clip itself, encoded **once** at high quality with the clip's own colour labels, and the pasted mouth area has a soft edge. **High** = one encode at crf 12 plus the soft edge; **Maximum** = crf 8, a slower preset, and it takes in more of the chin; **Standard** = crf 18, fast. Colour labels of the source video are also kept on the cut clips and on the final video. If Wav2Lip's own file is not the version the change was made for, nothing is changed, Wav2Lip runs as it is, and the tool says so.
- **Limits that remain:** Wav2Lip redraws the mouth area at a very low resolution (96 × 96 pixels), so the mouth can still look soft on HD video; this is how the model works and no setting removes it. Two options go further (both new in 1.2.1, see below): GFPGAN face enhancement and, with a capable NVIDIA card, LatentSync. For HDR video, or more than 8 bits per colour, the tool warns that the colours of the clips can differ from the rest of the picture; make an 8-bit SDR copy of the video first.
- **Face enhancement with GFPGAN (new in 1.2.1).** **It is ON by default** at the level **High**. Settings → "Wav2Lip face enhancement": **Off** · **Standard** (half of the restored face is used — GFPGAN's own default, the most natural) · **High** (default; mostly restored, the face stays recognisable) · **Maximum** (entirely the restored face: sharpest, but it throws the original face away, which is where GFPGAN can change the person's look and give a waxy skin — so it is offered but not chosen for you). Every face that Wav2Lip draws is redrawn sharp at 512 × 512 by GFPGAN before it is blended into the picture. The first time you lip-sync with it ON, the tool offers to install it into Wav2Lip's own environment (about 1 GB; the weights are accepted only when their fingerprint matches). **It is slow on a processor — seconds per frame, so a 10-second clip can take 10+ minutes — and fast on an NVIDIA card.** Because every frame is restored on its own, fine detail can flicker a little. The "first clip first" question tells you the real speed before the rest runs. If GFPGAN cannot start, the lip-sync goes on without it and a line says so.
- **Versions and sources (new in 1.2.0).** A fresh download of Wav2Lip and of Seed-VC is checked out at a pinned commit (the last commit when this release was made, read from GitHub), so a later change upstream cannot break the tool; an existing folder is not moved. To stop depending on the original repositories at all, copy (fork) them to your own GitHub account and put their addresses in `wav2lipRepo` and `seedVcRepo` in `settings.json`; `wav2lipCommit` and `seedVcCommit` pin another version.

### LatentSync (new in 1.2.1; NVIDIA card only)
LatentSync is a newer model that redraws the mouth at 256 × 256 (version 1.5) or 512 × 512 (version 1.6) pixels, so it is sharper than Wav2Lip. It runs ONLY on an NVIDIA graphics card (the project's own script has no processor mode) and needs about 8 GB of video memory for 1.5 and about 18 GB for 1.6. **The tool lists it only when it finds such a card**: after "Lip-sync on THIS computer" a menu asks Wav2Lip or LatentSync; on any other computer there is no such menu and Wav2Lip starts directly. The first time, the tool offers to install it (about 10 GB: PyTorch with CUDA, the packages and about 5 GB of weights, in its own Python 3.10/3.11 environment; on Windows some packages are built on your computer and need the Microsoft C++ Build Tools). Then it runs clip by clip with the same "first clip first" check. It works at 25 frames per second. **Not tested** on real Urdu speech or with this tool's clips. Settings in `settings.json`: `latentSyncDir`, `latentSyncCommit`, `latentSyncRepo`.

### Automatic (new in 0.11.0)
1. Choose the service: **HeyGen** or **Sync Labs** (ElevenLabs: they have no API for this, so the manual steps are printed for you).
2. Paste the service's key (it is kept on your computer only).
3. The tool shows the models: Sync is asked for them, and HeyGen has two modes from its documents (`speed` faster and cheaper, `precision` more accurate).
4. It shows a **price estimate**. HeyGen's prices disagree between its pages, so it is approximate: **look at your account's price**.
5. It warns you that the **faces** of those clips and the dubbed audio will leave your computer, and asks **"Send now?"** (the default is no; without "yes" nothing leaves).
6. It sends **one clip** and shows its path and the original's so you can look, and then asks before the rest.
7. It saves the result `lipsync/done/seg_NNN.mp4` and offers to assemble it in `output/<dub name>_lipsync.mp4`.
- If you stopped or the connection dropped, run it again: **a clip is never sent twice** (`lipsync/_jobs.json`).
- 401/403/402 (a key, a plan or a balance) stops the sending and says what to do by hand.
- **Sync** accepts files under 20 MB: set `lipsyncMaxSegSec` (for example 20) in `settings.json` and cut again.
- Do not paste a key in any public place; if it is exposed, revoke it from your account.

### Manual
1. **It exports clips for the Urdu only** to `lipsync/` (`seg_001.mp4` with the picture and the dubbed audio, and `seg_001_audio.mp3` for the services that ask for them separately). The Arabic and the silences are **not sent**, so they keep their real lips, and the cost goes down. Nearby clips are merged, and those shorter than a second are widened.
2. You send every clip to the lip-sync service, and save the result in `lipsync/done/` **with the same name** (`seg_001.mp4` …).
3. "Put the lip-synced clips back": the tool assembles the original video, replacing only the frames of those clips, and the audio is always our dubbed audio. What was not returned keeps its original frames.
- The step needs stage 3 to be finished and the source to be a video. And the re-encoding in the assembly takes time on a long video.
- **Doing the lip-sync again (new in 1.2.3).** When the lip-synced video of a dub is already made and up to date, choosing lip-sync (on this computer or through a service) asks whether to do it again from the start (default No). Yes starts a new run: the first video stays as it is, the first results are kept in `lipsync/done (1)` (and `_jobs (1).json`), and the new video is saved as `<dub name>_lipsync (2).mp4` (then `(3)` …). Nothing is deleted. Use it, for example, after changing the face-enhancement level or the engine.
- **I did not try any real lip-sync service** (limits on length and prices change); test a short clip first.

## API automation (completely optional)
From **Settings → API automation**. Everything is off by default.
| The purpose | The options |
|---|---|
| Translation (stage 2) | Claude · DeepSeek · Kimi · local Ollama |
| The Urdu audio (stage 3) | **ElevenLabs** (`eleven_v3` — the only one of theirs that supports Urdu) · **Fish Audio** (`s2-pro`) · **Azure Speech** (`ur-PK` voices) |
- **The keys:** stored encrypted (see *Encrypted variables* below), or given with environment variables (`ELEVENLABS_API_KEY`, `FISH_API_KEY`, `AZURE_SPEECH_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `KIMI_API_KEY`), which take precedence over the saved ones.
- **Automatic translation** checks every reply and asks again for **the failed lines only** (up to three attempts). And if all of them fail it does not touch your translation file.
- **Automatic audio** shows the number of passages and characters **and the voice used** (`Voice: <id> · model: …`) before sending and suggests **trying the first passage**, and it resumes without repeating what was done, and stops immediately if the key is rejected.
- **Voice consistency:** every sentence in the run carries **the same id and the same parameters**, and the settings are read once at the start of the run. **Cloud Fish Audio needs the id of your cloned voice (`reference_id`)**: copy it from the voice page in the Fish dashboard (not its name or description); without it the tool refuses to send because the server might choose a different voice for each sentence. The local server works without an id. The tool never sends a reference voice inside the request. And a fingerprint of the voice is recorded in `tts/_voice.json` at the first generation; if you change the voice, the model or the provider and run again while the old audio exists, the tool stops and asks you: **regenerate everything** (the old goes to `tts/_stale`) or **go back to the old setting**, because the sentences would sound with different voices.
- **Privacy:** the English text goes to the translation provider and the Urdu to the voice provider. **OpenAI/ChatGPT is forbidden on purpose.**

## Limits you must know
- Separating the Arabic that is joined to the English, and "Assalamu alaikum", is an **estimate** (from the text and from the pauses), so these lines are marked `?`; listen to them.
- The English transcription sometimes makes mistakes with terms (ayah → eye): this is what you fix in stage 2.
- The translation is carried passage by passage, so a sentence that an Arabic word cuts is translated in two pieces.
- Whisper needs the internet the first time to download the model. And the real Whisper was not tried on Urdu speech.
- **Nothing was run on a Windows computer or on real hardware**: the tests use a fake transcription engine, synthetic audio and a real FFmpeg on Linux. MeanVC2, Seed-VC, Wav2Lip, HeyGen, Sync Labs and the real API providers were not tried.
- **The National Geographic style:** I could not find its official document; my numbers (12 LU under the Urdu, −24 LUFS, ≤ −2 dBTP) are a choice made from general broadcast standards, and they can be changed.
- Slowing the picture re-encodes the video, and lip-sync works on the slowed copy. And slowing the picture re-encodes the **whole** video (re-encoding the slowed clips alone was considered and not implemented because it risks a damaged join). The sizes of what is not installed are **estimates**. The wind and noise cleaning was tried on synthetic signals only.
- The API path may ask inside the run for a key or a voice if they are missing (the one stop covers the tool's questions, not missing keys).

## The next update (wanted and not implemented in 1.0.0)
1. That the tool works on **Linux and Hugging Face**. 2. That it is ready to be exported as **a package independent of any runner**. 3. That it is ready **to upload to GitHub**. The details are in DEVELOPMENT.md → Roadmap.

## The tests
`npm test` (the release guard and then **all** the quick test files, including the Video editing tests; it **does not stop at the first failure** and prints a summary at the end) · `npm run smoke` (**all** the stage tests in full in the same way: by hand, automatically by API with a real video, with blocks, with repair, a simulated Seed-VC installation, lip-sync through Video editing, the Video editing menu, the settings, and the dubbing style) · `npm run test:all` (both) · `npm run check` (the release guard alone).

## Arabic keyboard (version 1.6.2)

With the keyboard set to Arabic, **غ** means yes (the Y key) and **ى** means no (the N key). Arabic digits choose a menu number. This works on the web page and in the terminal.

## Matching tone, room and noise (version 1.1.0)
- **Tone (EQ):** the spectrum of the original and of the dubbed audio is measured and the dubbed audio is adjusted (up to ±6 dB) without changing the loudness.
- **Room noise:** a real quiet passage from the original is repeated under the muted English parts (the standard style only) so the background does not become digital silence.
- **Reverb:** the reverb time is estimated from how the sound fades after speech stops (at least 3 pauses are needed) and a few short echoes are added to the dubbed voice. The voice itself is not changed by them.
- Automatic with the local voice; with an API voice it asks "Match tone and room?". To switch off: `toneMatch`, `roomMatch` or `noiseMatch` = false in the settings.
- Limits: an approximation, not a copy; it does not bring back noise inside the original speech; it has not yet been judged by ear.
- Free lip-sync: Wav2Lip (the lip-sync menu). The tool installs and runs it itself (code, Python environment, packages, weights with a check of their fingerprint) and then puts the clips back into the video; nothing is uploaded to any service. On a processor without a graphics card it will be slow (the speed is not measured, so the first clip is a test). It was not tried on the real program.
- ElevenLabs and Fish voices: choose from your account's list or clone from a sample or type the id.

## The language to dub INTO (version 1.1.0)
From Settings choose "Language to dub INTO" (see "Choosing the target language and its voice" below). Urdu is the only one tried; every other language is supported by design and has not been tried yet.
- Every job keeps its language; if you change it in the settings, step 3 stops and tells you.
- The translation file keeps the name `translation_ur.txt` whatever the language.
- For a caption in Russian (or in Chinese in the caption tool) put a suitable font in the `fonts` folder (such as Noto Sans) and choose it.
- The voice copy (Seed-VC) is not affected by the language.

## Menus, models and the complete destruction (version 1.2.0)
- **The menus are numbered:** every option begins with its number so you can see how many options there are, and the arrow takes the place of the number of the option it points at. Move with the two arrows, or type the number, then Enter.
- **Wav2Lip** is a separate option in the lip-sync menu ("on this computer, free"), and not among the server services.
- **Where models are downloaded:** in the user's data folder, not inside the tool's folder: on Windows `%LOCALAPPDATA%\AwasilDubCLI\models`. To change it set the variable `AWASIL_MODELS_DIR` or type a path in the settings. What was downloaded earlier inside the tool's folder keeps working.
- **Destroy the tool completely (Settings → the end of the list):** shows a list of everything that will be erased and its sizes, then asks you to type `DELETE` and a final confirmation. It erases the downloaded models and environments, the user data, and the saved keys, then the tool's folder with the jobs (`Jobs`) and saved voices in it. **There is no going back**: copy what you want to keep first. Any answer other than `DELETE` cancels without deleting. If an empty folder remains on Windows (because PowerShell was inside it), close PowerShell and delete the folder by hand.


## New in 1.3.0

- **Main menu, first entry: “Do everything automatically”.** First time: *Set it up (once)*. The tool checks every translation and voice service live and lets you pick among the ones that answered; you also choose lip-sync (none / Wav2Lip on this computer / a lip-sync service that is ready). The plan is saved. Afterwards: *Run now* asks for the video path and one confirmation. Before it starts it checks everything again; if a local model is missing it downloads it first; it prints **“Everything is ready”** or the ⚠ lines that say what to fix — and then runs by itself. A service whose key cannot be proven (for example one with no free test call) is not accepted. A lip-sync service is used only when its price is known and at most `autoMaxUsd` (default 10). Lines marked `?` are counted at the end: nobody reviewed them. The automatic mode uses an API voice; a local voice model is not part of it.
- **Nothing is replaced or deleted.** See the README. The “Put the lip-synced clips back” question is gone; the result is built automatically and never overwrites another video.
- **Lip-sync again.** Same settings → the tool says the same result is expected and asks before repeating. Changed settings → a new version is made at once. The earlier version stays.
- **Settings by step.** (Since 1.5.5 one open list with headings — see below.) The red entry at the end destroys the tool.
- **Face enhancement (GFPGAN) is off by default.** Wav2Lip's picture quality default is *maximum*.
- **News style.** Settings → *Dubbing style* → News.
- **Check everything / Update the tool.** Settings (see "Updating the tool").


## Installing on Windows (new in 1.4.0)

1. Unzip the folder anywhere you keep programs.
2. Double-click **`Awasil Dub.bat`** (the first time it runs the installer by itself; **`Install.bat`** does the same and can be started directly). Windows may ask for permission (winget installs Node.js, Python, FFmpeg and Git only if they are missing). It can take several minutes.
3. The last line says ✔ (done) or ⚠ (what is still missing). If it says ⚠, fix that and run `Install.bat` again — it only does what is still missing.
4. Start the tool with the **Awasil Dub** shortcut on the desktop (or `Awasil Dub.bat`).
5. First visit: Settings → *Check everything*.

If a new program was just installed and the tool says it cannot find it, close the window and open the shortcut again (Windows only updates the program list for new windows).


## The web page (new in 1.5.0)

- Double-click **`Awasil Dub.bat`** (the installer puts a shortcut with this name on the desktop; the terminal and agent start files are files in the folder only). Two windows appear: the black one (keep it open — closing it stops the tool) and your browser with the tool. `Awasil Dub (terminal).bat` is the same tool without the page.
- Menus are lists of buttons: click one, or use ↑ ↓ and Enter, or type its number. Yes/No questions are two buttons. Where a file is needed, type or paste the path, or press **Browse …** and click through the folders.
- **Copy terminal** (top right corner) copies EVERYTHING shown in this session — all lines, every question and the answer you gave — to the clipboard, so you can paste it into a message. Keys you typed into a hidden field are shown as `********`. **Save** puts the same text in a file.
- Reload the page at any time: everything is shown again, including the question that is waiting.
- If you quit the tool (Quit in the main menu) the page says so and the tool stops.
- Limits: it works only on this computer. The progress of long installs (Wav2Lip, Seed-VC, GFPGAN, Python, Git) appears in the page as lines and a live status line. The page was checked in Chrome (desktop and phone-sized screens); Edge uses the same engine; Firefox and Safari were not tried.


## Letting an AI assistant use the tool (new in 1.5.1)

1. Give the assistant access to this folder (for example a filesystem connector pointed at it) and tell it to read **`AGENT.md`**.
2. Double-click **`Awasil Dub (agent).bat`**. Keep the black window open.
3. Ask the assistant for what you want ("check that everything is ready, then dub this video"). It writes tasks into the `agent/` folder and reads the tool's answers from there.
4. It can do everything the menus can do — except destroy the tool, which only you can do from Settings.
5. Everything it did is kept: tasks in `agent/tasks/`, answers in `agent/answers/`, refused files in `agent/rejected/`, the whole session in `agent/transcript.txt`. API keys it saves are never written there.

## Results in the web page (changed in 1.5.3)

A finished dub or voice is shown **in the page, between the questions, right where it is made**: a full video or audio player with the file's **path** beside it, a **📂 Show in folder** button (opens the folder with the file selected), **Copy path** and **Download**. When the tool makes two versions of one video (the original and the dub, or the dub before and after lip-sync) they stand side by side: **Play both** starts them together, moving the position of one moves the other, and **Switch sound A ⇄ B** chooses which one you hear. The page can only show the files in a job's `output` folder and the original recorded for that job; nothing is changed or deleted from there. After you choose something that takes a while a **Working — …** line shows that the tool is busy.

## Choosing the target language and its voice (new in 1.5.3)

Settings → **Language to dub INTO** (the second entry of the list; also the second welcome question) opens one list. **Free local** languages come first (Urdu, Persian, Russian, English, Arabic) and show no key. Then come the **API languages**, each with a 🔑; a language can be in both groups.
- **Local:** the language is saved and the free model on this computer is used (only Urdu has been tried end to end).
- **API:** after the language you choose the **model** (ElevenLabs Eleven v3 / Multilingual v2 / Flash v2.5, Fish Audio s2.1-pro-free / s2.1-pro / s2-pro / s1, Azure Speech neural voices); only models that speak the language are listed, with "key saved" or "not saved yet". Then the key is asked (only when none is saved), and the tool **asks the service which languages that model speaks** (ElevenLabs model list, Azure voice list of your region) and prints them. If the service says the model does not speak your language, you are asked before it is saved. Fish Audio has no list to ask for: the documented list is shown (it may be shorter than the real one, and the tool says so).
- **Settings → Languages the chosen voice model speaks** prints that list again at any time.
- Choosing **Arabic** as the target switches "language to keep as recorded" off (Arabic was its default), because the target cannot also be the ignored language.
- In step 3 the audio sources list the API voice first when the target was chosen with one; a language with no free local model has no local entry. If the model is known not to speak the target language, step 3 says so before anything is sent.

## Text to voice (new in 1.5.3)

Main menu → **Text to voice** speaks any text in the target language: no video and no transcription.
1. Give a text file (.txt / .md) or type a line. Paragraphs are separated by blank lines; the text is cut into pieces of a few sentences.
2. Say whether the text is already in the target language, or translate it first: with an API translator (the text is sent to that provider) or by hand (the tool writes `translation_request.txt`; paste the AI's reply into `translation_ur.txt`).
3. Choose where the voice comes from, as in step 3 (free local model, API voice, or audio files you make yourself).
4. The pieces are joined with short pauses (longer between paragraphs) into ONE MP3 in the job's `output` folder, never replacing an earlier one, and a player appears in the page.

## Starting a step first (new in 1.5.3)

No step has to be started in a fixed order. A step that finds nothing ready asks "What now?": continue a video at the step it needs, start with a new video (step 1), or — for step 3 — speak a text instead.

## Updating the tool (new in 1.5.2)

Settings → **Update the tool**.
1. The tool asks GitHub for the newest release and shows what would change: how many files are replaced, added, or kept because you edited them.
2. If you answer Yes, only the changed files are downloaded and each one is checked against the hash GitHub lists. If anything is wrong the folder stays exactly as it was.
3. Every replaced file is first moved to `_backup/<old version>-to-<new version>/`. A file you edited by hand is **not** replaced: the release's version is saved next to it as `<name>.new`. Nothing is deleted. Your settings, keys, jobs, results, models and voices are never part of an update.
4. If the tool's packages changed they are installed again. Then close the tool and open it again.

If an update goes wrong, the old files are in `_backup/`: copy them back.

## MCP server (new in 1.5.2)

Assistants that support MCP (Claude Desktop, Claude Code and others) can use the tool without watching files: the tool's actions appear to them as tools (`awasil_status`, `awasil_check`, `awasil_dub`, `awasil_answer`, `awasil_list_results`, `awasil_update` …) and every call returns its result.
1. Double-click **`Awasil Dub (MCP setup).bat`** (or run `node bin/dub-cli.js --mcp-config`). It prints and copies a short block of text.
2. Paste it into the assistant's MCP settings (in Claude Desktop: Settings → Developer → Edit Config; add the `awasil-dub` entry to `mcpServers`), then restart the assistant.
3. Ask it, for example, to check that everything is ready and dub a video. A long dub runs in the background; it follows it with `awasil_status`.
The same rules hold as for the file way: total deletion of the tool is not possible through MCP, results are never deleted or replaced, and a saved API key never appears in what the assistant reads. The MCP server runs on your own computer; assistants on a phone cannot reach it.

## Encrypted variables (new in 1.5.4)

- **What is encrypted:** every API key, and every text value you type or paste in Settings: voice ids, reference ids, the folders and addresses of the optional tools, the vocabulary and keep-phrases, the Ollama address. Choices from a fixed list (models, voices of a list, mixing style …) are not secrets and stay in `settings.json`, which you can still read and edit.
- **How:** AES-256-GCM, with a random key made on first use. On **Windows** that key is protected by your Windows account (the same protection Windows gives to saved passwords), so the values open only for you on this computer. Elsewhere it is kept in a file only you can read.
- **Updating is safe:** the values live outside the tool's folder (in your user profile), so **updating the tool, or unpacking a newer zip over it, never touches your keys**. The settings of one copy of the tool stay beside its `settings.json`; "Update" never replaces them.
- **Older versions:** a key or text value saved as readable text by an older version is moved into the encrypted storage the first time the new version starts, checked by reading it back, and only then removed from the old place. If that cannot be done, the old value stays and keeps working, and the move is tried again next time.
- **What an assistant sees:** the agent folder and the MCP server show a private value only as `(set — kept encrypted)`, and never write it to the task copies or the transcript.
- **Moving to another computer or Windows account:** the encrypted values do not open there. Enter the keys again (or use the environment variables). If the storage ever cannot be opened, the tool keeps the unreadable file under another name and never deletes it.
- **Erase everything** (Settings) lists the encrypted storage together with the keys, and asks as before.

## The map of the automatic mode (new in 1.5.4)

Main menu → **Do everything automatically** → *Run now*: after you choose the video, the tool prints **the plan as a map** — each step with a short name, in order, and a **🔑** beside every step that is sent to an online service (translation, an API voice, a lip-sync service) and so needs your key. Steps done on this computer carry no key. The **last confirmation comes immediately under the map**, so you see exactly what will run before you say yes.

## The three questions at the start (new in 1.5.5)

The first time the tool starts it asks three short questions (each can be skipped; nothing is asked again afterwards):
1. **Which language is spoken** in the videos or audio you will upload? This is the language that is translated and dubbed (English by default).
2. **Which language do you want to reach?** (the target language picker described above; Urdu by default).
3. **Is there anything you want to leave exactly as it is, not dubbed?** The choices are the **Quranic verses**, **nothing**, or one language (Arabic by default; the languages that cannot be told apart from the dubbed one are not offered).

The same three questions are the **first three entries of Settings**, so you can change any of them at any time. A change applies to the videos you transcribe from then on; a video that was already transcribed keeps the languages it was transcribed with. When the tool is run by an assistant (agent or MCP) or from an answers file, the questions are not asked.

## Quranic verses (1.5.5, extended in 1.6.0)

**Why they are kept.** In this tool the verses come out badly when they are dubbed: the wording is stiff and the pronunciation is not correct. So the voice that recites the verses is left exactly as recorded, and the speech around it is cut out and dubbed.

**How a verse is recognised.** The tool carries the text of the Quran (Tanzil Project, unmodified; see the README). Each passage the speech engine wrote is looked up there **by its words**, ignoring marks and the different shapes of alef, ya, ta marbuta and hamza. The place in the Quran is found from the rarer words, then the passage is aligned word by word, so **a wrong letter, a missing word or an extra word does not hide a verse**. A passage is accepted only when most of its words really match; ordinary Arabic is never turned into a verse (it was tried on prose and on hadith), and short phrases such as the takbir, the tawhid or the tasbih are not turned into verses either.

**What you see.** A recognised passage is a **`QR`** line in the review file, for example `[00:05.500 - 00:20.000] QR | <the exact words>`, holding **only the words that are spoken**, written exactly as in the Quran text. **The tool never shows a verse number** and never shows the rest of a verse that was not recited. Every recognition that is not complete or not perfect (words missing, a loose match) keeps the **`?`** mark: listen to it, then delete the mark.

**Three kinds of passage.**
- **A recitation on its own** (one verse, part of a verse, or several verses one after the other, also from different places): the whole line stays as recorded.
- **A verse inside a longer sentence** ("Allah says: … this means …", needs at least five matching words): the verse is **cut out** of the line; the words before and after it are dubbed. The cut times are an **estimate** — from the text, the speaker's own pace and the pauses in the sound — so these lines are marked `?`; listen to them and move the times if needed.
- **Anything else** is an ordinary line and is dubbed.

**Ways to use it.**
- **Arabic is kept** (Arabic is the language to ignore): all Arabic stays as recorded; the verses among it are shown with their exact text.
- **Only the Quranic verses are kept** (question 3 → *Quranic verses*): the speech engine also listens for Arabic, the verses stay as recorded (`QR`), and **any other Arabic goes back to the dubbed language and is marked `?`** with a warning, so you can listen and decide. To keep such a passage as recorded after all, change its tag to `QR`.
- **Arabic is the language to dub** (see below).

**Nothing can hang.** A very long passage is looked at in windows, a recited loop (the same phrase over and over) is never matched, each passage has a time limit and the whole check has a budget; if a line is skipped, step 1 says how many.

**Limits.** The recognition was tested on changed verses and on ordinary Arabic; it has not been tried on a long real recitation. A verse shorter than five words that is said inside a sentence is not cut out. A verse found inside a sentence is cut from the text and the pauses, not from listening, so the cut can be a little early or late. Readings other than the one in the shipped text (Hafs) may not be recognised. The text file was copied from a public mirror of the Tanzil download; compare it with tanzil.net if you want the original.

## Arabic lectures (new in 1.6.0)

To dub a lecture that is given **in Arabic**, choose **Arabic** in question 1 (or in Settings → Languages → language of the recording). Arabic is offered although its recognition error is above the 10 % limit, because lectures are given in it; the list says so, so **check the transcript carefully in step 2**. Question 3 then offers *Quranic verses* (recommended: the recitation stays in the original voice) or *Nothing*; Arabic itself cannot be kept when it is the language that is dubbed, and if Arabic was kept before, the tool tells you the setting was changed. In the review file the dubbed lines carry the tag `AR`, and the kept recitation carries `QR`. The words around a verse said inside a sentence are cut from it and dubbed (see above).

## Settings: one open list (changed in 1.5.5)

Settings is **one list**; nothing is hidden behind a group button. Every entry stands under a **heading in capital letters** that says what it belongs to, and the list is ordered by how likely you are to change an entry:
1. **Languages** — the three questions above, then the languages the chosen voice model speaks.
2. **Online services (optional)** — keys, translation provider, voice provider.
3. **Voice and dubbing style** — copying the speaker's voice, saved voices, dubbing style, pauses, speed-up cap and the fitting options, the voice-copy engine, the blocks.
4. **Transcription** — vocabulary, phrases to keep, silence level, the speech models.
5. **Lip-sync** — picture quality and face enhancement.
6. **The tool** — check everything, update, downloads and disk space, the recommended computer.
At the end: the red *Destroy the tool completely* entry and *← Back*. When the list is longer than the screen, the heading is repeated as "(continued)" at the top of the next page. In the web page the headings are shown between the buttons.
