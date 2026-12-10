import { Stretch } from "@soundtouchjs/core";

export const VOICE_SPEEDS = [1, 1.15, 1.25, 1.5] as const;

/** Stateful mono WSOLA processing. One instance belongs to one spoken reply. */
export class VoiceTempo {
  private readonly stretch: Stretch | null;
  private inputFrames = 0;
  private outputFrames = 0;
  private finished = false;

  constructor(
    readonly sampleRate: number,
    readonly speed: number,
  ) {
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000)
      throw new Error("Invalid voice sample rate.");
    if (!VOICE_SPEEDS.some((rate) => rate === speed))
      throw new Error("Choose a supported speaking speed.");
    this.stretch = speed === 1 ? null : new Stretch({ createBuffers: true, sampleRate });
    if (this.stretch) this.stretch.tempo = speed;
  }

  push(samples: Float32Array): Float32Array {
    if (this.finished) throw new Error("This spoken reply has already finished.");
    for (const sample of samples) {
      if (!Number.isFinite(sample)) throw new Error("Voice audio contains invalid samples.");
    }
    this.inputFrames += samples.length;
    if (!this.stretch) {
      this.outputFrames += samples.length;
      return samples.slice();
    }
    const stereo = new Float32Array(samples.length * 2);
    for (let index = 0; index < samples.length; index++) {
      stereo[index * 2] = samples[index]!;
      stereo[index * 2 + 1] = samples[index]!;
    }
    this.stretch.inputBuffer!.putSamples(stereo);
    this.stretch.process();
    return this.drain();
  }

  finish(): Float32Array {
    if (this.finished) return new Float32Array(0);
    this.finished = true;
    if (!this.stretch || this.inputFrames === 0) return new Float32Array(0);
    // Flush the WSOLA lookahead with silence, then emit only the duration
    // corresponding to actual input. Padding never extends the spoken reply.
    this.stretch.inputBuffer!.putSamples(new Float32Array(this.sampleRate));
    this.stretch.process();
    const remaining = Math.round(this.inputFrames / this.speed) - this.outputFrames;
    if (this.stretch.outputBuffer!.frameCount < remaining)
      throw new Error("Couldn't complete the sped-up voice audio.");
    const output = this.drain();
    this.stretch.clear();
    return output;
  }

  private drain(): Float32Array {
    const buffer = this.stretch!.outputBuffer!;
    const frames = Math.min(
      buffer.frameCount,
      Math.round(this.inputFrames / this.speed) - this.outputFrames,
    );
    if (frames <= 0) return new Float32Array(0);
    const stereo = new Float32Array(frames * 2);
    buffer.extract(stereo, 0, frames);
    buffer.receive(frames);
    const mono = new Float32Array(frames);
    for (let index = 0; index < frames; index++) mono[index] = stereo[index * 2]!;
    this.outputFrames += frames;
    return mono;
  }
}
