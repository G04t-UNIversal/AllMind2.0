# AllMind

AllMind is a local visual learning workspace powered by an eligible ChatGPT subscription through official **Sign in with ChatGPT**. No OpenAI API key, Lovable AI key, or API billing setup is required.

## Learn from your questions

Start with what you want to understand. Your first question creates a map with one root; a title, learning preferences, and textbooks are optional. You can create and edit maps before connecting ChatGPT. When connected, a new map submits its initial question once. After that, you decide when to send each follow-up.

The inquiry panel keeps your questions, explanations, examples, visuals, and drafts together. Follow-up questions continue that inquiry; **New question** starts another thread on the same map. An optional **Try a check** reveals a recall question without sending it or advancing a curriculum. The map grows by a few relevant concepts at a time, with repeated ideas refined rather than duplicated.

Explanations can contain formulas, charts, locally rendered diagrams, molecules, and sourced pictures. You can also attach your own images for a supported model to explain. Selected textbook excerpts can ground an answer in your notes. Useful exchanges remain available as cards you can place on the canvas.

Specialized topics begin with their relevant broader family, then numbered teaching steps, a useful visual or example, and a takeaway. For example, an Amides explanation first shows **Organic chemistry → Carbonyl compounds → Carboxylic acid derivatives → Amides**. Only the context needed for your question is added; this does not start a preset learning route. A card's presence in the map is not treated as proof that you already understand it.

The explanation pane has a compact question box and no permanent top or connection bars. Drag its divider to adjust its width, or select **Expand explanation** for a full reading view. New replies open at their beginning. Click a concept in a context path or teaching step to reveal and highlight its card without changing inquiries. Placed conversation cards also have **Read explanation** for their full saved response. Connection and model controls are available under **ChatGPT settings** in the canvas toolbar.

Select a concept and choose **Explain visually**, or ask the tutor to explain a topic visually. To request sketches with ordinary questions in a map, turn on **Automatically add teaching sketches** under **ChatGPT settings**. The tutor sends drawing instructions through the same subscription connection. AllMind draws the validated result next to the concept after the reply completes. Choose **Find teaching sketch** in the lesson to bring it into view.

Play a teaching sketch step by step or choose **Show all**. The sketch and written lesson highlight matching steps. Drag the card to move it, select it to resize it, or use **Annotate sketch** to add local ink. Regenerating creates another card so the original and its annotations stay available. If a sketch is unavailable, the written lesson remains available and offers a retry.

## Run locally

On this Mac, double-click **Open AllMind.command** in the parent AllMind folder to start the installed production build and open Chrome at `http://127.0.0.1:3001`. Keep its Terminal window open while using the app. The launcher reuses an already running server; after a restart, double-click it again. It does not install anything or change login settings.

Install Node.js 22.13 or newer and npm, then run in this folder:

```sh
npm ci
npm run dev
```

