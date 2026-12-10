import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  MarkerType,
  SelectionMode,
  applyNodeChanges,
  useReactFlow,
  type Node,
  type Edge,
  type Connection,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  HelpCircle,
  ImagePlus,
  Link2,
  Maximize2,
  MessageCircle,
  Pencil,
  Plus,
  Redo2,
  Shapes,
  StickyNote,
  Settings2,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { tutorTurn } from "@/lib/tutor.functions";
import { findExcerpts } from "@/lib/sources";
import {
  useSessions,
  addNode,
  hiddenIds,
  intakeText,
  mapSummary,
  findSameConcept,
  patchCard,
  patchNode,
  type Session,
} from "@/lib/session-store";
import {
  createInquiry,
  patchInquiryDraft,
  commitInquiryTurn,
  recentInquiryContext,
} from "@/lib/inquiries";
import {
  addSibling,
  addFreeCard,
  addSketchCard,
  appendSketchStroke,
  undoSketchStroke,
  applyCanvasPositions,
  captureCanvas,
  restoreCanvas,
  connectItems,
  disconnectItems,
  deleteCanvasItem,
  deleteCanvasItems,
  flowId,
  refFromFlowId,
  sameRef,
  type CanvasSnapshot,
} from "@/lib/canvas-edit";
import type { CanvasItemRef, CanvasSelection, ImageCard, SketchCard } from "@/lib/editor-types";
import { importMedia, prepareTutorImages } from "@/lib/media";
import { canvasShortcut } from "@/lib/editor-shortcuts";
import { isPictureDrag, readPictureDrop, fetchDroppedPicture } from "@/lib/picture-drop";
import {
  beginMapRequest,
  cancelMapRequest,
  finishMapRequest,
  isMapRequestPending,
  ownsMapRequest,
  useMapRequestPending,
} from "@/lib/editor-requests";
import { ChatGptConnection, useChatGptConnection } from "@/components/ChatGptConnection";
import { RelationshipLabel } from "./RelationshipLabel";
import { ConceptNode, OrganicEdge, type ConceptData } from "./nodes";
import { MapCtx, type MapActions } from "./map-context";
import { CARD_MIME } from "./canvas-boxes";
import { CardShelf } from "./CardShelf";
import { ImageCardNode } from "./ImageCardNode";
import { MediaImage } from "./MediaImage";
import { InquiryPanel } from "./InquiryPanel";
import { ContentBlocks } from "./ContentBlocks";
import { MapNoteNode } from "./MapNoteNode";
import { SketchCardNode } from "./SketchCardNode";
import { cn } from "@/lib/utils";

const nodeTypes = {
  concept: ConceptNode,
  note: MapNoteNode,
  image: ImageCardNode,
  sketch: SketchCardNode,
};
const edgeTypes = { organic: OrganicEdge };
type History = { past: CanvasSnapshot[]; future: CanvasSnapshot[] };
type VisualRequest = { anchorId?: string; question?: string };

function asksForSketch(question: string) {
  return /\b(?:explain|teach|show|demonstrate)\b[^.!?\n]*\bvisually\b|(?:^|[.!?]\s+)\s*(?:draw|sketch)\b/i.test(
    question,
  );
}

const histories = new Map<string, History>();
function historyFor(id: string): History {
  const existing = histories.get(id);
  if (existing) return existing;
  const created: History = { past: [], future: [] };
  histories.set(id, created);
  return created;
}

