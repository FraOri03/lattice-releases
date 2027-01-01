# Features

What Lattice does, with the evidence for each. The README is the short version, [limitations](limitations.md) is what is missing, and the whole list is the [ledger](#portal-claim-ledger-phase-231) below. First, what came with phase 9 (issues #8–#11).

## Accessibility (#8)

- **Keyboard-operable board:** Tab between cards, arrow-keys to move (Shift = coarse, Alt = precise), `Enter` to open, `L` to link, `Delete` to remove, `A` for a keyboard "Add card" menu, `Esc` to cancel — with live-region announcements and no interception inside editors. → [`accessibility.md`](accessibility.md)
- **Status is never colour-only:** sync, Drive, realtime, roles, presence and the minimap all combine text + icon/shape + accessible name.

## Collaboration honesty (#9)

- **One collaboration tier** drives every surface: presence badges, the Share button and dialog, and the status chip all state the same, honest scope — realtime (Liveblocks + Yjs), Drive polling, or same-browser tabs — with no avatar or control implying live remote collaboration that isn't configured. → `collaboration.md`

## Navigation (#10)

- **Browser Back/Forward + deep links:** project, mode, board and the open entity are a navigable, refreshable URL (`?p&m&b&e`); invalid ids degrade safely; the `#invite=` flow is preserved. → `navigation.md`

## Performance (#11)

- **three.js is lazy:** removed from the main bundle (≈ 151 kB gz lighter) into a dedicated lazy chunk, with a loading skeleton.
- **No idle/off-screen loops:** 3D scenes and video suspend when off-screen, the tab is hidden, or the board is inactive; the asset viewer renders on-demand; a budget caps concurrent live 3D; a 100+ card board stays interactive. → `performance.md`

## Scope

Only the **High/Critical** rilievi of issues #8–#11 were implemented. The Medium/Low items in those issues — Workspace auto-hide, responsive tiers, identity-vs-storage copy, sub-24px targets, etc. — were intentionally left for their own tickets, except where a minimal technical change was needed to complete a High+ requirement. (**Split-as-mode demotion has since shipped** on `feat/call-and-toolbar-ia`: Split is a layout toggle and Graph a content view — see navigation.md.)

## Portal claim ledger (phase 23.1)

The portal is the one surface written for somebody who has never seen Lattice, which
makes it the one surface where a sentence that over-promises costs the most. Every
capability claim it makes — and every capability sentence in the first-run tour — is
registered in `src/lib/onboarding/portalClaims.ts` with an id, and each id appears
below with the evidence for it. `src/lib/onboarding/portalClaims.test.ts` fails when a
claim has no entry here, when the spreadsheet function count drifts from the engine,
or when an environment that production does not open is shown without saying so.

### Shipped — true of any build, with nothing configured

- `one-project-eleven-tools` — one project holds boards, a graph, documents, spreadsheets,
  presentations, code files, Trace drawings, Forge images, Folio publications and Flux films,
  and the AI works on them: the landing page shows them in that order. One carries its own
  caveat there and here: the AI needs an engine (`ai-actions`). The section switch
  is `viewMode` in `src/store/useStore.ts`; see navigation.md. The
  Photo studio is inside Forge and is told there. (It was `one-project-seven-surfaces` until
  Trace was released, 36.16, `one-project-eight-surfaces` until the landing page counted Forge
  and Folio, and `one-project-ten-tools` until it counted Flux and the AI.)
- `entities-are-referenced-not-copied` — a board card carries an entity id
  (`CardData.docId`, `.sheetId`, `.noteId`, …) rather than a copy of its content.
- `local-first-vault` — the vault is in IndexedDB, namespaced per
  account by `src/lib/storage/vaultScope.ts`. No network is required to use it.
- `works-offline` — the app runs with nothing configured; every cloud path degrades and
  says so in place. Opened once, it opens again with the network off: `public/sw.js` keeps
  the page and every chunk it has fetched, and answers only when the network does not. A
  surface never opened on that device is not there offline. See the *Cloud, sync & collaboration* entries in
  [limitations.md](limitations.md).
- `rich-document-editor` — Tiptap with headings, tables, task lists, callouts, images
  and asset embeds (`src/components/richdoc/extensions.ts`).
- `wikilinks` — the `wikilink` node, digested into `RichDocMeta.outgoingLinks` and drawn
  by the graph builder.
- `board-canvas` — React Flow canvas with cards, sections and drawn connections.
- `board-keyboard-operable` — Tab between cards, arrows to move (Shift coarse, Alt precise),
  `Enter` to open, `L` to link, `A` for the add-card menu, `Delete` to remove, `Ctrl/⌘+D` to
  duplicate. The decision logic is the pure `src/lib/board/keyboardNav.ts`, exercised by
  `keyboardNav.test.ts`; `useBoardKeyboard` turns actions into store mutations and
  announcements. Shipped in phase 9 (#8) and re-verified in 23.5.
- `spreadsheet-formulas` — `src/lib/sheet/FormulaEngine.ts`: A1 and `$A$1` references,
  ranges, a `#CYCLE!` guard, and the function count the ledger asserts. Two of those
  functions are narrower than their name suggests and 33.1/33.2 made them say so:
  `ROUND` rounds a half **away from zero**, as every spreadsheet does (it used to round
  towards +∞, which disagreed with Excel on every negative half, silently); and
  `TEXT(value, format)` honours the format codes `NumFmt` itself produces — `0.00%`,
  `#,##0.00`, `#,##0`, `yyyy-mm-dd`, `hh:mm:ss`, `yyyy-mm-dd hh:mm:ss`, and a quoted
  literal — and returns `#VALUE!` for anything outside that subset. It used to accept a
  format argument and discard it, which is a wrong answer with no marker. Its output is
  invariant rather than locale-dependent: the codes spell their own separators out.
- `code-monaco` — Monaco in `src/components/code/`.
- `presentation-editor` — Lattice Pitch (phase 43), in `src/components/pitch/` and
  `src/lib/pitch/`: scenes and steps on an HTML stage, native and custom components,
  a speaker script, presenter view (`PresenterSession.tsx`), and export to HTML, ZIP,
  PDF, print and PPTX. The slide editor it replaced was removed in 43.17; a deck still
  stored as slides is migrated as it opens (`src/lib/pitch/load.ts`), through the
  slide model that remains in `src/lib/present/` for that migration and for
  PPTX/ODP import. Every movement inside a slide is a step on its timeline
  (`ComponentPatch.motion`, `src/lib/pitch/motionEdit.ts`): see
  [pitch-motion.md](pitch-motion.md).
- `graph-view` — the Canvas 2D renderer in `src/components/graph/`, built from
  `src/lib/graph/GraphBuilder.ts`.
- `photo-studio` — the set planner in `src/components/photo/`: a top-down scene of
  cameras, lights, people and props on a centimetre grid, one element layout per shot.
  Focal length drives a real field of view (`src/store/photoStore.ts`) and beams are cast
  against the scene's occluders (`src/lib/photo/lighting.ts`).
- `trace-vector-editor` — Trace, the vector environment of phase 26, offered in every
  build since its release (36.16, `released: true` in `src/lib/creative/modes/index.ts`).
  What the portal names is each subphase's, with its evidence in
  [architecture/trace.md](architecture/trace.md#where-trace-is-on-the-maturity-ladder):
  the Pen and Bézier editing (26.3), live shapes and booleans (26.4), gradients and
  patterns (26.5), live effects (26.6), layers and masks (26.7), type shaped by HarfBuzz
  (26.8), symbols (26.9), artboards (26.10), CMYK through ICC profiles a person adds —
  none ships (26.11) — and SVG and PDF import with PDF, SVG, PNG, JPEG and WebP export
  (26.12). Every subphase is a beta (26.1 an alpha); the claim against it is `trace-beta`.
- `no-analytics` — no analytics SDK is a dependency and none is loaded, which
  `src/lib/onboarding/noAnalytics.test.ts` asserts. See [privacy.md](privacy.md) for the
  decision, what is counted locally instead, and which outside code a feature runs.
- `free-today` — the current application has no commercial subscription gate.
  The earlier entitlements/billing roadmap has been superseded by an infrastructure
  phase; AI provider costs and operational limits still apply.
- `windows-program` — Lattice as a program for Windows 11, with every tool inside and no
  network needed, an installer, updates that ask first, the PC's performance in the
  sidebar, projects saved in `.ocs` files and opened with a double click (47.4), and a folder
  of the PC for each workspace, whose text and code files are edited in place. It works live with others, with hosted AI and calls, as the site
  does, and reads Drive's files from the folder of Google Drive for desktop, when the user
  says so. What it lacks is `windows-program-alone`. See desktop.md.

### Needs a backend — built and real, inert until a deployment configures one

- `drive-file-scope` — Google `drive.file` only: Lattice sees the files it created, in a
  visible `/Lattice` folder. Set by `VITE_GOOGLE_CLIENT_ID`.
- `realtime-collaboration` — Liveblocks + Yjs, behind `VITE_REALTIME_BACKEND`.
- `server-enforced-roles` — the project ACL in the room metadata, checked server-side;
  see collaboration.md and authorisation-phase-16-3.md.
- `comments-and-versions` — per-entity comments and version history.
- `project-calls` — LiveKit audio, camera and screen share, behind `VITE_LIVEKIT_URL`.
- `github-sync` — two-way sync of code documents; text only.
- `ai-actions` — the AI panel's catalogue (`src/lib/ai/actions.ts`): text to image, image to
  image, upscale and inpaint, and for text summarise, rewrite, translate, explain and
  extract. Each needs an engine, and the panel says which one is missing: a ComfyUI on the
  user's own computer, a key of theirs for Google, OpenAI, Anthropic, Qwen or RunPod, or a
  deployment that hosts one. An estimate is shown before a job where one exists. A generated
  image is stored as an asset of the project with the IPTC mark for AI-made media
  (`src/lib/ai/marking.ts`). See architecture/ai.md.
- `comfyui-editor` — the ComfyUI section (`src/components/comfy/`): API workflows opened,
  rewired, edited and exported; running one needs a ComfyUI on the user's own computer.
- `mcp-server` — `/mcp` on the deployment, with a revocable token per account. Decks can be
  read, created and edited; other documents cannot be read from there. See mcp.md.
- `deployment-storage` — job inputs, results and assets' copies kept in the deployment's
  S3-compatible bucket, behind the server-side `STORAGE_*` variables. It is a transit and a
  retention, never the library: the vault stays the user's copy. Quotas apply per project,
  per account and per deployment (storage/object-store.md).
  Verified against a fake bucket, not yet against B2
  (limitations.md).

### Stated limits — claims the portal makes *against* itself

- `alpha-status` — every version is an alpha, the released programs included. [limitations.md § Project maturity](limitations.md)
- `no-mobile` — [limitations.md § Storage & platform](limitations.md)
- `board-resize-and-sections-need-a-pointer` — the two board gestures that still have no
  keyboard route: resizing a card (a React Flow resize handle) and dropping one into a
  section (`attachCardToSection` fires on drag-stop).
  [limitations.md § Accessibility](limitations.md)
- `purge-after-30-days` — soft delete covers all eight kinds that can be starred
  (`src/lib/dashboard/trash.ts`); a restore clears `deletedAt`/`deletedBy` and the purge
  runs on load once `RETENTION_DAYS` has passed. The claim the portal makes against
  itself is the deadline, not the delete — it used to be `delete-is-permanent`, which
  had been false since 15.6 shipped the model and #115 closed.
  [limitations.md § Storage & platform](limitations.md)
- `no-run-no-terminal` — Lattice edits code and does not execute it.
- `sheet-not-excel` — a small function set; two people in one cell keep the last value (45.1). `TEXT`
  understands the `NumFmt` format codes and refuses the rest (33.2); an XLSX export
  de-duplicates sheet names that collide after sanitisation rather than failing whole (33.3).
- `graph-edges-partial` — comment, version and author edges are not populated.
- `comments-not-anchored` — document comments attach to the document, not to a range.
- `presentation-static-exports` — a deck moves in Lattice and in its HTML export; PDF, print
  and PPTX hold each scene at one step (`src/lib/pitch/pptx.ts`). A PPTX/ODP import keeps
  text and pictures only. Until 2026-12-23 this claim said slides had no animations, which
  stopped being true with [pitch-motion.md](pitch-motion.md).
  [limitations.md § Editing surfaces](limitations.md)
- `windows-program-alone` — the Windows program does what the site does (47.3), but it does not see
  what a browser holds unless Drive, a shared project or an `.ocs` file carries it. In both, "the work is on your machine" means localStorage and IndexedDB
  rather than a folder in a file manager, except for a project saved in an `.ocs` file (47.4), by hand, and the text and code
  files opened from a workspace's folder in the Windows program (47.8); the `/Lattice` folder Drive sync writes into is on
  disk only for someone running Google Drive for desktop.
  [limitations.md § Storage & platform](limitations.md)
- `photo-scene-local-only` — `src/store/photoStore.ts` persists scenes per project in the
  browser and nowhere else: no Drive mirror, no realtime room, and a session-only undo
  history. [limitations.md § Storage & platform](limitations.md)
- `ai-unproven` — the worker image that would make hosted pictures has never run on a GPU from
  this repository, and there is no classifier on what a model produces: a prompt gate and a
  report are what exists ([limitations.md](limitations.md), "AI content, licensing and
  moderation").
- `trace-beta` — Trace was released (36.16) with four of the production bar's checks
  deferred by the owner rather than met: opening a 50,000-path drawing within two seconds
  (3.3–4.6 s measured, #441), a walk with a screen reader (#442), its collaboration against
  a live Liveblocks backend (#443) and its GPU path on real GPUs (#444). It needs WebGL2 and
  a window at least 768 px wide; the switcher says which is missing.
  [limitations.md § Creative suite](limitations.md#creative-suite--trace-forge-folio-flux)

- `forge-raster-editor` — Forge (phase 28) has been offered in production builds since
  2026-11-14 (`released: true`) and is not yet production-ready: two of the seven
  production conditions are still open.
  [limitations.md § Creative suite](limitations.md#creative-suite--trace-forge-folio-flux)
- `folio-layout` — Folio (phase 29) has been offered in production builds since 2026-12-23
  (`released: true` in `src/lib/creative/modes/index.ts`), the same release that puts up the
  landing page presenting it. The limit the page states is the open part of
  its production gate: no
  outside check of its PDF/X files, no real book, no screen reader.
- `flux-video-editor` — Flux (phase 30) has been offered in production builds since 2026-12-25
  (`released: true`). Its production gate
  has one condition of seven open, the walks by hand: no screen reader, no ear and no calibrated
  eye has been put to it.
  [limitations.md § Creative suite](limitations.md#creative-suite--trace-forge-folio-flux)
- **Retired: `entitlements-and-billing`.** The portal listed "Paid plans and
  entitlements" as planned until 27.1.4 (#555) removed the
  claim, its EN/IT labels and the "paid tiers are a later phase" sentence in the
  price paragraph. Commercial billing is not on the roadmap: #103–#106 are closed as
  not planned. What a deployment may still do is cap what an account spends on
  hosted AI — an operational limit, not a price.
- **Infrastructure & Resources** — phase 27 (#511); provider-neutral compute,
  S3-compatible/B2 storage and model/resource management are built, at alpha, and mostly
  tested against fakes.
  It has no portal claim of its own on purpose: this block names capabilities a
  person would use, and the storage-backed one is `deployment-storage`, above
  (27.5.6, #581). See
  architecture/infrastructure-resources.md.
