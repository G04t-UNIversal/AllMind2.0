/** Public Commons/PubChem metadata only. No arbitrary hosts, model URLs, or credentials. */
export interface PublicVisualCandidate {
  url: string;
  page: string;
  title: string;
  attribution: string;
  license: string;
}
const cache = new Map<string, { expires: number; candidates: PublicVisualCandidate[] }>();
const MAX_CACHE = 64;
const TTL = 15 * 60_000;
function hasControlCharacters(value: string): boolean {
  // Searches are short; explicitly reject ASCII control characters without
  // using a control-character regular expression.
  return Array.from(value).some((character) => character.charCodeAt(0) < 32);
}

function plain(value: unknown, max = 180): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(
      /&(amp|quot|apos|lt|gt|nbsp);/g,
      (_, name: string) =>
        ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " })[name] ?? " ",
    )
    .replace(/&#(\d+);/g, (_, n: string) =>
      Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : " ",
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
function trustedImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      u.hostname === "upload.wikimedia.org" &&
      !u.username &&
      !u.password &&
      !u.port &&
      u.pathname.startsWith("/wikipedia/commons/") &&
      /\.(png|jpe?g|webp|gif)$/i.test(u.pathname)
      ? u.href
      : null;
  } catch {
    return null;
  }
}
function trustedPage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      u.hostname === "commons.wikimedia.org" &&
      !u.username &&
      !u.password &&
      !u.port &&
      decodeURIComponent(u.pathname).startsWith("/wiki/File:")
      ? u.href
      : null;
  } catch {
    return null;
  }
}
async function boundedJson(response: Response, allowNotFound = false) {
  if ((!response.ok && !(allowNotFound && response.status === 404)) || !response.body)
    throw new Error("metadata_unavailable");
  if (Number(response.headers.get("content-length")) > 600_000)
    throw new Error("metadata_too_large");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0,
    text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 600_000) throw new Error("metadata_too_large");
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function resolveCommonsVisuals(query: string): Promise<PublicVisualCandidate[]> {
  const q = query.trim();
  if (!q || q.length > 200 || hasControlCharacters(q)) throw new Error("invalid_query");
  const key = `commons:${q.toLocaleLowerCase("en-US")}`;
  const saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return saved.candidates;
  cache.delete(key);
  const endpoint = new URL("https://commons.wikimedia.org/w/api.php");
  endpoint.search = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: q,
    gsrnamespace: "6",
    gsrlimit: "6",
    prop: "imageinfo",
    iiprop: "url|mime|extmetadata",
    iiurlwidth: "700",
    format: "json",
    formatversion: "2",
  }).toString();
  const data = await boundedJson(
    await fetch(endpoint, {
      headers: {
        Accept: "application/json",
        "User-Agent": "AllMind/1.0 (local personal learning workspace)",
      },
      signal: AbortSignal.timeout(12_000),
      redirect: "error",
    }),
  );
  if (data?.error) throw new Error("metadata_unavailable");
  const pages = Array.isArray(data?.query?.pages)
    ? data.query.pages
    : Object.values(data?.query?.pages ?? {});
  const candidates: PublicVisualCandidate[] = [];
  for (const p of pages.sort(
    (a: { index?: number }, b: { index?: number }) => (a.index ?? 100) - (b.index ?? 100),
  )) {
    const info = p?.imageinfo?.[0];
    if (!info || !/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(String(info.mime))) continue;
    const url = trustedImage(info.thumburl) ?? trustedImage(info.url);
    const page = trustedPage(info.descriptionurl);
    if (!url || !page || candidates.some((candidate) => candidate.url === url)) continue;
    const metadata = info.extmetadata ?? {};
    candidates.push({
      url,
      page,
      title: plain(p.title?.replace(/^File:/, "")),
      attribution: plain(metadata.Artist?.value || metadata.Credit?.value),
      license: plain(metadata.LicenseShortName?.value, 100),
    });
  }
  while (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Date.now() + TTL, candidates });
  return candidates;
}

export async function resolvePubChemVisuals(query: string): Promise<PublicVisualCandidate[]> {
  const q = query.trim();
  if (!q || q.length > 200 || hasControlCharacters(q)) throw new Error("invalid_query");
  const key = `pubchem:${q.toLocaleLowerCase("en-US")}`;
  const saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return saved.candidates;
  cache.delete(key);
  const endpoint = new URL(
    `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(q)}/cids/JSON`,
  );
  const response = await fetch(endpoint, {
    headers: {
      Accept: "application/json",
      "User-Agent": "AllMind/1.0 (local personal learning workspace)",
    },
    signal: AbortSignal.timeout(12_000),
    redirect: "error",
  });
  const data = await boundedJson(response, true);
  let candidates: PublicVisualCandidate[];
  if (response.status === 404 && data?.Fault?.Code === "PUGREST.NotFound") candidates = [];
  else {
    const ids: unknown = data?.IdentifierList?.CID;
    if (
      response.status !== 200 ||
      !Array.isArray(ids) ||
      ids.length > 10_000 ||
      !ids.every((id) => Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647)
    )
      throw new Error("metadata_unavailable");
    candidates = [...new Set<number>(ids)].slice(0, 3).map((id) => ({
      url: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${id}/PNG?image_size=300x300`,
      page: `https://pubchem.ncbi.nlm.nih.gov/compound/${id}`,
      title: `Structure of ${q}`,
      attribution: "PubChem",
      license: "",
    }));
  }
  while (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Date.now() + TTL, candidates });
  return candidates;
}

export async function handleVisualsRequest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/visuals") return null;
  const headers = { "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" };
  if (request.method !== "GET")
    return Response.json(
      { error: "Use a visual search request." },
      { status: 405, headers: { ...headers, Allow: "GET" } },
    );
  const provider = url.searchParams.get("provider") ?? "commons";
  if (provider !== "commons" && provider !== "pubchem")
    return Response.json({ error: "Choose a supported visual source." }, { status: 400, headers });
  const query = url.searchParams.get("query")?.trim();
  if (!query || query.length > 200 || hasControlCharacters(query))
    return Response.json(
      { error: "Enter a visual search of up to 200 characters." },
      { status: 400, headers },
    );
  try {
    const candidates = await (
      provider === "pubchem" ? resolvePubChemVisuals : resolveCommonsVisuals
    )(query);
    return Response.json({ candidates, status: candidates.length ? "ok" : "empty" }, { headers });
  } catch {
    return Response.json(
      { error: "Picture search is unavailable. Please try again." },
      { status: 502, headers: { ...headers, "Cache-Control": "no-store" } },
    );
  }
}
