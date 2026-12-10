// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleVisualsRequest,
  resolveCommonsVisuals,
  resolvePubChemVisuals,
} from "./visuals.server";
const candidate = (overrides = {}) => ({
  title: "File:Learning diagram.png",
  index: 1,
  imageinfo: [
    {
      mime: "image/png",
      thumburl: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Diagram.png",
      descriptionurl: "https://commons.wikimedia.org/wiki/File:Diagram.png",
      extmetadata: {
        Artist: { value: '<a href="https://example.org">Ada Artist</a>' },
        LicenseShortName: { value: "CC BY 4.0" },
      },
      ...overrides,
    },
  ],
});

describe("public PubChem resolver", () => {
  it("encodes names, constructs trusted numeric CID URLs, limits candidates, and caches separately", async () => {
    const fetcher = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ IdentifierList: { CID: [2244, 2244, 1983, 241, 242] } }),
      );
    vi.stubGlobal("fetch", fetcher);
    const query = "pubchem-cache-regression/../name?url=https://evil.example";
    const result = await resolvePubChemVisuals(query);
    const [endpoint, options] = fetcher.mock.calls[0]!;
    expect(endpoint.origin).toBe("https://pubchem.ncbi.nlm.nih.gov");
    expect(endpoint.pathname).toBe(
      `/rest/pug/compound/name/${encodeURIComponent(query)}/cids/JSON`,
    );
    expect(endpoint.search).toBe("");
    expect(options.redirect).toBe("error");
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.headers).not.toHaveProperty("Authorization");
    expect(result).toHaveLength(3);
    expect(result[0]).toMatchObject({
      url: "https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/2244/PNG?image_size=300x300",
      page: "https://pubchem.ncbi.nlm.nih.gov/compound/2244",
      attribution: "PubChem",
    });
    expect(await resolvePubChemVisuals(query)).toEqual(result);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await resolveCommonsVisuals(query);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("distinguishes documented not-found responses from upstream failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(Response.json({ Fault: { Code: "PUGREST.NotFound" } }, { status: 404 })),
    );
    const empty = await handleVisualsRequest(
      new Request(
        "http://127.0.0.1:3000/api/visuals?provider=pubchem&query=missing-compound-regression",
      ),
    );
    expect(empty!.status).toBe(200);
    expect(await empty!.json()).toEqual({ candidates: [], status: "empty" });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { Fault: { Code: "PUGREST.ServerBusy", Message: "private upstream detail" } },
            { status: 503 },
          ),
        ),
    );
    const failed = await handleVisualsRequest(
      new Request(
        "http://127.0.0.1:3000/api/visuals?provider=pubchem&query=busy-compound-regression",
      ),
    );
    expect(failed!.status).toBe(502);
    expect(await failed!.text()).not.toContain("private upstream");
    expect(failed!.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    { IdentifierList: { CID: [0] } },
    { IdentifierList: { CID: [-1] } },
    { IdentifierList: { CID: ["2244"] } },
    { IdentifierList: { CID: [2_147_483_648] } },
    { IdentifierList: { CID: [2244, null] } },
    { IdentifierList: { CID: "https://evil.example" } },
    { Fault: { Code: "PUGREST.NotFound" } },
  ])(
    "rejects malformed or nonnumeric metadata instead of reporting no match (%j)",
    async (data) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(data)));
      await expect(resolvePubChemVisuals(`bad-compound-${JSON.stringify(data)}`)).rejects.toThrow();
    },
  );

  it("does not treat unrelated 404 failures as empty searches", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 404 })));
    await expect(resolvePubChemVisuals("bad-notfound-compound-regression")).rejects.toThrow();
  });

  it("rejects unknown providers before any upstream call", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const result = await handleVisualsRequest(
      new Request("http://127.0.0.1:3000/api/visuals?provider=https://evil.example&query=test"),
    );
    expect(result!.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
afterEach(() => vi.unstubAllGlobals());
describe("public Commons resolver", () => {
  it("uses only the trusted Commons endpoint and caches bounded public metadata", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ query: { pages: [candidate()] } }));
    vi.stubGlobal("fetch", fetcher);
    const result = await resolveCommonsVisuals("cache-regression-diagram");
    const [endpoint, options] = fetcher.mock.calls[0]!;
    expect(endpoint.origin + endpoint.pathname).toBe("https://commons.wikimedia.org/w/api.php");
    expect(endpoint.searchParams.get("gsrsearch")).toBe("cache-regression-diagram");
    expect(options.redirect).toBe("error");
    expect(options.headers).not.toHaveProperty("Authorization");
    expect(result[0]).toMatchObject({ attribution: "Ada Artist", license: "CC BY 4.0" });
    expect(await resolveCommonsVisuals("cache-regression-diagram")).toEqual(result);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects untrusted images and source links", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          query: {
            pages: [
              candidate({ thumburl: "https://evil.example/image.png" }),
              candidate({ descriptionurl: "javascript:alert(1)" }),
            ],
          },
        }),
      ),
    );
    expect(await resolveCommonsVisuals("bad-host-regression")).toEqual([]);
  });
  it("distinguishes no match from network failure without exposing upstream details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ query: { pages: [] } })));
    const empty = await handleVisualsRequest(
      new Request("http://127.0.0.1:3000/api/visuals?query=no-match-regression"),
    );
    expect(await empty!.json()).toEqual({ status: "empty", candidates: [] });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("private upstream details")));
    const failed = await handleVisualsRequest(
      new Request("http://127.0.0.1:3000/api/visuals?query=network-regression"),
    );
    expect(failed!.status).toBe(502);
    expect(await failed!.text()).not.toContain("private");
  });
  it("rejects oversized metadata and invalid searches", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("{}", { headers: { "Content-Length": "600001" } }));
    vi.stubGlobal("fetch", fetcher);
    await expect(resolveCommonsVisuals("oversized-metadata-regression")).rejects.toThrow();
    const bad = await handleVisualsRequest(
      new Request("http://127.0.0.1:3000/api/visuals?query=" + "x".repeat(201)),
    );
    expect(bad!.status).toBe(400);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
