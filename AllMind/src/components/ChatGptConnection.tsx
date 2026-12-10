import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

interface ChatGptStatus {
  connected: boolean;
  email?: string;
  planEnabled: boolean;
  model: string | null;
  models: { id: string; name: string }[];
  error?: string;
}

async function request<T>(path: string, body?: Record<string, string>): Promise<T> {
  const response = await fetch(`/api/chatgpt/${path}`, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    ...(body
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  const data = await response.json().catch(() => {
    throw new Error("Couldn't check ChatGPT. Make sure AllMind is running and try again.");
  });
  if (!response.ok)
    throw new Error(data.error ?? data.message ?? "Couldn't connect to ChatGPT. Please try again.");
  return data as T;
}

// eslint-disable-next-line react-refresh/only-export-components -- Both pages share this connection hook.
export function useChatGptConnection() {
  const [status, setStatus] = useState<ChatGptStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const alive = useRef(true);
  const currentRequest = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++currentRequest.current;
    try {
      const next = await request<ChatGptStatus>("status");
      if (!alive.current || id !== currentRequest.current) return;
      setStatus(next);
      setError(next.error ?? null);
      if (next.connected && next.planEnabled) {
        setWaiting(false);
        setLoginUrl(null);
      }
    } catch (e) {
      if (!alive.current || id !== currentRequest.current) return;
      setStatus(null);
      setError(e instanceof Error ? e.message : "Couldn't check your ChatGPT connection.");
    } finally {
      if (alive.current && id === currentRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      alive.current = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  useEffect(() => {
    if (!waiting) return;
    const poll = window.setInterval(() => void refresh(), 2000);
    const timeout = window.setTimeout(() => setWaiting(false), 5 * 60 * 1000);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(timeout);
    };
  }, [waiting, refresh]);

  const connect = async () => {
    // Open during the click so browsers can keep sign-in in a separate tab.
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    setWorking(true);
    setError(null);
    try {
      const { url } = await request<{ url: string }>("connect", {});
      const target = new URL(url);
      if (target.protocol !== "https:" || target.hostname !== "auth.openai.com")
        throw new Error("Couldn't open OpenAI sign-in. Please try again.");
      setLoginUrl(url);
      setWaiting(true);
      if (popup) popup.location.href = url;
    } catch (e) {
      popup?.close();
      setError(e instanceof Error ? e.message : "Couldn't start ChatGPT sign-in.");
    } finally {
      setWorking(false);
    }
  };

  const disconnect = async () => {
    setWorking(true);
    setError(null);
    ++currentRequest.current;
    try {
      await request("disconnect", {});
      setWaiting(false);
      setLoginUrl(null);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't disconnect ChatGPT.");
    } finally {
      setWorking(false);
    }
  };

  const selectModel = async (model: string) => {
    setWorking(true);
    setError(null);
    try {
      await request("model", { model });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change the tutor model.");
    } finally {
      setWorking(false);
    }
  };

  return {
    status,
    ready: !!status?.connected && status.planEnabled,
    loading,
    working,
    error,
    loginUrl,
    waiting,
    refresh,
    connect,
    disconnect,
    selectModel,
  };
}

type Connection = ReturnType<typeof useChatGptConnection>;
const USAGE_URL = "https://chatgpt.com/settings/usage";

export function ChatGptConnection({
  connection,
  compact = false,
  disabled = false,
}: {
  connection: Connection;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { status, ready, loading, working, error, loginUrl, waiting } = connection;
  const [expanded, setExpanded] = useState(false);
  const [welcome, setWelcome] = useState(false);

  useEffect(() => {
    if (!ready) return;
    try {
      setWelcome(localStorage.getItem("allmind-chatgpt-plan-welcome") !== "seen");
    } catch {
      // Storage can be disabled; connecting still works for this visit.
    }
  }, [ready]);

  const dismissWelcome = () => {
    setWelcome(false);
    try {
      localStorage.setItem("allmind-chatgpt-plan-welcome", "seen");
    } catch {
      // The notice can still be dismissed when browser storage is unavailable.
    }
  };
  const button =
    "inline-flex items-center justify-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium transition hover:border-primary disabled:cursor-wait disabled:opacity-50";
  const detailsVisible = !compact || expanded || !ready;

  return (
    <>
      <section
        aria-label="ChatGPT connection"
        className={cn(
          "rounded-2xl border bg-card/95 shadow-paper",
          compact ? "w-full p-3 backdrop-blur" : "mt-7 p-5",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : ready ? (
                <Check className="h-3.5 w-3.5" />
              ) : null}
              {loading
                ? "Checking ChatGPT…"
                : ready
                  ? "Using ChatGPT plan"
                  : "Use your ChatGPT plan"}
            </p>
            {!compact && (
              <p className="mt-1 text-sm text-muted-foreground">
                Your local workspace, powered by your ChatGPT subscription.
              </p>
            )}
          </div>
          {ready && compact ? (
            <button
              type="button"
              aria-label="ChatGPT settings"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {status?.models.find((m) => m.id === status.model)?.name ?? "Settings"}
              <ChevronDown className={cn("h-3.5 w-3.5 transition", expanded && "rotate-180")} />
            </button>
          ) : !loading && !ready ? (
            <button
              type="button"
              onClick={() => void connection.connect()}
              disabled={working || disabled}
              className={cn(
                button,
                "border-foreground bg-foreground text-background hover:opacity-90",
              )}
            >
              {working && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Continue with ChatGPT
            </button>
          ) : null}
        </div>

        {detailsVisible && (
          <div className="mt-3 space-y-3">
            {ready && status && (
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-0 flex-1 text-xs text-muted-foreground">
                  Tutor model
                  <select
                    value={status.model ?? ""}
                    onChange={(e) => void connection.selectModel(e.target.value)}
                    disabled={working || disabled || status.models.length === 0}
                    className="mt-1 block w-full rounded-xl border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary disabled:opacity-50"
                  >
                    {!status.model && <option value="">Choose a model</option>}
                    {status.models.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={working || disabled}
                  onClick={() => void connection.disconnect()}
                  className={button}
                >
                  Disconnect
                </button>
              </div>
            )}
            {status?.connected && !status.planEnabled && (
              <p className="text-xs text-muted-foreground">
                ChatGPT is signed in. Continue with ChatGPT again and allow this app to use your
                plan.
              </p>
            )}
            {status?.connected && status.email && (
              <p className="break-all text-xs text-muted-foreground">Connected as {status.email}</p>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Eligible tutor requests use your ChatGPT plan allowance. No API key needed. Internet
              required. Your lesson context and relevant source excerpts are sent to OpenAI; your
              ChatGPT conversations stay private.
            </p>
            {waiting && (
              <p role="status" className="flex items-center gap-2 text-xs text-primary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Finish signing in in the OpenAI tab, then return here.
              </p>
            )}
            {loginUrl && (
              <a
                href={loginUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-primary underline underline-offset-2"
              >
                Open sign-in <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="mt-3 text-xs leading-relaxed text-destructive">
            {error}
          </p>
        )}
        {!loading && (ready || detailsVisible || error) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <a
              href={USAGE_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
            >
              Manage usage <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={() => void connection.refresh()}
              disabled={working || disabled}
              className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className="h-3 w-3" />
              Check connection
            </button>
          </div>
        )}
      </section>
      {welcome && ready && (
        <div className="fixed inset-0 z-[2000] grid place-items-center bg-foreground/25 px-5 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="chatgpt-welcome-title"
            className="w-full max-w-sm rounded-3xl border bg-card p-6 shadow-bubble"
          >
            <Check className="h-6 w-6 text-primary" />
            <h2 id="chatgpt-welcome-title" className="mt-3 font-display text-2xl">
              You're using your ChatGPT plan
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Eligible tutoring in AllMind uses your ChatGPT plan allowance. You can review usage
              and adjust limits in ChatGPT settings.
            </p>
            <div className="mt-5 flex items-center justify-between gap-3">
              <a
                href={USAGE_URL}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-primary underline underline-offset-2"
              >
                Manage usage
              </a>
              <button
                type="button"
                autoFocus
                onClick={dismissWelcome}
                className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
