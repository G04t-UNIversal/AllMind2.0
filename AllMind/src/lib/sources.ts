/** Uploaded textbooks/notes: extracted in the browser, stored in IndexedDB (too big for localStorage). */
export interface SourcePage {
  name: string;
  page: number;
  text: string;
}

const DB = "rootwork-sources";
const STORE = "subjects";
const cache = new Map<string, SourcePage[]>();

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function loadPages(subjectId: string): Promise<SourcePage[]> {
  if (cache.has(subjectId)) return cache.get(subjectId)!;
  const db = await open();
  const pages = await new Promise<SourcePage[]>((res, rej) => {
    const r = db.transaction(STORE).objectStore(STORE).get(subjectId);
    r.onsuccess = () => res((r.result as SourcePage[] | undefined) ?? []);
    r.onerror = () => rej(r.error);
  });
  cache.set(subjectId, pages);
  return pages;
}

export async function savePages(subjectId: string, pages: SourcePage[]): Promise<void> {
  const all = [...(await loadPages(subjectId)), ...pages];
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(all, subjectId);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  cache.set(subjectId, all);
}

export async function deletePages(subjectId: string): Promise<void> {
  cache.delete(subjectId);
  const db = await open();
  db.transaction(STORE, "readwrite").objectStore(STORE).delete(subjectId);
}

const words = (t: string) => t.toLowerCase().match(/[a-z\u00c0-\u024f0-9]{4,}/g) ?? [];

/** Top pages by simple keyword overlap with the query. */
export function rankPages(pages: SourcePage[], query: string, k = 3): SourcePage[] {
  const terms = new Set(words(query));
  if (!terms.size) return [];
  return pages
    .map((p) => {
      let score = 0;
      for (const w of words(p.text)) if (terms.has(w)) score++;
      return { p, score };
    })
    .filter((x) => x.score > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((x) => x.p);
}

export async function findExcerpts(subjectId: string, query: string): Promise<string | undefined> {
  try {
    const pages = await loadPages(subjectId);
    if (!pages.length) return undefined;
    const top = rankPages(pages, query);
    if (!top.length) return undefined;
    return top.map((p) => `[${p.name} p.${p.page}] ${p.text.slice(0, 2000)}`).join("\n\n").slice(0, 6800);
  } catch {
    return undefined;
  }
}

/** Extract pages + outline from a PDF or text file (browser only). */
export async function extractFile(file: File): Promise<{ pages: SourcePage[]; outline: string }> {
  const name = file.name.replace(/\.[^.]+$/, "");
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const pdfjs = await import("pdfjs-dist");
    const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages: SourcePage[] = [];
    const max = Math.min(doc.numPages, 1200);
    for (let i = 1; i <= max; i++) {
      const pg = await doc.getPage(i);
      const tc = await pg.getTextContent();
      const text = tc.items
        .map((it) => ("str" in it ? it.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (text) pages.push({ name, page: i, text });
    }
    let outline = "";
    try {
      const ol = await doc.getOutline();
      outline = (ol ?? [])
        .flatMap((o) => [o.title, ...(o.items ?? []).slice(0, 12).map((c) => `  ${c.title}`)])
        .join("\n");
    } catch {}
    if (!outline) outline = pages.slice(0, 12).map((p) => p.text).join(" ").slice(0, 3000);
    return { pages, outline: `${name}:\n${outline}`.slice(0, 4500) };
  }
  const raw = await file.text();
  const pages: SourcePage[] = [];
  for (let i = 0; i < raw.length; i += 3000) pages.push({ name, page: pages.length + 1, text: raw.slice(i, i + 3000) });
  const heads = raw.split("\n").filter((l) => /^(#|chapter|\d+(\.\d+)*\s)/i.test(l.trim())).slice(0, 60).join("\n");
  return { pages, outline: `${name}:\n${heads || raw.slice(0, 3000)}`.slice(0, 4500) };
}
