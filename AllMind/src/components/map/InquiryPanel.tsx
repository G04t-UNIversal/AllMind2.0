import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  Maximize2,
  Minimize2,
  Mic,
  Square,
  Volume2,
  VolumeX,
  Plus,
  Send,
  X,
} from "lucide-react";
import type { Inquiry, InquiryTurn } from "@/lib/editor-types";
import type { Session } from "@/lib/session-store";
import { importMedia, MEDIA_LIMITS } from "@/lib/media";
import { TUTOR_INPUT_LIMITS } from "@/lib/tutor-input";
import { ContentBlocks } from "./ContentBlocks";
import { MediaImage } from "./MediaImage";
import { useLocalVoice } from "./useLocalVoice";
import { spokenReply } from "@/lib/voice-client";

interface InquiryPanelProps {
  session: Session;
  inquiry: Inquiry | null;
  busy: boolean;
  error: string | null;
  onDraft: (patch: { text?: string; imageIds?: string[] }) => void;
  onSend: () => void;
  onCancel?: () => void;
  sketchSteps?: Readonly<Record<string, string | null>>;
  lessonTarget?: { turnId: string } | null;
  onLocateSketch?: (sketchId: string, stepId?: string) => void;
  onRetrySketch?: (turn: InquiryTurn) => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  onClose?: () => void;
  readingExpanded?: boolean;
  onToggleReading?: () => void;
  onLocateConcept?: ((label: string) => void) | undefined;
  conceptExists?: ((label: string) => boolean) | undefined;
}

