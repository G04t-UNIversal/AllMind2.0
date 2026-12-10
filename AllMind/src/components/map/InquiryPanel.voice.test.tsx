import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Inquiry, InquiryTurn } from "@/lib/editor-types";
import type { Session } from "@/lib/session-store";
import { InquiryPanel } from "./InquiryPanel";

const voice = vi.hoisted(() => ({
  read: vi.fn(),
  stop: vi.fn(),
  unlock: vi.fn(),
  record: vi.fn(),
  finishRecording: vi.fn(),
  clearError: vi.fn(),
  speed: 1.25,
  setSpeed: vi.fn(),
  phase: "idle",
  error: null,
  notice: null,
  turnId: null as string | null,
  callback: null as null | ((text: string) => void),
}));
vi.mock("./useLocalVoice", () => ({
  useLocalVoice: (_key: string, callback: (text: string) => void) => {
    voice.callback = callback;
    return voice;
  },
}));
vi.mock("./MediaImage", () => ({ MediaImage: () => null }));
vi.mock("./ContentBlocks", () => ({
  ContentBlocks: ({ fallback }: { fallback: string }) => <p>{fallback}</p>,
}));
const turn = (id: string): InquiryTurn => ({
  id,
  question: "Why?",
  answer: "Because of density.",
  blocks: [],
  check: null,
  imageIds: [],
  createdAt: 1,
});
const inquiry = (id = "one", turns = [turn("old")]): Inquiry => ({
  id,
  title: "Ice",
  anchorNodeId: "root",
  createdAt: 0,
  draft: { text: "Keep my draft", imageIds: ["picture"], revision: 0 },
  turns,
});
const onDraft = vi.fn(),
  onSend = vi.fn();
function panel(active: Inquiry, busy = false) {
  const session = { id: "map", inquiries: [active] } as Session;
  return (
    <InquiryPanel
      session={session}
      inquiry={active}
      busy={busy}
      error={null}
      onDraft={onDraft}
      onSend={onSend}
      onNew={() => {}}
      onSelect={() => {}}
    />
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  voice.phase = "idle";
  voice.turnId = null;
});
afterEach(cleanup);

describe("voice inquiry integration", () => {
  it("changes speaking speed without sending or editing the question", () => {
    render(panel(inquiry()));
    const speed = screen.getByRole("combobox", { name: "Speaking speed" });
    expect(speed).toHaveValue("1.25");
    fireEvent.change(speed, { target: { value: "1.5" } });
    expect(voice.setSpeed).toHaveBeenCalledWith(1.5);
    expect(voice.read).not.toHaveBeenCalled();
    expect(onDraft).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  });
  it("requires stopping playback before changing speaking speed", () => {
    voice.turnId = "old";
    render(panel(inquiry()));
    const speed = screen.getByRole("combobox", { name: "Speaking speed" });
    expect(speed).toBeDisabled();
    expect(speed).toHaveAttribute("title", "Stop playback to change speaking speed");
  });
  it("does not read saved history on mount or when enabling spoken replies", () => {
    render(panel(inquiry()));
    fireEvent.click(screen.getByRole("button", { name: "Turn on spoken replies" }));
    expect(voice.read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Listen to reply" }));
    expect(voice.read).toHaveBeenCalledWith("Because of density.", "old");
    expect(onSend).not.toHaveBeenCalled();
  });
  it("reads a newly completed reply once and preserves explicit inquiry switching", async () => {
    const view = render(panel(inquiry()));
    fireEvent.click(screen.getByRole("button", { name: "Turn on spoken replies" }));
    const completed = inquiry("one", [turn("old"), turn("new")]);
    view.rerender(panel(completed, true));
    expect(voice.read).not.toHaveBeenCalled();
    view.rerender(panel(completed));
    await waitFor(() => expect(voice.read).toHaveBeenCalledTimes(1));
    view.rerender(panel(completed));
    view.rerender(panel(inquiry("two", [turn("other-history")])));
    expect(voice.read).toHaveBeenCalledTimes(1);
    expect(onDraft).not.toHaveBeenCalled();
  });
  it("appends local transcription to the draft without submitting or removing images", () => {
    render(panel(inquiry()));
    fireEvent.click(screen.getByRole("button", { name: "Speak a question" }));
    expect(voice.record).toHaveBeenCalledOnce();
    voice.callback!("And what about salt water?");
    expect(onDraft).toHaveBeenCalledWith({ text: "Keep my draft\nAnd what about salt water?" });
    expect(onSend).not.toHaveBeenCalled();
  });
  it("blocks Send during recording and offers a finish control", () => {
    voice.phase = "recording";
    render(panel(inquiry()));
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText("Your question or follow-up"), {
      key: "Enter",
      ctrlKey: true,
    });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Finish recording" }));
    expect(voice.finishRecording).toHaveBeenCalledOnce();
  });
});
