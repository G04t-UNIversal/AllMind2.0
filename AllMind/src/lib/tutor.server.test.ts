// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedChatGptFetch, ChatGptError, getSelectedChatGptModel } from "./chatgpt.server";
import { runTutor } from "./tutor.server";
import type { TeachingSketch } from "./teaching-sketch";

vi.mock("./chatgpt.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chatgpt.server")>()),
  authenticatedChatGptFetch: vi.fn(),
  getSelectedChatGptModel: vi.fn(),
}));

const validOutput = {
  restatedGoal: null,
  criteria: null,
  verdict: null,
  feedback: null,
  explanation: "Vectors describe quantities with both size and direction.",
  visual: null,
  action: "ask",
  targetNodeId: "vectors",
  newNodes: null,
  edgeLabels: null,
  linkToId: null,
  question: "What two things does a vector describe?",
  concepts: null,
  mapLinks: null,
  criteriaMet: null,
  summary: null,
  nextInquiry: null,
};

function completed(output: unknown) {
  const event = {
    type: "response.completed",
    response: {
      status: "completed",
      output: [
        { type: "message", content: [{ type: "output_text", text: JSON.stringify(output) }] },
      ],
    },
  };
  return new Response(`data: ${JSON.stringify(event)}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

describe("subscription-backed tutor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSelectedChatGptModel).mockResolvedValue("account-selected-model");
  });

  it("sends structured lesson context through the account-selected model", async () => {
    vi.mocked(authenticatedChatGptFetch).mockResolvedValue(completed(validOutput));
    const result = await runTutor({
      mode: "focus",
      goal: "Understand vectors",
      activeNodeId: "vectors",
      excerpts: "Page 4: a vector has magnitude and direction.",
    });
    expect(result).toEqual({ ok: true, data: validOutput });
    const [path, options] = vi.mocked(authenticatedChatGptFetch).mock.calls[0]!;
    const body = JSON.parse(String(options?.body));
    expect(path).toBe("/responses");
    expect(body.model).toBe("account-selected-model");
    expect(body.store).toBe(false);
    expect(body.stream).toBe(true);
    expect(body.input[0].content).toContain("Page 4: a vector has magnitude and direction.");
    expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
    expect(body.text.format.schema.properties).not.toHaveProperty("sketch");
    for (const unsupported of ["temperature", "max_output_tokens", "previous_response_id", "tools"])
      expect(body).not.toHaveProperty(unsupported);
  });

  it("rejects invalid tutor actions before they can change a map", async () => {
    vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
      completed({ ...validOutput, action: "run_shell" }),
    );
    expect(await runTutor({ mode: "next", goal: "Vectors" })).toMatchObject({
      ok: false,
      status: 502,
    });
  });

  it("does not expose network or credential-bearing error details", async () => {
    vi.mocked(authenticatedChatGptFetch).mockRejectedValue(
      new Error("Authorization: Bearer secret"),
    );
    const result = await runTutor({ mode: "next", goal: "Vectors" });
    expect(result).toMatchObject({ ok: false, status: 502 });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

it("uses the latest inquiry instead of advancing a curriculum", async () => {
  vi.mocked(getSelectedChatGptModel).mockResolvedValue("chosen-model");
  vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
    completed({
      ...validOutput,
      blocks: [{ type: "example", text: "A force of 2 N pushes to the right." }],
      check: null,
      question: null,
    }),
  );
  const result = await runTutor({
    mode: "inquiry",
    goal: "Physics",
    answer: "Why does direction matter?",
    recent: "Earlier question: what is speed?",
  });
  expect(result.ok).toBe(true);
  const [, init] = vi.mocked(authenticatedChatGptFetch).mock.calls.at(-1)!;
  const body = JSON.parse(String(init!.body));
  expect(body.instructions).toContain("Do not start a curriculum");
  expect(body.input[0].content).toContain("LATEST USER MESSAGE:\nWhy does direction matter?");
  expect(body.text.format.schema.required).toContain("blocks");
  expect(body.text.format.schema.required).toContain("check");
});

it("sends only explicitly attached validated images as multimodal content", async () => {
  vi.mocked(getSelectedChatGptModel).mockResolvedValue("vision-model");
  vi.mocked(authenticatedChatGptFetch).mockResolvedValue(completed(validOutput));
  const data = btoa(String.fromCharCode(137, 80, 78, 71, 13, 10, 26, 10));
  await runTutor({
    mode: "inquiry",
    goal: "Physics",
    answer: "Explain the diagram",
    images: [{ id: "image-1", mime: "image/png", data }],
  });
  const [, init] = vi.mocked(authenticatedChatGptFetch).mock.calls.at(-1)!;
  const body = JSON.parse(String(init!.body));
  expect(body.input[0].content).toEqual([
    { type: "input_text", text: expect.stringContaining("Explain the diagram") },
    { type: "input_image", image_url: `data:image/png;base64,${data}` },
  ]);
});

it("rejects invalid attachment bytes before any model request", async () => {
  vi.mocked(authenticatedChatGptFetch).mockClear();
  const result = await runTutor({
    mode: "inquiry",
    goal: "Physics",
    images: [{ id: "bad", mime: "image/png", data: btoa("not an image") }],
  });
  expect(result).toMatchObject({ ok: false, status: 400 });
  expect(authenticatedChatGptFetch).not.toHaveBeenCalled();
});

const amidesBlocks = [
  {
    type: "context",
    title: "Where amides fit",
    text: "Amides are one family of carboxylic acid derivatives. These belong to the broader family of carbonyl compounds.",
    path: ["Carbonyl compounds", "Carboxylic acid derivatives", "Amides"],
  },
  {
    type: "step",
    title: "Recognize the broader family",
    text: "A carbonyl compound contains a carbon atom double-bonded to oxygen. That shared feature connects the families on this part of the map.",
    conceptLabel: "Carbonyl compounds",
  },
  {
    type: "step",
    title: "Narrow the family",
    text: "A carboxylic acid derivative has a group in place of the acid's hydroxyl group. The attached group tells us which derivative family it belongs to.",
    conceptLabel: "Carboxylic acid derivatives",
  },
  {
    type: "step",
    title: "Identify an amide",
    text: "An amide has nitrogen directly attached to the carbonyl carbon. The connection to nitrogen is what distinguishes it here.",
    conceptLabel: "Amides",
  },
];

it("accepts a linked context and teaching steps for a specialized question", async () => {
  const concepts = [
    {
      label: "Carbonyl compounds",
      detail: "Contain a carbon-oxygen double bond.",
      edgeLabel: "includes",
      parentId: "root",
      parentIndex: null,
    },
    {
      label: "Carboxylic acid derivatives",
      detail: "Share the carboxylic acid derivative pattern.",
      edgeLabel: "includes",
      parentId: null,
      parentIndex: 0,
    },
    {
      label: "Amides",
      detail: "Contain nitrogen attached to a carbonyl carbon.",
      edgeLabel: "includes",
      parentId: null,
      parentIndex: 1,
    },
  ];
  const reply = { ...validOutput, blocks: amidesBlocks, check: null, question: null, concepts };
  vi.mocked(authenticatedChatGptFetch).mockResolvedValue(completed(reply));

  expect(
    await runTutor({ mode: "inquiry", goal: "Organic chemistry", answer: "What are amides?" }),
  ).toEqual({ ok: true, data: reply });
  const [, options] = vi.mocked(authenticatedChatGptFetch).mock.calls.at(-1)!;
  const request = JSON.parse(String(options!.body));
  const variants = request.text.format.schema.properties.blocks.items.anyOf;
  const contextSchema = variants.find((variant: { properties: { type: { enum: string[] } } }) =>
    variant.properties.type.enum.includes("context"),
  );
  const stepSchema = variants.find((variant: { properties: { type: { enum: string[] } } }) =>
    variant.properties.type.enum.includes("step"),
  );
  expect(contextSchema.properties.path).toMatchObject({ minItems: 2, maxItems: 6 });
  expect(contextSchema.required).toEqual(["type", "title", "text", "path"]);
  expect(stepSchema.required).toEqual(["type", "title", "text", "conceptLabel"]);
  expect(request.instructions).toContain("Never assume the learner understands a term");
  expect(request.instructions).toContain("3–6 titled step blocks");
  expect(request.instructions).toContain(
    "Carbonyl compounds → Carboxylic acid derivatives → Amides",
  );
  expect(request.text.format.schema.required).toContain("mapLinks");
  expect(request.instructions).toContain("one simple example through several steps");
});

it("allows enough bounded response space for context, teaching steps and six map concepts", async () => {
  const concepts = Array.from({ length: 6 }, (_, index) => ({
    label: `Concept ${index + 1}`,
    detail: "One explained idea.",
    edgeLabel: "includes",
    parentId: index === 0 ? "root" : null,
    parentIndex: index === 0 ? null : index - 1,
  }));
  const teaching = Array.from({ length: 12 }, (_, index) => ({
    type: "step",
    title: `Idea ${index + 1}`,
    text: "One part of the explanation.",
    conceptLabel: null,
  }));
  vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
    completed({ ...validOutput, blocks: teaching, concepts }),
  );
  expect(await runTutor({ mode: "inquiry", goal: "A specialized question" })).toMatchObject({
    ok: true,
  });
  const [, options] = vi.mocked(authenticatedChatGptFetch).mock.calls.at(-1)!;
  const wire = JSON.parse(String(options!.body)).text.format.schema.properties;
  expect(wire.blocks.maxItems).toBe(12);
  expect(wire.concepts.anyOf[0].maxItems).toBe(6);
  expect(wire.concepts.anyOf[0].items.properties.parentIndex).toMatchObject({
    minimum: 0,
    maximum: 5,
  });
});

it.each([
  ["a context path with no broader category", [{ ...amidesBlocks[0], path: ["Amides"] }]],
  ["an unbounded context path", [{ ...amidesBlocks[0], path: Array(7).fill("Family") }]],
  ["a blank teaching title", [{ ...amidesBlocks[1], title: " " }]],
  ["a missing map label field", [{ type: "step", title: "One idea", text: "Explain it." }]],
  ["too many teaching blocks", Array(13).fill(amidesBlocks[1])],
])("rejects %s before the reply can be committed", async (_name, invalidBlocks) => {
  vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
    completed({ ...validOutput, blocks: invalidBlocks }),
  );
  expect(await runTutor({ mode: "inquiry", goal: "Amides" })).toMatchObject({
    ok: false,
    status: 502,
  });
});

it("rejects an answer that exceeds the map-concept growth bound", async () => {
  const concepts = Array.from({ length: 7 }, (_, index) => ({
    label: `Concept ${index}`,
    detail: null,
    edgeLabel: null,
    parentId: "root",
    parentIndex: null,
  }));
  vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
    completed({ ...validOutput, blocks: amidesBlocks, concepts }),
  );
  expect(await runTutor({ mode: "inquiry", goal: "Amides" })).toMatchObject({
    ok: false,
    status: 502,
  });
});

const vectorLesson = {
  ...validOutput,
  blocks: [
    {
      type: "step",
      id: "components",
      title: "Read the components",
      text: "Move two units right and then one unit up. The arrow points from the origin to (2, 1).",
      conceptLabel: "Vectors",
    },
  ],
};
const vectorSketch = {
  id: "vector-components",
  schemaVersion: 1,
  title: "The vector (2, 1)",
  linkedConceptIds: ["vectors", "coordinate-plane"],
  viewBox: { width: 1000, height: 700 },
  elements: [
    {
      id: "vector",
      type: "arrow",
      tone: "terracotta",
      linkedConceptId: "vectors",
      x1: 200,
      y1: 480,
      x2: 560,
      y2: 300,
      strokeWidth: 8,
    },
  ],
  steps: [{ id: "displacement", lessonStepId: "components", elementIdsToReveal: ["vector"] }],
} satisfies TeachingSketch;
const visualRequest = {
  mode: "inquiry",
  goal: "Understand vectors",
  answer: "Explain (2, 1) visually.",
  activeNodeId: "vectors",
  map: "CONCEPTS (id | label | kind | status | parent ID | summary):\ncoordinate-plane | Coordinates | concept | active | root |",
  sketch: true,
} as const;

describe("structured canvas teaching sketches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSelectedChatGptModel).mockResolvedValue("account-selected-model");
  });

  it("extends the same strict, streaming response only when the sketch is requested", async () => {
    vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
      completed({ ...vectorLesson, sketch: vectorSketch }),
    );
    expect(await runTutor(visualRequest)).toEqual({
      ok: true,
      data: { ...vectorLesson, sketch: vectorSketch },
    });
    const [path, options] = vi.mocked(authenticatedChatGptFetch).mock.calls[0]!;
    const request = JSON.parse(String(options?.body));
    expect(path).toBe("/responses");
    expect(request.model).toBe("account-selected-model");
    expect(request.store).toBe(false);
    expect(request.stream).toBe(true);
    expect(request.text.format).toMatchObject({ type: "json_schema", strict: true });
    const { required, properties } = request.text.format.schema;
    expect(required).toContain("sketch");
    expect(properties.sketch.anyOf[1]).toEqual({ type: "null" });
    const step = properties.blocks.items.anyOf.find(
      (variant: { properties: { type: { enum: string[] } } }) =>
        variant.properties.type.enum.includes("step"),
    );
    expect(step.required).toContain("id");
    expect(request.instructions).toContain("Check arithmetic and intermediate results");
  });

  it("preserves the full lesson when a useful sketch is unavailable", async () => {
    vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
      completed({ ...vectorLesson, sketch: null }),
    );
    expect(await runTutor(visualRequest)).toEqual({
      ok: true,
      data: { ...vectorLesson, sketchError: "unavailable" },
    });
  });

  it.each([
    ["shape", { ...vectorSketch, elements: [{ type: "private lesson text" }] }, "schema"],
    ["concept", { ...vectorSketch, linkedConceptIds: ["nonexistent"] }, "references"],
    [
      "step",
      { ...vectorSketch, steps: [{ ...vectorSketch.steps[0], lessonStepId: "nonexistent" }] },
      "references",
    ],
  ])("discards an invalid %s only and logs the rejection class", async (_name, sketch, reason) => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
        completed({ ...vectorLesson, sketch }),
      );
      expect(await runTutor(visualRequest)).toEqual({
        ok: true,
        data: { ...vectorLesson, sketchError: "invalid" },
      });
      expect(warning).toHaveBeenCalledExactlyOnceWith(
        `[AllMind] Teaching sketch rejected (${reason}).`,
      );
    } finally {
      warning.mockRestore();
    }
  });

  it("never uses an incomplete stream to render a partially received sketch", async () => {
    const events = [
      {
        type: "response.output_text.delta",
        delta: JSON.stringify({ ...vectorLesson, sketch: vectorSketch }),
      },
      { type: "response.incomplete" },
    ];
    vi.mocked(authenticatedChatGptFetch).mockResolvedValue(
      new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")),
    );
    expect(await runTutor(visualRequest)).toMatchObject({ ok: false, status: 502 });
  });

  it("passes cancellation to the existing transport even when it wraps the abort error", async () => {
    const abort = new AbortController();
    vi.mocked(authenticatedChatGptFetch).mockImplementation(
      (_path, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new ChatGptError(503, "connection_unavailable", "Wrapped transport error."));
          });
        }),
    );
    const pending = runTutor(visualRequest, abort.signal);
    await vi.waitFor(() => expect(authenticatedChatGptFetch).toHaveBeenCalledOnce());
    abort.abort();
    await expect(pending).resolves.toEqual({
      ok: false,
      status: 499,
      message: "Request cancelled.",
    });
  });
});