export function InquiryPanel({
  session,
  inquiry,
  busy,
  error,
  onDraft,
  onSend,
  onCancel,
  sketchSteps,
  lessonTarget,
  onLocateSketch,
  onRetrySketch,
  onNew,
  onSelect,
  onClose,
  readingExpanded = false,
  onToggleReading,
  onLocateConcept,
  conceptExists,
}: InquiryPanelProps) {
  const [importing, setImporting] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [revealedChecks, setRevealedChecks] = useState<Set<string>>(() => new Set());
  const latest = useRef({ inquiry, onDraft });
  latest.current = { inquiry, onDraft };
  const [voiceReplies, setVoiceReplies] = useState(false);
  const voice = useLocalVoice(`${session.id}:${inquiry?.id ?? "none"}`, (text) => {
    const current = latest.current.inquiry;
    if (!current) return;
    const existing = current.draft.text.trimEnd();
    latest.current.onDraft({ text: existing ? `${existing}\n${text}` : text });
  });
  const voiceBusy = voice.phase !== "idle";
  const voiceCapturing = ["permission", "recording", "transcribing"].includes(voice.phase);
  const seenReply = useRef({ inquiry: inquiry?.id, turn: inquiry?.turns.at(-1)?.id });
  useEffect(() => {
    const id = inquiry?.turns.at(-1)?.id;
    if (seenReply.current.inquiry !== inquiry?.id) {
      seenReply.current = { inquiry: inquiry?.id, turn: id };
      return;
    }
    if (busy || seenReply.current.turn === id) return;
    seenReply.current.turn = id;
    const turn = inquiry?.turns.at(-1);
    if (turn && voiceReplies) void voice.read(spokenReply(turn), turn.id);
    // Read only a newly committed reply, never saved history on mount or toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inquiry?.id, inquiry?.turns.at(-1)?.id, busy, voiceReplies]);
  const send = () => {
    voice.stop();
    if (voiceReplies) voice.unlock();
    onSend();
  };
  const canSend = !!inquiry && (!!inquiry.draft.text.trim() || inquiry.draft.imageIds.length > 0);
  const input = useRef<HTMLTextAreaElement>(null);
  const latestReply = useRef<HTMLElement>(null);
  const transcript = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scroller = transcript.current;
    if (!scroller) return;
    const top = busy
      ? scroller.scrollHeight
      : latestReply.current
        ? latestReply.current.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop -
          24
        : 0;
    // Scroll only the transcript; scrollIntoView can move hidden canvas ancestors.
    if (typeof scroller.scrollTo === "function")
      scroller.scrollTo({ top: Math.max(0, top), behavior: busy ? "smooth" : "auto" });
    else scroller.scrollTop = Math.max(0, top);
  }, [inquiry?.id, inquiry?.turns.length, busy]);
  useEffect(() => {
    const scroller = transcript.current;
    if (!scroller || !lessonTarget) return;
    const lesson = Array.from(scroller.querySelectorAll<HTMLElement>("[data-turn-id]")).find(
      (turn) => turn.dataset["turnId"] === lessonTarget.turnId,
    );
    if (!lesson) return;
    scroller.scrollTop = Math.max(
      0,
      lesson.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop -
        24,
    );
  }, [lessonTarget]);
  useLayoutEffect(() => {
    const textarea = input.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, 44), 144)}px`;
  }, [inquiry?.id, inquiry?.draft.text, readingExpanded]);

  const attach = async (chosen: File[]) => {
    const current = latest.current.inquiry;
    if (!current || !chosen.length || importing) return;
    if (current.draft.imageIds.length + chosen.length > MEDIA_LIMITS.imageCount) {
      setAttachmentError("Attach up to three images to one message.");
      return;
    }
    const inquiryId = current.id;
    setImporting(true);
    setAttachmentError(null);
    const added: string[] = [];
    try {
      for (const file of chosen) {
        const media = await importMedia(file, session.id);
        const next = latest.current.inquiry;
        if (!next || next.id !== inquiryId) return;
        added.push(media.id);
        const imageIds = [...new Set([...next.draft.imageIds, ...added])];
        if (imageIds.length > MEDIA_LIMITS.imageCount)
          throw new Error("Attach up to three images to one message.");
        latest.current.onDraft({ imageIds });
      }
    } catch (e) {
      setAttachmentError(
        e instanceof Error ? e.message : "Couldn't attach this image. Please try again.",
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <aside
      aria-label="Your inquiry"
      className="mx-auto flex h-full min-h-0 w-full max-w-[960px] flex-col overflow-hidden rounded-2xl border bg-card shadow-paper"
    >
      <header className="shrink-0 border-b px-3 py-2">
        <div className="flex items-center gap-2">
          <select
            aria-label="Choose inquiry"
            value={inquiry?.id ?? ""}
            disabled={importing || busy || voiceCapturing}
            onChange={(event) => onSelect(event.target.value)}
            title={inquiry?.title ?? "Choose a question"}
            className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1 py-2 text-sm outline-none hover:border-border focus:border-primary disabled:opacity-50"
          >
            {!inquiry && <option value="">Choose a question</option>}
            {(session.inquiries ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.title || "New question"}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label="New question"
            onClick={onNew}
            disabled={importing || busy || voiceCapturing}
            title="New question"
            className="map-icon !h-8 !w-8 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={voiceReplies ? "Turn off spoken replies" : "Turn on spoken replies"}
            aria-pressed={voiceReplies}
            title={voiceReplies ? "Spoken replies on" : "Spoken replies off"}
            onClick={() => {
              if (voiceReplies) voice.stop();
              else voice.unlock();
              setVoiceReplies(!voiceReplies);
            }}
            className={`map-icon !h-8 !w-8 ${voiceReplies ? "!text-primary" : "!text-muted-foreground"}`}
          >
            {voiceReplies ? <Volume2 /> : <VolumeX />}
          </button>
          <select
            aria-label="Speaking speed"
            title={voice.turnId ? "Stop playback to change speaking speed" : "Speaking speed"}
            disabled={!!voice.turnId}
            value={voice.speed}
            onChange={(event) => voice.setSpeed(Number(event.target.value))}
            className="h-8 w-16 shrink-0 rounded-lg border border-transparent bg-transparent px-1 text-xs text-primary outline-none hover:border-border focus:border-primary disabled:opacity-50"
          >
            <option value={1}>1×</option>
            <option value={1.15}>1.15×</option>
            <option value={1.25}>1.25×</option>
            <option value={1.5}>1.5×</option>
          </select>
          {onToggleReading && (
            <button
              type="button"
              aria-label={readingExpanded ? "Return to split view" : "Expand explanation"}
              title={readingExpanded ? "Return to split view" : "Expand explanation"}
              onClick={onToggleReading}
              className="map-icon !h-8 !w-8"
            >
              {readingExpanded ? <Minimize2 /> : <Maximize2 />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              aria-label="Close inquiry"
              title="Close inquiry"
              onClick={onClose}
              className="map-icon !h-8 !w-8"
            >
              <X />
            </button>
          )}
        </div>
      </header>

      <div
        ref={transcript}
        aria-label="Explanation content"
        className="min-h-0 flex-1 space-y-10 overflow-y-auto overscroll-contain px-5 py-6 text-[15px] leading-7 sm:px-6"
      >
        {!inquiry?.turns.length && (
          <div className="p-2">
            <p className="font-display text-2xl">What do you want to understand?</p>
          </div>
        )}
        {inquiry?.turns.map((turn, index) => {
          const sketch = session.sketches?.find((item) => item.teaching?.turnId === turn.id);
          return (
            <article
              key={turn.id}
              data-turn-id={turn.id}
              ref={index === inquiry.turns.length - 1 ? latestReply : undefined}
              className="mx-auto max-w-[720px] scroll-mt-6 space-y-6 border-b pb-8 last:border-0"
            >
              <div>
                <p className="text-xs font-medium text-muted-foreground">You asked</p>
                <h3 className="mt-2 whitespace-pre-wrap font-display text-2xl leading-snug">
                  {turn.question}
                </h3>
              </div>
              {sketch?.teaching && onLocateSketch && (
                <button
                  type="button"
                  className="map-button"
                  onClick={() => onLocateSketch(sketch.id)}
                >
                  Find teaching sketch
                </button>
              )}
              {turn.sketchError && (
                <div
                  role="status"
                  className="rounded-xl border border-amber/30 bg-amber/10 px-3 py-2 text-sm"
                >
                  <p>
                    {turn.sketchError === "invalid"
                      ? "The teaching sketch couldn't be drawn. Your explanation is saved."
                      : "No teaching sketch was returned. Your explanation is saved."}
                  </p>
                  {onRetrySketch && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRetrySketch(turn)}
                      className="mt-1 rounded-md text-primary underline underline-offset-4 disabled:opacity-50"
                    >
                      Try sketch again
                    </button>
                  )}
                </div>
              )}
              {turn.imageIds.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {turn.imageIds.map((id) => (
                    <MediaImage
                      key={id}
                      assetId={id}
                      alt="Image shared with this question"
                      className="h-24 border"
                    />
                  ))}
                </div>
              )}
              <ContentBlocks
                blocks={turn.blocks}
                fallback={turn.answer}
                onLocateConcept={busy ? undefined : onLocateConcept}
                conceptExists={conceptExists}
                activeLessonStepId={sketchSteps?.[turn.id]}
                sketchLessonStepIds={
                  sketch?.teaching &&
                  new Set(sketch.teaching.diagram.steps.map((step) => step.lessonStepId))
                }
                onShowSketchStep={
                  sketch && onLocateSketch
                    ? (stepId) => onLocateSketch(sketch.id, stepId)
                    : undefined
                }
              />
              <button
                type="button"
                aria-label={voice.turnId === turn.id ? "Stop reading reply" : "Listen to reply"}
                disabled={voiceCapturing || busy}
                onClick={() => {
                  if (voice.turnId === turn.id) voice.stop();
                  else void voice.read(spokenReply(turn), turn.id);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs text-primary hover:border-primary disabled:opacity-50"
              >
                {voice.turnId === turn.id ? (
                  <Square className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
                {voice.turnId === turn.id ? "Stop" : "Listen"}
              </button>
              {turn.check && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRevealedChecks((current) => {
                        const next = new Set(current);
                        if (next.has(turn.id)) next.delete(turn.id);
                        else next.add(turn.id);
                        return next;
                      });
                      if (!inquiry?.draft.text.trim()) input.current?.focus();
                    }}
                    aria-expanded={revealedChecks.has(turn.id)}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs text-primary hover:border-primary disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {revealedChecks.has(turn.id) ? "Hide check" : "Try a check"}
                  </button>
                  {revealedChecks.has(turn.id) && (
                    <div className="rounded-xl border border-primary/25 bg-primary/5 p-3">
                      <p className="text-xs font-medium text-primary">Try this in your own words</p>
                      <p className="mt-1 font-display text-lg leading-snug">{turn.check}</p>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {busy && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <p role="status" className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" />
              Thinking through your question…
            </p>
            {onCancel && (
              <button type="button" className="map-button" onClick={onCancel}>
                Cancel request
              </button>
            )}
          </div>
        )}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend && !busy && !importing && !voiceCapturing) send();
        }}
        className="shrink-0 border-t bg-card px-4 py-3 sm:px-5"
      >
        {(voiceBusy || voice.notice || voice.error) && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border bg-background px-3 py-2 text-xs leading-relaxed">
            <p
              className={`min-w-0 flex-1 ${voice.error ? "text-destructive" : "text-muted-foreground"}`}
              role={voice.error ? "alert" : "status"}
            >
              {voice.error ??
                {
                  permission: "Waiting for microphone…",
                  recording: "Listening locally…",
                  transcribing: "Transcribing on your Mac…",
                  generating: "Preparing local voice…",
                  playing: "Reading aloud…",
                  idle: voice.notice,
                }[voice.phase]}
            </p>
            {voice.phase === "recording" ? (
              <button
                type="button"
                onClick={voice.finishRecording}
                className="shrink-0 font-medium text-primary"
              >
                Finish
              </button>
            ) : voiceBusy ? (
              <button
                type="button"
                onClick={voice.stop}
                className="shrink-0 font-medium text-primary"
              >
                Cancel
              </button>
            ) : voice.error ? (
              <button type="button" aria-label="Dismiss voice error" onClick={voice.clearError}>
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        )}
        {(error || attachmentError) && (
          <p
            role="alert"
            className="mb-3 rounded-xl bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
          >
            {attachmentError ?? error}
          </p>
        )}
        {(inquiry?.draft.imageIds.length ?? 0) > 0 && (
          <ul aria-label="Images attached to this message" className="mb-3 flex flex-wrap gap-2">
            {inquiry!.draft.imageIds.map((id, index) => (
              <li key={id} className="relative h-16 w-16">
                <MediaImage
                  assetId={id}
                  alt={`Attached image ${index + 1}`}
                  className="h-full border"
                />
                <button
                  type="button"
                  aria-label={`Remove attached image ${index + 1}`}
                  onClick={() => {
                    setAttachmentError(null);
                    onDraft({
                      imageIds: inquiry!.draft.imageIds.filter((imageId) => imageId !== id),
                    });
                  }}
                  className="absolute -right-1 -top-1 rounded-full border bg-card p-0.5 text-muted-foreground hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2">
          <label htmlFor={`inquiry-draft-${session.id}`} className="sr-only">
            Your question or follow-up
          </label>
          <textarea
            ref={input}
            id={`inquiry-draft-${session.id}`}
            value={inquiry?.draft.text ?? ""}
            disabled={!inquiry}
            onChange={(event) => onDraft({ text: event.target.value })}
            rows={1}
            maxLength={TUTOR_INPUT_LIMITS.answer}
            placeholder="Ask a question…"
            onPaste={(event) => {
              const images = Array.from(event.clipboardData.files).filter((file) =>
                file.type.startsWith("image/"),
              );
              if (images.length) {
                event.preventDefault();
                void attach(images);
              }
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229 &&
                !busy &&
                !importing &&
                !voiceCapturing &&
                canSend
              ) {
                event.preventDefault();
                send();
              }
            }}
            className="min-h-11 min-w-0 flex-1 resize-none overflow-y-auto rounded-xl border bg-background px-3 py-2.5 text-sm leading-relaxed outline-none focus:border-primary disabled:opacity-50"
          />
          <label
            title="Attach image"
            className="map-icon shrink-0 cursor-pointer !text-muted-foreground"
          >
            {importing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ImagePlus className="h-4 w-4" />
            )}
            <span className="sr-only">Attach image</span>
            <input
              type="file"
              aria-label="Attach image to question"
              accept="image/png,image/jpeg,image/webp"
              multiple
              disabled={
                !inquiry || importing || inquiry.draft.imageIds.length >= MEDIA_LIMITS.imageCount
              }
              onChange={(event) => {
                void attach(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
              className="hidden"
            />
          </label>
          <button
            type="button"
            aria-label={voice.phase === "recording" ? "Finish recording" : "Speak a question"}
            title={voice.phase === "recording" ? "Finish recording" : "Speak a question"}
            disabled={
              !inquiry || busy || importing || (voiceCapturing && voice.phase !== "recording")
            }
            onClick={() => {
              if (voice.phase === "recording") voice.finishRecording();
              else {
                setVoiceReplies(true);
                void voice.record();
              }
            }}
            className={`map-icon shrink-0 disabled:opacity-40 ${voice.phase === "recording" ? "!bg-primary !text-primary-foreground" : ""}`}
          >
            {voice.phase === "recording" ? (
              <Square className="h-4 w-4" />
            ) : voiceCapturing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>
          <button
            type="submit"
            disabled={busy || importing || !canSend || voiceCapturing}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </div>
        {!!inquiry?.draft.imageIds.length && (
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
            Images stay local until you press Send.
          </p>
        )}
      </form>
    </aside>
  );
}
