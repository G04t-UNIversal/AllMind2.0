import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, Trash2, Upload, Loader2, FileText, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import type { Intake } from "@/lib/tutor-types";
import { deletePages, extractFile, savePages, type SourcePage } from "@/lib/sources";
import { deleteSessionMedia } from "@/lib/media";
import { initializeQuestionMap } from "@/lib/inquiries";
import { useSessions } from "@/lib/session-store";
import { useHydratedSessions } from "@/lib/use-hydrated-sessions";
import { ChatGptConnection, useChatGptConnection } from "@/components/ChatGptConnection";
import { TUTOR_INPUT_LIMITS } from "@/lib/tutor-input";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "AllMind — grow understanding from your questions" },
      {
        name: "description",
        content:
          "Ask what you want to understand. Explore visually, follow your curiosity, and grow a map of what you learn.",
      },
      { property: "og:title", content: "AllMind — grow understanding from your questions" },
      {
        property: "og:description",
        content: "A visual learning workspace shaped by your questions.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Home,
});

const EXAMPLES = [
  "Why do organic reactions happen?",
  "How do vectors describe motion?",
  "How does the internet route a message?",
];
const PURPOSES = ["Prepare for an exam", "Class / coursework", "Curiosity", "Work or a project"];

function Home() {
  const [question, setQuestion] = useState("");
  const [title, setTitle] = useState("");
  const [level, setLevel] = useState<Intake["level"] | "">("");
  const [purpose, setPurpose] = useState("");
  const [examDate, setExamDate] = useState("");
  const [focus, setFocus] = useState("");
  const [files, setFiles] = useState<{ name: string; pages: SourcePage[]; outline: string }[]>([]);
  const [reading, setReading] = useState(false);
  const [creating, setCreating] = useState(false);
  const connection = useChatGptConnection();
  const navigate = useNavigate();
  const ready = useHydratedSessions();
  const sessions = useSessions((s) => s.sessions);
  const create = useSessions((s) => s.create);
  const update = useSessions((s) => s.update);
  const remove = useSessions((s) => s.remove);
  const list = Object.values(sessions).sort((a, b) => b.updatedAt - a.updatedAt);

  const addFiles = async (chosen: FileList | null) => {
    if (!chosen?.length) return;
    setReading(true);
    try {
      for (const file of Array.from(chosen)) {
        const result = await extractFile(file);
        if (!result.pages.length)
          toast.error(`No readable text in ${file.name}. Scanned PDFs aren't supported yet.`);
        else setFiles((current) => [...current, { name: result.pages[0]!.name, ...result }]);
      }
    } catch {
      toast.error("Couldn't read that file. Your question and preferences are still here.");
    } finally {
      setReading(false);
    }
  };

  const start = async () => {
    const firstQuestion = question.trim();
    if (!firstQuestion || reading || creating) return;
    setCreating(true);
    try {
      const id = crypto.randomUUID();
      if (files.length)
        await savePages(
          id,
          files.flatMap((file) => file.pages),
        );
      create(id, title.trim() || firstQuestion.slice(0, 80), {
        intake:
          level || purpose || focus.trim()
            ? {
                level: level || "some",
                purpose: purpose || "Follow my questions",
                focus: focus.trim(),
              }
            : null,
        examDate: purpose === "Prepare for an exam" && examDate ? examDate : null,
        sources: files.map((file) => ({ name: file.name, pages: file.pages.length })),
        outline: files.length
          ? files
              .map((file) => file.outline)
              .join("\n\n")
              .slice(0, 4800)
          : null,
      });
      update(id, (session) => initializeQuestionMap(session, firstQuestion));
      await navigate({ to: "/map/$id", params: { id } });
    } catch {
      toast.error(
        "Couldn't save this map. Your question and preferences are still here. Please try again.",
      );
    } finally {
      setCreating(false);
    }
  };

  const field =
    "mt-2 w-full rounded-xl border bg-background px-3 py-2 text-sm outline-none focus:border-primary";

  return (
    <main className="paper min-h-screen">
      <div className="mx-auto max-w-3xl px-6 pb-24 pt-16 md:pt-24">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-primary">AllMind</p>
        <h1 className="mt-4 font-display text-5xl font-medium leading-[1.08] tracking-tight md:text-6xl">
          Start with a question.
          <br />
          <em className="text-primary">Grow your understanding.</em>
        </h1>
        <p className="mt-5 max-w-xl text-lg leading-relaxed text-foreground/70">
          Explore what's puzzling you. Follow a thought, ask why, and build a visual map as things
          start to make sense.
        </p>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
          className="mt-8 rounded-3xl border-2 border-foreground/70 bg-card p-5 shadow-paper"
        >
          <label htmlFor="first-question" className="text-sm font-medium">
            What do you want to understand?
          </label>
          <textarea
            id="first-question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            rows={3}
            maxLength={TUTOR_INPUT_LIMITS.answer}
            autoFocus
            placeholder="Ask your first question…"
            className="mt-3 w-full resize-y bg-transparent font-display text-xl leading-relaxed outline-none placeholder:text-muted-foreground"
          />
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
              Your map starts here. You choose where the conversation goes.
            </p>
            <button
              type="submit"
              disabled={!question.trim() || reading || creating}
              className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-40"
            >
              {creating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowRight className="h-4 w-4" />
              )}
              Start exploring
            </button>
          </div>

          <details className="mt-5 border-t pt-4">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground">
              Optional details <ChevronDown className="h-4 w-4" />
              <span className="ml-auto text-xs">Title, preferences, notes</span>
            </summary>
            <div className="mt-5 space-y-5">
              <label className="block text-sm font-medium">
                Map title <span className="font-normal text-muted-foreground">(optional)</span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={TUTOR_INPUT_LIMITS.subject}
                  placeholder="e.g. Organic chemistry"
                  className={field}
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium">
                  Starting level
                  <select
                    value={level}
                    onChange={(event) => setLevel(event.target.value as Intake["level"] | "")}
                    className={field}
                  >
                    <option value="">Adapt as we go</option>
                    <option value="none">Totally new</option>
                    <option value="some">Know some basics</option>
                    <option value="solid">Fairly solid, want depth</option>
                  </select>
                </label>
                <label className="block text-sm font-medium">
                  Why you're learning
                  <select
                    value={purpose}
                    onChange={(event) => setPurpose(event.target.value)}
                    className={field}
                  >
                    <option value="">Follow my questions</option>
                    {PURPOSES.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
              </div>
              {purpose === "Prepare for an exam" && (
                <label className="block text-sm font-medium">
                  Exam date <span className="font-normal text-muted-foreground">(optional)</span>
                  <input
                    type="date"
                    value={examDate}
                    onChange={(event) => setExamDate(event.target.value)}
                    className={field}
                  />
                </label>
              )}
              <div>
                <label htmlFor="learning-focus" className="text-sm font-medium">
                  Anything you'd like the tutor to know?{" "}
                  <span className="font-normal text-muted-foreground">(optional)</span>
                </label>
                <textarea
                  id="learning-focus"
                  value={focus}
                  onChange={(event) => setFocus(event.target.value)}
                  maxLength={TUTOR_INPUT_LIMITS.focus}
                  rows={3}
                  placeholder="Your goals, what feels confusing, or how you like to learn…"
                  aria-describedby={
                    focus.length >= TUTOR_INPUT_LIMITS.focus - 500 ? "focus-limit" : undefined
                  }
                  className={field}
                />
                {focus.length >= TUTOR_INPUT_LIMITS.focus - 500 && (
                  <p id="focus-limit" className="mt-1 text-right text-xs text-muted-foreground">
                    {focus.length.toLocaleString()} / {TUTOR_INPUT_LIMITS.focus.toLocaleString()}{" "}
                    characters
                  </p>
                )}
              </div>
              <div>
                <p className="text-sm font-medium">
                  Textbook or notes{" "}
                  <span className="font-normal text-muted-foreground">(optional)</span>
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Files stay in this browser. Relevant excerpts are shared with OpenAI when you send
                  a question.
                </p>
                <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm hover:border-primary">
                  {reading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  {reading ? "Reading…" : "Add PDF or text"}
                  <input
                    type="file"
                    aria-label="Add textbook or notes"
                    accept=".pdf,.txt,.md,application/pdf,text/plain"
                    multiple
                    disabled={reading || creating}
                    onChange={(event) => void addFiles(event.target.files)}
                    className="hidden"
                  />
                </label>
                {files.length > 0 && (
                  <ul className="mt-3 space-y-2 text-sm">
                    {files.map((file, index) => (
                      <li key={`${file.name}-${index}`} className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-primary" />
                        <span>{file.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {file.pages.length} pages
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${file.name}`}
                          onClick={() =>
                            setFiles((current) => current.filter((_, i) => i !== index))
                          }
                          className="ml-auto text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </details>
        </form>

        <div className="mt-4 flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => setQuestion(example)}
              className="rounded-full border border-dashed border-foreground/30 px-3 py-1.5 text-xs text-foreground/70 hover:border-primary hover:text-foreground"
            >
              {example}
            </button>
          ))}
        </div>
        <ChatGptConnection connection={connection} />
        {!connection.ready && (
          <p className="mt-2 text-xs text-muted-foreground">
            You can create and edit a map now. Connect ChatGPT when you're ready to explore with the
            tutor.
          </p>
        )}

        {ready && list.length > 0 && (
          <section id="maps" className="mt-14 border-t pt-8">
            <h2 className="font-display text-2xl">Your maps</h2>
            <ul className="mt-4 divide-y rounded-2xl border bg-card">
              {list.map((session) => (
                <li key={session.id} className="flex items-center gap-4 px-5 py-4">
                  <button
                    type="button"
                    onClick={() => navigate({ to: "/map/$id", params: { id: session.id } })}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate font-display text-lg leading-tight">{session.goal}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {session.nodes.filter((node) => node.kind !== "answer").length} ideas ·{" "}
                      {session.inquiries?.length ?? 0} inquiries
                      {session.history?.length ? ` · ${session.history.length} saved sessions` : ""}
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete map ${session.goal}`}
                    onClick={() => {
                      remove(session.id);
                      void Promise.allSettled([
                        deletePages(session.id),
                        deleteSessionMedia(session.id),
                      ]);
                    }}
                    className="rounded-full p-2 text-muted-foreground hover:bg-secondary hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
