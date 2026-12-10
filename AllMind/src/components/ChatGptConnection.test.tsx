import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatGptConnection, useChatGptConnection } from "./ChatGptConnection";

const disconnected = { connected: false, planEnabled: false, model: null, models: [] };
const connected = {
  connected: true,
  planEnabled: true,
  email: "learner@example.com",
  model: "eligible-one",
  models: [
    { id: "eligible-one", name: "Tutor One" },
    { id: "eligible-two", name: "Tutor Two" },
  ],
};

function Harness() {
  const connection = useChatGptConnection();
  return (
    <>
      <output data-testid="ready">{String(connection.ready)}</output>
      <ChatGptConnection connection={connection} />
    </>
  );
}

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  localStorage.setItem("allmind-chatgpt-plan-welcome", "seen");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ChatGPT connection", () => {
  it("requires both sign-in and plan permission before learning is ready", async () => {
    let status = { ...connected, planEnabled: false };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => status })),
    );
    render(<Harness />);
    expect(await screen.findByRole("button", { name: "Continue with ChatGPT" })).toBeEnabled();
    expect(screen.getByTestId("ready")).toHaveTextContent("false");
    status = connected;
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(screen.getByTestId("ready")).toHaveTextContent("true"));
    expect(screen.getByLabelText("Tutor model")).toHaveValue("eligible-one");
  });

  it("starts sign-in without exposing credentials and refreshes when the user returns", async () => {
    let status: typeof disconnected | typeof connected = disconnected;
    const popup = { opener: window, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    const fetcher = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.endsWith("/connect")
          ? { url: "https://auth.openai.com/oauth/authorize?state=test" }
          : status,
    }));
    vi.stubGlobal("fetch", fetcher);
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue with ChatGPT" }));
    expect(
      await screen.findByText("Finish signing in in the OpenAI tab, then return here."),
    ).toBeVisible();
    expect(popup.location.href).toBe("https://auth.openai.com/oauth/authorize?state=test");
    expect(fetcher).toHaveBeenCalledWith(
      "/api/chatgpt/connect",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: "{}",
      }),
    );
    status = connected;
    fireEvent(window, new Event("focus"));
    expect(await screen.findByText("Using ChatGPT plan")).toBeVisible();
    expect(screen.queryByText("Finish signing in in the OpenAI tab, then return here.")).toBeNull();
  });

  it("selects only account-provided models and disconnects locally", async () => {
    let status: typeof disconnected | typeof connected = connected;
    const fetcher = vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith("/model"))
        status = { ...connected, model: JSON.parse(String(options.body)).model };
      if (url.endsWith("/disconnect")) status = disconnected;
      return { ok: true, json: async () => status };
    });
    vi.stubGlobal("fetch", fetcher);
    render(<Harness />);
    fireEvent.change(await screen.findByLabelText("Tutor model"), {
      target: { value: "eligible-two" },
    });
    await waitFor(() => expect(screen.getByLabelText("Tutor model")).toHaveValue("eligible-two"));
    expect(fetcher).toHaveBeenCalledWith(
      "/api/chatgpt/model",
      expect.objectContaining({ body: '{"model":"eligible-two"}' }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(await screen.findByRole("button", { name: "Continue with ChatGPT" })).toBeVisible();
    expect(screen.getByTestId("ready")).toHaveTextContent("false");
  });

  it("shows the plan-use welcome once per browser", async () => {
    localStorage.removeItem("allmind-chatgpt-plan-welcome");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => connected })),
    );
    const first = render(<Harness />);
    expect(
      await screen.findByRole("dialog", { name: "You're using your ChatGPT plan" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    first.unmount();
    render(<Harness />);
    await screen.findByText("Using ChatGPT plan");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
