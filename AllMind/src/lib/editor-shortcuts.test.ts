import { describe, expect, it } from "vitest";
import { canvasShortcut } from "./editor-shortcuts";
const key = (value: string, extra = {}) => ({
  key: value,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...extra,
});
describe("canvas shortcuts", () => {
  it("supports child, sibling, naming, deletion, and platform undo keys", () => {
    const canvas = document.createElement("div");
    expect(canvasShortcut(key("Tab"), canvas)).toBe("child");
    expect(canvasShortcut(key("Enter"), canvas)).toBe("sibling");
    expect(canvasShortcut(key("F2"), canvas)).toBe("rename");
    expect(canvasShortcut(key("Backspace"), canvas)).toBe("remove");
    expect(canvasShortcut(key("z", { metaKey: true }), canvas)).toBe("undo");
    expect(canvasShortcut(key("z", { ctrlKey: true, shiftKey: true }), canvas)).toBe("redo");
    expect(canvasShortcut(key("y", { ctrlKey: true }), canvas)).toBe("redo");
  });
  it.each(["input", "textarea", "button", "select", "a"])(
    "preserves typing and navigation on %s",
    (tag) => {
      const field = document.createElement(tag);
      expect(canvasShortcut(key("Tab"), field)).toBeNull();
      expect(canvasShortcut(key("z", { metaKey: true }), field)).toBeNull();
    },
  );
  it("preserves editable descendants, dialogs, Shift Tab, and IME composition", () => {
    const editor = document.createElement("div");
    editor.contentEditable = "true";
    editor.setAttribute("contenteditable", "true");
    const child = editor.appendChild(document.createElement("span"));
    expect(canvasShortcut(key("Enter"), child)).toBeNull();
    expect(canvasShortcut(key("Tab", { shiftKey: true }), document.body)).toBeNull();
    expect(canvasShortcut(key("Enter", { isComposing: true }), document.body)).toBeNull();
    const dialog = document.createElement("section");
    dialog.setAttribute("role", "dialog");
    expect(canvasShortcut(key("Delete"), dialog)).toBeNull();
  });
});
