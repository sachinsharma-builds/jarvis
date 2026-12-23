# Jarvis

A local-first personal assistant for macOS, built with Node 26 and [Ollama](https://ollama.com).
It runs a local LLM (Qwen3 8B by default) through Ollama's OpenAI-compatible API, exposes a
small tool set for Mac control (time, apps, clipboard, volume, memory), and has a push-to-talk
voice mode (Swift mic capture + whisper.cpp transcription + `say` speech).

## Setup (one-time, ~7GB total)

```bash
bash ~/jarvis/scripts/setup.sh
```

This installs `ollama`, `whisper-cpp` and `jq` via Homebrew, pulls `qwen3:8b`, builds the mic
helper (a small Swift/AVFoundation recorder), and downloads the multilingual whisper model
(`ggml-large-v3-turbo-q5_0.bin`) to `~/.jarvis/models/whisper-turbo-q5.bin`.

macOS will ask for microphone permission the first time the mic helper runs.

## Run

```bash
node ~/jarvis/jarvis.mjs chat    # text loop
node ~/jarvis/jarvis.mjs voice   # push-to-talk voice loop
node ~/jarvis/jarvis.mjs wake    # hands-free: say "hey jarvis" then your command
```

In voice mode: press Enter to start recording, Enter again to stop; the utterance is
transcribed and Jarvis replies out loud.

In wake mode, an always-on listener waits for the phrase "hey jarvis", then records your
command for a few seconds (`JARVIS_RECORD_MS`, default 5000), transcribes it and replies.
By default the listener is whisper-stream (`JARVIS_WAKE_ENGINE=whisper`, accent-robust but
heavier); `JARVIS_WAKE_ENGINE=oww` uses the lighter openWakeWord model instead
(`JARVIS_CAPTURE_ID` picks the mic for whisper-stream). Replays use the neural Piper voice
when installed in `~/jarvis/.venv`, otherwise the macOS `say` voice.

## Tools

| Tool | Description |
| --- | --- |
| `get_time` | Current date/time |
| `list_apps` | Installed macOS apps |
| `open_app` | Open an app by name |
| `open_url` | Open a web page in the browser |
| `list_open_apps` / `focus_app` / `quit_app` | See, focus or quit running apps |
| `browser_tabs` | List / open / switch / close browser tabs |
| `type_text` | Type text into the active app |
| `run_applescript` | Run arbitrary AppleScript (powerful escape hatch) |
| `press_keys` | Press shortcuts/keys in the active app (`cmd+f`, `enter`, `tab`…) |
| `click_at` | Click at screen coordinates |
| `read_screen` | Read the text on screen (screenshot + OCR with positions) |
| `get_clipboard` / `set_clipboard` | Read / write the clipboard |
| `set_volume` | Set volume 0–100 |
| `search_files` | Find files by name (Spotlight) |
| `read_file` | Read a text file from disk |
| `notify` | Show a macOS notification |
| `get_battery` | Battery status |
| `get_weather` | Short weather report |
| `lock_screen` | Lock the screen |
| `take_screenshot` | Save a screenshot |
| `remember` / `list_facts` / `forget_fact` | Manage stored facts |
| `search_memory` | Search past conversation messages |

Facts you set with `remember` are injected into future conversations.

## Environment overrides

- `JARVIS_BASE` — Ollama base URL (default `http://127.0.0.1:11434`)
- `JARVIS_MODEL` — model name (default `qwen3:8b`)
- `JARVIS_WHISPER_MODEL` — whisper model path
- `JARVIS_VOICE` — `say` voice used as fallback (default `Siri`)
- `JARVIS_PIPER` / `JARVIS_PIPER_MODEL` — Piper binary and voice model (default `~/.venv/bin/piper` and `~/jarvis/models/en_US-ryan-high.onnx`); when present, replies are spoken with the neural Piper voice instead of `say`
- `JARVIS_THINK` — `true` lets qwen3 "think" before answering (slower; default `false`)

## Testing without the model

A mock Ollama server is included for tool-loop testing:

```bash
node ~/jarvis/scripts/mock-llm.mjs
# prints its port, then answers scripted tool calls
printf 'what time is it?\n' | JARVIS_BASE=http://127.0.0.1:<port> node ~/jarvis/jarvis.mjs chat
```

The mock returns a `get_time` tool call for "…what time…" and a `remember` tool call for "…boss…".

## Permissions (macOS)

- **Camera / Microphone** - for the webcam and the mic helper.
- **Accessibility** (System Settings > Privacy & Security > Accessibility) - for
  `press_keys`, `click_at`, `type_text` and other UI scripting.
- **Screen Recording** - for `read_screen` (screenshot + OCR).
- **Automation** - macOS will prompt the first time Jarvis controls an app
  (Brave, Safari, Notes, System Events...). Allow it.

## Next steps

- Calendar/reminders access (AppleScript/automation permissions)
- Phone calls and messages (Twilio/Vapi)
- Wake word / global hotkey
- More tools (files, browser, etc.)
