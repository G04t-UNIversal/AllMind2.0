"""Explicit-download, offline-inference speech utilities. No microphone or server."""
import argparse
from difflib import SequenceMatcher
from datetime import datetime, timezone
from importlib.metadata import version
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
MANIFEST = ROOT / "models.lock.json"
MODELS = {
    "listening": "mlx-community/Qwen3-ASR-1.7B-8bit",
    "speaking": "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-4bit",
}
MODEL_FILES = ["*.json", "*.safetensors", "*.txt", "*.model", "*.tiktoken", "*.jinja", "README.md", "LICENSE*"]


def read_manifest():
    return json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}


def model_path(role):
    from huggingface_hub import snapshot_download

    entry = read_manifest().get(role)
    if not entry or entry["repository"] != MODELS[role]:
        raise RuntimeError(f"{role.title()} model missing. Run ./voice download.")
    return Path(snapshot_download(
        MODELS[role], revision=entry["revision"], local_files_only=True, token=False,
        allow_patterns=MODEL_FILES,
    ))


def download():
    from huggingface_hub import HfApi, snapshot_download

    entries = read_manifest()
    for role, repository in MODELS.items():
        entry = entries.get(role)
        if entry and entry["repository"] != repository:
            raise RuntimeError("Model manifest does not match the approved model list.")
        revision = entry["revision"] if entry else HfApi(token=False).model_info(repository).sha
        # Record the immutable revision before downloading so interrupted downloads resume it.
        entries[role] = {"repository": repository, "revision": revision}
        temporary = MANIFEST.with_suffix(".tmp")
        temporary.write_text(json.dumps(entries, indent=2) + "\n")
        temporary.replace(MANIFEST)
        print(f"Downloading {role}: {repository} at {revision}", flush=True)
        snapshot_download(
            repository, revision=revision, token=False, max_workers=4,
            allow_patterns=MODEL_FILES,
        )
    print("Both models downloaded. Inference commands work offline.")


def offline():
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"


def output_path(prefix, suffix):
    folder = ROOT / "outputs"
    folder.mkdir(exist_ok=True)
    return folder / f"{prefix}-{datetime.now().strftime('%Y%m%d-%H%M%S-%f')}.{suffix}"


def speak(text, voice="Ryan", language="English", play=False):
    offline()
    from mlx_audio.tts.utils import load_model
    import mlx.core as mx
    from speech_text import NEUTRAL_VOICE_STYLE
    import numpy as np
    import soundfile as sf

    started = time.perf_counter()
    model = load_model(model_path("speaking"))
    mx.random.seed(42)
    chunks = []
    sample_rate = None
    for result in model.generate(text=text, voice=voice, lang_code=language, max_tokens=1024,
                                 instruct=NEUTRAL_VOICE_STYLE, temperature=0.7,
                                 top_p=1.0, repetition_penalty=1.05):
        chunks.append(np.asarray(result.audio))
        sample_rate = result.sample_rate
    if not chunks:
        raise RuntimeError("The model returned no audio.")
    audio = np.concatenate(chunks)
    if not np.isfinite(audio).all() or not np.any(audio):
        raise RuntimeError("The generated audio is empty or invalid.")
    path = output_path("speech", "wav")
    sf.write(path, audio, sample_rate)
    report = {"file": str(path), "duration_seconds": round(len(audio) / sample_rate, 2),
              "generation_seconds_including_load": round(time.perf_counter() - started, 2)}
    path.with_suffix(".json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    if play:
        subprocess.run(["/usr/bin/afplay", str(path)], check=True)
    return path, report


def transcribe(path, language=None):
    path = Path(path).expanduser().resolve(strict=True)
    offline()
    from mlx_audio.stt.utils import load_model

    started = time.perf_counter()
    model = load_model(model_path("listening"))
    result = model.generate(str(path), language=language, max_tokens=1024)
    destination = output_path("transcript", "txt")
    destination.write_text(result.text + "\n")
    report = {"text": result.text, "file": str(destination),
              "transcription_seconds_including_load": round(time.perf_counter() - started, 2)}
    destination.with_suffix(".json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return report


def status():
    print(f"Installation: {ROOT}\nPython: {sys.version.split()[0]}")
    for package in ["mlx-audio", "mlx", "transformers", "huggingface-hub"]:
        print(f"{package}: {version(package)}")
    for role in MODELS:
        try:
            path = model_path(role)
            if not list(path.glob("*.safetensors")):
                raise RuntimeError("Missing model weights")
            print(f"{role.title()}: installed\n  {path}")
        except Exception as error:
            print(f"{role.title()}: not ready ({type(error).__name__})")
    print("Standalone commands do not record your microphone or open network ports.")
    print("AllMind can run a private warm worker while using voice; it unloads after 5 idle minutes.")


def self_test():
    # Separate processes release the first model before loading the second.
    expected = "Hello. Let us explore your question step by step."
    before = set((ROOT / "outputs").glob("speech-*.wav"))
    subprocess.run([str(ROOT / "voice"), "speak", expected], check=True)
    generated = set((ROOT / "outputs").glob("speech-*.wav")) - before
    if len(generated) != 1:
        raise RuntimeError("Could not identify the generated test recording.")
    source = generated.pop()
    before_transcripts = set((ROOT / "outputs").glob("transcript-*.txt"))
    subprocess.run([str(ROOT / "voice"), "transcribe", str(source), "--language", "English"], check=True)
    transcripts = set((ROOT / "outputs").glob("transcript-*.txt")) - before_transcripts
    if len(transcripts) != 1:
        raise RuntimeError("Could not identify the test transcript.")
    transcript = transcripts.pop().read_text().strip()
    normalize = lambda text: re.sub(r"[^a-z0-9 ]", "", text.lower()).strip()
    similarity = SequenceMatcher(None, normalize(expected), normalize(transcript)).ratio()
    if similarity < 0.85:
        raise RuntimeError(f"Test transcript differed substantially from the sample: {transcript}")
    report = {"tested_at": datetime.now(timezone.utc).isoformat(), "expected_text": expected,
              "recognized_text": transcript, "text_similarity": round(similarity, 3),
              "synthetic_test_audio": str(source), "scope": "Offline synthesis and transcription; not a microphone or accent benchmark",
              "packages": {name: version(name) for name in ["mlx-audio", "mlx", "transformers"]}}
    (ROOT / "outputs" / "installation-check.json").write_text(json.dumps(report, indent=2) + "\n")
    print("Installation test completed. Inspect the transcript and listen to the WAV to assess quality.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ["download", "status", "self-test", "worker"]:
        commands.add_parser(name)
    speaker = commands.add_parser("speak")
    speaker.add_argument("text")
    speaker.add_argument("--voice", default="Ryan")
    speaker.add_argument("--language", default="English")
    speaker.add_argument("--play", action="store_true")
    listener = commands.add_parser("transcribe")
    listener.add_argument("audio")
    listener.add_argument("--language", default=None)
    args = parser.parse_args()
    if args.command == "download":
        download()
    elif args.command == "status":
        status()
    elif args.command == "self-test":
        self_test()
    elif args.command == "worker":
        from worker import run
        run()
    elif args.command == "speak":
        speak(args.text, args.voice, args.language, args.play)
    elif args.command == "transcribe":
        transcribe(args.audio, args.language)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Stopped. Downloaded models and completed outputs are retained.", file=sys.stderr)
        sys.exit(130)
    except Exception as error:
        print(f"Voice command failed: {error}", file=sys.stderr)
        sys.exit(1)
