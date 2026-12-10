import { useEffect, useRef, useState } from "react";
import { base64Audio, encodeWav, voiceEvents } from "@/lib/voice-client";
import { VoiceTempo } from "@/lib/voice-tempo";

const VOICE_SPEED_KEY = "allmind-voice-speed";
const speeds = [1, 1.15, 1.25, 1.5];

export type VoicePhase =
  "idle" | "permission" | "recording" | "transcribing" | "generating" | "playing";

export function useLocalVoice(contextKey: string, onTranscript: (text: string) => void) {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [turnId, setTurnId] = useState<string | null>(null);
  const [speed, updateSpeed] = useState(1.25);
  const speedRef = useRef(1.25);
  const setSpeed = (value: number) => {
    if (!speeds.includes(value)) return;
    speedRef.current = value;
    updateSpeed(value);
    try {
      localStorage.setItem(VOICE_SPEED_KEY, String(value));
    } catch {
      /* Storage is optional. */
    }
  };
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(VOICE_SPEED_KEY));
      if (speeds.includes(saved)) {
        speedRef.current = saved;
        updateSpeed(saved);
      }
    } catch {
      /* Keep the faster default when storage is unavailable. */
    }
  }, []);
  const phaseRef = useRef<VoicePhase>("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const recordingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const playbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearPlaybackQueue = useRef<(() => void) | null>(null);
  const sources = useRef(new Set<AudioBufferSourceNode>());
  const callback = useRef(onTranscript);
  callback.current = onTranscript;

  const transition = (next: VoicePhase) => {
    phaseRef.current = next;
    setPhase(next);
  };
  const unlock = () => {
    if (!audio.current || audio.current.state === "closed") audio.current = new AudioContext();
    void audio.current.resume().catch(() => {});
  };
  const stop = () => {
    generation.current++;
    clearTimeout(recordingTimer.current);
    clearTimeout(playbackTimer.current);
    clearPlaybackQueue.current?.();
    clearPlaybackQueue.current = null;
    const active = recorder.current;
    if (active) {
      active.onstop = null;
      if (active.state !== "inactive") active.stop();
    }
    recorder.current = null;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    request.current?.abort();
    request.current = null;
    sources.current.forEach((source) => {
      try {
        source.stop();
      } catch {
        /* already ended */
      }
    });
    sources.current.clear();
    transition("idle");
    setTurnId(null);
    setNotice(null);
  };
  useEffect(() => {
    // Navigation/context changes never deliver a transcript or speech to another inquiry.
    stop();
    setError(null);
    return () => {
      stop();
      void audio.current?.close().catch(() => {});
      audio.current = null;
    };
    // Only the inquiry identity controls this resource lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKey]);

  const record = async () => {
    stop();
    setError(null);
    const token = generation.current;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined")
        throw new Error(
          "Microphone recording isn't available. Open AllMind in Chrome at 127.0.0.1.",
        );
      unlock();
      transition("permission");
      const status = (await fetch("/api/voice/status").then((response) => response.json())) as {
        installed?: boolean;
        busy?: boolean;
      };
      if (token !== generation.current) return;
      if (!status.installed)
        throw new Error("Local voice isn't installed. Check the Local-Voice folder.");
      if (status.busy) throw new Error("Local voice is busy in another tab. Try again shortly.");
      const captured = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      if (token !== generation.current) {
        captured.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = captured;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const active = new MediaRecorder(captured, mimeType ? { mimeType } : undefined);
      recorder.current = active;
      const chunks: Blob[] = [];
      active.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      active.onerror = () => {
        stop();
        setError("Recording failed. Check your microphone and try again.");
      };
      active.onstop = () => {
        clearTimeout(recordingTimer.current);
        captured.getTracks().forEach((track) => track.stop());
        stream.current = null;
        recorder.current = null;
        if (token !== generation.current) return;
        transition("transcribing");
        void (async () => {
          const blob = new Blob(chunks, { type: active.mimeType });
          if (!blob.size || blob.size > 10 * 1024 * 1024)
            throw new Error("Recording was empty or too large. Try a shorter question.");
          const decoded = await audio.current!.decodeAudioData(await blob.arrayBuffer());
          if (decoded.duration < 0.3) throw new Error("Recording was too short. Please try again.");
          const renderer = new OfflineAudioContext(
            1,
            Math.min(Math.ceil(decoded.duration * 16000), 60 * 16000),
            16000,
          );
          const source = renderer.createBufferSource();
          source.buffer = decoded;
          source.connect(renderer.destination);
          source.start();
          const mono = await renderer.startRendering();
          if (token !== generation.current) return;
          const controller = new AbortController();
          request.current = controller;
          let text = "";
          await voiceEvents(
            "transcribe",
            { audio: base64Audio(encodeWav(mono.getChannelData(0))) },
            controller.signal,
            async (event) => {
              if (event["kind"] === "transcript") text = String(event["text"] ?? "").trim();
            },
          );
          if (token !== generation.current) return;
          if (!text) throw new Error("No speech was recognized. Please try again.");
          callback.current(text);
          setNotice("Review your transcript, then Send.");
          transition("idle");
        })().catch((reason: unknown) => {
          if (token !== generation.current) return;
          setError(
            reason instanceof Error ? reason.message : "Couldn't transcribe this recording.",
          );
          transition("idle");
        });
      };
      active.start(1000);
      transition("recording");
      recordingTimer.current = setTimeout(() => {
        if (active.state === "recording") active.stop();
      }, 55_000);
    } catch (reason) {
      if (token !== generation.current) return;
      stop();
      setError(
        reason instanceof DOMException && reason.name === "NotAllowedError"
          ? "Microphone access was denied. Allow it in Chrome's site controls, then try again."
          : reason instanceof Error
            ? reason.message
            : "Couldn't start the microphone.",
      );
    }
  };
  const finishRecording = () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  };
  const read = async (text: string, id: string) => {
    stop();
    setError(null);
    const token = generation.current;
    try {
      unlock();
      await audio.current!.resume();
      if (audio.current!.state !== "running")
        throw new Error("Press Listen on the reply to enable audio playback.");
      if (token !== generation.current) return;
      setTurnId(id);
      transition("generating");
      const controller = new AbortController();
      request.current = controller;
      const context = audio.current!;
      const queue: AudioBuffer[] = [];
      let queuedSeconds = 0;
      let endTime = context.currentTime;
      let buffering = true;
      let complete = false;
      let chunks = 0;
      const playbackSpeed = speedRef.current;
      let tempo: VoiceTempo | null = null;
      let sampleRate = 0;
      clearPlaybackQueue.current = () => {
        queue.length = 0;
        queuedSeconds = 0;
      };
      const pump = () => {
        clearTimeout(playbackTimer.current);
        if (token !== generation.current) return;
        const now = context.currentTime;
        if (endTime <= now + 0.01) buffering = true;
        // Accumulate a little audio before starting, and again after an
        // underrun. A completed short reply should still play immediately.
        if (buffering && queuedSeconds < 1.6 && !complete) {
          transition("generating");
          return;
        }
        if (queue.length) {
          buffering = false;
          // Keep the scheduled horizon bounded so Stop can release buffers
          // promptly even when synthesis is much faster than playback.
          while (queue.length && endTime - now < 6) {
            const decoded = queue.shift()!;
            queuedSeconds -= decoded.duration;
            const source = context.createBufferSource();
            source.buffer = decoded;
            source.connect(context.destination);
            sources.current.add(source);
            source.onended = () => {
              sources.current.delete(source);
              pump();
            };
            const start = Math.max(now + 0.08, endTime);
            source.start(start);
            endTime = start + decoded.duration;
          }
        }
        if (endTime > now + 0.01) {
          transition("playing");
          // AudioContext time, rather than wall-clock duration, determines
          // completion if Chrome temporarily suspends audio in the background.
          playbackTimer.current = setTimeout(
            pump,
            Math.max(25, Math.min(250, (endTime - now) * 1000)),
          );
        } else if (complete && !queue.length) {
          clearPlaybackQueue.current = null;
          transition("idle");
          setTurnId(null);
        } else {
          transition("generating");
        }
      };
      const enqueueSamples = (samples: Float32Array) => {
        if (!samples.length) return;
        const buffer = context.createBuffer(1, samples.length, sampleRate);
        buffer.getChannelData(0).set(samples);
        queue.push(buffer);
        queuedSeconds += buffer.duration;
      };
      await voiceEvents("speak", { text }, controller.signal, async (event) => {
        if (event["kind"] !== "audio" || token !== generation.current) return;
        const binary = atob(String(event["audio"]));
        const buffer = Uint8Array.from(binary, (char) => char.charCodeAt(0)).buffer;
        const decoded = await context.decodeAudioData(buffer);
        if (token !== generation.current) return;
        if (!Number.isFinite(decoded.duration) || decoded.duration <= 0)
          throw new Error("Local voice returned an empty audio segment. Please try again.");
        if (playbackSpeed === 1) {
          queue.push(decoded);
          queuedSeconds += decoded.duration;
        } else {
          if (!tempo) {
            sampleRate = decoded.sampleRate;
            tempo = new VoiceTempo(sampleRate, playbackSpeed);
          }
          enqueueSamples(tempo.push(decoded.getChannelData(0)));
        }
        chunks++;
        pump();
      });
      if (token !== generation.current) return;
      if (!chunks) throw new Error("Local voice returned no audio. Please try again.");
      if (tempo) enqueueSamples((tempo as VoiceTempo).finish());
      complete = true;
      pump();
    } catch (reason) {
      if (token !== generation.current) return;
      stop();
      setError(reason instanceof Error ? reason.message : "Couldn't read this reply aloud.");
    }
  };
  return {
    phase,
    error,
    notice,
    turnId,
    speed,
    setSpeed,
    record,
    finishRecording,
    read,
    stop,
    unlock,
    clearError: () => setError(null),
  };
}