Open [AllMind on this computer](http://127.0.0.1:3000). Use the same address consistently: another port, `localhost`, and the original hosted app have separate browser storage.

1. Enter your first question and select **Start exploring**.
2. To use the tutor, select **Continue with ChatGPT**, sign in on OpenAI's page, and allow ChatGPT plan usage for AllMind.
3. Return to AllMind and choose an available model from your account's model list.
4. Continue your inquiry, attach a picture, or choose a concept to explore.

Account eligibility, model availability, image-input support, and usage limits come from ChatGPT. Failed requests retain your draft and attachments. AllMind never falls back to API-key billing. Internet access is required for tutoring and optional public visuals and fonts.

This is a personal app for one person on this computer. Its server listens on `127.0.0.1` and checks local request origins.

For a production build, stop the development server, then run:

```sh
npm run build
npm start
```

`npm run preview` also starts this production build at the same local address.

Production also keeps [the earlier preview address](http://127.0.0.1:3001) available through the same local tutor connection, so maps created there remain accessible. The two addresses keep separate browser storage; open each map at the address where you created it.

## Edit the canvas

Select a concept, note, picture, or manual connection to inspect it. Drag items to arrange them, drag connection dots to link cards, and resize picture cards. Pictures can sit on the canvas or inside a concept; **Ask about this image** attaches one to the inquiry draft for explicit sharing.

Slide two fingers to move the canvas; pinch to zoom. Press the trackpad and drag over a blank area to draw a selection rectangle. Cards touched by the rectangle join the selection. Drag a selected card to move the group, or use Shift/Cmd/Ctrl-click to add or remove individual cards. Space+drag, the middle mouse button, and the right mouse button also move the canvas.

Use **Free card** in the toolbar, or double-click blank canvas, to add an independent card without a branch parent. Name it, move it, and connect it like any other concept. Enter adds another independent card; Tab starts a child branch. Branches taper smoothly, with stronger branches near the root and finer lines deeper in the map.

When the canvas has focus:

| Shortcut                  | Action                                                                   |
| ------------------------- | ------------------------------------------------------------------------ |
| Tab                       | Add a child concept                                                      |
| Enter                     | Add a sibling; the root adds a child; a free card adds another free card |
| F2 or double-click a card | Rename                                                                   |
| Delete / Backspace        | Remove selected cards or branches; the root is protected                 |
| Cmd/Ctrl+Z                | Undo a canvas edit                                                       |
| Cmd/Ctrl+Shift+Z          | Redo                                                                     |
| Escape                    | Clear selection                                                          |

Shortcuts leave text fields and other controls alone. Enter commits a rename; Escape cancels it. Removing selected branches detaches their saved pictures and conversation cards without discarding the content, and the root stays protected even in a group selection. A group move or deletion is one undo step. Canvas undo keeps up to 50 edits in memory and does not rewind inquiry conversations, profiles, or source files; its history resets on a page reload. Structural editing waits while a tutor request is running.

## Your data and images

### Local voice

With the sibling `../Local-Voice` installation present, press the microphone in an inquiry, allow Chrome microphone access, speak, and press **Finish** (55-second limit). The locally transcribed text is appended to your draft; review it and press **Send**. Using the microphone enables spoken replies. The speaker button in the inquiry header controls automatic reading of new replies; **Listen** reads a saved reply. Cancel/Stop interrupts capture or playback without changing the inquiry or its saved response.

The same local AllMind server starts a private Python worker on demand; no extra Terminal process is needed. Qwen3-ASR and Qwen3-TTS use their installed, revision-pinned snapshots in offline mode. Speech streams in chunks, models stay warm between requests, and the worker unloads after five idle minutes. Captured audio and generated speech remain in memory, not map storage or disk. Only the reviewed transcript and explicitly attached images go to the existing GPT tutor when Send is pressed. There is no cloud speech/API-key fallback. First use and use after unloading may take several seconds. Voice is turn-based, not continuous hands-free listening; very long replies read their first part and direct the learner to the remaining map explanation.

The endpoint accepts only same-origin loopback requests, bounded mono PCM recordings (up to 60 seconds server-side), and bounded text. It is not an arbitrary model runner or file service. Permission errors and voice failures preserve the existing draft and saved explanation. Browser microphone permissions are specific to the origin you use (3000 or 3001).

Speech is prepared as short sentence groups with an explicit English/Ryan or predominantly Chinese/Vivian preset rather than one long auto-language generation. The worker uses tested moderate sampling and per-passage output budgets; a detected runaway stops with a retry message. Raw formula markup is replaced by a pointer to the visible expression. Playback prebuffers a little audio and re-buffers on underruns instead of immediately playing each tiny segment.

The **Speaking speed** selector beside the speaker button offers 1×, 1.15×, 1.25× (default), and 1.5×. The browser remembers the choice separately from saved maps. Stop playback before changing speed; the next Listen or spoken reply uses the new setting. Local WSOLA time stretching shortens the audio while preserving pitch and continuity across streamed chunks. It changes speaking pace, not model-generation latency. SoundTouchJS is bundled locally; no audio is sent to another service.

Every passage also receives the same neutral instructional delivery direction through Qwen's `instruct` field: steady conversational pitch and volume, natural pauses, and restrained emphasis. The style is defined once in `Local-Voice/speech_text.py`. It guides the existing model and presets; it cannot guarantee identical intonation. The original Ryan voice remains the English default after comparison with Aiden using the same neutral direction.

- Maps, inquiry history, drafts, notes, and canvas layout live in this browser's localStorage. Textbook pages live in IndexedDB. Image originals and thumbnails use a separate `allmind-media` IndexedDB database; map records contain asset IDs rather than image bytes.
- Drag PNG, JPEG, or WebP files directly onto the canvas, use the picture picker, or paste an image. Imports support files up to 10 MB each. You can also drag a public HTTPS image from a browser when its source allows anonymous cross-origin downloads; if the source blocks that download, save the image and drop the file instead. File imports work offline. Importing, moving, or attaching a picture locally does not send it to OpenAI. Sending a message shares only its explicit attachments: up to three images, normalized to a longest edge of 2048 pixels and at most 2 MB each / 6 MB total.
- Tutor requests share the current question, learning profile when supplied, bounded map and inquiry context, relevant source excerpts, and explicitly attached images. Images used in earlier messages are not automatically resent.
- ChatGPT credentials stay on the local server in ignored `.allmind/` files with owner-only permissions. They are never sent to the browser or stored with maps. Do not share that directory. **Disconnect** removes the saved local connection; access and usage can also be managed in ChatGPT settings.
- Public picture searches use a bounded, allowlisted Wikimedia Commons resolver; displayed pictures and molecules may contact Wikimedia and PubChem. Fonts use Google Fonts.

Browser storage is not a backup. Clearing site data removes local maps, notes, textbooks, and pictures. Maps from the hosted original do not automatically appear here.

## Architecture and checks

- `src/lib/inquiries.ts` owns question threads, draft revisions, completed-turn commits, and recent inquiry context. Only successful, validated replies clear an unchanged submitted draft.
- `src/lib/session-store.ts` persists version 2 learning state and migrates older maps without removing profiles, notes, placements, or archived sessions. `applyTutor` remains the pure concept reducer, with deduplication, growth caps, and collision-aware placement.
- `src/lib/editor-types.ts`, `canvas-edit.ts`, and `editor-shortcuts.ts` define typed canvas references, pure editing operations, snapshots, and focus-safe shortcuts. `MapCanvas.tsx` coordinates the editor, sidebar, and in-memory undo history; `editor-requests.ts` prevents overlapping requests across navigation.
- `src/lib/tutor.functions.ts`, `tutor-input.ts`, and `tutor.server.ts` validate inputs and structured outputs. `ContentBlocks.tsx` renders shared text, examples, diagrams, and visuals across inquiry and note views.
- `src/lib/media.ts` validates, stores, loads, and prepares explicit image attachments. `visuals.server.ts` resolves sourced pictures; `sources.ts` handles browser PDF/text extraction and relevant excerpts.
- `src/lib/chatgpt.server.ts` manages subscription sign-in, protected credentials, model selection, renewal, and revocation. Vite, TanStack Start, and Nitro provide the local Node runtime. `package-lock.json` is the dependency lockfile.

```sh
npm test
npm run typecheck
npm run build
```

Tests cover inquiry continuity and failure recovery, migration, editor safety and undo, image validation/storage/preparation, structured rendering, and the subscription boundary. Browser checks complement these for canvas interactions and native file selection. `npm run lint` checks the repository; untouched files retain inherited formatting issues.

## Provenance

AllMind is a local copy of Socratic Mindmap, originally built in Lovable. Its copied Git history, remote configuration, and `.lovable/` metadata retain that provenance. Running locally does not publish or synchronize changes. Check the copied remote and project binding before deliberately pushing changes to avoid updating the original project.

Official integration references: [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source), [registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), and [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference).
