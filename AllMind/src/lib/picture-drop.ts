/** Files and public web pictures can be placed without sending anything to the tutor. */
export type PictureDrop =
  | { kind: "files"; files: File[] }
  | { kind: "url"; url: string }
  | { kind: "unsupported"; message: string }
  | { kind: "none" };

type PictureTransfer = Pick<DataTransfer, "files" | "items" | "types" | "getData">;

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_DRAG_TEXT = 65_536;
const SAVE_FILE_MESSAGE = "Save the picture and drag its PNG, JPEG, or WebP file here.";
const SUPPORTED_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const IMAGE_EXTENSION = /\.(png|jpe?g|webp)$/i;

function transferText(transfer: PictureTransfer, type: string): string {
  try {
    return transfer.getData(type).slice(0, MAX_DRAG_TEXT);
  } catch {
    // Drag metadata is protected by some browsers until the drop happens.
    return "";
  }
}

function decodeEntities(value: string): string {
  return value.replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const code = /^#x/i.test(entity)
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" }[entity.toLowerCase()] ?? match;
  });
}

function htmlImageSource(html: string): string | null {
  // Read only an image src attribute; never render the dragged HTML or load its other resources.
  const image = html.match(/<img\b[^>]*\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const source = image?.[1] ?? image?.[2] ?? image?.[3];
  return source === undefined ? null : decodeEntities(source).trim();
}

function hasImageExtension(value: string): boolean {
  try {
    return IMAGE_EXTENSION.test(decodeURIComponent(new URL(value).pathname));
  } catch {
    return false;
  }
}

function isPrivateIpv4(host: string): boolean {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a = 0, b = 0, c = 0] = host.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function publicPictureUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(SAVE_FILE_MESSAGE);
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    value.length > 8192 ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !host.includes(".") ||
    host.includes(":") ||
    /(?:^|\.)(localhost|local|internal|home|lan|test|invalid)$/.test(host) ||
    isPrivateIpv4(host) ||
    [...url.searchParams.keys()].some((key) =>
      /(?:^|[_-])(token|signature|sig|password|passwd|authorization|credential|secret|api.?key|access.?key|session|jwt)(?:[_-]|$)/i.test(
        key,
      ),
    )
  )
    throw new Error(SAVE_FILE_MESSAGE);
  url.hash = "";
  return url.href;
}

/** Drag-over cannot always read payloads, so recognize browser image transfer formats provisionally. */
export function isPictureDrag(transfer: PictureTransfer): boolean {
  const types = Array.from(transfer.types ?? []);
  if (
    types.includes("Files") ||
    Array.from(transfer.items ?? []).some((item) => item.kind === "file")
  )
    return true;
  if (types.includes("text/html") || types.includes("text/uri-list")) return true;
  return hasImageExtension(transferText(transfer, "text/plain").trim());
}

/** Prefer real file bytes over text metadata, including browsers that expose only DataTransfer.items. */
export function readPictureDrop(transfer: PictureTransfer): PictureDrop {
  const files = Array.from(transfer.files ?? []);
  if (!files.length) {
    for (const item of Array.from(transfer.items ?? [])) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (files.length) return { kind: "files", files };

  const image = htmlImageSource(transferText(transfer, "text/html"));
  const uri = transferText(transfer, "text/uri-list")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#") && hasImageExtension(line));
  const plain = transferText(transfer, "text/plain").trim();
  const source = image ?? uri ?? (hasImageExtension(plain) ? plain : null);
  if (source === null) return { kind: "none" };
  try {
    return { kind: "url", url: publicPictureUrl(source) };
  } catch (error) {
    return {
      kind: "unsupported",
      message: error instanceof Error ? error.message : SAVE_FILE_MESSAGE,
    };
  }
}

function imageFileName(url: string, mime: string): string {
  let last = "";
  try {
    last = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    // Use the neutral name below for unusual URL paths.
  }
  const base = IMAGE_EXTENSION.test(last)
    ? last.replace(IMAGE_EXTENSION, "").replace(/[_]+/g, " ")
    : "Imported picture";
  const safe =
    Array.from(base)
      .filter((character) => character.charCodeAt(0) >= 32)
      .join("")
      .replace(/[<>:"/\\|?*]/g, "-")
      .trim()
      .slice(0, 100) || "Imported picture";
  return `${safe}.${mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png"}`;
}

/** Import public CORS-enabled pictures anonymously; sites that block this can still be imported as files. */
export async function fetchDroppedPicture(value: string): Promise<File> {
  const url = publicPictureUrl(value);
  let response: Response;
  try {
    response = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error(`Couldn't import this web picture directly. ${SAVE_FILE_MESSAGE}`);
  }
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!response.ok || !response.body || !SUPPORTED_MIMES.has(mime)) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`This link didn't provide a PNG, JPEG, or WebP picture. ${SAVE_FILE_MESSAGE}`);
  }
  if (Number(response.headers.get("content-length")) > MAX_BYTES) {
    void response.body.cancel().catch(() => {});
    throw new Error("Choose an image smaller than 10 MB.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value: chunk, done } = await reader.read();
      if (done) break;
      total += chunk.byteLength;
      if (total > MAX_BYTES) throw new Error("Choose an image smaller than 10 MB.");
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("10 MB")) throw error;
    throw new Error(`The picture download was interrupted. ${SAVE_FILE_MESSAGE}`);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!total) throw new Error(`The picture was empty. ${SAVE_FILE_MESSAGE}`);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new File([bytes.buffer], imageFileName(url, mime), { type: mime });
}
