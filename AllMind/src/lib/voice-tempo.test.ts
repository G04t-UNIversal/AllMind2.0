import { describe, expect, it } from "vitest";
import { VoiceTempo, VOICE_SPEEDS } from "./voice-tempo";

const rate = 24000;
function tone(seconds: number, frequency = 220): Float32Array {
  return Float32Array.from(
    { length: Math.round(rate * seconds) },
    (_, index) => 0.4 * Math.sin((index * frequency * Math.PI * 2) / rate),
  );
}
function join(chunks: Float32Array[]): Float32Array {
  const output = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}
function render(samples: Float32Array, speed: number, chunkSize = samples.length): Float32Array {
  const processor = new VoiceTempo(rate, speed);
  const chunks: Float32Array[] = [];
  for (let index = 0; index < samples.length; index += chunkSize)
    chunks.push(processor.push(samples.subarray(index, index + chunkSize)));
  chunks.push(processor.finish());
  return join(chunks);
}
function frequency(samples: Float32Array): number {
  // Ignore the WSOLA lead/tail while measuring a known stationary signal.
  const start = Math.round(rate * 0.15),
    end = samples.length - start;
  let crossings = 0;
  for (let index = start + 1; index < end; index++)
    if (samples[index - 1]! <= 0 && samples[index]! > 0) crossings++;
  return (crossings * rate) / (end - start);
}

describe("pitch-preserving voice tempo", () => {
  it.each(VOICE_SPEEDS)("outputs exactly input duration divided by %sx", (speed) => {
    const input = tone(3.27);
    const output = render(input, speed, Math.round(rate * 0.96));
    expect(output.length).toBe(Math.round(input.length / speed));
    expect(output.every(Number.isFinite)).toBe(true);
  });

  it.each([1.25, 1.5])("preserves 220Hz pitch at %sx rather than raising it", (speed) => {
    const output = render(tone(3), speed, Math.round(rate * 0.96));
    expect(Math.abs(frequency(output) - 220)).toBeLessThan(2);
  });

  it("keeps the final voiced tail instead of dropping the lookahead", () => {
    const input = tone(2.5);
    input.fill(0, 0, rate * 2);
    const output = render(input, 1.5, Math.round(rate * 0.96));
    const tail = output.subarray(output.length - 2400, output.length - 1200);
    const rms = Math.sqrt(tail.reduce((sum, value) => sum + value * value, 0) / tail.length);
    expect(rms).toBeGreaterThan(0.15);
  });

  it("produces the same audio across arbitrary input boundaries", () => {
    const input = tone(3.13);
    const full = render(input, 1.25);
    const streamed = render(input, 1.25, 1271);
    expect(streamed).toEqual(full);
  });

  it("passes 1x through exactly and returns independent buffers", () => {
    const input = tone(0.5);
    const processor = new VoiceTempo(rate, 1);
    const output = processor.push(input);
    expect(output).toEqual(input);
    expect(output).not.toBe(input);
    expect(processor.finish()).toHaveLength(0);
  });

  it("flushes short and empty input without padding the duration", () => {
    expect(render(tone(0.03), 1.5, 31)).toHaveLength(480);
    const empty = new VoiceTempo(rate, 1.25);
    expect(empty.finish()).toHaveLength(0);
    expect(empty.finish()).toHaveLength(0);
    expect(() => empty.push(new Float32Array(10))).toThrow("already finished");
  });

  it("rejects invalid speed, rates, and samples", () => {
    expect(() => new VoiceTempo(rate, NaN)).toThrow("speaking speed");
    expect(() => new VoiceTempo(rate, 3)).toThrow("speaking speed");
    expect(() => new VoiceTempo(0, 1.25)).toThrow("sample rate");
    expect(() => new VoiceTempo(24000.5, 1.25)).toThrow("sample rate");
    const processor = new VoiceTempo(rate, 1.25);
    expect(() => processor.push(new Float32Array([NaN]))).toThrow("invalid samples");
  });
});
