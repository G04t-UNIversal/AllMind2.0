// @vitest-environment node
import { describe, expect, it } from "vitest";
import { rejectNonLocalRequest } from "./local-request.server";

describe("local app boundary", () => {
  it("allows the OpenAI callback to arrive as a cross-site navigation", () => {
    expect(
      rejectNonLocalRequest(
        new Request("http://127.0.0.1:3000/auth/callback?state=test", {
          headers: { "sec-fetch-site": "cross-site" },
        }),
      ),
    ).toBeNull();
  });
  it("allows same-origin tutor POST requests", () => {
    expect(
      rejectNonLocalRequest(
        new Request("http://127.0.0.1:3000/_serverFn/tutor", {
          method: "POST",
          headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
        }),
      ),
    ).toBeNull();
  });
  it.each(["http://localhost:3000/", "http://evil.example:3000/", "http://192.168.1.10:3000/"])(
    "rejects unexpected host %s",
    (url) => {
      expect(rejectNonLocalRequest(new Request(url))?.status).toBe(403);
    },
  );
  it("rejects Host-header rebinding", () => {
    expect(
      rejectNonLocalRequest(
        new Request("http://127.0.0.1:3000/", { headers: { host: "evil.example" } }),
      )?.status,
    ).toBe(403);
  });
  it.each(["https://evil.example", "null", ""])(
    "rejects foreign or missing POST origin %s",
    (origin) => {
      expect(
        rejectNonLocalRequest(
          new Request("http://127.0.0.1:3000/_serverFn/tutor", {
            method: "POST",
            headers: { origin },
          }),
        )?.status,
      ).toBe(403);
    },
  );
});
