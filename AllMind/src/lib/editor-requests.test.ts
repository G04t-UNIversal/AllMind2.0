import { describe, expect, it } from "vitest";
import {
  beginMapRequest,
  cancelMapRequest,
  finishMapRequest,
  isMapRequestPending,
  ownsMapRequest,
} from "./editor-requests";
describe("map request ownership", () => {
  it("blocks duplicate turns across editor remounts and ignores another request's completion", () => {
    expect(beginMapRequest("request-map", "first")).toBe(true);
    expect(beginMapRequest("request-map", "second")).toBe(false);
    finishMapRequest("request-map", "second");
    expect(isMapRequestPending("request-map")).toBe(true);
    finishMapRequest("request-map", "first");
    expect(isMapRequestPending("request-map")).toBe(false);
  });

  it("aborts only the canceled map and keeps ownership of a replacement request", () => {
    const first = new AbortController();
    const other = new AbortController();
    beginMapRequest("cancel-map", "first", first);
    beginMapRequest("another-map", "other", other);
    cancelMapRequest("cancel-map");
    expect(first.signal.aborted).toBe(true);
    expect(other.signal.aborted).toBe(false);
    expect(beginMapRequest("cancel-map", "replacement")).toBe(true);
    expect(ownsMapRequest("cancel-map", "first")).toBe(false);
    finishMapRequest("cancel-map", "first");
    expect(ownsMapRequest("cancel-map", "replacement")).toBe(true);
    finishMapRequest("cancel-map", "replacement");
    finishMapRequest("another-map", "other");
  });
});
