import { describe, expect, it } from "vitest";
import { intakeText } from "./session-store";
import { TUTOR_INPUT_LIMITS, validateTutorInput } from "./tutor-input";

describe("tutor input validation", () => {
  it("accepts detailed learning notes longer than the old 800-character limit", () => {
    const intake = intakeText({
      level: "some",
      purpose: "Curiosity",
      focus: "Explain with examples. ".repeat(100),
    });
    expect(intake!.length).toBeGreaterThan(800);
    expect(
      validateTutorInput({ mode: "plan_subject", goal: "Organic chemistry", intake }),
    ).toMatchObject({ ok: true, data: { intake } });
  });

  it("allows the full focus form limit plus generated profile labels", () => {
    const intake = intakeText({
      level: "solid",
      purpose: "Prepare for an exam",
      focus: "x".repeat(TUTOR_INPUT_LIMITS.focus),
    });
    expect(validateTutorInput({ mode: "plan_subject", goal: "Organic chemistry", intake }).ok).toBe(
      true,
    );
  });

  it("returns a readable validation result rather than throwing a network-like error", () => {
    const result = validateTutorInput({
      mode: "plan_subject",
      goal: "Organic chemistry",
      intake: "x".repeat(TUTOR_INPUT_LIMITS.intake + 1),
    });
    expect(result).toEqual({
      ok: false,
      status: 400,
      message:
        "Your learning notes can be up to 9,000 characters. Please shorten it and try again.",
    });
    expect(JSON.stringify(result)).not.toContain("internet");
  });

  it("keeps invalid modes and missing goals out of the tutor", () => {
    expect(validateTutorInput({ mode: "execute", goal: "Organic chemistry" })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(validateTutorInput({ mode: "ask" })).toMatchObject({ ok: false, status: 400 });
  });
});

import { imageBytesMatchMime, TUTOR_IMAGE_LIMITS } from "./tutor-input";
const png = btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10));
describe("inquiry image boundary", () => {
  it("accepts an explicit inquiry and three bounded images", () => {
    expect(
      validateTutorInput({
        mode: "inquiry",
        goal: "Chemistry",
        answer: "Explain this",
        recent: "x".repeat(12000),
        images: Array.from({ length: 3 }, (_, i) => ({
          id: String(i),
          mime: "image/png",
          data: png,
        })),
      }).ok,
    ).toBe(true);
  });
  it.each([
    { id: "x", mime: "image/jpeg", data: png },
    { id: "x", mime: "image/png", data: "https://example.com/picture.png" },
    { id: "x", mime: "image/png", data: "data:image/png;base64," + png },
    { id: "x", mime: "image/png", data: png.slice(1) },
    { id: "x", mime: "image/svg+xml", data: btoa("<svg/>") },
  ])("rejects false MIME, URLs and malformed image data", (image) => {
    expect(
      validateTutorInput({ mode: "inquiry", goal: "Chemistry", images: [image] }),
    ).toMatchObject({ ok: false, status: 400 });
  });
  it("rejects more than three attachments", () => {
    expect(
      validateTutorInput({
        mode: "inquiry",
        goal: "Chemistry",
        images: Array.from({ length: 4 }, (_, i) => ({
          id: String(i),
          mime: "image/png",
          data: png,
        })),
      }).ok,
    ).toBe(false);
  });
  it("checks decoded bytes at the exact 2 MiB boundary", () => {
    const signature = atob(png);
    expect(
      imageBytesMatchMime(
        btoa(signature + "a".repeat(TUTOR_IMAGE_LIMITS.bytesEach - signature.length)),
        "image/png",
      ),
    ).toBe(true);
    expect(
      imageBytesMatchMime(
        btoa(signature + "a".repeat(TUTOR_IMAGE_LIMITS.bytesEach - signature.length + 1)),
        "image/png",
      ),
    ).toBe(false);
  });
  it("recognizes JPEG and WebP signatures", () => {
    expect(imageBytesMatchMime(btoa(String.fromCharCode(255, 216, 255, 0)), "image/jpeg")).toBe(
      true,
    );
    expect(imageBytesMatchMime(btoa("RIFF1234WEBP"), "image/webp")).toBe(true);
  });
});
