# AGENT.md — how an AI assistant uses Awasil Dub CLI (v1.5.2)

Awasil Dub CLI replaces the speech of one language in a video/audio (default English) with speech in a target language (default Urdu).
This file tells an assistant that can **read and write files in this folder** (a filesystem connector, or a coding agent) how to run the whole tool.
An assistant with a shell can also run it directly: `node bin/dub-cli.js` (menus) — but the file protocol below works with file access alone.

## Start (the person does this once)

Double-click **`Awasil Dub (agent).bat`** (or run `node bin/dub-cli.js --agent`). A black window stays open: the tool is now watching the folder `agent/`.
If `agent/state.json` does not exist or its `updated` time is old (more than a minute), the tool is not running: ask the person to start it.

## The four files (all in `agent/`)

| File | Who writes it | What it is |
|---|---|---|
| `task.json` | you | ONE task for the tool. The tool picks it up and moves it to `agent/tasks/` (kept). |
| `answer.json` | you | The answer to the question that is waiting. Moved to `agent/answers/` (kept). |
| `state.json` | the tool | What it is doing now, the open question, the last 40 lines, the last result. Read it every few seconds. |
| `transcript.txt` | the tool | The whole session as text (every line, question and answer). |

A file that cannot be understood is moved to `agent/rejected/` and the reason is in `state.json` → `lastError`.

## Tasks (`agent/task.json`)

Write exactly one JSON object. Wait until `state.json` shows `"busy": false` before writing the next one (a second task is queued, not lost).

| `action` | Fields | What it does |
|---|---|---|
| `check` | — | Live check of everything: programs, local models, API keys (a real call), disk. Result: ✔ ready / ⚠ what to fix. **Always do this first.** |
| `dub` | `file` (full path); optional `translateProvider`, `voiceProvider`, `lipsync` (`none` \| `wav2lip` \| `service`), `lipsyncProvider` | The whole job unattended: transcribe → translate → Urdu voice → dub → optional lip-sync. Runs only when `check` says everything is ready; downloads missing local models first. Without the optional fields it uses the plan the person saved in the tool (main menu, "Do everything automatically"); with no saved plan you must give `translateProvider` and `voiceProvider` (for example `"deepseek"`, `"elevenlabs"`). |
| `get-settings` | — | Returns all settings and which API keys are saved (never the keys). |
| `set-settings` | `settings`: `{ "name": value }` | Changes settings. Names and kinds of value must match `get-settings`. `settingsVersion` cannot be changed. |
| `set-key` | `provider`, `value` | Saves an API key (the key is never written to `agent/tasks/` or the transcript). Providers are listed in the error if the name is wrong. |
| `list-jobs` | — | The jobs in the Jobs folder and their status. |
| `list-results` | — | The finished dubs of every job: the output folder, each file's full path, what it is (voice, style, lip-sync) and its size. The web page shows each result with a player where it is made. |
| `version-check` | — | Asks GitHub whether a newer version exists (changes nothing). |
| `update` | optional `apply` (`true`) | Without `apply`: shows which files the newest release would change (changes nothing). With `"apply": true`: downloads only the changed files, checks each one, moves the old copies to `_backup/` and puts the new ones in place. A file the person edited by hand is kept and the new copy is saved next to it as `….new`. Nothing is deleted; settings, keys, jobs and results are never touched. The result has `restartNeeded: true`: ask the person to close the tool and open it again. |
| `menu` | — | Opens the tool's normal menu. **Everything the tool can do is reachable this way**: every menu and question then waits in `state.json` → `question` for your answer. |

Examples:

```json
{ "action": "check" }
{ "action": "dub", "file": "C:\\Videos\\talk.mp4", "lipsync": "none" }
{ "action": "set-settings", "settings": { "wav2lipEnhance": "off", "mixStyle": "news" } }
{ "action": "menu" }
```

## Another way: the MCP server

An assistant that supports MCP (Claude Desktop, Claude Code) can use `node bin/dub-cli.js --mcp` instead of the files: the same actions appear as tools (`awasil_check`, `awasil_dub`, `awasil_answer` …) and each call returns its result. See "MCP server" in USER_GUIDE.md for the one-line setup. The rules below hold for both ways.

## Questions and answers

When the tool needs a choice, `state.json` → `question` appears:

```json
{ "id": 7, "type": "menu", "message": "What do you want to do?",
  "choices": [ { "index": 0, "name": "Transcribe a video …" }, { "index": 5, "name": "Settings" } ],   // a choice may carry "hint": a short explanation, and "section": the heading above it (Settings is one list with headings); "index" counts options only
  "howToAnswer": "write agent/answer.json: {\"id\": <id>, \"value\": <index of the option>}" }
```

Answer with `agent/answer.json`: `{ "id": 7, "value": 5 }`.
- `menu` → `value` is the option's **index** (number). `confirm` → `true` / `false`. `text`, `number`, `file` → the text or number (a full path for `file`; empty text = go back). `pause` → `true`.
- Use the `id` from the question. An answer to an old question is refused (`lastError`).
- While the tool works without a question, `question` is `null` and `working` shows a progress line.

## What you must not do

- **Total deletion of the tool is never possible for an assistant.** The menu entry "Destroy the tool completely" is marked `blocked`; choosing it is refused. Only the person does it, from Settings.
- Never replace or delete the person's results: the tool itself never does either (a new result gets a free name such as `… (2).mp4`).
- Do not put API keys anywhere but a `set-key` task.
- Lines the tool could not understand are marked `?` in the review file; the `dub` result says how many were not reviewed by a person. Tell the person.

## Reading results

`state.json` → `lastResult`: `{ "action": "dub", "ok": true, "text": "Done — … is in the job's output folder …" }`. The finished files are in the Jobs folder (`list-jobs` shows each job; the dub is in `<job>/output/`). The text always ends with one ✔ (done) or ⚠ (stopped, and why) line.
