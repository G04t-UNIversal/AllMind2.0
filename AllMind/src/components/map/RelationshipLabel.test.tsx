import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RelationshipLabel } from "./RelationshipLabel";

afterEach(cleanup);
const input = () => screen.getByRole("textbox", { name: "Relationship label" });

describe("relationship label editing", () => {
  it("keeps typing local and commits one completed edit on blur", () => {
    const commit = vi.fn();
    render(<RelationshipLabel label="causes" onCommit={commit} />);
    fireEvent.change(input(), { target: { value: "c" } });
    fireEvent.change(input(), { target: { value: " connects to " } });
    expect(commit).not.toHaveBeenCalled();
    fireEvent.blur(input());
    expect(commit).toHaveBeenCalledExactlyOnceWith("connects to");
    expect(input()).toHaveValue("connects to");
  });

  it("commits Enter once even when followed by blur", () => {
    const commit = vi.fn();
    render(<RelationshipLabel label="causes" onCommit={commit} />);
    input().focus();
    fireEvent.change(input(), { target: { value: "requires" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    fireEvent.blur(input());
    expect(commit).toHaveBeenCalledExactlyOnceWith("requires");
    expect(input()).not.toHaveFocus();
  });

  it("cancels Escape without committing the canceled value on blur", () => {
    const commit = vi.fn();
    render(<RelationshipLabel label="causes" onCommit={commit} />);
    input().focus();
    fireEvent.change(input(), { target: { value: "discard me" } });
    fireEvent.keyDown(input(), { key: "Escape" });
    fireEvent.blur(input());
    expect(commit).not.toHaveBeenCalled();
    expect(input()).toHaveValue("causes");
    input().focus();
    fireEvent.change(input(), { target: { value: "new edit" } });
    fireEvent.blur(input());
    expect(commit).toHaveBeenCalledExactlyOnceWith("new edit");
  });

  it("synchronizes an external undo without recommitting a stale local draft", () => {
    const commit = vi.fn();
    const view = render(<RelationshipLabel label="changed label" onCommit={commit} />);
    fireEvent.change(input(), { target: { value: "unfinished edit" } });
    view.rerender(<RelationshipLabel label="original label" onCommit={commit} />);
    expect(input()).toHaveValue("original label");
    fireEvent.blur(input());
    expect(commit).not.toHaveBeenCalled();
  });

  it("allows clearing a relationship label and leaves text undo shortcuts to the browser", () => {
    const commit = vi.fn();
    render(<RelationshipLabel label="causes" onCommit={commit} />);
    expect(fireEvent.keyDown(input(), { key: "z", metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(input(), { key: "z", ctrlKey: true })).toBe(true);
    fireEvent.change(input(), { target: { value: "  " } });
    fireEvent.blur(input());
    expect(commit).toHaveBeenCalledExactlyOnceWith("");
  });

  it("does not commit unchanged text or an Enter still composing input", () => {
    const commit = vi.fn();
    render(<RelationshipLabel label="causes" onCommit={commit} />);
    fireEvent.blur(input());
    fireEvent.change(input(), { target: { value: "new value" } });
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    expect(commit).not.toHaveBeenCalled();
    expect(input()).toHaveValue("new value");
  });
});
