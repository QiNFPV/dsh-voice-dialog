# DSH Voice Dialog

[English](README.md) · [简体中文](README.zh-CN.md)

A **continuous voice conversation** plugin for DeepSeek Harness: click the microphone once, then
just talk. Your speech is segmented automatically, sent after a short confirmation window, and the
assistant's reply is spoken back. Start talking while it is speaking and it stops to listen.

> Click the mic → speak → a pause ends the sentence → auto-send after 2 seconds → reply is spoken →
> speak again to interrupt.

## Features

- **Continuous conversation** — one click to enter, no per-sentence button presses
- **Automatic segmentation** — 1.2 s of silence ends the current sentence
- **2-second confirmation window** — text appears in the composer first; press any key or click to
  pause sending, edit, then press Enter
- **Recognition cleanup** — obvious speech-recognition errors are fixed (sentences with long digit
  strings are skipped so phone numbers / amounts are not altered)
- **Spoken replies** — a voice is chosen for the reply language; Japanese kana annotations are
  stripped before speaking
- **Barge-in** — start speaking while the reply is playing and playback stops immediately
- **Idle exit** — leaves voice mode after about 20 s without speech (time spent waiting for a reply does not count), so the microphone is not held open
- **Only voice-triggered replies are spoken** — messages you type stay silent
- **Stutter collapse** — repeated syllables from speaking hesitantly (来来来来) are collapsed before sending
- **Robust short utterances** — very short replies (嗯 / 对 / 好的) are recognised in the right language instead of being dropped or turned into English
- **Confirm before sending** — auto-send after 2 s (default) / 5 s / manual (text only lands in the composer; press Enter yourself). Manual is recommended for computer-use, delete or send commands
- **Long-task companionship** — a voice-initiated turn keeps its read-aloud eligibility and stays in voice mode while tools run (e.g. SkyDive's cua_flow) for up to 20 minutes; no setting needed
- **UI language follows DSH** — the plugin's buttons and settings text switch between Chinese and English together with the host UI language
- **Local Whisper update check** — optional; watches `faster-whisper` and the local model for new
  versions and lets you update them from the settings page

## Requirements

- DeepSeek Harness 0.4.0-rc.2 or newer (0.4.x; use 0.2.2 on 0.3.x)
- No Python, no ffmpeg and no separate service are required for the default setup
- Speech output defaults to Microsoft Edge TTS, so `speech.platform.bing.com` must be reachable; when it fails the plugin falls back to DSH's own `textToSpeech` (e.g. DeepSeek TTS), then a local TTS bridge, then browser speech synthesis
- Optional: a local Whisper bridge (`faster-whisper`) for better recognition accuracy

## Security

- Every /voice-tutor/* route is registered with `auth: 'required'`: the DSH WebServer (0.3+, including 0.4) applies the Host/Origin fence and sign-in check first and hands the authenticated owner peer to the handler, so cross-site calls and DNS rebinding are rejected before any handler runs. On older DSH releases without route-level auth it still falls back to `connection.requestRejection`; with neither, it fails closed (503).
- API keys are write-only: GET /voice-tutor/config only reports whether a key is set, never its value. Keys are cleared explicitly from the settings page.
- External endpoints must be http(s); saving a non-http URL is refused.
- Applying a Whisper / model update requires a one-time token issued to the same session (valid for 90 seconds, single use) on top of the confirmation dialog.
- Settings — including any API key — are stored in plain text at ~/.dsh/voice-tutor-config.json; file permissions are the only protection. Prefer a key you can revoke.
- Reply speech prefers Microsoft Edge's online reading endpoint (speech.platform.bing.com), so reply text is sent to Microsoft. This is not a formal third-party API; if the endpoint or its token changes, speech output stops working. When Edge is unavailable and DSH has a `textToSpeech` provider configured, reply text goes to the provider DSH selected (e.g. DeepSeek TTS, authenticated/billed through your DeepSeek account); only if both fail does the browser speak locally, with text never leaving the machine.

## Install

### From the release package

1. Download `dsh-voice-dialog-0.3.0.tgz` from
   [Releases](https://github.com/QiNFPV/dsh-voice-dialog/releases).
2. Put the file somewhere permanent (not `/tmp` or `%TEMP%`), then install it with the DSH plugin
   manager (`Settings → Plugins → Install from file`).
3. Make sure `dsh-voice-dialog` is listed in the profile's bundle list and fully restart DSH.

Command line equivalent:

```bash
dsh plugin --profile desktop add /path/to/dsh-voice-dialog-0.3.0.tgz
```

Then add `dsh-voice-dialog` to `dsh.profile.bundles` in the profile and restart DSH.

### Manual copy

Unpack the tgz into `~/.dsh/profiles/<profile>/node_modules/dsh-voice-dialog/` and restart DSH.
Do not copy `node_modules` from another machine; install dependencies with `npm install --omit=dev`
inside the plugin directory if needed (`ws` is the only runtime dependency).

Bilingual install notes are included in the package: [`安装说明.txt`](安装说明.txt) (Chinese) and
[`install-notes.en.txt`](install-notes.en.txt) (English).

## Usage

1. Click the **microphone** button to the left of the composer; it turns red when voice mode is on.
2. Speak normally. A pause of about 1.2 s ends the sentence.
3. The recognized text is placed in the composer and sent automatically after 2 s. Press any key or
   click the composer to pause that timer, edit the text, then press Enter.
4. The reply is spoken. Speak while it is playing to interrupt it.
5. Click the microphone again, or stay silent for about 20 s, to leave voice mode.

The language dropdown next to the microphone selects the **voice used for speaking**. Recognition detects the language automatically by default, or follows the recognition language pinned in Settings.

## Settings

**Settings → Voice Dialog** (DSH 0.3+; the same settings also appear on the plugin's detail page)

- **Recognition language** — auto or one pinned language; pinning keeps short replies (嗯 / 对 / 好的) from being classified as another language
- **Languages in the picker** — which languages appear in the dropdown (six by default: Chinese / English / Japanese / Korean / Spanish / French)
- **Show all voices (advanced)** — expose every available Edge voice
- **Confirm before sending** — auto-send after 2 s (default) / 5 s / manual (text only lands in the composer; press Enter yourself). Manual is recommended for computer-use, delete or send commands
- **Long-task companionship** — a voice-initiated turn keeps its read-aloud eligibility and stays in voice mode while tools run (e.g. SkyDive's cua_flow) for up to 20 minutes; no setting needed
- **Auto-correct recognition** — fix obvious errors; sentences with long digit strings are skipped
- **External APIs (optional)** — OpenAI-compatible speech-to-text / text-to-speech endpoints and
  keys; leave empty to use the built-in backends
- **Stutter collapse** — repeated syllables from speaking hesitantly (来来来来) are collapsed before sending
- **Robust short utterances** — very short replies (嗯 / 对 / 好的) are recognised in the right language instead of being dropped or turned into English
- **UI language follows DSH** — the plugin's buttons and settings text switch between Chinese and English together with the host UI language
- **Local Whisper update check** — see below

## Whisper auto-update check

The plugin can watch the local Whisper stack and tell you when something new is available. It is
enabled by default and never blocks voice input.

Settings:

| Item | Default | Meaning |
|---|---|---|
| Auto-check local Whisper updates | On | Turn the periodic check on/off |
| Check interval | 24 hours | 6 / 12 / 24 / 72 hours |
| Check now | — | Runs a check immediately and refreshes the status |

The status block shows the last check time, the installed and latest `faster-whisper` versions,
the local and remote model revisions, the model size, and whether an update exists. When an update
is found, a small badge appears next to the microphone button; click it to inspect details and run
the update (a second confirmation is required).

What is checked:

1. **`faster-whisper` package** — latest version from
   `https://pypi.org/pypi/faster-whisper/json` compared with the version actually installed in the
   bridge virtualenv. The installed version is read by running the venv Python
   (`import faster_whisper; print(faster_whisper.__version__)`); if that fails, the plugin falls
   back to `site-packages/faster_whisper/__init__.py` or the `*.dist-info` directory name, and
   finally reports "unknown".
2. **Model revision** — remote `sha` from
   `https://huggingface.co/api/models/<repo>` compared with the local `refs/main` under the
   HuggingFace hub cache. The cache root honours `HF_HOME`, `HF_HUB_CACHE`,
   `HUGGINGFACE_HUB_CACHE` and defaults to `~/.cache/huggingface/hub`. The repository defaults to
   `mobiuslabsgmbh/faster-whisper-large-v3-turbo` and can be overridden with `ASR_MODEL_REPO`; the
   mapping also follows `ASR_MODEL` (`large-v3-turbo`, `large-v3`, `small`, …).

All network calls time out within 8 seconds. Offline or failing checks are silent and only update
the status text; the voice pipeline is unaffected. The first automatic check runs about 40 seconds
after the host starts, then at the configured interval. Results are persisted in
`~/.dsh/voice-tutor-config.json` under `whisperUpdate`.

### Applying an update

Updates only run after you click the button **and** confirm the dialog.

- **`faster-whisper`**: runs `<venv python> -m pip install -U faster-whisper`, restarts the local
  ASR bridge, and waits for `/health` to become ready. If the new version cannot start, the plugin
  tries to reinstall the previous version and restart again.
- **Model**: asks for confirmation showing the approximate download size, downloads the new
  revision with `huggingface_hub.snapshot_download`, shows progress, then restarts the bridge. Old
  cache snapshots are never deleted; if the new model cannot start, `refs/main` is pointed back to
  the previous revision and the bridge is restarted again.

The bridge restart only targets the process actually listening on `127.0.0.1:8789`; the plugin
verifies that its command line contains `server.py` before killing anything. The new process is
started with the same command (`<venv python> <asr-bridge>/server.py`). The model is loaded lazily
by the bridge, so the plugin sends a short silent warm-up request to make `/health` report ready.

Relevant environment variables: `VOICE_TUTOR_PY`, `VOICE_TUTOR_ASR_SERVER`, `VOICE_TUTOR_ASR`,
`ASR_MODEL`, `ASR_MODEL_REPO`, `HF_HOME`, `HF_HUB_CACHE`, `HUGGINGFACE_HUB_CACHE`.

## Voice session behavior

In a **voice conversation session** — the recording session entered with the microphone button, or
a dedicated voice-call session — the assistant's replies are read aloud. To keep spoken turns
listenable, replies in that session are deliberately compressed into one or two very short
sentences; they do not contain bullet lists and do not repeat what has already been said.

This is **session-level behaviour, not a plugin bug**. If you are discussing something by typing
(in the same session as a voice call, or while a voice session is active), this short-reply mode is
not a good fit: start a new ordinary chat session, or turn voice mode off in the plugin before you
continue the discussion.

## Troubleshooting

| Symptom | What to do |
|---|---|
| Clicking the mic does nothing | Check microphone permission; the button shows the reason |
| Empty transcription | Speak louder / a bit longer; check `stt-ok text=` in the log |
| No spoken reply | The message was typed (by design), voice mode is off, or TTS failed |
| Duplicate messages | Do not run voice mode in two DSH windows at the same time |
| "Whisper update" status says unknown | The venv path or the model cache is not where the plugin expects; set the env vars above |
| Update fails after installing `faster-whisper` | The bridge may not start; the log contains the pip/restart error and any rollback result |

Logs: `~/.dsh/voice-tutor.log` (rotated to `.log.1` at 2 MB). The last input mode is recorded in
`~/.dsh/voice-tutor-last-input.json`. Detailed notes are in
[`docs/detailed-guide.en.md`](docs/detailed-guide.en.md).

## Using with SkyDive (voice-driven computer use)

[SkyDive](https://github.com/howtomakeaname/dsh-skydive) (`dsh-skydive`, tool `cua_flow`) is a computer-use accelerator for DSH: preview, batch form edits, stream actions and verify receipts. Its own local voice panel only runs on macOS 26+ (requires `voice: true`); on other platforms this plugin can serve as its voice front end. The two compose loosely through the DSH session — SkyDive needs no changes.

**Recommended flow**

1. Set **Settings → Voice Dialog → Confirm before sending** to **Manual**. Recognized (and corrected) text only lands in the composer and is never submitted automatically; check window names, numbers and negations ("don't delete" / "delete") yourself and press Enter. The default 2-second auto-send suits chatting, not computer actions that persist changes.
2. Turn on the microphone at the left of the composer and give an instruction with a goal and boundaries, e.g.:
   - "In Notepad, rename Project Draft to Project Docs — preview first, do not save"
   - "List Chrome's windows, let me pick one, then observe the current page"
3. The model calls `cua_flow` (read-only `preview` by default; background execution needs an explicit `background`; system keyboard/mouse `drive` still needs DSH approval). Voice mode does not quit while waiting: the host tracks this voice turn until `turn/end`, refreshing on tool events for up to 20 minutes; intermediate narration and the final reply are both spoken (Edge TTS → DSH `textToSpeech`, e.g. DeepSeek TTS → local TTS bridge → browser speech).
4. To stop or change your mind mid-sentence, click the composer (Manual has no auto-send) or leave voice mode. To stop a running task use DSH's stop button / `cua_flow`'s `stop`.

**Notes**

- Speech recognition has latency and can mishear homophones, numbers or window names. For delete, send, pay or permission changes, always check the text in the composer and SkyDive's preview / approval first.
- SkyDive's voice panel (macOS 26+) and DSH's native read-aloud button (`dsh-read-aloud-bundle`) share the same DeepSeek TTS billing. Do not run this plugin's microphone and SkyDive's panel at the same time (they fight over the mic and record each other's playback). This plugin never presses the native speaker button; clicking it bills once more.
- Only the assistant's text replies (including intermediate narration) are spoken; `cua_flow` tool receipts (control trees, frames, JSON) are not read out.
- Whether the model decides to call `cua_flow` depends on the session's agent preset and tool permissions; voice only delivers the words into the session.
## Changelog

### 0.3.0

- **DSH 0.4.0-rc.2 compatibility.** DSH 0.4 refuses 0.2.2 because of `engines.dsh: ^0.3.0-rc.2`: after the upgrade the plugin is skipped and every `/voice-tutor/*` route returns 404. This release raises `engines.dsh` to `^0.4.0-rc.2` (stay on 0.2.2 for DSH 0.3.x; use 0.1.5 on 0.2.x).
- **Checked item by item against the 0.4.0-rc.2 upgrade guides**: every surface this plugin uses — `webServer.register({ auth: 'required' })` + handler `peer`, `ctx.get('speechToText')`'s `resolve/transcribe`, `ctx.get('textToSpeech')`'s `snapshot/resolve/synthesize` and `SpeechSynthesisError.code`, `llm.stream` (provider `deepseek-account`, model `deepseek-flash`), `session/event` (`user/message` / `assistant/message` / `turn/end`) and the client slots `settings.section` / `plugins.bundle.config` / `conversation.input.left` — is unchanged in 0.4; no business-code change was required.
- None of the 0.4 breaking changes (`timer` key moved to `std:timer`, `ctx.on` boolean `prepend` shorthand removed, `connection:authentication` colon keys, workspace / session-search / forge / PTC changes) are in this plugin's surface. DeepSeek TTS still offers `stella` / `tide` with the 5000-character billing limit.
- README, install notes and detailed guides now state the 0.4.0-rc.2 requirement; reinstalling 0.3.0 in the local profile verified `apply` and route admission (401 unauthenticated).
### 0.2.2

- **Long-task voice companionship (for computer-use tools such as SkyDive's `cua_flow`).** Previously, if the final reply did not arrive within 60 seconds of voice input it was not read aloud, and the client left voice mode on idle after 45 seconds of waiting — so batch/streaming computer operations that run for tens of seconds to minutes were cut off. Now:
  - The host tracks a *voice turn*: it starts at a voice input and ends at that session's `turn/end` (or when the user types instead, or leaves voice mode). Any event (`step/*`, `tool/call`, `tool/result`, …) keeps the turn alive, with a hard cap of 20 minutes per turn. Intermediate narration and the final reply of that turn are all spoken; after the turn ends the rule returns to "only voice-triggered replies are read".
  - The `/voice-tutor/arm` heartbeat response now carries `waiting`: `true` while a voice turn is running, synthesis is in flight or audio is waiting to be picked up. The client uses it to skip the 20-second idle exit while awaiting a reply (with its own 20-minute hard cap as a safety net).
- **New "Confirm before sending" setting: auto-send after 2 seconds (default) / after 5 seconds / manual (press Enter to send).** In manual mode the recognized (and corrected) text is only placed in the composer and never submitted automatically; you check it and press Enter. The host still treats that manually confirmed message as voice-originated (a 2-minute confirmation window), so its reply is read aloud as usual. Safer for delete/send/amount/file computer commands.
- The host only opens a voice turn once it receives a user message whose text matches that voice draft (raw or corrected, small edits tolerated; text you type after cancelling auto-send is never mistaken for voice). Confirmation window: 10 s for the 2-second mode, 13 s for the 5-second mode, 2 minutes for manual.
- README gained a "Using with SkyDive" section: manual confirmation mode, long-task companionship, `cua_flow` examples, and coexistence notes for SkyDive's voice panel / the native speaker button.

### 0.2.1

- **Deeper integration with DSH's own read-aloud (`textToSpeech`).** DSH 0.3's read-aloud bundle (the speaker button under each assistant reply) and this plugin share the same `textToSpeech` registry (DeepSeek TTS: voices `stella` / `tide`, 24 kHz 16-bit mono PCM, billed per submitted character; the voice is chosen in DSH's read-aloud settings). The plugin already calls that service when Edge TTS is unavailable; it now:
  - trips a breaker by `SpeechSynthesisError.code` — `sign-in-required` / `api-key-invalid` / `quota-exceeded` cool down for 5 minutes, `rate-limited` for 60 seconds, any other error (timeouts, service failures, empty audio …) for 5 minutes after three consecutive failures counted across replies (an Edge success in between does not reset the count; a change of sign-in state or provider clears the breaker); `text-rejected` neither trips nor retries. Text is stripped of markdown/code/URLs before it is sent to DSH TTS (same for the external TTS), and an empty result is not sent at all. No more waiting on a known-bad paid provider for every reply, and faster fallback to the local bridge or browser speech.
  - skips the provider outright when the text exceeds its `maxCharacters`, instead of sending a request that is bound to be rejected.
  - logs `engine=` on `synth-ok` (`edge` / `dsh-tts` / `external` / `bridge`).
- The native read-aloud button and this plugin do not conflict: the plugin only reads replies triggered by voice input; if both are in use, clicking the native button bills DeepSeek TTS once more.

### 0.2.0

- **DSH 0.3.0-rc.2 compatibility.** DSH 0.3 removed `connection.requestRejection` and moved route admission to `webServer.register(..., auth)` with a peer argument. This release registers /voice-tutor/* with `auth: 'required'`, so the WebServer checks sign-in and origin and passes the owner peer to the handler; the old `requestRejection` path stays as a fallback for earlier DSH releases. On 0.3.0 every route of 0.1.5 was rejected with 503 by its own guard, so upgrading is required.
- **Settings moved to the new slot.** DSH 0.3 removed `settings.plugins.tab`; the settings page is now registered in `settings.section` (Settings → Voice Dialog) and the same page also shows on the plugin detail page through `plugins.bundle.config`.
- **New speech fallback: DSH `textToSpeech`.** When Edge TTS (and the local TTS bridge) are unavailable, the reply is synthesized by DSH's own speech service (e.g. DeepSeek TTS, 24 kHz 16-bit PCM, wrapped in a WAV header for the browser); only if that also fails does browser `speechSynthesis` speak. Adds the pure `wav.mjs` helper and unit tests.
- **Declared compatibility.** `engines.dsh: ^0.3.0-rc.2` is set in package.json, so DSH 0.2.x refuses the install clearly instead of loading a plugin whose routes all return 503.
- The self-check now covers the DSH 0.3 compatibility surface (auth, peer, settings.section, textToSpeech), and CI runs the WAV unit test.

### 0.1.5

- **More languages, with guards against misrecognition.** The language menu now defaults to Chinese / English / Japanese / Korean / Spanish / French (six instead of three), and the built-in voice list grew to 18 languages. Recognition candidates are capped at four and ordered pin → UI language → your selection; the bridge only rescues a result when the script clearly disagrees (Latin output for Chinese audio, or Japanese without kana for Chinese), and never lets two Latin languages trade places.
- **New setting: recognition language.** Pin it to one language and the bridge stops detecting altogether — the most reliable way to keep short replies (`嗯`, `对`, `好的`) in the right language. Auto remains the default.
- **Read-aloud survives an Edge outage.** A failing Edge endpoint trips a five-minute breaker, and the reply falls back to the browser's own `speechSynthesis` instead of going silent.
- **Fixes from the Antigravity review:** multi-slot single-use update tokens (status polling no longer invalidates them), API keys dropped when the endpoint host changes and never clobbered by a stale "clear" flag, atomic config writes with `0600`, a clear 503 when no recognition service exists, `Sec-Fetch-Site` / `Content-Type` checks on the host routes, and the long-reply idle-exit bug. The unused `/voice-tutor/open` route was removed.
- CI (syntax, unit tests, package dry-run, tag/version match) ships in the repository.

### 0.1.4

- **Security: every /voice-tutor/* route now checks admission first.** Each request passes through
  DSH's Host/Origin and sign-in admission before any handler runs (originally via the connection
  service's requestRejection, from DSH 0.3 on through WebServer `auth: 'required'` and the owner
  peer); the plugin fails closed (503) when admission is unavailable. Cross-site calls and DNS
  rebinding no longer reach config, STT, TTS or the update job.
- **API keys are write-only.** GET /voice-tutor/config returns keySet flags instead of key values;
  saving with an empty key keeps the stored one, and the settings page has an explicit *Clear key*
  button. External endpoint URLs are restricted to http(s).
- **Update confirmation is single-use.** GET /voice-tutor/whisper-update issues a token valid for
  90 seconds and one apply call; POST /voice-tutor/whisper-update/apply requires it on top of
  confirm: true. A bare confirm can no longer run pip install and restart the bridge.
- A **Security** section above documents the trust model, the plaintext settings file, and the Edge
  TTS disclosure.

### 0.1.3

- **New: local Whisper auto-update check.** Settings → Voice Dialog now has an
  "Auto-check local Whisper updates" switch (on by default), an interval (6/12/24/72 hours), a
  "Check now" button, and a status block showing the installed/latest `faster-whisper` version and
  the local/remote model revision. When an update exists, a small badge appears next to the
  microphone; updates require a second confirmation and restart the ASR bridge safely.
  New host routes: `GET /voice-tutor/whisper-update`, `POST /voice-tutor/whisper-update/check`,
  `POST /voice-tutor/whisper-update/apply`.
- **Includes all 0.1.1 startup fixes** (see below): client registration id matches the package name,
  `dsh.client.inject` is empty, and paths / ffmpeg candidates are cross-platform. This release does
  not regress any of them.
- Documentation is now bilingual (English `README.md`, Chinese `README.zh-CN.md`, plus English and
  Chinese detailed guides and install notes).

### 0.1.1

Startup fix. **0.1.0 could not start on any platform**: the whole web front-end failed to boot
(`web boot: 1 entry did not activate`), often together with `duplicate factory registration`.
Three packaging/boot problems were fixed:

1. **Client registration id did not match the package name** (`client.js`): 0.1.0 registered
   `@local/dsh-voice-chat` while the loader looked up `dsh-voice-dialog`, producing
   `loaded without registering`. 0.1.1 registers `dsh-voice-dialog`, matching the package name and
   `cordis.patch.yml`.
2. **A non-existent package was injected** (`package.json` → `dsh.client.inject`):
   `@deepseek-ai/dsh-client-runtime` does not exist in DSH 0.2.x, so the client entry import failed.
   The client only needs the loader's built-in `react`; `inject` is now `[]`.
3. **Windows absolute paths were hard-coded** (`index.js`): logs, last-input and config paths were
   written as `C:\Users\<user>\.dsh\...`, which produced malformed filenames and unreadable settings
   on macOS/Linux. 0.1.1 uses `os.homedir()` + `path.join()` (`DSH_HOME`, `VOICE_TUTOR_LOG`,
   `VOICE_TUTOR_INPUT`, `VOICE_TUTOR_CONFIG` can override), and selects ffmpeg candidates per
   platform (`%USERPROFILE%\tools\ffmpeg\bin\ffmpeg.exe` and PATH on Windows; Homebrew /
   `/usr/local/bin` / `/usr/bin` / PATH elsewhere).

Also: speech output switched from `msedge-tts` to a direct Edge TTS WebSocket implementation using
`ws` (pure JS, no install script), with identical behaviour.

### 0.1.0

First public release: continuous voice conversation, automatic segmentation, 2-second confirmation
window, external APIs, Edge TTS output and barge-in.

## Compatibility

- Requires DSH 0.4.0-rc.2 or newer 0.4.x; validated on 0.4.0-rc.2 (Windows desktop). Use 0.2.2 on DSH 0.3.x and 0.1.5 on DSH 0.2.x.
- The client only depends on the loader's built-in `react`; `dsh.client.inject` is `[]`.
- The host depends on `ws` (pure JS, no install script).
- Recognition order: external ASR (optional) → local Whisper bridge → DSH `speechToText` (which may now default to DeepSeek cloud recognition); speech order: external TTS (optional) → in-process Edge TTS → DSH `textToSpeech` → local TTS bridge → browser `speechSynthesis`.
- `ffmpeg` is only a fallback for non-WAV audio and is optional; override it with
  `VOICE_TUTOR_FFMPEG`.
- Config and logs live in `~/.dsh/`; delete `voice-tutor-config.json` there to reset settings.

The local Whisper update checker assumes the bridge layout described above
(`~/tools/fw/.venv` + `~/tools/asr-bridge/server.py`). Different layouts work by setting
`VOICE_TUTOR_PY` and `VOICE_TUTOR_ASR_SERVER`.

## License

MIT. See [LICENSE](LICENSE).

Upstream: <https://github.com/QiNFPV/dsh-voice-dialog>
