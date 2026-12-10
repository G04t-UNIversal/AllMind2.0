# AllMind Local Voice

This folder contains a separate local speech installation for your Mac. It does not change the AllMind app, saved maps, ChatGPT connection, system Python, or shell startup files.

## Everyday use

Double-click **Open Voice Tools.command** in Finder. Choose a number to see status, hear a sample, open your outputs, or run an installation check. Close the menu or choose **0** to exit. Standalone commands load models only during a task and release their memory when the task ends. They do not open network ports, start automatically, or record your microphone.

AllMind now connects these models through a private stdin/stdout worker (`worker.py`). Open your map and press the microphone, allow Chrome microphone access, speak, then press Finish. Review the transcript in the composer and press Send. Spoken replies turn on when you use the microphone; use the speaker button in the inquiry header to turn them on/off. Each saved reply also has a Listen button. Cancel/Stop ends capture, transcription, or playback. Leaving the inquiry stops its voice activity.

The app keeps models warm between requests and unloads the worker after five idle minutes. No extra service or Terminal window is required: starting AllMind is enough. The worker has no network listener and never writes recordings or generated speech to disk. Audio stays on this Mac; the recognized text becomes a normal draft and is sent to GPT only when you press Send. Recording is capped at 55 seconds. Spoken explanations are capped at 6,000 characters, with an explicit spoken pointer to the remaining map text when needed. This is turn-based voice, not continuous hands-free conversation.

For a faster speaking pace, use **Speaking speed** beside the speaker button in AllMind. The default is **1.25×**; **1.5×** is faster, and **1×** restores the original pace. Stop current playback before changing the setting. Your browser remembers the choice. Pitch-preserving processing happens locally in the browser and requires no extra Python/model installation.

## What is installed

| Component | Purpose | Where it lives |
| --- | --- | --- |
| Python 3.12 | Runs the speech software | `.runtime/python/` |
| MLX-Audio and dependencies | Runs models using Apple Silicon | `.venv/` |
| Qwen3-ASR 1.7B, 8-bit | Converts recorded speech into text | `.runtime/cache/huggingface/hub/` |
| Qwen3-TTS 1.7B CustomVoice, 4-bit | Converts text into speech | `.runtime/cache/huggingface/hub/` |
| Download/build cache | Helps reinstall dependencies | `.runtime/cache/uv/` |
| Generated audio and transcripts | Your local test results | `outputs/` |
| Dependency lock | Exact software versions | `uv.lock` |
| Model lock | Exact model repository revisions | `models.lock.json` |

Folders beginning with a dot are hidden in Finder. Press **Command+Shift+.** to show them. Download sizes are roughly 2.46 GB for listening and 2.31 GB for speaking; the complete installation needs additional space for Python and dependencies. Runtime memory use is higher than model download size.

## Terminal commands (optional)

Open Terminal and enter:

```sh
cd "/Users/yuyangweng/Documents/Anti-Codex/AllMind/Local-Voice"
```

Then use one of these:

```sh
./voice status
./voice speak "Explain amides one step at a time." --play
./voice speak "我们一步一步来学习。" --voice Vivian --language Chinese --play
./voice transcribe "/absolute/path/to/question.wav"
./voice self-test
```

For transcription, type `./voice transcribe `, drag an audio file from Finder into Terminal, then press Return. A short WAV recording is a good first test. This command reads that file locally; it does not record your microphone or submit its transcript to GPT. You can specify `--language English` or `--language Chinese`, or omit it for automatic detection. Transcripts are model predictions and may need correction, especially technical terms.

**Stop a running task:** press **Control+C** in its Terminal window. Completed outputs and model downloads are retained. A stopped download can be resumed with `./voice download`.

## Downloads, privacy, and credentials

`./voice download` is the explicit network-enabled model download command. It downloads only the two listed public repositories at their recorded immutable revisions. It requests model data/tokenizer files, not repository Python scripts. No Hugging Face account or API key is required; implicit token use and Hugging Face telemetry are disabled in the launcher.

Speaking and transcription load local snapshots with Hugging Face/Transformers offline mode enabled. Nothing in this tool calls GPT. When integrated later, the recognized text would go to the existing GPT tutor only through that app's deliberate submission flow. The models do not provide GPT reasoning themselves.

## Reinstalling and updating

`./voice install` restores the exact dependency versions in `uv.lock` using the existing `uv` tool on your Mac. `./voice download` restores the recorded model revisions. Neither command deliberately upgrades versions. There are no automatic updates.

