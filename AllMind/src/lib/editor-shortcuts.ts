export type CanvasShortcut = "child" | "sibling" | "rename" | "remove" | "undo" | "redo" | "escape";

export function canvasShortcut(
  event: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    isComposing?: boolean;
    nativeEvent?: { isComposing?: boolean };
  },
  target: EventTarget | null,
): CanvasShortcut | null {
  if (event.isComposing || event.nativeEvent?.isComposing || event.altKey) return null;
  if (
    target instanceof Element &&
    target.closest(
      "input,textarea,select,button,a,[contenteditable=true],[role=dialog],[role=menu],[role=combobox]",
    )
  )
    return null;
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() === "z") return event.shiftKey ? "redo" : "undo";
    if (event.ctrlKey && event.key.toLowerCase() === "y") return "redo";
    return null;
  }
  if (event.shiftKey) return null;
  const commands: Record<string, CanvasShortcut> = {
    Tab: "child",
    Enter: "sibling",
    F2: "rename",
    Delete: "remove",
    Backspace: "remove",
    Escape: "escape",
  };
  return commands[event.key] ?? null;
}
