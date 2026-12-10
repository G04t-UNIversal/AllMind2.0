import { useCallback, useEffect, useMemo, useState } from "react";
import katex from "katex";
import "katex/contrib/mhchem";
import "katex/dist/katex.min.css";
import type { Visual } from "@/lib/tutor-types";

export function VisualView({ v }: { v: Visual }) {
  return (
    <figure className="rounded-xl border bg-background p-3 text-[14px]">
      {v.kind === "formula" && v.tex && <Formula tex={v.tex} />}
      {v.kind === "chart" && <Chart v={v} />}
      {v.kind === "molecule" && v.query && <Molecule key={v.query} query={v.query} />}
      {v.kind === "image" && v.query && <WebImage key={v.query} query={v.query} />}
      <figcaption className="mt-2 text-center text-[12px] text-muted-foreground">
        {v.title}
      </figcaption>
    </figure>
  );
}
function Formula({ tex }: { tex: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex.slice(0, 4000), {
        displayMode: true,
        throwOnError: false,
        trust: false,
        strict: "warn",
        maxExpand: 300,
        maxSize: 10,
      });
    } catch {
      return null;
    }
  }, [tex]);
  if (!html) return <code className="block overflow-x-auto text-center text-[14px]">{tex}</code>;
  return (
    <div className="overflow-x-auto text-foreground" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
function Chart({ v }: { v: Visual }) {
  const pts = (v.points ?? [])
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .slice(0, 40)
    .sort((a, b) => a.x - b.x);
  if (pts.length < 2)
    return <p className="text-[12px] text-muted-foreground">Not enough data to draw this chart.</p>;
  const W = 340,
    H = 200,
    P = 42;
  const xs = pts.map((p) => p.x),
    ys = pts.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)],
    [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const sx = (x: number) => P + ((x - x0) / (x1 - x0 || 1)) * (W - P - 8);
  const sy = (y: number) => H - P - ((y - y0) / (y1 - y0 || 1)) * (H - P - 8);
  const d = pts
    .map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`)
    .join(" ");
  const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : +n.toFixed(2)).toString();
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mx-auto max-h-72 w-full text-foreground"
      role="img"
      aria-label={v.title}
    >
      <title>{v.title}</title>
      <line x1={P} y1={H - P} x2={W - 4} y2={H - P} stroke="currentColor" opacity={0.5} />
      <line x1={P} y1={4} x2={P} y2={H - P} stroke="currentColor" opacity={0.5} />
      <path d={d} fill="none" stroke="var(--primary)" strokeWidth={2.2} strokeLinejoin="round" />
      <text x={P} y={H - P + 14} fontSize={11} fill="currentColor">
        {fmt(x0)}
      </text>
      <text x={W - 4} y={H - P + 14} fontSize={11} textAnchor="end" fill="currentColor">
        {fmt(x1)}
      </text>
      <text x={P - 3} y={sy(y1) + 3} fontSize={11} textAnchor="end" fill="currentColor">
        {fmt(y1)}
      </text>
      <text x={P - 3} y={sy(y0)} fontSize={11} textAnchor="end" fill="currentColor">
        {fmt(y0)}
      </text>
      {v.xLabel && (
        <text x={(W + P) / 2} y={H - 5} fontSize={12} textAnchor="middle" fill="currentColor">
          {v.xLabel}
        </text>
      )}
      {v.yLabel && (
        <text
          x={12}
          y={(H - P) / 2}
          fontSize={12}
          textAnchor="middle"
          transform={`rotate(-90 12 ${(H - P) / 2})`}
          fill="currentColor"
        >
          {v.yLabel}
        </text>
      )}
    </svg>
  );
}
function Retry({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div
      role="status"
      className="rounded-lg bg-secondary/50 p-3 text-center text-[12px] text-muted-foreground"
    >
      <p>{message}</p>
      <button
        type="button"
        onClick={retry}
        className="mt-2 rounded-md border px-3 py-1 text-[12px] text-foreground hover:bg-background"
      >
        Try again
      </button>
    </div>
  );
}
function Molecule({ query }: { query: string }) {
  return <WebImage query={query} provider="pubchem" />;
}
interface Candidate {
  url: string;
  page: string;
  title: string;
  attribution: string;
  license: string;
}
function WebImage({
  query,
  provider = "commons",
}: {
  query: string;
  provider?: "commons" | "pubchem";
}) {
  const molecule = provider === "pubchem";
  const [attempt, setAttempt] = useState(0),
    [index, setIndex] = useState(0);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [state, setState] = useState<"searching" | "loading" | "ready" | "empty" | "error">(
    "searching",
  );
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    let active = true;
    setCandidates([]);
    setIndex(0);
    setState("searching");
    fetch(`/api/visuals?query=${encodeURIComponent(query)}${molecule ? "&provider=pubchem" : ""}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("lookup_failed");
        return response.json();
      })
      .then((data) => {
        if (!active) return;
        const values = Array.isArray(data.candidates) ? data.candidates.slice(0, 6) : [];
        setCandidates(values);
        setState(values.length ? "loading" : "empty");
      })
      .catch(() => {
        if (active) setState("error");
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [query, attempt, molecule]);
  const nextImage = useCallback(() => {
    if (index + 1 < candidates.length) {
      // A timeout and load error for the same image must advance only once.
      setIndex(index + 1);
      setState("loading");
    } else setState("error");
  }, [index, candidates.length]);
  useEffect(() => {
    if (state !== "loading") return;
    const timer = window.setTimeout(nextImage, 15_000);
    return () => clearTimeout(timer);
  }, [state, nextImage]);
  const retry = () => setAttempt((n) => n + 1);
  if (state === "searching")
    return (
      <p role="status" className="py-8 text-center text-[12px] text-muted-foreground">
        {molecule ? "Finding structure…" : "Finding a picture…"}
      </p>
    );
  if (state === "error")
    return (
      <Retry
        message={
          molecule
            ? `The structure for “${query}” could not load.`
            : "The picture could not load. Your explanation is still available."
        }
        retry={retry}
      />
    );
  if (state === "empty")
    return (
      <Retry
        message={`No matching ${molecule ? "structure" : "picture"} was found for “${query}”.`}
        retry={retry}
      />
    );
  const candidate = candidates[index];
  if (!candidate) return null;
  return (
    <div>
      {state === "loading" && (
        <p role="status" className="py-4 text-center text-[12px] text-muted-foreground">
          {molecule ? "Loading structure…" : "Loading picture…"}
        </p>
      )}
      <a href={candidate.page} target="_blank" rel="noreferrer">
        <img
          key={candidate.url}
          src={candidate.url}
          alt={candidate.title || query}
          className={`mx-auto ${molecule ? "max-h-56 mix-blend-multiply" : "max-h-72 rounded"} ${state === "loading" ? "hidden" : ""}`}
          onLoad={() => setState("ready")}
          onError={nextImage}
        />
      </a>
      <p className="mt-2 text-center text-[12px] text-muted-foreground">
        <a href={candidate.page} target="_blank" rel="noreferrer" className="underline">
          {molecule ? "Structure from PubChem" : "Wikimedia Commons"}
        </a>
        {!molecule && candidate.attribution && ` · ${candidate.attribution}`}
        {candidate.license && ` · ${candidate.license}`}
      </p>
    </div>
  );
}
