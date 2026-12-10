import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/session-store";
import { CardShelf } from "./CardShelf";

afterEach(cleanup);

function session(): Session {
  return {
    id: "map-one",
    goal: "Current subject",
    restatedGoal: null,
    criteria: [],
    criteriaMet: [],
    createdAt: 0,
    updatedAt: 0,
    nodes: [
      {
        id: "root",
        label: "Current subject",
        kind: "root",
        status: "active",
        x: 0,
        y: 0,
        parentId: null,
        questions: [],
      },
    ],
    edges: [],
    counter: 1,
    pending: null,
    lastFeedback: null,
    wrap: null,
    cards: [
      {
        id: "saved-note",
        nodeId: "root",
        nodeLabel: "Original removed branch",
        kind: "ask",
        q: "Why does this happen?",
        a: "The saved explanation remains available.",
        createdAt: 0,
      },
    ],
  };
}

describe("conversation shelf", () => {
  it("retains a detached note's original branch caption and places the saved content", () => {
    const onPlace = vi.fn();
    render(
      <CardShelf
        inline
        session={session()}
        onClose={vi.fn()}
        onPlace={onPlace}
        onUnplace={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Conversation cards")).toBeVisible();
    expect(screen.getByText("Your question · Original removed branch")).toBeVisible();
    expect(screen.getByText("The saved explanation remains available.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Place on map" }));
    expect(onPlace).toHaveBeenCalledExactlyOnceWith("saved-note");
  });

  it("keeps older notes without a caption associated with their current concept", () => {
    const old = session();
    delete old.cards![0]!.nodeLabel;
    render(
      <CardShelf
        session={old}
        onClose={vi.fn()}
        onPlace={vi.fn()}
        onUnplace={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText("Your question · Current subject")).toBeVisible();
  });
});
