import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSessions } from "@/lib/session-store";
import { TUTOR_INPUT_LIMITS } from "@/lib/tutor-input";
import { Route } from "@/routes/index";

const mock = vi.hoisted(() => ({
  navigate: vi.fn(),
  deletePages: vi.fn(),
  deleteMedia: vi.fn(),
  connected: false,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => mock.navigate,
}));
vi.mock("@/components/ChatGptConnection", () => ({
  useChatGptConnection: () => ({ ready: mock.connected }),
  ChatGptConnection: () => null,
}));
vi.mock("@/lib/use-hydrated-sessions", () => ({ useHydratedSessions: () => true }));
vi.mock("@/lib/media", () => ({ deleteSessionMedia: mock.deleteMedia }));
vi.mock("@/lib/sources", () => ({
  deletePages: mock.deletePages,
  extractFile: vi.fn(),
  savePages: vi.fn(),
}));
vi.mock("zustand/middleware", async (original) => ({
  ...(await original<typeof import("zustand/middleware")>()),
  persist: (config: unknown) => config,
}));

const Home = Route.options.component!;
beforeEach(() => {
  useSessions.setState({ sessions: {} });
  mock.navigate.mockReset();
  mock.deleteMedia.mockReset();
  mock.deletePages.mockReset();
  mock.connected = false;
});
afterEach(cleanup);

describe("question-first maps", () => {
  it("creates a root and a saved first question offline without a preset route or required profile", async () => {
    const question =
      "Why do electrons move this way in an organic reaction, and how do I reason through the mechanism?";
    render(<Home />);
    fireEvent.change(screen.getByLabelText("What do you want to understand?"), {
      target: { value: question },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start exploring" }));
    await waitFor(() => expect(mock.navigate).toHaveBeenCalled());
    const session = Object.values(useSessions.getState().sessions)[0]!;
    expect(session.goal).toBe(question.slice(0, 80));
    expect(session.nodes).toHaveLength(1);
    expect(session.nodes[0]).toMatchObject({ id: "root", label: question.slice(0, 80) });
    expect(session.inquiries?.[0]?.draft.text).toBe(question);
    expect(session.inquiries?.[0]?.turns).toEqual([]);
    expect(session.intake).toBeNull();
    expect(session.pending).toBeNull();
    expect(session.criteria).toEqual([]);
  });

  it("preserves optional title, level, purpose and detailed focus without truncation", async () => {
    const focus =
      "Help me understand organic reaction mechanisms and work through detailed examples. ".repeat(
        25,
      );
    render(<Home />);
    fireEvent.change(screen.getByLabelText("What do you want to understand?"), {
      target: { value: "Why does this reaction happen?" },
    });
    fireEvent.click(screen.getByText("Optional details"));
    const title = screen.getByLabelText(/Map title/);
    expect(title).toHaveAttribute("maxlength", String(TUTOR_INPUT_LIMITS.subject));
    fireEvent.change(title, { target: { value: "Organic chemistry" } });
    fireEvent.change(screen.getByLabelText("Starting level"), { target: { value: "some" } });
    fireEvent.change(screen.getByLabelText("Why you're learning"), {
      target: { value: "Curiosity" },
    });
    const field = screen.getByLabelText(/Anything you'd like the tutor to know/);
    expect(field).toHaveAttribute("maxlength", String(TUTOR_INPUT_LIMITS.focus));
    fireEvent.change(field, { target: { value: focus } });
    expect(screen.queryByText(/characters$/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start exploring" }));
    await waitFor(() => expect(mock.navigate).toHaveBeenCalled());
    expect(Object.values(useSessions.getState().sessions)[0]).toMatchObject({
      goal: "Organic chemistry",
      intake: { level: "some", purpose: "Curiosity", focus: focus.trim() },
    });
  });

  it("shows focus length only near its limit", () => {
    render(<Home />);
    fireEvent.click(screen.getByText("Optional details"));
    const focus = "x".repeat(TUTOR_INPUT_LIMITS.focus - 100);
    fireEvent.change(screen.getByLabelText(/Anything you'd like the tutor to know/), {
      target: { value: focus },
    });
    expect(
      screen.getByText(
        `${focus.length.toLocaleString()} / ${TUTOR_INPUT_LIMITS.focus.toLocaleString()} characters`,
      ),
    ).toBeVisible();
  });

  it("removes a map's source pages and image assets without touching other maps", async () => {
    const store = useSessions.getState();
    store.create("one", "Organic chemistry");
    store.create("two", "Physics", {
      intake: { level: "solid", purpose: "Curiosity", focus: "Keep this profile" },
    });
    render(<Home />);
    fireEvent.click(screen.getByRole("button", { name: "Delete map Organic chemistry" }));
    await waitFor(() => expect(mock.deleteMedia).toHaveBeenCalledWith("one"));
    expect(mock.deletePages).toHaveBeenCalledWith("one");
    expect(useSessions.getState().sessions["one"]).toBeUndefined();
    expect(useSessions.getState().sessions["two"]?.intake?.focus).toBe("Keep this profile");
  });
});
