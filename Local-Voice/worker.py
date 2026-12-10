"""Private stdin/stdout worker for AllMind. No ports, files, or microphone access."""
import base64
import contextlib
import io
import json
import os
import math
import re
import sys
import wave

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"


def run():
    from manage import model_path
    import numpy as np
    import soundfile as sf
    import mlx.core as mx
    from speech_text import NEUTRAL_VOICE_STYLE, segment_speech_text, speech_language_and_voice

    models = {}

    def emit(message):
        sys.__stdout__.write(json.dumps(message, ensure_ascii=False) + "\n")
        sys.__stdout__.flush()

    # Never put library diagnostics on the JSON protocol stream.
    with contextlib.redirect_stdout(sys.stderr):
        for line in sys.stdin:
            request_id = None
            try:
                if len(line) > 3_000_000:
                    raise ValueError("Request too large")
                request = json.loads(line)
                request_id = request["id"]
                action = request["action"]
                if action == "transcribe":
                    raw = base64.b64decode(request["audio"], validate=True)
                    with wave.open(io.BytesIO(raw), "rb") as audio:
                        if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
                            raise ValueError("Expected mono 16 kHz PCM WAV")
                        if not 0 < audio.getnframes() <= 60 * 16000:
                            raise ValueError("Recording must be between zero and 60 seconds")
                        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").astype(np.float32) / 32768
                    if samples.size == 0 or np.max(np.abs(samples)) < 0.003:
                        emit({"id": request_id, "kind": "error", "code": "no_speech"})
                        continue
                    if "listening" not in models:
                        from mlx_audio.stt.utils import load_model
                        models["listening"] = load_model(model_path("listening"))
                    result = models["listening"].generate(samples, max_tokens=1024, verbose=False)
                    emit({"id": request_id, "kind": "transcript", "text": result.text[:12000]})
                elif action == "speak":
                    text = request["text"]
                    if not isinstance(text, str) or not 0 < len(text) <= 6000:
                        raise ValueError("Invalid speech text")
                    if "speaking" not in models:
                        from mlx_audio.tts.utils import load_model
                        models["speaking"] = load_model(model_path("speaking"))
                    segments = segment_speech_text(text, target_chars=180, max_chars=280)
                    if not segments:
                        raise ValueError("No speakable text")
                    language, voice = speech_language_and_voice(text)
                    # Reproducible, moderately sampled decoding. Greedy/very low
                    # temperature also degenerates on this checkpoint; tested .7.
                    mx.random.seed(42)
                    for segment in segments:
                        words = len(segment.split())
                        han = len(re.findall(r"[\u3400-\u9fff]", segment))
                        duration_limit = max(6.0, words / 1.3 + han / 2.5 + 3.0)
                        tokens = min(700, max(75, math.ceil(duration_limit * 12.5)))
                        duration = 0.0
                        for result in models["speaking"].generate(
                            text=segment, voice=voice, lang_code=language, max_tokens=tokens,
                            instruct=NEUTRAL_VOICE_STYLE,
                            temperature=0.7, top_p=1.0, repetition_penalty=1.05,
                            stream=True, streaming_interval=1.0, verbose=False,
                        ):
                            audio = np.asarray(result.audio)
                            duration += len(audio) / result.sample_rate
                            if not np.isfinite(audio).all():
                                raise ValueError("Invalid generated audio")
                            output = io.BytesIO()
                            sf.write(output, audio, result.sample_rate, format="WAV", subtype="PCM_16")
                            emit({"id": request_id, "kind": "audio", "audio": base64.b64encode(output.getvalue()).decode("ascii")})
                        # Do not silently carry a token-budget runaway into the
                        # next sentence or keep playing minutes of nonsense.
                        if duration >= tokens / 12.5 - 0.2:
                            emit({"id": request_id, "kind": "error", "code": "unstable_speech"})
                            break
                    else:
                        emit({"id": request_id, "kind": "done"})
                    continue
                else:
                    raise ValueError("Unknown action")
                emit({"id": request_id, "kind": "done"})
            except Exception as error:
                # Do not log recordings, transcripts, or lesson text.
                print(f"Local voice task failed: {type(error).__name__}", file=sys.stderr, flush=True)
                emit({"id": request_id, "kind": "error", "error": "Local voice failed. Try again, or check Local-Voice/README.md."})
