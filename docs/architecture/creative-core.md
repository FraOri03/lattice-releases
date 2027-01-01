# The Lattice Creative Core

The contract that makes Trace, Forge, Folio and Flux **four specialised views of
one creative project** rather than four applications wearing the same top bar.

Built in phase 25 (milestone 16,
epic #205), before any of the four
starts. It ships **no editor**: the code here is what the four editors are built on.

Companion documents: creative-interop.md (25.6),
creative-performance.md (25.7),
creative-testing.md (25.8), and the roadmap in
[creative-suite.md](creative-suite.md).

---

## The definition of done, and how it is checked

> An environment can be added without touching the Core.

That is the epic's own success criterion, and it is checkable rather than
aspirational: `src/lib/creative/core/coreIsGeneric.test.ts` reads every file
under `src/lib/creative/{core,object,tools,shell,services,interop,perf,testing}`
and fails if any of them names Trace, Forge, Folio or Flux outside a comment.
`src/lib/creative/modes/` is the one module allowed to name them, because
listing them is its whole job.

Everything below is a decision. Each one records what was chosen, what was
rejected, and why.

---

## 1. Where the Core stops

**The Core owns** document identity, lifecycle, persistence, undo boundaries,
mode registration, the object model primitives, and access to the shared
services.

**The Core refuses to own** rendering, tools, and domain data structures. It
never inspects a payload. `CreativeSession` — the only object that talks to a
mode runtime — contains no environment-specific branch of any kind.

---

## 2. The mode registry

`src/lib/creative/core/modeRegistry.ts`. One entry per environment, and the only
list of environments in the product. The switcher, the URL resolver, the command
palette and the New menu all read it.

An entry is one of two shapes:

| Kind | Carries | Why |
|---|---|---|
| `planned` | the phase that builds it | It has no engine, so it cannot supply a loader, and pretending otherwise makes every consumer handle a promise that always rejects. |
| `implemented` | a lazy `load()` | Every engine is its own chunk (25.7). |

**Availability is a question, not a field.** `available()` is called, never read:
whether an environment can run depends on the machine (WebGL2, OffscreenCanvas)
and on the window (768 px floor, #98),
and both change while the app is open. A boolean captured at registration is a
boolean that is wrong after a resize.

At the end of phase 25 all four environments answer
`{ ok: false, reason: 'planned', phase: 26|27|28|29 }`. The tab is therefore
still disabled and still names its phase — but it renders from the registry, so
the day Trace answers `ok`, nothing in the switcher changes.

Before this, the list of environments lived in three places that had to agree
and nothing made them: a `PlannedSurface` union in `src/types/workspace.ts`, an
icon map in `SectionTabs.tsx`, and a phase number written beside it.

---

## 3. The `ViewMode` decision

**Settled: one `ViewMode` value, `creative`, plus a discriminator.**
The URL is `?m=creative&c=<mode id>`.

| Option | Verdict |
|---|---|
| Four values — `trace`, `forge`, `folio`, `flux` | **Rejected.** `ViewMode` is a closed union read by hundreds of exhaustive switches. Four values means every one of those files is edited when a fifth environment is added, which makes the phase's definition of done false by construction. |
| One `creative` value plus `c=` | **Chosen.** The enum gains one value, ever. The environment id is validated against the registry, so an unknown or unavailable one degrades to the Board rather than opening an empty shell. |

Consequences, all deliberate:

- `SectionViewMode` excludes `creative` as well as `graph`. A creative
  environment is not a workspace *section*: it has its own switcher, its own
  shell and its own work-mode axis. `viewModeToSection('creative')` is `null`.
- `capabilityAt` puts `creative` at `desktop-only`, which is the same boundary
  the tier model already draws at 768 px.
- Split does not apply. A tool rail, a canvas, panels and a status bar do not
  fit into half of one.

The `m=` token is a permanent public contract, which is why this was written
down before anything serialised it.

---

## 4. The creative document

`src/lib/creative/core/document.ts`. An **envelope** the Core owns plus a
**payload** it never inspects.

```
CreativeDocumentMeta      the Core reads      id · kind · schema · payloadSchema
                                              title · project · created/modified
                                              authoring environment · assets · references
payload                   opaque              everything else
```

**Two schema versions, not one.** `schema` versions the envelope; `payloadSchema`
versions the mode's own format. They move independently so that a Core field
does not force four environments to bump their document format, and a new path
representation in one environment does not invalidate a book in another. The
existing `VaultExport` learned this the expensive way: it is at v7 and grows a
version whenever any document kind changes anything.

**A third granularity exists too.** Every *object* carries its own `schema`
(25.4), so one object type can gain a field without a document-format bump.

### Refusing forward

A document written by a **newer build is not opened.** Opening it means the next
save writes it back with the later build's fields removed, which is silent data
loss — the one failure `docs/limitations.md` promises the app does not have. The
gate is `gateSchemas`, it is pure, and it covers the envelope, the payload and
the per-object versions.

Reading is otherwise generous: unknown fields ride along through load and save,
so a colleague on last week's deploy cannot strip the work of a colleague on
this week's.

---

## 5. Persistence

`src/lib/creative/core/persistence.ts`, over the existing `StorageProvider` —
IndexedDB locally, the Drive mirror through the same interface.

```
creative:meta:<id>      small JSON envelope — listed, indexed, searched
creative:payload:<id>   the mode payload — read only when the document opens
```

Separate keys, because the dashboard, recents, search, the tab strip and the
graph all want a title and a modification time and none of them wants eleven
megabytes of raster tiles.

**Creative documents are not in `VaultExport`.** It is one JSON object holding
the whole vault, read into memory whole; several creative payloads inside it is
a tab that does not open. Creative documents get their own container and the
export path references them.

### What is CRDT-synced, and what is not

| Synced through Yjs | Content-addressed blobs |
|---|---|
| the envelope; structure; object hierarchy, order and transforms; metadata; vector geometry; text | pixels, decoded media, proxies, render caches |

A creative document is **not** a naive `Y.Doc` of its whole payload. A 4K
composite in a CRDT is a session that never converges and a memory profile that
never recovers.

---

## 6. Lifecycle

`create → open → activate → deactivate → close → dispose`, as an explicit
machine (`core/lifecycle.ts`) rather than booleans spread across a store.

The state that matters is in the middle. #98 promises that switching
environments **does not destroy state**: what survives `deactivate` is the
payload, the selection, the undo stack, the viewport, the tool and the layout;
what is released is anything whose cost is proportional to being on screen —
GPU textures, worker sessions, decoded media. Illegal transitions throw, because
reopening a disposed document onto released resources is not recoverable after
the fact.

---

## 7. Undo boundaries

**One undo step is one semantic transaction**, not one mutation. One drag is one
entry; "align left" over nine objects is one entry. The Trace prototype states
this in its own source and it is right — an undo stack of raw mutations has
steps that mean nothing to the person pressing the key.

**History is per document**, and it survives a mode switch because the document
does.

**Undo rolls back only your own actions.** Yjs's `UndoManager` scopes undo by
origin, and that constraint decides the design rather than being worked around:
each client's transactions carry its own origin and undo walks only its own
stack. The consequence worth stating: undo behaves *the same* alone and in a
session. There is no separate collaborative mode.

The stack is capped by entry count **and** by bytes (`services/history.ts`),
because a raster transaction's inverse can be a full-resolution tile.

Workspace and panel state is deliberately **outside** the document model and
outside document undo. Ctrl+Z after moving a panel undoes the last thing you
drew.

---

## 8. The capability matrix

Expressed in types (`core/capabilities.ts`), so an environment that fails to
implement a MUST does not compile. A markdown table is a declaration nobody
runs; `tsc --noEmit` is the only static gate this repository has, so the matrix
is written where it reads.

**MUST** — `create` · `load` · `save` · `dispose` · `applyPatch` ·
`invertPatch` · `select` · `transformPatch` · `canAnchorComment` ·
`exportFormats`

**MAY** — `rulers` · `sequence` · `timeline`

`transformPatch` returns a *patch* rather than a new payload, so the shared
Transform tool is undoable in every environment by construction.

---

## 9. The object model (25.4)

`src/lib/creative/object/`. A small closed set of shared fields plus a typed,
discriminated domain payload — rather than an open schema every mode partially
fills, which is a monolith with extra steps.

| Primitive | Decision |
|---|---|
| **Identity** | `cobj_` ids, stable across save/load, minted compatibly with concurrent insertion. |
| **Hierarchy** | Flat map plus `parentId`, because every real operation is addressed by id — with a child index memoised per tree value, because the one operation that is *not* addressed by id is walking, and without the index a flat document is quadratic. See creative-performance.md for the measurement that found it. Cycles refused, orphans refused. |
| **Order** | **Fractional index** strings, not array positions. Two collaborators inserting between the same pair each mint a key strictly between their neighbours; nothing renumbers. Generated keys never end in the lowest digit, which is what keeps string order and numeric order the same. |
| **Transform** | Six-number affine `[a b c d e f]`, the SVG/Canvas/`DOMMatrix` order. Chosen for stability under repeated composition, not for readability: a drag is hundreds of compositions, and a TRS record has to be decomposed and recomposed at each one. `compose(parent, child)` reads left to right. |
| **Bounds** | **Two** of them. *Geometric* is what the object is; *rendered* is what it paints, grown by strokes, shadows and blurs. Selection, snapping and alignment read the first; damage, culling and export read the second. One number for both produces a selection rectangle that cuts through a shadow and a canvas that smears on a drag. |
| **Invalidation** | Up the hierarchy, never down. |
| **Flags** | Four, with the two distinctions #140 asks for: `hidden` (not drawn anywhere) vs `excludeFromExport` (drawn while working, omitted from output); `locked` (not mutable, still selectable so it can be inspected and unlocked) vs `hitTestable` (not picked by a pointer). Every service reads the *effective* flags, which inherit down the tree, so the flags mean the same thing in all four environments. |
| **Metadata** | Name, notes, tags, custom key/values, author, timestamps. |
| **References** | Object → object, object → asset, document → document, with resolution, dangling handling and cycle detection (25.6). |
| **Versioning** | Per object type, with registered migrations. An object from a newer build is reported, never downgraded. |

Explicitly **not** unified: pixel data, path geometry, text storylines and
time-based media. The Core sees identity, a transform, bounds and metadata;
what is inside is the mode's.

---

## 10. Shared services, with the sharing decision per service (25.5)

The matrix is data (`services/serviceMatrix.ts`) and a test asserts it against
this table. The question is not "is it useful to share" — everything is — but
**can one implementation be correct for all four domains?**

### Shared: one implementation, no per-mode fork

colour · swatches · gradients · typography and the text engine · fonts ·
assets · links · clipboard · comments · collaboration · history · autosave and
recovery

### Specialised: shared shape, per-mode implementation

| Service | Why one implementation cannot be right |
|---|---|
| **Export** | A vector PDF, a flattened PNG, a PDF/X file and an H.264 encode share a dialogue and a pipeline shape and nothing else. Shared: format registry, options schema, progress, cancellation, destination. Per mode: the encoders. |
| **Snapping** | Bézier anchors, pixel grid, baseline grid and timeline frames are four different candidate problems. Shared: collection, priority, tolerance, tie-break, indicator. Per mode: the candidate providers. |
| **Rulers / guides** | Spatial in three environments, temporal in the fourth. Shared model, different unit — and every readout formats through one function, so nothing is hard-coded to `px`. |
| **Versioning granularity** | A vector snapshot and a 4K composite snapshot have different cost profiles. Same API, different policy. |
| **Compute** (27.2) | A Forge plate, a Flux frame range and a Folio layout ask for different actions, deadlines and budgets. Shared: `placeJob`, `ComputeProvider`, the job contract and the spend ledger. Per mode: which actions it offers, and their limits. The readiness gate is what a mode's AI feature passes first. |
| **Object storage** (`object-storage`, 27.3 and 27.4) | A still, a 300-frame sequence and a print file differ in size, in how long they are kept and in whether they travel by reference. Shared: `ObjectStore`, the quotas and the retention classes. Per mode: what it stores, and for how long. The vault stays the user's copy. |

### Colour — the decision

**Float, linear-capable, and colour-managed from the start.**

Rejected: 8-bit sRGB. `creative-suite.md` already records the consequence —
it makes 26.11, 28.10 and 29.12 undeliverable. The argument is not aesthetic:
compositing in gamma-encoded sRGB is compositing in a space where the numbers
are not proportional to light, so every blend, gradient and filter is wrong in a
way that cannot be corrected afterwards, and an 8-bit store cannot hold the
16-bit scan professional photography arrives in. The cost of choosing float now
is arithmetic; the cost of choosing it after four renderers assume sRGB is four
renderers.

Values are **not clamped** on the way in — a component outside 0..1 in a linear
space is a legal HDR colour — and clamping happens at the last possible moment,
in the conversion to CSS.

"Colour-managed" means every colour carries its space, conversions go through a
defined connection space, and **no conversion happens silently**. It does *not*
mean ICC profiles are applied: they are not, and `requiresProfile` is how a
caller finds out before showing somebody a colour it cannot promise. CMYK
conversion **throws** rather than applying the naive `1 - min(...)` formula,
which is a guess that looks like a conversion. The Trace prototype labels its own
CMYK preview "a CSS approximation, no ICC transform is applied"; this inherits
that honesty rather than quietly improving on it.

One detail worth recording: the sRGB linear breakpoint is *derived*
(`0.04045 / 12.92`) rather than quoted as `0.0031308`. The two published
constants are not exactly each other's image, so a value on the breakpoint
decodes on one branch and encodes on the other and loses ~3e-8 per round trip —
small, and exactly the kind of small that accumulates over a filter stack.

### The text engine — the decision

**A new shared engine, unrelated to the document editor, over a pluggable
shaper whose production implementation is HarfBuzz compiled to WebAssembly.**

| Rejected | Why |
|---|---|
| Reuse Tiptap/ProseMirror | A DOM document editor over `contenteditable`. No glyphs, no baselines, no text on a path, no threaded frames, no justification model. Text on a path is not a missing ProseMirror feature; it is a category ProseMirror does not have. |
| Canvas 2D `measureText` | An advance width and nothing else — no glyph ids, no clusters, no kerning pairs, no OpenType features, no bidi. Adequate for a label; adopting it means writing the real engine later *and* migrating every document. |
| Browser text layout in SVG/DOM | Layout on the main thread and inside the DOM, which 25.7 rules out, and non-deterministic across browsers — a print file that reflows on a colleague's machine. |
| **HarfBuzz via WASM** | **Chosen.** What the industry uses, deterministic across machines, runs in a worker, and `@ffmpeg/ffmpeg` is already a dependency so a WASM payload is a known cost rather than a new class of one. |

Phase 25 ships the **layout half** — font model, run splitting, line breaking,
justification, the frame model, overflow reporting — against a `TextShaper`
interface, with a metrics shaper behind it. Swapping in the WASM shaper is one
implementation rather than a rewrite of everything above it. Nothing in the
engine touches the DOM; the proof is `layoutText`, tested with no document at
all.

The engine coexists with the Tiptap document editor and shares only the font
service.

Known limitation, recorded rather than discovered later: `breakOpportunities` is
a reduced UAX #14 — spaces, tabs, hyphens, newlines. It is a floor, and scripts
whose line breaking needs dictionary segmentation are not served by it.

### Fonts

**Nothing is silently substituted.** A document asking for a font this machine
does not have is opened, laid out in a fallback, and the substitution is
*reported*. A print file whose typeface was swapped without anyone being told is
the most expensive silent failure this suite can produce.

### Autosave

Three states that are not "saved", kept distinct because they need different
answers: **failed** (attempted and rejected; the work is still here), **offline**
(not attempted, queued — normal for a local-first app and not an error), and
**quota** (no room, and waiting will not fix it). A failed save keeps the
document dirty, so the next tick tries again and the status bar goes on saying
it has not been written.

---

## 11. What a user is promised

Two guarantees originate in the Core rather than in any environment:

- **Never a silent downgrade.** A document from a newer build says so and
  refuses to overwrite.
- **A creative document is a first-class project citizen** — recents, starred,
  search, the tab strip and the graph, with no special-casing at the call site.

---

## 12. Open decisions from the roadmap, and where they landed

| # | Decision | Outcome |
|---|---|---|
| 1 | `ViewMode` shape | §3 — one `creative` value plus `c=`. |
| 2 | Text engine | §10 — new shared engine over a pluggable shaper; HarfBuzz/WASM as the production shaper. |
| 3 | Colour representation | §10 — float, linear-capable, colour-managed. |
| 4 | Rendering baseline | creative-performance.md — WebGL2 floor, WebGPU upgrade, honest unavailable state. |
| 5 | Testing infrastructure | creative-testing.md — **no CI prerequisite**; software rasteriser rather than a headless browser. |
| 7 | Is Flux still in? | **Yes.** The owner began phase 30 with its own frames, and Flux has an engine since 30.1 ([flux.md](flux.md)). The registry already had its place. |

## 13. Work modes (25.9)

`edit` · `review` · `present`. **A fourth axis with its own field**, never a
value smuggled into `ViewMode` — `src/types/workspace.ts` already separates
section, content view and layout precisely because one enum used to carry all
three.

- **Where the state lives — settled: per user, per document, on this device.**
  Not on the document: a posture is not a property of the file, and storing it
  there means opening a link can drop a colleague into Review because the last
  person to touch it was reviewing. Not per session either: coming back
  tomorrow and finding yourself in Edit when you left in Review is the same
  surprise in the other direction.
- **Permissions stay authoritative.** Work mode is a *self-imposed narrowing*
  on top of the project role and the server-enforced ACL. A viewer is
  permanently in Review-equivalent and gets no Edit button at all; an editor
  chooses, and leaves in one click. `effectiveWorkMode` is the single place the
  two meet.
- **Gating is at the command layer**, not on the button. Keyboard shortcuts and
  drag handlers bypass the UI entirely. Every action is a registered command
  that declares whether it mutates, and a property test fires the whole registry
  in Review and in Present and diffs the document.
- **Per-work-mode layout: yes.** Review with the Comments panel open and Edit
  with the author's own arrangement is the whole ergonomic argument.
- **Present mode and the Pitch section are different things.** The
  Pitch section is a Lattice surface that *makes* slide decks; Present
  mode is a posture you put a creative document into. They are not conflated.
- **During a presentation a co-editor's change appears, silently.** Freezing the
  document means presenting something that is no longer true; the usual arrival
  affordances mean a cursor and a toast in the middle of somebody's
  presentation. So the content updates and the chrome does not.

## 14. The status bar (25.10)

One bar, same position, same order, same grammar in every environment; only the
facts differ. Slots are registered, and tagged `core` or mode-specific the same
way panels are.

Core slots: **zoom · colour state · health · cursor metrics · persistence.**

- **Health is the important one.** A document with problems says so permanently,
  not only when somebody opens a preflight panel.
- **Nothing in the bar lies.** Every failure state — autosave failed, offline,
  realtime down, quota exceeded — has a value, a sentence in the catalogue and a
  test.
- **Severity is never colour alone**: a glyph and an accessible description.
- **Units follow the document**, through one formatter, so the environment whose
  ruler is time gets timecode rather than a number with a suffix.
- **The pointer readout does not re-render anything.** It writes through a
  single channel into a text node, because a pointer move at up to 1000 Hz
  through React state would re-render the surface with the tightest latency
  budget in the product.

## 15. What the first engine added to the Core (26.1)

Trace is the first environment built on the Core, and it changed the Core in two
ways: defects that only an engine at scale could find, and two seams an engine
needs. All of it is generic — nothing below names an environment.

- **Bulk tree construction.** `insertMany`, `removeMany` and `treeFromObjects`
  validate a batch once and copy the object map once. `insert` copied it per
  object, which made opening or pasting fifty thousand objects quadratic.
- **A shape index that survives edits.** The child index holds sibling *ids*
  and resolves them per tree; `updateObjects` keeps it when no parent and no
  order changed. Before, moving one object rebuilt and re-sorted the index for
  the whole document on every frame of a drag.
- **Order keys that stay short.** Appending steps one digit instead of halving
  what is left (a 50,000-path layer had nine-thousand-character keys), and
  `orderKeysAfter` lays out a bulk insertion in the digits its count needs.
- **View rotation** in the shared viewport, about the centre of the surface —
  identical to the unrotated viewport at a rotation of zero.
- **The workbench** (`shell/workbench.ts`): an environment with its own surface
  registers `loadWorkbench` on its mode definition, gets the canvas area, and
  fills panels, status facts and command answers through a bridge. The shell
  keeps the rail, the dock, the workspaces, the work modes and the status bar.
- **Catalogue extensions** (`extendCreativeCatalogue`): an environment's own
  words load with its chunk and resolve through `creativeText` like the shared
  vocabulary. `contributeToPreset` lets it add its own panels to the shared
  workspace presets.
- **Saved layouts survive a reload.** The shell store validated them at boot,
  before any panel was registered, and so dropped every panel; it now reads a
  layout back when the shell first asks for it.

### What selection and transform added (26.2)

- **The pica, and exact units.** `SpatialUnit` gains `pc`, and every unit's
  size is an exact ratio of points (`UNIT_RATIO`: a millimetre is 360/127).
  `services/measure.ts` parses what a person types into a numeric field —
  `12,5`, `3mm`, `50%`, `10mm + 2` — converting a typed decimal from its digits,
  so `25.4mm`, `2.54cm`, `6pc` and `1in` are all exactly 72. Every environment's
  inspector reads fields through it.
- **One arrow-key step for every environment** (`shell/precision.ts`), kept on
  the device with the unit it was typed in. A person who nudges by a millimetre
  in one environment nudges by a millimetre in all of them.
- **Transform helpers** (`shearing`, `reflection`, `about`, `linearPart`): the
  pivot is one argument, not two translations in an order someone can get wrong.
- **Cursors an environment can add** (`registerCursor`), passed as path data
  and wrapped in the shared two-tone ink here — so they have a hotspot, a
  high-contrast variant and a native fallback, and the environment module
  holds no markup for the icon guard to exempt. The Core gained one of its
  own, `transform.rotate`, because every environment with a frame rotates it.
- **Tool order is the environment's.** `claim` records the order an environment
  claims its tools in, and `forMode` returns them in it, so an environment's own
  tools sit beside the shared ones they belong with rather than after all twelve.

### What paint added (26.5)

- **OkLab** joins the colour spaces, by Ottosson's published matrices from linear sRGB
  (tested against his reference values). It is offered as a gradient interpolation space
  beside Lab, linear sRGB and sRGB; **Lab stays the default** for new gradients
  (`DEFAULT_GRADIENT_INTERPOLATION`) — that was 25.5's decision, and no environment
  overrides it.
- **Gradient midpoints** (`GradientStop.midpoint`): where the mix of two stops is half and
  half, applied as `u^k` with `midpoint^k = ½`, so 0.5 leaves a ramp exactly linear.
  **Freeform gradients** (`kind: 'freeform'`, `points`, `sampleFreeform`) mix coloured points
  by inverse-square distance in the gradient's space.
- **Gradient swatches** (`Swatch.gradient`), and `renameSwatch` / `removeSwatch`.
- **The live project palette** (`services/projectPalette.ts`): loaded once per project,
  persisted under `creative:palette:<projectId>`, announced synchronously to every
  subscriber in the window and to other windows through a `BroadcastChannel` once stored.
  An edit made while the first read is in flight is not overwritten by it (tested).
- **The shared paint panels** (`components/creative/paint/`): `ColorEditor`,
  `GradientEditor`, `SwatchesPanel`. An environment gives them a value and callbacks; they
  hold no environment's words. Their words are the catalogue's `paint` namespace
  (`services/paintMessages.ts`), registered from the chunk that draws them, so the first
  load does not pay for a gradient's stop labels.

### What effects added (26.6)

- **`ProjectRecords<T>`** (`services/projectPalette.ts`): the palette's live store,
  generalised — one project's record of any kind, loaded once, persisted under a prefix,
  announced to subscribers and to other windows. The palette is one; an environment's
  project-scoped shelves (Trace's graphic styles) are others. `useProjectRecord` is its hook.

### What structure added (26.7)

- **`LayerTree`** (`src/components/creative/LayerTree.tsx`): the layer tree every environment
  fills — Trace with layers, groups and paths now, Forge with raster layers in 28.3. The
  environment hands over a flat, pre-order list (each level topmost first) with each row's kind
  in words, state, colour and colour name, and answers selection, hide, lock, rename, drop and
  keyboard-move callbacks; the tree owns virtualisation, search, filtering, multi-selection,
  dragging, the keyboard and the announcements. The Core's own `LayersPanel` is now an adapter
  onto it, so there is one tree, not two.
- **Shared words** as the `layerTree` namespace (`services/layerTreeMessages.ts`, both
  languages) and **shared icon ids** — `ui.chevronRight`, `ui.chevronDown`, `ui.search`,
  `ui.add`, `ui.delete`, `ui.more` — both registered by the chunk that draws the tree: like
  26.5's paint words, they are not in the first load, which stays within its 931.4 kB ceiling.
- **No change to the object model**: sublayers are layers under layers, which 25.4's tree always
  allowed; clipping and masks are Trace's domain flags. Lock and visibility keep 25.4's meaning;
  26.7 makes Trace honour them in every service and refuse edits to locked objects at commit.

### What type added (26.8)

- **HarfBuzz** (`services/harfbuzz.ts`): the shaper 25.5 chose, the official `harfbuzzjs`,
  loaded on first use — shaping runs with context, coverage, metrics, outlines in font units, and
  **subsetting** a face to what a document uses, for export. `shapingEpoch()` moves when it or a
  face arrives.
- **Fonts** (`services/fonts.ts`): three bundled OFL faces with their bytes (`public/fonts/`),
  variable weight ranges, `SHAPING_FALLBACK`; **project fonts** (`services/projectFonts.ts`):
  a file checked by HarfBuzz, its bytes in the project's blob storage, listed per project.
- **Styled text** (`services/richText.ts`): spans in the shape `Y.Text` holds, paragraph
  attributes on the newline, and the edits (insert, delete, format, split and merge keeping the
  first paragraph's attributes).
- **The style model** (`services/typeStyles.ts`): character and paragraph attributes and styles,
  the cascade, validation — the one Folio (29.6) uses.
- **Layout** (`services/richLayout.ts`): runs, fallback, paragraph direction, the single-line and
  Knuth–Plass composers, justification, indents and spacing, hyphenation, synthesised small caps
  and super/subscript, carets; shaped paragraphs cached. 25.5's `layoutText` is unchanged.
- **The type panels** (`components/creative/type/TypePanels.tsx`): Character with OpenType,
  Paragraph, styles, Glyphs with special characters, Fonts with missing-font resolution — words in
  the lazily registered `type` namespace (`services/typeMessages.ts`).
- The build lets **top-level await** through and does not pre-bundle `harfbuzzjs` (`vite.config.ts`):
  it awaits its WASM as it loads, and only the lazily loaded text engine imports it.

### What symbols added (26.9)

- **The dependency graph follows symbols** (`interop/dependencyGraph.ts`): `NodeKind` has
  `symbol`; a cycle is refused through any edge but an asset's, so "a symbol inside itself" is
  refused by the same code as "a page inside a drawing inside that page". An edge can stand for
  several placements (`count`), and `findUsages` totals them.
- **An envelope can reference a symbol** (`core/document.ts`): `CreativeReference` has a `symbol`
  target with how many times it is drawn, so Find Usages and the project graph read envelopes.
- **The store says when a document is written** (`CreativeDocumentStore.subscribe`): what lists
  envelopes — the project graph — re-reads on it.
- **A mode panel restored before its environment loads is empty** (`CreativeShell`), never the
  fallback with a key that does not resolve yet.
- **The project graph** has `creative-document` and `symbol` nodes and a `creative` edge origin
  (`lib/graph`), fed from envelopes and the project's symbol library.

### What artboards, guides and snapping added (26.10)

- **Snapping** (`services/snapping.ts`): a `spacing` kind (equal gaps, smart guides) ranks after
  centres and before the grid; `snapPriority` exposes the rank; a candidate can carry the
  `measure` it keeps, for a readout; `SnapContext.view` tells a provider what is visible, so it
  offers that and not the whole document; the engine can say whether it `has` a provider and
  `unregister` one.
- **One key suspends snapping everywhere** (`tools/shortcuts.ts`): `SNAP_SUSPEND_MODIFIER` is the
  platform modifier, read through `snapSuspended(input)` by every gesture that snaps.
- **The grid joins the rulers-and-guides model** (`services/rulers.ts`): `GridSettings` (square or
  isometric), `DEFAULT_GRID`, `gridLines` — bounded by what is in view, major lines only when the
  minor ones are too dense — and `nearestIsoPoint`. An environment's guide extends the shared
  `Guide` (Trace's adds an artboard and a colour).

### What colour management added (26.11)

- **ICC profiles** (`services/icc.ts`): version 2 and 4 device profiles read — matrix and tone
  curves, grey curves, `mft1`/`mft2`/`mAB`/`mBA` tables, `curv`/`para` curves — and applied under
  the four rendering intents with black point compensation; sRGB, Display P3 and grey built in; no
  profile ships ([`colour-licensing.md`](../colour-licensing.md)).
- **XYZ and Lab are D50** (`services/color.ts`), as documented and as ICC and CSS Color 4 have it,
  crossing to the RGB spaces with the Bradford matrices; a `gray` ink space is added.
- **A document's colour** (`services/colorManagement.ts`): `DocumentColor` (mode, working RGB, CMYK
  and grey profiles, intent, black point compensation), the `ProfileRegistry` of what this window
  has, a `ColorEngine` per document — display, managed conversion, process inks, gamut by
  CIEDE2000 — spot tints, and `ConversionPlan`, the words a conversion is said in before it is
  made. `projectProfiles.ts` keeps a project's profiles as `projectFonts.ts` keeps its fonts.
- **A swatch can be a spot ink** (`Swatch.spot`), and libraries come from `.ase` files
  (`services/ase.ts`).
- **Separations** (`services/separations.ts`): the plate model, plates composited for the screen
  through a profile with spot inks as filters, total ink, coverage against a limit.
- **Gradients** take a converter, so a document's managed conversion mixes them; two stops in one
  ink space mix in it.
- **The render contract carries colour** (`interop/renderContract.ts`): the destination's colour in
  the request, separations as an output, and a statement of every conversion — see
  `creative-interop.md`.

### What import and export added (26.12)

- **The export pipeline grew what a real format needs** (`services/exportPipeline.ts`): a
  descriptor declares its **targets** (artboards or pages, and selected objects as assets), what an
  export with given options will change — **fidelity notes**, said before it runs, one of them able
  to **block** a run that cannot work — and what must be ready first (`prepare`). Options may carry
  a sentence per value (`hintKey`) and show only beside another option's value (`when`). An encoder
  reports real progress or none (`ExportProgressReport`).
- **Exports are background jobs** (`services/exportJobs.ts`): a job holds the document as a value,
  runs one file per target, yields between them, zips several, can be cancelled, downloads itself
  once when asked, and lives in the Core — nothing an environment unmounts ends it.
- **File names** (`services/exportNaming.ts`): a template with `{document}`, `{target}`, `{index}`,
  `{scale}`, `{date}`, made safe for every file system and unique within an export. **Presets**
  (`services/exportPresets.ts`) are project records, shared by everyone in the project.
- **The export dialogue and the jobs tray** (`components/creative/ExportDialog.tsx`,
  `ExportJobsTray.tsx`), one shape for every environment, open on `export.open`; the workbench hands
  the shell what to export (`WorkbenchContribution.exportSource`). Their words are the
  `exportDialog` namespace (`services/exportMessages.ts`), registered by the chunk that draws them.
- **One PDF implementation for the suite** (`services/pdf/`): a writer (objects, Flate streams,
  cross-reference table, content streams operator by operator), a reader (cross-reference tables
  and streams, object streams, rebuilding a damaged file, encryption refused, every standard filter
  but LZW, image codecs passed through), a **PDF/X-4 preflight** that reads a file back as a
  printer's software does, and font embedding — a face's licence bits read, a subset keeping glyph
  ids, a variable face pinned to a static instance (`harfbuzz.ts`'s subsetter gained glyph sets,
  retained ids and axis pinning). Folio's PDF (29.13) is this, with its own profile.
- **PNG by the Core** (`services/png.ts`), written and read, with its colour space said (`sRGB`, or
  an embedded profile) and its resolution; **raster encoding** (`services/rasterEncode.ts`): PNG by
  the Core, JPEG and WebP by the browser, both tagged when Display P3; an **RGB display profile
  writer** (`services/iccWrite.ts`) makes the Display P3 profile from its published primaries.
- **Placed images** (`services/images.ts`): an object points at bytes kept in the project's blob
  storage under their content hash — embedded, or linked to a version of a library asset — and the
  store decodes them once, in sRGB, and says when they arrive.
- **The colour engine converts pixels** (`ColorEngine.srgbInkGrid`): screen sRGB to the document's
  inks as a grid, for an image on a plate and for artwork flattened into a print file.
- **Interpolated sentences resolve through the catalogue** (`tools/terminology.ts`,
  `creativeSentence`): a fidelity or import note is said with its count and values, in the
  reader's language.

### What collaboration added (26.13)

- **Collaboration, as a shape an environment binds to** (`services/collaboration.ts`): a
  `CreativeSyncProvider` opens a creative document's shared state as a Yjs document and says, in a
  `CollaborationStatus`, what carries a change right now — live, connecting, offline with the count
  waiting, this browser only, not signed in, refused; a `CreativePresenceChannel` carries a
  `CreativePresence` (selection capped at 200 ids with its count and bounds, pointer, view);
  `followView` fits one view to another; `hasSeen` asks whether the shared state has seen a stored
  state vector; `memorySyncNetwork` is the in-memory network the tests run two and three clients
  over, reconciling by state vectors as the real transports do. The app provides the real ones over
  what it already runs (`lib/crdt/creativeDocs.ts`): **each creative document is a Yjs subdocument
  of its project's content doc**, loaded only while open, with its own IndexedDB store and cross-tab
  channel, synced by the Liveblocks attachment in the same room and under the same ACL.
- **The envelope records the shared state a save was made from** (`meta.sync`,
  `CreativeSession.recordSync`), so opening a document can tell a stored copy the shared state has
  seen from one holding work it never saw.
- **Comments** (`services/comments.ts`): a creative comment is a thread of the existing comment
  service with the `creative` target type; its anchor (`CommentAnchor.creative`) is on an object —
  fractions of its bounds — or on a point or an area in document space, and `resolveAnchor` says
  where it is now, or that it is detached.
- **Versions** (`services/versions.ts`): the version history takes a `creative` target through
  `registerVersionTarget`; an open document offers a `VersionSource` (capture with a preview and a
  summary, restore as one step); the `VersionPolicy` is the environment's, as the service matrix
  records versioning as specialised.
- **The asset library is kept** (`services/assets.ts`), a project record, and **project records
  are carried by the project's room** (`ProjectRecords`, `RecordShare`): palettes, libraries,
  linked files and presets reach every machine in the project as they change.
- **The Links panel** (`components/creative/CreativePanels.tsx`) keeps one presentation — name and
  status word — and takes a line and actions per row from the environment.
- **Panel bodies contain what they position** (`PanelHost.tsx`): a visually hidden label inside a
  panel no longer lengthens the page.
- The shell's write permission is the **project role** (`useReadOnly`), not "the project exists".

### What film added (30.1)

- **A workspace may have a bottom dock from edge to edge, and its tools under it** (`WorkspacePreset.wideBottom`,
  `toolsBelow`). The rail is not drawn then: the workbench draws the bar (`WorkbenchContribution.renderToolbar`).
- **A panel may fill its place** (`CreativePanel.flush`): no padding and no scrolling of its own, for one that scrolls and
  draws by itself, as a timeline does.
- **A binding may take a reserved letter by saying so** (`overrides` on a mode's shortcut). Without it, registration still
  refuses; for every other environment the letter is what it was.

**Divergence register, 30.1.** Three intentional differences from the shared contract, with their reasons in
[flux.md](flux.md#where-flux-differs-from-the-suite): a picture's place is kept as numbers instead of a matrix, because each
is keyed on its own; a clip's order key is constant, because time and track order it; `I` marks In instead of taking a colour.