export function MapCanvas({ sessionId }: { sessionId: string }) {
  return (
    <ReactFlowProvider>
      <Editor sessionId={sessionId} />
    </ReactFlowProvider>
  );
}
function Editor({ sessionId }: { sessionId: string }) {
  const session = useSessions((s) => s.sessions[sessionId]);
  const update = useSessions((s) => s.update);
  const navigate = useNavigate(),
    call = useServerFn(tutorTurn),
    rf = useReactFlow();
  const connection = useChatGptConnection();
  const { ready: connectionReady, refresh: refreshConnection } = connection;
  const canvas = useRef<HTMLDivElement>(null),
    fileInput = useRef<HTMLInputElement>(null);
  const importTarget = useRef<string | null>(null),
    dragStart = useRef<CanvasSnapshot | null>(null);
  const history = useRef<History>(historyFor(sessionId));
  const [, redraw] = useState(0);
  const [selectedItems, setSelectedItems] = useState<CanvasItemRef[]>([]);
  const [selectedLink, setSelectedLink] = useState<string | null>(null);
  const selection = useMemo<CanvasSelection>(
    () =>
      selectedLink
        ? { kind: "link", id: selectedLink }
        : selectedItems.length === 1
          ? selectedItems[0]!
          : null,
    [selectedLink, selectedItems],
  );
  const setSelection = useCallback((next: CanvasSelection) => {
    setSelectedLink(next?.kind === "link" ? next.id : null);
    setSelectedItems(next && next.kind !== "link" ? [next] : []);
  }, []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sidebar, setSidebar] = useState(true),
    [inspecting, setInspecting] = useState(false);
  const [shelf, setShelf] = useState(false),
    [help, setHelp] = useState(false);
  const [readingExpanded, setReadingExpanded] = useState(false);
  const [connectionSettings, setConnectionSettings] = useState(false);
  const [readerWidth, setReaderWidth] = useState(540);
  const readerResize = useRef<{ x: number; width: number } | null>(null);
  const busy = useMapRequestPending(sessionId);
  const [importing, setImporting] = useState(false);
  const [pictureOver, setPictureOver] = useState(false);
  const importInFlight = useRef(false);
  const busyRef = useRef(false),
    autoAttempted = useRef(new Set<string>());
  const [failure, setFailure] = useState<{ inquiryId: string; message: string } | null>(null);
  const [attachId, setAttachId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<CanvasItemRef | null>(null);
  const [sketchSteps, setSketchSteps] = useState<Record<string, string | null>>({});
  const [activeSketchTurn, setActiveSketchTurn] = useState<string | null>(null);
  const [lessonTarget, setLessonTarget] = useState<{ turnId: string } | null>(null);
  busyRef.current = busy;
  const get = useCallback(() => useSessions.getState().sessions[sessionId], [sessionId]);
  const inquiry = session?.inquiries?.find((q) => q.id === session.activeInquiryId) ?? null;
  const concept =
    selection?.kind === "concept" ? session?.nodes.find((n) => n.id === selection.id) : undefined;
  const image =
    selection?.kind === "image" ? session?.images?.find((n) => n.id === selection.id) : undefined;
  const sketch =
    selection?.kind === "sketch"
      ? session?.sketches?.find((item) => item.id === selection.id)
      : undefined;
  const note =
    selection?.kind === "note"
      ? session?.cards?.find((card) => card.id === selection.id)
      : undefined;
  const link =
    selection?.kind === "link" ? session?.links?.find((n) => n.id === selection.id) : undefined;
  const conceptExplanation = concept
    ? [...(session?.cards ?? [])].reverse().find((card) => card.nodeId === concept.id)
    : undefined;
  const focusCanvas = useCallback(
    () => requestAnimationFrame(() => canvas.current?.focus({ preventScroll: true })),
    [],
  );
  const remember = useCallback(
    (snapshot: CanvasSnapshot) => {
      history.current.past.push(snapshot);
      if (history.current.past.length > 50) history.current.past.shift();
      history.current.future = [];
      histories.set(sessionId, history.current);
      redraw((v) => v + 1);
    },
    [sessionId],
  );
  const edit = useCallback(
    (fn: (s: Session) => Session, tutor = false) => {
      if (busyRef.current && !tutor) return;
      update(sessionId, (s) => {
        const before = captureCanvas(s),
          next = fn(s);
        if (JSON.stringify(before) !== JSON.stringify(captureCanvas(next))) remember(before);
        return next;
      });
    },
    [update, sessionId, remember],
  );
  const undo = useCallback(
    (redo = false) => {
      if (busyRef.current) return;
      const from = redo ? history.current.future : history.current.past;
      const to = redo ? history.current.past : history.current.future;
      const snapshot = from.pop();
      if (!snapshot) return;
      update(sessionId, (s) => {
        to.push(captureCanvas(s));
        return restoreCanvas(s, snapshot);
      });
      redraw((v) => v + 1);
      setSelection(null);
      setEditingId(null);
      focusCanvas();
    },
    [sessionId, update, focusCanvas, setSelection],
  );
  const addChild = useCallback(
    (parentId: string, sibling = false) => {
      let id = "";
      edit((s) => {
        const result = sibling ? addSibling(s, parentId) : addNode(s, parentId, "New idea");
        id = result[0];
        return result[1];
      });
      if (id) {
        setSelection({ kind: "concept", id });
        setEditingId(id);
        setInspecting(false);
      }
    },
    [edit, setSelection],
  );
  const addFree = useCallback(
    (position?: { x: number; y: number }) => {
      const box = canvas.current?.getBoundingClientRect();
      const point =
        position ??
        rf.screenToFlowPosition({
          x: (box?.left ?? 0) + (box?.width ?? 600) * 0.6,
          y: (box?.top ?? 0) + (box?.height ?? 600) * 0.6,
        });
      let id = "";
      edit((s) => {
        const result = addFreeCard(s, point);
        id = result[0];
        return result[1];
      });
      if (id) {
        setSelection({ kind: "concept", id });
        setEditingId(id);
        setInspecting(false);
      }
    },
    [edit, rf, setSelection],
  );
  const addSketch = useCallback(
    (position?: { x: number; y: number }) => {
      const box = canvas.current?.getBoundingClientRect();
      const point =
        position ??
        rf.screenToFlowPosition({
          x: (box?.left ?? 0) + (box?.width ?? 600) * 0.52,
          y: (box?.top ?? 0) + (box?.height ?? 600) * 0.52,
        });
      let id = "";
      edit((s) => {
        const result = addSketchCard(s, point);
        id = result[0];
        return result[1];
      });
      if (id) setSelection({ kind: "sketch", id });
    },
    [edit, rf, setSelection],
  );
  const removeSelected = useCallback(() => {
    if ((!selection && !selectedItems.length) || busyRef.current) return;
    edit((s) =>
      selection?.kind === "link"
        ? disconnectItems(s, selection.id)
        : deleteCanvasItems(s, selectedItems),
    );
    setSelection(null);
    setEditingId(null);
    focusCanvas();
  }, [selection, selectedItems, edit, focusCanvas, setSelection]);
  const newInquiry = useCallback(
    (text = "", anchor = "root", imageIds: string[] = []) => {
      let id = "";
      update(sessionId, (s) => {
        const [createdId, next] = createInquiry(s, text, anchor, imageIds);
        id = createdId;
        return next;
      });
      setSidebar(true);
      setInspecting(false);
      setShelf(false);
      setFailure(null);
      setLessonTarget(null);
      setReadingExpanded(false);
      return id;
    },
    [sessionId, update],
  );
  const askImage = useCallback(
    (picture: ImageCard) => {
      const s = get(),
        active = s?.inquiries?.find((q) => q.id === s.activeInquiryId);
      if (
        active &&
        !active.draft.imageIds.includes(picture.assetId) &&
        active.draft.imageIds.length >= 3
      ) {
        toast.error("Attach up to three images to one message. Remove an image to add another.");
        return;
      }
      if (active)
        update(sessionId, (state) =>
          patchInquiryDraft(state, active.id, {
            imageIds: Array.from(new Set([...active.draft.imageIds, picture.assetId])),
          }),
        );
      else newInquiry("", picture.conceptId ?? "root", [picture.assetId]);
      setSidebar(true);
      setInspecting(false);
      setShelf(false);
    },
    [sessionId, update, newInquiry, get],
  );
  const send = useCallback(
    async (id: string, visual?: VisualRequest) => {
      const s = get(),
        q = s?.inquiries?.find((item) => item.id === id);
      if (!s || !q || busyRef.current) return;
      const question =
        visual?.question ??
        (q.draft.text.trim() || (q.draft.imageIds.length ? "Explain this picture." : ""));
      if (!question) return;
      const requestedAnchor = visual?.anchorId ?? q.anchorNodeId;
      const anchor = s.nodes.find((node) => node.id === requestedAnchor)?.id ?? "root";
      if (visual?.anchorId && anchor !== visual.anchorId) return;
      const wantSketch = !!visual || !!s.autoSketch || asksForSketch(question);
      if (!connectionReady) {
        setFailure({
          inquiryId: id,
          message: "Connect your ChatGPT plan to ask the tutor. Your draft and pictures are saved.",
        });
        return;
      }
      const requestId = crypto.randomUUID();
      const controller = new AbortController();
      if (!beginMapRequest(sessionId, requestId, controller)) return;
      busyRef.current = true;
      setFailure(null);
      // A retry or new sketch version uses the saved question. The current draft
      // and its attachments belong to a different, unsent message.
      const imageIds = visual?.question === undefined ? [...q.draft.imageIds] : [],
        draftRevision = visual?.question === undefined ? q.draft.revision : null;
      try {
        const images = imageIds.length ? await prepareTutorImages(imageIds) : undefined;
        controller.signal.throwIfAborted();
        const excerpts = s.sources?.length ? await findExcerpts(s.id, question) : undefined;
        controller.signal.throwIfAborted();
        const result = await call({
          signal: controller.signal,
          data: {
            mode: "inquiry",
            goal: q.title.slice(0, 500) || question.slice(0, 500),
            answer: question,
            subject: s.goal.slice(0, 300),
            intake: intakeText(s.intake),
            excerpts,
            activeNodeId: anchor,
            recent: recentInquiryContext(s, id),
            map: mapSummary(s).slice(0, 12000),
            ...(wantSketch ? { sketch: true } : {}),
            ...(images ? { images } : {}),
          },
        });
        if (!ownsMapRequest(sessionId, requestId)) return;
        if (!result.ok) {
          setFailure({ inquiryId: id, message: result.message });
          if (result.status === 401 || result.status === 403) void refreshConnection();
          return;
        }
        if (!get()?.inquiries?.some((item) => item.id === id)) return;
        edit(
          (state) =>
            commitInquiryTurn(state, id, {
              requestId,
              question,
              imageIds,
              draftRevision,
              output: result.data,
              requestAnchorId: anchor,
              ...(result.data.sketch && canvas.current
                ? {
                    sketchMeasurements: new Map(
                      rf.getNodes().map((node) => [node.id, node.measured ?? {}]),
                    ),
                  }
                : {}),
              ...(visual?.anchorId ? { sketchAnchorId: visual.anchorId } : {}),
            }),
          true,
        );
        if (!wantSketch && s.nodes.length <= 1)
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              if (canvas.current && get()?.activeInquiryId === id)
                void rf.fitView({ padding: 0.25, maxZoom: 1, duration: 400 });
            }),
          );
      } catch (error) {
        if (!ownsMapRequest(sessionId, requestId)) return;
        const message =
          error instanceof TypeError
            ? "Couldn't reach AllMind. Make sure the local app is running, then try again."
            : error instanceof Error && /picture|image|format|large|storage/i.test(error.message)
              ? error.message
              : "The tutor couldn't finish this request. Your draft and pictures are saved; please try again.";
        setFailure({ inquiryId: id, message });
      } finally {
        finishMapRequest(sessionId, requestId);
        busyRef.current = isMapRequestPending(sessionId);
      }
    },
    [call, connectionReady, refreshConnection, edit, rf, get, sessionId],
  );
  const explainVisually = useCallback(
    (anchorId: string) => {
      if (isMapRequestPending(sessionId)) return;
      const node = get()?.nodes.find((item) => item.id === anchorId);
      if (!node) return;
      const id = newInquiry(`Explain ${node.label.slice(0, 300)} visually.`, anchorId);
      if (id) void send(id, { anchorId });
    },
    [get, newInquiry, send, sessionId],
  );
  const cancelTutor = useCallback(() => {
    cancelMapRequest(sessionId);
    busyRef.current = false;
  }, [sessionId]);
  useEffect(() => {
    if (!inquiry?.autoSend || !connection.ready || autoAttempted.current.has(inquiry.id)) return;
    autoAttempted.current.add(inquiry.id);
    void send(inquiry.id);
  }, [inquiry, connection.ready, send]);
  const importFiles = useCallback(
    async (files: File[], position?: { x: number; y: number }, conceptId: string | null = null) => {
      if (!files.length || busyRef.current || importInFlight.current) return;
      importInFlight.current = true;
      setImporting(true);
      try {
        const records = [];
        for (const file of files) records.push(await importMedia(file, sessionId));
        const box = canvas.current?.getBoundingClientRect();
        const center =
          position ??
          rf.screenToFlowPosition({
            x: (box?.left ?? 0) + (box?.width ?? 600) / 2,
            y: (box?.top ?? 0) + (box?.height ?? 600) / 2,
          });
        const pictures: ImageCard[] = records.map((asset, i) => ({
          id: crypto.randomUUID(),
          assetId: asset.id,
          caption: asset.name.replace(/\.[^.]+$/, ""),
          x: center.x + i * 32,
          y: center.y + i * 32,
          width: 280,
          height: Math.max(140, Math.min(360, (280 * asset.height) / asset.width)) + 48,
          conceptId,
          createdAt: Date.now(),
        }));
        edit((s) => ({ ...s, images: [...(s.images ?? []), ...pictures] }), true);
        if (conceptId) setSelection({ kind: "concept", id: conceptId });
        else if (pictures[0]) setSelection({ kind: "image", id: pictures[0].id });
        toast.success(
          "Picture saved locally. Choose Ask about this image to share it with the tutor.",
        );
        focusCanvas();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Couldn't import this picture.");
      } finally {
        importInFlight.current = false;
        setImporting(false);
      }
    },
    [sessionId, rf, edit, focusCanvas, setSelection],
  );
  const chooseFiles = useCallback((conceptId: string | null = null) => {
    importTarget.current = conceptId;
    fileInput.current?.click();
  }, []);
  const conceptExists = useCallback(
    (label: string) => {
      const s = get();
      return !!s && !!findSameConcept(s, inquiry?.anchorNodeId ?? "root", label);
    },
    [get, inquiry?.anchorNodeId],
  );
  const locateConceptId = useCallback(
    (id: string) => {
      const s = get();
      if (!s) return;
      const node = s.nodes.find((item) => item.id === id);
      if (!node) return;
      const ancestors = new Set<string>();
      let current = node;
      while (current.parentId && !ancestors.has(current.parentId)) {
        ancestors.add(current.parentId);
        const parent = s.nodes.find((item) => item.id === current.parentId);
        if (!parent) break;
        current = parent;
      }
      if (s.nodes.some((item) => ancestors.has(item.id) && item.collapsed))
        edit((state) => ({
          ...state,
          nodes: state.nodes.map((item) =>
            ancestors.has(item.id) && item.collapsed ? { ...item, collapsed: false } : item,
          ),
        }));
      setSelection({ kind: "concept", id: node.id });
      setReadingExpanded(false);
      setInspecting(false);
      setShelf(false);
      if (window.matchMedia("(max-width: 767px)").matches) setSidebar(false);
      focusCanvas();
      requestAnimationFrame(() =>
        requestAnimationFrame(
          () =>
            void rf.setCenter(node.x, node.y, {
              zoom: Math.max(0.75, Math.min(rf.getZoom(), 1.1)),
              duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350,
            }),
        ),
      );
    },
    [get, edit, setSelection, focusCanvas, rf],
  );
  const locateConcept = useCallback(
    (label: string) => {
      const s = get();
      const found = s && findSameConcept(s, inquiry?.anchorNodeId ?? "root", label);
      if (found) locateConceptId(found.id);
    },
    [get, inquiry?.anchorNodeId, locateConceptId],
  );
  const setSketchStep = useCallback((turnId: string, stepId: string | null) => {
    setSketchSteps((previous) =>
      previous[turnId] === stepId ? previous : { ...previous, [turnId]: stepId },
    );
    setActiveSketchTurn(turnId);
  }, []);
  const openSketchLesson = useCallback(
    (inquiryId: string, turnId: string) => {
      if (
        !get()?.inquiries?.some(
          (item) => item.id === inquiryId && item.turns.some((turn) => turn.id === turnId),
        )
      )
        return;
      update(sessionId, (s) => ({ ...s, activeInquiryId: inquiryId }));
      setLessonTarget({ turnId });
      setSidebar(true);
      setInspecting(false);
      setShelf(false);
      setReadingExpanded(false);
    },
    [get, sessionId, update],
  );
  const locateSketch = useCallback(
    (id: string, stepId?: string) => {
      const teaching = get()?.sketches?.find((item) => item.id === id)?.teaching;
      if (!teaching) return;
      if (stepId) setSketchStep(teaching.turnId, stepId);
      setSelection({ kind: "sketch", id });
      setReadingExpanded(false);
      if (window.matchMedia("(max-width: 767px)").matches) setSidebar(false);
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!canvas.current) return;
          void rf.fitView({
            nodes: [{ id: flowId({ kind: "sketch", id }) }],
            padding: 0.2,
            maxZoom: 1.1,
            duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350,
          });
        }),
      );
    },
    [get, rf, setSelection, setSketchStep],
  );
  const resizeReader = useCallback((width: number) => {
    setReaderWidth(Math.max(420, Math.min(width, 800, window.innerWidth - 280)));
  }, []);
  const actions = useMemo<MapActions>(
    () => ({
      busy,
      selectionCount: selectedItems.length,
      locateConcept,
      conceptExists,
      openCard: (id) => {
        setSelection({ kind: "note", id });
        setInspecting(true);
        setShelf(false);
        setSidebar(true);
        setReadingExpanded(true);
      },
      selectedId: selection?.kind === "concept" ? selection.id : null,
      editingId,
      setEditing: (id) => {
        setEditingId(id);
        if (!id) focusCanvas();
      },
      rename: (id, label) =>
        edit((s) => ({
          ...patchNode(s, id, { label }),
          ...(id === "root" ? { goal: label } : {}),
        })),
      addChild,
      toggleCollapse: (id) =>
        edit((s) => patchNode(s, id, { collapsed: !s.nodes.find((n) => n.id === id)?.collapsed })),
      remove: (id) => {
        edit((s) => deleteCanvasItem(s, { kind: "concept", id }));
        setSelection(null);
      },
      accept: (id) => edit((s) => patchNode(s, id, { ghost: false })),
      askAbout: (id) => newInquiry("", id),
      answer: () => {},
      explain: () => {},
      dismiss: () => {},
      freeAsk: (text) => newInquiry(text),
      resume: () => setSidebar(true),
      closeFree: () => {},
      toggleBoxFold: () => {},
      placeCard: (id, pos) => edit((s) => patchCard(s, id, { placed: pos ?? { x: 150, y: 150 } })),
      unplaceCard: (id) =>
        edit((s) => patchCard(deleteCanvasItem(s, { kind: "note", id }), id, { placed: null })),
      toggleCardFold: (id) =>
        edit((s) => patchCard(s, id, { folded: !s.cards?.find((c) => c.id === id)?.folded })),
      deleteCard: (id) =>
        edit((s) => ({
          ...deleteCanvasItem(s, { kind: "note", id }),
          cards: (s.cards ?? []).filter((c) => c.id !== id),
        })),
      importPicture: (id) => chooseFiles(id),
      askImage: (id) => {
        const picture = get()?.images?.find((item) => item.id === id);
        if (picture) askImage(picture);
      },
      detachImage: (id) =>
        edit((s) => ({
          ...s,
          images: (s.images ?? []).map((item) =>
            item.id === id ? { ...item, conceptId: null } : item,
          ),
        })),
      renameImage: (id, caption) =>
        edit((s) => ({
          ...s,
          images: (s.images ?? []).map((item) => (item.id === id ? { ...item, caption } : item)),
        })),
    }),
    [
      busy,
      selection,
      selectedItems.length,
      setSelection,
      locateConcept,
      conceptExists,
      editingId,
      edit,
      addChild,
      newInquiry,
      focusCanvas,
      chooseFiles,
      askImage,
      get,
    ],
  );

  const derived = useMemo(() => {
    if (!session) return { nodes: [] as Node[], edges: [] as Edge[] };
    const hidden = hiddenIds(session);
    const selectedIds = new Set(selectedItems.map(flowId));
    const selected = (kind: CanvasItemRef["kind"], id: string) =>
      selectedIds.has(flowId({ kind, id }));
    const byId = new Map(session.nodes.map((node) => [node.id, node]));
    const activeTeaching = session.sketches?.find(
      (item) => item.teaching?.turnId === activeSketchTurn,
    )?.teaching;
    const activeStep = activeTeaching?.diagram.steps.find(
      (step) => step.lessonStepId === sketchSteps[activeTeaching.turnId],
    );
    const highlightedConcept = activeStep
      ? (activeTeaching?.diagram.elements.find(
          (element) =>
            element.linkedConceptId && activeStep.highlightElementIds?.includes(element.id),
        )?.linkedConceptId ?? activeTeaching?.conceptId)
      : null;
    const depths = new Map<string, number>();
    for (const node of session.nodes) {
      let current = node,
        depth = 0;
      const seen = new Set<string>();
      while (current.parentId && byId.has(current.parentId) && !seen.has(current.id)) {
        seen.add(current.id);
        current = byId.get(current.parentId)!;
        depth += 1;
      }
      depths.set(node.id, depth + (current.kind === "root" ? 0 : 1));
    }
    const nodes: Node[] = session.nodes
      .filter((n) => !hidden.has(n.id))
      .map((node) => ({
        id: flowId({ kind: "concept", id: node.id }),
        type: "concept",
        origin: [0.5, 0.5],
        position: { x: node.x, y: node.y },
        selected: selected("concept", node.id),
        connectable: !busy,
        data: {
          node,
          childCount: session.nodes.filter((n) => n.parentId === node.id).length,
          depth: depths.get(node.id) ?? 1,
          asking: node.id === highlightedConcept,
          images: session.images?.filter((item) => item.conceptId === node.id) ?? [],
        } satisfies ConceptData,
      }));
    for (const card of session.cards ?? [])
      if (card.placed)
        nodes.push({
          id: flowId({ kind: "note", id: card.id }),
          type: "note",
          position: card.placed,
          selected: selected("note", card.id),
          data: {
            card,
            label:
              card.nodeLabel ??
              session.nodes.find((n) => n.id === card.nodeId)?.label ??
              "Saved explanation",
          },
        });
    for (const picture of session.images ?? [])
      if (!picture.conceptId)
        nodes.push({
          id: flowId({ kind: "image", id: picture.id }),
          type: "image",
          position: { x: picture.x, y: picture.y },
          style: { width: picture.width, height: picture.height },
          selected: selected("image", picture.id),
          data: {
            image: picture,
            busy,
            grouped: selectedItems.length > 1,
            editing: editingId === "image:" + picture.id,
            onPatch: (patch: Partial<ImageCard>) =>
              edit((s) => ({
                ...s,
                images: (s.images ?? []).map((item) =>
                  item.id === picture.id ? { ...item, ...patch } : item,
                ),
              })),
            onAsk: () => askImage(picture),
            onAttach: () => setAttachId(picture.id),
            onDetach: () => actions.detachImage(picture.id),
            onRemove: () => {
              edit((s) => deleteCanvasItem(s, { kind: "image", id: picture.id }));
              setSelection(null);
            },
            onEditingDone: () => {
              setEditingId(null);
              focusCanvas();
            },
          },
        });
    for (const sketch of session.sketches ?? []) {
      const teaching = sketch.teaching;
      const lesson =
        teaching &&
        session.inquiries
          ?.find((item) => item.id === teaching.inquiryId)
          ?.turns.find((turn) => turn.id === teaching.turnId);
      nodes.push({
        id: flowId({ kind: "sketch", id: sketch.id }),
        type: "sketch",
        position: { x: sketch.x, y: sketch.y },
        style: { width: sketch.width, height: sketch.height },
        selected: selected("sketch", sketch.id),
        data: {
          sketch,
          busy,
          ...(teaching && {
            activeLessonStepId: sketchSteps[teaching.turnId],
            lessonStepTitles: Object.fromEntries(
              lesson?.blocks.flatMap((block) =>
                block.type === "step" && block.id ? [[block.id, block.title]] : [],
              ) ?? [],
            ),
            onLessonStep: (stepId: string | null) => setSketchStep(teaching.turnId, stepId),
            onLocateConcept: !busy ? locateConceptId : undefined,
            onOpenLesson: lesson
              ? () => openSketchLesson(teaching.inquiryId, teaching.turnId)
              : undefined,
            onRegenerate:
              lesson && teaching.conceptId
                ? () => {
                    openSketchLesson(teaching.inquiryId, teaching.turnId);
                    void send(teaching.inquiryId, {
                      question: lesson.question,
                      anchorId: teaching.conceptId!,
                    });
                  }
                : undefined,
          }),
          onPatch: (patch: Partial<SketchCard>) =>
            edit((s) => ({
              ...s,
              sketches: (s.sketches ?? []).map((item) =>
                item.id === sketch.id ? { ...item, ...patch } : item,
              ),
            })),
          onAddStroke: (stroke: Parameters<typeof appendSketchStroke>[2]) =>
            edit((s) => appendSketchStroke(s, sketch.id, stroke)),
          onUndoStroke: () => edit((s) => undoSketchStroke(s, sketch.id)),
        },
      });
    }
    const visible = new Set(nodes.map((node) => node.id));
    const edges: Edge[] = session.edges
      .filter((edge) => visible.has(edge.source) && visible.has(edge.target))
      .map((edge) => ({
        id: "tree:" + edge.id,
        source: edge.source,
        target: edge.target,
        type: "organic",
        selectable: false,
        data: { kind: edge.kind, depth: depths.get(edge.target) ?? 1, label: edge.label ?? null },
      }));
    for (const card of session.cards ?? [])
      if (card.placed && visible.has(card.nodeId))
        edges.push({
          id: "attachment:" + card.id,
          source: card.nodeId,
          target: flowId({ kind: "note", id: card.id }),
          type: "organic",
          selectable: false,
          data: { kind: "note", depth: 3, label: null },
        });
    for (const sketch of session.sketches ?? []) {
      const anchor = sketch.teaching?.conceptId;
      if (anchor && visible.has(anchor))
        edges.push({
          id: "sketch-attachment:" + sketch.id,
          source: anchor,
          target: flowId({ kind: "sketch", id: sketch.id }),
          targetHandle: "in",
          type: "organic",
          selectable: false,
          data: { kind: "note", depth: 3, label: null },
        });
    }
    for (const relation of session.links ?? []) {
      const source = flowId(relation.source),
        target = flowId(relation.target);
      if (visible.has(source) && visible.has(target))
        edges.push({
          id: "manual:" + relation.id,
          source,
          target,
          sourceHandle: "out",
          targetHandle: "in",
          type: "organic",
          selectable: true,
          selected: selection?.kind === "link" && selection.id === relation.id,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 14,
            height: 14,
            color:
              selection?.kind === "link" && selection.id === relation.id
                ? "var(--primary)"
                : "var(--sage)",
          },
          data: { kind: "link", label: relation.label, depth: 1 },
        });
    }
    return { nodes, edges };
  }, [
    session,
    selection,
    selectedItems,
    busy,
    editingId,
    edit,
    askImage,
    actions,
    focusCanvas,
    setSelection,
    activeSketchTurn,
    sketchSteps,
    setSketchStep,
    openSketchLesson,
    locateConceptId,
    send,
  ]);
  const [rfNodes, setRfNodes] = useState<Node[]>([]);
  useEffect(
    () =>
      setRfNodes((prev) => {
        const old = new Map(prev.map((n) => [n.id, n]));
        return derived.nodes.map((node) => ({
          ...node,
          ...(old.get(node.id)?.measured ? { measured: old.get(node.id)!.measured! } : {}),
          ...(old.get(node.id)?.dragging
            ? { position: old.get(node.id)!.position, dragging: true }
            : {}),
        }));
      }),
    [derived.nodes],
  );
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setRfNodes((nodes) =>
        applyNodeChanges(
          changes.filter((c) => c.type !== "remove"),
          nodes,
        ),
      );
      const selections = changes.filter((c) => c.type === "select");
      if (!selections.length) return;
      if (selections.some((change) => change.selected)) setSelectedLink(null);
      setSelectedItems((previous) => {
        const s = get();
        if (!s) return previous;
        const next = new Map(previous.map((ref) => [flowId(ref), ref]));
        for (const change of selections) {
          const ref = refFromFlowId(s, change.id);
          if (change.selected && ref) next.set(change.id, ref);
          else next.delete(change.id);
        }
        const result = [...next.values()];
        return result.length === previous.length &&
          result.every((ref, i) => sameRef(ref, previous[i]!))
          ? previous
          : result;
      });
    },
    [get],
  );
  const startDrag = useCallback(() => {
    const s = get();
    if (s && !dragStart.current) dragStart.current = captureCanvas(s);
  }, [get]);
  const finishDrag = useCallback(
    (nodes: Node[]) => {
      if (busyRef.current) {
        dragStart.current = null;
        return;
      }
      const s = get();
      if (!s) return;
      const before = dragStart.current ?? captureCanvas(s);
      const changes = nodes.flatMap((node) => {
        const ref = refFromFlowId(s, node.id);
        return ref ? [{ ref, position: node.position }] : [];
      });
      update(sessionId, (state) => applyCanvasPositions(state, changes));
      const after = get();
      if (after && JSON.stringify(before) !== JSON.stringify(captureCanvas(after)))
        remember(before);
      dragStart.current = null;
    },
    [get, update, sessionId, remember],
  );
  const connect = useCallback(
    (c: Connection) => {
      const s = get();
      if (!s) return;
      const source = refFromFlowId(s, c.source),
        target = refFromFlowId(s, c.target);
      if (source && target) edit((state) => connectItems(state, source, target));
      setConnectFrom(null);
      focusCanvas();
    },
    [edit, focusCanvas, get],
  );
  const selectItem = useCallback(
    (id: string, additive = false) => {
      const s = get(),
        ref = s ? refFromFlowId(s, id) : null;
      if (!ref) return;
      if (connectFrom) {
        edit((state) => connectItems(state, connectFrom, ref));
        setConnectFrom(null);
      }
      if (connectFrom) setSelection(ref);
      else {
        setSelectedLink(null);
        if (!additive)
          setSelectedItems((previous) =>
            previous.length > 1 && previous.some((item) => sameRef(item, ref)) ? previous : [ref],
          );
      }
      setInspecting(false);
      focusCanvas();
    },
    [connectFrom, edit, focusCanvas, get, setSelection],
  );
  if (!session)
    return (
      <div className="grid h-screen place-items-center bg-background">
        <Link to="/">Open your maps</Link>
      </div>
    );
  return (
    <MapCtx.Provider value={actions}>
      <main className="paper flex h-dvh min-h-0 flex-col overflow-hidden">
        <h1 className="sr-only">{session.goal}</h1>
        <div className="relative flex min-h-0 flex-1">
          <div
            className="relative min-h-0 min-w-0 flex-1"
            inert={sidebar && readingExpanded}
            onDragEnterCapture={(event) => {
              if (isPictureDrag(event.dataTransfer)) setPictureOver(true);
            }}
            onDragOverCapture={(event) => {
              if (
                isPictureDrag(event.dataTransfer) ||
                event.dataTransfer.types.includes(CARD_MIME)
              ) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }
            }}
            onDragLeaveCapture={(event) => {
              if (
                !(event.relatedTarget instanceof window.Node) ||
                !event.currentTarget.contains(event.relatedTarget)
              )
                setPictureOver(false);
            }}
            onDropCapture={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setPictureOver(false);
              const position = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });
              const cardId = event.dataTransfer.getData(CARD_MIME);
              if (cardId) {
                actions.placeCard(cardId, position);
                return;
              }
              const drop = readPictureDrop(event.dataTransfer);
              if (drop.kind === "none") return;
              if (busyRef.current || importInFlight.current) {
                toast.error("Wait for the current action to finish, then drop the picture again.");
                return;
              }
              if (drop.kind === "unsupported") {
                toast.error(drop.message);
                return;
              }
              if (drop.kind === "files") {
                void importFiles(drop.files, position);
                return;
              }
              importInFlight.current = true;
              setImporting(true);
              void fetchDroppedPicture(drop.url)
                .then(async (file) => {
                  importInFlight.current = false;
                  await importFiles([file], position);
                })
                .catch((error: unknown) => {
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : "Save the picture and drag its file here.",
                  );
                })
                .finally(() => {
                  importInFlight.current = false;
                  setImporting(false);
                });
            }}
          >
            <div
              ref={canvas}
              tabIndex={0}
              role="region"
              aria-label="Mind map canvas"
              className="h-full w-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
              onDoubleClick={(event) => {
                if (
                  (event.target as Element).closest(
                    ".react-flow__node,.react-flow__edge,input,textarea,button",
                  )
                )
                  return;
                event.preventDefault();
                addFree(rf.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
              }}
              onKeyDown={(event) => {
                const command = canvasShortcut(event, event.target);
                if (!command) return;
                if ((command === "child" || command === "sibling") && selection?.kind !== "concept")
                  return;
                event.preventDefault();
                if (command === "escape") {
                  setSelection(null);
                  setEditingId(null);
                  setConnectFrom(null);
                  canvas.current?.blur();
                }
                if (command === "undo") undo();
                if (command === "redo") undo(true);
                if (command === "remove") removeSelected();
                if (command === "child" && selection?.kind === "concept") addChild(selection.id);
                if (command === "sibling" && selection?.kind === "concept")
                  addChild(selection.id, true);
                if (command === "rename" && selection?.kind === "concept")
                  setEditingId(selection.id);
                if (command === "rename" && selection?.kind === "image")
                  setEditingId("image:" + selection.id);
              }}
              onPaste={(event) => {
                if ((event.target as HTMLElement).closest("input,textarea,[contenteditable=true]"))
                  return;
                const pictures = Array.from(event.clipboardData.files).filter((file) =>
                  file.type.startsWith("image/"),
                );
                if (pictures.length) {
                  event.preventDefault();
                  void importFiles(pictures);
                }
              }}
            >
              <ReactFlow
                nodes={rfNodes}
                edges={derived.edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                onNodesChange={onNodesChange}
                onNodeClick={(event, node) => {
                  if (
                    (event.target as Element).closest(
                      "input,textarea,button,select,[contenteditable=true]",
                    )
                  )
                    return;
                  selectItem(node.id, event.shiftKey || event.metaKey || event.ctrlKey);
                }}
                onPaneClick={() => {
                  setSelection(null);
                  setEditingId(null);
                  setConnectFrom(null);
                  focusCanvas();
                }}
                onEdgeClick={(_, edge) => {
                  if (edge.id.startsWith("manual:")) {
                    setSelection({ kind: "link", id: edge.id.slice(7) });
                    setInspecting(true);
                    setShelf(false);
                    setSidebar(true);
                    focusCanvas();
                  }
                }}
                onConnect={connect}
                isValidConnection={(c) => !!c.source && !!c.target && c.source !== c.target}
                onNodeDragStart={startDrag}
                onNodeDragStop={(_, node, nodes) => finishDrag(nodes.length ? nodes : [node])}
                nodesDraggable={!busy}
                nodesConnectable={!busy}
                deleteKeyCode={null}
                selectionKeyCode={null}
                selectionOnDrag={!busy}
                selectionMode={SelectionMode.Partial}
                multiSelectionKeyCode={["Meta", "Control", "Shift"]}
                panOnScroll
                panOnScrollSpeed={1}
                zoomOnScroll={false}
                zoomOnPinch
                zoomActivationKeyCode={null}
                zoomOnDoubleClick={false}
                panOnDrag={[1, 2]}
                minZoom={0.15}
                maxZoom={2}
                fitView
                fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
                proOptions={{ hideAttribution: true }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={28}
                  size={1}
                  color="var(--paper-dot)"
                />
              </ReactFlow>
            </div>
            {pictureOver && (
              <div
                role="status"
                className="pointer-events-none absolute inset-3 z-50 grid place-items-center rounded-3xl border-2 border-dashed border-primary bg-background/85"
              >
                <div className="rounded-2xl border bg-card px-6 py-4 text-center shadow-paper">
                  <ImagePlus className="mx-auto mb-2 h-6 w-6 text-primary" />
                  <p className="font-display text-xl">Drop picture here</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Stays local until you send it to the tutor.
                  </p>
                </div>
              </div>
            )}
            <div className="absolute left-3 top-3 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-1 rounded-2xl border bg-card/95 p-1.5 shadow-paper backdrop-blur">
              <Tool label="All maps" onClick={() => navigate({ to: "/" })}>
                <ArrowLeft />
              </Tool>
              <Tool
                label="Add subbranch (Tab)"
                disabled={busy}
                onClick={() => addChild(concept?.id ?? "root")}
              >
                <Plus />
              </Tool>
              <Tool label="Add free card" disabled={busy} onClick={() => addFree()}>
                <StickyNote />
              </Tool>
              <Tool label="Add sketchpad" disabled={busy} onClick={() => addSketch()}>
                <Pencil />
              </Tool>
              <Tool
                label={importing ? "Importing picture…" : "Import picture"}
                disabled={busy || importing}
                onClick={() => chooseFiles()}
              >
                <ImagePlus />
              </Tool>
              <Tool
                label="Connect selected card"
                disabled={busy || !selection || selection.kind === "link"}
                active={!!connectFrom}
                onClick={() => {
                  if (selection && selection.kind !== "link") {
                    setConnectFrom(selection);
                    focusCanvas();
                  }
                }}
              >
                <Link2 />
              </Tool>
              <span className="mx-1 h-5 border-l" />
              <Tool
                label="Undo (⌘/Ctrl Z)"
                disabled={busy || !history.current.past.length}
                onClick={() => undo()}
              >
                <Undo2 />
              </Tool>
              <Tool
                label="Redo (⌘/Ctrl Shift Z)"
                disabled={busy || !history.current.future.length}
                onClick={() => undo(true)}
              >
                <Redo2 />
              </Tool>
              <Tool
                label="Fit view"
                onClick={() => rf.fitView({ padding: 0.25, maxZoom: 1.2, duration: 400 })}
              >
                <Maximize2 />
              </Tool>
              <Tool
                label="Conversation cards"
                active={shelf}
                onClick={() => {
                  setShelf((v) => !v);
                  setSidebar(true);
                  setInspecting(false);
                }}
              >
                <StickyNote />
              </Tool>
              <Tool label="Keyboard shortcuts" active={help} onClick={() => setHelp((v) => !v)}>
                <HelpCircle />
              </Tool>
              <Tool
                label="Tutor"
                active={sidebar && !inspecting && !shelf}
                onClick={() => {
                  if (!inquiry) newInquiry();
                  setSidebar((value) => !inquiry || inspecting || shelf || !value);
                  setInspecting(false);
                  setShelf(false);
                  setReadingExpanded(false);
                }}
              >
                <MessageCircle />
              </Tool>
              <Tool
                label="ChatGPT settings"
                active={connectionSettings}
                onClick={() => setConnectionSettings((value) => !value)}
              >
                <Settings2 />
              </Tool>
            </div>
            {selection && !busy && (
              <div className="absolute bottom-4 left-3 flex flex-wrap gap-2 rounded-2xl border bg-card/95 p-2 shadow-paper">
                {concept && (
                  <>
                    <button
                      type="button"
                      className="map-button"
                      onClick={() => newInquiry("", concept.id)}
                    >
                      <MessageCircle />
                      Ask about this card
                    </button>
                    <button
                      type="button"
                      className="map-button"
                      onClick={() => explainVisually(concept.id)}
                    >
                      <Shapes />
                      Explain visually
                    </button>
                  </>
                )}
                {image && (
                  <button type="button" className="map-button" onClick={() => askImage(image)}>
                    <MessageCircle />
                    Ask about this image
                  </button>
                )}
                <button
                  type="button"
                  className="map-button"
                  onClick={() => {
                    setInspecting((v) => !v);
                    setSidebar(true);
                    setShelf(false);
                  }}
                >
                  Details
                </button>
                {concept?.kind !== "root" && (
                  <Tool label="Delete selection" onClick={removeSelected}>
                    <Trash2 />
                  </Tool>
                )}
              </div>
            )}
            {selectedItems.length > 1 && !busy && (
              <div
                role="toolbar"
                aria-label="Selected cards"
                className="absolute bottom-4 left-3 flex items-center gap-2 rounded-2xl border bg-card/95 p-2 shadow-paper"
              >
                <span className="px-2 text-sm">{selectedItems.length} cards selected</span>
                <button type="button" className="map-button" onClick={removeSelected}>
                  <Trash2 />
                  Delete selected
                </button>
                <Tool
                  label="Clear selection"
                  onClick={() => {
                    setSelection(null);
                    focusCanvas();
                  }}
                >
                  <X />
                </Tool>
              </div>
            )}
            {connectFrom && (
              <div
                role="status"
                className="pointer-events-none absolute bottom-20 left-3 rounded-full border bg-card px-4 py-2 text-sm shadow-paper"
              >
                Choose a card to connect. Escape cancels.
              </div>
            )}
            {help && (
              <div className="absolute left-3 top-20 z-30 max-w-sm rounded-2xl border bg-card p-4 shadow-paper">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg">Map shortcuts</h2>
                  <Tool label="Close shortcuts" onClick={() => setHelp(false)}>
                    <X />
                  </Tool>
                </div>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm">
                  {[
                    ["Tab", "Add child"],
                    ["Enter", "Add sibling"],
                    ["F2", "Rename"],
                    ["Delete / ⌫", "Delete selection"],
                    ["⌘/Ctrl Z", "Undo map edit"],
                    ["⌘/Ctrl Shift Z", "Redo"],
                    ["Escape", "Clear selection"],
                    ["Drag a dot", "Connect cards"],
                    ["Two-finger slide", "Move canvas"],
                    ["Pinch", "Zoom"],
                    ["Click-drag canvas", "Select cards together"],
                    ["Double-click canvas", "Add free card"],
                  ].map(([key, value]) => (
                    <div className="contents" key={key}>
                      <dt className="font-medium text-primary">{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs text-muted-foreground">
                  Click a card or canvas first. Typing and text-field shortcuts keep their normal
                  behavior.
                </p>
              </div>
            )}
          </div>
          {sidebar && (
            <aside
              aria-label="Learning sidebar"
              style={{ "--reader-width": `${readerWidth}px` } as CSSProperties}
              className={cn(
                "z-40 flex min-h-0 flex-col gap-2 bg-background/95 p-2 backdrop-blur",
                readingExpanded
                  ? "absolute inset-0 shadow-bubble md:p-4"
                  : "absolute inset-x-2 bottom-2 h-[82dvh] max-h-[calc(100dvh-88px)] rounded-2xl border shadow-bubble md:relative md:inset-auto md:h-auto md:max-h-none md:w-[min(var(--reader-width),calc(100vw-280px))] md:shrink-0 md:rounded-none md:border-0 md:border-l md:shadow-none",
              )}
            >
              {!readingExpanded && (
                <div
                  role="separator"
                  aria-label="Resize explanation panel"
                  aria-orientation="vertical"
                  aria-valuemin={420}
                  aria-valuemax={800}
                  aria-valuenow={readerWidth}
                  tabIndex={0}
                  className="absolute inset-y-0 -left-1 z-50 hidden w-2 cursor-col-resize touch-none rounded-full hover:bg-primary/20 focus-visible:bg-primary/30 focus-visible:outline-none md:block"
                  onPointerDown={(event) => {
                    readerResize.current = { x: event.clientX, width: readerWidth };
                    event.currentTarget.setPointerCapture(event.pointerId);
                    event.preventDefault();
                  }}
                  onPointerMove={(event) => {
                    const origin = readerResize.current;
                    if (origin) resizeReader(origin.width + origin.x - event.clientX);
                  }}
                  onPointerUp={() => {
                    readerResize.current = null;
                  }}
                  onPointerCancel={() => {
                    readerResize.current = null;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                      event.preventDefault();
                      resizeReader(readerWidth + (event.key === "ArrowLeft" ? 40 : -40));
                    }
                    if (event.key === "Home" || event.key === "End") {
                      event.preventDefault();
                      resizeReader(event.key === "Home" ? 420 : 800);
                    }
                  }}
                />
              )}
              {shelf ? (
                <CardShelf
                  inline
                  session={session}
                  onClose={() => setShelf(false)}
                  onPlace={actions.placeCard}
                  onUnplace={actions.unplaceCard}
                  onDelete={actions.deleteCard}
                />
              ) : inspecting && (concept || image || link || note || sketch) ? (
                <section className="mx-auto flex min-h-0 w-full max-w-[960px] flex-1 flex-col overflow-auto rounded-2xl border bg-card p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-lg">
                      {note
                        ? "Saved explanation"
                        : sketch?.teaching
                          ? "Teaching sketch"
                          : sketch
                            ? "Sketchpad"
                            : "Card details"}
                    </h2>
                    <Tool
                      label="Close details"
                      onClick={() => {
                        setInspecting(false);
                        setReadingExpanded(false);
                      }}
                    >
                      <X />
                    </Tool>
                  </div>
                  {sketch && (
                    <p className="mt-5 text-sm text-muted-foreground">
                      This sketch is stored with this map on your device. It is not sent to ChatGPT.
                    </p>
                  )}
                  {note && (
                    <article className="mx-auto mt-6 w-full max-w-[720px] space-y-6">
                      {note.q && <h3 className="font-display text-2xl leading-snug">{note.q}</h3>}
                      <ContentBlocks
                        blocks={note.blocks}
                        fallback={note.a}
                        visual={note.visual}
                        onLocateConcept={busy ? undefined : locateConcept}
                        conceptExists={conceptExists}
                      />
                    </article>
                  )}
                  {concept && (
                    <>
                      <label className="mt-4 text-xs text-muted-foreground">
                        Title
                        <input
                          key={concept.id}
                          defaultValue={concept.label}
                          onBlur={(event) => {
                            if (event.target.value.trim() && event.target.value !== concept.label)
                              actions.rename(concept.id, event.target.value.trim());
                          }}
                          className="map-input mt-1"
                        />
                      </label>
                      {concept.detail && (
                        <p className="mt-3 text-sm leading-relaxed">{concept.detail}</p>
                      )}
                      <div className="mt-4">
                        <ContentBlocks
                          blocks={conceptExplanation?.blocks}
                          fallback={conceptExplanation?.a ?? concept.explanation}
                          visual={conceptExplanation?.visual ?? concept.visual}
                          onLocateConcept={busy ? undefined : locateConcept}
                          conceptExists={conceptExists}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        className="map-button mt-4"
                        onClick={() => chooseFiles(concept.id)}
                      >
                        <ImagePlus />
                        Attach picture
                      </button>
                      <button
                        type="button"
                        className="map-button mt-2"
                        onClick={() => newInquiry("", concept.id)}
                      >
                        Ask about this card
                      </button>
                    </>
                  )}
                  {image && (
                    <>
                      <div className="mt-3">
                        <MediaImage assetId={image.assetId} alt={image.caption} />
                      </div>
                      <label className="mt-3 text-xs text-muted-foreground">
                        Caption
                        <input
                          key={image.id}
                          defaultValue={image.caption}
                          onBlur={(event) =>
                            edit((s) => ({
                              ...s,
                              images: (s.images ?? []).map((item) =>
                                item.id === image.id
                                  ? { ...item, caption: event.target.value }
                                  : item,
                              ),
                            }))
                          }
                          className="map-input mt-1"
                        />
                      </label>
                      <button
                        type="button"
                        className="map-button mt-3"
                        onClick={() => setAttachId(image.id)}
                      >
                        Attach to a concept
                      </button>
                      <button
                        type="button"
                        className="map-button mt-2"
                        onClick={() => askImage(image)}
                      >
                        Ask about this image
                      </button>
                    </>
                  )}
                  {link && (
                    <>
                      <p className="mt-3 text-sm text-muted-foreground">
                        A relationship between cards. It does not change branch parentage.
                      </p>
                      <RelationshipLabel
                        key={link.id}
                        label={link.label}
                        onCommit={(label) =>
                          edit((s) => ({
                            ...s,
                            links: (s.links ?? []).map((item) =>
                              item.id === link.id ? { ...item, label } : item,
                            ),
                          }))
                        }
                      />
                      <button
                        type="button"
                        disabled={busy}
                        className="map-button mt-3"
                        onClick={removeSelected}
                      >
                        <Trash2 />
                        Remove connection
                      </button>
                    </>
                  )}
                </section>
              ) : (
                <InquiryPanel
                  session={session}
                  inquiry={inquiry}
                  busy={busy}
                  error={
                    failure && inquiry && failure.inquiryId === inquiry.id ? failure.message : null
                  }
                  onDraft={(patch) => {
                    if (inquiry) update(sessionId, (s) => patchInquiryDraft(s, inquiry.id, patch));
                  }}
                  onSend={() => {
                    if (inquiry) void send(inquiry.id);
                  }}
                  onCancel={cancelTutor}
                  sketchSteps={sketchSteps}
                  lessonTarget={lessonTarget}
                  onLocateSketch={locateSketch}
                  onRetrySketch={(turn) => {
                    if (inquiry) void send(inquiry.id, { question: turn.question });
                  }}
                  onNew={() => newInquiry()}
                  onSelect={(id) => {
                    update(sessionId, (s) => ({ ...s, activeInquiryId: id }));
                    setLessonTarget(null);
                    setFailure(null);
                  }}
                  onClose={() => setSidebar(false)}
                  readingExpanded={readingExpanded}
                  onToggleReading={() => setReadingExpanded((value) => !value)}
                  onLocateConcept={locateConcept}
                  conceptExists={conceptExists}
                />
              )}
            </aside>
          )}
          {connectionSettings && (
            <section
              aria-label="ChatGPT settings"
              className="absolute right-3 top-3 z-[80] w-[min(360px,calc(100%-24px))] rounded-2xl border bg-background p-2 shadow-bubble"
            >
              <div className="flex justify-end">
                <Tool label="Close ChatGPT settings" onClick={() => setConnectionSettings(false)}>
                  <X />
                </Tool>
              </div>
              <ChatGptConnection connection={connection} compact disabled={busy} />
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border-t px-3 py-3 text-sm">
                <input
                  type="checkbox"
                  checked={!!session.autoSketch}
                  onChange={(event) => {
                    const autoSketch = event.target.checked;
                    update(sessionId, (s) => ({ ...s, autoSketch }));
                  }}
                  className="mt-1 accent-primary"
                />
                <span>Automatically add teaching sketches</span>
              </label>
            </section>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          aria-label="Import pictures"
          accept="image/png,image/jpeg,image/webp"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void importFiles(files, undefined, importTarget.current);
          }}
        />
        {attachId && (
          <div
            className="fixed inset-0 z-[2000] grid place-items-center bg-foreground/25 p-4 backdrop-blur-sm"
            onClick={() => setAttachId(null)}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-label="Attach picture to concept"
              className="w-full max-w-sm rounded-3xl border bg-card p-5 shadow-bubble"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-xl">Attach picture</h2>
                <Tool label="Close attach picture" onClick={() => setAttachId(null)}>
                  <X />
                </Tool>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                Choose a concept. The picture will appear inside its card.
              </p>
              <div className="mt-4 max-h-64 space-y-1 overflow-auto">
                {session.nodes.map((node) => (
                  <button
                    type="button"
                    key={node.id}
                    className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-secondary"
                    onClick={() => {
                      edit((s) => ({
                        ...s,
                        images: (s.images ?? []).map((item) =>
                          item.id === attachId ? { ...item, conceptId: node.id } : item,
                        ),
                      }));
                      setAttachId(null);
                      setSelection({ kind: "concept", id: node.id });
                    }}
                  >
                    {node.label}
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>
    </MapCtx.Provider>
  );
}
function Tool({
  label,
  onClick,
  disabled = false,
  active = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn("map-icon", active && "bg-primary/10 text-primary")}
    >
      {children}
    </button>
  );
}
