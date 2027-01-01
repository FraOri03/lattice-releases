# Known limitations

An honest list of what is incomplete, degraded, or not yet built. Each limitation that
needs concrete work is tracked as a GitHub issue — see the roadmap and
the GitHub issues. This file is the "what
isn't done" companion to [features.md](features.md).

> **Every entry below was re-verified against the code during phase 22 (22.11).** That pass
> removed the ones the phase fixed, corrected the ones that had drifted — three.js was not
> in the main bundle, the OAuth token was not in browser storage, the test suite was not one
> file — and re-measured every number rather than carrying it forward. A document whose only
> value is that it can be trusted has to be re-read, not appended to.

## Accessibility

_#8 opened this category and is closed;
what is listed below is what is still true, not what that issue is waiting on._

- ~~**The board canvas is not keyboard-operable**~~ — **it is, and has been since phase 9.**
  Corrected in 23.5 after reading the code rather than this file. `useBoardKeyboard` owns a
  container-level handler and `src/lib/board/keyboardNav.ts` holds the pure decision logic,
  tested in `keyboardNav.test.ts`: Tab between cards, arrows to move (Shift coarse, Alt
  precise), `Enter` to open, `L` to link and confirm, `A` for the add-card menu, `Delete` to
  remove, `Ctrl/⌘+D` to duplicate — with live-region announcements and a guard that stops
  every one of them firing inside an editor. The canvas carries an `aria-description` saying
  so. The 22.11 pass that claims to have re-verified every entry did not re-verify this one,
  and [features.md](features.md) has said the opposite since #8 closed.
- **Two board gestures still have no keyboard route**, and they are the residue of the entry
  above: **resizing a card** (a React Flow resize handle) and **dropping a card into a
  section** (`attachCardToSection` fires on drag-stop, so a section can only be joined by
  dragging). Both are WCAG 2.1.1 gaps and neither blocks the rest of the canvas. The
  first-run tour states them rather than implying the whole surface is unreachable (23.9 §6).
- **The board minimap conveys sections by colour alone**, and is left that way
  deliberately: the colour says section-versus-card, which is decoration rather than status,
  and it carries an accessible name. Since 37.13 the selection is marked by a title strip as
  well as its fill, connections by their arrows, and the view by a dashed frame. It is moved
  with a pointer — dragged, clicked, scrolled — and its connections are elbows between the
  cards' sides, not the board's curves. A text alternative for a
  spatial overview is board keyboard operability, above, not a 1.4.1 fix. Sync, realtime,
  presence and role marks were the 1.4.1 failures and were fixed in 22.7 — each carries an
  icon and a word, and transitions are announced through `aria-live` (polite for routine
  changes, assertive for the two that mean work is not being saved).
- ~~**A few touch targets still dip below 24 px**~~ — **counted and fixed in 33.13.** "A few"
  was **29**: 27 controls at `icon-btn h-5 w-5` (20 px) and one at 16 px in `sheet/SheetTabs`.
  Every one was a per-site override of a base class that is 28 px and passes, so none was kept
  under 24 px on SC 2.5.8's spacing exception; `src/lib/a11y/touchTargets.test.ts` asserts a
  flat zero, so the count cannot climb again between audits. Markdown task-list checkboxes
  now carry their item's text as an accessible name (1.3.1 / 4.1.2), which they did not.
- **The slide resize handles are `aria-hidden` on purpose**, not by omission: the keyboard
  alternative is the inspector's numeric X/Y/W/H fields, which is a better one than an
  eight-way drag target. Colour inputs were audited in 22.7 and each is named, by an
  `aria-label` or by the `<label>` wrapping it.
- **Images fall back to their filename for alt text.** `AssetDoc.altText` exists since 21.5
  and the render sites prefer it, but only generated images are given one automatically —
  and that first one comes from the prompt, which says what was asked for rather than what
  arrived. The inspector records where it came from and asks for a real description; every
  imported image still announces a filename until somebody writes one.
- Preserved positives: global `:focus-visible`, broad aria-labels, `prefers-reduced-motion`,
  and the slide inspector's numeric X/Y/W/H fields as a real drag alternative.

## Performance

_#11 opened this category and is closed._

- ~~**three.js ships in the main bundle**~~ — **it does not, and had not for some time.**
  `src/components/board/cards.tsx` and `ThreeDViewerLazy.tsx` both load it through `lazy()`,
  and the build emits it as its own chunk. Corrected in 22.11 after measuring rather than
  repeating.
- ~~**The main chunk is large and there is no budget on it**~~ — **there is one now (33.10).**
  `npm run check:bundle` gzips Rollup's own output and fails when a chunk exceeds a committed
  ceiling (`scripts/bundle-budget.json`). The budget was deferred to the creative suite in
  phase 22; the suite is four more editors and is the worst moment to install a first budget,
  because the first thing it would do is fail on work in progress. The main chunk is still
  large — a ceiling is not a diet.
- **No board node virtualization.** Nothing in `src/components/board/` or `src/lib/board/`
  does viewport culling, so every card on a large board is mounted. The second half of this
  entry — *"off-screen 3D cards run continuous `requestAnimationFrame` / `OrbitControls`
  loops"* — **has not been true since PERF-2** and is corrected here rather than deleted
  (33.11): `ThreeDViewerLazy` gates the mount on `useInViewport`, `ThreeDViewer` schedules a
  frame on interaction, on damping and on resize and then stops, and a viewer that cannot get
  one of the four budget slots renders a placeholder instead of a WebGL context. The
  overstatement was in the *alarming* direction, which is the rarer drift and still a drift.
