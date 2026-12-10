import type { InquiryTurn } from "./editor-types";

export function spokenReply(turn: Pick<InquiryTurn, "answer" | "blocks">): string {
  let step = 0;
  const text = (
    turn.blocks?.length
      ? turn.blocks
          .map((block) => {
            if (block.type === "context")
              return `${block.title}. ${block.path.join(", then ")}. ${block.text}`;
            if (block.type === "step") return `Step ${++step}. ${block.title}. ${block.text}`;
            if (block.type === "text") return block.text;
            if (block.type === "example") return `For example. ${block.text}`;
            if (block.type === "diagram") return `There is a diagram on your map: ${block.title}.`;
            return "";
          })
          .join("\n\n")
      : turn.answer
  )
    .replace(/\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/g, " The formula is shown on your map. ")
    .replace(/\\\([^]*?\\\)|\$[^$\n]+\$/g, " the expression shown on your map ")
    .replace(
      /\\(?:ce|frac|sqrt|begin|mathrm|text)\b(?:\{[^{}]*\})*/g,
      " the notation shown on your map ",
    )
    .replace(/https?:\/\/\S+/g, "source linked on the map")
    .replace(/[*#`]/g, "")
    .trim();
  if (text.length <= 5800) return text;
  const part = text.slice(0, 5700);
  const boundary = Math.max(part.lastIndexOf(". "), part.lastIndexOf("。"), part.lastIndexOf("\n"));
  return `${part.slice(0, boundary > 4500 ? boundary + 1 : part.lastIndexOf(" "))}\nThe rest of this explanation is available on your map.`;
}

export function encodeWav(samples: Float32Array, sampleRate = 16000): ArrayBuffer {
  const data = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(data);
  const word = (offset: number, value: string) =>
    [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  word(0, "RIFF");
  view.setUint32(4, data.byteLength - 8, true);
  word(8, "WAVE");
  word(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, index) => {
    const clipped = Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));
    view.setInt16(44 + index * 2, clipped < 0 ? clipped * 32768 : clipped * 32767, true);
  });
  return data;
}

export function base64Audio(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}

export async function voiceEvents(
  path: "speak" | "transcribe",
  data: object,
  signal: AbortSignal,
  onEvent: (event: Record<string, unknown>) => Promise<void>,
) {
  const response = await fetch(`/api/voice/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "Couldn't reach local voice. Please try again.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Local voice returned no response.");
  const decoder = new TextDecoder();
  let buffer = "";
  let done = false;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line) as Record<string, unknown>;
        if (event["kind"] === "error") throw new Error(String(event["error"]));
        if (event["kind"] === "done") done = true;
        else await onEvent(event);
      }
    }
    if (!done) throw new Error("Local voice was interrupted. Please try again.");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