Treat upgrades as a maintenance task: keep the existing lock files, test the proposed update in a separate environment, run the same voice/transcription check, then adopt it if it works. Avoid running random global `pip install` commands or following Windows/CUDA setup instructions on this Mac.

## Removing it

Close the Voice Tools menu and stop any running task first. Copy any audio/transcripts you want to keep out of `outputs/`. Move the entire **Local-Voice** folder to Trash using Finder. This removes this setup's Python, environment, downloaded models, and outputs together; the sibling **AllMind** app and its saved maps are separate. The pre-existing `uv` tool is not part of this folder and remains installed.

## Troubleshooting

- **Download interrupted:** run `./voice download` again. Completed model blobs are reused.
- **Model not ready:** run `./voice download`, then `./voice status`.
- **Software missing:** run `./voice install` to restore the locked environment.
- **First generation takes a while:** standalone commands reload the model for each task. AllMind keeps models warm for five idle minutes and streams speech as it is generated; cold starts can still take several seconds.
- **No sound:** open the generated WAV in `outputs/`, check your Mac's output device/volume, and try the sample again.
- **Permission or security prompt:** read the named application and requested access. This setup does not need microphone permission for file-based tests. Do not disable Mac security protections.

Official references: [MLX-Audio](https://github.com/Blaizzy/mlx-audio), [Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR), [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS).

## Installation verification — November 1, 2026

Verified on this M5 Pro with 24 GB memory using Python 3.12.14, MLX-Audio 0.6.3, MLX 0.32.4, and Transformers 5.22.1. Both models ran from local snapshots with offline mode enabled. The generated sample, “Hello. Let us explore your question step by step.”, was transcribed exactly. This is a functional installation check, not a microphone/accent accuracy benchmark or subjective voice-quality assessment.

The first speech task took 18.93 seconds including model load/initialization to produce 5.36 seconds of audio; transcription took 2.29 seconds including load. These are single-run measurements. The current launcher reloads models per task, so do not expect instant live conversation from it. Future app integration should measure warm-model and streaming performance before promising conversational latency.

The speech library emitted a Transformers model-type warning, but completed synthesis with valid audio and an exact round-trip transcript. The warning is retained as an upstream compatibility observation rather than suppressed. The setup does not alter upstream model/library code.

### Speech reliability correction

The first short installation check did not establish reliability for long explanations. The original app worker passed a whole response to Qwen CustomVoice with automatic language selection; longer tests reproduced stretched/degenerate audio. The corrected app worker uses sentence groups (up to 280 characters), explicit English/Ryan or predominantly Chinese/Vivian, moderate sampling (temperature 0.7), reproducible sampling initialization, and text-derived output budgets. Very low temperature/greedy decoding also failed in testing and is not used. The browser buffers 1.6 seconds before beginning a live stream and re-buffers on underruns. Sentence grouping and per-passage output guards apply to AllMind's worker. The standalone `./voice speak` utility also uses the shared neutral style, reproducible initialization, and moderate sampling settings described below.

Three synthetic English passages (amides, ice, carbonyls) were tested through the corrected worker and transcribed locally. Normalized character similarity was 1.0, 1.0, and 0.996. First audio measured 1.38 seconds on the first task of that run and 0.21 seconds on warm tasks, before browser buffering; these are small local checks, not guarantees for every passage or a multilingual benchmark.

### Neutral delivery

The shared `NEUTRAL_VOICE_STYLE` in `speech_text.py` conditions every app speech passage and standalone speaking test with the same calm, matter-of-fact instruction: even conversational pitch, steady volume, natural pauses, restrained emphasis, and consistent delivery. It is passed as the model's separate `instruct` argument, not inserted into the explanation. Existing Ryan/English and Vivian/Chinese presets, bounded app passages, 0.7 sampling, and browser speaking-speed settings remain in place. No new model or retraining is involved.

An English comparison used the same multi-passage text with original Ryan, neutral Ryan, and neutral Aiden. All three preserved the intended words in local round-trip transcription. A rough pitch estimator found a narrower 10th–90th percentile range for neutral Ryan in that sample, so Ryan remains the default. Pitch measurements and transcripts cannot establish whether a voice feels comfortable or emotionally consistent; evaluate the listening sample and actual explanations. Tone instructions guide generation rather than guaranteeing fixed intonation. Chinese style propagation has a protocol test; no subjective Chinese listening comparison has been established.
