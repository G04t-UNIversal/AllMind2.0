import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Inquiry } from "@/lib/editor-types";
import type { Session } from "@/lib/session-store";
import { InquiryPanel } from "./InquiryPanel";

const mock = vi.hoisted(() => ({
  importMedia: vi.fn(),
  onDraft: vi.fn(),
  onSend: vi.fn(),
  onNew: vi.fn(),
  onSelect: vi.fn(),
}));
vi.mock("@/lib/media", () => ({ importMedia: mock.importMedia, MEDIA_LIMITS: { imageCount: 3 } }));
vi.mock("./MediaImage", () => ({
  MediaImage: ({ alt }: { alt: string }) => <div role="img" aria-label={alt} />,
}));
vi.mock("./ContentBlocks", () => ({
  ContentBlocks: ({ fallback }: { fallback: string }) => <div>{fallback}</div>,
}));

const inquiry = (text = "A follow-up I am still writing", images: string[] = []): Inquiry => ({
  id: "inquiry-one",
  title: "Why does this happen?",
  anchorNodeId: "root",
  createdAt: 1,
  turns: [
    {
      id: "turn-one",
      question: "Why does this happen?",
      answer: "A concrete explanation.",
      blocks: [],
      check: "How would you explain the cause to a friend?",
      imageIds: [],
      createdAt: 2,
    },
  ],
  draft: { text, imageIds: images, revision: 1 },
});
const session = (active: Inquiry): Session => ({
  id: "subject-one",
  goal: "Chemistry",
  restatedGoal: null,
  criteria: [],
  criteriaMet: [],
  createdAt: 0,
  updatedAt: 0,
  nodes: [],
  edges: [],
  counter: 0,
  pending: null,
  lastFeedback: null,
  wrap: null,
  inquiries: [active],
  activeInquiryId: active.id,
});
function panel(
  active: Inquiry,
  error: string | null = null,
  options: { busy?: boolean; readingExpanded?: boolean; onToggleReading?: () => void } = {},
) {
  return (
    <InquiryPanel
      session={session(active)}
      inquiry={active}
      busy={false}
      error={error}
      onDraft={mock.onDraft}
      onSend={mock.onSend}
      onNew={mock.onNew}
      onSelect={mock.onSelect}
      {...options}
    />
  );
}

beforeEach(() => {
  Object.values(mock).forEach((fn) => fn.mockReset());
});
afterEach(cleanup);

describe("question-led inquiry panel", () => {
  it("sends only on request and leaves the canonical draft untouched after an error", () => {
    render(panel(inquiry(), "Please try this question again."));
    expect(screen.getByText("A concrete explanation.")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Please try this question again.");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(mock.onSend).toHaveBeenCalledTimes(1);
    expect(mock.onDraft).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Your question or follow-up")).toHaveValue(
      "A follow-up I am still writing",
    );
  });

  it("reveals an optional check without sending it or overwriting a draft", () => {
    render(panel(inquiry()));
    expect(screen.queryByText("How would you explain the cause to a friend?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try a check" }));
    expect(screen.getByText("How would you explain the cause to a friend?")).toBeVisible();
    expect(mock.onSend).not.toHaveBeenCalled();
    expect(mock.onDraft).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Your question or follow-up")).toHaveValue(
      "A follow-up I am still writing",
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide check" }));
    expect(screen.queryByText("How would you explain the cause to a friend?")).toBeNull();
  });

  it("focuses an empty composer when the learner chooses a check", () => {
    render(panel(inquiry("")));
    fireEvent.click(screen.getByRole("button", { name: "Try a check" }));
    expect(screen.getByLabelText("Your question or follow-up")).toHaveFocus();
    expect(mock.onSend).not.toHaveBeenCalled();
  });

  it("sends an image-only question by button or keyboard", () => {
    render(panel(inquiry("", ["asset-one"])));
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.keyDown(screen.getByLabelText("Your question or follow-up"), {
      key: "Enter",
      ctrlKey: true,
    });
    expect(mock.onSend).toHaveBeenCalledTimes(2);
    expect(mock.onDraft).not.toHaveBeenCalled();
  });

  it("stores an explicitly chosen image before attaching its ID and never sends automatically", async () => {
    mock.importMedia.mockResolvedValue({ id: "local-asset" });
    const file = new File(["image"], "diagram.png", { type: "image/png" });
    render(panel(inquiry()));
    fireEvent.change(screen.getByLabelText("Attach image to question"), {
      target: { files: [file] },
    });
    await waitFor(() => expect(mock.onDraft).toHaveBeenCalledWith({ imageIds: ["local-asset"] }));
    expect(mock.importMedia).toHaveBeenCalledWith(file, "subject-one");
    expect(mock.onSend).not.toHaveBeenCalled();
  });

  it("removes a draft image without deleting or sending the question", () => {
    render(panel(inquiry("Keep this", ["asset-one"])));
    fireEvent.click(screen.getByRole("button", { name: "Remove attached image 1" }));
    expect(mock.onDraft).toHaveBeenCalledWith({ imageIds: [] });
    expect(mock.onSend).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Your question or follow-up")).toHaveValue("Keep this");
  });

  it("expands and returns to split reading without changing the draft or sending", () => {
    const active = inquiry("Keep this question", ["asset-one"]);
    const toggle = vi.fn();
    const view = render(panel(active, null, { onToggleReading: toggle }));
    fireEvent.click(screen.getByRole("button", { name: "Expand explanation" }));
    expect(toggle).toHaveBeenCalledTimes(1);
    view.rerender(panel(active, null, { readingExpanded: true, onToggleReading: toggle }));
    expect(screen.getByLabelText("Your question or follow-up")).toHaveValue("Keep this question");
    expect(screen.getByRole("img", { name: "Attached image 1" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Return to split view" }));
    expect(toggle).toHaveBeenCalledTimes(2);
    expect(mock.onDraft).not.toHaveBeenCalled();
    expect(mock.onSend).not.toHaveBeenCalled();
  });

  it("starts a completed explanation at the latest reply instead of its end", () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      value: scroll,
    });
    try {
      const active = inquiry();
      const view = render(panel(active));
      const transcript = screen.getByLabelText("Explanation content");
      Object.defineProperty(transcript, "scrollHeight", { configurable: true, value: 1200 });
      scroll.mockClear();
      view.rerender(panel(active, null, { busy: true }));
      expect(scroll).toHaveBeenLastCalledWith({ top: 1200, behavior: "smooth" });
      const completed = {
        ...active,
        turns: [
          ...active.turns,
          {
            ...active.turns[0]!,
            id: "turn-two",
            question: "A specialized follow-up",
            answer: "Start with its family.",
          },
        ],
      };
      view.rerender(panel(completed));
      expect(scroll).toHaveBeenLastCalledWith({ top: 0, behavior: "auto" });
      expect(scroll.mock.contexts.at(-1)).toBe(transcript);
      expect(screen.getByLabelText("Your question or follow-up")).toHaveValue(active.draft.text);
      expect(mock.onSend).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "scrollTo", original);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
    }
  });

  it("does not send Ctrl/Command Enter while an input method is composing", () => {
    render(panel(inquiry()));
    const composer = screen.getByLabelText("Your question or follow-up");
    fireEvent.keyDown(composer, { key: "Enter", ctrlKey: true, isComposing: true });
    fireEvent.keyDown(composer, { key: "Enter", metaKey: true, keyCode: 229 });
    expect(mock.onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(composer, { key: "Enter", ctrlKey: true });
    expect(mock.onSend).toHaveBeenCalledTimes(1);
    expect(composer).toHaveValue("A follow-up I am still writing");
  });
});
