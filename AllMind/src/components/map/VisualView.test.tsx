import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VisualView } from "./VisualView";
import type { Visual } from "@/lib/tutor-types";
const visual = (query: string): Visual => ({
  kind: "image",
  title: "Illustration",
  query,
  tex: null,
  points: null,
  xLabel: null,
  yLabel: null,
});
const candidates = [1, 2].map((n) => ({
  url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/example${n}.png`,
  page: `https://commons.wikimedia.org/wiki/File:example${n}.png`,
  title: `Picture ${n}`,
  attribution: "Artist",
  license: "CC BY",
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const structures = [241, 242].map((cid) => ({
  url: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/PNG?image_size=300x300`,
  page: `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`,
  title: "Structure of benzene",
  attribution: "PubChem",
  license: "",
}));
describe("visual recovery", () => {
  it("tries the next matching picture when an image fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ candidates })));
    render(<VisualView v={visual("test")} />);
    const first = await screen.findByAltText("Picture 1");
    fireEvent.error(first);
    const second = await screen.findByAltText("Picture 2");
    fireEvent.load(second);
    expect(second).toHaveAttribute("src", candidates[1]!.url);
    expect(screen.getByText(/Artist · CC BY/)).toBeInTheDocument();
  });
  it("retries search failures and resets state when the query changes", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ candidates: [candidates[0]] }))
      .mockResolvedValueOnce(Response.json({ candidates: [] }));
    vi.stubGlobal("fetch", fetcher);
    const { rerender } = render(<VisualView v={visual("first")} />);
    await screen.findByText("The picture could not load. Your explanation is still available.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByAltText("Picture 1")).toBeInTheDocument();
    rerender(<VisualView v={visual("second")} />);
    await waitFor(() => expect(screen.queryByAltText("Picture 1")).not.toBeInTheDocument());
    expect(await screen.findByText(/No matching picture was found/)).toBeInTheDocument();
    expect(fetcher.mock.calls[2]![0]).toContain("query=second");
  });
  it("tries alternative PubChem structures, retries failures, and links the matched compound", async () => {
    const fetcher = vi
      .fn()
      .mockImplementation(async () => Response.json({ candidates: structures }));
    vi.stubGlobal("fetch", fetcher);
    render(<VisualView v={{ ...visual("benzene"), kind: "molecule" }} />);
    fireEvent.error(await screen.findByAltText("Structure of benzene"));
    expect(screen.getByAltText("Structure of benzene")).toHaveAttribute("src", structures[1]!.url);
    fireEvent.error(screen.getByAltText("Structure of benzene"));
    expect(screen.getByText(/could not load/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const image = await screen.findByAltText("Structure of benzene");
    expect(image).toHaveAttribute("src", structures[0]!.url);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]![0]).toContain("provider=pubchem");
    fireEvent.load(image);
    expect(screen.queryByText("Loading structure…")).toBeNull();
    expect(screen.getByRole("link", { name: "Structure from PubChem" })).toHaveAttribute(
      "href",
      structures[0]!.page,
    );
  });
  it("distinguishes an empty PubChem search from a failed lookup", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ candidates: [] }))
        .mockRejectedValueOnce(new Error("offline")),
    );
    render(<VisualView v={{ ...visual("benzene"), kind: "molecule" }} />);
    expect(await screen.findByText(/No matching structure was found/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/The structure for .* could not load/)).toBeInTheDocument();
    expect(screen.queryByText(/No matching structure/)).toBeNull();
  });
  it("moves past a stalled structure image and reports failure when all images time out", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => Response.json({ candidates: structures })),
    );
    await act(async () => {
      render(<VisualView v={{ ...visual("benzene"), kind: "molecule" }} />);
    });
    expect(screen.getByAltText("Structure of benzene")).toHaveAttribute("src", structures[0]!.url);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByAltText("Structure of benzene")).toHaveAttribute("src", structures[1]!.url);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByText(/could not load/)).toBeInTheDocument();
  });
  it("aborts a stalled PubChem search and allows retry", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(
      (_url: string, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    vi.stubGlobal("fetch", fetcher);
    await act(async () => {
      render(<VisualView v={{ ...visual("benzene"), kind: "molecule" }} />);
    });
    expect(screen.getByText("Finding structure…")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByText(/could not load/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
