# Trace — the vector environment

Phase 26 (milestone 17, epic
#206). Trace is built on the Creative Core
([creative-core.md](creative-core.md)) and held to its performance and testing documents
(creative-performance.md, creative-testing.md).

This document is written a subphase at a time. Each section says what that subphase built,
what it decided and why, what was measured, and — as plainly — what it did not do.

Code: `src/lib/creative/modes/trace/` (engine, model, renderer, tools) and
`src/components/creative/trace/` (the workbench). The first is allowed to name Trace; the
Core is not, and `coreIsGeneric.test.ts` holds it to that.

---

## Where Trace is on the maturity ladder

| Subphase | Stage | In one line |
|---|---|---|
| 26.1 Engine | alpha | Renders, persists, syncs and hit-tests at the 25.7 target; full re-render slower than a frame. |
| 26.2 Selection, transform, precision | beta | Every selection mode and transform by pointer, number and keyboard; exact units; no drift over 1,000 operations. Not yet walked with a screen reader. |
| 26.3 Pen and Bézier editing | beta | Pen, Curvature Pen, Pencil, Scissors, Knife, node and handle editing, join/average/close, snapping to anchors, intersections and tangents — by pointer and keyboard, one step per action. (26.4 finished the Knife on compound paths.) |
| 26.4 Shapes, booleans, compound paths | beta | Live parametric shapes; the Pathfinder on curves, correct on a hostile corpus and stable over ten re-applications; compound paths under both fill rules; non-destructive compound shapes; offset and outline stroke; the Shape Builder. |
| 26.5 Fill, stroke, gradients | beta | Solid, gradient (linear, radial, conic, freeform) and pattern paint; inside/outside strokes exact on open paths and corners; dashes aligned to corners; variable width; any number of fills and strokes; the sixteen W3C blend modes with isolation and knockout, GPU equal to the reference inside every shape; the shared Colors and Swatches panels on a live project palette; the Gradient tool and the shared Eyedropper. |
| 26.6 Appearance stack, live effects | beta | Thirteen live effects on objects, items and groups, re-editable and previewed with a true cancel; bounds, culling and hit testing follow them; graphic styles in the document and on a project shelf; Expand Appearance equivalent to the live render; raster effects at the document's recorded resolution for export and placements. |
| 26.7 Layers, groups, clipping and masks | beta | Layers and sublayers with template and print options, groups, isolation mode, clipping and opacity masks as render-graph features (nested compositions tested, GPU equal to the reference), lock and visibility honoured identically by every service, concurrent reorder converging, and the shared Layers panel — virtualised, searchable, operable and announced by keyboard. Not yet walked with a screen reader. |
| 26.8 Typography | beta | Point, area and path type on the shared engine, shaped by HarfBuzz; character and paragraph control, OpenType features verified against fonts that have them, the suite's style model, Create Outlines identical to the render, missing fonts said and resolvable, project fonts, glyphs, subsetting for export; editing on the canvas through a real text field; concurrent typing converges. Not yet walked with a screen reader. |
| 26.9 Symbols | beta | Definitions drawn by every instance, live within a document and, for project symbols, across documents and windows; overrides kept sparsely per object and property, with a defined rule when the definition changes too and a reset for each; nested symbols with the cycle refused and named; a definition edited with every tool in a session that says how many instances in how many documents Done will change; break link as one step; Find Usages across the project over the 25.6 dependency graph, and drawings and symbols in the project graph; propagation to 50,000 drawn paths within the 25.7 budgets. No symbol sprayer. Not yet walked with a screen reader. |
| 26.10 Artboards, guides, snapping | beta | Multiple artboards with bleed, slug, presets and an export order, drawn, moved (with or without their artwork), resized and fitted with the Artboard tool; rulers counting from the artboard or the document; guides from the rulers, by number and from the selection, per artboard or across the document, coloured and locked; square and isometric grids and the pixel grid; smart guides in words and numbers; align and distribute to the selection, a key object or the artboard; every snap a provider on the shared engine, gathered through the spatial index within budget at 50,000 paths, with a tolerance in screen pixels and Ctrl to suspend it. No perspective grid. Not yet walked with a screen reader. |
| 26.11 Colour management, print | beta | ICC version 2 and 4 profiles read and applied under the four rendering intents with black point compensation; RGB, CMYK and greyscale documents, their profiles added to the project; every conversion counted and shown before it is made — convert or assign, one step; spot inks kept as inks through the document, its conversions, its separations and its placement; overprint; overprint and separations preview with ink coverage; an out-of-gamut warning and soft proofing on the GPU; placement says every conversion it made; one implementation for the suite, held by a cross-mode test. No named colour library ships (licensing); no trapping engine (a decision). Not yet walked with a screen reader. |
| 26.12 Import and export | beta | PDF for screen and print — PDF/X-4 that passes a preflight, separations, overprint, native transparency, masks and knockouts, flattening ink by ink; SVG with its stance on what it cannot say; PNG, JPEG and WebP at a stated resolution in sRGB or Display P3, large ones in seamless tiles; text as outlines, live or subset with its licensing said; placed images, embedded or linked; SVG, PDF and Illustrator files (with PDF content) imported with a fidelity report; the shared dialogue with presets, file names and background jobs; the fidelity table held to its documentation by a test. No EPS. Not yet walked with a screen reader. |
| 26.13 Collaboration, linked assets, graph | beta | Co-editing on the project's room — a subdocument per drawing, loaded only while open — converging on hostile concurrent edits; undo that takes back only one's own; offline edits reconciled with nothing lost; presence, selection awareness and following at 50,000 paths; comments on objects, points and areas that follow their object or are said detached; versions with previews on the shared history under a size-aware policy, restored as one step for everyone; linked files and symbols with status, update, relink and embed in the shared presentation; the project's libraries shared live; drawings and their links explained in the graph; no permission code of Trace's own. Not exercised against a live Liveblocks backend. Not yet walked with a screen reader. |
| 26.14 Performance, QA, hardening | beta | The engine meets its 25.7 budgets at 50,000 paths in a browser — an edit, a drag and a shape drawn cost what they touched, a slow whole view is drawn a slice per frame, coming back to Trace keeps the drawing — but for opening one; the eight 25.8 harnesses run against it; 310 open/close/switch cycles leave nothing behind; six failure paths each have a tested behaviour, memory pressure among them; every control named in both languages. Not `stage: stable`: the open budget and the screen-reader walk are not met. |
| 26.15 Canvas zoom, panels | beta | Ctrl + wheel and the zoom keys zoom the drawing, never the interface; panels dragged, docked, grouped and floated where the preview says, sized from separators by pointer and keyboard, collapsed to icons, kept by the workspace. Not yet walked with a screen reader. |
| 26.16 Color picker | beta | Color Picker Pro as the Core's picker: every model editable and kept in its own space, CMYK through the document's profile, contrast, gamut and print checks, the project's nearest swatches by CIEDE2000, the CIE 1931 diagram and the spectral responses; one step on OK; a color card in Trace. No named-system look-alikes (licensing). Not yet walked with a screen reader. |
| 26.17 Construction | beta | The Core service and panel that recognise an artwork's construction: axes, diagonals, circles and arcs, ellipses, tangents, key points, symmetry, the x unit and proportions drawn as a board of live shapes, each operation one step. Brought from the Logo Construction plugin; what it geometrized with is replaced by 26.21. The analysis runs on the main thread. Not yet walked with a screen reader. |
| 26.18 Tool families, fill and stroke | beta | Twenty-five tool buttons become fifteen: a family shows the tool last used and opens on a long press, a right click or →; fill and stroke at the rail's foot, a double click away from the color picker. Not yet walked with a screen reader. |
| 26.19 Docks of columns | beta | Side docks of several columns, each open or as icons and sized on its own; a blue strip shows where a dragged panel would open a new column, drawn from the answer the drop applies; a layout saved before reads as one column. Not yet walked with a screen reader. |
| 26.20 Context menus | beta | A right click is the app's: the drawing's menu with its keys and Review's reasons, a ruler's units, a panel's menu, the workspace menu; editable text and links keep the browser's. No Cut, Copy and Paste of objects yet. Not yet walked with a screen reader. |
| 26.21 The geometrizer | beta | Lattice's own engine: any outline read as points and rebuilt from the fewest lines and arcs, made exactly tangent, symmetric and on the steps of a grid within a stated distance; a guided review in which a part is freed or given a radius or an angle; the same engine for agents over MCP. Not yet tried on a collection of real logos. |

"Alpha" is the ladder's *functional* rung: it works and persists, and has not yet met every
performance, accessibility, i18n and compatibility bar that 26.14 holds it to.

**Since 36.16 (2026-10-19) Trace is offered in production builds**, at these stages: the release
deferred the checks that keep it from `stable` rather than meeting them — see
[36.16 — the release](#3616--the-release).

---

## 26.1 — the vector engine

### One curve primitive

Every path is a chain of **cubic Béziers**. A straight segment is a cubic with retracted
handles; a quadratic from a font is raised to a cubic on the way in. Flattening, stroking,
hit testing and (from 26.4) booleans each have one case to get right instead of four.

A subpath stores its **anchors with relative handles**, flat — six numbers per anchor
(`x, y, inX, inY, outX, outY`) and one character per anchor for its kind (`c` corner,
`s` smooth, `m` mirrored). Relative handles make the everyday edit one field instead of
three and let two collaborators' edits compose. Flat numbers are a quarter of the size of an
object per anchor, which is the difference at 50,000 paths. The anchor kind is **stored**,
because it is the author's intent and cannot be recovered from where the handles happen to
be.

### Exact where it is cheap to be exact

- **Roots** of the quadratics and cubics everything reduces to are solved with the forms that
  survive a vanishing leading coefficient and catastrophic cancellation, then polished.
- **Bounds** are tight — the curve's box, not its control points' — and measured *after*
  the transform, which is what keeps a rotated circle's box a circle's box.
- **Inside/outside** is computed on the curves, split into y-monotone pieces, with the
  half-open crossing rule. A ray through a vertex counts once and a tangency not at all,
  which is the case that makes a fill leak through a pixel-wide gap at the top of a circle.
  Both fill rules; an open subpath fills as if closed by a straight line.
- **Flattening** uses Wang's formula: a *bound*, not an estimate, and deterministic. The
  tolerance is a quarter of a device pixel at the current zoom, bucketed to powers of two
  so a zoom re-uses tessellation until it matters.

### Stroking as a union of triangles

A stroke is tessellated into triangles whose **union** is the stroked area; the renderer
marks the union in the stencil buffer and covers it once. Joins, caps and overlapping
curves need no clean-up, and a translucent stroke paints each pixel once. The author's join
applies **at anchors**; inside a curve, where the flattener adds vertices but there is no
corner, the join reproduces the smooth offset. Caps (butt, round, square), joins (miter,
round, bevel), the miter limit, dash arrays with offsets, zero-length dashes as dots, and
the SVG rules for odd and invalid dash arrays are all tested against the triangles
themselves — which are also what the hit test reads, so "on the stroke" means "painted".

### The document

A Trace document is a Core tree whose objects carry `trace.layer`, `trace.group` or
`trace.path` payloads, plus artboards and settings. The appearance is a **stack** from the
start — a fill under a stroke is its two-item form — so later subphases add to it rather
than change what it means. Unions grow (gradients, effects, text, symbols) without a schema
bump; changing a field's meaning goes through the Core's per-object migrations.

Every change is a **patch** with an inverse computed against the state before it
(`model/patch.ts`). The generic 25.8 undo property holds over 240 generated operations.

Loading is **strict about shape and generous about content**: malformed geometry, a `NaN` in
a transform, an appearance with no items — refused, naming the object. Unknown fields and
unknown object types — kept, and written back. A damaged hierarchy (an orphan, a non-layer
at the top, a cycle) is **repaired and reported**, with the same deterministic rule the
CRDT projection uses. Objects are saved in paint order, so save → load → save is
byte-stable.

### Sync: the grouping of fields is the merge policy

`model/crdt.ts`. Each object is a `Y.Map` of a few independent keys, and which fields share
a key decides what two concurrent edits do:

| Key | Holds | Two people at once |
|---|---|---|
| `p`, `o` | parent, order | last writer wins per field |
| `t` | transform | last writer wins, atomically |
| `n`, `f`, `m` | name, flags, metadata | independent |
| `d` | appearance, fill rule, layer properties | last writer wins |
| `g` | geometry, as a `Y.Array` of one-key registers, one per subpath | different subpaths merge; the same subpath resolves to one author's whole subpath |

So a move and a recolour of one path both survive, and so do edits to different subpaths of
a compound path. Two people editing **the same subpath** get one person's subpath, complete
and well-formed — never an interleaving, which would be a curve neither drew. A register per
*anchor* was rejected: at 50,000 paths it is on the order of a million CRDT items for a merge
that is rare and usually wrong anyway.

Concurrency can produce states no single client would — a child inserted into a group
another client deleted, two groups each moved into the other. The Yjs state is not rewritten
to fix them; the **projection** repairs them by a rule every client applies identically: an
orphan is shown in the first layer, a cycle is broken at its smallest id, and the raw parent
is remembered so an undo that re-inserts the group puts the child back. Local edits settle
through the same projection, which is what the convergence tests found was missing.

### The scene index

Everything derived — world transforms, effective flags, paint order, geometric and rendered
bounds, a spatial grid — is computed per revision and **reused by identity**: an unchanged
object keeps its entry, so an edit re-measures what it touched. The grid is handed from one
revision to the next and updated with the difference.

### Rendering

`render/gl/glRenderer.ts`, WebGL2 per the 25.7 baseline.

- **Stencil, then cover.** Fill fans count winding in the stencil (increment/decrement for
  nonzero, invert for even-odd); stroke triangles mark a union; one quad covers and resets.
  No path is ever triangulated.
- **Multisampled** colour *and* stencil, so the stencil test runs per sample.
- **Batching by object.** A path's fill and stroke alternate stencil rules, so batching by
  operation never batches. Consecutive objects whose device boxes do not overlap form a
  batch, drawn phase by phase — every object's first item, then every second — which keeps
  each object's paint order and freely reorders across objects that cannot cover each other.
- **The cached view.** The scene renders into a texture with a quarter-window margin. A pan
  inside the margin is one textured quad; a zoom or rotation re-renders, and when the last
  full render was slower than a frame the cached view is shown warped and marked stale until
  the gesture rests.
- **Positions relative to the eye, in two floats.** Every vertex carries its position as a
  float and a float remainder; the shader subtracts the view origin, split the same way,
  before adding them. A point at x = 12,000 is exact at 6400%.
- **Compositing in the document's blending space.** Trace composites premultiplied colour in
  display (sRGB-encoded) space, the transparency model of PDF and SVG, which is where vector
  artwork goes. The Core keeps colour float and linear-capable; *where* to blend is a
  renderer's decision, and Forge may make it differently. An object with more than one
  painting item and an opacity below one is composed in its own layer and faded whole, as
  those models require.
- **Context loss** drops every GPU object; restoration rebuilds them from the document. No
  document state lives on the GPU.

Outline view draws flattened outlines as hairlines. Bitmap preview (called Pixel preview until 36.23) renders the visible part of
the document at one unit per pixel, aligned to the pixel grid, and shows it scaled with
nearest-neighbour sampling.

### What the Core gained

26.1 is the first engine at scale, and it found three defects the stubs could not:

1. **Tree construction was quadratic.** `insert` copies the object map, so opening or pasting
   fifty thousand objects copied the document fifty thousand times. The Core now has
   `insertMany`, `removeMany` and `treeFromObjects`, validated once per batch.
2. **The child index was rebuilt on every edit.** It held objects, so moving one object
   invalidated every sibling list. It now holds the tree's *shape* — sibling ids — and an
   edit that changes no parent and no order (`updateObjects`) keeps it.
3. **Order keys grew a character every few appends.** `orderBetween(a, null)` halved the
   remaining space on every append; a layer of 50,000 paths carried keys nine thousand
   characters long. It now steps one digit, and `orderKeysAfter` lays out a bulk insertion
   in the digits its count needs.

And a fourth, not about scale: the creative shell store validated saved panel layouts **at
boot**, before any panel was registered, so every reload opened an empty dock. Layouts are
now read back when the shell first asks for them.

Two seams were added, both generic: **the workbench** (`shell/workbench.ts`) — an
environment with its own surface gets the canvas area and fills the panels, the status bar
and the command answers through a bridge — and **catalogue extensions**
(`extendCreativeCatalogue`), so an environment's words load with its chunk. The shared
viewport gained **view rotation**, about the centre of the surface, identical to what it
was at a rotation of zero.

### Measured

On the development laptop, in Chromium (the Claude desktop app's browser pane, Windows 11,
device pixel ratio 1.75), with `window.__trace.measure()` — each frame timed to `gl.finish()`,
so the GPU is included:

| Scene | What | p50 | p95 |
|---|---|---|---|
| 2,000 paths | full render | 13.9 ms | 108 ms (first frame builds meshes) |
| 50,000 paths, fit to window (≈ 20,000 draw operations visible) | full render | 165 ms | 494 ms |
| 50,000 paths | pan (cached view) | 0.0 ms | 0.2 ms |
| 50,000 paths | zoom (cached view warped, then refined) | 0.0 ms | 0.2 ms |

**Opening** the 50,000-path document took 3.4 s from `open()` to the first frame on a cold
page load, against the 2,000 ms document-open budget, with the context bar saying so while it
happens. Measured separately on a warm page: reading the payload from IndexedDB 0.74 s,
validating and building the tree 0.18 s, the scene index 0.29 s; the remainder is the rest of
the application booting in the same tab and the first tessellation of what is visible. It is
over budget, and the largest single part is the storage read, not the engine.

What these numbers say: **pan and zoom meet the 16 ms budget** at the target, because the
view is cached; **a full re-render does not**, and a zoom at the target is followed by a
visible refinement. Batching took the 2,000-path full render from 53 ms to 14 ms; at 50,000
the benchmark scene is deliberately dense and its shapes overlap their neighbours, which
keeps batches small. Merging the stencil geometry of a batch into one draw, and spreading a
refinement over frames, are what 26.14 is for.

**GPU parity.** `window.__trace.parity()` renders the view on the GPU and through the
software rasteriser the visual-regression fixtures use, and compares. On a 400 × 400 crop at
667%: 92% of pixels identical, 6.5% within one 8-bit step (rounding), under 1% differing by
more than 16 — antialiased edges, where the GPU's multisample pattern is not the rasteriser's
4 × 4 grid. The renderer and the reference agree on everything a fixture can assert.

### Not done in 26.1

- The full-render budget at the target, and the document-open budget, above.
- **GPU visual regression is not automated.** The parity check needs a real GPU and runs by
  hand in a development build; `creative-testing.md` records why the suite has no headless
  browser.
- **Trace is not offered in production builds yet.** It is registered and loadable, and its
  tab is enabled in development builds only, until authoring lands. (Since 2026-10-17 also
  in Vercel preview deployments, so the owner can try it on a real deploy; production stays
  closed until the release, 36.16, #456.) 36.16 released it on 2026-10-19.
- Tools, editing, effects and text are the other subphases' — #145 lists them as out of
  scope for the engine.

---

## 26.2 — selection, transform and precision

Code: `model/selection.ts` (the selection), `editor/select.ts` (what a click, a
marquee or a menu selects), `editor/transform.ts` (frames and transforms),
`editor/gestures.ts` (the pointer), `editor/keyboard.ts` (the canvas keys),
`editor/snap.ts`, `render/bounds.ts`; the workbench's `TraceTransform.tsx`.

### A selection is a value with a level

A selection holds whole **objects**, **parts** of paths — anchors and
segments, per path — and a **scope**, the group the person has entered. Both
lists can be non-empty at once: a rectangle selected whole and two anchors of
another path is a mixed selection, and every transform accepts it. Sub-object
selection is modelled here, with the transforms that already move it, so 26.3
adds node-editing tools rather than a second selection.

What is selected is never carried by colour alone. The level is a word in the
context bar (Object, Group, 3 points, Mixed), a sentence in a live region when
it changes ("Group Logo selected. Inside group Header"), and a shape on the
canvas: a solid frame with square handles for an object, a dashed frame for a
group, hollow squares on every anchor of a path being edited with the selected
ones filled, long dashes and the name around an entered group.

A selection survives what it can. Every history entry remembers the selection
before and after it, so undoing a move leaves the moved thing selected and
undoing a delete selects what came back. Reopening a drawing restores what was
selected when it was last open. Both are restored through `normalizeSelection`:
an object that is gone is dropped, an anchor index past the end of an edited
path is dropped, an entered group that was deleted is left. A selection of more
than 2,000 things is not written for the next session — selecting all of a
50,000-path drawing is reasonable, writing it to storage on every change is not.

### What a click selects

A click lands on a path and selects at the scope's level: the outermost object
under the layer at the top, the entered group's child inside one. Double-click
enters a group, Escape leaves it, and a click outside the entered group leaves
it too, because a click that is silently ignored is the one people report as
broken. Locked objects cannot be picked on the canvas (that is what locking is
for) and stay selectable from the Layers panel.

| Gesture | Selection | Transform |
|---|---|---|
| click | the object under the pointer | — |
| shift+click / alt+click | add or remove it | — |
| mod+click | the next object *behind*, cycling down the stack | — |
| drag on empty canvas | marquee — shift adds, alt subtracts, shift+alt intersects | — |
| drag an object | — | move; shift constrains to 45°; alt moves a copy |
| drag a handle | — | scale from the opposite side; shift keeps proportions; alt scales about the reference point |
| mod+drag a side handle | — | shear |
| drag just outside a corner | — | rotate about the reference point; shift steps by 15° |
| drag the reference point (Transform tool) | — | move the pivot |

The marquee and the Lasso select what they **touch**, measured on the flattened
curves: a region that clips a corner selects the shape, and one dragged
entirely inside a filled shape selects it; an unfilled line is selected only by
crossing it. Direct Selection (`A`) selects anchors and segments — a click on
an anchor, a segment, or a path's body (all of its anchors), a marquee for
anchors — and reaches inside groups without entering them. The Lasso (`Q`)
selects objects, or anchors with the modifier key held.

The Select menu, in the context bar and on right-click, has every structured
selection: all (at the scope's level), none, inverse, all in the active layer,
next object above or below (`alt+↑`, `alt+↓`), leave the group, and **select
same** fill, stroke, stroke weight, fill and stroke, opacity, blend mode or
whole appearance. Select-same compares paths, including those inside groups,
so it can produce a selection at more than one level; that is what "everything
red" means. The *effect* predicate the issue lists arrives with effects in
26.6 — until an object can carry one, "same effect" would select everything.

The bracket keys other editors use for above and below were rejected: on an
Italian keyboard `[` is typed with AltGr, which reports as ctrl+alt, so
`mod+alt+[` would fire on typing a bracket.

### Compose, never bake

Every transform is a matrix composed onto the object's transform; geometry is
not rewritten. A drag computes its matrix from where the gesture **started** on
every frame and commits once on release — one undo step, one rounding. The
exception is a part selection: moving anchors *is* an edit of the geometry, and
it too is computed from the gesture's start.

The **frame** is what every transform is described against: the unit square
mapped onto the selection's box. One object's frame is its own box carried by
its own transform, so a rotated rectangle keeps a rotated frame and its width
is still its width; several things share the axis-aligned box around them.
Handles, the reference point and every pivot are frame points, so "scale from
the opposite corner", "rotate about the reference point" and "scale this width
to 50 mm" are one formula. An axis with no extent — a horizontal line has no
height — offers no handle along it rather than a scale that divides by zero.

**Transform again** (`mod+d`) repeats the last transform on the current
selection about the same place on *its* frame; after a duplicating move it
duplicates again, which is step-and-repeat. **Repeat sequence** (`mod+alt+d`)
repeats every transform since the selection last changed, in order, as one
step. A selection is a sequence's owner: selecting something else starts a new
one.

The Transform tool's double-click resets rotation, scale and shear and keeps
each object centred where it was. That differs from the shared tool's "reset
to the identity" and is registered as a divergence (`install.ts`) with its
reason: a vector object's transform carries its placement, and the identity
would move it to the document's origin.

**Measured drift**, in `transform.test.ts`: a thousand 0.36° rotations by
transform-again return the transform to the identity within 10⁻⁹; a thousand
moves out and back leave the position within 10⁻⁹; five hundred 1% scale steps
and their inverses keep a width to 10⁻⁸; fifty random affine transforms each
followed by its inverse restore every transform within 10⁻⁹. At 6400% a
document unit is 64 screen pixels, so 10⁻⁹ is six orders of magnitude below a
visible pixel.

### Numbers

The Properties panel's transform section shows X and Y (of the reference
point), W and H (of the frame's box), rotation and shear, in the document's
unit, and accepts what `services/measure.ts` accepts: `12`, `12,5`, `3mm`,
`0.5in`, `50%`, `10mm + 2`, `(100 - 4pt) / 3`. Enter or leaving the field
applies it as one step; Escape restores it; ↑/↓ step by the shared nudge (a
degree for an angle), shift for ten. An entry the field cannot take is kept,
marked `aria-invalid`, and explained — never silently dropped. A size that
changes nothing makes no history entry. The reference point is a 3×3 radio
group the arrow keys move within.

A multiple selection has no angle of its own: its rotation and shear read 0,
and a value typed into them is applied, after which they read 0 again.

**Units** are px, pt, pc, mm, cm and in, per document (a document setting, so
changing it is an undoable step), with the document unit the point and the
pixel equal to it — the print-first convention in which 72 px is an inch on
every screen. Conversion is exact: a typed decimal is converted from its digits
(`76.2mm` is 762 × 360 / (127 × 10) = 216, where `parseFloat` and a float
factor give 216.00000000000003), and nothing passes through screen pixels.

### Bounds, two kinds

**Geometric** bounds are the curves' tight box; **visual** bounds are what
paints — a fill's box, and for a stroke the box of the very triangles the
renderer fills, tessellated finer than any zoom a field is read at, so a miter
spike, a square cap and an outside stroke are measured as drawn. The frame, the
panel and snapping all use the one the person chose. A width typed against
visual bounds is the width they will see: strokes do not scale with their
paths unless *Scale strokes* is on, so the geometry is scaled to the typed
width less the stroke's reach. Effects join visual bounds in 26.6, through
the same function.

### Snapping

Trace supplies the shared engine (25.5) with candidates — the edges and centres
of the objects in view and of the artboards, gathered once when a drag starts
and capped at 4,000 objects — and the engine decides priority, tolerance (6
screen pixels) and ties. A moving box offers its two edges and its centre per
axis. A snap is drawn as a line with the word for what it snapped to, not only
where. `mod+u` and the context bar's magnet turn it off.

### Keyboard

With something selected the arrow keys nudge it by the shared step, shift for
ten; with nothing selected they pan. Enter enters a selected group (at its
topmost child), Escape steps back out one level at a time — anchors, then the
selection, then the group — and Delete deletes. `mod+a`, `mod+shift+a`,
`alt+↑`/`alt+↓`, `mod+d`, `mod+alt+d` and the Select menu cover selecting and
transforming without a pointer; `keyboard.test.ts` drives a whole session that
way.

### Measured in a browser

In a development build, with real pointer events dispatched on the canvas: a
click, shift+click, marquee, shift+alt marquee, a 12-step drag (one history
entry, labelled in the reader's language), a corner-handle scale (+10 units for
a 40-pixel drag at 400%, exactly), a typed `1in` (72), arrow and shift+arrow
nudges (1 and 10), `mod+a`, Escape and the `Q` tool key all did what the tests
say, with no console errors. What the tests could not reach and this did: the
event plumbing from `PointerEvent` to the gesture.

### Not done in 26.2

- **The screen-reader pass** of 25.8's manual checklist has not been walked.
  The automated half — names, roles, states, live announcements, keyboard-only
  operation — is tested; nobody has listened to it.
- **Alignment and distribution** beyond the shared Align tool, as the issue
  scopes them out.
- **Effects** in select-same and in visual bounds wait for effects (26.6).
- **Dragging a very large selection is not measured.** Each frame of a drag
  recomputes the transform of every selected object from the gesture's start,
  so the cost grows with the selection; how it behaves at the 25.7 target is
  26.14's to measure and fix.
- **Direct Selection edits anchors only.** Handles, anchor conversion and the
  pen are 26.3's.

---

## 26.3 — the Pen and Bézier editing

Code: `geometry/edit.ts` (anchor and handle operations), `geometry/fit.ts`
(curve fitting), `geometry/intersect.ts`, `editor/pathOps.ts` (every drawing
and path operation, as a patch), `editor/draw.ts` (the drawing tools),
`editor/vectorSnap.ts`, `editor/handles.ts`; handle dragging lives in
`editor/gestures.ts` with the rest of Direct Selection.

### Tools

| Tool | Key | What it does |
|---|---|---|
| Pen | `P` | click for a corner, drag for a smooth anchor; closes on the first anchor |
| Curvature Pen | `shift+P` | the path curves smoothly through each point clicked; alt-click for a corner |
| Pencil | `N` | freehand, fitted within a fidelity the person sets |
| Scissors | `C` | cut a path at the point clicked |
| Knife | `K` | cut filled shapes along a freehand line |
| Direct Selection | `A` | 26.2's anchors and segments, now with their handles |

### The Pen says what it will do before it does it

On every pointer move the Pen works out its **intent** from what is under the
pointer — start a path, place an anchor, close, continue an open end, join
another path, add an anchor to a selected segment, delete one, convert one
(alt). The intent is the cursor (the nib with a cross, a circle, a slash, a
plus, a minus, a caret — each registered through the Core's `registerCursor`
with its hotspot on the nib's point) and, always, a sentence in the context
bar, announced politely as it changes. So the state is known before the click
and never carried by a cursor alone.

While placing: a drag pulls out mirrored handles; **alt** during the drag
freezes the incoming handle where it is and makes the anchor a corner; **space**
moves the anchor, handles and all; **shift** constrains the anchor to 45° from
the last one, and a handle to 45° steps. A dashed rubber band shows the segment
the next click would draw. Enter or Escape stops drawing.

Continuing from an open path's *start* reverses it first, in the same step as
the first anchor added, so handles keep leading the way they did. Joining onto
another open path's end carries its anchors into this path's space (they may be
in differently transformed groups), merges the meeting ends, and removes the
other path — one step.

### Undo is what the person did

One anchor placed is one undo step; a close, a join, a continuation with a
drag, an add, a delete, a conversion, a cut, a Pencil stroke, a Knife cut — each
one step, however many objects it touched. Every drag previews and commits
once, on release. `vectorSnap.test.ts` runs 120 random pen operations, undoes
every one and gets the document back byte for byte (all but the revision
counter, which counts undos too), and redoes them to the same end.

### Handles and anchor kinds

The kind stored per anchor (26.1) is honoured by every edit: dragging one
handle of a **mirrored** anchor moves the other opposite and equal, of a
**smooth** one turns the other and keeps its length, of a **corner** leaves it
alone. Alt at the start of a handle drag breaks the pair for good (the anchor
becomes a corner); shift constrains the angle; the modifier key keeps the
handle's length and only turns it. Kinds are part of the geometry, so they
survive save and load — tested.

Converting: to corner retracts both handles; to smooth or symmetric makes
existing handles collinear along their average direction (equal, for
symmetric), or grows them along the line through the neighbours, a third of the
way to each.

**Deleting an anchor keeps the shape** as far as one curve can: the two
segments either side are refitted as one cubic, least squares with Newton
reparameterisation, keeping the neighbours' handle *directions* — so a smooth
neighbour stays smooth and nothing beyond the two segments moves. Where the two
had been one curve, the refit is within a thousandth of a unit; where they were
genuinely two (half a circle), it is the best single cubic, under 2% off.

Handles are shown for selected anchors and for the two ends of each selected
segment, as lines ending in **round** knobs — anchors are square — and what is
drawn is exactly what can be grabbed. A retracted handle is not drawn.

### Curves from points

The **Pencil** fits the stroke with Schneider's algorithm: least-squares cubics
with fixed end tangents, Newton reparameterisation, split at the worst point.
Its one parameter means something a person can reason about — **the fitted
curve is never further than the fidelity from any point the pointer passed** —
and the fidelity is set in screen pixels in the context bar (default 2),
because a fixed tolerance is always wrong for someone. A sharp turn (over 70°)
is kept as a corner, so a V stays a V; a stroke that ends where it began is
closed. **Simplify** refits smooth runs between corner anchors within a
document-unit tolerance, keeping each kept anchor's tangents, and is tested
against that bound.

The **Curvature Pen** keeps every smooth anchor's handles on the line through
its neighbours, a sixth of the way between them — a uniform Catmull-Rom spline,
the curve that passes through the points clicked and is as round as they are.

### Joining, averaging, closing, cutting

`mod+J` joins two open ends — merged where they meet, a straight segment where
they do not; with the two ends of one path, it closes it. `mod+alt+shift+J`
averages the ends to their midpoint first; `mod+alt+J` averages selected
anchors. Close (straight or smooth), reverse, simplify and split-at-anchor are
in the Path menu. The Scissors open a closed path where clicked and cut an open
one into two paths, each keeping the appearance. The **Knife** divides each
filled closed shape along every stretch of its line that runs inside it; the
pieces are separate paths, and their areas add up to the original's (tested to
10⁻⁶).

### Snapping while drawing

A point being placed snaps, in this order, to another path's **anchor**, an
**intersection** of two segments (by subdivision, `intersect.ts`), a **tangent**
point from the previous anchor, the shared engine's guides and grids per axis,
and — when switched on — the **pixel grid**. The tolerance is six *screen*
pixels at every zoom. Holding the modifier key turns snapping off for as long as
it is held. The mark on the canvas carries the word for what was snapped to.

### Hit targets at any zoom

Anchors, handles and segments are hit within a fixed number of screen pixels,
so they are as easy to take at 10% as at 6400% — tested at both.

### Keyboard

- **Pen**: with the Pen active and the canvas focused, the arrow keys move a
  pen point (crosshair) by the shared nudge step, shift for ten; Enter places an
  anchor there (starting a path if none is being drawn), shift+Enter closes,
  Escape stops. `draw.test.ts` draws and closes a square that way.
- **Anchors**: `.` and `,` walk the anchors of the selected path; the arrows
  nudge the selected anchors; the Path menu converts, retracts, adds (at the
  middle of each selected segment), deletes and splits; Delete deletes the
  selected anchors — not the path.

### The context bar

It now scrolls instead of clipping. At a narrow width the drawing tools'
controls pushed the Path menu off the end, where no one could reach it.

### Not done in 26.3

- **The Knife cuts paths of one closed subpath.** A compound path — a shape
  with a hole — needs the hole followed through the cut, which is the boolean
  engine's job; 26.4 cuts those.
- **The Pencil draws new paths only.** Starting a stroke on the end of a
  selected path to continue it, as some editors do, is not implemented.
- **Guides** snap through the shared engine, but no guide can be placed until
  26.10.
- The screen-reader pass of the manual 25.8 checklist is still not walked.

---

## 26.4 — shapes, boolean operations and compound paths

Code: `geometry/boolean.ts` (the engine), `geometry/offset.ts`, `geometry/shapes.ts`,
`model/compound.ts` (compound shapes), `editor/pathfinder.ts`, `editor/shapeTools.ts`;
the Properties panel's shape and Pathfinder sections (`TraceShapePanel.tsx`).

### The decision: booleans in-house, on curves

#148 asks for this to be closed here. The proven polygon libraries (Clipper and its
descendants) flatten curves on the way in, so a result is a hundred straight segments and
every re-application flattens again — the degradation #148 rules out. The curve library that
does booleans well (Paper.js) brings a scene graph and a DOM layer with it. So the engine is
Trace's own, on cubic Béziers, by the method the curve libraries use:

1. **Split** every curve of every operand where it meets another curve or itself, into exact
   sub-curves (de Casteljau). Curve–curve crossings are found by subdivision with a budget;
   curves that still overlap after it run along each other and are split where the shared
   stretch starts and ends. Collinear straight segments are answered analytically.
2. **Classify** each piece by probing a hair to its left and right and asking every operand,
   *with its own fill rule*, whether it contains the probe. A piece is on the result's
   boundary when the result is on one side only, and is oriented with the result on its left.
   A coincident piece from two operands is kept once.
3. **Trace** the kept pieces into loops, taking at each vertex the first outgoing piece
   clockwise from where it arrived, so each loop bounds one face.
4. **Rejoin** consecutive pieces that were one curve, so the result keeps the artwork's
   anchors rather than gaining one per crossing.

**Tolerance policy**, all relative to the operands' combined size S: curves meet when their
control hulls shrink below 10⁻⁹·S; two crossings closer than 10⁻⁷·S are one; a piece shorter
than 10⁻⁷·S is dropped; the side probe sits 10⁻⁷·S off the piece, closer on a short piece.

**The hostile corpus** (`boolean.test.ts`): exact areas on straight operands; on curved ones,
the identities every boolean result must satisfy (|A∪B| + |A∩B| = |A| + |B| and the rest) to
10⁻⁸ of the areas; two squares sharing a side, or part of one; identical operands; a
self-intersecting pentagram under non-zero (centre filled) and even-odd (centre empty); a
circle just touching a square and one overlapping it by 10⁻³; an operand with a hole under
either winding rule; several operands at once. **Re-applying** a union to its own result ten
times changes neither its area nor its anchor count.

**Measured** (node, the development laptop, two wavy outlines overlapping by half):

| Anchors per operand | Union |
|---|---|
| 100 | 3 ms |
| 400 | 5–7 ms |
| 1,000 | 12 ms |
| 2,000 | 23 ms |
| 5,000 | 58 ms |

The first version compared every piece's probes against every curve and took a second at
2,000 anchors; each operand's curves are now indexed by vertical extent, so the winding at a
probe only visits the curves its ray can cross, and curve pairs are found by a sweep along x.

### The Pathfinder

**Unite, Minus Front, Intersect, Exclude, Minus Back** make one path; **Divide, Trim, Merge,
Crop and Outline** make a group of pieces. Paint follows the convention designers know:
Unite/Intersect/Exclude take the topmost operand's, Minus Front the backmost's, Minus Back the
frontmost's; Divide keeps each piece's owner's; Trim, Merge and Crop drop strokes, as every
editor does. Operands in differently transformed groups combine where they are seen; results
are written into the parent of the operand they replace. Each operation is one step.

The panel's buttons **preview** their result on the canvas while hovered or focused, before
anything changes — the ambiguous ones most of all.

### Compound paths

Make Compound Path (`mod+8`) makes one path of several outlines in the backmost's paint, and
winds every outline nested an odd number of times against its container — so holes are holes
under **both** fill rules, whichever the inspector shows. The fill rule is always visible, with
what it means. Release (`mod+alt+shift+8`) makes each outline its own filled path again.

### Compound shapes: the non-destructive form

A **compound shape** is a group with a boolean operation: it paints the result of combining
its children, in its topmost child's paint, and the children stay what they were — selectable
from the Layers panel, or by double-clicking into the shape, where they are found by their
outlines; movable; editable. The scene, the display list, hit testing and bounds all ask one
function what an object paints (`model/compound.ts`), so a compound shape is one object
everywhere; its result is cached by the identity of its children, so moving the shape reuses
it and editing an operand recomputes it. The operation can be changed in the inspector, and
**Expand** turns the shape into the path it paints — one step.

### Live shapes

Rectangle (`M`), Ellipse (`L`), Polygon, Star, Line (`\`) and Spiral draw **live** shapes:
paths that carry their parameters — a rectangle's four independent corner radii, an ellipse's
start angle, sweep and closure (pie, chord or open arc), a polygon's sides, a star's inner
radius and points, a spiral's decay and turns. Shift keeps proportions, alt draws from the
centre; a click, or Enter with the keyboard point, places one of the default size.

Parameters are numbers in the Properties panel and **handles** on the canvas — a rectangle's
corner radii (alt for one corner), an ellipse's arc end, a star's inner radius — and both write
the same values. Resizing folds the scale into the parameters: a wider rounded rectangle keeps
its round corners. A rotation stays in the transform.

**The boundary where parameters are lost** is written once, in the patch applier: new
parameters regenerate the geometry; the same parameters with new geometry — an anchor dragged,
a handle pulled — **expand** the shape into a plain path. The context bar says so the first
time in a session; undo brings the parameters back. Loading a file and merging concurrent
edits both regenerate a live shape's geometry from its parameters, so the two cannot disagree
— tested with two clients, one widening a rectangle while the other drags its anchor.

### Offset Path and Outline Stroke

One implementation (`geometry/offset.ts`): each segment's offset is sampled and fitted back
into cubics with the segment's own end tangents; corners get a miter (bevelled past the miter
limit), a round arc with true arc handles, or a bevel on the outside, and a straight connection
on the inside; the loops that leaves are removed by keeping the region of positive winding.
Holes shrink as the shape grows. Outline Stroke is the region between the offsets at ± half
the width for a closed path, and right side, end cap, left side, start cap for an open one.

Tested exactly where there is an exact answer: a square grown by 10 is 14,400 (miter), 14,200
(bevel), 10,000 + 4,000 + 100π (round); an L shape grown and shrunk around its concave corner
is exact both ways; a thin triangle's apex bevels past a miter limit of 4 while its base
corners still mitre; a circle grows into a circle; a donut's hole narrows; a stroked square's
outline is the 4,000-unit ring; an open line's butt, square and round caps; a mitred corner of
an open polyline.

### The Shape Builder

`shift+M`, on the selection: the regions its outlines divide the page into are outlined under
the pointer; a drag across regions merges them into one shape, alt removes them, and every
other region stays a shape of its own. It is the arrangement Divide uses.

### The Knife, finished

26.3's Knife cut shapes of one outline. It now cuts compound paths too: the line, extended past
the shape at both ends and closed far off to its left, bounds a region; the shape's parts inside
and outside it are the two sides, meeting exactly along the line, holes and all. A line must run
from outside the shape to outside it — one that ends in a hole cuts nothing, because closing that
cut would mean cutting through the far side too.

### Not done in 26.4

- **Outline Stroke outlines a dashed stroke as solid**, and an inside- or outside-aligned
  stroke as centred.
- **Outline** gives each region's closed outline, stroked; editors that give open edge
  segments give one segment per shared edge instead.
- **Merge** unites every piece of one fill into one path, touching or not.
- **Canvas handles** exist for rectangle radii, the ellipse's arc end and the star's inner
  radius; a polygon's sides, a spiral's decay and a line's ends are set by number.
- **Visual regression of the fixture corpus** is not automated beyond the areas and point tests
  above; the GPU still has no headless path in the suite (26.1).

---

## 26.5 — fill, stroke, gradients, patterns and blending

Code: `render/paint.ts` (where paint comes from, per pixel), `render/blend.ts` (the blend
formulas, in TypeScript and GLSL side by side), `render/displayList.ts` (paint resolution,
layers), `render/softRaster.ts` (the reference), `render/gl/` (the GPU), `geometry/stroke.ts`
(dash alignment, width profiles), `editor/paint.ts` (every paint edit), `editor/paintTools.ts`
(the Gradient tool and the Eyedropper); the panels in `TracePaint.tsx`, built from the Core's
shared editors in `components/creative/paint/`.

### Paint

`Paint` is now `none | solid | gradient | pattern`. The union grew; nothing it meant before
changed, so no schema bump — and a paint type from a newer build loads, is kept on save,
and draws nothing (tested).

**A gradient's handles live in the unit square of the object's geometric box**, in its own
space: (0, 0) its top-left, (1, 1) its bottom-right. That is what lets a gradient follow its
object through a move, a transform, a resize folded into a live shape's parameters and an
edit to the outline. The ramp is measured in the object's own space, so a linear gradient's
bands are perpendicular to its axis on the object whatever the box's proportions; a radial
or conic gradient has a second axis (absent: perpendicular and as long), which makes it an
ellipse. The ramp itself — stops, midpoints, opacity, the space it mixes in — is the Core's
`Gradient`, sampled through the Core's `sampleGradient`, so four environments cannot
disagree about one.

**Freeform gradients** are colour points in the same unit square, mixed by inverse-square
distance in the gradient's space, each point's reach scaled by its spread.

**A pattern** is a document-library entry: artwork in pattern space and a tile it repeats in,
laid in a grid or in bricks by row or column. The paint carries the pattern's **own
transform** into the object's space, so the pattern can be scaled, rotated and moved inside
an object that stays put, and moving the object carries the pattern. Make Pattern copies
the selected artwork — what each object paints, compound shapes whole — with a tile the
size of its geometric bounds; the artwork stays where it was. A pattern's artwork never
paints with a pattern, so none can contain itself. Deleting a pattern paints what used it
with nothing, in the same step.

Global swatches: a solid or gradient paint that names a `swatchId` shows the swatch's
current value, resolved at compile time; the stored value is what shows if the swatch goes.

### Strokes

**Inside and outside alignment is the centred stroke at twice the width, clipped by the
path's own fill** — kept where the fill is, or where it is not. The clip is exact at every
corner and on every curve because it *is* the fill, under the path's fill rule, holes
included; dashes, caps and a variable width come out right for free. On an open path the
fill is the one it paints, closed by a straight line — so inside and outside are its two
sides. Worked by hand and tested: a 10-unit stroke on a 100 square covers 4,000 centred,
3,600 inside and 4,400 outside, mitred corners included; on two sides of a square, open,
1,800 inside and 2,200 outside, which sum to the doubled stroke's 4,000.

On the GPU the clip is two stencil stages — the fill's winding in the low six bits, then the
doubled stroke setting bit 6 where the fill test passes (inside) or fails (outside) — and
the cover tests bit 6. The software rasteriser does the same per sample.

**Dashes**: SVG's arithmetic (odd patterns repeat, a pattern that sums to nothing is
solid), measured along the flattened curve so dashes stay even round bends; caps apply to
every dash. **Align dashes to corners and ends** gives each stretch between corners a whole
number of patterns, stretched to fit, with a dash centred on every corner — it bends round
the corner with the stroke's join — and a whole dash at each end of an open path. A square
with 20-on-10-off dashes gets twelve equal dashes, four of them through the corners. The
flattener now marks the anchors where the curve turns (tangents in and out differ), so a
circle's smooth anchors are not mistaken for corners.

**Variable width** is a width profile: widths at fractions of the length, linear between.
The stroker turns each segment into a trapezoid and joins at the local width; five named
profiles are offered and any list of points is valid. A profile tapering to nothing covers
half the uniform stroke (tested).

### Multiple fills and strokes, opacity, blend modes

The appearance stack holds any number of fills and strokes, painted bottom to top, each
with its own opacity and blend mode, each hideable; the Properties panel lists it topmost
first, with each stroke's weight, alignment, dashes and profile in words — legible without
opening anything — and edits, reorders, adds and removes items one step each.

**Blend modes are the W3C Compositing and Blending formulas**, the reference behaviour of
SVG, CSS and PDF: sixteen modes, the non-separable four included, composited as
`co = (1 − αb)cs + (1 − αs)cb + αsαb·B(Cb, Cs)` in the document's display space, as CSS does.
Anything blended — an item, an object, a group — is a layer, and the GPU composites it with
a program that reads the layer and a copy of what is beneath it.

**Isolation and knockout**: a group with opacity or a blend mode is isolated, as in SVG and
CSS; the Isolate switch isolates one that has neither. A group without any of them is not a
layer, so its children blend straight onto what is beneath — non-isolated by construction. In
a **knockout** group each child composites against the group's initial backdrop — transparent
when isolated, a copy of what is beneath otherwise — rather than over its earlier siblings. The
GPU marks each child's shape in bit 7 of the layer's stencil, clears the layer there to that
backdrop, then draws the child. Checked against the formulas by hand in the fixture matrix:
where a 60% multiplied blue overlaps a red in a non-isolated knockout group over green, the
pixel is the blue multiplied onto the green alone.

### The panels

**Colors** is the Core's colour editor (hex, the space the numbers are shown in, a slider
and a number per component, opacity) and gradient editor (type, the space it mixes in, a
ramp drawn through the shared sampler, stops and midpoints as keyboard sliders, freeform
points), on the **focused slot**: the fill or the stroke, switched with X, swapped with
Shift+X, reset with D, emptied with /. Changing a paint makes it the **current appearance**,
and the next object drawn is drawn with it; with nothing selected, the panel edits the current
appearance itself. Gradient handles have numeric fields too, so the canvas is never the only
way. **Swatches** is the Core's panel over the project palette. The Gradient panel of #149's
list is the Colors panel's gradient section: the Core keeps the panel count low (25.2), and a
gradient is a kind of paint, not a place.

### On the canvas

**The Gradient tool (G)**: a drag lays a gradient across every selected object, each in its
own box; the origin (round), end (square), second axis (diamond) and stops are handles; a
click on the axis adds a stop in the colour already there; a stop dragged well off the axis
is removed; a freeform gradient's colour points are dragged, and a click inside adds one.
Every handle is edited through the object's world transform and box, backwards through the
two maps it is drawn forwards through — tested with an object rotated, sheared and scaled
unevenly, where the dragged end lands exactly where the pointer is let go. The arrow keys
move the selected stop, Delete removes it.

**The Eyedropper (I)** is the suite's, with 25.3's contract unchanged: a click samples the
colour **shown** under the pointer — paper, artwork, gradients, patterns and blends
composited, measured over one device pixel by the reference rasteriser — into the fill, alt
into the stroke; a drag samples continuously and commits once. A half-transparent blue over
white samples as light blue. Trace adds one option beside the contract, in the context bar:
take the whole appearance of the object under the pointer instead.

### Two renderers, one answer

The fixture matrix (`render/paint.test.ts`) renders fill, stroke, gradient, pattern, blend,
isolation and knockout on the reference rasteriser and checks areas and colours worked out by
hand. The GPU is compared with it in the browser (`__trace.parity()`); a scene of every
gradient type, the three alignments, corner-aligned dashes, a variable width, multiply, two
patterns (one transformed) and four groups (isolated, isolated knockout, non-isolated
knockout, pass-through) differs **by at most 1/255 inside every shape**; the pixels that
differ more are antialiased edges, where the GPU's multisample pattern and the reference's
4 × 4 grid disagree by design. A pattern draws its tiles' artwork into a layer and covers
the shape with it, exact at any zoom; past 256 tiles on screen it repeats a tile texture
rendered at the tile's on-screen size instead — at 100% a 1,600-unit square of 20-unit tiles
takes that path, and matches the reference within 1/255 inside too.

### The project palette

`services/projectPalette.ts`: one palette per project, loaded once, persisted beside the
project's documents, and announced to every subscriber — every open document, every
environment — the moment it changes. Other windows are told through a `BroadcastChannel` once
it is stored. Editing a global swatch repaints everything using it without touching any
document's history; tested with two documents and a second subscriber on one project.

### Not done in 26.5

- **No on-canvas width tool**: a variable width is a profile chosen in the panel, not pulled
  out of the stroke at a point. Outline Stroke still treats aligned, dashed and variable
  strokes as solid centred ones.
- **A radial gradient has no focal point**, and a freeform gradient's mixing is inverse-square
  distance, not a mesh.
- **Pattern artwork is not edited in place**: a changed pattern is a new pattern. Artwork that
  reaches past its tile into a brick neighbour may differ, at tile sizes too small to see, in
  the texture path.
- **The project palette is not a CRDT**: two people editing one swatch at once, the last save
  wins. Collaborative palettes come with shared libraries (26.13).
- **Not walked with a screen reader**; names, roles and keyboard operation are tested.

---

## 26.6 — the appearance stack and live effects

Code: `geometry/effects.ts` (the geometric effects), `model/effects.ts` (effects meeting the
tree: scopes, item geometry, raster reach), `render/filters.ts` (raster effects on pixels, the
reference), the GPU's filter passes in `render/gl/`, `render/exportRender.ts` (export and
placements), `editor/effects.ts` (effect, style and expand edits); the Properties panel's
effects, styles and Expand in `TraceEffects.tsx`.

### The stack

An appearance holds fills and strokes (26.5) and **effects**: on the object — applied to
everything it paints — or on one item, and on groups. Every effect has its own visibility and
place in the order; every item keeps its opacity, blend mode and visibility. The Properties
panel lists all of it, items topmost first, each with its effects nested in it.

**Thirteen effects.** Geometric: **Transform** (scale, move, rotate about the centre, with
copies each a step further), **Offset Path** (26.4's offset core), **Warp** (arc, arch, bulge,
flag, wave, rise, inflate, squeeze, either axis, with horizontal and vertical distortion),
**Free Distort** (the box's four corners), **Roughen** and **Zig Zag** (smooth or cornered),
**Round Corners**, **Scribble** (the fill as back-and-forth lines). Raster: **Drop Shadow**,
**Inner Shadow**, **Outer Glow**, **Inner Glow**, **Gaussian Blur**.

Geometric effects are functions from an outline to an outline, evaluated when something asks
what the object paints and cached by the identity of the outline and the value of the effects
— and each item's result is cached by the identity of the item, the outline, the appearance,
the group effects above it and its transform, so an object nobody edited costs one lookup.
Roughen and Scribble are random with a seed stored in the effect, so a drawing looks the same
everywhere; "New variation" picks another seed. A group's geometric effects run **in the
group's space and box**: a warp on a group bends the group as one thing.

Raster effects filter a layer's pixels. The blur is a true separable Gaussian whose standard
deviation is half the typed radius; shadows and outer glows are the layer's alpha — shifted,
blurred, coloured — composited beneath it with their blend mode; inner ones are the
complement's, masked by the alpha, on top. The GPU runs the same three steps (a blur program
with a stride past twenty pixels, an alpha program, a tint program), limited to the layer's
box plus three deviations.

### Bounds

The **geometric** box stays the path's own — snapping and alignment read the outline a person
drew. The **rendered** box, which culling reads, and the **visual** box, which the frame and
visual-bounds mode read, include everything the effects draw: offset and roughen grow it, a
transform copy reaches as far as it moved, a shadow by its offset plus three deviations, a glow
by three deviations; a group's raster effects widen every child's rendered box so culling keeps
what they spread onto the screen. Hit testing tests the effected outline: a click on a copy or
a roughened edge is a click on the object.

### Parameters, previewed

An effect's parameters are edited on a draft: each change previews on the canvas at once,
**Apply** commits one step, **Cancel** puts the document back exactly — the preview never
touched it. Tested in a browser with real events: the preview showed the new offset while the
document kept the old; Cancel removed the preview and added no step.

### Graphic styles

Named appearances in the document's library: **New from selection** (which links the source),
**Apply**, **Redefine from selection** (the library entry and every linked object change in one
step), **Detach**, **Delete** (users keep how they look), rename. **Any edit to an appearance
detaches it** — the object no longer looks like the style, so it must not follow its next
redefinition. Styles are **project-scoped** through a shelf: "Save to project" puts a style on
the project's shelf (the palette's store, generalised to `ProjectRecords`), and any drawing of
the project can place it; placing a newer version of a style it already has updates what uses
it. Styles round-trip through save and load and the CRDT.

### Expand Appearance

The destructive step, explicit: the panel says first what will stop being editable — how many
fills, strokes, stroke options and effects become outlines, and that raster effects stay live —
then turns every selected path into a group of plain paths, one per item, each the outline it
painted: dashes, alignment and width profiles outlined (a variable width from the rendered
triangles, united), gradients and patterns re-expressed for the new outlines so no pixel moves.
Raster effects cannot be geometry, so they stay live on the path they belonged to or on the
group. One step; undo brings the live appearance back. **Tested: for every geometric effect and
every kind of stroke, the expanded drawing renders within one antialiasing step of the live one
on 99% of its painted pixels.**

### Raster resolution, recorded

`settings.rasterPpi` (72, 150 or 300 in the panel) is the resolution raster effects are
computed at **for export and for placements**. `renderRegion` renders with the reference
rasteriser and filters at that resolution, resampled to the export's: the same document
exports the same pixels on every machine, and two recorded resolutions give two different
shadows (tested). On screen the GPU filters at the screen's resolution, which is sharper when
zoomed past the document's.

**Placement through the render contract (25.6):** Trace registers a provider for its document
kind. A placing environment asks it for a region at a resolution and gets pixels with every
effect applied; it never imports this engine.

### Found and fixed in 26.4's geometry

Expanding roughened and warped outlines found two bugs in the offset and the boolean engine:

- **A sliver loop far below the tolerance** — three nearly collinear pieces a hundredth of a
  unit long, left by an offset at a jagged concave corner — was classified inconsistently and
  left a dead end, and the tracer dropped the whole outline with it. The tracer now prunes
  dangling edges (a vertex with nothing arriving or nothing leaving) before tracing.
- **At the inside of a turn** the two offset runs overlap, and the offset joined them with a
  segment that doubled back: at the sixty nearly smooth anchors of a warped outline that was
  sixty bow-ties for the cleanup to trip over. The runs are now cut where they cross, exactly,
  and ends a hair apart are merged.

Both have regression tests beside 26.4's.

Later (0.47.3-1), **curves that touch**: two curves with a common tangent stay within the
tolerance of each other for a stretch around the contact, and every leaf of the subdivision
along it counted as a crossing. The outline broke into hundreds of slivers and the loop was
lost, so a circle united with the rounded corner drawn on it came out empty, and subtracting
took nothing away. One contact is now one split; edges that leave a vertex in the same
direction are ordered by where they go; and the side probe is `1e-7·S`, not `1e-5·S`, which
overshot thin slivers. Tested on circles and quarter discs of seven sizes, turned, touching at
an anchor and along a curve. Still open: edges that nearly coincide — a gap or an
overlap under about `1e-6·S`, a few ten-thousandths of a unit on a 200-unit drawing, or arcs
that differ by rounding alone — are neither one edge nor two, and Unite or Divide can lose a
part there. That was so before, and more often.

### Measured (the development laptop, Chromium)

A drawing of 1,380 objects, 300 with drop shadows and 1,000 roughened, at fit:

| | |
|---|---|
| Pan, zoom (cached view) | 0.1 ms p50, 0.5 ms p95 — the 16 ms budget |
| Compiling the scene, nothing changed | 8 ms median — the same as with the effects stripped |
| Editing one object's effect, committed | 9.6 ms, one object re-evaluated |
| Full re-render with the 300 shadows on screen | 30 ms p50, 98 ms p95 |

The full re-render — the refinement after a zoom — misses 16 ms, as 26.1's does at the
50,000-path target; three hundred raster layers are the cost, and limiting each layer's clear,
resolve and filter passes to its box took it from 55 ms. 26.14's performance pass inherits it.

### Not done in 26.6

- **Raster effects on the GPU are not bit-identical to the reference**: the blur samples with a
  stride past twenty pixels; interiors agree within a few steps, antialiased edges more.
- **Scribble applies to fills**; on a stroke it does nothing. A compound shape takes its topmost
  operand's effects.
- **No effect gallery or 3-D effects**; Forge's filter vocabulary (28.9) is to match these names.
- **Not walked with a screen reader**; names, roles and keyboard operation are tested.

---

## 26.7 — layers, groups, clipping and masks

Code: `editor/structure.ts` (every structural edit as a patch, and the lock guard),
`render/mask.ts` (what a mask's artwork means as opacity), the clip and mask passes in
`render/softRaster.ts` and `render/gl/`, isolation and template fading in
`render/displayList.ts`; the shared layer tree in `src/components/creative/LayerTree.tsx` and
Trace's rows and layer options in `TraceLayers.tsx`.

### Structure lives in the shared tree

A layer is a `trace.layer` object, a **sublayer** a layer inside a layer, a group a
`trace.group`; order among siblings is the Core's fractional key (25.4). Every structural edit
is therefore a patch of the kinds the document already had — insert, reparent, set transform,
set meta — and one undoable step:

| | Key | |
|---|---|---|
| Group, Ungroup | Ctrl+G, Ctrl+Shift+G | in the topmost object's place; every object stays where it is on the page |
| Lock selection, Unlock all | Ctrl+Shift+L | unlock all leaves layers' own locks alone — those are in the panel |
| Hide selection, Show all | Ctrl+Shift+H | |
| Bring forward, Send backward | Ctrl+↑, Ctrl+↓ | among siblings; several move as a block |
| Bring to front, Send to back | Ctrl+Shift+↑, Ctrl+Shift+↓ | |
| Make, Release clipping mask | Ctrl+7, Ctrl+Alt+7 | |
| Make, Release opacity mask | — | Object menu |
| New layer, New sublayer, Delete layer, Layer options | — | Layers panel toolbar and row |

Not the Ctrl+2 and Ctrl+3 other editors lock and hide with: Ctrl+2 zooms to the selection across
the suite and Ctrl+Alt+2/3 switch work modes. Lock and hide take the web design tools' keys,
free in every browser; arranging takes the arrows, because the bracket keys are AltGr on an
Italian keyboard (the same reason select above/below does, 26.2). New paths go into the
**innermost** layer of the selection; a click selects the outermost object under **all**
layers, so a sublayer is walked through like its parent.

Ungrouping drops the group's own appearance, as every editor does; undo brings it back.

### Locked means not mutable — for every edit

25.4 defines the flags; 26.7 makes them hold everywhere. The editor's commit refuses any patch
that would change a locked object — move it, reshape it, restyle it, delete it, reparent it, or
put something into a locked container — and the context bar says so. Renaming, unlocking,
hiding and a layer's options are allowed: they are how a person gets the object back. A
**template** layer is an ordinary lock plus a fade: making a layer a template locks it, visibly,
and a person can unlock it again; it is left out of export and print. A **non-printing** layer
is drawn while working and left out of print only.

| | hidden | locked |
|---|---|---|
| drawn on the canvas | no | yes |
| picked by a click, a marquee, Select All | no | no |
| reachable and selectable in the Layers panel | yes | yes |
| snapped to | no | yes |
| exported | no | yes |
| changed by an edit | — | refused, and said |

Tested as one table over hit testing, marquee, Select All, snapping and export — on the object
itself and inherited from its layer.

### Clipping and masks are render-graph features

A **clipping group** is a group whose topmost child is its clipping path; a **masked group**'s
topmost child is the mask artwork. Neither paints. The display list gives the group's layer a
`clip` (the path's outline, world transform and fill rule) or a `mask` (the artwork's own
display nodes), and both renderers apply it to the layer's own pixels **before** raster
effects, so a shadow of a clipped group is the shadow of what shows:

- **clip, on the GPU**: after the children are drawn into the layer's multisampled target, the
  clipping path's winding goes into the stencil and every *sample* outside it is cleared, before
  the resolve — antialiased like any edge. The reference rasteriser multiplies by the path's
  sixteen-sample coverage.
- **mask**: the artwork is rendered into the next depth's target; its luminance (Rec. 709 on
  the sRGB values, as CSS and SVG masks) is the layer's opacity — over black where the artwork is
  absent if the mask **clips**, over white if not — inverted on request (`render/mask.ts` holds
  the arithmetic and its GLSL twin).
- **not isolated**: a clipping or masked group with something blended inside starts from a copy
  of what is beneath it, and where the clip or mask hides the layer that copy stays — so a
  multiply inside a clip still multiplies the artwork beneath the group. Without a blend inside,
  an isolated layer composites to the same pixels and costs less, so only then is the copy made.

A clipping group's box is its clipping path's; hit testing finds content only inside every
clipping path above it, so a click where a clip hides the art finds what is beneath; outline
mode draws clipping paths and mask artwork. In a compound shape a group operand is the union of
what it holds and a clipping group that union inside its path. Building this found a 26.4 bug:
a compound shape's cached result compared only its direct children, and missed an edit to a path
inside a nested operand; it now compares everything the result was computed from.

**Tested compositions** (`render/clipMask.test.ts`): a clip; a clipped group clipped again; a
multiply inside a clip reaching the backdrop; a mask of white, grey and black; clipping,
unclipped and inverted masks outside the artwork; a clip inside a mask inside a group at 50%;
hit testing through a clip; a clipping group as a compound-shape operand. **GPU against the
reference**, in a browser, on a scene with all five compositions: no pixel beyond 48/255 (3,719
of 880,000 differ at all, on antialiased edges).

### Editing in place, and isolation mode

Double-clicking a group — on the canvas or on its row — enters **isolation mode**: the group is
the scope, clicks select inside it, and the rest of the drawing is drawn faded. The fade is one
layer per *run* of consecutive siblings, not one per object: fifty thousand objects outside the
group are a handful of layers. Export never fades. A banner over the top of the canvas — not in
the context bar, which scrolls sideways when narrow — names the group, and in a clipping or
masked group says what is being edited: **Contents** or **Clipping path** (**Mask**), a pressed
segment, with the way out beside it. Escape leaves, from the canvas or the banner.

The clipping path and the mask artwork are ordinary children: selected from the banner, from
the panel, or on the canvas by the clipping path's **edge** (its inside is the content's), and
edited with every tool that edits paths. An opacity mask's options — **Invert**, **Clip**,
**Link** — are in Properties, each one step. **Unlinked**, a transform of the masked group moves
its content and leaves the mask where it is.

### The Layers panel

The Core's layer tree (25.2's panel, built out here; Forge's 28.3 panel is the same component):
Trace hands it a flat, pre-order list of rows — each level topmost first — and answers the edits.

- **Virtualised**: fixed-height rows, only those in view in the DOM; focus stays on the tree and
  names the focused row with `aria-activedescendant`, so a row scrolled away never holds focus.
- **Search** by name finds objects inside closed groups and shows them with what contains them;
  a **filter** by kind (layers, groups, paths, clips and masks) or state (hidden, locked).
- **Selection**: click, Ctrl-click, Shift-click, and the same by keyboard. A group's row targets
  the group — Properties edits the group's own appearance (26.6); a layer's row targets what the
  layer holds, since a layer has no appearance of its own. A row inside the entered group keeps
  the person there.
- **Drag** shows a line where the rows will land, or an outline around the container they go
  into, scrolls near the edges, refuses what cannot be (a layer into a group, art outside every
  layer, a group into itself, anything above a clipping path, anything locked) and Escape cancels.
- **Keyboard**: arrows, Home/End, Page Up/Down; Right and Left open and close; Space selects,
  Ctrl+Space adds, Shift extends; F2 renames; H hides; L locks; **Alt with the arrows is the
  keyboard's drag** — up, down, out of the container, into the one below.
- **Never colour alone**: an open or struck eye and a closed or open padlock, pressed buttons with
  names; hidden or locked *with what contains it* in words; a layer's colour by name; "Template"
  and "Non-printing" beside the name; kinds in words — "Clipping path", "Mask", "Sublayer".
- **Announced**: selections, hiding, locking, moves, renames and refused drops in a live region.

### Concurrent reorder

Two clients reorder at once — the same object to two places, two objects into one gap, opposite
nudges of one object — and deliver in both orders: they converge, with every object exactly once.
A move is one field on one object, so the last move of an object wins, and two moves into one gap
get the same key and sort by id.

### Measured (the development laptop, Chromium)

At 50,012 objects in one layer: about 26 rows in the DOM; building the rows from the document
8.5 ms; a selection change reaching the panel 40.5 ms median, of which the tree is about 6 ms
(34.6 ms with the panel collapsed — the rest is the other panels and the canvas). The first
version rebuilt the rows on every selection change and took 92 ms; the rows now follow the
document, not the selection.

### Not done in 26.7

- **Layers have no appearance**; a layer's row targets its contents.
- **No merge or flatten of layers, "collect in new layer", paste remembering layers**, and no
  thumbnails in the rows.
- **No "view mask only" mode**: the mask artwork is edited as vector art in place, its effect
  visible on the content.
- **Hit testing ignores opacity masks**: a click where a mask hides the art still finds it.
  Snapping to clipped content uses its whole box.
- **A clipping group inside a knockout group** knocks out its whole content, not the clipped part.
- **Undo is not refused** for an object locked after the edit being undone — by a collaborator;
  your own lock is later in your history and is undone first.
- **Not walked with a screen reader**; names, roles, states, keyboard operation and the
  announcements are tested.

---

## 26.8 — typography

Code: the Core's `services/harfbuzz.ts` (shaping, outlines, subsetting), `services/richText.ts`
(styled text), `services/typeStyles.ts` (the style model), `services/richLayout.ts` (layout),
`services/projectFonts.ts`, and the shared panels in `components/creative/type/`; Trace's
`model/text.ts` (layout to outlines, text on a path), `editor/textEdit.ts`, `editor/typeTool.ts`,
`editor/typeOps.ts`, and on the canvas `TextInput.tsx`, `textOverlay.ts`, `TraceType.tsx`.

### One engine, HarfBuzz underneath

25.5 decided the text engine: a shared layout engine over a pluggable shaper whose production
implementation is HarfBuzz in WebAssembly, and shipped the layout half against a metrics shaper.
26.8 is the other half — the official `harfbuzzjs` build, loaded on first use (its WASM is an
asset, never in the first load) — and the layout grown to what #152 asks: runs of different
fonts and sizes, paragraphs, two composers, justification, hyphenation. Trace writes no shaper
and no layout of its own; Folio (29.4) and Flux (30.10) will set type with the same code.

**Fonts are bytes.** A browser does not hand a page the fonts installed on the machine, and
shaping and outlining need the file, so the app ships three SIL Open Font Licence faces —
**Inter**, **EB Garamond** and **Noto Sans Arabic**, variable, licences beside them in
`public/fonts/` — and a person **adds fonts to the project**: the file is read by HarfBuzz
(refused, and said, if it is not a font), its bytes kept in the project's blob storage, its
family, weight and slant read from its own name table. Every document of the project can use it.

### The object

A `trace.text` is **point** type (lines from its origin, never wrapping), **area** type (wrapping
in a frame, what does not fit held back and marked) or **type on a path** (along a path's first
subpath, between two brackets, on the baseline, ascender, descender or centre, flipped to the
other side, with extra spacing and an offset). Its content is styled text as a list of spans —
the shape Yjs's `Y.Text` holds — with paragraph attributes on each paragraph's newline.

**What it paints is its glyphs' outlines**, placed where the layout put them, drawn with the
object's appearance: every fill, stroke and effect 26.5 and 26.6 give a path, a text takes too.
A run with a colour of its own is its outlines in that colour. So **Create Outlines**
(Ctrl+Shift+O) hands the renderer's own geometry to new paths — and a test holds that the
outlined drawing renders **the same pixels, none different**.

### Character and paragraph

Font, weight (variable faces set on their axis), italic, size, leading (auto or fixed), tracking,
kerning (the font's pairs, optical, or none), baseline shift, horizontal and vertical scale,
case (all caps, lowercase, title case, small caps, all small caps), position (superscript,
subscript), language; alignment (start, centre, end, justify, justify all lines), first-line,
start and end indents, space before and after, hyphenation, the composer (single-line, or the
paragraph weighed at once — Knuth and Plass), direction.

**OpenType features** apply through HarfBuzz and are offered only where the face has them:
ligatures, discretionary ligatures, contextual alternates, swashes, stylistic alternates, small
capitals, capitals to small capitals, old-style, lining, proportional and tabular figures,
fractions, ordinals, slashed zero, stylistic sets. **Verified against fonts with known
coverage** (`services/typography.test.ts`): EB Garamond's `ffi` ligature forms and does not with
`liga` off, its small caps, old-style figures, fractions and superiors change the glyphs;
Inter's tabular figures all share one advance, its contextual alternates move the parentheses
around capitals; Noto Sans Arabic joins its letters, right to left. Where a face has no small
caps or superiors they are **synthesised** (scaled, shifted) and the panel says so.

**Font fallback**: a character the run's face lacks is set in a bundled face that has it, and
the panel counts how many were; a **missing font** is laid out in the fallback, **named in the
context bar and the Typography panel**, and replaced everywhere in one step from there — never
swapped silently.

### The style model is the suite's

Character and paragraph styles, based on one another (a cycle is cut, not followed), cascade
defaults → paragraph style → character style → local attributes. The model is the Core's
(`services/typeStyles.ts`) and Folio's (29.6) will be this one; a document keeps its styles
beside its content, and a style's change reaches every text that uses it (tested).

### Editing on the canvas

The **Type tool** (T, the suite's) places point type with a click and area type with a drag;
**Type on a Path** (Shift+T) turns a clicked path into type along it. A click in a text places
the caret, a drag selects, double- and triple-click select a word and a paragraph, Shift extends.
Double-clicking a text with the Selection tool edits it; **Enter** edits the selected text and
**Escape** leaves.

Behind the canvas is **a real `<textarea>`** mirroring the edited text and its selection, at the
caret, with focus: the system's input methods, dictation, the clipboard and assistive technology
meet a text field reading real characters. Every change is intercepted before the textarea
applies it and made to the document instead; up, down and a line's start and end ask the layout.
Tested with an input method's composition (日本), paste, copy, Escape, and a key never reaching the
canvas while typing. **Typing is one step** until the caret moves; a paragraph style, a size or a
feature chosen with a caret applies to what is typed next.

### Sync

A text's content is a `Y.Text`: two people typing in one text both keep their words in an order
every client agrees on, and a formatting change made while someone types inside the range keeps
their characters (a format of the range, not a rewrite). Tested in both delivery orders.

### Measured (the development laptop, Chromium)

| | |
|---|---|
| A keystroke in a 2,160-character area text | 4.4 ms p50, 9.8 ms p95 — from 28.7 ms before the three fixes below |
| GPU against the reference, a line of text | 3 pixels beyond 48/255; 9 zoomed and rotated |

The first measure was 28.7 ms, and three things were found: the history kept every intermediate
copy of the text in a typing run (it grew by the whole text per keystroke — now the run keeps its
last patch and its first inverse); every paragraph was reshaped on every keystroke (shaped
paragraphs are now kept, keyed by their content and a shaping epoch); and bounds measured the
exact curves of thousands of outlines (they now come from each glyph's cached box).

**Found by the GPU parity check**: a path text's glyphs above its path were cut at the path's
box — the fill's cover quad used the text's geometric box, which for type is its frame or path,
not its ink. Fixed, with a regression test. Where many texts overlap densely, the parity count
beyond 48/255 grows on vertical glyph edges only (the check now draws a difference map to show
it): the GPU's multisampling pattern against the reference's 4×4 grid, not missing ink.

### Not done in 26.8

- **Vertical writing** is not supported; **bidirectional text** is by paragraph direction and
  strong-character runs, not the full UAX #9.
- **Hyphenation is a syllable heuristic** for Latin-script languages, not a dictionary.
- **Area type is a rectangle**: no type in an arbitrary shape, no threading between frames
  (29.5's), no columns, no tabs beyond a tab character's advance.
- A run is **shaped once and cut at line ends**: a contextual form across a line break is not
  re-shaped.
- **Font subsetting exists** (`subsetFont`, tested) but nothing exports yet: 26.12 embeds it.
- **Per-character stroke colour** is not a run attribute (fill colour is).
- **Not walked with a screen reader**; the text field, names, roles and keyboard operation are
  tested.

---

## 26.9 — symbols and reusable components

Code: `model/symbols.ts` (the library bound to the tree, resolution, the expanded tree, overrides),
`model/symbolRecords.ts` (the project's library as a project record), `editor/symbols.ts` (make,
place, break, override, redefine), `editor/symbolLibrary.ts` (publishing, usage), the editing
session in `editor/editor.ts`, and on screen `TraceSymbols.tsx` (the Symbols panel) and
`SymbolEditBanner` in `TraceContextBar.tsx`.

### An instance is drawn from its definition, never copied

A symbol is a named **definition**: objects in symbol space, roots without a parent, kept in the
document's `symbols`. A `trace.instance` stores which symbol it shows, its transform, and what it
changes of it — nothing else. So an edit to a definition reaches every instance by being what
they are all drawn from: there is nothing to copy into them, and nothing to get out of step.

Everything that draws, measures or picks works on the **expanded tree** — the document's objects
plus, under every instance, the objects of its definition with the instance's overrides applied.
Those objects exist only there, under ids that name their instance and their path in the
definition (`instance/object`, and `instance/nested/object` through a nested symbol). The scene
index is built over it, so an instance's content is rendered, culled, hit-tested and bounded like
a group's children, and every feature a path or a text has — effects, clips, masks, compound
shapes, type — works inside a symbol without a line of symbol-specific rendering.

What is *stored* stays sparse: 2,000 instances of a 25-path symbol are 2,000 small objects and one
definition, not 50,000 paths (tested). The content is never saved, synced or undone.

**Picking.** A hit on an instance's content is a hit on the instance: it is selected, moved and
arranged as one object. Editing its content directly is refused, with the context bar saying why
(change it with an override, or edit the symbol). An instance is its own selection level — a
dotted frame with a diamond on the symbol's origin, "Instance" in the context bar and in words
for a screen reader, a kind of its own in the Layers panel.

### Overrides

An instance can change four properties of any object of its content — **visibility**, the paint
of the object's **topmost fill**, of its **topmost stroke**, and a text's **words** — and nothing
else: geometry and structure are the symbol's. They are stored **sparsely**: only the properties
that differ, only for the objects they differ on, keyed by the object's path in the definition. A
value equal to the definition's is no override at all — setting it resets the property.

The rule when the definition changes too:

- **an override wins** for the property it sets; every other property follows the definition;
- an override whose object the definition no longer has — or whose object no longer has a fill
  for `fill` to replace — **does nothing, is kept, and is reported** as not applying, with a way
  to clear it. Kept, because undoing the definition's change brings it back to life (tested);
- through nested symbols, an outer instance's override wins over the one the definition gave the
  nested instance, property by property.

The Symbols panel lists the selected instance's content with each overridden property marked in
words and with its own **Reset**, and a Reset all.

### Nesting and cycles

A definition can place other symbols, to any depth. Placing a symbol inside one that it (or
anything it places) contains is **refused when it is placed**, naming the chain — "A symbol cannot
contain itself: Card → Button → Card" — over the 25.6 dependency graph, whose cycle check now
follows symbols as it follows documents. A definition committed with a cycle is refused the same
way. A cycle that arrives anyway, from a merge, is drawn as nothing and said on the instance,
never followed into a stack overflow (tested).

### Editing a definition

Double-clicking an instance, **Edit symbol** in the context bar or the panel, or the command,
opens the definition as the document shown — on one layer, in symbol space, fitted in the view —
with every tool and a history of its own. The drawing waits: nothing is saved or synced from the
session. A banner over the canvas says which symbol is being edited and **how many instances in
how many documents Done will change**, counted as the session opens, before anything is committed.
**Done** (or Escape) commits the new definition as one undoable step; **Cancel** leaves the drawing
exactly as it was, history included.

**Break link** turns an instance into a group of copies of what it showed, overrides applied, in
one step; a nested symbol stays an instance and keeps the overrides the outer one gave it.

### Libraries: the document's and the project's

A symbol is kept in **this document** or in the **project's library**. A project symbol lives in
a project record, as the palette's global swatches do (26.5): loaded once, held in memory, stored
beside the project's documents, announced to every open document in this window at once and to
other windows once stored. An instance of a project symbol draws the record's definition — so an
edit made in one document is in every other the moment it is published, and a drawing opened
later draws it without being rewritten. Each document also keeps a **copy**, refreshed when it
saves: what it draws where the record is not there (exported, or moved to another project alone).

A definition is edited in a document, as one undoable step of that document; after every step —
the edit, its undo and its redo — the project symbols whose copy changed are published. So undoing
an edit of a project symbol undoes it everywhere, as it did it. A project symbol takes the symbols
it places with it into the project.

### Find Usages, and the project graph

A saved drawing's envelope records the project symbols it draws and how many times — instances
inside other symbols' instances included — as `CreativeReference`s with a `symbol` target. Find
Usages reads those envelopes (never opening a drawing), counts the open drawing live, links it all
into the 25.6 dependency graph, and answers with `findUsages` over it: every document and how many
instances in each, and every symbol whose definition places it. The editing session's count is
the same answer.

The **project graph** now has **drawings** and **symbols** as nodes, from the same envelopes and
the project's library, with a *depends on* edge from a drawing to each symbol it places — labelled
with how many times — and from a symbol to each symbol its definition places; every edge says
why it exists. The graph re-reads the envelopes whenever a creative document is saved.

### Sync

A definition is one entry in the document's symbol map: two people editing two definitions keep
both; one definition edited by two at once is the last writer's (a definition is committed whole,
from an editing session). An instance's overrides are a `Y.Map` keyed by path: two people
overriding different objects of one instance keep both; one object's override is the last
writer's. Tested in both delivery orders.

### Measured (the development laptop, Chromium, a development build)

| 50,000 drawn paths | |
|---|---|
| A move of one plain path, in a drawing of 50,000 plain paths | 36.0 ms (the baseline) |
| The same move, the 50,000 paths drawn by 2,000 instances of a 25-path symbol | 34.9 ms |
| A definition edit reaching all 2,000 instances | 46–74 ms (scene), 10–24 ms (display list) |
| The first build of that drawing | 107 ms |

A move elsewhere costs what it costs without symbols: the expansion compares the document with
the last one by identity and, when no instance changed and nothing moved in the hierarchy, carries
the expanded tree over with the changed objects swapped in. A definition edit re-derives every
instance, and reuses the bounds of every content object whose definition object did not change.
Both are held in `editor/symbols.test.ts` against the same drawing without symbols, and against
the document-open budget.

### Found and fixed on the way

- **A double-click never reached the canvas's tools in Chromium**: it reports `detail` 0 on every
  `pointerdown`, so entering a group, editing a text and now editing a symbol by double-clicking
  did nothing with a real mouse. The canvas counts its own presses (`editor/presses.ts`).
- **A layout saved with an environment's own panel took the page down on reload**: the shell
  restored the Symbols panel before Trace had registered it or its words, and rendered its
  fallback with a key that throws in development. A mode panel is now empty until its
  environment fills it (regression test in `CreativeShell.test.tsx`).
- A mask's artwork that was a text was left out of the mask (26.8); it is drawn now.

### Not done in 26.9

- **No symbol sprayer** (the issue marks it optional) and no symbol-level scaling rules (9-slice).
- **Overrides are four properties**: no override of geometry, transform, effects or any fill but
  the topmost; no swapping an instance to another symbol.
- **A graph node opens Trace, not the drawing**: the environment opens on the project's most
  recent drawing, as it does from the switcher.
- **Project symbols across machines**: last save wins, as for the palette, until shared libraries
  (26.13). Two documents open in two windows editing one project symbol at once: the last publish
  wins.
- **Type styles inside a project symbol** resolve against the document it is placed in.
- **The Symbols panel has no thumbnails.** Not walked with a screen reader.

---

## 26.10 — artboards, guides, grids and snapping

Code: `editor/artboards.ts`, `editor/guides.ts`, `editor/align.ts`, `editor/snap.ts` (the
providers), `editor/vectorSnap.ts` (snapping while drawing), `editor/furniture.ts` (the rulers,
guides and the Artboard tool on the canvas); on screen `furnitureOverlay.ts` (grid, guides, smart
guides, rulers), `TraceArtboards.tsx`, `TraceGuides.tsx` (rulers, guides, grid and snapping) and
`TraceAlign.tsx`. The grid's model is the Core's (`services/rulers.ts`).

### Artboards

A drawing has one or more artboards, in an order that is the export order (26.12). Each is a
rectangle with a name, a **bleed** and a **slug** — four sides each, drawn outside it. They are
made by dragging with the **Artboard tool** (Shift+O) or from fourteen **presets** in the
Artboards panel (two screens, phone, tablet, square, portrait, story, A3, A4, A5, Letter, Legal, a
card, an icon); duplicated, renamed, reordered, resized and placed by number, fitted to the
artwork or to the selection, and deleted — a drawing keeps at least one, and an artboard's guides
go with it. Each is one undoable step.

**An artboard is not a page.** It frames part of the canvas; the drawing lives on the canvas, so
an object can sit across two artboards or on none. That is why moving an artboard *with its
artwork* is a choice — the preference "Move artwork with the artboard" — and what moves is what
lies **wholly** inside it, unlocked, at the top of its layer: the rule vector editors settled on.
A duplicate copies that artwork when the preference is on, and always copies the artboard's own
guides. The model — a rectangle, a name, an order, bleed and slug — stays close enough to Folio's
pages (29.2) that the two never disagree about what those words mean, without either pretending to
be the other.

With the Artboard tool: drag on the canvas to make one, drag inside one to move it (Shift
constrains the move to an axis), drag an edge or a corner to resize it — previewed while
dragging, snapping as everything does, Escape cancelling; Delete removes the active artboard, the
one last worked on, which is drawn with handles. Every artboard's name is on the canvas above it.

### Rulers, and coordinates relative to an artboard

The **rulers** run along the top and the left in the document's unit, with ticks kept at least
60 px apart at any zoom (the Core's `ticks`). They count from the **active artboard's top-left
corner** by default, or from the **document's origin**: the button where the rulers meet switches
between the two, and is the way back to either. Every number a person reads or types counts from
the same origin — the Transform fields, the readouts while dragging, a guide's position — while
what is stored stays in document space, so changing the origin moves nothing.

### Guides

A guide is the suite's (25.5's `Guide`: an axis, a position, locked or not) with what Trace adds:
an **artboard** — a guide on one spans that artboard only and moves with it — or none, for a guide
across the document; and one of five **colours**, a UI aid that is never the only thing telling
guides apart (a locked guide is dotted, and every guide is listed in words).

- **From a ruler**: drag out of the top ruler for a horizontal guide, out of the left one for a
  vertical guide; drag one back onto its ruler to delete it. A press on a guide with a Selection
  tool moves it, unless an object is under the pointer. A guide pressed on is selected, and
  Delete removes it when nothing else is selected.
- **By number**, in the Guides panel — the keyboard path, with numeric precision: direction,
  position in any unit from the ruler origin, and the artboard it belongs to or the whole
  document. Every guide is listed there with its position editable, its colour, a lock and a
  delete.
- **From the selection**: at the selected objects' edges and centres, skipping positions a guide
  already marks.
- **Locked** one at a time or all at once — a locked guide is neither moved nor deleted, on the
  canvas or in the panel — and **hidden** all at once. Hidden guides do not snap.

### Grids

A **square** grid — every `spacing` units, each cell divided into `subdivisions` — or an
**isometric** one: lines at 30° either side of horizontal, and verticals. Shown, and snapped to,
separately. The grid is the document's (`settings.grid`), and its model is the Core's
(`GridSettings`, `gridLines` and `nearestIsoPoint` in `services/rulers.ts`), so every environment
with a spatial axis reads the same one. A point being drawn snaps to the lattice an isometric grid
makes; a moved box snaps to its verticals, its only axis-aligned lines. When a grid's minor lines
would be too dense to tell apart, only its major lines are offered.

**The pixel grid**: in Bitmap Preview from 600 %, a line on every whole unit — the pixels Pixel
Preview renders, and where whole-pixel snapping lands.

### Smart guides

While an object is dragged: a line between what lined up — the edges and centres of other
objects, the artboards, the guides — with the word for what it lined up with; an
**equal-spacing** mark when the gap to a neighbour repeats a gap between two others, with the
gap's length; and a readout by the selection — its position while moving, counted from the ruler
origin, its size while scaling. Words and numbers on every mark: none of it is told by colour
alone. Smart guides can be turned off without turning off snapping.

### Snapping: the shared engine, Trace's providers

Every source Trace snaps to is a **provider registered with the shared engine** (25.5):
`trace.objects` (edges and centres), `trace.artboards`, `trace.guides`, `trace.grid`, `trace.pixel`
and `trace.spacing` (equal gaps). The engine owns priority — guide, edge, centre, equal spacing,
grid, then an environment's own kind — the tolerance and the tie-break; a gesture asks it once,
as it starts, for the candidates in view. Trace keeps no snapper of its own.

Candidates come from **what is visible, through the spatial index**, never a scan of the
document: snapping to something off screen is snapping to something the person cannot see, and at
the 25.7 target a scan is a frame each time. At most 4,000 objects' edges and 600 neighbours' gaps
are considered per gesture.

**Preferences**, in the Guides panel: snapping on or off, each source on or off, the tolerance in
**screen pixels** (2–20, 6 by default), and smart guides. **Holding Ctrl — ⌘ on a Mac — suspends
all snapping** for as long as it is held: the modifier the suite registers once
(`SNAP_SUSPEND_MODIFIER`, `tools/shortcuts.ts`) and every environment reads, so it is one key
everywhere. In a browser, with a real pointer: a box dropped four units from another's left edge
landed on it exactly; the same drag with Ctrl held landed under the pointer.

### Align and distribute

The suite's **Align** (25.3's command tool, and its command) opens Trace's Align menu in the
context bar; the same controls are a section of the Properties panel. Six edges; distribute by
left, centre, right, top, middle or bottom, or by **spacing** — equal gaps, or exactly the gap
typed. Aligned to:

- the **selection**'s box;
- a **key object**, which stays put while the others move to it — with "key object" chosen, a
  click on an object already selected makes it the key, drawn with a heavier frame and named in
  the panel;
- the **active artboard**.

Each is one undoable step; the commands (`trace.align.*`, `trace.distribute.*`) are in the
palette. Boxes are the selection frame's, geometric or visual as the person chose (26.2).

### Saving and sync

Artboards — bleed and slug included — guides and the grid are saved and loaded (tested). A
malformed guide is dropped on load rather than failing the document, and a guide whose artboard
is gone becomes the document's. Guides sync as one list, last writer wins, as the artboards do;
the grid with the document's settings.

### Measured (50,000 paths, the 25.7 target)

| | Node (`editor/artboards.test.ts`) | Chromium, a development build |
|---|---|---|
| Gathering the candidates as a drag starts | 25–27 ms (25,401 candidates) | 4.6 ms median, 8.4 ms the worst of seven (25,312 candidates) |
| Applying them on a pointer move, p95 | 6.6–7.1 ms | 2.7 ms |

The first is paid once per gesture, against the selection budget (50 ms); the second on every
pointer move, against pointer-to-mark (30 ms). The test holds both.

### Not done in 26.10

- **No perspective grid** — the issue lists it beside the isometric grid.
- **A rotated view's rulers have no ticks**: there is no horizontal document axis to measure along.
- **Guides sync as one list**: two people adding guides at the same moment keep the last writer's.
- **A guide's artboard is chosen when it is placed by number**; a guide from a ruler is the
  document's, and the panel does not move a guide between artboards.
- **Artboard names as export file names, and export agreeing with Bitmap Preview**, are export's
  (26.12); what 26.10 holds is that whole-pixel snapping and the pixel grid land on the units Pixel
  Preview renders.
- **Align is not on the tool rail**: the rail lists the tools a person holds, and Align is a
  command — in the context bar, the Properties panel and the palette.
- **The view toggles have no default shortcuts** (rulers, guides, grid, smart guides): they are
  commands and the Guides panel's switches.
- Not walked with a screen reader.

---

## 26.11 — colour management and print readiness

Code, in the Core: `services/icc.ts` (profiles, intents, black point compensation),
`services/colorManagement.ts` (a document's colour, the engine, CIEDE2000, plans),
`services/separations.ts` (plates composited, ink coverage), `services/ase.ts` (swatch libraries),
`services/projectProfiles.ts` (a project's profiles). In Trace: `editor/colorConvert.ts` (changes
to a document's colour), `editor/output.ts` (proofing and the output preview, as view state),
`render/separations.ts` (plates from the display list), `render/proof.ts` (the proof's grid) and
`PROOF_FS` in the WebGL renderer, the placement provider in `render/exportRender.ts`; on screen
`TraceColor.tsx` (the Colour and print panel), `TraceOutputLayer.tsx`, overprint and spot tints in
`TracePaint.tsx`, spot inks and `.ase` libraries in the shared `SwatchesPanel`.

### What 25.5 made possible, and what was missing

#155 warns that this subphase is undeliverable if 25.5 chose 8-bit sRGB. It did not: the Core's
colours are floats that carry their space, converted through a connection space, and CMYK was
refused rather than guessed. What was missing was the part that gives CMYK a meaning — ICC
profiles — and that is what 26.11 adds, to the Core, for every environment.

On the way the connection space itself was found wrong: the Core's XYZ and Lab were relative to
D65 while documented as D50. They are D50 now — the ICC connection space, and what CSS Color 4's
`lab()` means — crossing to the RGB spaces with CSS Color 4's Bradford matrices, so a Lab value
typed from a printed colour book means here what it means there. A neutral grey ink space (`gray`:
the amount of black, 0 white) joins them.

### Profiles

`services/icc.ts` reads the profiles a device is described by — input, display, output and
colour-space classes, for RGB, CMYK and grey devices, with an XYZ or a Lab connection space — in
every form the specification gives: a matrix with tone curves, a grey curve, and lookup tables
(`mft1`, `mft2`, `mAB`, `mBA`: curves, matrix, a multi-dimensional grid) with curves as `curv` or
any of the five `para` forms. Device links, abstract and named-colour profiles are refused, by
name. Everything is floating point, in D50 XYZ; a grid is interpolated multilinearly.

**Intents.** Each intent uses its own tables, falling back to the perceptual table, then to the
matrix. Absolute colorimetric restores the media white — the paper is simulated, not mapped to
white. **Black point compensation** (Adobe's, as every colour management module implements it)
maps the source's black to the destination's, for relative colorimetric, and for perceptual where
a version 2 profile is involved. sRGB, Display P3 and the grey tone curve are built in, computed
from their standards. No profile ships ([`colour-licensing.md`](../colour-licensing.md)): a person
adds the `.icc` or `.icm` file to the project, as they add a font (26.8), and every document of
the project can name it.

### A document's colour

A document is **RGB**, **CMYK** or **greyscale** (`settings.color`). RGB colours are made in sRGB
or Display P3. A CMYK document names its **CMYK profile**: what its CMYK numbers mean, and where it
will print. Grey is ink, read through the document's grey profile or the sRGB tone curve. The
**rendering intent** and **black point compensation** are the document's, and say how a colour
that has to change space does. The mode is always in the status bar — "CMYK · Coated FOGRA39" —
and a CMYK document whose profile is not in the project says that its CMYK is shown
approximately, there and in the panel, until the profile is added.

A CMYK document may still hold an RGB colour — pasted, or placed. It converts on its way to print,
through the document's profile and intent, and is marked when it will not print as it looks.

### Nothing converts without saying so first

Choosing a mode, or a CMYK or grey profile, **plans** the change before making it
(`planColorChange`): every colour the drawing holds is reached — fills, strokes, gradient stops,
freeform points, effects, coloured characters, character and paragraph styles, graphic styles,
patterns, symbol definitions and the paints instances override — and the panel says, before
anything changes, what the change is, how many colours change in how many places, how many will
look different, under which intent, and what it leaves alone:

- **spot inks stay inks** — a conversion never turns an ink into a process build;
- **project swatches stay the project's** — a colour that comes from the project palette is shared
  with other documents; converting this one does not change it behind them.

*Will look different* means, on the way to a press, what the press cannot print — its gamut,
judged as the gamut warning judges it; otherwise, what the screen will show differently. A new
CMYK profile can be **converted** to (the numbers change to keep the look) or **assigned** (the
numbers stay and are read through the new profile; the plan says how many colours will look
different). **Convert** or **Assign** makes the change, settings and colours together, as one
undoable step; **Cancel** changes nothing. The intent, black point compensation and the RGB
working space are settings — one step each, converting nothing.

### Spot colours

A swatch can be a **spot ink**: printed on a plate of its own, under its own name, which its colour
— the alternate, in Lab or CMYK — only stands in for. A spot swatch is marked by shape (a dot in
the corner) and in words; two inks of one name are refused. A paint using one carries the ink's
name, alternate and tint, so the ink survives wherever the paint goes; the Colors panel mixes it
by its **tint**. A spot's tint is shown as its alternate scaled (CMYK) or mixed towards paper white
in Lab. Libraries come from the person's own `.ase` files, their spot colours as spot inks. No
named colour system ships ([`colour-licensing.md`](../colour-licensing.md)).

### Overprint and separations

A fill or a stroke can **overprint** (`overprint` on the appearance item): the plates it does not
use keep their ink. A process colour's zero components count as "does not use", as PDF's nonzero
overprint mode has it, so 100 % yellow overprinting cyan prints green.

The **separations** are rendered from the drawing's own display list, once per plate, through a
resolver that answers each colour's share of that plate's ink: the plate is drawn as the paper's
lightness, 1 − ink, so the reference rasteriser's ordinary compositing is the ink arithmetic — a
translucent colour is a translucent amount of ink, a knockout paints paper back, an overprinting
colour is not drawn on the plates it does not use, and a separable blend mode works on the
complements, as PDF defines blending in a subtractive space. Masks resolve through the composite's
colours: what masks is how the artwork looks, on every plate. Tested on fixtures: knockout,
overprint, a spot ink at a tint knocking out and overprinting, opacity as ink, multiply.

The **output preview** (the panel, or the commands) shows every plate printed together, overprints
mixed — the process plates through the document's profile, each spot ink laid over them as a
filter in linear light — or only the plates chosen, a single one in its ink or in black. The
plates are rendered for what is in view once the view rests, at most 900,000 pixels (coarser for a
larger window, and said); while the view moves the last plates are drawn where they belong. The
ink amounts under the pointer are read out, plate by plate and in total.

### Ink coverage

The total of the plates is measured over what is rendered: the most ink anywhere, and the share of
the inked area over the **total ink limit** — 240 % to 340 %, 300 % by default. **Mark where it is
over** hatches those pixels: a pattern, not a colour.

### Out of gamut, and soft proofing

A colour is **out of gamut** when its colorimetric round trip through the output profile moves it
more than ΔE2000 2 (`GAMUT_TOLERANCE`). The colour editor says so in words beside any colour that
will not print as it looks.

**Proof colours** shows the artwork as a printing condition would print it — the document's CMYK
profile or another of the project's, under its own intent, with the paper and the ink's black
simulated or not. The proof is a function from the screen's colours to the press's, baked into a
17-point grid that the GPU looks every pixel up in as it presents the view: proofing costs one
texture read per pixel and nothing per object, so pan, zoom and edit stay at full speed. With the
**gamut warning** on, what the press cannot print is hatched. While proofing, the cached view is
rendered over transparency and the window's background laid under it, so only the artwork and its
paper are proofed. A banner over the canvas and the status bar say the proof is on, and that it is
a preview: the document is not touched.

### Trapping: a decision

**Lattice does not trap**, and will not. Trapping depends on the press, the substrate, the inks and
the screening — knowledge the printer's RIP has and a drawing does not — and a trap baked into the
artwork is wrong for every press but the one it was made for. What Lattice does instead: it keeps
overprint exactly as set — the means a designer has to build a trap by hand, an overprinting
stroke — and previews it; and the PDF/X output of 26.12 will declare that no trapping was applied
(`Trapped: False`), so the RIP traps. No automatic traps, no trap presets, no spreading or choking.

### Converting on export, and on placement

Export is 26.12's; its encoders will convert through this engine and say what they did, as
everything here does. **Placement** (25.6) is here: a placing environment asks the render contract
for a document in its own colour (`RenderRequest.color`), and a CMYK destination gets
**separations** back — its process plates and every spot ink as a plate of its own — with a
**statement** of every conversion made: RGB colours converted into the destination's profile under
its intent, CMYK numbers kept (as print workflows keep them), spot inks kept as inks. A screen
destination gets pixels and the same kind of statement. Tested through Trace's provider.

### One implementation, shared with Forge

Everything that converts, separates, proofs or measures is in the Core; Trace resolves through it
and has no conversion of its own. `modes/crossModeColor.test.ts` holds Trace to the answers a
second environment — shaped as Forge's colour management (28.10) will be: pixels, through the Core
alone — gets for the same colours: the same inks, the same screen colour, the same refusal without
a profile.

### Measured (the development laptop, Chromium, a development build)

| | |
|---|---|
| The proof's grid built (17³, a printing profile) | 16 ms; applied per pixel by the GPU as the view is presented |
| 50,000 objects in 50,000 distinct CMYK colours, compiled through the profile | 58–104 ms the first time (every colour converted), 21 ms after — the same as RGB |
| Converting those 50,000 colours to CMYK, planned / committed | 122 ms / 413 ms |
| Separations of the view, 456 × 430 px | 28 ms for five objects; 503 ms at 50,000 paths |
| A 17-point CMYK → Lab table against the press it was built from (ΔE2000) | mean < 0.5, 95th percentile < 1, worst < 2.5 (heavy shadows) |
| A colour separated and printed again (ΔE2000) | mean < 0.5, 95th percentile < 1.5, worst < 3 |

In a browser, CMYK colours converted from RGB displayed through the profile within about 1/255 of
the originals inside the gamut; GPU against the reference rasteriser, proof off: no pixel beyond
48/255.

### Found and fixed on the way

- **The Core's XYZ and Lab were D65**, documented as D50; D50 now, with the Bradford adaptation.
- **The gamut hatch covered the pasteboard** — the window's dark grey is outside any press's
  gamut: the proof now applies to the artwork over transparency.
- **A plan counted a mid grey as looking different**, because black point compensation lifts it on
  its way to the press; it counts what the press cannot print.
- **Choosing a CMYK profile for an RGB document was recorded as a conversion**; it is a setting.
- **The process plates were named in English** in Italian.
- **A drawing in 50,000 CMYK colours compiled at twice the cost of RGB**: every lookup built a
  string key. Colours are looked up by object first.
- A file's bytes are read through `FileReader` where `Blob.arrayBuffer` is missing.

### Not done in 26.11

- **No named colour library ships**, and none can be bought inside Lattice (licensing).
- **The RGB working space is sRGB or Display P3**: an RGB profile (Adobe RGB, ProPhoto) added to
  the project is kept but is not a working space.
- **A gradient's spot stops separate as process**; a spot tint is a solid paint's.
- **Non-separable blend modes** (hue, saturation, colour, luminosity) are applied plate by plate in
  separations — an approximation.
- **Opaque inks** (metallics, white) are simulated as transparent filters in the overprint preview.
- **The output preview is the reference rasteriser's**, after the view rests (half a second at
  50,000 paths), not live while dragging.
- **Proofing starts from the screen's sRGB render**: a Display P3 colour is proofed as clipped to
  sRGB.
- **No DeviceN or multichannel** (Hexachrome and the like), no ink manager aliasing a spot to
  process.
- **ICC**: no device links, abstract or named-colour profiles; version 4's chromatic adaptation
  tag is not read (D50 assumed); grids interpolate multilinearly, not tetrahedrally.
- **Placement into Folio**: the contract is ready; Folio (29) is not yet there to consume plates.
- Not walked with a screen reader.


## 26.12 — import and export

Code, in the Core: `services/exportPipeline.ts` (targets, fidelity notes, preparation, progress),
`services/exportJobs.ts`, `services/exportNaming.ts`, `services/exportPresets.ts`,
`services/pdf/` (`pdfWriter.ts`, `pdfReader.ts`, `preflight.ts`, `pdfFonts.ts`), `services/png.ts`,
`services/rasterEncode.ts`, `services/iccWrite.ts`, `services/images.ts`, `services/subsetWasm.ts`;
on screen `ExportDialog.tsx` and `ExportJobsTray.tsx`. In Trace: `io/` — `fidelity.ts` (the table
and the census), `exportPrep.ts` (targets compiled through a recording resolver), `pdfExport.ts`,
`svgExport.ts`, `rasterExport.ts`, `pathOut.ts`, `textRuns.ts`, `formats.ts` (the descriptors),
`svgImport.ts`, `pdfImport.ts`, `pdfFunctions.ts`, `pathIn.ts`, `cssColor.ts`, `exportFixture.ts`;
`editor/importOps.ts`; the `trace.image` object (`model/types.ts`, `render/displayList.ts`,
`render/softRaster.ts`, the GPU's image textures); `TraceImportDialog.tsx`.

### One pipeline, the drawing as the canvas draws it

Every export starts from the **display list** (26.1) — the effected geometry, compound shapes,
symbols' content, clips and masks, exactly what the canvas draws — compiled for one target: an
artboard, the whole drawing, or one object as an asset. It is compiled through a **recording
resolver**: it answers every colour as the screen would, and remembers what each answer came from —
a CMYK colour's own numbers, a spot ink's name and tint, overprint. A print exporter looks a drawn
colour up and writes its source. The same target compiles node for node the same shape through any
resolver — compiling never looks at a colour to decide what to emit — so a plate's version of any
node can be found by its place in the list.

### The fidelity contract

`io/fidelity.ts` holds, as data, what each format does with each feature — native, outlined, drawn
as pixels at a stated resolution, converted, expanded, embedded, lost — and
[`file-formats.md`](../file-formats.md#vector-drawings-trace) prints it; a test holds the two to each
other, word for word. The exporters decide through the same functions (`strokeFeature`,
`paintFeature`, `layerFlattened`, `drawFlattened`), and the **census** that counts what a drawing
holds is the one both the dialogue's statement and the export's own notes come from: tests export
the fixture drawing with every option and assert the notes said before equal the notes after. A
note can **block**: a print PDF without the document's CMYK profile, or a raster image too large to
make, is said and not started.

### PDF

**Screen** is RGB, as the canvas shows it. **Print** is PDF/X-4: every colour in process inks
through the document's profile (CMYK numbers kept, grey as black ink), spot inks as Separation
colour spaces with their CMYK alternate, overprint as `OP`/`op` with nonzero overprint mode, the
profile embedded as the GTS_PDFX output intent, trim and bleed boxes, `Trapped` False, the PDF/X-4
identification in Info and XMP. The file **passes a PDF/X-4 preflight** for the declared profile —
`services/pdf/preflight.ts` reads it back the way a printer's software does: version, encryption,
identification, trapping, output intent and its profile's bytes, boxes, every font embedded, no
device RGB anywhere in a CMYK file.

Native: paths and fill rules; strokes PDF's own stroke draws — centred and uniform, in any paint, a
gradient or a pattern through a pattern colour space; linear and radial gradients as shadings,
their transparency as a luminosity soft mask; patterns as tiling patterns whose cell holds every
tile reaching into it; clipping groups; opacity and blend modes as transparency groups; **opacity
masks as luminosity soft masks** (backdrop black when the mask clips, a transfer function when it is
inverted); **knockout and non-isolated groups as PDF's own**; text with its fonts embedded; placed
images as image XObjects — a JPEG on screen as the JPEG it was.

Drawn as pixels, at the export's resolution and said: raster effects, conic and freeform gradients.
**For print each is drawn ink by ink**: the target compiled once per plate (26.11's plate
resolvers), the node rendered on each, the image's channels the inks — a black shadow stays black
ink, a spot ink stays its own channel (a DeviceN image, with a PostScript tint transform to its
CMYK alternate). Its opacity and blend mode are applied as it is placed.

**Text** is set as text from the object's first fill — so the words are in the file once,
selectable and searchable — glyph by glyph where the canvas placed it, a Type0 font over a CID
TrueType font addressed by glyph id, with a ToUnicode map. *Subset* embeds the glyphs used with
their ids kept; *live* embeds the whole face; both as a **static instance at the weight drawn** (a
variable face pinned through HarfBuzz's instancer). A face whose OS/2 `fsType` forbids embedding
is drawn as outlines, and the export says so. *Outlines* writes no font.

`jspdf`, already a dependency, was assessed first, as #156 asks: it is a document generator — no
Separations, no output intents, no overprint states, no PDF/X structure — and adding them means
writing PDF objects around it anyway. The Core writes PDF directly; Folio's (29.13) will be the
same writer with its own profile.

### SVG

An artboard a file, in the artboard's coordinates; layers are named top-level groups. Native: paths,
strokes in any paint, solid colour, linear and radial gradients (their own stops when they mix in
sRGB, the ramp sampled at 33 stops when they mix in another space — the same gradient), patterns,
clip paths, luminance masks (an inverted one through a colour-matrix filter), opacity and
`mix-blend-mode`. The **stance on what SVG cannot say**: SVG filters render differently in every
viewer, and a group that clips, masks or fades is always isolated — so raster effects, knockout and
non-isolated groups, conic and freeform gradients are drawn as an embedded PNG at the stated
resolution, never approximated without saying so. CMYK and spot colours become the sRGB they look
like; overprint is lost. Text: *live* writes each cluster where the canvas placed it, naming the
font; *subset* embeds the characters used as a web font, a static instance; *outline* draws the
glyphs.

### Raster

PNG, JPEG and WebP of an artboard or an asset, at a resolution in pixels per inch, by the
**reference rasteriser** the canvas is held to — raster effects at the document's raster
resolution (26.6). An image up to 2048 pixels a side is drawn in one piece; a larger one in tiles,
each with a margin as wide as the widest effect reaches, **placed on the effects' own pixel grid**
(tile and margin a whole number of effect pixels), so every tile resamples its effects alike and no
seam shows — a test compares a tiled 2222 × 1667 export with the same picture drawn in one piece.
**Display P3** is drawn in P3 — colours resolve into it, blending happens there — and the file
carries a Display P3 profile the Core writes from the published primaries. PNG is the Core's own
encoder (its colour space and resolution said in the file); JPEG and WebP are the browser's, tagged
by the Core when P3.

### Placed images

A `trace.image` points at bytes in the project's blob storage under their content hash —
**embedded**, the drawing's own copy, or **linked** to a version of an asset in the project's library
(status and update are 26.13's). It is drawn as a **paint** both renderers already knew how to
sample: the image's pixels over its rectangle, bilinear, premultiplied (the GPU uploads a
premultiplied, mipmapped texture, halved until it fits). Picked and measured by its rectangle; its
opacity, blend mode and raster effects are an appearance like any object's. On a plate, an image is
its inks through the document's profile; in Display P3, its P3 numbers. Until its pixels arrive it is
a pale rectangle, and the canvas draws it again when they do.

### Import

**Import…** (`Ctrl/Cmd+Shift+P`, Place) brings in SVG, PDF — an Illustrator file with PDF content
is one — and images, as one group named for the file, placed where the person is looking, as one
step one undo takes back, and then says **how faithfully** it came in: *as it was*, *with changes*,
or *with parts left out*, and which. A file dropped on the canvas comes in the same way, with the
dialogue's defaults, where it was let go (37.22).

**SVG** is read the way a browser reads it: presentation attributes, the file's own style sheet
(classes, ids, tags), inline styles, inheritance, `currentColor`. Every shape becomes a path in
document space, its transforms applied, its stroke width scaled with it (a `non-scaling-stroke`
already is Trace's kind); groups become groups, `clip-path` a clipping group whose clip is the union
of the clip path's shapes, `mask` an opacity mask; gradients become Trace gradients in the object's
paint box; simple patterns become Trace patterns; a blur or a drop shadow — the filter primitive, or
the offset-blur-merge most editors write — becomes an effect; `use` and `symbol` their content;
embedded images placed images; text live text. Whatever does not come across is counted and said.

**PDF**'s content stream is interpreted: paths and their painting, clipping as clipping groups,
**soft masks as opacity masks**, **CMYK as CMYK, Separations as spot inks with their alternate —
from Type 2, 3, 0 and PostScript calculator functions — and overprint as overprint**, so a print file
opens with its numbers. Axial and radial shadings become gradients, coloured tiling patterns
patterns, images placed images (a JPEG as itself; raw samples through their colour space, decode
array and soft mask), forms their content with the graphics state they were drawn in, transparency
groups groups. Text is live text in the family its font names (`ABCDEF+Inter-SemiBoldItalic` is
Inter, 600, italic), glyphs joined into lines — kerning, word spacing and `TJ` adjustments read, a
gap of a fifth of an em a space. Pages are chosen, and may each become an artboard.

**Images** are placed at the size their own resolution gives them (a PNG's `pHYs`, a JPEG's JFIF
density), embedded or linked.

**Fonts** referenced by imported artwork are named, not installed: a family the project does not have
is shown in a fallback and reported as missing (26.8). Fonts embedded in a PDF are not added to the
project — a licence that allows embedding a font in a document does not allow installing it.

**EPS**, in either direction, is not justified: it is a PostScript program with no transparency,
reading it would mean an interpreter, and PDF/X-4 is what a press asks for instead.

### The dialogue, presets, names, jobs

The shared export dialogue (25.5's shape, `components/creative/ExportDialog.tsx`) is the same in
every environment: the formats an environment registers, each format's options as it declares them
(with a sentence per choice where the choice has consequences — a text option's licensing, a
profile's meaning), what to make a file of (every artboard, the one being worked in, a choice, or
the selected objects as assets), file names from a template, the project's presets, and **what this
export changes, said before it runs**. Export starts a background job and closes the dialogue: the
jobs tray follows it with real progress (or a pulse when the encoder cannot say), lets it be
cancelled, and the file downloads by itself when it is done — the job is the Core's, so leaving the
environment does not end it (#98).

### Measured (the development laptop, Chromium, a development build)

| | |
|---|---|
| The fixture drawing (two artboards, every feature) to screen PDF, both pages, zipped | 0.45 s, 47 KB and 3.5 KB, an Inter subset of 17 KB |
| The same, print PDF/X-4 at 300 ppi for what must be pixels | 1.2 s; preflight passes for the declared profile |
| One artboard to PNG at 600 ppi (3333 × 2500, tiled) | 9.2 s, progress reported per tile |
| The exported SVG drawn by Chrome against the reference rasteriser | 0.5% of pixels beyond 32/255, all at edges |
| The exported PNG drawn by Chrome against the reference rasteriser | 0.03% beyond 32/255 |
| GPU against the reference rasteriser on a placed image at 98% | 0.1% beyond 48/255 |
| The fixture through SVG and back, and through PDF and back (tests) | under 2% and 3% of pixels beyond 32/255 — edges, re-laid text, the knockout's overlap |

### Found and fixed on the way

- **The soft renderer's raster effects depended on the surface's size**: an effect is resampled
  between the view's grid and the raster grid by the surface's own width, so a tile with a margin
  drew a shadow a fraction of a pixel off; tiles are now placed on the effects' grid.
- **A native PDF stroke was drawn through the object's transform**, scaling its width — Trace's
  stroke widths are document units, measured in document space; the path is written in document
  space now. Gradient and pattern strokes were first outlined while the table said native; they are
  native now, through pattern colour spaces.
- **PDF and SVG text set every fill of a text object as text**: only the first is now, the others
  outlines over it, so the words are in the file once.
- **`Blob.stream` is missing in the test DOM**: Flate goes through streams the platform has, not
  through a `Blob`.
- **jsdom's `IndexedDB` is missing** too: an image's original bytes are read without throwing when
  the store cannot be reached.
- A negative zero in a stored transform; the PDF page names in English in Italian; the Italian
  agreement of the overprint note.

### Not done in 26.12

- **No EPS**, by decision; Illustrator files only with their PDF content.
- **Imported text is laid out again** by Trace; PDF-embedded fonts are not installed.
- **PDF import**: no knockout groups (composed as ordinary groups), Type 3 text, text used as a clip,
  annotations or form fields, JPEG 2000 / JBIG2 / CCITT images, LZW streams; DeviceN colours come in
  as their alternate; an alpha soft mask is read as a luminosity one.
- **SVG import**: filters other than a blur and a drop shadow, markers, external images, a gradient's
  repeat or reflect, a radial's off-centre focus, patterns in object-box units or with a view box,
  CSS selectors richer than classes, ids and tags, `foreignObject`, animation.
- **Flattening** is one resolution per export; overprint inside a flattened area is not kept, and a
  flattened group meets what is beneath only through its opacity and blend mode. Images are at most
  10,000 pixels a side in PDF and SVG, raster exports at most 40 million pixels.
- **Linked images**: status, staleness, relink and update are 26.13's.
- **JPEG and WebP** need the browser's encoders.
- **Export for Lattice-internal use** is the render contract's placement (25.6, 26.6, 26.11), not a
  file: a Trace drawing placed in Folio or Flux is linked, not exported.
- Not walked with a screen reader.

## 26.13 — collaboration, linked assets and the project graph

Code, in the Core: `services/collaboration.ts` (the sync provider, honest status, presence, follow,
an in-memory network for tests), `services/comments.ts` (anchors on objects, points and areas),
`services/versions.ts` (the version policy and sources), `services/assets.ts` (the library, kept
and shared), `services/projectPalette.ts` (`RecordShare`: project records carried by the room); the
shared `LinksPanel` with details and actions; `core/document.ts` (`meta.sync`). In the app, over
what it already runs: `lib/crdt/creativeDocs.ts` (each creative document a subdocument of its
project's content doc; presence, comments, versions and records wired to the existing services),
`liveblocks.ts` (subdocuments loaded before the attachment, the backend's update origin),
`PresenceService` (`creative` presence), `CommentService` (`canAdd`/`canResolve`/`canRemove`, the
`creative` target), `VersionHistoryService` (`registerVersionTarget`, previews, `dataOf`), the
graph (`creative-asset` nodes, explained edges). In Trace: `model/diff.ts`, `model/rebase.ts`,
`model/references.ts`, `model/crdt.ts` (a cheaper local commit), `editor/collab.ts`,
`editor/comments.ts`, `editor/versions.ts`, `editor/links.ts`; on screen `TracePeople.tsx`,
`presenceOverlay.ts`, `commentsOverlay.ts`, `TraceComments.tsx`, `TraceVersions.tsx`,
`TraceLinks.tsx`.

### A drawing is a subdocument of its project's room

Every project already has one Yjs content document that every transport the app has syncs —
IndexedDB, the cross-tab relay, the Liveblocks attachment. A drawing's shared state lives *under*
it as a Yjs **subdocument**, keyed by the drawing's id: the content doc carries a reference, so a
board or a note never loads a drawing's geometry, and the drawing is loaded when it is opened and
released — Yjs swaps in an unloaded placeholder — when it is closed. The subdocument gets what the
room's own documents get: its own IndexedDB store, scoped per account; its own cross-tab channel;
and, being in the same room, the Liveblocks provider's subdocument sync under **the same
server-enforced ACL** — no creative-specific room, permission or endpoint exists. Liveblocks' Yjs
provider picks up a subdocument only as it loads, so the attachment announces the ones already
loaded when it arrives. **Until 45.1 none of this reached Liveblocks**: the subdocument's guid was not
a UUID, which the backend refuses; nor was a drawing listed for anybody but its author. See
collaboration.md.

At the 25.7 target the representation chosen in 26.1 for the merge costs, measured in Node: seeding
50,000 paths 0.43 s, 227 MB of heap, an encoded state of 38.7 MB, loading it back 1.4 s and
projecting it 0.3 s. That is the reason it is a subdocument and not a map in the room: the project
would otherwise pay it on every surface.

### Binding: seed, adopt, replay, or write in

The drawing is shown and editable from its stored copy at once; the shared state loads behind it,
waits briefly for the backend's copy, and then:

- **nothing there yet**: this drawing seeds it;
- **something that has seen everything the stored copy was saved from** — a save records the
  shared state's vector in the envelope (`meta.sync`) — or a document saved before there was a
  shared state: the shared state is the drawing, and **what was edited here before it arrived is
  replayed onto it**;
- **something that has not seen all of the stored copy**: the stored copy holds work that never
  reached the shared state — saved on a device realtime did not reach, brought by the Drive mirror —
  and it is **written into the shared state**, field by field, as edits made here.

Either way the result goes through the shared state, so every client converges on it; and only the
*difference* is applied to the drawing already drawn, so a drawing that is the same keeps its
objects and its scene.

### What two people editing one thing get

The merge policy is the representation (`crdt.ts`, 26.1): one Yjs map per object, its fields in
keys merged independently, a path's geometry as atomic subpaths, a text's content as a `Y.Text`, an
instance's overrides by object. A move and a recolour of one path keep both; two subpaths of one
path edited at once keep both; two people rewriting **the same subpath** get one author's whole
subpath, never anchors of both — the tests assert the result is well formed; two people typing into
one text keep both their words; a child added to a group somebody else deleted appears in the first
layer, the same on every client. A remote change arrives as a projection of the objects it touched:
a deleted selection is dropped, the caret stays with the words it was among, a path being drawn that
was deleted stops being drawn.

### Undo takes back only what is still yours

The history was already per person (25.5): a collaborator's change is nobody's undo step here. What
26.13 settles is *what* an undo applies: an entry's inverse narrowed, field by field on the fields
the shared state merges by, to the fields that still hold the value the step left — a field a
collaborator wrote since keeps their value, which is Yjs's own UndoManager rule ("the item conflicts
with a change from another client"). A path's geometry is taken back subpath by subpath, a text's
content by the step's own run of characters when a colleague's typing is elsewhere in it, overrides
and symbols one by one. What the step created is removed whatever was done to it since; what it
deleted comes back under its old parent, or in the first layer if the parent has gone. Alone, every
field still holds what the step left, so the narrowing changes nothing — undo behaves the same alone
and in company, as `creative-core.md` §7 requires (`model/rebase.ts`, `rebase.test.ts`).

### Presence and following

Each session announces, through the project's presence heartbeat every transport already carries,
what it has selected in which drawing (up to 200 ids, the full count and the bounds), where its
pointer is and the rectangle it sees. The canvas draws collaborators' pointers and selections into
the 2-D overlay with the editor's own marks — a rendering concern, a few strokes per person whatever
the drawing's size — each with a **name tag**, their selection **dashed** where one's own is solid
with handles: never colour alone. The people are buttons at the right of the context bar, initials
and name; pressing one **follows** their view — this view fitted to what theirs shows — with a
banner saying whose view it is, until one moves the view oneself. Present hides the pointers, as
25.9 decided. What carries a change made here is in the **status bar**: *Live*, *Connecting…*,
*Offline · 3 changes waiting to be sent*, *This browser* when the build has no realtime backend,
*Not signed in*, *No realtime access* — a word, and a warning glyph when nothing reaches anybody.

### Comments

A comment on a drawing **is** a Lattice comment thread — the same service, mentions, notifications,
assignment and role rules — of a new target type, `creative`, whose anchor says where: **on an
object** as fractions of its bounds, so the pin follows it as it moves, scales or is reshaped; **on
a point** or **on an area** in document space, the area-comment precedent on a drawing. When the
object is deleted the comment is **detached**, not lost: shown where it was placed, its pin with a
broken rim, its thread saying why — and attached again if the object comes back. The Comment tool
(Shift+C; C is the Scissors, as in the vector editors) is not an edit, so a commenter comments in
Review: a click on an object, a click on the canvas, a drag for an area, then the composer. Pins are
numbered as the Comments panel lists them, dark on light or light on dark so they read on any
artwork; the panel says where each one is in words and shows it on the canvas. Who may add, resolve
or delete is the comment service's answer (`canAdd`, `canResolve`, `canRemove`), never restated.

### Versions

On the version history every other kind uses, as a `creative` target: an open drawing captures and
restores itself, a closed one is captured from its store. Versioning is a *specialised* service
(25.5): the API is shared, the policy is the environment's, and a vector drawing's policy grows with
the drawing — a version is the whole drawing, tens of megabytes at the 25.7 target:

| drawing | an automatic version once there have been | and at least |
|---|---|---|
| under 10,000 objects | 25 committed steps | 10 minutes since the last |
| 10,000 – 50,000 | 100 steps | 30 minutes |
| 50,000 and more | 100 steps | an hour |

The policy only says a version is due; `AutoSnapshot` takes it at its next pass. A version carries
the drawing as stored, **a preview** of its artboards (240 × 160, by the reference rasteriser; none
past 20,000 objects, where drawing one would hold the page for seconds) and what changed since the
last version in words — added, removed, changed objects, or the drawing's size for its first.
Restoring asks first, keeps the drawing as it is now as a version, and is **one step** this person
can undo, written through the shared state: everyone in the drawing lands on the restored drawing.
A body larger than the history mirrors into the room stays on the device that took it, and the list
says so.

### Linked files and symbols

The project's library of linked files (25.5) is **kept** now — it was memory only — one record per
project. A placed image linked from it has its status in the shared words of 25.6: *current*,
*modified at the source* when the file has a newer version, *missing* when the file's record or its
bytes are gone. The Links panel is the shared presentation, with a line and actions per row:
**update** (to the newest version, filling the frame the placement has), **update all** in one step,
**relink** to another file, **embed** — the drawing's own copy, the explicit flatten 25.6 allows; a
project symbol's stored copy is updated likewise, and one the library dropped can be **kept** as the
drawing's own. The Assets panel lists the library: place a file, bring in a new version — after
which every placement of it, in every drawing, is *modified at the source* until updated. The
envelope records the files a drawing links to, at the oldest version placed, so Find Usages and the
graph know without opening it. A placed Forge composition is a document link of the same shape;
Forge is phase 28.

### The project's libraries, shared

`ProjectRecords` — the palette, project symbols, linked files, graphic styles, export presets, the
fonts and profiles lists — are carried by the project's room as one value each, so an edit on one
machine reaches every machine in the project at once; the room's copy wins over a machine's own, a
machine's seeds the room when the room has none, and a record is opened only once the room has
loaded what this machine holds of it. A record is replaced whole, last writer wins, as before; the
difference is that the last write now reaches everyone as it happens.

### The project graph

Drawings (26.9) now draw, besides the symbols they place: a node per **linked file** of the library,
an edge from every drawing linking it — labelled with the version placed, `v1 → v2` and
`stale: true` when the file is newer — and edges to the drawings a drawing places. The inspector
explains them with the creative origin and the relationship kind.

### Offline

Edits made offline are in the subdocument's IndexedDB store at once and reach the backend when the
connection returns: Yjs exchanges state vectors and each side sends what the other lacks — the
Liveblocks provider does exactly that on every sync. The tests disconnect a client, edit on both
sides — new objects, renames, the same path, the same text — reconnect and assert both converge with
nothing lost, and that the status said *Offline* and counted what was waiting meanwhile.

### Permissions

None of Trace's own. The shell's write permission is the project role through `permissions.ts`, as
every surface's is: a viewer or a commenter is in Review whatever they pick. Who may comment and
restore is the comment and version services' answer. Liveblocks enforces the role on every write
(the content room is the editors'). A test scans Trace — model, editor, components — for the role
machinery and role names, and fails if it finds any.

### Measured (Node, the development laptop)

| | |
|---|---|
| A collaborator's single edit arriving at 50,000 paths | ~115 ms, of which projecting the shared state ~25–30 ms — the rest is the scene brought up to date, the engine's cost alone as in company |
| One's own single edit going out at 50,000 paths | ~110 ms, of which writing the shared state 0.3 ms |
| A selection of 10,000 announced as count and bounds | ~7 ms |
| Following a view as it pans | under 0.02 ms |
| Seeding the shared state from a 50,000-path drawing (behind the shown drawing) | 0.5 – 1.7 s, as loaded as the machine was |
| A second client joining that shared state (exchanging it, projecting 50,000 objects) | 3 – 4.5 s, behind the drawing it has already shown from storage |

### Found and fixed on the way

- **The shared state's local commit copied a fifty-thousand-entry map four times** for a one-object
  edit; it now takes the patch already applied, collects a removal's subtree only when there is one,
  and keeps the objects that decode to what the edit made — 109 ms to 0.3 ms at 50,000 paths.
- **A 26.10 timing test measured snapping's first, cold gather once**: under a heavier module graph
  its first call was 30–40 ms slower while every warm call was identical, so a single cold sample
  was measuring the JIT and the collector; it takes the quickest of three and times moves after a
  few untimed ones, as the 26.9 test learned to.
- **A panel's visually hidden legend escaped its panel** (absolutely positioned, contained by an
  ancestor outside the panel's scroll) and made the page taller than the window, so focusing the
  canvas scrolled the whole shell under the pointer — in a window of an ordinary height. Panel bodies
  now contain what they position, and the canvas is focused without scrolling.
- The Liveblocks provider applies the server's updates with the origin `"backend"`, not with itself:
  registered, so they are not counted as this client's pending work.
- A 26.9 timing test minted two thousand instance ids in one millisecond and collided about one run
  in thirty: they have ids of their own.
- The comment service's own rules for who may resolve and delete are its methods now, so no surface
  restates them.

### Not done in 26.13

- **Not exercised against a live Liveblocks backend** in 26.13; walked by two people in 45.1. The subdocument
  path is the provider's documented one (a handler per loaded subdocument, synced by guid in the
  same room), read in its source; the tests run two and three clients over an in-memory network that
  reconciles by state vectors, and the browser verification ran two tabs over the cross-tab relay.
- **Per-anchor merge** stays rejected (26.1): two people editing the same subpath at the same moment
  get one of them.
- A comment's detached position is where it was placed, not where its object last was.
- **A remote edit at 50,000 paths costs the scene update** (~100 ms): incremental scene work is
  26.14's.
- **Records** (palette, libraries) merge whole, last writer wins; two people editing two swatches of
  one palette at the same moment keep one edit.
- Presence is only as live as the presence transport: a background tab's heartbeat slows, and its
  person can drop off the list until it is in front again.
- **Placed Forge compositions** are library files Forge publishes (28.14); a drawing placing a Forge picture as a
  document through the render contract is not built. Version history across projects, and a version's
  diff drawn on the canvas rather than listed, are not here.
- Not walked with a screen reader.

---

## 26.14 — performance, QA and production hardening

Code, in the Core: `object/tree.ts` (a tree records the steps that made it — `changesBetween`,
`childIdsOf`, the child index carried over an insert or a removal, key-list copies, read-only
preview overlays), `core/persistence.ts` (payloads stored as JSON text; `DamagedPayloadError`),
`perf/memory.ts` (`MemoryWatch`, `creativeMemory`, `OutOfMemoryError`, `heapSample`),
`shell/statusBar.ts` (the `core.memory` slot), the export dialogue (new jobs held while memory is
critical), `lib/id.ts` (ids unique however many are minted in a millisecond). In Trace:
`model/scene.ts` (the scene index revisits an edit and keeps the damage), `render/frame.ts`
(`frameContent`), `render/gl/glRenderer.ts` (a changed place redrawn in the cached view, a slow
whole view drawn a slice per frame, `relieve`, out-of-memory detection), `editor/kept.ts` (the
drawing kept while Trace is away), `editor/editor.ts` (standby binding, `trimHistory`,
`markOpen`), `geometry/path.ts` (`cornerTangents`); `scripts/bench-trace.mjs` and
`docs/benchmarks/trace.jsonl`. Tests: `productionGate.test.ts`, `traceAccessibility.test.tsx`,
`traceFailurePaths.test.tsx`, `editor/lifecycle.test.ts`, `editor/traceBenchmarks.test.ts`,
`render/gl/glRenderer.test.ts` on a counting WebGL2 fake (`render/gl/fakeWebGL.ts`),
`model/sceneIncremental.test.ts`, `render/regionCompile.test.ts`, `perf/memoryWatch.test.ts`.

No new features: everything here is how fast, how safely and how honestly what 26.1–26.13 built
behaves.

### What it was held to, and where Trace is

| Criterion (#158) | Where it stands |
|---|---|
| Every 25.7 vector target met and recorded | Met for pan and zoom, pointer to mark, selection, tool switch and environment switch, measured in a browser at 50,000 paths and recorded. **Not met for document open**: a 50,000-path drawing is ready 3.3–4.6 s after it starts opening in a production build, before its first frame (the engine's share alone 1.7 s in Node) — see [Measured](#measured-the-development-laptop-2614). |
| All eight 25.8 harnesses run against Trace | `productionGate.test.ts`, below. |
| Zero memory growth over 100 open/close/switch cycles | 310 cycles, every editor collected, every GPU object deleted, the heap flat (`lifecycle.test.ts`). |
| Every failure path has defined, tested behaviour | Six paths, one test file (`traceFailurePaths.test.tsx`), below. |
| Full keyboard operability, automated and a checklist | The automated half passes (`traceAccessibility.test.tsx`); the checklist is in creative-testing.md. **It has not been walked with a screen reader** — that needs a person with one. |
| EN and IT complete | The Trace catalogue is typed by the English one, every control named in both, the i18n gate at its ceiling. |
| The compatibility corpus covers every shipped version | Trace has written one payload schema; the corpus holds documents written by the builds of 26.1, 26.5 and 26.9 themselves, everything at once, and a damaged one. |
| Limitations stated honestly | [`limitations.md`](../limitations.md#creative-suite--trace-forge-folio-flux), rewritten for 26.14. |
| Stage labels accurate | 26.1 alpha, 26.2–26.14 beta. Trace is **not** `stage: stable`: of the seven conditions creative-testing.md sets, the open budget and the screen-reader walk are not met. |
| Benchmarks recorded over time | `npm run bench:trace`, appending to `docs/benchmarks/trace.jsonl`. |

So 26.14 leaves Trace a beta with every engine-side budget met but one, and the reasons for both
gaps written down. It stays unoffered in production builds (`released: false`): offering it is a
decision for whoever owns the release, with this table in hand. (The owner took it in
[36.16](#3616--the-release), with both gaps still open.)

### An edit costs what it touched

At 50,000 paths in 26.13, one object moved cost a tenth of a second before anything was drawn —
the scene index built again, the display list compiled again, the view drawn again — and a drag
was one such edit per frame: 400–700 ms a frame in the browser. 26.14 made each of the three
follow the edit instead of starting over.

- **A tree says what made it.** The Core records each update, batch insert and batch removal as a
  step — the ids it touched, whether the shape of the tree changed — and answers what differs
  between two trees from those steps (`changesBetween`). The child index is carried over an insert
  or a removal instead of sorted again, and an object map is copied from its known key list
  (a quarter of a spread in Chromium at 50,000 objects: ~14 ms against ~53).
- **The scene index revisits.** It takes the previous index's entries and visits only what the
  steps touched — a move, a recolour, anchors, a shape drawn, objects deleted or moved between
  groups — walking the paint order again from the child index when the shape changed, widening a
  layer's box without reading its fifty thousand children, and keeping the boxes it moved as
  *damage*. A one-object edit at 50,000 paths: 50.7 → 15.1 ms; a collaborator's arriving: 115 →
  16 ms. A property test drives random edits of every kind through the incremental path and the
  whole build and holds them equal (`sceneIncremental.test.ts`); it found a 26.6 bug on its first
  run (a raster effect's widened box kept after the effect was removed), and four in the incremental path itself.
- **The view is redrawn where the drawing changed.** The renderer brings its cached view up to date
  by drawing each damaged place again through the same drawing code, its writes held to the place
  by the scissor; layers, masks and filters are drawn whole around it on their own targets, and
  what casts into the place from outside — a blur's spread, a shadow's offset — is drawn too. The
  display list of a place comes through the spatial grid (`compileScene` with a cull rectangle),
  and the whole list is compiled only when the view is drawn whole. A drag at 50,000 paths in the
  browser: ~700 → 35 ms a frame, and **pixel-identical** to a full render (`redrawParity`: no
  channel of any pixel differs).
- **A gesture's preview reads through the drawing.** A preview was a copy of the drawing with the
  gesture applied; it is now a read-only overlay on it (`{ preview: true }`), and a path drawn on
  top is appended to the paint order rather than the order walked again. A drag frame: 1.4 ms p50,
  4.1 ms p95; a rectangle being drawn: 6.4 / 16 ms — against 30 ms pointer to mark.

### A whole view, a slice at a time

At fit, 50,000 paths are ~16,000 draw operations, and a whole view drawn in one call was one
260–530 ms frame: every zoom that settled froze the canvas for a third of a second. A view slow to
draw — slower than 24 ms last time, or a first view of more than 4,000 nodes — is now
drawn a slice per frame into the cached target (`SLICE_MS` 10, a look at the clock every 192
nodes), while the last whole view is shown warped to the camera, and the context bar says how far
it has got. 25 frames of ~11 ms (p95 12.3, max 13.8) instead of one of half a second. A
measurement or a comparison still asks for the view drawn within one call.

### Opening, storing, joining

- **A payload is stored as JSON text.** IndexedDB's structured clone of a 50,000-path drawing's
  object graph cost 2.8 s of main thread at every save and open in Chromium; as a string it is
  0.38 s to stringify, 0.05 s to clone and 0.63 s to parse. A record stored as itself, before
  26.14, still reads.
- **Text that does not parse is a damaged document, never an empty one.** The store handed back
  `null` for it, which a mode reads as "nothing there" — and the next save wrote an empty drawing
  over what might still be recovered. It raises `DamagedPayloadError` now; Trace refuses the
  drawing as damaged, says so in both languages, and leaves the stored bytes exactly as they are;
  a version capture of a closed damaged document takes nothing.
- **A large drawing joins its shared state when someone else opens it.** Past 10,000 objects
  (`BIND_ALONE`), joining at open meant decoding a 50 MB Yjs state on the main thread right after
  the drawing appeared — encode 5.0 s, apply 8.7 s, project 1.0 s in the development build — a
  freeze paid for nobody. Such a drawing stands by: the status bar says *Alone* (*Da solo*), and
  when a second person opens it, what was drawn meanwhile is brought in, as 26.13's binding does
  for any late joiner.
- **Leaving Trace keeps the drawing.** The 25.7 environment-switch budget assumes both documents
  retained, and reopening a 50,000-path drawing is seconds. The last editor is suspended instead
  of disposed — its save written, its person out of the drawing's presence, the shared state and
  autosave going on — and resumed when Trace is shown again for the same project: 273 ms p50,
  352 ms at most, to the canvas. Another project, ten minutes away, or memory running critical
  lets it go.
- **Ids are unique however many are minted in a millisecond.** `nid()` was a time and five random
  characters, and an import or a paste minting thousands in a tight loop collided about one run in
  thirty at two thousand a millisecond — an object silently overwriting another. Ids from a
  crowded millisecond carry a count.
- **A stroke's corners are read off the numbers.** The scene asks every corner of every stroked
  path how far a miter reaches; that went through two segments and two vectors a corner, a quarter
  of building the scene at 50,000 paths. `cornerTangents` does the same arithmetic on the anchors'
  numbers — every term of the derivative, so even the sign of a zero is the same — and a property
  test holds it to `tangentAt` over 3,000 random subpaths, bit for bit.

### Benchmarks, recorded over time

`npm run bench:trace` runs `traceBenchmarks.test.ts`: the engine's share of every 25.7 budget at
50,000 paths, each against its budget, appended as one line — commit, machine, results — to
`docs/benchmarks/trace.jsonl`. The record opens with the same file run on the 26.13 tip, so the
first comparison is the one 26.14 made: a drag frame 456 → 0.64 ms p95, a shape frame 505 → 1.5,
a kept edit 261 → 18, the engine's open 4,412 → 1,703, a save 510 → 193. The browser's numbers —
GPU included, which Node cannot measure — are recorded beside them with the build they were
measured on (`window.__trace.measure`, `refine`, `redrawParity` in a development build).

### The production gate: the eight harnesses against Trace

`productionGate.test.ts` runs every 25.8 harness against Trace on a drawing with something of
every subphase in it (`model/richFixture.ts`: paths open and closed, live shapes, a compound
shape, every kind of paint, dashes, live effects on objects and groups, a clip, an opacity mask, a
knockout group, hidden and locked objects, point and area type, a symbol placed twice with an
override, two artboards, guides, a grid, an embedded and a linked image):

1. **Serialization** — save → load → save byte-for-byte, keeping a newer build's top-level fields,
   settings and object types.
2. **Undo** — 300 generated steps of every kind, undone to the start and redone to the end.
3. **Compatibility** — a corpus three of whose documents were written by the builds of 26.1, 26.5
   and 26.9 themselves, plus everything at once and a damaged one, refused.
4. **Cross-mode** — the drawing made through the Core and placed by another environment through
   the render contract, pixels and plates.
5. **Benchmarks** — against their budgets (the browser's half is the record above).
6. **Interaction** — a selection drag replayed through the runtime.
7. **Visual** — the reference rasteriser's signature of the drawing, against a golden.
8. **Accessibility** — `traceAccessibility.test.tsx`: in both languages, with something selected
   and with nothing, every control in every panel Trace fills has a name a screen reader can say;
   every tool is named and hinted, and most are a single key away; Tab moves through a panel and is
   never kept. The gate's own eighth test holds the catalogues: every string resolves in both, and
   none is left in English but the words that are the same in Italian.

### Failure paths

Each has a behaviour, and a test holding Trace to it (`traceFailurePaths.test.tsx`, with the
canvas mounted on the WebGL2 fake):

| Failure | What Trace does |
|---|---|
| A corrupt document — text that does not parse, a structure that does not hold, a newer build's | Refuses to open it, says which in both languages, and leaves the stored bytes exactly as they are; nothing is saved over it. |
| Memory running out | Degrades visibly (below): what can be drawn again is let go, the canvas drawn at a lower resolution, the oldest undo steps and the drawing kept for a return let go, new exports held — and the status bar says *Memory low* until it eases. A frame whose GPU allocation fails is tried again after all that. |
| The GPU context lost | The canvas says so; editing goes on; the browser gives the context back and the drawing is drawn again from the document; nothing in it is touched. |
| Storage full | The status bar says *Storage full*, not that the save failed; the work stays in memory and dirty, and the next save writes all of it. |
| An export that fails | A job that says why in the reader's words (a raster too large to make, a print file without the document's CMYK profile, an encoder the browser lacks); the drawing is untouched and the next export runs. |
| Realtime lost | Edits on every side go on and are held, the status bar says what is waiting, and on reconnect everyone converges with nothing lost (26.13's binding). |

### Memory: the policy applied, and nothing left behind

`perf/memory.ts` has had a degradation policy since 25.7 — what to let go at *elevated* and at
*critical*, and that the critical step is said — but it was data nothing read, and its notice
pointed at the storage-full sentence. A Core `MemoryWatch` now applies it: it reads the JavaScript
heap where the browser says (Chromium's `performance.memory`) every five seconds while a creative
environment is open, takes an allocation that failed as *critical* at once, rises at once and eases
only after three calmer readings, and runs every registered relief at each reading above normal.
Trace answers it with what it holds:

- **elevated** — the renderer lets go of every mesh, paint texture and pattern tile the last frame
  did not use, its scratch textures and the last whole view kept for refinement;
- **critical** — all of that and the cached view, the layer targets, the pixel preview's target and
  the proof's grid; the canvas is drawn at a device pixel ratio of 1; the editor keeps its latest
  20 undo steps (`UNDO_UNDER_PRESSURE`) — which still undo and redo; the drawing kept for a return
  is let go (its save is already written); a new export waits, and its dialogue says why; the
  status bar says *Memory low*, with what was done and what to do.

The renderer now also notices a GPU that cannot allocate — WebGL says so only through `getError`,
which waits on the GPU, so it is asked after the large allocations alone — and throws
`OutOfMemoryError`; what it had made for the failed target is deleted first. The canvas reports
it as critical and tries the frame again, twice, then waits for the next change.

**Nothing is left behind.** `lifecycle.test.ts` opens a drawing with something of every subphase
in it, binds it to its shared state, draws it with a renderer of its own, selects and zooms,
leaves it for another environment and comes back, and closes it — 310 times, with everything the
app keeps for longer (the store, the network, the palettes, the symbol library, the profiles, the
comment and version channels, the kept editor) shared by every cycle. After a full collection
not one of the 310 editors is reachable, every GPU object of every renderer is deleted, and the
heap is where it was: 38.6, 38.7, 38.9 MB after 110, 210 and 310 cycles beside thirty other test
files, 36.9, 38.2, 37.0, 36.9 after 10, 110, 210 and 310 alone. The test fails if the editors are
held on purpose. The renderer's own test found the one thing that did leak: **every canvas left a
vertex array behind**; disposed, a renderer now leaves nothing on the GPU, after a context loss as
after relief.

### Measured (the development laptop, 26.14)

Chromium in the Claude desktop app's browser pane, 1280 × 800 at a device pixel ratio of 1; the
drawing is the 25.7 vector target, 50,000 paths. Node numbers are the engine's share alone.

| 25.7 budget (p95) | Measured | |
|---|---|---|
| Pan / zoom, 16 ms | a pan 0.8 ms, a zoom 0.3 ms; a whole view drawn over 25 frames of p95 12.3 ms | met |
| Pointer to mark, 30 ms | a drag frame 1.7 ms (Node: 0.64), a rectangle being drawn 7.3 ms (Node: 1.5), GPU included | met |
| Selection, 50 ms | one object 0.09 ms; ten thousand at once 18 ms (Node) | met |
| Tool switch, 100 ms | 68.8 ms, production build — the first switch to a tool loads it | met |
| Environment switch, 400 ms | 352 ms at most coming back to Trace, the drawing kept | met |
| Document open, 2,000 ms | ready 3.6 s after `trace:open` (median of three opens, 3.3–4.6 s), production build, before the first frame; the engine 1.7 s (Node) | **not met** |

Document open was measured in a production build of the stack's tip with the 50,000-path scene
stored, opening it three times from a reload: `trace:open` fell 0.6–0.9 s after navigation, and
`trace:ready` — read, parsed, checked, indexed — 3.3, 4.6 and 3.6 s after that. The first frame and
the whole view (`trace:first-frame`, `trace:drawn`) could not be read: the Browser pane was hidden
while it was measured, and a hidden page draws no frame and has its timers throttled, so the three
numbers are upper bounds rather than the budget's measurement. They are enough for the verdict,
though: the engine's share alone, measured in Node, is 1.7 s of the 2 s, before the browser's
storage read and the first frame. The measurement with the page in front, and the work to bring
the open under budget (above, *Not done*), are Bugfixing IV's (phase 36).

### Found and fixed on the way

- **A damaged document opened as an empty one**, and the next save wrote it over what might be
  recovered (above).
- **Every canvas leaked a WebGL vertex array.**
- **The degradation policy's critical notice was the storage-full sentence.** It has its own
  words now, in both languages.
- **`installCoreStatusSlots` skipped the Core's slots when a mode registered first** — it asked
  whether *anything* was registered.
- **The creative environment tabs announced Trace as "planned, not available yet"** wherever it
  could be entered; an environment that can be entered is now named as a section is.
- **`nid()` collided** under thousands of ids in a millisecond (above).
- **A raster effect's widened box outlived the effect** (26.6), found by the scene's property test.
- **Timing tests that measured the machine rather than the code**: the 26.9 scale test compared two
  timings taken minutes apart, one of them the coldest; the 26.10 snapping test took one p95 of
  thirty moves, which thirty other test files at once lifted from 2.6 ms to 48. Both compare like
  with like now, and a regression would still fail them.

### Not done in 26.14

- **Opening a 50,000-path drawing is not within 2 seconds in the browser** (above). The way down
  is the size of what is stored — an appearance is half of each object's 1.2 KB, defaults
  included — and work moved off the path to the first frame (a scene index built in slices; a
  first view drawn from a smaller list); both change the stored format or the renderer's contract,
  which is not hardening.
- **Not walked with a screen reader.** The automated half of the checklist passes; the manual
  half needs a person with a screen reader, high-contrast settings and 200 % zoom.
- **Memory pressure is read where the browser reports it.** Chromium does; elsewhere Trace knows
  pressure only by an allocation that fails, and by the ceilings of its own caches (meshes
  192 MB, 256 paint textures, pattern tiles let go after 120 frames unused).
- **GPU context loss is tested on a fake context**, not on a GPU: the renderer's state machine and
  the canvas's handling are, the browser's restoration is not.
- **Not exercised against a live Liveblocks backend** (26.13).
- **Trace is not offered in production builds** (`released: false`); see above. (Until
  [36.16](#3616--the-release).)

## 26.15 — the drawing zooms, the panels move

Code: `components/creative/useCanvasWheel.ts` (`canvasWheelOf`, `useCanvasWheel`, `useNoPageZoom`),
`CreativeShell.tsx`, `CreativeCanvas.tsx` and `trace/TraceCanvas.tsx` (the wheel), `tools/shortcuts.ts`
(`alias`), `shell/commandGate.ts` and `trace/editor/commands.ts` (`shell.zoomIn`, `shell.zoomOut`);
`shell/panelModel.ts` (`dockGroup`, `floatGroup`, `resizeDock`, `resizeBetween`, `resizeFloating`,
`toggleIconic`, `dockSize`, `iconic`), `store/creativeShellStore.ts`, `PanelHost.tsx` (the panel frame,
the drag, the drop preview, the separators, the icon strip, floating windows). Tests:
`PanelHost.test.tsx`, `shell/shell.test.ts`.

Two things a person did in Trace on the first day and that went wrong.

### Ctrl + wheel zooms the drawing, not the interface

React attaches `onWheel` as a passive listener, so `preventDefault()` in it did nothing: a Ctrl +
wheel over the canvas zoomed the drawing *and* let the browser zoom the whole page with it, panels
and all. The canvas now takes the wheel through a native listener (`{ passive: false }`) that
always prevents the default, and reads the delta in pixels whatever the device says (a line is 16
px, a page the canvas's height); and anywhere in a creative environment a Ctrl or ⌘ wheel no longer
reaches the page at all. **Ctrl + = / Ctrl + + / Ctrl + −** step the drawing's zoom; the keyboard
layouts that type `+` with Shift are bound as aliases, which the shortcut reference does not list
twice.

### Panels move, size and collapse as they do in Illustrator

- **A tab dragged** past four pixels docks at an edge of the window, joins a group, or floats where
  it is let go; a group moves by its grip, a floating window by its title bar, and drops dock it.
  The preview shows where the drop will land, and the drop uses that same answer — it was computed
  from page coordinates against an unmeasured 800 × 600 frame, so every drop missed. Escape
  cancels a drag.
- **Sizes**: a dock's width, the share of each stacked group and a floating window's size are set
  by separators, each a `separator` a screen reader names, moved by the keyboard as well (arrows 16
  px, Shift 64, Home and End to the limits).
- **A dock collapses to a strip of icons**; an icon opens its panel beside the strip, as a flyout,
  and Escape closes it.
- **Floating windows** have their tabs, a menu, and collapse to their title on a double click.

All of it is the layout the shell already saved, so a workspace keeps it.

### Not done in 26.15

- A dock is one column. Illustrator's docks hold several columns side by side — some collapsed to
  icons, others open — and a dragged panel can start a new column where a blue strip shows it; that
  is 26.19.

## 26.16 — every parameter of a color

Code, in the Core: `services/colorReading.ts` (`readColor`, the models, `nearestSwatches` by
CIEDE2000, `SPECTRAL_LOCUS`, `spectralResponses`), `services/paintMessages.ts` (the `picker`
words), `components/creative/paint/ColorPickerDialog.tsx`, `paint/colorCharts.tsx`, `ColorEditor.tsx`
and `SwatchesPanel.tsx` (where it opens). In Trace: `editor/colorCard.ts` (`colorCardPatch`,
`insertColorCard`) and `TracePaint.tsx`. Tests: `colorReading.test.ts`, `ColorPickerDialog.test.tsx`,
`editor/colorCard.test.ts`.

Color Picker Pro, the Illustrator panel the same person made, brought into the Core: **a
double-click on a color** — or Enter on its chip — opens an overlay with every parameter of it.

- **Picking**: a saturation and brightness field (arrow keys move it, Shift by ten), hue, opacity,
  before and after, the screen's eyedropper where the browser has one.
- **Reading**: HEX, RGB, HSB, HSL, CMYK, Lab, LCH, OkLCH, XYZ, CIE xy and CSS, each editable; **a value
  typed in a model stays in that model's space** (an LCH lightness is kept as Lab, not converted to
  sRGB on the way). CMYK is the document's CMYK profile's answer (26.11), or said to need one — the
  naive formula the plugin used is not offered as if it were a print value.
- **Checking**: WCAG contrast on white and on black with its grade, inside or outside sRGB, whether
  it prints in the document's profile.
- **Matching**: the three nearest swatches **of the project's own libraries**, by CIEDE2000, each
  one press away. No Pantone, RAL or NCS look-alike list ships: `colour-licensing.md` settles why.
- **Charts**: the color on the CIE 1931 chromaticity diagram, drawn from the published locus with
  the sRGB and Display P3 gamuts and D65, and its spectral responses as the plugin drew them.

Every change previews; **OK** commits once, as one step; **Cancel**, Escape or a press outside puts
the color back. It opens from the Core's color editor, from a swatch — editing the swatch
everywhere it is used — and from Trace's fill and stroke chips.

**Insert color card** places the plugin's card in the drawing: the color as a rounded card, its
values in black or white as the color reads, the nearest swatches, and — if asked — the diagram
(the eye's colors as a freeform gradient over the locus) and the spectral curves. One group, one
step to undo, where the plugin left a step per item; it saves and reopens byte for byte.

### Not done in 26.16

- The plugin's lists of named-system look-alikes are not brought, on purpose (above).
- The eyedropper is the browser's `EyeDropper`: where it is missing (Firefox, Safari) the button
  is not shown.

## 26.17 — Construction: the artwork's geometry, recognised

Code, in the Core: `services/construction/` — `geom.ts`, `items.ts`, `analyze.ts`,
`rebuild.ts` (26.21), `drawing.ts`, `review.ts`, `operations.ts`, `host.ts` — and
`services/constructionMessages.ts`, `components/creative/construction/` (`ConstructionPanel.tsx`,
`GeometrizePanel.tsx`, `parts.tsx`). In
Trace: `editor/construction.ts` (the adapter and the host), `TraceConstruction.tsx`,
`constructionOverlay.ts`, the `trace.construction` and `trace.geometrize` panels and their icons, `TraceEditor.constructionReview`.
Tests: `services/construction/construction.test.ts`, `drawing.test.ts`, `editor/construction.test.ts`.

**Logo Construction**, the Illustrator plugin the same person made for the automatic recognition of
an artwork's geometry, brought into Lattice: the engine as a Core service any environment can drive,
the panel as the Core's, and Trace's adapter and panel.

### The engine is the plugin's

**For the analysis.** What the plugin geometrized with (`lc-regularize`, which moved anchors to the
nearest node) was ported too and is gone since [26.21](#2621--the-geometrizer).

The plugin's pure half — `lc-geom`, `lc-collect`, `lc-analyze`, the layout of `lc-draw` — is ported line for line, thresholds included: they are the plugin's field reports (the
circle that floated above an arch, the grid invented from irregular spacing, the hooks round rounded
terminals) and a rewrite would lose what they encode. **The plugin's own suite passes on the port**:
every check of its `tests/node-test.js` about the analysis, the same fixtures and numbers (`construction.test.ts`); its
last four checks read its drawing module's source, and are held here by what is drawn
(`drawing.test.ts`).

What it finds: the **axes** anchors and curve extrema cluster on; **diagonals** sharing an oblique
line; **circles and arcs**, each curved segment tested as an arc on its own and merged with its
neighbours only when they are one circle; **ellipses**, rotated ones included, from consecutive
segments, validated in geometric distance and by their tangents; **tangents** and **key points**;
**symmetry**; the **x unit** — a module most widths and gaps are whole or half multiples of, or none
at all where the spacing is irregular — with the widths, gaps and heights written in it; and
familiar **proportions**.

### Coordinates

The engine reasons **y up**, as Illustrator does; a Trace drawing is y down. Every point goes in as
`(x, −y)` in document space, each object's world transform applied, groups and compound paths walked
as the plugin walked page items, a compound shape read as the one shape it paints (37.24, below);
everything comes back the same way. A reflection keeps every
distance, radius and test, so the board drawn above the mark in Illustrator is above it here.

### The panels

Two since 26.21: **Construction** finds the geometry and draws it, **Geometrize** makes the copy
([below](#what-is-asked)). They are tabs of one group in the Essentials, Branding and Illustration
workspaces, each opens the other, and both are in the panel catalogue of every other workspace.
Their settings live for the session, not the mount (`construction/parts.tsx`).

The plugin had one panel of seven steps. Construction asks only what to show:

- **Profile**: Logo, Icon, Letter, Illustration. One choice changed by hand, and none is marked.
- **Detail**: essential, balanced or full. It was three settings, density, the way dimensions are
  written and a tolerance, that only made sense together (`DETAIL`).
- **Shapes to identify**: all eleven of the plugin's, under geometry, measures and references. They
  are how a person decides what is worth seeing, so beside each is **how many the artwork has**,
  whether it is drawn or not.
- **Appearance**, closed until it is wanted: stroke, opacity, three colors, the board's lock.

**The board follows every choice.** What was found is kept with the board that was drawn, so turning
a shape on or off, or changing the detail or a color, changes the board there and then, in the step
that drew it. Only the sublayers that come out different are written again, each keeping whether it
was hidden or locked. The panel answers for the board of what is selected. If the artwork was edited
since, the board stays as it is and the panel says to draw it again; so it does after the drawing is
closed and reopened, because what was found is not stored.

Every shape acts on a copy's board too: its rulers, dimensions and ratios count squares of its grid.

Gone with the second panel: the tolerance slider, the two ways to write dimensions, dashed lines as a
choice, "analyze again on change", "replace previous", and locking the source artwork, which the
Layers panel does.

### What is written, and how

- **Every operation is one step to undo.** A board is a layer of sublayers at the top of the
  drawing, every line, circle, ellipse and rectangle a **live shape** the Shape panel can edit,
  every label centred point text; a 64 × 64 grid is its 4,096 real squares, as the plugin made
  them. A geometrized copy is a layer of copies — new ids, the source's world placement, the paths
  that moved given their new geometry, small parts moved whole by their transform — with its board
  above it.
- **Boards and copies are found by a mark**, `lattice.construction` in their metadata, never by
  their name: renaming one does not lose it, and a layer that happens to be called *Construction* is
  never removed. Replacing a locked board unlocks it in the same step, as the plugin did.
- **A board and a copy say what they are of** (`lattice.construction.of`). Drawn or geometrized
  again, they take the place of those of the same artwork, a part or the whole of it, and leave
  every other mark's. Earlier copies can be kept.
- **What a choice changes folds into the step that drew the board**, without what was put in and
  taken out again on the way (`joined`, `model/patch.ts`): a 64 × 64 grid recolored ten times takes the history no
  more room than once.
- **A board is never evidence**: what is inside one is left out of a selection analysed.

### The guided review is not in the drawing

The plugin drew its candidates on a review layer — the only place an Illustrator panel could draw.
Here they are rows of the panel and an overlay on the canvas: preparing, deciding and cancelling
change nothing anybody else sees and leave nothing to undo; applying is one step. What is reviewed
since 26.21 are the lines and arcs of the result ([below](#the-review)).

### Measured (the development laptop, a development build)

In the browser, on a seven-corner mark and a ring: the analysis drew its board (a circle, the
compact x rulers, a width label) in one step; the geometrized copy put every moved corner on the
grid, replaced the board with the 16 × 16 square grid and selected the copy; a review listed five
diagonals and a circle, took a confirmation, highlighted a row on the canvas and applied in one
step. No console error. 85 tests.

### Not done in 26.17

- **The plugin's Illustrator side is not brought**: CEP, ExtendScript, its installer.
- **Text, images and symbol instances are counted and skipped**, as the plugin skipped them;
  outline the text first.
- **The board is drawn in sRGB colors**, also in a CMYK document; the plugin converted naively to
  CMYK, which 26.11 would rather not do behind a person's back.
- **Not tested on the plugin's own fixture drawings** (`fixtures/`, Illustrator files): the port is
  held to its unit suite.

## 26.18 — the toolbar as Illustrator's: families, and fill and stroke at its foot

Code, in the Core: `tools/toolRegistry.ts` (`setFamilies`, `railFor`), `components/creative/ToolRail.tsx`
(families, their menu, the tooltip, the footer), `shell/workbench.ts` (`renderRailFooter`),
`CreativeShell.tsx`, the `toolGroup` words. In Trace: `install.ts` (`TRACE_TOOL_FAMILIES`),
`TraceFillStroke.tsx`, `TraceWorkbench.tsx`. Tests: `ToolRail.test.tsx`, `TraceFillStroke.test.tsx`.

### Families

Trace's rail was one button per tool, twenty-five of them. Tools of a family now share a button, as
Illustrator groups its toolbar: **Direct Selection and Lasso; Pen and Curvature; Scissors and Knife;
Rectangle, Ellipse, Polygon, Star, Line and Spiral; Type and Type on a Path**. Fifteen buttons.

- A family's button shows the tool last used — **a tool picked by its key becomes its family's face**,
  as in Illustrator — with a small corner mark, and is named by that tool and its key.
- **A long press, a right click or →** opens the family as a menu beside the rail: each tool with its
  icon, name and key, the active one checked (a mark, not a tint). Arrows, Home and End walk it, Enter
  picks, Escape or ← closes it back to its button. **Alt + click** cycles through the family.
- The face each family shows is remembered per environment, in the browser.
- Hovering a tool shows the tooltip a vector editor gives it: its name, its key, what it does, and for
  a family how to reach the others.

Families are the environment's choice of layout, declared with `creativeTools.setFamilies`; the tools'
identities — one id, one icon, one word, one key across environments — are unchanged.

### Fill and stroke at the foot of the rail

Below the tools, and always in view when the tools have to scroll: the **fill and the stroke** of the
selection — or, with nothing selected, of the next object drawn — the one being painted in front; the
**swap** arrow (Shift + X) and the **default colors** (D); **Color, Gradient and None** (/) for the one
in front. A click brings fill or stroke to the front (X does too); **a double click — or Enter —
opens the color picker** of 26.16 on it. Where the selected objects differ, a question mark. Every
change is one step, read-only drawings change nothing. The Core's rail draws what an environment puts
there (`renderRailFooter`); Trace puts its paint.

## 26.19 — docks of columns, and the blue strip

Code, in the Core: `shell/panelModel.ts` (`column` on a group, `moreColumns`, `columnsOf`,
`columnCount`, `columnWidth`, `isColumnIconic`, `dockWidth`, `resizeColumn`, `toggleIconic` by
column, `DockTarget` with `column` and `newColumn`, the `column` drop target, `columnSpans`,
`dropIndicator`), `shell/workspaces.ts` (a column is a change of workspace), `store/creativeShellStore.ts`,
`PanelHost.tsx` (`DockColumnView`, the icon strip per column, the drop preview). Tests:
`shell/columns.test.ts`, `PanelHost.test.tsx`.

A side dock is now **several columns side by side**, as Illustrator's: each **open or collapsed to
icons**, each its own width, each with its double chevron. What 26.15 left one column of is
arranged the way a person arranges Illustrator's workspace:

- **Dragging** a tab, a group by its grip or an icon of a collapsed column: beside a column — on the
  canvas side of the dock, or on the line between two columns — **a blue strip** shows where a
  **new column** would open, and the release opens it there; between two groups of a column a blue
  line shows where a new group would go; over a group, the group lights to say the panel would join
  it as a tab. The strip and the line are drawn from the same answer the drop applies
  (`dropIndicator` beside `dropTargetAt`).
- **Icons drag as tabs do**, and each group of icons has a grip to move it whole.
- **A column a drag empties closes up**, and its width and icons go with it.
- **Every column is sized from its own edge**, from the keyboard too.

A layout written before 26.19 reads as it did: one column, whose width and icons are still the
26.15 fields; the further columns are `moreColumns`, and a stored gap — a column nothing is in —
is closed up when the layout is read. Opening or closing a column, or collapsing one to icons,
makes the workspace *modified*; a width does not.

## 26.20 — a right click is the app's

Code: `components/ui/ContextMenu.tsx` (a row's `shortcut`), `tools/shortcuts.ts` (`prettyCombo`,
moved from the shortcut reference), `CreativeShell.tsx` (the workspace menu), `PanelHost.tsx` (the
panel menu), `ToolRail.tsx`; in Trace `traceMenus.ts` (`canvasEntries`, `rulerEntries`) and
`TraceCanvas.tsx`. Tests: `trace/traceContextMenu.test.tsx`, `PanelHost.test.tsx`.

The canvas had a menu since 26.2 — Select and Transform — and everywhere else a right click was the
browser's page menu, *Inspect* and all. Now a right click in Trace is Trace's:

- **On the drawing**, as a vector editor's: with something selected — Undo and Redo, isolate, group
  and ungroup, compound path, clipping mask, then **Transform, Arrange, Select, Path and Type** as
  submenus, lock, hide, delete; with nothing selected — Undo and Redo, zoom in and out, fit, actual
  size, and rulers, guides (shown, locked), grid and smart guides, each **checked as it is**, then
  Select, Unlock all, Show all. What is under the pointer is selected first, as before. **Each entry
  has its key beside it**, and in Review a mutating entry is shown disabled with the reason.
- **On a ruler**: the unit every readout and field shows — px, pt, pc, mm, cm, in — one step to undo.
- **On a panel's tabs**: close the panel (the tab under the pointer), close the tab group, collapse,
  float, dock left, right or at the bottom, collapse the column to icons.
- **Everywhere else** — the rail, a dock's background, the bars above the canvas, the status bar —
  the workspace menu: Undo, Redo, show or hide every panel, the status bar, the workspaces and
  Reset, the keyboard shortcuts.

**Text a person can edit keeps the browser's menu** — cut, copy and paste are there — and so does a
link; a dialog is left alone. The suppression stays on the surfaces that replace the menu (24.3's
rule), now including the shell's own background.

### Not done in 26.20

- **Trace has no Cut, Copy and Paste of objects**, in a menu or by key: an object is duplicated by
  Alt + drag, or by Transform again. That is a feature, not a menu; it is in Bugfixing IV.

## 26.21 — the geometrizer

Code, in the Core: `services/geometrizer/` (the engine; `geometrize.ts` is its entry and says its
steps, `system.ts` the module, `rules.ts` the rules), `services/construction/rebuild.ts` (the engine on a selection) and `review.ts`. In Trace:
`model/construction.ts` (objects to outlines and back), `agent/` (the same for an agent). Tests and
fixtures: `geometrizer/geometrize.test.ts`, `marks.fixture.ts`, `agent/drawing.test.ts`,
`api/ai/traceContent.test.ts`.

Until here "geometrize" took the anchors somebody had drawn and moved them to the nearest node of a
grid. A mark with the wrong anchors kept them, an arc stayed a Bézier curve that looked like one,
and nothing was tangent, equal or symmetric except by luck. The geometrizer does not move anchors.
It asks **which lines and arcs draw this outline**, and then **which exact rules they can keep**.

### How

1. **Read.** An outline is points along it, whatever it was drawn with: four anchors or the three
   hundred of an automatic trace. A drawing that stands a little crooked is put level.
2. **Symmetry**, turns and axes, of the whole drawing and of each outline. One part is solved, the
   rest is its images, so what comes out is symmetric to the last digit.
3. **Parts.** A whole circle or ellipse first; otherwise the fewest lines and arcs that stay within
   the distance asked, by dynamic programming over the points.
4. **Joints.** Where the source passes without a corner, the two parts are made tangent: a
   condition of the solver, not a handle that looks right.
5. **The module**, the unit the mark is built with (below), or a grid asked for.
6. **Rules**, the surest first: angles at multiples of 15°, parallel sides, equal radii, radii and
   positions in modules, centres, slanted strokes and the gaps between them, corners on nodes. A rule goes in only if the outline can
   still be drawn with it (Gauss–Newton on all of the outline's numbers together) and stays near
   enough to its source. If not, it is left out and all before it stand.
7. **Write**, with an anchor only where one means something: a joint, or an arc's quarter points.

### The module is the system

A module is not a grid drawn behind a mark. It is the unit everything in it is measured in: where
the sides are, how thick a stroke is, how wide the gap beside it, a radius. So:

- **It is chosen by what it builds.** Lengths, strokes and gaps of the mark propose modules; the few
  that could measure the most of it are each tried with the real rules, and the one whose result is
  built on it the most is kept. A fine grid measures anything by chance, and that counts against it;
  so does moving the mark. What somebody decides of a part does not change the module.
- **Whole modules, then halves, never finer.** In quarters a grid of 16 is a grid of 64, and says
  nothing.
- **Strokes and gaps are measures too.** Two sides that run beside each other, or two arcs round one
  centre, are a width, and equal widths stay equal. A slanted stroke is measured across itself.
- **What is symmetric by itself moves as one.** A rectangle inside a mark has its own middle; it goes
  where both of its sides are on the module, not only the one that is solved.
- **It says how far it got**: the share of the copy that whole modules measure, and halves, in the
  panel and to an agent (`inModules`). A mark drawn by hand has less of it, and that is an answer.

If rebuilt outlines would cross where the sources did not, the whole is made again one strength
gentler. An outline that lines and arcs cannot draw stays as it was, and is reported so.

Nothing is random and nothing is a model: the same mark gives the same copy everywhere, in the
browser and on the server.

### What is asked

- **Strength**: how far an outline may end up from its source, in fractions of the mark's diagonal:
  0.65, 1.15 or 1.9%.
- **Grid**: the module the mark is built with, or 16, 32, 64 squares over its larger side.
- **Radii**: in modules, or the **golden section**: each radius the largest divided by φ,
  once or more.
- **Symmetry** made exact, or left alone.
- **Earlier copies** replaced, or kept.

What the copy's board shows is chosen in the Construction panel. The copy is selected once it is
made, so geometrizing again with another choice starts from the artwork it was made of, and not from
the copy, unless somebody edited the copy since.

### The review

It takes the place of the settings while it is open: they made it, and they count for nothing until
it is applied or left. The rows are the lines and arcs the copy will be made of, those no rule was found for first, each
with the rules it keeps in words. A part can be **freed**, or given a **radius** in squares or an
**angle** in degrees; anchors can be protected, or forced to the grid. After each decision the whole
mark is solved again around it, and the canvas shows exactly what applying makes: green for decided,
orange for forced, dashed for what nothing decides.

### For agents

Kind `trace` of the MCP server's `content_*` tools (mcp.md): an agent reads the
parts and their rules, previews decisions, and writes a copy with its board into the drawing people
have open. It writes beside what people drew and never over it.

`model/stored.ts`, `model/paint.ts` and `model/construction.ts` hold what both sides need without
the editor: how a shared document keeps an object, a path's plain appearance, and the copy and
the board. That an agent's copy and board equal the panel's is a test.

### Measured (the development laptop, one thread)

| Artwork | Time |
|---|---|
| a badge of a few outlines | 0.18 s |
| a traced G, 556 anchors | 0.20 s |
| 120 outlines | 0.5 s |
| 2,042 anchors | 0.4 s |
| 360 outlines | 1.4 s |

In the browser, two marks with the noise of an automatic trace went from 345 anchors to 26, with 92%
of what could vary decided by rules and the 32 px module they had been built on found again.

### Tried on real logos

The fixtures are invented marks. On 2027-01-01 the engine was also run, balanced, on all 3,480 logos
of Simple Icons (one-colour outlines; other people's trademarks, so none is in the repository), and some
fifty results were looked at over their originals.

| | |
|---|---|
| failed | 0 |
| outlines on rules / rebuilt without / left as they were | 18,619 / 107 / 1,164 |
| anchors | 230,258 → 193,264 |
| of a mark's measures: on whole modules / halves / neither | 59% / 13% / 28% |
| farthest from the original, of the diagonal: half of the marks / nine in ten | 0.9% / 1.3% |
| marks with a point farther than 2% | 24 |
| time: half / nine in ten / the slowest | 0.23 s / 0.7 s / 16 s |

What it changed in the engine: before, 37% of the measures were on whole modules and 20% on quarters
(1,711 of the logos, measured both ways). It also found that a small ellipse could shrink to nothing,
and that **SVG import cut a path short** at an arc written tightly (`0 00.8`) or at an exponent: 250 of
the logos arrived with a part missing. All three are fixed and have tests, with invented shapes.

Where it does less: lettering and freehand marks, which are not built on modules, and narrow tips of
crescents, which move the most.

### Not done in 26.21

- **Lines, arcs and whole ellipses only.** A spiral, a clothoid or a calligraphic stroke becomes
  several arcs, or stays as it was.
- **Optical corrections look like errors** to it: an O drawn slightly taller than an H may be brought
  to the same height. Free that part, or use the conservative strength.
- It runs on the main thread, and the page waits for it: a second or more for 6% of the real logos. (It is fetched only when the
  panel is first opened.)
- An agent cannot read text, symbols, images or compound shapes as outlines. In the panel a compound
  shape is read as what it paints.

## Bugfixing IV (phase 36): the owner's report before production

Testing the stack before the production deploy, the owner reported twelve things (2026-10-09, issues
#464–#475, 36.17–36.28). They are worked as one stack of pull requests on top of 26.20's, in this order.

### 36.17 — a right click opens its menu where it was pressed, and the menu closes

Code: `components/ui/ContextMenu.tsx` (`openedByKeyboard`, `keyboardAnchor`, the pin portalled to
`<body>`), `components/ui/AnchoredPopover.tsx` (`measurePoint`, the `point` placement). Tests:
`ContextMenu.test.tsx`, `anchoredGeometry.test.ts`.

In Trace a right click opened the drawing's menu at the top of the window, and nothing but Escape
closed it; the workspace menu was cut — 120 px tall, starting 43 px above the window. One line did it,
for every menu in the app: `useMenu` took `detail === 0` for the keyboard's menu key, and **Chromium
dispatches `contextmenu` as a `PointerEvent` whose `detail` is 0 for a mouse's right click too**
(measured: `pointerType: 'mouse'`, `button: 2`, `detail: 0`). So every right click was anchored to the
whole surface it landed on:

- the canvas has no room below it, so the menu flipped above it — to the top of the window;
- a popover's anchor counts as inside it, so its trigger can toggle it — and with the canvas as the
  anchor, a press anywhere on the canvas was "inside" the menu;
- the workspace menu, anchored to the whole shell, had room on neither side and got the floor height.

On the dashboard the same bug hung a card's menu from the card's edge, which looks plausible — which is
why it lived. Now:

- **What the event says about its pointer is asked first**: a pointer type, or a pressed right button,
  is a pointer; only an event that says neither is judged by `detail` and its coordinates.
- **A menu at a point is placed whole**, as a desktop places one: below and right of the point, else
  above it, else shifted up until it fits; leftwards when the right has no room. It scrolls only when
  the window itself is shorter than the menu. The anchor rule for a panel hanging from a button — flip
  below 180 px of room, scroll inside what is left — is unchanged for those.
- **The point's pin lives in `<body>`**, beside the menu, so no ancestor's transform can move it.
- **A menu opened by the menu key on a surface larger than a row** opens under its focused control,
  or at the middle of what is visible of it — never hung from an edge that is off the screen.

### 36.18 — a crash stops where it happened

Code: `components/ui/ErrorBoundary.tsx` (`ErrorBoundary`, `CrashNotice`, `AppBoundary`), `main.tsx`,
`App.tsx` (`SectionContent`), `CreativeShell.tsx` (each panel, the canvas), `lib/dev/eventInUpdater.ts`;
the picker's card checkboxes in `ColorPickerDialog.tsx`. Tests: `crashContainment.test.tsx`,
`eventInUpdater.test.ts`, `ColorPickerDialog.test.tsx`.

Ticking either card option under *Insert color card* blanked Lattice. The handler read the event
inside a state updater — `setCard((c) => ({ ...c, diagram: e.currentTarget.checked }))` — and React
runs an updater when it renders, after the handler has returned and the event's `currentTarget` has
been cleared; it computes one at once only while nothing else is pending, which is why the test that
clicked the box passed. The render threw, and **there was no error boundary anywhere in `src/`**, so
React unmounted the whole root.

- **The read moved out of the updater**, there and in three more places the new guard found (the
  export dialog's artboard list, the PDF import's pages, the membership recovery's winners): those
  read `e.target`, which survives, but a controlled box may already have been put back by then, so a
  click could be lost without a word. The guard fails on the pattern anywhere in `src/`.
- **Three boundaries.** The app's last line (`main.tsx`) is never a white page: what stopped, the
  error folded beneath, *Reload the page* and *Try again*. A view (`App.tsx`) is its own, so the
  sidebar and the top bar stay and opening another view or project tries again. In a creative
  environment, **each panel and the canvas are their own**: a panel that fails says so in its place
  and can be reopened, while the drawing and the other panels go on. A dialog is inside whatever
  opened it — React's tree decides, not the DOM's — so a portalled picker that fails is its panel's
  failure. Every catch is logged with its component stack.

### 36.19 — a saved workspace has a name, and can be renamed and deleted

Code: `components/creative/WorkspaceDialogs.tsx` (`SaveWorkspaceDialog`, `ManageWorkspacesDialog`,
`WorkspaceSwitcher`), `CreativeShell.tsx`; in the Core `shell/workspaces.ts` (`saveWorkspaceNamed`,
`workspaceNameProblem`, `nextWorkspaceName`, `savedNamed`). Tests: `workspaceNaming.test.tsx`,
`shell.test.ts`.

*Save workspace…* (26.15) saved "Workspace N" at once; nothing named, renamed or deleted it after,
though the model had `renameWorkspace` and `deleteWorkspace` since 25.x. As Illustrator keeps them now:

- **Save workspace…** asks for a name: the next one no saved workspace has, offered and selected. An
  empty name and a preset's name — as the reader sees it, in their language — are refused, and the
  dialog says why; **a saved workspace's name replaces that workspace**, and the button says
  *Replace*.
- **The switcher is a menu**, not a native list, because a saved workspace has a menu of its own —
  Rename, Delete — and an `<option>` cannot carry one. Presets first, then the saved ones, then Reset,
  Save workspace…, Manage workspaces…. The shell's workspace menu lists the saved ones too.
- **Manage workspaces…** renames each in place (refusing another's name, and saying so) and deletes
  after a second press that says what goes: only the arrangement of panels. Deleting the active one
  falls back to the environment's own preset. Presets cannot be renamed or deleted; Reset brings one
  back as it was.
- A saved workspace's id is the first free one: counting the list gave a second "B", saved after a
  delete, the id of the first.

### 36.20 — the color picker is compact

Code: `components/creative/paint/ColorPickerDialog.tsx`; the word in `services/paintMessages.ts`
(`picker.spectrum`). Tests: `ColorPickerDialog.test.tsx`.

The picker of 26.16 was 768 × 828 px: the libraries, the diagram and the responses stacked under the
values, so on a laptop it filled the window and scrolled. The owner drew a compact variant in Figma
(file `CYuRSNqvve9cwrQEn3n2y5`, frames 1:642 and 1:643), and it is now laid out as drawn:

- **two columns** — the field, hue, opacity, before and now and the eyedropper in **240 px**; beside
  them, in **286 px**, the card painted in the color (hex large, CSS beside it) over one grid of
  labelled rows: HEX, RGB, HSB, HSL, CMYK, Lab, LCH, OkLCH, XYZ, CIE xy, CSS with its copy button,
  contrast on white and on black, gamut and print;
- **the libraries' nearest** in one row under them;
- **the spectrum and chromaticity folded away** under a disclosure, closed until opened and left as it
  was left (in this browser) — the diagram and the responses side by side, and with them **the card's
  options to include them**, which are about those two charts and nothing else;
- the footer one row: *Insert color card*, Cancel, OK.

It is **564 × 602 px**, and fits a 1280 × 720 window unscrolled while the spectrum is folded; below
640 px of width the two columns stack.

### 36.21 — Align is a panel of icon buttons

Code: `components/creative/trace/TraceAlign.tsx` (`TraceAlignPanel`, the compact `TraceAlignSection`),
`editor/align.ts` (`centerSelection`), `editor/editor.ts` (`alignCenter`), `editor/commands.ts`
(`trace.align.center`), `install.ts` (the `trace.align` panel), the glyphs in
`components/IconsTrace.tsx`. Tests: `TraceAlign.test.tsx`.

Align (26.10) was a section of the Properties panel that mixed six icons with text buttons, a bare
field and three text toggles. It is now **Illustrator's Align panel**, in the catalogue and in the
Essentials, Illustration, Branding, UI and Typography workspaces: four groups of 28 px icon buttons,
one click each, every one named and with its tooltip — and, when it is off, the tooltip says why.

- **Align objects**: left, horizontal centre, right, **centred on both axes** (new: one step, where
  two clicks were two undo steps and a moment half-aligned), top, vertical centre, bottom.
- **Distribute objects**: top edges, vertical centres, bottom edges, left edges, horizontal
  centres, right edges.
- **Distribute spacing**: vertical, horizontal, and the exact gap in the document's unit — it takes
  an expression, as every length field does.
- **Align to**: the selection, a key object, the artboard — three icon toggles; the key object is
  still chosen by name and marked on the canvas.

Every button runs the command the context bar's Align menu runs, so the work mode's gate and the one
undo step are the same; the menu gained *Align centres on both axes*. The Properties panel keeps the
same controls, compact. New glyphs, drawn like the six that were there: distribution by edges and by
centres, both-axes centring, and the three Align-to marks. They live in `IconsTrace.tsx`, which loads
with Trace: drawn first beside the older six in `Icons.tsx`, they were 5.9 kB raw of the first load,
because every export of that file loads with the app.

### 36.22 — artboards line up with each other

Code: `editor/furniture.ts` (`artboardCandidates`, `artboardSpacing`, the gestures' `snaps`),
`TraceCanvas.tsx` (drawn with `drawSmartGuides`, as an object's move is). Tests: `furniture.test.ts`.

Drawing, moving or resizing an artboard with the Artboard tool showed nothing of the artboards already
there: a drawn or resized corner snapped as a point, silently, and a moved artboard did not snap at
all. Now an artboard lines up as an object does:

- **moved**, it is snapped as a box — its edges and its centre to the other artboards' edges and
  centres, to the artwork's, to the guides and the grid — and **equal gaps between artboards** are
  found and measured, like the gaps between objects (`artboardSpacing`; the object gaps are left
  out, being about artwork rather than pages). The artwork that moves with it is not something to
  line up with; moving alone, it lines up with the artwork too;
- **drawn**, the corner pressed snaps as well as the one dragged, so a new artboard starts level with
  the one beside it; **resized**, the corner dragged;
- the **smart guide** is drawn between the artboard and what it lined up with — the same marks and
  measurements an object's move draws; with smart guides off, the plain line and its word.

Shift keeps a move on one axis instead, and the suite's suspend modifier turns all of it off.

### 36.23 — "Pixel preview" is "Bitmap preview"

Code: the words in `modes/trace/i18n/messages.ts` (`view.pixel`). Test: `bitmapPreview.test.tsx`.

The third view mode is called **Bitmap preview** (*Anteprima bitmap*): the drawing as the raster it
will be exported as, which is what the owner calls it. Only the words changed: the command
(`trace.view.pixel`), its key (Ctrl/⌘ + Alt + Y) and the saved preference are the same, so a learned
shortcut and a stored view keep working. The pixel *grid* it shows from 600 % and whole-pixel
snapping keep their names: they are about pixels.

### 36.24 — Swatches: every kind in one panel, each marked by shape

Code: the Core's `components/creative/paint/SwatchesPanel.tsx` (`KindMark`, `PatternSwatch`, Show and
View); Trace's `TracePaint.tsx` (`TraceSwatchesPanel`) and `PatternTile.tsx`; the `tabs` of a preset in
`shell/workspaces.ts`; the view glyphs in `components/Icons.tsx`. Tests: `SwatchesPanel.test.tsx`,
`TracePaint.test.tsx`, `shell.test.ts`.

The Swatches panel (26.5) had two shelves of 24 px chips, marked a spot ink with a 6 px dot, knew
nothing of patterns, and was not in Trace's Essentials, so it was easy never to meet. As
Illustrator's:

- **None first**, then this document's swatches and the project's, by group, then the document's
  **patterns as swatches** — each a tile of its artwork, two by two (`PatternTile`, drawn in a
  canvas, no inline SVG), applied to the fill or stroke in focus as a color is; *New pattern from the
  selection* makes one.
- **Every kind marked by shape**, so it reads with color vision off: a **global color** has a white
  corner, a **spot ink** the corner with a dot, a **gradient** shows its ramp, a **pattern** its tile;
  a process color is its color alone. The kind is also in every swatch's name — "Orange 021, spot
  ink" — and in words in the list.
- **Show**: all, colors, gradients, patterns, spot inks. **View**: small thumbnails, large, a list;
  both remembered in this browser.
- **In Essentials and Illustration as a tab behind Color**, as Illustrator groups them — a preset
  can now dock a panel as a tab of another's group (`tabs`), the first one in front.

What it did before stays: apply, double-click to the picker, rename, spot ink, update from the
current paint, promote to the project, delete, import a library you own. There is no Registration
swatch: registration is not a paint in Lattice, and this panel does not invent one.

### 36.25 — Links: what prepress reads, for every placed file

Code: the Core's `services/imageInfo.ts` (`readImageInfo`, `effectivePpi`), `services/images.ts`
(`info`, read once per file and kept), `shell/panelRequests.ts`; Trace's `editor/links.ts`
(`placements`, embedded rows) and `TraceLinks.tsx`. Tests: `imageInfo.test.ts`, `links.test.ts`,
`TraceLinks.test.tsx`.

The Links panel (26.13) said a file's name, a status word, its version and its placement count. Each
placed file now also says what a prepress check reads — linked and **embedded** alike, the embedded
ones marked so and listed as Illustrator lists them:

- **color mode and profile**, from the file's own header, never guessed: a PNG's color type and its
  `iCCP` name or `sRGB`; a JPEG's components (one greyscale, three RGB, four CMYK) and its `APP2` ICC
  profile, named through the Core's own profile parser; WebP's alpha flag; GIF indexed; BMP by its
  bits. *Reading the file…* while it is read, *not stated* when the file does not say;
- its **pixels**, and the **effective resolution** of each placement — its pixels over the inches it
  covers through every transform above it, each axis on its own (72 document units an inch). The
  lowest is shown, said when it is below 300 ppi, and each placement's on asking;
- **where it is in Lattice**: the project's library, by name — with *Show in the library*, which asks
  the shell for the Assets panel (`requestPanel`) and marks the file there — or *Embedded in* the
  drawing;
- a thumbnail, from the file's own bytes.

### 36.26 — the Project panel: the rest of the project, a panel away

Code: `lib/sidebar/projectTree.ts`, the Core's `components/creative/ProjectNavigator.tsx` and its panel
`core.navigator` (`shell/panelRegistry.ts`, Essentials' left column); in Trace `TracePanels.tsx`
(`TraceNavigatorPanel`), `editor.showArtboard`, `placeProjectAsset.ts` and the canvas's drop. Tests:
`projectTree.test.ts`, `ProjectNavigator.test.tsx`, `placeProjectAsset.test.ts`.

Working in Trace, the project's other content was only reachable by leaving the environment. The
**Project** panel brings the project's tree into the creative shell, in front of Assets in
Essentials' left column:

- **the sidebar's tree** — boards, documents, sheets, presentations, code, notes, files, in their
  folders — read by `projectTree`, which does the sidebar's reading (the project's live items, the
  same orders, `foldersOf` and `groupByFolder`), so the two agree item for item; a search narrows it;
- **the open document's own parts** beside it: a drawing and its artboards, the active one marked;
- an item **opens where it lives**, as from the sidebar (a board on the board); an artboard is made
  active and fitted (`showArtboard`);
- an **image file is placed in the drawing** by its *Place* button or by a **drag onto the canvas**
  — linked through the project's creative library, where it is let go; an SVG comes in as artwork.
  The drag is the sidebar's own (`ASSET_DRAG_MIME`), so a file dragged from the sidebar places the
  same way. Read-only, the panel opens and never places.

### 36.27 — the Board shows the creative suite's work

Code: the Core's `services/snapshots.ts` (`SnapshotLibrary`, `creativeSnapshots`) and
`shell/openRequests.ts`; Trace's `io/snapshots.ts`, the editor's `afterSave` and `TraceWorkbench`; the
Board's `ArtboardCardNode.tsx`, `ArtboardPicker.tsx`, `MediaPicture.tsx`, `MediaViewer.tsx`,
`MediaDisplay.tsx` and their lazy entries (`ArtboardCardLazy.tsx`, `MediaViewerLazy.tsx`, the
toolbar's and the Inspector's), with `CardChrome`'s `frameless`, the image and asset cards. Tests: `snapshots.test.ts` (Core and Trace), `artboardCard.test.tsx`,
`CanvasToolbar.test.tsx`.

A board could hold an image file and an image by its URL, cropped to fill the card, and nothing
the creative suite drew. Now:

- **An artboard is a card.** A moment after a drawing is saved (two seconds after the last save of
  a burst), Trace draws each artboard as a vector picture — the SVG exporter of 26.12, text as
  outlines so it looks the same without the fonts — into the project's snapshot library. The card
  shows it without loading Trace, crisp at any zoom; it is placed from the toolbar's media family,
  *Artboard from a drawing…*, which lists the project's drawings and their artboards as they were
  last saved.
- **The pictures reach the project's other machines** in the library's shared records when they
  are small (up to 150 kB of SVG, `SNAPSHOT_INLINE_MAX`); a larger picture stays on the machines that
  saved it, and a card elsewhere says its picture is *not on this device yet*. A drawing past 20,000
  objects keeps the picture it last had rather than spend seconds on every save.
- **Looked at closer, in place.** A double click on an artboard, an image file or an image opens a
  viewer: the picture fitted, zoomed with its buttons or Ctrl and the wheel, at actual size; what it
  is beside it — the drawing, the size in millimetres, vector or raster, when it was drawn; a file's
  kind and size on disk. Esc or a click outside closes it.
- **Opened where it was drawn.** *Open in Trace*, on the card and in the viewer, opens the drawing
  at that artboard (`requestOpen`, taken by the workbench when it mounts); a drawing kept open is
  saved and set down first when the card asks for another.
- **Dressed from the Inspector** (*Display*): fitted whole or filling the card, over a transparent
  checker, white or dark, with a caption, and with or without the card's frame and title — without
  it the picture is the card, and its actions float over it when it is selected. A vector is fitted
  whole by default, a photo fills; each choice is card data, so it is undone and synced like any
  other.
- **The first load pays for the words and the entries only.** The artboard card with its snapshot
  library, the viewer, the artboard picker and the Display section are chunks of their own, loaded
  when a board shows an artboard, a picture is looked at closer, an artboard is placed or a picture's
  card is selected — as `ThreeDViewerLazy` keeps three.js out. Until the card arrives, its own frame
  holds its place. In the first load they were 19.5 kB raw (6.4 kB gzip); what stays there is the
  media words in both languages, the picture every image card shares, and the entries (2.3 kB gzip).

Video cards stay what they were; the picture, the viewer and the display options are the shared
pieces a video's poster will use.

### 36.28 — the Board's toolbar is compact, as Figma's

Code: the shared `components/ui/toolbar/Toolbar.tsx` (`ToolbarFamily`, `ToolbarMenu`'s `currentId` and
`density`, `forgetLastTools`) and `useToolbarOverflow.ts` (`chromeWidth`); the Board's
`CanvasToolbar.tsx`, `lib/board/boardTool.ts` and `BoardCanvas`; the `--tool-active` token, the family
and Hand rules in `styles/index.css`. Tests: `Toolbar.test.tsx`, `useToolbarOverflow.test.ts`,
`CanvasToolbar.test.tsx`, `boardPointer.test.tsx`, `boardToolbar.test.ts`.

The Board's bar was icon over label: 51 px tall, 337 px wide in English and 362 in Italian. It is now
one pill, 48 px tall and 322 px wide in both, holding two families more than it did:

- **A family per category**, as before — the pointer, section, create, media, the creative suite's
  work (36.27, a family of one for now), comment — each a **32 px icon button showing the tool last
  used from it**, which one click runs again, and a **chevron** for the rest of the family. The
  chevron is 24 px rather than Figma's 16: the floor every target keeps (WCAG 2.2 2.5.8).
- **Names and shortcuts in the tooltips** and the accessible names; a tool that adds a card says so
  ("Add image"), Note and Document also say what they are for.
- **The family's menu** is a choice: rows 24 px tall and at least 151 px wide, a check on the
  current tool, its icon, its name, its shortcut at the end (announced with `aria-keyshortcuts`,
  not read into the name). The keyboard model is every toolbar menu's: arrows, Home and End,
  Escape back to the chevron, Tab out; it opens on the current tool.
- **The active tool is filled**, as Figma fills it — with `--tool-active`, a step darker than
  `--accent`, because Figma's blue under a white icon is 2.99:1, one hundredth under the 3:1 a
  state graphic owes. The fill is the shape the state needs, so it carries no underline.
- **A pointer**: *Select* (V) is the board as it always was — a drag on the empty canvas moves the
  view, Shift and a drag selects — and the *Hand* (H) moves the view from anywhere, over cards too,
  selecting and editing nothing; the cards stop taking the pointer (React Flow writes
  `pointer-events: all` inline on each node, hence the one `!important`). Comment mode (C) wins over
  either while it is on, and picking a pointer leaves it. A read-only board keeps Select.
- **Folding stays** (12.4, 22.9), in the documented order with the creative family first. Measuring
  it found a bug the labelled bar hid: the overflow hook read the bar's chrome from a box its panel
  caps, so on a narrow canvas the chrome looked small enough for everything to fit and nothing
  folded. It reads the content's width now (`chromeWidth`), and at 640 px the bar folds to the
  pointer, Section, the overflow and Comment.

## The Figma design pass (phase 37)

The owner redrew Trace's panels in Figma (file *Lattice-plattaform*, 2026-10-10) and asked for a
component function that works as Figma's. Each panel's frame is its specification; the panels
keep every control and behaviour they had, and change how they are laid out and drawn. The
pass's surfaces outside Trace — the Board, the documents suite, Home, Settings — are in
figma-pass.md.

### 37.1 — Layers, v3

Code: the Core's `components/creative/LayerTree.tsx` (the rows), Trace's `TraceLayers.tsx` (the
panel around them). Test: `LayerTree.test.tsx` (*the v3 rows*). Frame: node 55:12021.

- **Every row is a framed strip** — the panel's surface and its border — and a **root row** (a
  layer) is a step lighter, so a drawing's structure reads at a glance. Names are in the ink colour
  wherever they were muted.
- **A selected row** is the accent's soft tint inside an accent border, and keeps the bar at its
  edge, so selection is never a colour alone. The tint is written as `bg-[var(--accent-soft)]`: the
  `bg-accent-soft` utility draws nothing, because the Tailwind theme never mapped the token — a
  latent fault in ten places, left to its own change since mapping it would put accent text on the
  tint, under 4.5:1, in three of them.
- The search, the filter, the list and the footer are 8 px apart; the layer's options are at 60 %
  until hovered and an unlocked padlock at 35 %; the layer count is in the ink colour.

### 37.2 — Artboards, v3

Code: `TraceArtboards.tsx`; the `--active-fill` token in `styles/index.css`; the token reader
`src/test/cssTokens.ts`. Tests: `activeFill.test.ts`, `boardToolbar.test.ts`. Frame: node 55:12138.

- **The active artboard is filled**, its number, name and size in the same colour; the others are
  plain rows. The fill is `--active-fill`, the app's one filled "this one" state, which the active
  tool of 36.28 now uses too. The frame's #0075ff under #e8e8ea is 3.44:1, and a fill that carries
  11 px text owes it 4.5:1 while standing 3:1 off the dark panel as a state — a narrow band of blues;
  #0070d0 is in it (4.97:1 for white, 4.97:1 on the light panel, 3.16:1 on the dark one), measured
  in every palette by a token reader that follows `var()` and the themes' cascade.
- **Name** sits above its field; the actions are one a row, the panel's width; the sections are 8 px
  apart.

### 37.3 — Properties, v3

Code: `TraceTransform.tsx`, `TraceAlign.tsx` (the compact section), `TraceShapePanel.tsx`,
`TracePanels.tsx`. Frame: node 55:12317.

- **The section titles are in ink** — Transform, Align, Pathfinder, a shape's — with a little room
  under them; the sections are 8 px apart.
- **The quick transforms and their reset share one box**: the five icon buttons framed on it, and
  *Reset rotation, scale and shear* the box's width under them.
- **A setting's name sits above it**: *Unit* over a select the panel's width; *Arrow key step* over
  its field, with the step's unit beside it at 68 px. The unit had been asked for a fixed width
  that the field style's own `w-full` overrode, which wrapped the label over four lines in Italian;
  a fixed-width variant of the field (`FIELD_FIXED`) keeps it.

### 37.4 — Swatches and Colors, v3

Code: the Core's `paint/SwatchesPanel.tsx` and `paint/ColorEditor.tsx` (its `size` prop), Trace's
`TracePaint.tsx`. Frames: nodes 55:12659 and 55:12731.

- **Colors** is drawn larger: Fill and Stroke 32 px chips with their names in ink, the swap a
  32 px square, the paint kinds 28 px, all rounded 8; the colour's chip, its hex and its space on a
  32 px row; each component's number box 24 px. The larger editor is `ColorEditor size="large"`:
  inside a gradient stop, an effect or an override the editor keeps the compact size. Larger
  classes are derived from the compact ones (`FIELD_LARGE`, `SLOT_BUTTON`…) rather than stacked on
  them, so two height utilities never compete.
- **Swatches**: Show and the three View buttons 8 px apart, the chosen view framed; when Show
  narrows to nothing, a **card** says so with what project swatches are; the actions are one a row,
  the panel's width.

### 37.5 — Typography, v4

Code: the Core's `type/TypePanels.tsx` (shared with Folio), Trace's `TraceType.tsx`, the `.check`
rule in `styles/index.css`. Frame: node 55:12817.

- **Every section is a card** (`TypeSection`): the panel's second fill, a hairline, 8 px corners,
  12 px inside, its title in small capitals. **Quick preview** opens the panel (`TypePreview`): the
  font named as the Font field names it, set in the face itself at 24 px, and "24 pt · Regular ·
  100% · Left to right" under it — a value that differs across the selection says "Mixed".
  **OpenType** is a card of its own, its features framed toggles two to a row (`TypeCheck`).
- **Fields** are 28 px with 6 px corners, their name above and their unit inside at the right;
  Character pairs them as the frame does (Font / Weight, Italic / Kerning, Size / Leading, Tracking /
  Baseline shift, the two scales, Case / Position, Language the card's width). A name that wraps —
  Italian's are longer — lifts itself, not its field, so a row's fields stay level.
- **On and off**: a button that is on — Italic, the alignment, the style in use — takes the card's
  fill and ink; off, the panel's fill and muted words. A toggle's words are ink while it is on. A
  control that cannot change is drawn at the frame's 40 %: the special characters while no text is
  being edited, an OpenType feature the font does not implement.
- **Alignment**: the frame's four across, then *Justify all lines* the card's width. Four across
  needs about 18 rem in English, so in a dock narrower than the frame's 352 px — the default 280 is —
  they go two by two (a container query), and Italian's longer words take a second line rather than
  leave their box.
- **Glyphs**: the twelve special characters are the frame's 24 px chips on one row where it fits — a
  chip gives up to 2 px of width before the row breaks (nine and three at 280 px); the frame draws
  the first ten. The glyph grid's eight columns share the box's width.
- **The checkbox** (`.check`): the frames draw it dark, in the panel's fill, where the browser draws
  a white one. Checked, it is the active fill under a white tick (37.2's 4.97:1 pair, not the
  frames' #0075ff). Its edge is the muted grey, not the frames' hairline: unchecked, the box is the
  whole control, and #38383e on #232327 is 1.3:1 where 1.4.11 asks 3:1 (`check.test.ts`). Other
  panels' checkboxes take it as their frames are done.
- **Inter is no longer "missing"**: the frame was captured in a drawing with no text, where nothing
  had registered the bundled faces yet, so the panel offered Inter — which ships with the app — as a
  missing font, with no features and an empty glyph grid. The panel now registers them as it renders
  and asks the text engine for the face it shows (`requestFaces`), so the preview, the features and
  the glyphs are the font's own. The frame's empty grid and "— Missing fonts" were that state.

### 37.6 — Assets, v3

Code: Trace's `TraceLinks.tsx` (`TraceAssetsPanel`) and `TraceSymbols.tsx`, the Core's `PanelHost.tsx`,
`components/IconsCreative.tsx`. Frame: node 55:13088.

- **Assets is where things are kept.** The frame puts a **New asset** card — its name, Keep in
  Document | Project, Create with the component glyph — over **This document** and **Project
  library**, then the **linked files**. The first three are the symbol library of 26.9, moved here
  from the Symbols panel (`NewSymbol`, `SymbolList`, `SymbolNotice`, `useSymbolLibraries` are lent
  by `TraceSymbols.tsx`): this is where components will live (37.10). The **Symbols panel keeps the
  selected instance** — what it is an instance of, its overrides — and says where the rest went;
  its *Show in Assets* asks the shell for the Assets panel (`requestPanel`, as 36.25's Links does),
  which opens on that symbol's row.
- **Every part is a card**, 10 px corners on the panel's second fill; a library's symbols are
  framed rows, the open one in the accent's tint, its actions the frame's 28 px buttons. The New
  asset card's badge says what Create would make an asset of: the frame's *Empty* while nothing is
  selected, the count of objects otherwise. Its words are ink rather than the frame's grey: muted
  on the badge's fill is 4.0:1, under 1.4.3's 4.5.
- **Linked files**: with none, the frame's empty state — an image glyph on a tile, *No linked files
  yet*, how to add one — and its note. The frame's note says linked assets "stay synced"; a link
  here takes a new version when its placements are updated, so it says they stay *tied* to their
  source file. With files, the same card lists them, each placed or given a new version.
- **The panel position menu** (`PanelHost`, every creative panel): the frame draws it open — each
  place a framed 32 px row, its glyph on a tile, a window for *Float* and a monitor for the docks.
  The two glyphs are new and only the creative shell draws them, so they live in
  `IconsCreative.tsx`, out of the first load as `IconsTrace.tsx` is.

### 37.7 — History v3 and Comments v2

Code: the Core's `CreativePanels.tsx` (`HistoryPanel`, every environment's), Trace's
`TraceVersions.tsx` and `TraceComments.tsx`. Frames: nodes 55:13165 and 55:13210.

- **History** opens on an **Undo** card: *Nothing to undo*, or the steps undo would take back with
  the note that it takes back only your own. Under a rule, **VERSIONS** with *Save a version* at its
  right — the frame's framed button, a plus beside ink words — and, with none yet, a dashed card:
  a clock on a round tile, *No versions yet*, and how one comes to be. Each version is a card.
- **Comments**: *Show resolved* on top, as a `.check`. With nothing to show, a card — the comment
  glyph on a tile, *No comments on this drawing yet*, how to add one, and the note that resolved
  comments are hidden by default. When there are comments but every one is resolved and hidden,
  the same card says so instead (*Every comment here is resolved*), rather than that there are
  none. Threads are cards, their actions framed.
- The frame's checkbox is 16 px with 4 px corners; the panel uses the app's one checkbox (`.check`,
  13 px, 37.5) so that every panel's is the same.

### 37.8 — Guides, v3

Code: Trace's `TraceGuides.tsx`. Frame: node 55:13257.

- The frame is the panel as it was, tidied: each section 8 px in, its rows 6 px apart, the app's
  dark checkbox (`.check`) throughout.
- *Rulers count from* is a name over **two choices one to a row**, the panel's width — the
  document's origin first, as the frame orders them. *Add guide*, *Guides from the selection* and
  *Delete all guides* are one to a row too, adding in bold. *On* takes the position's 16 px name
  column, so the two fields start together.
- The grid's **spacing and subdivisions are a row each**, the spacing half the panel wide.
- **Snap to** is named over its two columns (it was a screen reader's legend only).
- What is chosen — the rulers' origin, the guide's direction, the grid's kind — takes the panel's
  second fill and ink, as everywhere since 37.5, where it was an accent outline.

### 37.9 — Colour and print, v3

Code: Trace's `TraceColor.tsx`. Frame: node 55:13441 (drawn in Italian).

- The three sections — document colour, proof, output preview — sit under **rules**, as the frame
  draws them.
- **A setting's name at the left, its control at the right**: the colour mode's three choices, each
  profile's and intent's menu at 170 px (the name takes what the menu leaves, and wraps rather than
  push it), *Add a profile…* beside a *Profile* name, the ink limit's menu at its natural width.
  The output modes are named *Preview* over them.
- The plates' swatches are rounded 4 px; the checkboxes are the app's `.check`; the closing
  sentence — the preview does not change the document — is the output section's last line.
- What is chosen — the colour mode, the output mode — takes the panel's second fill and ink, as
  everywhere since 37.5, where it was an accent outline.

With 37.9 the Trace panels of the owner's frames are done; 37.10–37.12 make components work as in
Figma, on the symbol engine of 26.9 and in the Assets panel of 37.6.

### 37.10 — Components: the main on the canvas

Code: `model/components.ts` (new), `editor/symbols.ts` (`createComponent`, `restoreMain`),
the editor's `commit`, `makeComponent`, `goToMain`, `restoreMainComponent`; `componentsOverlay.ts`.
Issue #498. On 26.9's engine: the expanded tree, sparse overrides, nesting, the project library,
Find Usages and sync are as they were.

- **Create component** (F8, Ctrl+Alt+K, the Object menu, Assets' *Create*) makes the selection,
  where it is, the component's **main**: a group marked with the symbol it defines
  (`GroupDomain.component`), whose origin is the selection's centre and whose children are the
  component. Nothing is copied to a library and replaced, as 26.9 did (`makeSymbol` still does,
  for code that wants it).
- **The main is edited in place**, with every tool: it is a group to the renderer, hit testing,
  export and every structural edit. Instances are still drawn from the symbol's `objects`, so the
  editor's `commit` adds to every edit that touches a main's content the symbol's definition
  derived again from it (`syncMains`) — **one step**, which an undo takes back whole, a
  collaborator receives whole, and a project component's library entry is published from. A
  derived child keeps its identity while unchanged, so an edit elsewhere in a large main does not
  redefine what it did not touch; at the 25.7 scale (a main and 1,999 instances, 50,000 paths) an
  edit of the main costs less than building the drawing. Moving the main moves only itself. Its
  name is the component's: renaming one renames the other. 26.9's isolated editing session — its
  banner, Done and Cancel, Escape — is gone.
- **Instances**: a copy of the main — duplicated, Alt-dragged, copied with what holds it — is an
  instance, as in Figma: one component has one main. *Place* in Assets places one.
- **Go to main component** (double-click an instance, the context bar, Symbols, Assets) selects the
  main and brings it into view; in another drawing of the project (the symbol's `home`) the
  workbench opens that drawing there.
- **A main that is gone**: deleting it leaves the definition — its instances keep drawing — and
  records where it was (`lastMain`); *Restore main component* puts it back there, with the
  definition's ids, which overrides are keyed by — from any drawing of the project, which becomes
  its home. A symbol made before mains were on the canvas has none until it is restored, beside its
  instance. Where a main is travels with the definition, so its time moves on with it, and always
  forward: two edits in one millisecond are still one after the other to the library and to every
  copy, which keep the newer.
- Refused, and said: a component made inside a main, a main moved into another, and content that
  would make a component contain itself (the chain named, as 26.9 did).
- **Marked** as Figma marks a main: its name above it in the component colour, after the
  four-diamond glyph, and boxed in that colour when selected (`--component`, a violet lightened or
  darkened from Figma's #9747ff to give its 11 px name 4.5:1 on the pasteboard in every palette —
  `componentColor.test.ts`). The Layers panel names it *Main component*.
- **Ctrl+K** opens the command palette only on its own now: Ctrl+Alt+K had opened it as well.

### 37.11 — Instances: any appearance overridden, Swap, Push, Detach

Code: `model/overrides.ts` (new), `editor/symbols.ts` (`setOverride` widened, `setItemOverride`,
`setEffectOverride`, `setTextOverride`, `resetOverrides` by address, `swapInstances`,
`pushOverrides`), `model/crdt.ts`, `model/serialize.ts`, `TraceInstance.tsx` (new). Issue #499.
Figma's instance tools, on 37.10's components.

- **What an instance changes** widens from 26.9's four properties to the appearance of any
  object of its content: every fill and stroke — paint, opacity, blend mode, visibility,
  overprint, and a stroke's weight and style field by field — the object's opacity and blend
  mode, every effect's visibility and settings, and a text's words, character and paragraph
  attributes. Geometry and structure stay the main's, as in Figma: which fills, strokes and
  effects an object has, and in what order, is drawn in the main.
- **Each override is a property of something the main has** — a fill by its item's id, an effect
  by its effect's — so each property follows the main until the instance sets it, keeps its value
  through an edit of the main that does not touch it, and follows again once reset. A value equal
  to the main's is no override. One whose item or effect the main dropped is kept, said not to
  apply, and alive again on an undo: 26.9's rule. Every property is tested set, kept, reset and
  followed, and synchronised (`instances.test.ts`).
- **A text's words follow the main's type.** 26.9 stored the words with their formatting, so a
  change of the main's font never reached an instance whose words had changed. The words are
  now stored alone and set, as the instance is drawn, in the main's first run and first
  paragraph; the type an instance changes is laid over them. 26.9's words-with-type are still read.
- **Reset** one property (each line of a row), one object (the row), or all of them (*Reset all
  changes*, in the card and the Object menu).
- **Swap instance** — the card's chooser — shows another component in the instance's place and
  keeps what it changed of the objects that match by name: the same names from the component's
  top, or the one object of that name; a fill on the fill of its kind in the same place, an effect
  on the one of its kind in the same place. What found no place is named in a notice. An instance
  still named as its component takes the new one's name; one step; a project component comes into
  the drawing with every symbol it places.
- **Push changes to main component** makes the instance's changes the main's own, and the instance
  follows the main again, as one step: through the main when it is on this canvas — which
  redefines the component as any edit of the main does — or the definition itself when the
  component has no main anywhere. A change to a nested instance's content becomes that instance's
  override, inside the main. Refused, and said, when the main is in another drawing: it is edited
  there. A change with nothing to act on stays the instance's.
- **Detach instance** (Ctrl+Alt+B) is 26.9's Break link, named as Figma names it; a nested
  instance keeps what the outer one changed of it, merged item by item.
- **Synchronised a part at a time**: the `v` map is keyed `path#part` — a property, an item, an
  effect — so two people changing two properties of one object keep both. 26.9's whole overrides
  are read, and written again as parts the first time the instance changes.
- **Read field by field, in the order they were stored**, so a save, a load and a save write the
  same bytes; a field this build cannot read costs that field. Converting the document's colours
  (26.11) converts what instances change, and the separations count their inks.
- **Properties shows an instance above the rest** (`TraceInstance.tsx`): its component in the
  chooser, Go to main or Restore it, Reset all changes, Push, Detach, Show in Assets — then every
  object of its content, with what the instance changes of it, said in words beside its name. The
  Symbols panel shows the same card. Selecting a nested object on the canvas, and editing it with
  the rest of Properties, is not built: the card is where the content is changed.

### 37.12 — Component properties and variants

Code: `model/properties.ts` (new), `editor/componentProperties.ts` (new), the expansion in
`model/symbols.ts`, `TraceComponentProperties.tsx` (new), the Assets list in `TraceSymbols.tsx`.
Issue #500. Figma's component properties and variants, on 37.10's mains and 37.11's overrides.

- **Component properties** are declared on a main (Properties, with the main selected): a
  **Boolean** shows or hides objects, a **Text** sets a text's words, an **Instance swap** changes
  which component a nested instance shows — each named, bound to objects of the definition its kind
  can drive (`TraceSymbol.properties`). A property stores no default: its default is what the main
  shows at its first target, so it is changed by editing the main — from the card, which edits the
  main in one step (37.10's sync then reaches every instance) — and an instance that has not set it
  follows.
- **An instance sets them** from Properties: a check, a field, a chooser, each reset to the main's
  on its own (`InstanceDomain.properties`). A value stands for the overrides it means and is
  applied **under** the instance's own overrides; setting it clears the overrides it replaces —
  a text's words changed by hand take the property's. A value equal to the main's is not stored.
  An Instance swap that would put a component inside itself is refused with the chain, and one
  of the project's comes into the drawing with every symbol it places. 37.11 gains the override
  it rests on: `swap`, which component a nested instance shows.
- **Variants**: two or more mains *Combine as variants* (Properties, the Object menu) into one
  **component set** (`TraceSymbol.variantOf`): a new one named as the first, with one property
  whose values are their names — or the set one of them is already in, with its properties. A
  variant names the set, renames its properties in every variant, sets its own values, adds a
  property, leaves the set. Refused for one component, and across two sets.
- **An instance switches variant** from a select per property of its set: it swaps (37.11) to
  the variant with its values and that one changed — or, of those with that value, the one that
  keeps most of the others — keeping what it changed of the objects that match by name, and its
  property values on the new variant's properties of the same name and kind; what found no place
  is named.
- **Assets lists a set once**, where its first variant would be, opening on its variants, each
  named by its values as Figma names them — *Style=Primary*.
- Saved and loaded in stored order, so a save, a load and a save write the same bytes; a property
  this build cannot read is dropped with what instances gave it. An instance's values are part of
  its domain in the shared state: two people setting properties of one instance at the same moment
  keep the last writer's.

### 37.22 — a file dropped on the canvas comes in

Code: `TraceCanvas.tsx`, `importFiles.ts` (new — the reading the Import dialogue did, shared),
`TraceImportDialog.tsx`, the drop guard in `CreativeShell.tsx`. Issue #518, the owner's report of 2026-10-15:
an SVG, a PNG, a PDF or an Illustrator file dragged onto Trace was opened by the browser in a tab
of its own, and nothing came into the drawing.

- **The canvas takes files from outside** as it took a project's (36.26): a file let go on it is
  read by the importer for its kind — what it is comes from its bytes, so an Illustrator file with
  PDF content is a PDF and a PNG named `.jpg` a PNG — with the Import dialogue's defaults: a PDF's
  first page, an image embedded. It is centred where it was let go, in the layer the selection is
  in; several files land 24 screen pixels apart along the diagonal, so a stack of them can be told
  apart. All of them are **one step**, which one undo takes back, and they are left selected — the
  canvas names the selection, so a file that came in as it was says nothing more.
- **What did not come across is said.** A file no importer reads, or one an importer refuses — an
  Illustrator file saved without PDF content, an encrypted PDF — is named with the reason, as the
  dialogue says it, and the others still come in. One that came in with changes says them, its
  first three notes and a count of the rest; a PDF with more pages says only its first came in,
  and that Import chooses among the others.
- **The browser never takes a file.** While files are over the canvas its edge is drawn in the
  accent; in Review they are refused (the pointer says so, and a drop says the work mode does not
  allow it). Anywhere else in the environment — a panel, the rail, a bar — a file is refused the
  same way, by the shell, so no drop opens a tab: the canvas says it takes files before the shell
  hears of them.

### 37.23 — a drawing is a tab

Code: the `drawing` kind in `lib/nav/navUrl.ts`, `lib/tabs/tabSession.ts` and
`lib/entities/entityLabel.ts`; the store's `drawings`, `setDrawings`, `openCreativeDocument`
and the environment-aware tab actions; `lib/creative/modes/drawingIndex.ts` (new);
`components/creative/trace/drawingSlot.ts` (new), `TraceWorkbench.tsx`, `TraceContextBar.tsx`;
the tab strip. Issue #519, the owner's report of 2026-10-15: in Trace there must be tabs, as in
the other modes.

- **The drawing Trace shows is the selected tab**, in the project's strip beside the notes, sheets
  and code files, named by its title, with Trace's icon. Selecting it from any section goes back
  to Trace on it; selecting another drawing's tab shows that one, the drawing it showed written and
  let go; closing a drawing's tab moves to its neighbour as any tab does — Trace when the neighbour
  is a drawing. The URL carries it (`e=drawing.…`), so Back and Forward walk between drawings and a
  link opens one. The shell and Trace's surface stay as they were: the strip was always above them.
- **More than one drawing.** *New drawing* — the **+** beside the drawing's name above the canvas,
  `Ctrl/⌘+Alt+N` (`Ctrl/⌘+N` is the browser's), or Trace's empty state — makes one beside the
  others, named *Untitled drawing*, then *Untitled drawing 2*…, and opens it in its own tab. It is
  an edit of the project: in Review, and for a viewer, it is not offered. **The name above the
  canvas is the tab's**, and a click renames it there (the envelope's title, not an undo step).
- **Trace with no drawing open** — after its last drawing's tab was closed in it — says so, as a
  section with nothing open does, with *New drawing* and the project's drawings to open. The
  drawing whose tab was closed is kept a while (26.14), so choosing it again shows it at once.
  Entering Trace shows the drawing it last showed while its tab is open, else another open one,
  else the project's most recent. In a project with none it shows this same page and makes
  nothing: a file is made only by *New drawing* (2026-12-24; Forge, Folio and Flux alike).
- **Which drawing is shown is decided in one place**, `DrawingSlot`, tested without a canvas: a
  drawing still opening is never shown as another one selected meanwhile; 37.10's *Go to main
  component* in another drawing goes through that drawing's tab, then to the main once it is open;
  the Board's artboard card (36.27) and the project graph open a drawing in its tab.
- **A fix the tabs uncovered.** Letting go of a drawing's shared state (26.13) — its last hold
  released — called itself until the stack ran out: the release read the doc's own detach when it
  ran, by then the release itself. Before, it happened only when a kept drawing was let go after
  ten minutes, or for 37.10's jump to another drawing; with tabs, at every switch.
  `creativeDocs.test.ts` holds it.
- **Not done.** Drawings are not among Home's recents, the starred or the trash — those list the
  store's own entities, and a drawing cannot be deleted from the app yet. Switching between two
  drawings reopens the one switched to, unless it is the one kept: one drawing is kept at a time,
  as 26.14 set.

### 37.24 — Construction measures a composite as one element

Code: `editor/construction.ts` (a compound shape's item, the copy written back),
`services/construction/items.ts` (the units), the panel's selection hint. Issue
#520 — the owner's report of 2026-10-16: in the
analysis of complex artwork made of several paths, the group was not analysed as one composite
element.

- **A compound shape is the shape it paints.** Construction (26.17) read it as an ordinary group:
  the analysis measured its operands, what a subtraction removes and an intersection hides
  included, and with the shape selected alone each operand was a unit of its own. It is now one
  item — the boolean result, in world space, walked as a compound path is (`compoundShapeItem`) —
  and its operands are never evidence. Illustrator never asked this of the plugin: a compound shape
  there is a plugin item, which Logo Construction counted and skipped.
- **A composite selected alone is one element.** The plugin let one group or compound path selected
  alone stand for its parts, so the x unit, the widths, the gaps and the heights were measured
  between the pieces of one mark as if they were letters. Each selected item is now one unit,
  measured without the hidden parts, guides and clipping paths the snapshot skips; parts are
  measured apart by selecting them — a wordmark's letters, a mark's pieces — and the panel's
  selection hint says so. What is *read* is unchanged: every path of a composite still gives its
  axes, circles, diagonals and points. So are the components a geometrized copy's grid is centred
  on: a lone group still gives its parts there, so a small detached terminal does not drag the grid.
- **A geometrized copy of a compound shape** is the live shape when the grid kept its result's
  shape, the live shape moved whole by its transform when the grid only moved it, and the expanded
  result — as Expand makes it, painted as the shape is, its operands left behind — when the grid
  reshaped it: the regularized outline is the result's, and no edit of the operands would draw it.
- `drawing.test.ts` holds the units: one element alone, its parts when they are what is selected,
  no gap measured inside one mark. `editor/construction.test.ts` holds the compound shape: read,
  analysed, copied in each of the three ways, geometrized end to end. Each failed before the fix.
- **Not done.** The guided review protects or forces the result's anchors; an operand's anchor the
  result does not keep, selected inside the shape, is not one of them.

### Cut, copy and paste (2026-11-14)

Trace had no copy or paste: Ctrl+C and Ctrl+V did nothing, and the only way to make a second
object was Alt-drag or Ctrl+D. It writes and reads the suite's clipboard (25.5) now
(`editor/clipboard.ts`; commands `trace.edit.copy|cut|paste|pasteInPlace`; **Ctrl+C, Ctrl+X, Ctrl+V** and
**Ctrl+Shift+V** for Paste in place; an Edit menu in the context bar and the same four entries in a right click on the
drawing, each through the command gate: Review may copy, nothing else).

- **What is copied**: the objects selected whole, a path selected by its anchors (whole, as the object it is), a
  selected layer as what is in it; each with everything under it, and with where it *is* — its transform in the document's
  space — so a paste under another parent still lies where the original did. Only the roots are copied, once, in the order
  they were stacked in, not the order they were selected in.
- **What comes with it**: the symbols its instances draw (and the symbols those place) and the patterns its paints repeat,
  added to the drawing it is pasted into if it does not have them. A main component pastes as an instance of it, as a
  duplicate does (37.10; `copySubtree` is the one function both use). An image is the project's: it is pasted by
  reference inside its project and left out of a paste into another.
- **Two forms on the clipboard**: `native`, which only Trace reads and which loses nothing; and `vector`
  (`model/vectorClip.ts`, the form Forge wrote first in 28.11), the paths in the shared path model with the topmost flat
  fill and stroke. The second is marked lossy when a gradient, a pattern, type, an effect, an opacity or a group's own
  paint was left out, and a destination says so. Forge pastes it as shape layers (Ctrl+V there takes whichever of its
  pixel clipboard and this one was written last).
- **Where it lands**: in the entered group, else the layer of the selection, else the topmost layer that can be drawn into
  (`drawingParent`), above everything there, selected. **Paste** centres what was copied in the window — a copy that lands
  exactly on its original is a copy nobody sees; **Paste in place** keeps the position. A path arriving from another
  environment is centred by the bounds of its geometry.
- **Cut** is copy and delete in one undo step. A locked object is copied and stays, and the notice says why.

**Not done:** the system clipboard gets nothing (copying to another application, or from one: the creative-interop note
promises a flattened companion and this does not write it); no Paste Into / Paste on all artboards; a copy of text being
edited is the browser's, not this.

## 36.16 — the release

Issue #456, epic
#440. Code: `released: true` and `isReleased` in
`lib/creative/modes/index.ts`; the tab's refusal in `components/shell/SectionTabs.tsx`; the portal's
ledger in `lib/onboarding/portalClaims.ts` and its Trace surface in `components/portal/PortalArt.tsx`
(`TraceCentre`).

- **Trace is offered in production builds.** 26.14 left the decision to whoever owns the release,
  with [its table](#what-it-was-held-to-and-where-trace-is) in hand; the owner took it on
  2026-10-19, once the phase 26, 36 and 37 stacks were on `main`. The switcher, the URL resolver
  and the Board's artboard cards ask the registry, so they offer Trace with no edit of their own.
- **Four checks were deferred, not met.** The open budget
  (#441: 3.3–4.6 s against 2 s), the screen-reader
  walk (#442), a live Liveblocks backend
  (#443) and real GPUs
  (#444) stay open, and
  [`limitations.md`](../limitations.md#creative-suite--trace-forge-folio-flux) says each. So Trace is
  released as a beta: of the seven production-ready conditions, the open budget and the screen-reader
  walk are still unmet, and no subphase moved to `stage: stable`.
- **A refusal says what is missing.** Before the release every refusal a production build gave was
  `planned`, so the phase was the whole answer the tab had. A released environment refused for a
  capability (no WebGL2) or a narrow window (under 768 px) now says which, never a phase;
  `SectionTabs.test.tsx` holds it in both languages. The bar still hides the creative tabs below
  its 64 rem container query (`hideWhenTight`), as it did while they led nowhere — the bar's width
  budget was measured that way. Measured in the browser, that is a window narrower than 1,048 px:
  the top bar is the container, and 64 rem is counted inside its 12 px padding. There Trace opens
  from a drawing's tab, an artboard card or a link, and not from the bar.
- **The portal says it.** Trace left `PLANNED_ENVIRONMENTS` and is the portal's eighth built
  surface, drawn in the shell like the others, with its claim (`trace-vector-editor`) and the one
  against it (`trace-beta`); the hero, the surfaces' count and the roadmap block count eight and three,
  and `one-project-seven-surfaces` became `one-project-eight-surfaces`.
- **The first load grows 1.6 kB gzip** (+5,868 raw against the stacks' merge, attributed through
  the sourcemaps of both builds): Trace's drawing on the portal (+3,718 raw), its words there in both
  languages (+1,485 raw), the tab's refusal (+277 raw) and its words (+274 raw), and the ledger
  (+114 raw). The portal is the first thing a visitor sees and the bar is on every screen, so all
  of it is first-load. The plain build measured 952.526 kB, 24 bytes under the line where it rounds
  up, so the ceiling signed is the next tenth, 952.6.
- **Not done.** The smoke test of the deployed site #456 asks for — open, draw, save, reload, export,
  a second person joins — waits for the production deploy, and the second person for #443's live
  backend.