- **Measured** at `867c221` (phase 34 merged with 35.1), gzip, by `scripts/check-bundle-size.mjs` against a
  real `npm run build`: main **930.7 kB**; lazy chunks — Monaco **844.5 kB**, three.js
  **150.0 kB**, SheetJS **156.8 kB**, jsPDF **125.8 kB**, html2canvas **46.9 kB**, and the
  Monaco language workers, the largest of which (`ts.worker`) is **1 335.5 kB**. Every one is
  now a committed ceiling rather than a sentence, and since 34.4 the gate fails in **both**
  directions: a chunk more than `max(5 kB, 1 %)` *under* its ceiling is a ceiling nobody
  signed for, and hides that much growth. `measuredAt` is written from git by the run that
  takes the measurement rather than typed alongside it.

  The phase-22 line said main was **851 kB** and told the next person to re-run the build
  rather than copy it. Re-run at `5e9c68b` it was **913.5 kB** — +62.5 kB that nothing had
  noticed, which is 33.10. **Where it went:** the i18n catalogues are the largest single
  eager thing in the main chunk, and phases 23, 31 and 32 each added a body of prose to them
  (the portal, the first-run tour, two admin surfaces). Split into their own chunk
  experimentally they account for the great majority of the difference; they are not split in
  the shipped build, because Rollup folds the store in with them and a chunk called `i18n`
  that contains `useStore` is a worse lie than an unlabelled kilobyte.

  **45.3 took the first load from 500.3 to 356 kB** in English, 361 in Italian (the
  entry, 297.5, and the words of one language, 57.4 or 62.2). The build makes a copy of the
  catalogue per language (`lib/i18n/localePlugin.ts`) and a page fetches one, beside the app;
  React Flow (60.1 kB) and the board come with the first project opened. What the page asks for
  by itself is a ceiling of its own, `page`: a chunk that shares React with the entry is
  preloaded with it, whatever its name says. Yjs is still in the entry, about 45 kB: the
  collaboration services read it synchronously from the start.

  Two gzip settings are in play and they differ by roughly 2 %: Vite's reporter prints a
  number about 2 % higher for the same main chunk. The ceilings are the script's numbers,
  because the script is what enforces them.

  Phase 25 moved it from 906.2 to **911.1 kB**, and the +4.9 is the Creative Core's share of
  the first load: the suite's shared vocabulary in both languages, and the mode registry the
  switcher renders from. It was +8.5 before the registration split — the tools, panels,
  commands, status slots and divergence register now live in the `CreativeShell` chunk, which
  is the only thing that reads them. The shell itself is **14.1 kB** gzip and lazy, and no
  creative engine exists to weigh anything yet. Consistent with the paragraph above: the
  remaining growth is prose in the catalogues.

  Phase 34 added **+0.1 kB** measured on its own branch, which is a stabilisation pass
  paying for two catalogue strings (the board keyboard help in both languages, and the
  clipboard's own refusal) minus one deleted (`honest.trash.why`). It landed together with
  35.1's landing page, which is +19.3, and **the merge measures 930.7 kB** — re-measured
  there rather than added up, because neither branch's figure survives the other. That is
  also why `bundle-budget.json`'s `comment` is now carried by `--update` instead of
  overwritten: 35.1 wrote the paragraph explaining what those kilobytes buy, and the next
  `--update` would have deleted it. **A number this phase re-tested and did not reproduce:**
  #407 reported 892.1 kB for the main chunk
  at the phase-25 head against a recorded ceiling of 911.1. Built at `e276061` here, with
  `package-lock.json`'s versions installed, it is **911.1 kB** — every budgeted chunk at its
  ceiling to the tenth. The provenance defect the issue names is real and is fixed above;
  the 19 kB drift is not reproducible on this toolchain, and saying so is cheaper than
  leaving the next person to re-derive it.

## Navigation & information architecture

_#10 opened this category and is closed;
the ~~struck~~ entries below are what it delivered._

- ~~**No browser back/forward** — the SPA has no router; the Back button exits the app.~~
  **Fixed** (`NAV-1`): Back/Forward and refreshable deep links work — see
  navigation.md. Phase 11.0 added the dashboard surface (the bare root
  URL, and where unknown/deleted project links land).
- **Home is where signing in lands you**, and it summarises the workspace: project /
  board / file counts, bytes stored, and whether the vault is local or synced. The
  counts only include entities that carry a `projectId` — anything predating them is
  left out rather than attributed to the wrong project. Someone already signed in who
  opens a deep link still goes straight to it; only a crossing through the login screen
  redirects.
- **The login → Home handoff is a timed cover** (~540 ms), not a real transition
  between two rendered states: the login card is still mounted behind it until the
  swap. `prefers-reduced-motion` skips it entirely.
- **The theme reveal needs View Transitions** (Chromium today). Elsewhere — and in a
  hidden/backgrounded tab, where the API is skipped by the browser — day ⇄ night falls
  back to a colour crossfade. Reduced motion gets neither.
- **The dashboard reads "Shared with me" and pending invites from the server** (18.4,
  shared-index.md) — the index no single browser could hold. It needs a
  database and a signed-in session; without either, both sections say so rather than
  claiming nothing was shared with you. A project the index names but this device has
  never held appears without a name, because titles live in Yjs and Drive and never reach
  the database that knows the membership. Trash is still absent
  (Trash shipped in 15.6, #115; the
  dashboard's own Trash destination followed). Recent files are cross-project
  and say which project they come from; entries whose entity is gone, or that predate
  project ids, are dropped rather than guessed at.
- ~~**"Board" is overloaded** … Split behaves like a layout but is presented as a peer
  mode.~~ **Fixed** (`LAT-7`/`NAV-2`/`IA-1`): Split is now a layout toggle in
  `workspaceLayoutStore` and Graph is a content view; neither is a section. See
  navigation.md.
- **Workspaces add a nesting level** (`Workspace → Project → Mode → Entity → Card`) without
  enforcement — they should auto-hide for single-workspace accounts.
- **No UI for copying a link to an entity.** The URL already encodes the open entity
  (`e=<kind>.<id>`), so copying the address bar works — but nothing in the product
  surfaces it.
- **The secondary pane's content is not deep-linkable.** A restored `m=split` link always
  opens the Board beside the primary pane; "editor + Graph" is transient view state.
- **Split pairs the primary section with the Board or the Graph only** — there is no
  arbitrary pane-to-pane composition, and Presentation/Photo are full-page sections where
  the Split control is disabled.
- **Vertical (stacked) split is modelled but not exposed.** `workspaceLayoutStore.direction`
  and the resizer both handle it; no UI control switches to it yet.
- ~~**The bottom toolbar can still overlap the minimap at ≤1280 px.**~~ **Fixed** (22.9):
  the bar folds against the room it may actually have rather than against the pane, and the
  stylesheet caps the centred panel at the same reservation as a backstop.
  In a pane under 700 px (two panels open at 1,280 px) there is room for one of the two, and
  the map is not drawn.

## Notes and documents

- **Notes have no folders**, on purpose: they are capture, ordered newest-first
  (see architecture.md). Vaults that filed
  notes before this keep their `folderId`, but the sidebar no longer shows those
  folders — the notes appear in the flat list instead of disappearing.
- **Promotion is one-way and destructive.** Note → document consumes the note and
  removes its cards; there is no demotion, and no undo beyond deleting the new
  document and retyping. The confirm dialog says so before it runs.
- **A promoted note loses what markdown cannot say.** Headings, lists, task lists,
  quotes, code blocks, images, inline marks and wikilinks cross over; anything the
  document schema does not model degrades to text rather than vanishing.

## Board tools

- **No drawing/shape/pen tools, no Frames, no Groups, and no Dev Mode.** The board toolbar
  creates cards and sections; pan/zoom are React Flow's own controls. The toolbar is
  grouped by category (Structure · Create · Media · Annotate) but deliberately does
  **not** advertise tool families the product does not implement. Shapes do exist in the
  **presentation** editor (rectangle, ellipse, line) — that is a Board gap, not a
  product-wide one.
- ~~**The board toolbar is clipped when the canvas pane is narrower than it**~~ — **Fixed.**
  12.4 wired it to the overflow primitive (#47, closed) and 22.9 corrected what it measures
  against, so it folds before it can reach either the minimap or the pane's edge.

## Toolbars

_Phase 11.1 normalised every mode's toolbar; see
toolbar-audit-phase-11-1.md._

- **Three surfaces did not move**: the rich-text bubble and block menus and the slide
  element inspector still use the old `.tbtn` class, and keep the problems the audit found —
  unnamed controls, and pressed state carried by colour alone. (#48 tracked the normalisation
  and is closed; these three were out of its scope, so the gap is recorded here rather than
  behind a link to a finished issue.)
- **Code has no toolbar and none was invented**: it has a tab strip, a file header and
  Monaco. Find/replace comes from Monaco itself; there is no Run, Terminal or source
  control.
- ~~**In the light theme the global focus ring measures 2.99:1**~~ — **Fixed** (22.6). The
  ring has its own token per theme, in two tones, so one of them clears 3:1 against every
  surface it can be drawn over including all seven `CARD_COLORS`;
  `src/lib/a11y/focusRing.test.ts` measures every combination and fails below 3:1.

## Editing surfaces

- **A presentation's motion does not leave Lattice in PDF or PPTX, and there is no master
  editing.** Slides do move — entrances, exits, emphasis, paths and scene transitions, all
  on the timeline ([pitch-motion.md](pitch-motion.md)) — in the presenter view and in the
  HTML and ZIP exports. PDF, print and PPTX hold each scene at one step, by default with
  every build shown. PPTX/ODP import keeps text and pictures and drops masters, themes,
  animations, charts and grouped shapes (reported per file). A master from a deck made
  before 43.17 is resolved into its scenes as it migrates.
- **Spreadsheets** use a small function set (SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, IF,
  ROUND, ABS, SQRT; A1/`$A$1`/ranges; `#CYCLE!` guard). In the project's room a sheet is an entry per cell (45.1): two people in
  different cells keep both changes, and in one cell the last value wins.
- **Rich-document comments** are not anchored to exact text ranges
  (#19 is closed; the anchoring is not
  built).
- **The board's undo is this tab's.** Ctrl+Z, Ctrl+Y and the two buttons of the bar take back and redo what you did on
  this board since the page was loaded, up to 100 steps; a reload starts again. Only what
  the step changed is put back, so somebody else's edit to another field or card stays, and a field both of you changed
  goes back to what it was before your step. A drawing, an image or a scene inside a card has its own history in its tool.
- ODT/RTF conversion fidelity is basic (tables/images limited); ODS export is not available.

## Creative suite — Trace, Forge, Folio, Flux

- **Folio is offered in production builds, and is not production-ready.** The owner released it on
  2026-12-23 (`released: true`). Six of the seven production conditions are met
  (the gate); no screen reader, no printed proof and no real
  book has been put to it, and its speed was measured on one laptop. A publication of 500 pages holds about 250 MB of memory. It lays out pages, masters and threaded text, and exports
  PDF/X-4, X-1a and X-3. Acrobat Pro's Preflight finds nothing against any of the three in its test files. The tagged PDF passes the PDF/UA checks a machine
  can make and makes no PDF/UA claim. It makes no traps, printing from the app sends pages as pictures at 300 ppi,
  guides and grids are not printed. Two people edit one publication together between two browsers on a local server; it has not been tried with
  two accounts in production. Only written and deleted words are followed as changes to accept: formatting and
  layout are compared between checkpoints. Text goes round a frame that stands in it only from that
  frame's line on, and in that column. A paragraph goes across all the columns of its frame or is set
  in its own, never across some of them. There are no nested or GREP styles, no vertical writing, no alternate layouts, no
  EPUB, HTML or IDML, and no effect but opacity, blending and a shadow. What each
  subphase has is in [architecture/folio.md](architecture/folio.md).
- **Trace has an engine; Forge has part of one; Folio's and Flux's are built.** Phase 25 built the
  **Creative Core** they run on. Phase 26 built Trace on it, and each of its
  subphases records what it delivered in
  [architecture/trace.md](architecture/trace.md).
- **Flux is offered in production builds, and is not production-ready.** The owner released it on
  2026-12-25 (`released: true`). It cuts, animates, mixes and exports,
  without multicam, stabilisation, tracking, text along a path, LUTs or HDR. Six of the seven production conditions are met
  (the gate); the manual walks, a screen reader's among them, have
  not been made. Its budgets were measured on one laptop with a discrete GPU. Proxies and frames drawn ahead stay on the device. It exports only the pictures the browser can encode; AAC and FLAC sound it can
  always write. A film plays and is exported in two channels: one with more is brought to two. A film stays on
  the device it was imported on: another device, or another person, has the cut with its media offline until they relink the same
  files. Reversed clips are silent, and clips at another speed change pitch. Films and stills by MiniMax need the person's own
  key, and pass through the deployment's server; this has not been tried with a real key. Agents on films have been tried with tests
  and in one browser, not over MCP against the live backend. See
  [architecture/flux.md](architecture/flux.md).
- **Forge is offered in production builds, and is not production-ready.** The owner released it on
  2026-11-14 (`released: true`, as Trace was in 36.16): before that a production build's tab was
  disabled and named phase 28, while a development build and a preview deployment opened it. Five
  of the seven production conditions are met (the gate);
  the time budgets and the manual accessibility walk are not, and no real camera file, 8000 px photograph or screen reader
  has touched it. Of phase 28, 28.0, 28.1, 28.2, 28.3, 28.4, 28.5, 28.6, 28.7, 28.8, 28.9, 28.10, 28.11, 28.12, 28.13 and
  28.15 are built (28.3's and 28.4's GPU paths are not yet compared against the reference one, 28.6's tools
  have never been driven with a pointer in a browser, and 28.10's display shader was checked standalone and not in the
  running app; see
  [forge.md](architecture/forge.md#what-283-did-not-do), [what 28.4 did not do](architecture/forge.md#what-284-did-not-do),
  [what 28.6 did not do](architecture/forge.md#what-286-did-not-do) and
  [what 28.10 did not do](architecture/forge.md#what-2810-did-not-do)); **28.11**'s shape and text layers are built without a
  text or shape tool on the canvas and without the shared Character and Paragraph panels
  ([what 28.11 did not do](architecture/forge.md#what-2811-did-not-do)); **28.13**'s export (PNG, TIFF and a raster PDF
  read back by Lattice's own readers, not by Photoshop, libtiff or a PDF viewer; JPEG, WebP and AVIF are the browser's encoders and were
  not run; no PSD, no vector or mixed PDF, no print handoff) is built ([what 28.13 did not do](architecture/forge.md#what-2813-did-not-do));
  **28.14** is built for Forge's own side of the contract, with a real document on each side for Forge ↔ Forge and
  Trace → Forge, and a Forge picture reaches a drawing as a published library file; Folio places a Forge picture from its own side (29.9), and Flux takes twins of all three (30.11, 30.12),
  and no drawing places a Forge picture as a document ([what 28.14 did not do](architecture/forge.md#what-2814-did-not-do)). Of the seven production conditions, what is met and what is not is in
  creative-testing.md. What each
  subphase built, and did not, is in [architecture/forge.md](architecture/forge.md).
- **Forge's colour on the screen is sRGB.** A browser does not tell a page the monitor's profile, so Forge converts a
  document in Display P3, Adobe RGB or ProPhoto to sRGB in the present pass and lets the browser, if it manages colour,
  take that to the screen. A wide-gamut display therefore shows such a picture clipped to sRGB, never wider, and an
  unmanaged one shows sRGB as its own primaries ([forge.md](architecture/forge.md#colour-on-the-screen-said-honestly)).
  There is no CMYK document mode: CMYK is a soft proof and a separations preview. Linear-light blending is offered in
  sRGB and Display P3 only. ProPhoto at 8 bits is lossy (up to six levels on a round trip): edit it at 16.
- **Where Forge slows down.** Measured at 8000 × 8000 × 24 layers, one laptop, one GPU, in a development build with
  its window out of view, never in the foreground
  ([forge.md](architecture/forge.md#measured-at-the-target)). Painting, panning, zooming and a click's selection are
  within their budgets at that size. What is not: the first view of an image that size takes about 9 seconds, every
  time it is opened, and says how far along it is; a magic wand click takes 3 to 6 seconds, and freezes the page;
  feather, inverse and expand of a selection about the size of the canvas take 1 to 8 seconds, and freeze it, and such
  a selection holds 256 MB; a merge 2 seconds; a bit depth about 30 to 45; flatten over 2 minutes; export over a minute
  and a half. Whole-image work keeps the page responsive and says how far along it is; a merge, a bit depth and a
  flatten cannot be cancelled once begun. All of it is on the main thread: the workers #160 asks for are not built.
  Those figures fall with the image's area.
- **Undo is bounded by bytes, and a large step takes the rest with it.** The history holds 64 MB of what the document
  no longer names. A bit depth or a flatten at the raster target is more than that alone: undo keeps that step, and the
  ones before it go.
- **Nothing deletes an image's tiles.** The app has no way to delete an image, and nothing removes an image's document
  or tiles from the browser's storage, a purged project's included. An image at the raster target holds over 100 MB
  there.
- **Forge does not develop camera raw files.** It opens the JPEG preview the camera embedded, 8 bits
  and already rendered, and says so; no demosaicing, lens correction, chromatic aberration or noise
  reduction. The reasons are in
  [forge.md](architecture/forge.md#the-raw-decision-written-first-as-170-asks). **No real camera file
  has been through the importer**: its readers are tested on files built from the formats'
  specifications, and the first real NEF, CR3 or DNG may find what those could not.
- **Forge's import formats**: JPEG, PNG, TIFF, PSD (the flattened composite, never the layers),
  WebP, GIF, BMP; AVIF and HEIF where the browser has a decoder (Chromium has none for HEIF); OpenEXR
  and Radiance HDR are refused; CMYK and Lab are refused except where the browser converts them. An
  import holds at most 100 megapixels. The whole table is in
  [file-formats.md](file-formats.md#raster-images-forge).
- **Product mockups simulate paper and finishes (28.18).** Fedrigoni's papers, UV varnish, gold and silver are drawn
  for a screen and were never compared with a printed sheet: they help choose, they do not prove. A finishing layer
  is left out of the mockup's ink, not of Folio's PDF ([product-mockups.md](architecture/product-mockups.md)).
- **Painting in Forge needs a pointing device.** Panels, menus, dialogues and the layers are
  operable by keyboard and named for a screen reader in both languages, automatically checked; the
  manual walk with a screen reader has not been done. There is no keyboard way to lay a brush
  stroke, and the canvas does not describe its picture to a screen reader.
- **Forge's collaboration (45.1)**: two people painting the same tile (256 px) of a layer at the same
  moment keep one of the two, whole. The status bar names who else is there; their pointers are not
  drawn, as Trace draws them. While a stroke, a transform or a smart object is open, what others do waits.
- **Realtime was walked with two people against Liveblocks' local server, not in production** (45.1). Not
  verified there: reading files from Liveblocks' storage, whose host the site's policy does not name (the
  app's own server is the way round it), and a demotion reaching somebody who is connected.
- **An uploaded file's bytes do not travel through the room**: everybody sees it listed, and opens it only
  where the project's remote storage is set up.
- **Agents change Pitch decks only**, and there is no feed of what an agent did beyond the deck's own notice
  and its versions. Notifications are made on each device, for what that device has seen.
- **Trace is offered in production builds, as a beta, with four checks deferred.** The
  release (36.16, #456) was the owner's decision on 2026-10-19, taken with four of the
  production bar's checks not met and deferred past it rather than closed: opening a
  50,000-path drawing within two seconds in the browser
  (#441), a walk with a screen reader
  (#442), its collaboration against a live
  Liveblocks backend (#443) and its GPU
  path on real GPUs — context loss and visual parity
  (#444). Each is still open, and each is
  described in the entries below. Trace needs WebGL2 and a window at least 768 px wide; where
  either is missing its tab is disabled and says which, not a phase. In a window narrower than
  1,048 px the switcher hides its tab with the other creative ones (the top bar's `@min-[64rem]`,
  measured inside its 12 px padding), so there it opens from a drawing's tab, an artboard card on a
  board or a link, and not from the bar.
- **Opening a very large drawing takes longer than two seconds.** At 50,000 paths the stored
  drawing is about 60 MB of JSON, and reading, parsing, checking and indexing it is about three and a half seconds (3.3–4.6 s measured)
  in a production build, against the 2,000 ms the 25.7 budget sets, with the canvas saying
  "Opening the drawing…" meanwhile and the page busy. A drawing of a few thousand paths opens at
  once. Coming back to Trace from another environment does not open it again: the drawing is
  kept for ten minutes after you leave.
- **A very large view is drawn over a few frames.** At 50,000 paths a pan and a zoom are served
  from the cached view, and a view that has to be drawn whole — after a zoom settles, or the first
  time — is drawn a slice per frame (about 25 frames of 11 ms at fit), the last whole view shown
  warped meanwhile and the context bar saying how far it has got.
- **GPU output is compared with the reference rasteriser by hand, not in a gate.**
  `window.__trace.parity()` in a development build renders the view both ways and counts
  differing pixels. It needs a real GPU, so it is not part of `npm test`.
- **Trace's Knife needs a line from outside a shape to outside it.** One that ends inside a
  shape, or inside a hole, cuts nothing. The Pencil draws new paths; it does not continue an
  existing one from its end.
- **Trace's Outline Stroke treats a dashed, inside/outside or variable-width stroke as a solid
  centred one**, and its Merge unites every piece of one fill, touching or not (26.4).
- **Trace's paint (26.5) has these edges.** A variable width is a profile chosen in the panel —
  there is no on-canvas width tool. A radial gradient has no focal point. Pattern artwork is not
  edited in place; a changed pattern is a new one. The project palette is shared with
  everyone in the project as it changes (26.13), but whole: two people editing two swatches
  of it at the same moment keep the last writer's palette.
- **Trace's live effects (26.6)**: raster effects on screen are computed at the screen's
  resolution and are not bit-identical to the exported ones, which use the document's; a full
  re-render with hundreds of raster effects on screen is slower than a frame (pan and zoom are
  not). Scribble applies to fills only. The project's graphic-style shelf is last-save-wins,
  like the palette.
- **Trace's structure (26.7)**: layers have no appearance of their own; there is no merge or
  flatten of layers and no row thumbnails; an opacity mask is edited as art in place, with no
  "view mask only" mode; hit testing ignores opacity masks, and snapping to clipped content uses
  its whole box. Undo is not refused for an object a collaborator locked after the edit.
- **Trace's import and export (26.12)** say what they change, by the table in
  [`file-formats.md`](file-formats.md#vector-drawings-trace) — and these are their edges. No EPS, by
  decision; an Illustrator file comes in only with its PDF content. Imported text is laid out again
  by Trace in the font named, and fonts embedded in a PDF are not installed. PDF import does not read
  knockout groups, Type 3 text, text used as a clip, annotations, or JPEG 2000 / JBIG2 / CCITT
  images; SVG import reads a blur and a drop shadow of SVG's filters and no others, simple patterns
  only, CSS selectors no richer than classes, ids and tags. A flattened area is drawn as pixels at
  one resolution per export (images are at most 10,000 pixels a side, raster exports 40 million
  pixels); its overprint is not kept, and a group drawn as pixels meets what is beneath it only
  through its own opacity and blend. JPEG and WebP need the browser's encoders. A linked image's status,
  staleness, relink and update are 26.13's; until then a linked image keeps the version it was
  placed with.
- **Trace's colour management (26.11)**: no named colour library ships (licensing,
  [`colour-licensing.md`](colour-licensing.md)) and no profile either — a person adds their
  printer's; the RGB working space is sRGB or Display P3; a gradient's spot stops separate as
  process; non-separable blend modes and opaque inks are approximated in separations and the
  overprint preview; the output preview renders after the view rests, not while dragging; proofing
  starts from the screen's sRGB render; no DeviceN or ink manager; no trapping, by decision.
- **Trace's artboards, guides and grids (26.10)**: no perspective grid; a rotated view's rulers
  have no ticks; guides sync as one list, so two people adding guides at the same moment keep the
  last writer's; a guide's artboard is chosen only when it is placed by number.
- **Trace's collaboration (26.13)** runs on the project's realtime room and, in a build without
  the realtime backend, honestly between this browser's tabs only: the status bar says which. It
  was walked by two people against Liveblocks' local server in 45.1. Two people editing the same subpath of one path at the same
  moment get one of them, whole; libraries — palette, symbols, linked files, styles, presets —
  are shared whole, last writer wins. A collaborator's single edit at the 25.7 target costs about
  16 ms here since 26.14. A drawing of more than 10,000 objects joins its shared state only when
  someone else opens it — joining a 50,000-path one would freeze the page for seconds — and the
  status bar says *Alone* until then; what was drawn meanwhile is brought in when they do. A comment whose
  object was deleted is shown where it was placed, not where the object last was. A background
  tab's presence heartbeat slows down, and its person can drop off the people list until it is in
  front again. Versions of a drawing too large to mirror into the room (over 200 KB as JSON) stay
  on the device that took them, and the list says so; a drawing past 20,000 objects has versions
  without previews. A Forge picture is placed in a drawing as a library file Forge publishes (28.14); a drawing placing it as a document through the render contract is not built.
- **Trace's components (26.9, 37.10, 37.11)**: no symbol sprayer; an instance changes the
  appearance of its content, not its geometry nor which fills, strokes and effects there are, and
  it is changed from the instance card, not by selecting a nested object on the canvas; changed
  words take the main's first run and paragraph, so a main of mixed type gives them its first;
  Swap matches objects by name, fills and effects by place; Push is refused while the main is in
  another drawing; component properties are Boolean, Text and Instance swap — no nested
  instance's properties exposed on the outer one, and two people setting properties of one
  instance at once keep the last writer's; a component set is the components that name it, so a
  project set's variants are renamed only where a drawing keeps them, and a variant's properties
  are its own, matched across the set by name when an instance switches; a project component edited on two machines at once is the last writer's — the library reaches every machine as it changes (26.13),
  but one definition is edited whole; a graph node for a drawing opens Trace on the project's most
  recent drawing, not that one; type styles inside a project component resolve against the
  document it is placed in. Instances follow an edit of the main when it is made — a drag of the
  main's content shows them following at the drop, not during it. A main is not inside another,
  and a document opened in a build before 37.10 sees a main as a plain group.
- **Trace's typography (26.8)**: no vertical writing; bidirectional text by paragraph direction
  and strong runs, not full UAX #9; words are divided by rule in Italian, Spanish, Portuguese and Turkish, and by guess in English, French, German and Dutch until the project adds patterns (no dictionary is shipped); area
  type is a rectangle (no type in shapes, no threading or columns); a contextual form across a
  line break is not re-shaped. Fonts are the three bundled faces and fonts added to the project:
  a browser does not give a page the fonts installed on the machine.
- **Trace has not been walked with a screen reader.** Names, roles, states, the live
  announcement of each selection and keyboard-only operation are tested (26.2), and every
  control in every panel Trace fills is held to having a name in both languages (26.14); the
  manual half of the 25.8 checklist — listening to it, with contrast themes and at 200 % zoom —
  is written down in architecture/creative-testing.md
  and has not been done. The selection a drawing reopens with, and the transform preferences,
  are kept on the device, not in the drawing: another device or another collaborator starts
  fresh.
- **Trace knows memory is short only where the browser says.** In Chromium-based browsers it
  reads the page's heap, and under pressure lets go of what it can draw again, draws the canvas at
  a lower resolution, keeps only the latest 20 undo steps, lets go of the drawing kept for a return
  and holds new exports, saying *Memory low* in the status bar. Elsewhere it learns of pressure only
  from an allocation that fails — then it does the same — and its own caches have fixed ceilings.
- **A drawing whose stored copy is damaged is refused, not repaired.** Trace says so and leaves the
  bytes as they are; restore it from the project's version history, or open it once it has synced
  from another device.
- **The Trace prototype is a prototype.** `docs/prototypes/trace/` looks finished enough to
  be mistaken for progress and contains 104 no-op handlers, no geometry engine, no Bézier
  maths, no boolean operations and no undo. Its own README lists the empty handlers by name.
- **The Core was proven against two stub environments, and is now exercised by one real
  one.** `stub-geo` and `stub-time` are still registered, unlisted and openable only in a
  dev build. Trace is the first engine at the scale
  creative-performance.md commits to, and it
  found three things the stubs could not: quadratic tree construction, order keys that
  grew a character every few appends, and a store that discarded every saved panel
  layout on reload. All three are fixed in the Core, for every environment.
- **The text engine shapes with HarfBuzz since 26.8.** Phase 25 shipped the layout half against a
  metrics shaper; Trace's typography (26.8) added HarfBuzz via WebAssembly, loaded the first time
  somebody sets type. Its edges are in the Trace typography entry above.
- **Line breaking is a reduced UAX #14** — spaces, tabs, hyphens, newlines. Scripts that
  need dictionary segmentation are not served by it.
- **Colour is managed through ICC profiles since 26.11, and none ships.** Every colour carries
  its space and no conversion happens silently; a conversion to CMYK needs the document's
  profile — one a person adds, since no profile ships — and refuses rather than approximating
  without it. The edges are in the Trace colour-management entry above.
- **Visual regression does not test GPU output automatically.** The harness rasterises a
  display list in software, so it catches a shifted transform, a lost object or a wrong
  paint order, and does not catch a shader bug. 26.1 added the manual half — the GPU
  parity check above — and not the automated one, which needs a headless browser this
  repository does not run — see creative-testing.md.
- **The interaction harness drives tools, not the DOM.** Hit-testing, pointer capture and
  event plumbing are outside what it can see.
- **Creative documents are not in the dashboard or search.** They are in
  the project graph, with what they place and link (26.9, 26.13). The Core stores them in their
  own container with metadata separated from payload; the other surfaces that should list them
  have not been wired.
- **Below 768 px the creative environments are unavailable**, deliberately: a tool rail, a
  canvas, an inspector and a status bar do not fit beside each other under it.

## Storage & platform

- **The work is not a folder, and "local-first" has to be read with that in mind.**
  In a browser the vault is `localStorage` plus IndexedDB in the tab it is open in, and in the
  Windows program (desktop.md) the same two in a storage of its own: neither is
  a directory anybody can point a file manager at, and neither sees the other's work. Everything the phrase
  buys is real — it opens with no network, it saves with no network, and nothing has to
  reach a server for the work to exist — but a reader who pictures a folder of project
  files is picturing something else. What gets closest is an **`.ocs` file** (47.4,
  the format), one for a project: in the program it is saved, opened and saved again where the user
  says, by hand and not as the work goes on; a browser can only download one and open a copy. It leaves out comments, versions and
  people, it has no password even when the vault has one, and whoever edits the same file on two PCs chooses between the two:
  they are not merged. **Drive sync**'s visible `/Lattice`
  folder is a folder on disk only for someone who has installed Google Drive for desktop.
  The Windows program can also work on the text and code files of a folder (47.8), which are
  then real files; a board, a drawing or a sheet there is not one. It looks at the folder every
  two seconds, reads UTF-8 text only, up to 2 MB, and never makes, renames or deletes a file there.
- **The Windows program works alone** (`windows-program-alone` in [features.md](features.md)).
  It does what the site does since 47.3, but it does not see what a browser holds, unless
  Drive, a shared project or an `.ocs` file carries it. Drive is connected on the site, never in the program. Drive's
  folder on the PC is read and never written (47.9), and only where Google Drive for desktop puts it by itself.
  It starts the ComfyUI that is on the PC (47.10): Comfy Desktop's, or one in a folder with the Python installed
  for it. One installed any other way has to be opened by hand. It knows a model by its file name, so the same model
  under another name counts as missing.
  It connects ChatGPT, Claude and Qwen (47.11), and only ChatGPT without a step of the user's in the app. Qwen gets in
  only while Lattice is open. If another program holds port 47199 when Lattice starts, Qwen has to be given the new
  address. The Codex that comes with ChatGPT was tried on a real
  account. Claude with the extension and Qwen with its address were not: a script stood in for both. Google has no app it could connect. A Qwen
  key has been tried only against an imitation, and one made on Alibaba's Model Studio, instead of qwencloud.com, may be refused.
  Hosted AI, collaboration and calls there have been tried with local services only
  (`npm run test:desktop:live`), not yet with the real ones. Until its installer is signed (`docs/desktop.md`, Signing) Windows warns whoever downloads it, and it
  has been tried on one Windows 11 PC only. The one for macOS (47.12) passes its walk on GitHub's Mac, and nobody has used it on a
  Mac: the first launch, signing in, printing, project files (47.4), ComfyUI and the three AI apps themselves are untried there.
- **A Photo-mode scene is local to the browser.** `src/store/photoStore.ts` persists one
  snapshot per project in browser storage and nowhere else: it is not part of the vault's
  Drive mirror, it is not in a realtime room, and its undo history is session-only and
  capped at 50 steps. Two people cannot plan one set together, and the scene does not
  follow the account to a second device.
- **A delete is undoable for 30 days, and then it is not.** `src/lib/dashboard/trash.ts`
  soft-deletes by writing `deletedAt`/`deletedBy` onto the record where it already is —
  nothing is moved, so a restore is clearing two fields — and the purge runs on load,
  taking whatever has passed `RETENTION_DAYS`. Two consequences worth stating: the bytes
  stay occupied until that purge, and the Drive mirror is untouched until then. Even the
  purge reaches Drive only for a whole project, whose folder goes to Drive's trash; a
  purged item's Drive copy stays (see *Cloud, sync & collaboration*, above).
- **A creative file in the trash is still where it was placed.** A drawing, image, scene, publication or film keeps its
  deletion on the Core's envelope (`DocumentTrash`), not on a record in the store; a board card or a placement of it
  goes on showing it until the purge, and opening the card says it is in the trash. The room keeps a small mark of one
  deleted for good, so a device that was away does not list its copy again.
- Vault **metadata is one record in IndexedDB**, rewritten whole on every change (40.10);
  a browser that refuses IndexedDB keeps it in localStorage, with its ~5 MB. Binaries and
  document bodies live in IndexedDB. If a save fails the app says so and offers a copy.
- **One vault per account, and signing out does not delete it.** Every storage name is
  namespaced by the account signed in when the page loaded (`lib/storage/vaultScope`), so
  the next person to use the browser cannot open the last one's projects through the app —
  but the bytes stay on the machine, and devtools do not go through the app.
  They are in clear unless encryption is turned on in **Settings → Security** (48.5), which is off at first and is
  **per vault, per browser**. It covers this device only: not Drive, shared projects, exported files or folders of the PC,
  and not a Lattice that is open and unlocked. Whoever loses both the password and the recovery code loses the work here. In the
  Windows program it can go without a password (48.6): Windows then opens it for whoever uses that Windows account, and only the recovery
  code does on another PC or after an administrator has reset the Windows password. What was
  in clear before may be recoverable from the disk for a while, a large video on a board may be put on it by the browser while it is shown,
  Edge as a browser may keep what is typed in fields, titles included, until its form saving is turned off,
  and a build older than 48.2 no longer opens a vault that was ever encrypted
  (design).
  **Settings → Security → Forget this device** is the delete: it removes the CURRENT
  vault's localStorage keys and IndexedDB databases and nothing else. Another account's
  vault on the same browser is deliberately out of its reach — a session cannot reach into
  its neighbour's storage even to destroy it — so a shared machine needs one pass per
  account, each signed in. Anything already mirrored to Drive stays in Drive.
- **A guest vault outlives the guest.** "Continue without an account" writes to a vault of
  its own, kept so that signing in can adopt the work rather than drop it. Leaving guest
  mode brings the login screen back but does not erase it; "Forget this device" does.
- **GitHub sync is text-only** (code documents); binary assets are out of scope by design.
- **A generated image is stored like any other asset, and is as heavy as one.** AI results
  land in IndexedDB and mirror to Drive on the ordinary asset path (21.5). Running out of
  room fails the generation rather than the app: the job says which limit was hit and
  leaves nothing half-written. A result kept on the deployment is `result-pending`, and is
  collected again once there is room, at no cost (27.3.5). One with no copy there, such as
  a local engine's, is `result-lost`. The money is already spent at that point, which is
  why the message says so instead of offering a retry that would spend more.
- **A downloaded generated image is labelled, not signed.** The stored PNG or JPEG
  carries a machine-readable IPTC marking saying it was made by a model (21.9), written
  when the asset is created so every path that copies the bytes carries it. It is
  **container metadata, not a re-encode** — the pixels are byte-for-byte the ones that
  were generated. It is also **not proof**: nothing is cryptographically signed, and
  anybody with a metadata editor can remove it. A format that cannot take the marking
  without re-encoding (WebP, AVIF, GIF) is saved without one and the record says so.
- **Only the asset download carries the marking.** Document, spreadsheet and PDF exports
  re-serialise rather than copying image bytes, so there is nothing in those files to
  mark; a PPTX carries it only for an image already embedded as bytes. Every path is
  listed with its answer in `AI_EXPORT_PATHS`, and the tests assert the absences as well
  as the presences.
- **Generated *text* carries no marking at all.** The language actions write into a
  document, and there is nowhere to put a label that survives a copy and paste. This is an
  open gap, not a solved problem.
- **No mobile story.** Phase 12 delivered the viewport tiers
  (#14, closed) and the shell adapts down
  to the Viewer tier — but Monaco, the spreadsheet and the presentation editor remain
  unusable on a phone, and nothing is open on making them otherwise.
- Web-embed favicons load from `<origin>/favicon.ico` (an external request by nature); some
  sites block framing and need the link-preview mode.

## A local ComfyUI's models are checked by name only

Since 27.2.3 a local ComfyUI is reported as unable to run an action when it
does not list a model file the action's graph loads (`sd_xl_base_1.0.safetensors`,
`sdxl_vae.safetensors`, `RealESRGAN_x4plus.pth`), not only when it lacks a
node. The check is **by file name**: nothing in ComfyUI's API says what is
inside a file on somebody's machine, so a file with the right name and other
weights passes, and the same request can draw a different picture there than on
the hosted worker, whose files are pinned by SHA-256.

## A local ComfyUI from a deployed HTTPS build

From an HTTPS page, the browser decides whether a request to an address on
the user's machine may leave. That request is blocked, or it is answered by
nobody, and `comfy/health.ts` cannot tell those two apart: both are `absent`,
and its sentence names both possibilities. The remedy was decided in 27.2.6
(protocol):

- **Loopback is the supported path.** `http://127.0.0.1:8188` is not mixed
  content. If Chromium asks for local network access, allow it once for the
  site.
- **A LAN address over plain HTTP from an HTTPS page is not supported.** It is
  mixed content in both browsers. Bring it to loopback with an SSH tunnel
  (`ssh -N -L 8188:127.0.0.1:8188 user@gpu-box`), or put HTTPS with a locally
  trusted certificate in front of the GPU machine's ComfyUI.
- **The deployment never proxies to the user's machine.** That would be an
  SSRF vector, so it is closed by design.

What each browser actually does has **not been checked yet**. It is filled in
by the 27.6.5 run (#587),
with the date:

| Browser | Version | Checked on | Loopback | LAN address | Prompt shown | `absent` sentence matched |
|---|---|---|---|---|---|---|
| Chromium | — | not yet | — | — | — | — |
| Firefox | — | not yet | — | — | — | — |

## A local ComfyUI job survives a reload only while ComfyUI remembers it

Since 27.2.4 a local job is found again after a reload. The engine's history
is read first, then its queue, and then events are followed on a socket opened
with the original client id. ComfyUI keeps its queue and its history **in
memory**. A ComfyUI that was restarted, had its history cleared, or is no
longer at the address the job was sent to has nothing to reconnect to, and the
job ends as `run-lost` ("it was not run again"). It is never re-submitted,
because re-running something on the user's machine is a decision for the user.
A seed the graph invented, because none was chosen, lived in the page that was
reloaded, so a reattached result records no seed.

## ComfyUI workflow editor

_The ComfyUI section: the graphs behind the AI actions, opened, edited and run against a
ComfyUI on the user's own machine._

- **API workflows only, and it will not convert one for you.** ComfyUI writes two formats:
  its Save produces the *editor* graph (`nodes` and `links` arrays, widget values stored by
  position), and Export (API) produces the object-keyed prompt its `/prompt` endpoint takes.
  Only the second can be opened. Converting the first means resolving widget positions
  against each class's input order, which is a guess whenever a node is missing or a custom
  node has changed its inputs — and a wrong guess there produces a graph that runs and makes
  the wrong picture. The importer names the format instead of calling the file invalid.
- **Node positions are the editor's, not the file's.** An API workflow carries no
  coordinates, so a freshly opened graph is laid out by depth and the arrangement is kept
  locally. Export writes the graph, never the layout: opening the same file elsewhere lays
  it out again.
- **The node list is the engine's, so adding a node needs the engine.** Everything else in
  the section — opening, editing, rewiring, laying out, exporting — works with ComfyUI
  switched off. "Add node" does not, because the only honest list of classes is the one
  `/object_info` returns from the machine in question: a built-in palette would offer nodes
  the user has not installed and omit every custom node they have.
- **Only local ComfyUI. The hosted backend cannot run an edited graph.** The section runs
  what is on screen, exactly as it is, against the address the AI panel configures. The
  hosted path runs *catalogue actions* — priced per second, validated against declared
  parameters, with one declared output — and an arbitrary graph has none of those
  properties. This is why Run is disabled rather than falling back to the paid engine.
- **A run here is not metered, estimated or recorded in the ledger.** It costs nothing
  because it is the user's own GPU, and nothing about it reaches a server Lattice runs. The
  flip side is that it does not appear in spending history and no ceiling applies to it.
- **Validation before a run is deliberately weak.** Two faults are caught in the browser: a
  link to a node that is not in the graph, and an input holding nothing. Types are not
  checked. The engine has the real type checker, and a weaker second copy here would start
  refusing graphs that in fact run.
- **The draft is local and single.** One workflow is kept at a time, per account, in this
  browser's storage. It is not project content: it is not in the vault, not synced to
  Drive, not shared with collaborators, and it does not travel in an `.ocs` file.
- **Results are held in memory for the session.** Images a run produced are fetched from
  ComfyUI and kept as object URLs so they survive the engine restarting; they are not
  written into the project. Saving one is a download, and leaving the section drops them.
- **A run does not survive a reload or leaving the section.** The progress a websocket
  carries belongs to that page; navigating away interrupts the run on the engine rather
  than leaving a GPU working on a graph whose window is gone.

## AI content, licensing and moderation

_Phase 21.9 (#269). The decisions and
their reasoning are in architecture/ai.md._

- **Nothing inspects what a model produced.** There is no safety classifier on output, and
  that is a decision rather than an omission: a classifier is itself a licensed model with
  a per-image cost and a false-positive rate, and running one would change the cost the
  surface quotes before the button. What exists instead is a prompt gate and a report
  path.
- **The prompt gate refuses exactly one thing.** Requests that put a minor and sexual
  content together are refused before anything runs. Everything else a prompt can ask for
  is unfiltered. It is a statement of position and a speed bump — a word match, which
  anybody determined to phrase around will phrase around.
- **It has false positives, and that is the deliberate half of the trade.** The gate needs
  a term from each of two lists in the same sentence, so ordinary work passes; but a
  colour name and a term of endearment can meet in one sentence and be refused. The
  failure says it was refused and why, and the remedy is to rephrase.
- **On a local ComfyUI the gate is advisory.** The check runs in the browser and nowhere
  else, because no request reaches a server we run. On a machine the user administers this
  says what Lattice will ask for; it is not a control over what their ComfyUI can do.
- **A BYOK vendor applies its own policy on top.** A refusal from there is reported as the
  vendor's (`content-filtered`), never as ours — and it is billed, because the vendor read
  the input before declining.
- **Reporting hides an asset from everyone in the project, immediately.** Any member,
  viewers included, can report; only somebody who could already delete assets
  (owner/admin/editor) decides whether it stays. The report is attributed, and restoring
  it is one click. A member who abuses that is a membership problem, and the ACL is where
  those are solved.
- **A report needs the vault to reach other people.** It travels with the asset on the
  ordinary sync path, so a collaborator sees the withholding when the project syncs — not
  through a realtime channel of its own. On a project that does not sync, a report hides
  the asset for the person who filed it and nobody else.
- **Lattice cannot tell you the licence of a locally generated image.** With a local
  ComfyUI the models are whatever the user installed; the product says it cannot answer
  rather than repeating the answer for models it would have run. The same holds for a
  vendor reached with the user's own key: those terms are between them and the vendor.
- **Background removal is missing for a licence reason.** The obvious model forbids
  commercial use and the permissive alternative cannot be pinned, so no hosted backend
  runs it and the product says why rather than reporting a generic unavailability. The
  row says *Not hosted* before the button, and the server refuses a job for it before any
  GPU time is bought, on a RunPod key of your own too.
- **SDXL's use restrictions travel with the image.** Commercial use is allowed, and the
  conditions in the licence bind whoever the file is passed on to. The inspector produces
  the credit line that discharges that; nothing forces anyone to use it.
- **Whether any of this is legally required is a question for counsel.** The EU AI Act
  Article 50 position as checked on 2026-08-24 is recorded with its sources in
  architecture/ai.md.
  This repository produces the mechanism and the disclosure; it does not produce the
  opinion.

