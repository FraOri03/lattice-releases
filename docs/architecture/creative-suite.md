# The Lattice Creative Suite — shared Core and environments

Lattice's professional creative suite is **four specialised environments on one shared
core**, not four applications sharing a login.

| Environment | Domain | Phase | GitHub tracking |
|---|---|---|---|
| **Trace** | Vector & illustration | **26** — released, beta (36.16) | milestone 17 · #206 |
| **Forge** | Image, painting & photographic development | **28** — released 2026-11-14, in part: see [forge.md](forge.md) | milestone 18 · #207 |
| **Folio** | Layout & publishing | **29** — built, released 2026-12-23: see [folio.md](folio.md) | milestone 19 · #208 |
| **Flux** | Video & motion | **30** — built, released 2026-12-25: see [flux.md](flux.md) | milestone 20 · #209 |

All four use the **Creative Core**, integrated in phase 25
(milestone 16,
#205). The planned **phase 27,
Infrastructure & Resources** (milestone 15 · #511), belongs **between Trace and Forge** and supplies
common GPU compute, AI workflow and object-storage infrastructure.
See infrastructure-resources.md.

> **Phase 25 has shipped.** The Core exists: mode registry, creative shell and
> panel system, tool/icon/shortcut/cursor registry, object model, shared
> services, the interoperability contract, the performance foundation and the
> testing foundation. Its decisions are recorded in
> [creative-core.md](creative-core.md), creative-interop.md,
> creative-performance.md and
> creative-testing.md.
>
> Phase 25 shipped **no engine**. Phase 26 built **Trace**, subphase by
> subphase — [trace.md](trace.md) records what each one delivered, measured,
> and left undone. Trace is registered as `implemented` and, since its release
> (36.16, #456), offered in
> every build, production included; its tab is disabled only where the browser
> lacks WebGL2 or the window is narrower than 768 px, and then it says which.
> Forge is `implemented` and, since the owner released it on 2026-11-14, offered in
> every build too — released, not production-ready: the gate's open conditions are
> in [forge.md](forge.md) and `limitations.md`. Folio
> ([folio.md](folio.md)) and Flux ([flux.md](flux.md)) are `implemented` and offered in
> every build on the same terms, since 2026-12-23 and 2026-12-25.

> **Status:** Trace has an engine (26.1 onwards) and is released, as a beta
> ([trace.md § 36.16](trace.md#3616--the-release)). Forge is built in part and released
> (2026-11-14, with the gate's conditions open): of phase 28's subphases, 28.14 is built in part
> (Forge's side of the contract: Folio and Flux do not exist to pair with) ([forge.md](forge.md)). All fifteen subphases of Folio are built, print and PDF included, and it was released on 2026-12-23 ([folio.md](folio.md)). Flux cuts, animates, grades, mixes and exports film (30.1 to 30.16), meets six of the seven production conditions, and was released on 2026-12-25 ([flux.md](flux.md)). Photo mode is a
> set and lighting planner, not an image editor.
>
> There *is* a high-fidelity interactive **UI prototype for Trace**, committed at
> docs/prototypes/trace/. It is genuinely good and worth
> treating as the specification for the creative shell — and it contains 104 no-op handlers,
> no geometry engine, no Bézier maths, no boolean operations and no undo. Read its README
> before reading a screenshot as progress.

**GitHub tracking matches this sequence** (migrated 2026-10-15). The milestones were
renamed in place — numeric IDs, issue associations and history preserved — and the
Forge/Folio/Flux subphases are now 28.x/29.x/30.x. Trace (phase 26, milestone 17) and
its implementation were not touched.

## Why a foundation phase comes first

Left to themselves, four creative environments each invent a panel system, an icon set, a
colour model, a text engine, an export pipeline, an undo model and a snapping engine. The
precedent is already in this repository at one-surface scale: `src/components/Icons.tsx`
holds ~85 flat icon components with no registry, and `src/lib/photo/icons.ts` is a second,
separate icon system built for Photo mode alone.

Phase 25 exists so the same conceptual operation is *literally the same registered thing*
in all four environments — Move/Selection, Hand, Zoom, Eyedropper, Text, Transform, Align,
Color, Assets, History, Comments and Export share one id, one icon, one word, one shortcut
and one interaction model, and every intentional difference is recorded in a divergence
register with its reason.

The Trace prototype supplied the decisive evidence while this document was being written.
It exists in two iterations, by the same author, weeks apart. The first states in its sync
notes that it *"reused Icons.tsx path data for shared Creative actions"*, and it does — its
Selection tool carries `IcCursor` verbatim. The second redrew it:

```
v1  m3 3 7.1 17 2.5-7.4L20 10.1z                ← IcCursor, src/components/Icons.tsx
v2  M6 3l13 10-5.5.8L16 20l-2.6 1-2.7-6L6.8 19z ← redrawn, silently
```

One environment, one author, two iterations, and the shared icon was already gone. Nobody
did anything wrong — there was no registry to reuse, only a convention to remember. Across
four environments and several years, a convention loses. **Reuse has to be mechanical, not
cultural.**

Phase 25 made it mechanical. There is one icon registry (`lib/creative/tools/icons.tsx`),
creative code asks it by id, and a test fails the build on a raw inline `<svg>` in a
creative module. The environment icons are registered in the one module allowed to name an
environment, and every other creative module resolves them through the registry.

## Phase dependency graph

```text
Phase 25 — Creative Core (integrated)
                  |
Phase 26 — Trace (released, 36.16)
                  |
Phase 27 — Infrastructure & Resources (planned)
                  |
             +----+----------------+
             |                     |
Phase 28 — Forge           Common compute/storage
             |                     |
Phase 29 — Folio                 assets
             |                     |
Phase 30 — Flux <------------------+
```

This is a **logical dependency sequence**, not a claim that Flux can only begin
after every Folio feature ships. Phase 27 establishes the shared runtime and
storage contracts before Forge begins provider-specific work. Folio's layout
engine can be developed independently of GPU execution. Flux reuses the
compute, workflow and storage foundation.

Commercial entitlements and subscription billing are **removed from the
forward roadmap**. Internal usage meters, provider credentials, job limits,
consent and operational spend controls remain in scope.

## Cross-phase subphase dependencies

**Identifier note:** Forge, Folio and Flux subphases below use the current numbering
(28.x, 29.x, 30.x), which matches their GitHub issue titles. Trace stays 26.x and the
Creative Core 25.x.

The dependencies that actually constrain scheduling run *between* phases, not just within
them.

```
25.5 Text engine
   ├──▶ 26.8  Trace typography
   ├──▶ 29.4  Folio typography      (and 29.5 flow, 29.6 styles)
   └──▶ 30.10 Flux titles

25.5 Colour service
   ├──▶ 26.11 Trace colour management  ┐ one implementation,
   ├──▶ 28.10 Forge colour management  ┘ two consumers
   └──▶ 29.12 Folio prepress

25.5 Export pipeline
   ├──▶ 26.12 Trace export  ┐
   ├──▶ 28.13 Forge export  ├─ one PDF writer, different profiles
   ├──▶ 29.13 Folio PDF/X   ┘
   └──▶ 30.15 Flux encoding   (own encoders, shared pipeline shape)

25.5 Snapping engine
   ├──▶ 26.10 Trace guides        (vector candidate providers)
   ├──▶ 29.7  Folio grids/guides  (layout candidate providers)
   └──▶ 30.3  Flux timeline       (time-domain candidate providers)

25.6 Interoperability contract
   ├──▶ 26.13 Trace links & graph
   ├──▶ 28.14 Forge cross-mode
   ├──▶ 29.9  Folio live Trace/Forge content
   └──▶ 30.11–30.13 Flux integrations

23.x Vector geometry core
   ├──▶ 28.4  Forge vector masks
   ├──▶ 28.11 Forge shape layers
   ├──▶ 29.3  Folio shaped frames
   └──▶ 30.8  Flux effect masks

26.3 Bezier interaction model
   └──▶ 30.6  Flux keyframe curve editor
```

Within each environment the order is engine → authoring → production. The numeric
subphase references below are historical tracker IDs:

```
22 Creative Core
      ↓
26.1 Trace engine
      ↓
26.2–26.10 core authoring
      ↓
26.11–26.14 production
```

The same shape holds for 28.1 → 28.2–28.12 → 28.13–28.15, for 29.1 → 29.2–29.11 →
29.12–29.15, and for 30.1 → 30.2–30.13 → 30.14–30.16.

## Issue hierarchy

```
Milestone (the phase)
     ↓
Epic issue (the environment)
     ↓
Subphase issue (26.3 Pen & Bezier editing)
     ↓
Implementation issues (spun out when the subphase is picked up)
```

Subphase issues carry the full contract — objective, scope, dependencies, technical
considerations, UX requirements, acceptance criteria, testing requirements and explicit
out-of-scope items. Implementation issues are created from the checklists inside them when
the subphase starts, so the tracker is not front-loaded with hundreds of issues nobody can
act on yet.

Issues are deliberately specific. "Implement a professional Pen Tool" is not an issue;
"the pen's current state (will-close, will-continue, will-add-anchor, will-convert) is
shown in the cursor before the click" is.

## The maturity ladder

Every subphase distinguishes three states, and carries a `stage:` label accordingly:

| State | Meaning |
|---|---|
| **Mocked UI** (`stage: prototype`) | It looks like the feature. Nothing is behind it. |
| **Functional** (`stage: alpha` / `beta`) | It works and persists, but has not met its performance, accessibility, i18n or compatibility bar. |
| **Production** (`stage: stable`) | It has passed the phase's hardening subphase (26.14 / 28.15 / 29.15 / 30.16). |

A feature that renders but does not persist is not functional. One that is functional but
misses its performance budget is not production. This ladder exists because the most
likely failure mode for a creative suite is four impressive-looking editors with no engines
underneath.

## What is shared, and what is deliberately not

**Shared across all four** — one implementation, no per-mode fork:

colour · swatches · gradients · typography and the text engine · fonts · assets · links ·
clipboard · comments · collaboration · history · autosave and recovery · the mode registry ·
the panel and workspace system · the tool, icon, cursor and shortcut registry · the object
model primitives (identity, hierarchy, transforms, bounds, metadata, visibility, locking,
references)

**Specialised** — shared interface, per-mode implementation, with the reason recorded:

| Service | Why |
|---|---|
| **Export** | A vector PDF, a flattened PNG, a PDF/X print file and an H.264 encode share a dialogue and a pipeline shape, and nothing else. |
| **Snapping** | Bezier anchors, pixel grid, baseline grid and timeline frames are four different candidate problems on one engine. |
| **Rulers / guides** | Spatial in Trace, Forge and Folio; Flux's ruler is time. Same model, different unit. |
| **Versioning granularity** | A vector snapshot and a 4K composite snapshot have different cost profiles. Same API, different policy. |

Flux gets the widest latitude: a time-based document genuinely differs from a static one,
and it must not be forced into a spatial-only object model or static-document undo
assumptions. Where the Core cannot express time-varying properties, that is a gap to fix in
25.4 — not a licence to fork the Core.

## What makes this Lattice rather than four clones

Illustrator, Photoshop, InDesign and Premiere are capability references. They are not the
plan. What the four environments have that those products do not is the environment they
share:

- **one project model** — a creative document is a project entity like any other, in
  recents, search, the tab strip, the command palette and the graph
- **one asset system** — one library, one identity per asset, across all four
- **one collaboration model** — the existing Liveblocks + Yjs stack, project roles and
  server-enforced ACL, unchanged
- **one history and version philosophy** — the existing `VersionHistoryService` and
  `AutoSnapshot`
- **shared design primitives** — one transform model, one object identity, one hierarchy
- **shared typography and colour** — one text engine for Trace, Folio and Flux; one colour
  implementation for Trace, Forge and Folio
- **linked creative assets** — placement is a link; flattening is an explicit, recorded
  choice
- **cross-mode editing** — edit the original in its own environment, see it update
  everywhere it is placed, with no manual re-import
- **Graph awareness** — creative documents and their links are explained nodes and edges in
  the existing project graph
- **local-first** — it works on your machine, and the cloud mirrors it

Switching between Trace, Forge, Folio and Flux is switching persona inside one
application: the shell, the project, the assets, the collaborators and the realtime
connection all survive the switch. See #98
for the switching contract.

## Open decisions requiring human approval

Five of the seven were settled by phase 25 and are recorded, with their rejected
alternatives, in [creative-core.md](creative-core.md) §12. In short:

1. **~~`ViewMode` shape~~ — settled.** One `creative` value plus a `c=<mode id>`
   discriminator, not four values. Four would put every environment's name inside a union
   that hundreds of exhaustive switches read, which makes "an environment can be added
   without touching the Core" false by construction.
2. **~~Text engine~~ — settled.** A new shared engine, unrelated to the Tiptap document
   editor, layered over a pluggable shaper whose production implementation is HarfBuzz via
   WebAssembly. Phase 25 ships the layout half against that interface with a metrics shaper
   behind it, so the swap is one implementation rather than a rewrite.
3. **~~Colour representation~~ — settled.** Float, linear-capable and colour-managed from
   the start. CMYK conversion throws rather than approximating, because the naive formula
   is a guess that looks like a conversion.
4. **~~Rendering baseline~~ — settled.** WebGL2 floor, WebGPU upgrade, and an honest
   unavailable state when neither is present — never a silent fallback to a renderer that
   cannot meet the budget. See creative-performance.md.
5. **~~Testing infrastructure~~ — settled.** **No CI prerequisite.** Every harness runs
   under the existing vitest + jsdom stack, and visual regression takes the
   software-rasteriser path rather than the headless-browser one. The gap that leaves — GPU
   output is not visually regression-tested — is recorded in
   creative-testing.md and belongs to 26.1, the first subphase with
   a GPU renderer to compare.
6. **~~Toolbar form~~ — settled.** The creative cluster **replaces** the section cluster
   rather than joining it: inside a creative environment, Board, Graph, Document, Sheet,
   Presentation, Code, Photo and Split are not on screen. The Trace prototype answers this
   better than the "fourth cluster" originally proposed in
   #98, and it closes the top bar's
   measurement problem instead of managing it — twelve segmented buttons never exist. What
   this opens instead: **how do you get back?** See #98.
7. **Answered: Flux is in** (30.1 began it, on the owner's word and frames). What was asked: (#98) — the Trace
   prototype's switcher offers three environments, Trace · Forge · Folio, and contains no
   reference to Flux at all. Phase 30 and epic
   #209 assume four. Either the prototype
   predates the fourth or Flux was reconsidered. This is the only open question here that
   changes the shape of the roadmap rather than the shape of a screen.

## Issue index

**Phase 25 — Creative suite foundation** (#205)
· #137 25.1 architecture & mode registry
· #138 25.2 creative shell & panels
· #139 25.3 tools, icons, shortcuts
· #140 25.4 object model
· #141 25.5 shared services
· #142 25.6 interoperability contract
· #143 25.7 performance foundation
· #144 25.8 testing foundation
· #211 25.9 work modes (Edit/Review/Present)
· #212 25.10 document status bar

**Architecture** · [creative-core.md](creative-core.md) (25.1, 25.4, 25.5, 25.9, 25.10) ·
creative-interop.md (25.6) ·
creative-performance.md (25.7) ·
creative-testing.md (25.8)

**Prototype** · docs/prototypes/trace/ — the Trace UI
prototype, what is real in it, what is simulated, and what is empty.

**Phase 26 — Trace** (#206) ·
#145–#158
(26.1 engine · 26.2 selection · 26.3 pen & Bezier · 26.4 shapes & booleans · 26.5 fill &
stroke · 26.6 appearance · 26.7 layers & masks · 26.8 typography · 26.9 symbols ·
26.10 artboards · 26.11 colour · 26.12 import/export · 26.13 collaboration ·
26.14 production)

**Phase 28 — Forge** (milestone 18) (#207) ·
#159–#173
(28.1 raster engine · 28.2 selection · 28.3 layers · 28.4 masks · 28.5 brush engine ·
28.6 painting · 28.7 retouching · 28.8 adjustments · 28.9 filters · 28.10 colour ·
28.11 type/vector · 28.12 RAW · 28.13 import/export · 28.14 cross-mode · 28.15 production)

**Phase 29 — Folio** (milestone 19) (#208) ·
#174–#188
(29.1 page engine · 29.2 pages & masters · 29.3 frames · 29.4 typography · 29.5 flow ·
29.6 styles · 29.7 grids · 29.8 linked images · 29.9 live Trace/Forge · 29.10 tables ·
29.11 long documents · 29.12 prepress · 29.13 PDF/X · 29.14 collaboration ·
29.15 production)

**Phase 30 — Flux** (milestone 20) (#209) ·
#189–#204
(30.1 media & time · 30.2 playback · 30.3 timeline · 30.4 tracks & clips · 30.5 editing ·
30.6 keyframes · 30.7 transform · 30.8 effects · 30.9 audio · 30.10 titles ·
30.11 Trace · 30.12 Forge · 30.13 assets/Folio · 30.14 proxies & cache · 30.15 encoding ·
30.16 production)

**Phase 27 — Infrastructure & Resources** (#511, milestone 15) ·
infrastructure-resources.md ·
workstreams #512–#516 and #582
(27.1 audit · 27.2 compute & workflows · 27.3 storage & model registry ·
27.4 caching, lifecycle & resources · 27.5 hardening · 27.6 final debug pass),
each a subphase epic with subtasks numbered 27.N.M
(#552–#588, plus #331 as 27.5.2)

The infrastructure phase between Trace and Forge. The superseded billing issues
#103–#106 are closed as not planned and are no longer
attached to milestone 15; they are **not** the scope of this phase.

**Toolbar entry** · #98 (20.2) — the
four-mode switcher and the switching contract.
