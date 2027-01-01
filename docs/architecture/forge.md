# Forge — the raster environment

Phase 28 (milestone 18, epic
#207). Forge is built on the Creative Core
([creative-core.md](creative-core.md)) and held to its performance and testing documents
(creative-performance.md, creative-testing.md).

This document is written a subphase at a time, as [trace.md](trace.md) is: what each one built,
what it decided, and — as plainly — what it did not do.

Code: `src/lib/creative/modes/forge/` (model, raster engine, renderer, editor, words) and
`src/components/creative/forge/` (the workbench, its canvas, panels and dialogues). The first is
allowed to name Forge; the Core is not, and `coreIsGeneric.test.ts` holds it to that. One Core
service was added for Forge and is generic: `services/blendModes.ts`.

---

## Where Forge is on the maturity ladder

| Subphase | Stage | In one line |
|---|---|---|
| 28.0 Interface | **mocked UI** → superseded by 28.1 | The owner's frames on the Core's shell, over a sample document. |
| 28.1 Raster document and rendering engine | **functional** | Tiled, content-addressed document; GPU compositing; image tabs; canvas and image size. |
| 28.2 Selection and transform | **functional** | Selections are masks at document depth; marquee, lasso (free, polygonal, magnetic), wand, quick selection, colour range; modify, channels, crop; free transform resampled once. |
| 28.3 Layer architecture | **functional on the reference path; the GPU path is written and not compared against it** | Fill layers, smart objects (embedded and linked, transformed by a matrix and never resampled, with smart filters), eight layer styles, colour labels, layer comps; edit a smart object's contents and return them. |
| 28.4 Masks | **functional on the reference path; the GPU path is written and not compared against it** | One mask representation (tiles at the document's depth) made from nothing, the selection, a channel, a layer's pixels or a path; paint it, feather it, invert, apply, refine; the edit target always shown; quick mask and alpha channels; vector masks on the shared geometry with a Pen. |
| 28.5 Brush engine | **functional** | Stamped strokes spaced by arc length, steadying, pressure/tilt/rotation/speed dynamics, an opacity cap over flow, eraser, symmetry, presets as project records. |
| 28.6 Painting tools | **functional on the reference path; never driven by a pointer in a browser** | Ten tools on the one stroke engine (brush, pencil, eraser, mixer, blur, sharpen, smudge, dodge, burn, sponge); paint bucket, gradient (the ramp Trace draws) and pattern fill that write to pixels, masks, the quick mask and channels; the eyedropper's sample size and sources; the project's swatches; a stroke held off by the selection is said. |
| 28.7 Retouching | **functional** | Clone stamp (aligned, five sources, offset/rotation/scale, source preview), healing and spot healing (gradient-domain), patch, content-aware fill in a worker, red eye, frequency separation; retouching on an empty layer by default. |
| 28.8 Adjustment layers | **functional** | Sixteen adjustments as live, maskable, clippable layers in the working space, CPU-exact and on the GPU; histogram in a worker, clipping warnings, before/after, presets, `.cube` import/export. |
| 28.9 Filters | **functional** | Non-destructive filter stacks on pixel layers through a registration interface; eighteen core filters; one implementation for preview (proxied when zoomed out) and final render; apply as a background job. |
| 28.10 Colour management | **functional; the shader checked standalone on a GPU, never in the running app** | The Core's four RGB working spaces (sRGB, Display P3, Adobe RGB, ProPhoto) on one engine with Trace; assign and convert as two dialogues that state what they do first, exact between the spaces and recursive through smart objects; display converted to sRGB in the present pass; a soft proof with a gamut warning and a separations preview through the Core's ICC engine; 16 → 8 bits with a dither. No CMYK document mode. |
| 28.11 Typography and vector layers | **functional** | Shape layers on the shared geometry and stroker, text layers on the shared rich-text model, layout and glyph outlines, both drawn from their definitions at the resolution asked and rasterised only on request; a path as a selection, copy and paste of paths through the creative clipboard, and placement that asks link, embed or rasterise. Text is typed on the canvas and set by the suite's type panels (those Trace shows); shapes are drawn with tools and reshaped with the Pen; text on a path. No warp text. |
| 28.12 RAW and image pipeline | **functional, on files built for its tests** | The RAW decision (embedded previews, not demosaicing); import of JPEG, PNG, TIFF, PSD, WebP, AVIF, HEIF, GIF, BMP and camera raw previews in a worker, at the file's depth, its profile honoured, refusals naming the format; EXIF, IPTC and XMP read, edited, preserved, and written by a stated policy; batch import as a cancellable job; Develop as an adjustment layer; PNG, JPEG and WebP export. Not yet run on real camera files. |
| 28.15 Production gate | **hardened where built; not production** | The 25.8 harnesses on Forge and 8000 × 8000 × 24 measured in Node and a browser; what that found, fixed. Five of the seven conditions met. |
| 28.13 Import and export | **functional; AVIF only where the browser writes it, which Chrome does not** | PNG, JPEG, WebP, AVIF, TIFF and a PDF that keeps text and shapes over the picture as vectors, several formats in one job; 16 bits where the format has them; the document's own profile embedded; the picture, a slice, the selection's box or a layer; an estimate of the size; resampling and encoding in a worker; a job that outlives its editor. Read back by Pillow, MuPDF, PDFium and Chrome. No PSD write. |
| 28.14 Cross-mode | **partial: Forge's side of the contract, with a real document on each side for Forge ↔ Forge, Trace → Forge and Forge → Trace (through the library); no Folio, no Flux** | Forge answers the render contract (region, resolution, never past its own pixels, colour statement, `native`); Forge pictures link each other at their own depth and space; every link says what its colours went through; loops are refused where placed; Find Usages, Links with Update all, Edit original; Publish to library. Nothing run in a browser. |

Forge was `implemented` but not `released` until 2026-11-14 (`src/lib/creative/modes/index.ts`): a development build
and a Vercel preview opened it while production named phase 28 — "not yet built" — about an engine that paints, selects,
retouches, adjusts, filters and exports. The owner released it that day, as Trace was (36.16): production offers it now,
and **it is still not production-ready**, which `limitations.md` and the gate below say condition by condition.

## 28.0 — the interface, before the engine

The owner's frames (Figma `93:2`, `764:140726`) registered as an environment: four workspaces
(Essentials, Photo develop — id `develop` —, Painting, Compositing), the raster tool rail with its families and keys, and
the panels, over a sample document that said it was one. Two Core additions came with it and stay:
per-environment workspaces (`registerModePresets`, `presetsFor`) and an `unsaved` persistence state.

Decided then and still true: **3D Studio and Photo Studio are not registered** — the design's
handoff calls the first a future concept and says the second is not part of phase 28; **Eraser is
Shift+E**, because `E` is the suite's Transform in every environment.

### The two bars (2026-11-15)

The frames' "Workspace switcher" (`479:212089`) and "Tool options / Essentials" (`479:212105`) are
drawn as the frames place them, both across the whole width above the rail and the docks:

- **The workspace bar** is the Core's `WorkspaceBar`, which an environment gets by passing a
  `WorkspaceBarSpec` — the two colours of its mark and name — as the third argument of
  `registerModePresets`; the mark and name are the mode's own `iconId` and `labelKey`, and each preset's
  `iconId` is its tab's. The bar replaces the Core's `CreativeBar` for that environment only. Its
  `Workspace` entry is `WorkspaceSwitcher` in its `entry` variant: the saved workspaces and reset, save
  and manage, since the presets are the tabs. The Studios keep the bar (it is how you leave them) and
  lose Panels and Export, which would act on a layout they do not draw.
  An environment whose workspaces are disciplines picked from a menu — Trace's six — passes
  `tabs: 'work-modes'` (and `modeIcons`): the workspace in force is the first tab, the tabs after it are the
  work modes (Edit, Review, Present), and the cluster is not drawn at the far end.
- **The tool-options bar** is `ForgeContextBar`, published through the new
  `WorkbenchContribution.renderOptionsBar` and drawn by the shell, outside the canvas's error boundary and
  inside one of its own. It is not drawn over a workspace that owns its controls, nor in Present.
  The frame's controls are real ones: Auto-select is the Move tool's `autoSelect` option, **Show
  controls is the Free transform tool** (the handles are a transform session's; the Move tool draws
  none), New mask is `editor.addMask()`, Adjustment and Filter are the menus the Layer and Filter menus
  already had, undo and redo are the editor's.
- `--lattice-brand-forge` (#9747ff) is the mark; the name is written in `--lattice-brand-forge-ink`, the
  code kind's violets, because #9747ff is 3.5:1 on the dark panel and 12 px text needs 4.5
  (`brandColors.test.ts`).

The glyphs are the frames' own. The four Forge's frames draw and the icon sheet does not have —
`forge-layer-pixel`, `forge-histogram`, `forge-brush`, `forge-smart-object` — are in
`components/IconsForge.tsx`; the rest come from the sheet "Lattice / Function Icons", which is
`components/lattice-glyphs/` (252 glyphs at 16 px, generated by `scripts/gen-lattice-glyphs.mjs`; see
the changelog): `model-3d` and `photo-scene` (Board), `select` and `undo`/`redo` (Common),
`transform-bounds`, `mask`, `curve-editor` and `effect-stack` (Motion), `workflow-presets`
(AI), `panel-properties` (Panels) and `file-export` (Common), the last three registered by the Core's
workspace bar as `ui.workspace`, `ui.panels`, `ui.export`, with Lattice AI's brand mark
(`IconsWorkbench.tsx`) as `ui.ai`. The path data is the frames' SVG as exported, on the 16-unit grid and
1.2 stroke, in `currentColor` — drawn in the muted grey, and in the accent where the control is the
current choice. `forge.layers.pixel`, `.mask`, `.adjustment` and `.smart` are the frames' glyphs too, so
the Layers panel and the layer chip draw the same ones, and so are the Develop, Curves, Filters and
Brush panels'. Of 28.0's stand-ins, these are replaced; the tool rail's and the other panels' are not,
because neither the frames nor the sheet draw them yet.

Not done: the option rows the frames draw for Develop, Painting and 3D Studio (this bar has the tool's own
options after the frame's controls, as before); Auto-select's menu has one entry, because the engine has no
group mode.

## 28.1 — the raster document and its engine

### The document

A Forge document is the Core's object tree (25.4) — layers are objects — whose pixel layers, masks
and saved selections hold **tile maps**: tile coordinates to tile ids (`model/types.ts`).

- **Tiles are 256 × 256** pixels of the document grid, and a layer's tiles stay aligned to it: a
  layer has no offset, so tile (x, y) of the picture is tile (x, y) of every layer, and compositing
  a tile is one pass per layer. Moving a layer re-tiles it — an exact copy for whole pixels.
- **A tile id says what the tile is** (`raster/tiles.ts`): `c8x4:<hash>` is content, named by a
  128-bit hash of its bytes; `u8x4:ffffffff` is a uniform tile whose id *is* its value. An absent
  key is transparent (or a mask's background). So an empty layer costs nothing, a white background
  costs one string per tile and **no pixels**, and a retouching layer costs the tiles it touched.
- **Tiles are immutable.** An edit makes new tiles and a `tiles` patch names both ids per key. Undo
  is a swap of ids, the GPU's texture cache is keyed by id and cannot show a stale tile, and two
  identical tiles are stored once.
- **Bit depth: 8 and 16 bits per channel**, straight (not premultiplied) RGBA. 8 → 16 is the exact
  ×257 expansion; 16 → 8 rounds, and its menu item says so. **32-bit float is out of scope** for
  phase 28: it changes every texture format and doubles memory again, and nothing in the phase
  needs scene-referred values. A document records its working space (sRGB, Display P3, Adobe RGB or ProPhoto, the Core's
  `RgbWorkingSpace`; the last two are 28.10's).
- **Blending happens in the encoded values by default**, as in the reference raster editors —
  blend modes are defined there, and a file blends the same in Forge as anywhere else. A document
  can blend in linear light instead (`color.linearBlend`); both compositors honour it.

### Where the pixels live

`raster/tileStore.ts`. Every content tile is a blob in the project's storage under
`forge:<document id>:<tile id>`, deflated where the platform can (`CompressionStream`), with a
16-byte header. The payload — JSON, through the Core's `CreativeDocumentStore` — holds ids only, so
**pixels never pass through the payload or the CRDT** (#159's rule; the Core's persistence note says
the same).

- **Saving writes the tiles first**, then the envelope and payload: a stored payload never names a
  tile that is not stored. Then tiles nothing names any more — not the document, not its history —
  are deleted.
- Tiles are stored **per document**, never shared across documents: deleting a tile that no longer
  belongs to *this* document can never break another.
- **Integrity:** a tile read back is hashed again; bytes that do not match their id make the tile
  *missing*, never a different tile. The status bar's health slot counts missing tiles, and a
  document whose payload does not parse is refused as damaged and left as it is.
- **Residency:** decoded tiles are held to a byte budget (192 MB by default) and the least recently
  used *stored* ones are let go beyond it. Tiles that exist nowhere else — made by an edit not yet
  saved — cannot be let go; past 96 MB of them the editor saves at once, which makes them evictable.
  Under critical memory pressure the store drops everything that can come back.

### Compositing

Two implementations of one algorithm, side by side, as Trace's renderer and its software rasteriser
are:

- **The reference compositor** (`raster/composite.ts`) — premultiplied floats, one tile at a time.
  Export, sampling a merged colour, merge down and flatten read it, and the GPU path is checked
  against it.
- **The GPU compositor** (`render/compositor.ts`, WebGL2). The screen is drawn from **projection
  tiles**: one tile's layer stack composited into a 256 × 256 target, half-float where the GPU can
  render to it (`EXT_color_buffer_float`), 8-bit otherwise (the status bar says which). Each
  projection remembers the **signature** of what it was made from — every layer's state and the id
  of every tile it read; a layer with no tile there is left out — and is composited again only when
  that changes. Because ids name immutable content the signature is exact: painting one tile
  recomposites one projection.

Both handle the 27 blend modes of `services/blendModes.ts` (the W3C sixteen, by the same formulas
and names as Trace — `composite.test.ts` checks them number for number — plus dissolve, the linear and
vivid families, hard mix, subtract, divide, darker and lighter colour), opacity and fill as separate
values, layer masks with density, **clipping** (the clipped layers composited atop their base, then
blended with the base's mode — "blend clipped layers as a group", the reference editors' default),
**isolated groups**, and **pass-through groups** whose opacity fades between what was below and what
the group made of it.

16-bit tiles are uploaded as integer textures and read exactly. Zoomed out, the compositor reads
**mip levels** (`raster/mip.ts`): each level a 2 × 2 box filter of the one below in premultiplied
alpha, made on demand and remembered by the ids of its four children, so an edit makes new mip
tiles only along its own chain.

**Losing the GPU context loses nothing**: every texture is a cache of a tile in the store, and a
restored context composites again from it (`compositor.test.ts`). An allocation that fails is
memory pressure, reported to the Core's `creativeMemory`, and every GPU cache is let go.

### The editor and the workbench

`editor/editor.ts` is one open image: its Core session, its tile store, its history, its view.
Every edit enters through `apply(patch, label)` as one undoable step. The history uses the Core's
per-origin rules with one difference, stated in `editor/history.ts`: an entry costs **the pixels
only it keeps alive** (the tiles it names that the document no longer does), not the length of its
JSON — a raster patch is a few dozen ids and holds megabytes.

What a person can do in 28.1: create an image (size, resolution, 8/16 bits, sRGB or Display P3,
white, black or transparent background); add, duplicate, delete, rename, hide, lock, reorder,
group and ungroup layers; set blend mode, opacity, fill and clipping; add and delete masks; protect
pixels, position or transparency; move a layer (the shared Select tool, see the divergence register)
with the arrow keys or a drag, previewed on the GPU from a **floating** copy and committed exactly;
merge down; flatten; change the canvas size from an anchor; resample the image; convert 8 ↔ 16 bits;
blend in linear light; sample a colour (point, 3 × 3, 5 × 5; merged or one layer); and pan, zoom,
rotate and flip the view, with a pixel grid from 8 screen pixels per image pixel.

**Canvas size and Image size are two commands**, each with a sentence saying what it does to the
pixels before it runs (#159). Resampling (`raster/resample.ts`) offers nearest, bilinear, bicubic
(Keys, a = −0.5: the default for Image size and every transform) and Lanczos (3 lobes), all in
premultiplied alpha and all widening the kernel when reducing; a uniform layer is resized without
being resampled at all.

**Images are tabs.** A Forge document is a tab of kind `image` in the project's strip, mirrored in
the store's `drawings` (the same index as Trace's drawings, which now carries a tab kind), named in
URLs as `e=image.<id>`, and kept while Forge is not shown (the Core's 26.14 arrangement).

### Measured (2026-11-07, development laptop, Chromium, development build)

- **GPU against the reference**, through `window.__forge.parity()`: one 256 × 256 tile of a
  gradient layer at 25–75 % alpha over white, for multiply, screen, overlay, soft light, colour
  dodge, difference, hue, luminosity, linear light, hard mix, divide and dissolve; then a clipping
  group, an isolated group in difference, a faded pass-through group, a masked group, the same at
  16 bits, and at 16 bits in linear light: **0 pixels differ by more than 2/255** in every case; the
  largest difference is 0.24 of one 8-bit level (the half-float projection).
- A new 1920 × 1080 image at fit: 12 projection tiles composited in 61 ms on the first frame.

These are spot checks, not the 25.7 benchmark: the raster target (8000 × 8000 × 24) is 28.15's.

### What 28.1 did not do

- **No benchmark at the 25.7 raster target**: measured in 28.15. Mip tiles are not stored, so opening a
  large image at fit reads every level-0 tile once.
- **Heavy operations run on the main thread.** Image size, canvas size, depth conversion, merge and
  flatten yield between layers but do not use a worker yet.
- **No versions** for Forge documents. Realtime came with 45.1 (collaboration.md). Tiles deleted by a
  crash between writing a tile and saving its payload can be left behind in storage.
- **A layer mask's feather is stored and not applied** when compositing.
- **Deleting an image**: there is no way to yet, and `TileStore.deleteAll` has no caller, so its tile blobs stay.
- Not walked with a screen reader, and checked on one GPU only.

## 28.2 — selection and transform

### A selection is a mask

The active selection is a **one-channel tile map at the document's depth** (`ForgePayload.selection`),
absent tiles not selected (`raster/mask.ts`). So an anti-aliased edge and a feather keep every value
they have — 16 bits of them in a 16-bit document — and selecting is an **undoable step** in the
history, as in the reference editors; a reopened image has the selection it was left with. While an
operation works on it, a selection is a dense rectangle of floats over its own bounds.

- **Shapes** are rasterised with coverage: a rectangle exactly at fractional edges, an ellipse and a
  polygon by 4 × 4 sub-samples per pixel (the polygon by an edge table per sub-scanline, non-zero
  rule). The marquee's rectangle snaps to whole pixels unless anti-aliased on purpose.
- **Modes** follow the shared modifiers (25.3): Shift adds, Alt subtracts, both intersect; the options
  bar sets the default. On soft values they are the fuzzy-set operations — the larger value, the
  product with the complement, the product — so a feathered edge combines without a seam.
- **Modify:** feather (a Gaussian with σ = radius / 2), expand and contract by the **exact Euclidean
  distance** (Felzenszwalb's transform: corners round as a rolled disc would, and the new edge is
  anti-aliased by its sub-pixel distance), smooth, border, grow and similar (the wand from the
  selected pixels), inverse within the canvas.
- **Channels:** Save selection keeps the mask as a named channel in the document; Load selection
  brings it back, combined by mode. A layer's transparency loads as a selection.

### The tools

| Tool | What it does |
|---|---|
| Marquee (M) | rectangle or ellipse; Shift after the press keeps a square or circle; a click deselects |
| Lasso (L) | freehand; **polygonal** (clicks, closed on the first point, a double click or Enter); **magnetic** — the cheapest path along edges (`raster/livewire.ts`: intelligent scissors, Dijkstra over a Sobel cost in a window around the last point, a point fixed every 48 px so the window stays small) |
| Magic wand (W) | flood fill (by spans) from the clicked pixel, tolerance in 8-bit levels on every channel including alpha; contiguous or anywhere; one layer or every layer composited |
| Quick selection | region growing from the colours a brush stroke covered — **not** the learned edge segmentation of the reference editors' tool, which this phase does not attempt |
| Crop (C) | a rectangle with the outside darkened; Enter crops. Exact — the canvas shrinks around the pixels, nothing is resampled — and what falls outside is deleted |
| Transform (E) | Free transform, below |
| Select (V) | with a selection, moves the selected pixels; without, the layer |

Colour range (Select menu) selects softly by distance to the foreground colour. Delete clears the
selected pixels, Alt+Backspace fills the selection with the foreground colour through its soft edge,
and Cut, Copy, Paste and Layer via copy / via cut (Ctrl+J with a selection) carry pixels through
Forge's own clipboard. Ctrl+Shift+I is the browser's developer tools and cannot be had: Inverse is
**Shift+F7**, the reference editors' other key, and Feather is Shift+F6.

The painting colours sit at the foot of the tool rail, drawn from the owner's frame ("Colora", `841:128779`) as Trace's
fill and stroke are (`ForgeColorWell.tsx`): the foreground in front of the background, the swap arrow (**X**), the default
black and white (**D**), and a click on either opens the shared colour picker on it — every change previewing, OK
committing, Cancel putting it back. What the frame also draws under them, Color / Gradient / None, is a *vector fill's*
setting and has no meaning for a raster image, so it is not here: the gradient tool already draws foreground to
background.

### Free transform

`editor/transformSession.ts`, `raster/transform.ts`. A transform is **one projective matrix** (a
homography) from the original pixels to where they are shown. Begun, the content — the layer, the
selected pixels, or the selection's outline alone — is lifted once; every handle drag replaces the
matrix; committed, the pixels are resampled **once**, from the lifted original, by bicubic
interpolation unless another is chosen. A hundred nudges in one session are one resample
(`selection.test.ts` checks that a hundred composed rotations are one rotation to 1e-9).

Handles: inside moves; a corner or an edge scales in the content's own frame about the opposite one
(Shift keeps proportions); outside a corner rotates (Shift in 15° steps); Ctrl drags a corner freely
(distort); Ctrl+Shift slides an edge (skew); Ctrl+Alt+Shift moves a corner and its neighbour
symmetrically (perspective). The four-corner homography is solved directly. The preview is the GPU's
floating layer through the same matrix (the shader divides by w); selected pixels float above the
layer as it stays, with the hole where they were.

### Measured (2026-11-07, Chromium, development build)

In the browser, through simulated pointer events: a marquee drag became one "Select" history step;
the Transform tool lifted a 200 × 200 layer, a corner drag from (500, 500) to (600, 650) made the
matrix a 1.5 × 1.75 scale about the opposite corner, and Enter wrote the scaled pixels.

### What 28.2 did not do

- **Edge refinement** (hair and soft edges) is not implemented; quick selection is region growing.
- **Selection operations run on the main thread.** A wand or an expand at the 25.7 raster target takes
  seconds ([measured in 28.15](#measured-at-the-target)), and #160 says such operations belong in a worker.
- **Warp and content-aware scale** are not implemented.
- A transform **clips at the canvas**: pixels moved outside it are deleted, not kept beyond the edge.
  Two separate transform sessions resample twice; a smart object is not resampled by either (28.3).
- The crop has no handles to adjust it after drawing (draw it again), and no "keep cropped pixels".
- Numeric entry of a transform (X, Y, W, H, angle) is not in the options bar yet.

## 28.3 — layer kinds, smart objects and layer styles

### Layers whose pixels are a function of a definition

Until 28.3 a layer was a pixel layer, a group or an adjustment. Two more draw their pixels from what
they are instead of from stored tiles, which is why they cost nothing to keep and stay exact at any
size. `computed/source.ts` is where a layer's own tile comes from, whatever its kind: a stored tile
read, a uniform value, or one made on demand — and made by the same code on the GPU's side and the
reference compositor's, so the picture a file exports is the picture the screen showed.

- A **fill layer** (`forge.fill`) is a solid colour, a gradient or a pattern over the canvas. A
  gradient's ends are fractions of the canvas, so it follows a canvas size by itself; a pattern's cell is
  in pixels and is scaled with the image. The gradient is the Core's (`services/gradients.ts`) drawn by
  the ramp Trace draws (`services/gradientRamp.ts`, taken out of Trace's paint for this), so the same
  gradient is the same picture in both (#164). Rasterize it to paint on it.
- A **smart object** (`forge.smart`) is content that stays what it is. It holds its **source**, a
  **rendition** of the source as tiles at the source's own resolution, and a **matrix** that places the
  rendition in the picture. The rendition is never resampled into the document: each document pixel is
  mapped back through the inverse matrix and read there, so a hundred scalings and rotations are one
  matrix, the last of them made from the original, and scaling back restores it exactly. A pure integer
  move is an exact copy; a magnified rendition is read bicubically; a shrunk one is read from the mip
  level its scale asks for, or — in the reference compositor, which has no pyramid — by averaging
  samples. Interpolation is in premultiplied values, so a transparent edge does not darken what it
  meets.
- **Smart filters** are the 28.9 stack on a smart object, with the same panel and the same code.

### Where the source lives

- **Embedded**: the source is a Forge document of its own, stored inside this one (a nested payload —
  its layers stay layers). *Convert to smart object* takes the selected layers, crops them to what they
  cover plus the reach of their effects and filters, and replaces them with one layer showing the
  composite. One layer hands its blend mode, opacity, fill, clipping and styles to the smart object (a
  blend mode has nothing to blend with inside a document of one layer); several keep theirs among
  themselves and are composited as a unit. *Edit contents* opens the content as the image: the tools,
  panels and undo work on it, a banner says where you are and offers *Return to image* or *Discard
  changes*, and returning draws the content once into a new rendition as one step of the image's history.
- **Linked**: the source is another document of the project or an image file in its library, by a
  reference (25.5). The layer keeps the reference, the rendition it last drew, and the matrix. *Place
  linked* draws the source once through the owner's render provider (25.6) — asking the registry to load
  the owner, never importing it — and an update is an action: the status (up to date, source changed,
  missing, no access) is shown, the picture changes under you only when you ask, a source that cannot be
  drawn leaves what the layer last showed and says why, and an update fits a rendition of a new size to
  the size the old one was shown at. A linked drawing is drawn again at the scale it is shown at, so it
  stays sharp. **Embed** is explicit and says what it gives up: it keeps the rendition as a pixel layer,
  at the resolution it was drawn, and drops the link; a drawing's vector is not kept. The links are
  recorded on the document's envelope (`model/references.ts`), so Find Usages and the link panel see
  them without opening the image.

### Layer styles

Eight effects — drop shadow, inner shadow, outer glow, inner glow, stroke, colour overlay, gradient
overlay, bevel and emboss — as a re-editable stack on any layer with pixels, registered the way
filters are (`styles/registry.ts`): an effect declares its parameters, its reach and a function from
the layer's silhouette to the images it draws, and the panel is made from the declaration. Shadows and
outer glow draw **below** the layer; overlays, inner glow and shadow, bevel and stroke draw **above**
it. The silhouette is the layer's own alpha *before* its fill opacity, which is why a layer at fill 0
still shows its stroke and shadow; layer opacity fades pixels and effects together. Effects follow
the layer's shape and ignore its mask unless the stack says the mask hides them. A clipped layer
draws no effects. The canvas edge is repeated in the region an effect reads, so a layer that reaches the
edge does not grow an inner shadow there. Image size scales a style's lengths with the image. Styles
copy and paste between layers, and a stack is saved as a **preset** of the project, the suite's
shared mechanism (brush and adjustment presets are the same).

### Stored form

The schema stays 1: the new layer kinds and the optional fields (`label`, `styles`, `comps`) are
additive, and a field is written only when it has a value, in a fixed order, so a document saved and
read back is saved again byte for byte. A smart object's embedded content is stored as a nested
document. A build that does not know a layer kind refuses the document and names the kind, rather
than opening it with the layer missing; an effect of a style the build does not know is kept and not
drawn.

### Labels and comps

A **colour label** is one of seven, drawn on the row with its name beside it — never only a colour.
A **layer comp** is a named set of layer states — shown or not, opacity, fill, blend mode, styles on or
off — saved, updated and returned to as one step each; the layers it names that were deleted are
reported and the rest are applied. Position is not a state: a Forge layer is always in document space,
and a comp that moved things would have to resample.

### What it touched elsewhere

`moveLayerBy`, canvas size, image size and bit depth each learned the new kinds: a smart object moves
and scales by its matrix and its rendition is converted with the document's depth; Image size scales a
fill's pattern and every style's lengths; a filter's mask, which the earlier operations skipped, now
moves, scales and converts with the layer. Free transform of a smart object commits as one more
matrix. Auto-select and the eyedropper see fills and smart objects.

### Measured (2026-11-09, Node, the reference compositor, single thread, 1920 × 1080)

Full-picture composites, first draw / drawn again (the tiles it made are kept):

| | first | again |
|---|---|---|
| Plain, one 1200 × 800 layer | 106 ms | 95 ms |
| Convert that layer to a smart object | 58 ms | 33 ms |
| Smart object, axis aligned | 177 ms | 88 ms |
| Smart object rotated 7° | 563 ms | 89 ms |
| Smart object shrunk to 25 %, rotated (averaged samples) | 351 ms | 72 ms |
| 500 × 400 layer with drop shadow, stroke and bevel | 975 ms | 202 ms |
| A full-canvas gradient fill over all of it | 487 ms | 293 ms |

These are the export path's cost. The screen's is the GPU compositor's, which draws the same kinds
within its 12 ms-per-frame derived-tile budget, and was **not** measured or compared pixel for pixel
against the reference path in a browser in this subphase.

### What 28.3 did not do

- **The GPU path is not verified.** It draws fills, smart objects and styled layers and the existing
  GPU tests (against a fake WebGL) pass, but no browser comparison against the reference path was made.
  Until one is, treat a difference between the screen and an export as a bug in the GPU path.
- **No text or shape layers** in 28.3: they are 28.11's, built on the computed-layer mechanism it made. Video and
  frame layers are 30.12's.
- **No realtime sharing of layer structure**: Forge has no shared session (no subphase builds one: 28.14 is
  interoperability), so the acceptance line "layer structure converges under concurrent edits" cannot be tested, and is
  not claimed.
- **Work inside a smart object is not saved until it is returned.** Returning happens when the
  tab is left or the image closed; a crash while a smart object is open loses what was done in it.
- **A rotated smart object's transform box is its bounding box**, not its oriented rectangle.
- **Duplicating a smart object copies its content**; the copies are independent, where the reference
  editors keep them linked to one content.
- **Several layers converted together are isolated**: a blend mode of one of them no longer reaches layers
  outside the set.
- **A rendition taken from a source was assumed to be sRGB**, not converted to a working space that is not;
  28.10 converts it (`linkedObjects.ts`).
- **Layer thumbnails** are not drawn in a worker with a cache, and the layer panel's behaviour at hundreds
  of layers was not measured here.
- **Styles are not baked on request** ("rasterize layer style"), and Image size does not scale filters'
  lengths (the reference editors do not either).

## 28.4 — masks

### One representation

A mask is a one-channel tile map **at the document's depth** — an 8-bit mask on a 16-bit image would
band — with the value an absent tile holds (reveal all is an empty map and white, hide all an empty map
and black, so a fresh mask on an 8000 × 8000 layer costs nothing). Every way of making one ends as that,
and everything that draws or edits a mask reads that and nothing else:

| Made from | How |
|---|---|
| Nothing | Reveal all, hide all |
| The selection, or a saved alpha channel | The tile map itself, shared (ids name immutable content) |
| A layer's transparency, luminance, or red, green or blue — of the layer alone or of the picture as it shows | The layer drawn by itself, or the whole picture, read tile by tile into one channel, weighted by coverage |
| A path | The shared vector geometry, filled (below) |

What a mask *does* to a layer is properties — `enabled`, `linked`, `density`, `feather` — so each is
undone alone and a dragged slider is one step. What changes its tiles is a step: painting, invert,
refine, apply. A mask works on every layer kind that has pixels, on a group and on an adjustment layer.

**Feather** blurs the mask when it is drawn — a Gaussian of radius `feather` pixels (σ = feather / 2, up
to 170) made per tile from the tile and its eight neighbours — and never in the stored tiles, so it can be
changed or switched off at any time and a layer moved or resized carries the sharp mask with it. The edge
of the canvas repeats rather than fading towards the background. One function (`raster/maskFeather.ts`)
makes the tile for the reference compositor and the GPU one; the GPU keeps it as a derived tile.

### What the tools edit

A layer with a mask has two things a stroke could land on, and the classic way to destroy work is not
knowing which. The edit target is per layer and is view state (not the document's, not an undo step); a
layer that is given a mask is switched to it, because painting is what follows. It is shown four ways, none
of which is only a colour: the pair of chips on the layer's row (the one being edited is pressed, has the
heavy border and a letter, **P** or **M**), the Properties section's two pressed buttons, words in a corner
of the canvas ("Editing the mask of Square" / "Editing the pixels of Square") with a ring round it, and the
key — `Ctrl+\` swaps them. Shift-click on the mask chip turns the mask off and on, and a mask that is off
is crossed through.

The brush paints the mask's **grey of the colour in the swatch** (white reveals, black hides, a grey half),
the eraser paints the *background* colour, a selection still holds the stroke, and a stroke is the same
tile-granular step it is on pixels. The retouching tools refuse while the mask is the target — they write
pixels, and the other way round would be the lost-work case — and say so.

### Quick mask, and channels

`Q` shows what the selection leaves out under a coloured veil (colour and strength adjustable, kept on the
machine) and the brush paints the selection itself: black takes pixels out, white puts them in. With no
selection everything is selected, so a first stroke of black selects everything but the stroke; a selection
that becomes everything or nothing is no selection. The same machinery edits an **alpha channel**. Each stroke
is an undoable step of the document's history; entering and leaving are not.

### Vector masks

A vector mask is a path as the *source* of the mask: the tiles are what the path draws, made again — in
the same undo step — whenever the path changes, so the compositor, feather, density, apply and the rest
see an ordinary mask. The geometry is the Core's: anchors with handles, flattening, validity and winding
are `trace/geometry/path.ts`, and every edit the Pen makes — append, close, move, bend a handle, insert,
delete, convert between corner and smooth — is a function of `trace/geometry/edit.ts`, the code Trace's pen
is made of. Forge has no Bézier arithmetic of its own (a test reads the source to say so). What is Forge's is
the filling of the flattened path into coverage (4 × 4 samples per pixel, by the non-zero or the even-odd
rule, optionally showing the outside) and the pen's gestures as a state machine (`editor/vectorMask.ts`).

The Pen (`P`): a click starts a path or adds an anchor, a drag pulls the handles out (a mirrored anchor), a
click on the first anchor closes it, Enter or Esc leaves it open, a click on an anchor or a handle takes hold of
it (one undo step for the drag), Alt-click on an anchor deletes it, a click on a segment inserts an anchor.
A path moves, resizes and scales with its layer and is drawn again from the moved path, which keeps it sharp
where moving its tiles would not. It cannot be painted: *Rasterize the path* keeps what it draws as a plain
mask, as a step of its own, and the picture does not change.

### Other operations

Invert (tiles rewritten, the background flipped — or, for a path, the outside shown), **Apply** (the mask
baked into the layer's alpha, density and feather included, and removed: destructive, said on the button's
panel, pixel layers only), Refine (smooth, shift the edge, harden, blur the stored mask — one step), load as
selection, save as channel, delete. A mask's thumbnail on the row is sampled across the canvas.

### Measured (2026-11-09, Node, the reference compositor, single thread, 1920 × 1080)

| | time |
|---|---|
| Plain composite, one full layer | 91–108 ms |
| The same through a vector mask (no feather) | 83–93 ms |
| Path to tiles: an ellipse 1600 × 900 | 57–75 ms |
| Composite with feather 30 / feather 120 | about 240 ms / 670–1,020 ms |
| A mask from the luminance of the picture | 272 ms |
| Invert / refine (feather 10 + smooth 4) / apply | 39 / 187 / 131 ms |

The reference compositor makes a feathered tile again on every composite; the GPU one keeps it. Not measured
on the GPU.

### What 28.4 did not do

- **The GPU path for feather is not compared against the reference path** in a browser, and neither is the
  quick mask's veil (an overlay drawn on a 2D canvas, tile by tile, with hairline seams possible at
  fractional zooms).
- **A layer has one mask**, raster or vector. Adobe-style pairs of a raster and a vector mask are not offered.
- **The Pen shares Trace's geometry and editing functions, not its interaction code**: Trace's pen is bound to
  Trace's editor and document. Converting an anchor between corner and smooth exists as an operation, but nothing in the interface calls it yet; there is no
  rubber band, no curvature pen, no multi-anchor selection, and the path is not edited with the Move tool.
- **Painting a mask was the brush and the eraser.** 28.6 added the gradient, the bucket, the pattern fill and
  made Edit › Fill and Clear write the grey of what they fill to a mask target; the tools that carry or change
  colour (blur, sharpen, smudge, dodge, burn, sponge, mixer) still refuse a mask.
- **Refine is the numbers, not a brush**: no edge-detecting refine brush, no "decontaminate colours".
- **A large vector mask is drawn again on the main thread** while a drag goes on, merged into one step; at
  8000 × 8000 a path with a canvas-sized area costs well over a frame per move.
- **Masks reach an export only as what they do** (a flatten, PNG, JPEG, WebP bake them in). A format that keeps
  layers and masks (PSD, TIFF layers) is not built: 28.13 decided against a PSD writer.
- **Layer structure and masks are shared since 45.1**, property by property: two people changing the same mask keep one.

## 28.5 — the brush engine

### A stroke is stamps

`brush/stroke.ts` turns pointer samples into **stamps** (dabs). It reads every sample the pointer
has — `getCoalescedEvents()` gives a pen's samples between two frames, with pressure, tilt and twist
— and places stamps **by distance along the path**, `spacing × size` apart, never one per event: a
fast flick that delivers two events 1,000 px apart still gets its stamps every few pixels, in the
same places as the same line drawn slowly (#163; tested). Each stamp's size, opacity, flow, angle
and roundness come from **dynamics** — a control (pen pressure through the brush's pressure curve,
tilt, rotation, speed, or chance) with a minimum and a jitter — and so do scatter and colour jitter
(foreground towards background, hue, saturation, brightness). Random choices come from a seeded
generator, so the same input makes the same stamps: what a regression test and a replay need.

**Steadying** is a string: the stroke follows a point pulled behind the pointer, which moves only
when the pointer is further than the string's length and only by the excess. Tremor shorter than the
string never reaches the stroke; when the pen lifts, the string is let out, so the line still ends
where the pen did. The string is measured on screen, so steadying feels the same at every zoom.

The **pressure curve** — and 28.8's Curves — is a monotone cubic (Fritsch–Carlson,
`raster/curve.ts`): a natural spline through rising points overshoots between them, which on a
pressure curve is a stroke that thins as pressure grows and on a tone curve a band darker than both
its neighbours (#166's "no overshoot artefacts"; tested). The editor is `CurveEditor.tsx`, with a
point picker and numeric input and output, so the curve is not mouse-only.

### Stamps become pixels

`brush/painter.ts` keeps a sparse **stroke buffer**, one float tile per document tile the stroke
touches. Each stamp adds `flow` of its coverage there (source-over, premultiplied), and the stroke
reaches the layer through an **opacity cap**: however many stamps overlap, it covers at most the
brush's opacity. So low flow builds up and low opacity glazes, and they read differently (tested:
sixty stamps at flow 0.2 never pass opacity 0.5). A stamp's shape is a round tip by its hardness or
a sampled tip, an ellipse by roundness and angle, with wet edges, a paper or canvas texture and a
dual tip as modulations; what depends only on the stamp is worked out once per stamp, not per pixel.

The stroke is blended onto the layer's own pixels in the document's **working space** — linear light
when the document blends there, decoded and encoded through the same tables the compositor uses —
at 8 or 16 bits (tested: half black over white is 128 in sRGB and 188 in linear light). It respects
the **selection** (the mask multiplies coverage) and **lock transparency** (colour changes, alpha
stays). The eraser lowers alpha; on a layer whose transparency is locked it paints the background
colour instead, as the reference editors do.

A tile the stroke reaches **that is not in memory** — evicted, or never loaded on a large image — is
not skipped: its stamps wait, in order, and are laid down when the tile arrives; pen-up waits for any
still loading. A stamp's effect on one tile does not depend on another, so the result is identical
to painting with the tile there all along (tested, and tested through the editor with every saved
tile evicted).

### From input to screen

Input and drawing are decoupled (`editor/painting.ts`). Samples become stamps as they arrive; the
preview is composed **once per frame**, by the canvas calling `flushStroke` just before it draws, and
only the pixels stamped since the last frame are composed again (each tile's dirty rectangle). The
preview is the active layer with its touched tiles replaced by **temporary tiles** — named by a
counter, not a hash (hashing 256 KB a frame would be the frame), never written — so the compositor's
exact signatures recomposite only the projection tiles the stroke is in. Their textures are dropped
the frame they are replaced (`TileStore.takeDropped`), not when the GPU budget fills. A stroke asks
for frames through `editor.requestFrame()`, which wakes the canvas without re-rendering a panel.
Pen-up interns the touched tiles by content and applies them as **one** `tiles` patch: one undo
step, an undo that swaps ids back.

The canvas draws the tip's outline (an ellipse by roundness and angle, through the view's rotation
and flip) instead of the arrow, a cross for a tip too small to see, and the symmetry axes dashed, as
the owner's Painting frame draws the vertical one. Symmetry is vertical, horizontal, four-way or
radial (2–32 segments) about the canvas's centre.

### The panels and the keys

Brush, Brush dynamics and Brushes are live (`ForgeBrushPanels.tsx`), and the options bar is the
frame's: preset, size, opacity, flow, pressure, stabilise, symmetry. They edit the brush of the
painting tool chosen last, so the eraser keeps its own settings. Tool settings are remembered on this
machine (`brush/toolState.ts`); presets saved in a project are a **project record**
(`brush/presets.ts`), so they travel with the project and reach whoever shares it; the seven of the
frame (soft graphite, dry ink, soft and hard round, chalk, watercolour, charcoal) and the eraser's
are part of Forge. Import and export read and write a checked JSON file
(`{ forgeBrushes: 1, presets }`); every field read is clamped, so a hostile file cannot make a
billion-pixel brush. `[` and `]` step the size (finer when small), Shift+`[`/`]` the hardness by
quarters (with AltGr aliases for layouts that type brackets that way); Alt with the brush samples
the foreground colour; Shift-click draws a straight line from where the last stroke ended.

### Measured (2026-11-07, Chromium, development build, 1920 × 1080 16-bit linear document at 28 %)

Through simulated pointer events on a 40 px brush: a pointer-move handler took 1.9 ms on average
(4.4 ms at most); a steady-state frame during a stroke recomposited one projection tile and uploaded
one texture in 7–8 ms, and the pointer-to-frame latency recorded was 13–16 ms; the first frame after
a cold reload took 41 ms. Pen-up (interning 16-bit tiles and the undo step) took 141 ms. GPU and
reference compositor agreed on every pixel of the painted tiles (0 pixels > 2/255).

### What 28.5 did not do

- **Sampled tips from an image** (defining a brush from a selection) and ABR import are not
  implemented: a preset file is Forge's own JSON.
- **Mixer brush, smudge and wet paint mixing** were not in 28.5; 28.6 added the mixer and the smudge as a colour
  carried along the stroke. Wet edges are still a stamp shape, not a pigment model.
- **Brush stamping runs on the main thread.** It is fast enough at the sizes measured, a 48 px brush at the
  raster target included (28.15); a 1,000 px soft brush on a 16-bit document is unmeasured, and a worker path
  is not built.
- The latency recorded is to the frame being submitted, not to the photons: the compositor's own
  delay is not in it.
- The eraser has no "erase to history" and no block mode.

## 28.6 — the painting tools

### Ten tools, one stroke engine

`brush/tools.ts` names ten painting tools — brush, pencil, eraser, mixer, blur, sharpen, smudge, dodge, burn,
sponge — and a tool is a **value**: its own brush (`defaultSettings`), its own preset, and the few numbers that are
only its own (`ToolOptions`: strength, range, exposure, sponge mode, wetness, load, mix, each checked and clamped on
the way in). The stroke is still the one of 28.5 (`brush/painter.ts`, `editor/painting.ts`): the same stamps spaced
by arc length, the same dynamics, steadying and symmetry, the same selection and lock on transparency, the same tiles
waited for, the same single undo step on pen-up. #164 says a separate stroke system per tool "is how a brush engine
rots", and a test holds it to that: every tool is read by the one path, and the engine has one `StrokePainter`.

What a tool adds is a `PaintOp` the painter applies where a stroke becomes pixels (`brush/ops.ts`), or a colour
source it asks at each pixel:

| Tool | What each stamp does |
|---|---|
| Brush, eraser | As 28.5. The temporary eraser is Ctrl+Alt held when the stroke starts. |
| Pencil | The brush with an **aliased** tip: coverage is 0 or 1 at every pixel, so a stroke has no soft edge (tested: every pixel is in or out). |
| Blur, sharpen | The stroke's coverage is how much of a Gaussian-blurred (σ 1 to 6 by strength) or unsharp-masked (σ 1 to 3, amount 0.5 to 2.5) copy of the layer replaces it. |
| Dodge, burn | Exposure: `2^(±stops × weight × coverage)`, `stops` being twice the exposure. The weight is the tone the tool favours — shadows `(1−Y)²`, highlights `Y²`, midtones `1−(2Y−1)²` of the luminance — so in linear light it is exactly a change in stops. Alpha never changes, and a pixel with no colour is left alone. |
| Sponge | Moves a colour away from, or towards, its own luminance by `1 ± amount × coverage`; the luminance stays. |
| Smudge, mixer | A `Finger` carries a colour along the stroke. The smudge picks up what is under its last stamp and lays it under the next, with a reach that grows with strength; the mixer carries a reservoir of the foreground that takes in what it crosses (wetness) and is topped up from its own colour (load), and lays down a mix (mix) of the two. |

Dodge, burn and sponge work in the document's **working space** — linear light when the document blends there —
at the document's bit depth, through the decode and encode tables the compositor uses (tested at 8 and 16 bits, in
linear light and not). The smudge and the mixer read the layer **as it was when the stroke began**, so a stroke is a
function of its path and a smear is a lagging copy of the picture, never a feedback loop; their rates are per pixel
of travel, so how closely the stamps are spaced does not change how far a smear reaches (tested). They need colour
to carry, so on a mask or in the quick mask — where a pixel is a grey — blur, sharpen, smudge, dodge, burn, sponge
and the mixer **refuse** and say so rather than do something else (tested); the brush, the pencil and the eraser paint
the mask.

### Fills

`editor/fills.ts`: the paint bucket, the gradient tool and the pattern fill are three ways of saying *what tile* and
*what region* to one function, `fillWith`, which writes through the selection's soft edge, at an opacity, honouring
the lock on transparency, to whatever the tools are editing — a layer's pixels, its mask, the quick mask or a channel
— as **one undo step**. The tile is made by the same code a fill layer is drawn from (`computed/fillTiles.ts`, 28.3),
and the gradient's ramp is `services/gradientRamp.ts`, the file Trace draws its gradients with; a test compares the
tool's pixels with a gradient fill layer's with the same ends, and the ramp's values with Trace's `rampOf` at the
same positions. On a mask or a channel the fill is written as its **grey**: a black-to-white gradient is a graduated
mask, at the depth of the document (tested at 16 bits).

- **The bucket** picks the pixels like the one clicked with the wand's own function (`raster/wand.ts`) — tolerance,
  contiguous or not, the active layer's pixels or the picture as it shows (all layers) — and pours the foreground, the
  background or a pattern, anti-aliased if asked. With transparency locked it colours what has paint and leaves
  the empty part empty (tested both ways: the lock is what holds it).
- **The gradient tool** drags a line over the canvas: linear, radial, angular, reflected or diamond, reversible, at an
  opacity, foreground to background. Edit › Fill and Clear, which 28.4 left writing pixels whatever the target,
  now write to a mask or the quick mask as grey too.
- **The pattern fill** is the bucket's third source: one of the generated patterns (checker, stripes, dots, grid,
  hatch or noise) at a cell size, poured over the region the click picks. `patternFillSelection` — the whole
  selection, at an angle — is written and tested, but **no menu entry or command calls it yet**.

### Sampling

The eyedropper is the shared registered tool (`eyedropper`), with Alt for the background. Forge's options bar gives
it the sample size (a point, 3 × 3 or 5 × 5) and where it reads from: the layer, the layer and below, the picture as
it shows (merged), or every layer **without its adjustments** (raw); all four are tested. Alt with a painting tool
samples for it. The bucket's "all layers" reads the picture as it shows, through the function the wand reads with.

### Colour and swatches

Foreground and background are the shared Colour editor of 26.5; swap and reset are as before. **Swatches** is the
shared panel (`paint/SwatchesPanel.tsx`) over the **project's palette**, the one Trace paints with: a colour swatch
sets the foreground, a gradient swatch the two ends of what the gradient tool draws (first stop foreground, last stop
background; the stops between are not drawn). Adding the foreground as a swatch of the project or the document,
importing an `.ase` library and the project/document scopes are the shared panel's own. It sits behind Colour in the
Essentials and Painting workspaces.

### A stroke held off by the selection is said

A stroke outside a selection paints nothing, as before (the selection multiplies its coverage). #164 asks that this be
*visible*: when the pointer is over a pixel the selection does not cover, the brush's tip carries a circle and slash
(`drawBlocked`), in a dark and a light stroke so it reads on any picture and a shape rather than a colour. The quick
mask and the channels paint the selection itself, so nothing is held off there.

### The interface

The options bar is the shared one of 25.2: the brush's size, hardness, opacity, flow, steadying and symmetry on every
painting tool (`[` and `]`, Shift+`[`/`]` as before), the tool's own numbers beside them, the fill's source,
tolerance and contiguity beside the bucket, the gradient's shape and direction beside the gradient. Keys: `n` pencil,
Shift+`b` mixer, `r` blur, Shift+`r` sharpen, Shift+`s` smudge, `o` dodge, Shift+`o` burn, Alt+`o` sponge, Shift+`g`
bucket; each tool keeps its own brush and its own preset, as the eraser already did. **The tools' icons are
stand-ins**, as 28.0's note says of every Forge glyph the owner's frames draw as raster.

### Tested on what

`paintTools.test.ts` (15) and `fills.test.ts` (10) run on the CPU reference path in Node, at 8 and 16 bits;
`forgeSwatches.test.tsx` (5) and `forgeOverlay.test.ts` (3) the panel and the overlay in jsdom. **Nothing of 28.6 has
been driven with a pointer in a browser**, and nothing has been measured there or on the GPU: the preview of a stroke
runs through the compositor 28.5 measured, unchanged, but a blur or a smudge's per-stamp cost in a browser is not
known.

### What 28.6 did not do

- **The smudge and the mixer read the active layer**, not the picture, and as it was at the stroke's start: a stroke
  that crosses its own path does not smear its own smear. "Sample all layers" for them is not offered.
- **The modifying tools refuse a mask**, as above. Smudging a mask's edge is a thing people do; it is not built.
- **The gradient tool is foreground to background.** There is no gradient picker with stops, no noise or
  transparency stops, and no gradient editor on the options bar: the project's gradient swatches can only give it
  their two ends. A multi-stop gradient is a gradient *fill layer* (28.3), which is the same ramp.
- **The temporary eraser's key is a choice made here** (Ctrl+Alt held when the stroke starts), not a convention
  read from another editor, and it is a modifier test in the canvas, not an entry of the keyboard map: it cannot be
  rebound.
- **No history brush, art-history brush, background or magic eraser, colour replacement or pattern stamp.** #164
  does not list them; they are not built.
- **A large fill runs on the main thread**: the bucket shares the wand's function, so at 8000 × 8000 it has the cost
  `limitations.md` gives the wand (a few seconds, page frozen). It was not measured separately.
- **The stroke is still stamped on the main thread** (28.5), now for blur and sharpen too, whose per-stamp work is a
  larger kernel; at a 1,000 px brush on a 16-bit document it is unmeasured.
- **The stand-in icons** of the new tools, and a keyboard map for them that has not been reviewed against
  Trace's keys beyond not colliding with them.

## 28.7 — retouching

### On an empty layer, sampling from below

Every retouching tool can write to a separate, empty layer above the active one while it samples
what is below — and does by default, because that is the professional workflow (#165): the photo is
never touched, a retouch can be lowered in opacity, masked or thrown away. The first stroke creates
the layer ("Retouch", tagged `forge.retouch` in its metadata so later strokes find it), and the layer
and what was written on it are **one** undo step (`editor.insertLayer`). The owner's "Ritocco e
clone" panel draws the switch ("Ritocco su livello vuoto") and the sample modes: the current layer,
the current layer and those below (the default), or all layers (`retouch/source.ts`). The picture is
read in the document's working space — linear light where the document blends there — as it is when
the tool starts, so a stroke never samples its own paint. When the picture is a single plain layer
(a photograph with an empty retouch layer above it), its pixels are read directly instead of
composited.

### Clone stamp

A clone maps each destination point to a source point through an anchor (the source set with
Alt-click, or the panel's "Set source", and where the stroke began), a rotation and a scale:
`q = S + R(−θ)(p − D)/s` (`retouch/cloneMath.ts`, tested both ways). **Aligned** keeps the first
stroke's anchor for every later stroke; not aligned, each stroke starts from the source again. Five
sources are kept, as in the reference editors; the panel shows the offset once a stroke has anchored
it, and edits it. Before a stroke the **source is always visible** (#165): the canvas draws the
source's pixels under the tip at the preview opacity, clipped to the tip, and marks the source point.
The stroke itself is the brush engine of 28.5 with a sampler instead of a colour: each pixel takes
the source's (bilinear, so rotation and scale resample cleanly), the tip's coverage and the opacity
cap apply as for paint, and the selection holds it in.

### Healing, spot healing, patch

Healing is gradient-domain blending (`retouch/poisson.ts`): the healed area keeps the source's
texture and takes the destination's tone. With f = source + c, the correction c is the **membrane**
— the smoothest function equal to destination − source on the area's edge, ∇²c = 0 inside — solved
coarse to fine (each level starting from the coarser answer, over-relaxed Gauss–Seidel). A smooth
correction changes tone and colour, never texture, which is why the edge shows neither seam nor
smudge. **Diffusion** (1–7, the frame's "Diffusione") sets how wide the band is where the healed
texture fades into the surrounding one — low for grain, high for smooth surfaces. The healing brush
shows the plain clone while it is drawn and heals at pen-up.

**Spot healing** needs no source: at pen-up it looks for one (`retouch/proximity.ts`) — offsets on
rings one to two spot-sizes away in sixteen directions, scored by how well the band just outside the
spot matches the band outside the candidate, and by how busy the candidate's inside is, so an edge or
another blemish is not copied in — or, in content-aware mode, synthesises the spot from around it
(small spots only; larger ones fall back to the nearby match). The **patch** tool heals the
selection from where it is dragged to (Source), or heals a copy of it where it is dropped
(Destination); outside a selection it draws one, freehand.

The quality bar is declared and tested on a fixture — a gradient under film grain with a dark
blemish (`editor/retouching.test.ts`, `retouch/retouch.test.ts`). Healing replaces the blemish's
grain with other grain, and two independent grains of ±5 levels differ by 10/3 ≈ 3.33 levels on
average: no heal can be closer to the original than that. So a heal passes when **its tone is right**
(no channel off by more than 1.5 levels on average) and **its texture is no further from the original
than other grain would be** (within 15 % of that floor); the healing brush, spot healing and the
patch all pass. On the edge, healing's step across the boundary stays under twice the clean picture's
own, and a plain clone's is more than three times healing's.

### Content-aware fill, red eye, frequency separation

**Content-aware fill** (Edit menu, with a selection) is patch-based synthesis
(`retouch/patchmatch.ts`): Wexler, Shechtman and Irani's iteration — for every patch touching the
hole, the most similar patch in the sampling area, found with Barnes et al.'s PatchMatch; then each
hole pixel the weighted vote of the patches over it — coarse to fine, so structure is decided where
the hole is a few pixels across and finer levels refine texture. It runs **in a worker**
(`retouch/fill.worker.ts`, main-thread fallback where there are no workers) as a Core background job
(`creativeJobs`), with **progress** in the dialogue and **cancellation** that stops the arithmetic at
once and writes nothing. The dialogue sets the sampling area's width and the output (a new layer by
default). It is deterministic for a seed: the same selection fills the same way.

**Red eye** (`retouch/redEye.ts`) finds the red region connected to the reddest pixel near the middle
of the click's square or the dragged box — so a red lip nearby is left alone — fills its holes (the
catchlight inside the pupil must not leave a red ring), grows it by the pupil size, replaces red with
the mean of green and blue and darkens it, with a soft edge.

**Frequency separation** (Layer menu) is the workflow the layer stack enables, not a button that
retouches (#165): it adds a low-frequency layer (the layer blurred: tone and colour) and a
high-frequency one (what the blur took away, around mid-grey) in **Linear Light**, which computes
`low + 2·high − 1` and so gives the original back. Computed tile by tile with a margin as wide as the
blur reaches (`raster/blur.ts`: exact below σ = 3, three box passes above, so a wide radius costs what
a narrow one does). At 8 bits the round trip is exact to within two levels; at 16 bits to a fraction
of one (both tested).

### Measured (2026-11-08, Chromium, development build, 1920 × 1080 8-bit document)

Clone stamp through simulated pointer events: one "Clone stamp" step, a new tagged "Retouch" layer,
the blemish covered with the source's pixels. Healing a 200 × 150 region with an 11,000-pixel area
took 66–80 ms once warm (229 ms the first time in a session, while the engine compiles the solver).
A healing-brush stroke of a 110 px brush was written 550 ms after pen-up, spot healing a 30 × 70
stroke 1.0 s (most of it compositing and searching around the spot). Content-aware fill of a
100 × 100 selection with a 64 px sampling area ran in the worker in 1.7 s, with twelve progress
reports to 100 %, onto a new layer; the filled area was 3.6 levels from the clean picture on
average, at its grain's floor (4 levels for this fixture's ±6).

### What 28.7 did not do

- **Healing and spot healing run on the main thread at pen-up**, and a large stroke pauses the canvas
  for up to a second (measured above). #165 says such work belongs in a worker; only content-aware
  fill has moved there. WASM was not used.
- **Perspective-aware cloning** is not implemented (#165 makes it conditional on cost).
- Spot healing's content-aware mode synthesises only spots that fit a 400,000-pixel area; larger ones
  use the nearby match.
- The clone overlay is not clipped to the selection, and there is no "clipped" or "auto-hide"
  option.
- Masks: retouching writes the layer's pixels, never a mask; painting a mask is 28.4's.
- Content-aware fill has no sampling-area brush (it samples a band around the selection) and no
  colour or rotation adaptation.
- Visual regression against a corpus of real photographs is not in the repository: the fixtures are
  synthetic (gradient, grain, blemish, red pupil), and their thresholds are what is declared.

## 28.8 — adjustment layers

### A layer that changes what is below it

An adjustment layer (`forge.adjustment` in the model) has no pixels: it changes what is below it in
its context — the whole stack, a group's own buffer when the group is isolated, or only its clipping
base when it is clipped — live and re-editable, through its own mask, at its opacity and blend mode.
Transparency is never changed: an adjustment recolours what is there and adds nothing where nothing
is. A new adjustment layer gets a "reveal all" mask, or the selection as its mask when there is one,
as in the reference editors. Changing it is an `update` of the layer, and a run of changes to the same
layer a moment apart is merged into one step (`editor.applyMerging`), so a slider dragged through a
hundred values is one undo.

### The sixteen, in the working space

Levels, Curves, Exposure, Brightness/Contrast, Vibrance, Hue/Saturation, Colour balance, Black &
white, Photo filter, Channel mixer, Colour lookup, Selective colour, Gradient map, Invert, Posterize
and Threshold (`adjust/types.ts`, `adjust/compile.ts`). Each is a function of one pixel's straight
colour in the document's **working space** — linear light when the document blends there, else
gamma-encoded — decided once by 28.1 and never per adjustment (#166). Two are defined in another space
by their nature and convert to it: Exposure is stops of light, computed in linear light whatever the
space (`((x · 2^e) + offset)^(1/γ)`); a colour lookup table maps the encoded values its format
assumes. Curves are the monotone cubic of 28.5 (no overshoot, tested). Where the reference editors'
algorithm is not published — Brightness/Contrast's curve, Vibrance's protection of saturated colours,
Colour balance's tonal weights, Selective colour's ink model — Forge's own formula is stated in
`compile.ts`, and the tests state its values: nothing claims to reproduce another product
bit for bit. Black & white and Selective colour take a colour apart as min + secondary + primary,
which is how the reference editors' controls behave.

The CPU function is exact and is what export, the reference compositor and the tests use. The GPU
spells the same arithmetic in `ADJUST_FS` (`render/shaders.ts`), with the per-channel and luma kinds
reading a 4,096-entry table as the CPU would between two entries, a 3D texture for a colour lookup
(trilinear, as the format intends), a matrix for the channel mixer. At 16 bits the CPU path is exact
to a 16-bit level (tested: Levels with gamma on a 16-bit document, within 1/65,535).

### GPU and reference agree (2026-11-08, Chromium)

On a 512 × 256 hue-and-lightness sweep, each kind with non-trivial settings, the GPU compositor and
the reference composited the same two tiles: **13 of the 16 kinds differ nowhere by more than
2/255** (the largest difference 0.3 levels, the half-float projection's rounding). Three switch or
amplify at an exact value, where the GPU's half-float projection holds an 8-bit value a few
ten-thousandths off:

- **Posterize** first disagreed on 3,680 pixels — every value exactly at a step (51/255 for five
  levels) landed on the other step. Both now decide that tie with the same hair of tolerance
  (`SWITCH_TOLERANCE`, a tenth of a level): 0 pixels differ.
- **Threshold**: 12 of 131,072 pixels whose luminance lies within the half-float error of the level
  still land on the other side on screen than in export.
- **Hue/Saturation with range edits**: 129 of 131,072 near-neutral pixels differ by up to 3.1 levels —
  the hue of an almost grey pixel is ill-conditioned, so a range's weight amplifies the projection's
  rounding. The master alone: 0 pixels.

Export and every CPU reader use the exact path; the differences are of the preview.

### Live, maskable, clippable, measured

With **eight** adjustment layers over a 1920 × 1080 document, changing one recomposited the twelve
projection tiles in view in **one frame**, with 2–3 ms of main-thread time, at 100 % and at fit
(level 1). The adjustment's parameters are part of every projection's signature (hashed once per
adjustment, which is never mutated), so only what an adjustment covers is recomposited, and its table
and LUT are uploaded once per adjustment and kept while used.

### The interface

Properties shows the active adjustment's controls (`ForgeAdjustPanels.tsx`): for each kind its own —
Levels with per-channel numeric points and a histogram, Curves per channel with the histogram behind
the curve, numeric input and output, and **on-canvas targeted adjustment** (drag up or down on the
picture to move the curve at the tone under the pointer, read below the layer), Hue/Saturation per
range with Colorize, a gradient's stops, a `.cube` to load. The owner's Curves panel is live. Above
every kind: presets (saved as a project record — the suite's shared mechanism — and applied from a
list), **Before** (press and hold, or hold the backslash key: the picture without its adjustments, a
view and not an edit), **clipping warnings** (also in View: stripes one way where a channel is at
white and the other way at black, so they read without colour, and red and blue as well) and **Export
as LUT** (a 33³ `.cube` of what the adjustment does). The Layer menu and the Layers panel add any of
the sixteen.

The **histogram** counts what is shown — the composite at the mip level that keeps it within 512 × 512
samples, display-encoded — in a **worker** (`adjust/histogram.worker.ts`), recounted a quarter second
after the picture changes, optionally only inside the selection, with mean, standard deviation, lower
median, pixel count and how much clips at each end. `.cube` files are read and written as Adobe's Cube
specification describes (1D and 3D, `DOMAIN_MIN`/`DOMAIN_MAX`; a table whose row count does not match
its size is refused, not read shifted; at most 65³).

### What 28.8 did not do

- Adjustment presets have no import or export of their own: they travel as project records.
- **The sampling of the histogram happens on the main thread** (compositing at a reduced level; only
  the counting is in the worker). On a large document with many layers that composite is the cost.
- Curves' targeted adjustment edits one channel's curve at a time and adds a point per drag; there is
  no eyedropper for black, grey and white points in Levels or Curves yet.
- No **auto** options (auto tone, auto colour) and no "Use legacy" Brightness/Contrast.
- 3D LUTs larger than 65³ are refused.
- The GPU/CPU differences listed above for Threshold and Hue/Saturation are of the preview and remain.

## 28.9 — filters

### Non-destructive by default, on any pixel layer

A filter is part of how a layer is drawn, never a change to its pixels: a pixel layer carries a
**filter stack** (`domain.filters`), each filter on or off, with its own blend mode and opacity over
its input, re-editable at any time, reorderable, and a mask the stack shares (white shows the
filters). #167 asks for smart filters on smart objects; smart objects are 28.3, which is not in this
sequence, so the stack sits on the pixel layer itself — the behaviour a smart filter has, without the
container. When 28.3 brings smart objects, their filters are this stack. Applying the stack to the
pixels is the one destructive step, asked for ("Apply to the pixels"), run as a background job with
progress and cancel, and one undo step; cancelled, it writes nothing.

### The interface a filter registers through

`filters/registry.ts` is the interface (#167: "adding one requires no core changes"): a filter
declares its parameters (number, boolean, choice or colour, each with its range, default, unit and
label key, and whether it is a length — scaled for a proxy — and animatable, the hook Flux's 30.12
needs), its **reach** (how far, in document pixels, its output reads: the margin a tile is read with,
and how far it grows the layer's visible bounds — 25.4's bounds effect — or "the canvas" for a filter
that reads anywhere), and `run`, pixels to pixels on premultiplied working-space floats. A test
registers a filter from outside the core and uses it; registering an id twice is refused. A stack
naming a filter this build does not know keeps it, drawn as if off, rather than dropping it.

### The core set

Blur (Gaussian, motion, radial, lens, surface), sharpen (unsharp mask, smart sharpen), noise (add,
reduce), distort (twirl, pinch, ripple), stylize (emboss, find edges, solarize) and render (clouds,
gradient, pattern) — eighteen registrations (`filters/core.ts`), tested against reference values: a
Gaussian keeps what it spreads and peaks at 1/(2πσ²), motion blur draws a dot into a line of its
distance, unsharp mask steepens an edge and its threshold leaves small differences alone, added noise
keeps the mean and is the same grain wherever tiles fall (seeded by document position), surface blur
keeps an edge, emboss makes flat grey, find edges flat white, twirl and pinch leave the centre and the
outside in place, clouds lie between their colours and repeat exactly. Render filters keep the
colours they were added with (a filter is part of the document; the painting colours are not).
Where a reference editor's algorithm is not published (smart sharpen's noise handling, surface blur's
weighting) Forge's own is stated in the code.

### One implementation, preview and final

A filtered layer is drawn tile by tile from **filtered tiles** (`filters/evaluate.ts`): the tile is
read with the stack's reach as a margin, each filter runs on what the one below it made, each result
is blended over its input, the mask decides where any of it shows, and the result is an ordinary
stored tile at the layer's depth. The GPU compositor and the reference compositor (export, the
eyedropper, merging) both draw that tile — the same code, so they cannot disagree: in the browser the
GPU and the reference matched on every pixel of a blurred and sharpened layer (0 pixels > 2/255). A
filtered tile is named by the stack, the level and the ids of every source tile in its margin, so
painting a tile recomputes exactly the filtered tiles that read it, and nothing else; results are
kept (and, for the GPU, interned as derived tiles, uploaded once). Two tiles meet without a seam:
filtering tile by tile equals filtering the whole image (tested at the boundary).

**Zoomed out**, the stack runs on the mip level's pixels with its lengths scaled — a proxy, fast and
nearly right — and the Filters panel says so ("Preview at a reduced resolution"); at 100 % it is the
real thing. A frame spends at most 12 ms making filtered tiles and shows the rest as they come, so a
heavy stack fills in rather than freezing the canvas.

### Shared vocabulary with Trace

Gaussian Blur is Trace's word and Trace's meaning — σ = radius / 2 — and Radius, Angle, Distance,
Opacity and Blend are Trace's labels, in English and Italian; a test reads both catalogues and fails
if they drift (the 25.3 cross-mode identity).

### Measured (2026-11-08)

A Gaussian blur of radius 20 over a 318 × 318 region (a tile and its margin) took about 6 ms in
Node once warm. In the browser pane — hidden while measured, which throttles a page — a 1920 × 1080
layer with a blur filled its visible tiles in 12 frames at 100 %, and at fit (mip level 2, a proxy)
in 49 frames of at most 12 ms of filtering each; the reported per-tile cost there (50–90 ms) is not a
foreground number.

### What 28.9 did not do

- **Smart objects** (28.3) take the same stack as smart filters, with the same panel; applying it to the
  pixels is for pixel layers only.
- **Filters run on the CPU**, in the main thread, within a per-frame budget — not as GPU shader passes
  and not in a worker. The rule that preview and final share one implementation holds; the 25.7
  budget is met by spreading work across frames and keeping results, not by the GPU.
- Filters that read anywhere (twirl, pinch, radial blur) read the whole canvas at the level they run
  at, and are not run on canvases of 16 megapixels or more.
- **Lens correction, perspective correction and dehaze** are not implemented; neither is a filter
  gallery with thumbnails (the Filter menu and the panel's list add filters).
- The stack's mask can be the selection, switched off or removed, but not painted (masks are 28.4; the filter stack's own
  mask is not one of the layer masks 28.4 builds, and is still not paintable).
- Animation: parameters declare `animatable`; nothing animates them yet (30.12).

## 28.10 — colour management

### One implementation, four spaces

#168 says this is **not** a second implementation: 26.11 built the Core's colour management for Trace
(`services/colorManagement.ts`, the ICC engine in `icc.ts`, `separations.ts`), and Forge consumes it. What 28.10
adds to the Core is generic and Trace-neutral: two colour spaces, `adobe-rgb` and `prophoto`, in `ColorSpace`
(`color.ts`), their built-in profiles in `icc.ts`, and `RgbWorkingSpace` widened to sRGB, Display P3, Adobe RGB and
ProPhoto (`RGB_WORKING_SPACES`, `rgbProfileOf`). Their matrices are **built from the published chromaticities**
of the primaries and the white (the standards define the spaces by those numbers), not typed in; the curves are
Adobe RGB's pure 563/256 power and ProPhoto's gamma 1.8 with a linear toe that meets it exactly at 16/512. They are
held to Bruce Lindbloom's published Bradford-adapted D50 matrices within 5 × 10⁻⁴, to sRGB red being 219 of 255 in
Adobe RGB, to white mapping to the connection space's white in all four, and to round trips (`workingSpaces.test.ts`).
Trace still offers sRGB and Display P3 and reads any other value as sRGB, so nothing in a released environment
changed; an older build opens an Adobe RGB or ProPhoto Forge document as sRGB, the same numbers with the wrong
meaning (this build never does: `checkWorkingSpace`).

### Assign and convert

Two operations, in two dialogues that each say what they will do before they do it (`ForgeColorPanels.tsx`):

- **Assign** says what the numbers *mean*. No pixel changes; the picture shows differently, because the same
  numbers are read in another space. For an image that was tagged wrongly or not at all. One undo step.
- **Convert** keeps what the colours *look like*. Every pixel's numbers change, under a rendering intent and black
  point compensation the person chooses, as one undo step (`editor/colorProfile.ts`). The plan counts the layers
  and stored tiles it will rewrite, **estimates how much of the picture does not exist in the new space and will
  clip** (a sample of 24 tiles, every seventh pixel: an estimate, said as one), and names the other consequences:
  adjustment layers keep their numbers and now act in the new space; fill layers keep their colours as the same
  numbers; linear-light blending is switched off where the new space cannot have it.

A smart object's rendition is converted, **and so is the content it embeds**, which is a document of its own in its
own space; left in the old one it would be edited and returned into the new without conversion (tested: the nested
document's space and its pixels move, and one undo gives them back). A tile that cannot be read is not converted to
nothing, and an image edited while the conversion runs is not replaced by what it started from: both refuse.

**Between the four working spaces the arithmetic is exact**: decode the curve through a table of every stored value,
one 3 × 3 matrix in linear light, clip, encode (`io/color.ts`, `convertExact`; the matrix is the Core's, built from
the same constants `convert` uses). For these spaces the intent and the black point change nothing — each has its black at zero — so the
dialogue offers them for what a person expects of it, and they matter only for absolute colorimetric and for a profile that is not one of the four.
A baked colour grid was tried first and is wrong where it matters: the cells
that straddle the edge of a gamut average clipped corners with unclipped ones, and an sRGB → ProPhoto → sRGB round
trip came back **six levels off at 16 bits** on saturated colours. A conversion through an ICC grid remains for
profiles that are not these four (an embedded scanner's), and for absolute colorimetric. At 8 bits ProPhoto is still
lossy — it spends most of its 256 levels on colours sRGB cannot show — and the same round trip comes back **up to six
levels** off, which is quantisation, not arithmetic (at 16 bits it is within a fifth of a level; tested at both).
That is why the dialogue is the place to say so, and why ProPhoto is for 16 bits.

**Linear-light blending is offered in sRGB and Display P3 only.** Forge decodes through sRGB's curve for it, which
is those two spaces' curve and not Adobe RGB's or ProPhoto's; blending there would be subtly wrong, so it is not
offered rather than offered and wrong, and converting to either switches it off and says so.

### Bit depth, with a dither

16 → 8 rounds, and a rounded ramp is bands: a rise of two and a half levels over a thousand pixels is three flat
bands. With **dither** (`raster/dither.ts`, on in the Document panel by default; off at the API's default so the
plain rounding stays what it was) the value before the cut is offset by an 8 × 8 ordered (Bayer) threshold, so a
value between two levels is the lower at some pixels and the upper at others, in the proportion that makes the
average the true value. On the gradient fixture the mean over an 8 × 8 block is within **0.1 level** of the ramp
(rounded: up to half a level off, and a whole level at each band's edge). The pattern is the same for the same
pixels every time and continues across tiles (a tile is 256, a multiple of 8); only colour is dithered, never
alpha, and a single-channel tile (a graduated mask) is dithered too. An error-diffusion dither would look smoother
and would have to carry its error from tile to tile in an order; it is not built.

### Colour on the screen, said honestly

A page is not told the monitor's profile. It can ask whether the display is wide-gamut, and tag a canvas `srgb` or
`display-p3`, and a browser that manages colour converts a tagged canvas to the display's profile — but the page
cannot see which profile that is, and Firefox and some platforms do not manage a canvas at all. So Forge does the
part that is its own: the present pass converts the document's numbers **to sRGB** (`render/shaders.ts`,
`render/displayColor.ts`: the curve, one matrix in linear light, sRGB's curve, clipped), and the browser takes sRGB to
the screen if it manages colour. Before 28.10 a Display P3 document was drawn raw, its numbers read as sRGB. What
follows, and is not hidden: **a wide-gamut display shows an Adobe RGB, ProPhoto or Display P3 picture clipped to sRGB,
never wider**; an unmanaged display shows sRGB as its own primaries, as it shows every web page; and the Document
panel says so under the working space. The status bar and the panel show the working space always.

### Soft proof and gamut warning

The Soft proof panel (`ForgeProofPanel`) proofs against a project profile — the person adds the printer's or the
printing standard's `.icc` to the project, as in Trace; **no profile ships with Lattice** — under an intent, with
black point compensation, and with the paper's white optionally simulated. It is **view state**: kept for the project
on this machine (`editor/proof.ts`), never in the document, the history or an export, so switching it on can change
what the screen shows and nothing else, and the status bar says "Proof" wherever it is on. The table behind it is
built by the Core's ICC engine (`render/displayColor.ts`, 33 nodes a side): each document colour taken through the
output profile and back to sRGB, with a flag where the round trip moves it by more than ΔE2000 2 — the definition
`ColorEngine.gamut` uses. The GPU samples it trilinearly in the present pass, so a proof is live at any zoom and costs
one lookup a pixel. Proof colours and the gamut warning are separate switches; what the output cannot hold is
**hatched**, so that it reads without colour.

The cross-mode criterion is held where it can be: Trace's engine and Forge's are the same object for the same settings,
every colour of a grid converts to the same bits whichever asks, Forge's pixel path agrees with the colour path to a
level for all sixteen pairs of spaces, the ICC route and the exact route agree for the matrix spaces under every
intent, and a colour proofed in Forge's table is the colour Trace's engine prints and shows (within 0.03,
interpolation) (`colourIdentity.test.ts`).

### Separations preview

`editor/separations.ts` makes the four process plates of the flattened picture over paper white (a print has no
transparency), sampled down to 640 px, through the Core's engine — the one Trace separates through, so a colour has
the same inks in both. The dialogue shows the plates together and each alone, the total ink hatched where it is over a
limit (240 to 320 %), and how much that is. **It is a preview**: the document stays RGB. Forge has no CMYK document
mode — four channels of tiles are not something its store holds — and Forge writes no CMYK file (28.13 hands the print
path pixels in a profile, and says so).

### Placement and export

A linked source's rendition is 8-bit sRGB; in a document that works in another space it is converted (28.3 assumed
sRGB and said so). Since 28.13 an export keeps the document's space and embeds its profile (PNG, TIFF and PDF, and the
browser's JPEG and WebP tagged with it); only AVIF, which the browser writes in sRGB, is converted, and the export dialogue
says so first (`forge.export.note.convert`). A file in any of the four spaces opens in it with its numbers untouched.

### Measured (2026-11-13, Node, one core, 1920 × 1080)

| | time |
|---|---|
| Convert sRGB → ProPhoto, 8-bit, exact | 80 ms |
| Convert ProPhoto → sRGB, 16-bit, exact | 175 ms |
| The same through an ICC grid (absolute colorimetric) | 100 ms |
| 16 → 8 bits, 40 tiles: rounded / dithered | 14 ms / 65 ms |
| The proof table, 33³ nodes, a test printer's profile | 88 ms |

A layer is about a seventh of that at 640 × 480 and thirty times it at 8000 × 8000: converting a 24-layer 8000 × 8000
document is minutes, on the main thread with progress, and cannot be cancelled once begun. A real printer's profile
has larger tables than the test one and will cost more to build.

### Checked on a GPU, and what that does not cover

The present shader was compiled, linked and run in a real WebGL2 context in the browser pane, standalone (not through
the compositor of the running app): 18 display cases (Display P3, Adobe RGB, ProPhoto × six colours) agree with their
TypeScript twin **within one level**, and the table sampling in all three proof modes, with the hatch, within **half
a level** of the CPU's trilinear. Nothing else of 28.10 has been seen in a browser.

### What 28.10 did not do

- **No CMYK document mode, no CMYK export.** CMYK exists as the soft proof and the separations preview; converting a
  *file* in CMYK or Lab on import is still refused, named.
- **Screen colour is sRGB.** No monitor profile (a page cannot have one), no Display P3 canvas, so a wide-gamut
  display is not used beyond sRGB. This is the browser's limit and the largest on this list.
- **The shader is verified standalone, not in the app**; the proof and the separations are untested with a real
  printer's profile (the repository ships none), and the paper-white simulation has not been looked at on a screen.
- **Linear-light blending is not offered in Adobe RGB or ProPhoto** (above).
- **The painting colours are numbers in the document's space.** The Colour panel's picker still labels them sRGB; in an
  Adobe RGB document its numbers are Adobe RGB's. Assign does not touch colours held as numbers (fill layers, layer
  styles, gradients, the foreground), and Convert keeps them as the same numbers too: they follow the document's
  space as pixels' numbers do under Assign, not under Convert.
- **The plan's clipping figure is an estimate from a sample**, not a count; a small saturated region can be missed.
- **A conversion cannot be cancelled once begun** and runs on the main thread; no worker (#160).
- **Rendering intents other than the four ICC ones, device-link profiles, named-colour profiles and
  ICC v4 `multiProcessElements`** are the Core's gaps, not Forge's, and are listed with 26.11.
- **Placing an image into Folio or Flux** is not tested: they do not exist. The no-silent-conversion rule is held where
  there is a place to hold it (export, placement into a Forge document).

## 28.11 — typography and vector layers

### Two more computed layers

A **shape layer** and a **text layer** are computed layers, as 28.3's fill and smart object are: what they hold is a
*definition*, their pixels are a function of it, and they are drawn at whatever resolution they are asked at — a tile of
mip level 3 is the outlines at an eighth of the size, not a bitmap made once and scaled — so they are sharp at every zoom
and every canvas size and cost nothing to store. The two compositors, layer styles, masks, clipping, blend modes and
opacity treat them as any layer with tiles (`computed/source.ts` is the one place that knows how a layer's tile is
made); **rasterising** is the one function every computed layer already has, explicit, one undo step, and says what it
gives up. What 28.11 adds is only the definition and the coverage:

- `computed/vectorTiles.ts`: rings (polygons of `x, y` pairs in document pixels) filled **a tile at a time** — each ring
  is clipped to the tile first (Sutherland–Hodgman), so a shape the size of an 8000 × 8000 canvas costs the tiles it
  reaches, not a 256 MB mask — by the scanline coverage 28.4's vector masks use (4 × 4 samples a pixel), then painted
  through the fill the layer holds (`computed/fillTiles.ts`: solid, gradient or pattern, the same code a fill layer is
  drawn with) and, for a shape, its stroke over it.
- A layer that has nothing in a tile does not make one (`baseKey` is null there); a tile's key is its definition, so
  moving the pointer, painting elsewhere or selecting makes none again.

### Shapes are the shared geometry

A shape holds a `PathGeometry` — the Core's path model, **the representation Trace's paths are** — a fill rule, a fill
and a stroke (the shared stroker's style: width, caps, joins, miter limit, dashes), and a matrix. The builders for
rectangle, ellipse, polygon, star, line and spiral are Trace's (`trace/geometry/shapes.ts`); flattening is the
shared flattener; the stroke is the shared stroker's triangles, wound alike and filled as their union. **There is no
Bezier code, no stroker and no shaper in Forge** (#169's criterion, and why `vectorTiles.ts` is only rings). A shape is
stored and read back exactly (tested bit for bit), and a stored path that is not one is refused whole rather than
guessed; an older build refuses a document that has a shape or a text layer, naming it, rather than open it wrong.

### Text is the shared engine

A text layer holds the shared **rich content** (`services/richText.ts`: spans with character attributes, paragraph
attributes on the line ends) and is laid out by the shared **layout** (`services/richLayout.ts`: HarfBuzz shaping, line
breaking, hyphenation, bidirectional runs, area wrapping). The glyphs' outlines are the shared service's
(`glyphOutline`), flattened by the shared cubic flattener. Nothing is a Forge-local text implementation: a text's
size, face and characters are the spans' attributes, and Trace lays its text out by **the same function** — which is why
no test compares the two layouts: there is one to compare. A point text's `(x, y)` is where its first baseline starts, as it is
in Trace's layout (so a text does not jump between them); an area's is the top left of its box.

The engine arrives after the page (HarfBuzz and the faces' bytes are loaded). The canvas draws **nothing** for a text
until it has — never a fallback it would then change — and draws it the frame after; a read of the whole picture
(export, flatten, merge, rasterise, the separations preview) waits for it first (`prepareText`), so a file is never
written without its text. Edits are live: characters, face, size, weight, colour, position, rotation, point or area
(`editor/vectorLayers.ts`; edits in a row are one undo step, as every slider's are). The Properties panel is the
section for each.

### Following the document

A shape and a text are placed by a number, so a canvas size moves them and an image size scales them (a stroke's width
and a text's sizes by the geometric mean of the two factors — text is not stretched), an arrow-key nudge is one exact
step, and none reads or writes a pixel.

### Paths: as selections, and across environments

- **A path as a selection**: `selectFromLayerPath` makes a selection of what a shape or a text covers (its stroke's area
  for a shape with no fill), antialiased, one step. Vector masks are 28.4's.
- **Copy and paste** go through the creative clipboard (25.5), which carries every form the source can offer and lets the
  destination take the best it can use **and say so**. A shape is copied as `native` (its own definition) and as
  `vector` (the geometry and the colours that can travel, flagged **lossy** when a gradient or a pattern was left
  behind). Pasting reads `native` back exactly, or `vector` into shape layers with the geometry **as it came** — checked
  number by number, a path that is not one left out — and a clipboard offering only pixels is refused, saying so, and not
  converted. Several paths are one step.
  **Trace writes this clipboard too** (Ctrl+C there; see trace.md "Cut, copy and paste"), so a path copied in Trace
  arrives here as a shape layer with Ctrl+V, geometry as it came. Forge's Paste takes whichever of its pixel clipboard and
  the suite's was written last (`PixelClipboard.at` against `ClipboardPayload.copiedAt`).
- **Placing content asks how** (`editor/placement.ts`): the Place dialogue offers *Link* (a smart object that updates
  when its source changes), *Embed* (the picture as it is now, the link dropped) and *Rasterize* (pixels, nothing
  kept), says what each does, and offers what was chosen last for this project first. Embed and rasterise are each their
  own undoable step after the placement. Nothing converts without being asked.

### Text on the canvas

The **Type tool** (`t`) places a point text with a click and an area with a drag, and puts the caret in the text it is
pressed on. The canvas draws the text, the selection and the caret; a real text field, the suite's `CanvasTextInput` —
Trace's, moved out of it, with no difference — holds the characters, so input methods, the clipboard and a screen reader
meet a text field. `editor/textEditing.ts` is the caret and what typing and the panels do. Typing in a row is one undo
step, a caret move ends it, a text left empty is removed, and a new text's layer is named by its words.

The **Typography panel** is the suite's own panels (Character, Paragraph, styles, glyphs, fonts) filled by
`type/typeReading.ts`, which Trace's uses too. A change applies to the characters selected, to what is typed next when
there is only a caret, to the text layers selected, or to the next text made. A character's own colour is drawn over the
layer's paint (`textGroups`). Type styles are carried by each text layer, so a text means the same wherever it is copied;
editing a style sets it on every text of the image in one step.

**Text on a path**: the Layer menu sets a text along the path of a shape selected with it, with Trace's function
(`trace/geometry/textOnPath.ts`). The text keeps its own copy of the path.

### Shapes on the canvas

Five tools (rectangle, ellipse, polygon, star, line: `u`, `shift+u`) draw a shape by a drag, with the same arithmetic as
Trace's. The Move tool drags shapes and texts, reading no pixel. The **Pen edits a shape layer's path** where the shape
is, unless its mask is what is being edited. A stroke is centred, inside or outside, with a dash and a gap.

### Tested on what

`vectorLayers.test.ts`, `vectorPaste.test.ts`, `textEditing.test.ts` (which compares a text's outlines with Trace's for the
same content, straight and on a path) and `forgeVector.test.tsx`. The fonts are the bundled faces and HarfBuzz in Node.
Typing a text and drawing a rectangle were also done in a browser.

### What 28.11 did not do

- **No warp text**: the shared engine has none, which is where the issue draws the line.
- **A text does not follow its path's shape** once set on it: it has a copy, and the shape can be deleted.
- **A gradient or a pattern as a text's paint** is in the model; the interface offers a colour. The same for a stroke of
  variable width.
- **A type style needs a text to live in**: an image with no text layer has none.

## 28.12 — RAW and the image pipeline

### The RAW decision (written first, as #170 asks)

**Forge does not develop camera raw files.** It opens a raw file's **embedded preview** — the
full-size or large JPEG every camera writes inside its raw file, rendered by the camera — says so in
words when it does, and offers the developing controls (white balance, exposure, tone, vibrance) as a
non-destructive **Develop** adjustment that works on any photograph, the preview included. A raw file
with no usable preview is refused with a message naming its format.

The three positions #170 names, and why the first two were rejected:

1. **A demosaic pipeline in the browser** — a LibRaw-class decoder compiled to WebAssembly. The
   decoder is the smaller part: `libraw-wasm` 1.6.0 unpacks to 2.1 MB and `libraw.js` 3.0.0 to 6.6 MB,
   loaded on demand as `@ffmpeg/ffmpeg`'s ~30 MB core already is (`src/workers/video.worker.ts`), so
   first-load cost alone would not decide it. What decides it is everything a decoder does not do.
   - **A raw file is not a picture until it is rendered.** Demosaicing gives linear camera RGB; a
     result that looks like the photograph needs per-camera colour matrices and tone rendering (what
     a camera's or a raw developer's profiles hold), lens profiles (Lensfun's database is its own
     licence and download), noise reduction and sharpening tuned per sensor. Without them the output
     is flatter and less accurate than the preview the camera already embedded — a worse photograph,
     at a cost.
   - **The long tail has no end.** Every camera release changes formats or matrices (#170: "a long
     tail with no end"), so a bundled decoder is always behind the newest cameras — which are the
     ones photographers use — and keeping it current is maintenance with no finish line.
   - **Licence and memory.** LibRaw is LGPL 2.1 or CDDL 1.0, obligations a client bundle carries;
     a 45-megapixel frame demosaiced to 16-bit RGB is 270 MB before a single layer, against the 25.7
     memory budget.
   - #170's out-of-scope line — "a full competitor to a dedicated raw developer" — is what doing this
     properly amounts to.
2. **Delegating to the browser or the operating system.** Chromium and Firefox decode no camera raw
   format, and Lattice has no native shell to reach the operating system's decoders. Forge does not
   hand raw files to the browser even to try: one that reads a TIFF-based raw file as a TIFF returns
   the small thumbnail the file also carries, a worse answer than a refusal.
3. **DNG and embedded previews — chosen.** It opens every raw family's picture as the camera made
   it, costs nothing to load, and says plainly what it is: the import notice names the preview's
   size and that it is the camera's rendering, not the sensor data. The honest limits: the preview is
   8-bit and already rendered (white balance and exposure baked in, highlights clipped where the
   camera clipped them), and some cameras embed only a reduced preview — Forge opens the largest one
   and names its size.

**What reopening the decision would take:** a reason the preview is not enough (a print workflow
needing the sensor's 14 bits, say), a decoder licence that suits the product, a plan for camera
profiles and lens data, and the 25.7 budget for a 45-megapixel 16-bit frame in a worker. None of it
is in Phase 28.

### Formats

Forge reads what it must read exactly with its own code — bit depth and colour that a browser canvas
would reduce to 8 bits — and leaves the rest to the browser's decoders. Decoding runs in a worker
(`io/import.worker.ts`), Forge's readers and the browser's alike; cutting the result into tiles runs on
the main thread, a row of tiles at a time, because the tile store lives there. Above 100 megapixels
an import is refused: a 16-bit image of that size is 800 MB of RGBA before it becomes tiles.

| Format | Read by | Bit depth | Colour | Metadata | Notes |
| --- | --- | --- | --- | --- | --- |
| JPEG | browser | 8 | ICC profile (APP2) | EXIF, XMP, IPTC | Orientation applied by Forge, not the browser, so every browser agrees. |
| PNG | Forge | 1–16; 16-bit opens at 16 | `iCCP`, `sRGB` | `eXIf`, XMP (`iTXt`), text chunks | Interlaced and palette images included. `gAMA`/`cHRM` without a profile are not applied (said on import). |
| TIFF | Forge | 1, 8, 16; 16-bit opens at 16 | ICC tag | EXIF, XMP, IPTC | Strips or tiles, chunky or planar; none, LZW, Deflate, PackBits. The first full-size page. JPEG-compressed, CMYK, Lab and floating-point TIFFs go to the browser, and are refused, named, when it cannot read them either. |
| PSD | Forge | 8, 16; 16-bit opens at 16 | ICC resource | EXIF, XMP, IPTC resources | **Read only, flattened**: the composite image a PSD stores; layers are not imported. Greyscale and RGB; a file saved without "Maximise compatibility" has no composite and is refused, saying so. |
| WebP | browser | 8 | `ICCP` | EXIF, XMP | An animated WebP opens its first frame, said on import. |
| AVIF | browser, capability-detected | 8 | ICC or code points (`colr`) | Exif, XMP items | A 10- or 12-bit AVIF opens at 8 bits — what the browser's decoder hands over — and says so. Primaries and transfers other than sRGB's and P3's (HDR) are converted by the browser, and that is said too. |
| HEIF / HEIC | browser where it has a decoder (Safari) | 8 | ICC or code points (`colr`) | Exif, XMP items | Elsewhere refused, naming HEIF and where it opens. Rotations are in the picture (`irot`, `imir`), and the browser's to apply. |
| GIF, BMP | browser | 8 | sRGB | — | A GIF opens its first frame. |
| Camera raw | Forge: the embedded preview | 8 | as the camera rendered it | EXIF of the raw file | DNG, CR2, CR3, NEF, NRW, ARW, SR2, ORF, RW2, PEF, SRW, RAF, ERF, 3FR, IIQ, MOS, MRW, X3F. |
| OpenEXR, Radiance HDR | refused, named | — | — | — | Floating-point light values: Forge's documents are 8 or 16 bits per channel, and choosing a tone mapping is the person's call, not an importer's. |
| JPEG XL | browser if it decodes it (Safari), else refused, named | 8 | | | |
| SVG, PDF, AI, EPS | refused, named | — | — | — | Vector documents: they open in Trace. |

An **unsupported or unreadable file is refused with its format named** — "Canon CR3 raw file: Forge
opens a raw file's embedded preview, not its sensor data, and this one has no preview it can read",
"OpenEXR image: floating-point light values…" — never a generic error (`io/formats.ts`, and
`refusalText` in `ForgeImport.tsx`).

**Orientation** is applied by Forge, not left to a browser, whose handling differs across formats and
paths: the EXIF block is taken out of what the browser is given, the pixels are turned once, and an
export says orientation 1. AVIF and HEIF are the exception noted above.

**Identifying a file** goes by its bytes, whatever it is called, and by its name only where the bytes
cannot tell: most raw formats are TIFF-shaped, so `DSC_0001.NEF` is a Nikon raw file because of its
extension, and a DNG, or a TIFF holding sensor data, under a `.tif` name is found by its tags. **The
preview** is the largest JPEG picture found through the file's structure (directories, sub-directories,
Panasonic's `JpgFromRaw`) or, for what the structure does not say — a maker's private notes, a CR3's
boxes, a RAF — by scanning the file for JPEG streams and walking each to its real end
(`io/raw.ts`). Sensor data stored as lossless JPEG is recognised by its frame marker and passed over.

### Colour on import

A file's **embedded profile is honoured**, never ignored. Forge's working spaces are sRGB and Display
P3 (28.1), and since 28.10 Adobe RGB and ProPhoto too, so: a file in any of the four — recognised by what
its profile does to colours, not by its name — opens in that space with its values untouched; an
untagged file is sRGB, as on the web; a file in any other RGB profile (a scanner's) is **converted** by
the Core's ICC engine (26.11) to Display P3 when its gamut is wider than sRGB's, else to sRGB, relative
colorimetric with black point compensation — and the import says it did, naming both profiles. CMYK and
Lab files are refused, named: 28.10 did not build converting them.

### Metadata

EXIF, IPTC and XMP are **read** on import (camera, lens, exposure, capture time, location, software,
title, author, copyright, description, keywords) and shown in the Document panel, where title,
author, copyright and description are **editable** (one undo step each). The blocks themselves are
**preserved** in the document as read — EXIF's thumbnail dropped, it would be stale — so an export
can write them back.

**Export states what it does with them** — the Metadata option of every Forge export, its default
stated in the dialogue:

| Option | Written |
| --- | --- |
| None | Nothing: no EXIF, IPTC or XMP. (A colour profile is colour, not metadata, and is always written when the pixels need it.) |
| **Copyright and author** (default) | Title, author, copyright, description — what the person can see and edit in the Document panel. Camera, capture time, location and software are removed. |
| All except location | Everything read on import and edited since, without GPS. |
| All | Everything, location included. |

The default is the one that cannot leak what a person did not type: a photograph's location, the
camera's serial number and the moment it was taken leave only when asked for by name.

### Batch import

Opening several files is one background job (25.7), shown in a tray beside the canvas: progress by
file, and cancel — a cancelled batch keeps the images it finished and makes no more. Each file becomes
an image of the project, the last one shown; a file that cannot be opened is listed with its reason,
and the others carry on. A clean import leaves nothing behind in the tray; one with something to say
stays until dismissed. The list is `forgeImports`, not a component's, so leaving Forge does not stop an
import and coming back shows how it went.

**Image › Open image…** (`Ctrl+Alt+O`, since a browser keeps `Ctrl+O`) and files dropped on the empty
screen make new images. **Layer › Place image…** (`Ctrl+Shift+P`, as Trace's import) and files dropped
on the canvas make layers above the active one, centred, cropped to the canvas, converted to the
image's colour space and depth, as one undo step.

### Develop

The controls a photographer reaches for first — exposure, contrast, highlights, shadows, whites, blacks,
temperature, tint, vibrance, saturation — as the seventeenth adjustment kind (`adjust/compile.ts`), so
**non-destructive, re-editable, maskable, saved with the document and round-tripped** by everything
28.8 built, and on any photograph: #170's "RAW parameters", for what the decision above leaves in
scope. The owner's Develop panel edits the active Develop layer, or the image's topmost one, and offers
to add one when there is none. Whites and blacks are additions to the frame's eight sliders.

In the **Photo develop** workspace (2026-11-18) the panel is laid out as a photographer's developer: the
histogram, then three tabs — *Basic* (these sliders), *Colour mixer* (a Hue/Saturation layer) and *Colour
grading* (a Colour balance layer). Each tab edits one adjustment layer: the active one if it is of the
kind, else the topmost in the image, else it offers to add one. The workspace's left dock is the
**Photos** panel (`ForgePhotoPanel.tsx`): the project's live images by the sidebar's `assets` folders,
opened or placed through the same importer as a file picked from disk (`PanelActions.openSources` and
`placeSources`, which the workbench answers with `forgeImports`), the history one tab behind it.

What each does is stated in `developFns`: exposure and white balance are gains on linear light (half a
stop each way at the end of temperature and tint, a grey keeping its brightness), and the tone controls
are one monotone curve on encoded values, so no setting can turn a tone over. It is **not a raw
developer**, and says so in the panel: temperature and tint are a relative shift, because a rendered
image has no white point in kelvin to set; highlights darken the light tones, and cannot bring back
what clipped, because a rendered image holds nothing above white; the curve is global, not local tone
mapping. CPU and GPU share the arithmetic as 28.8's kinds do: a 4,096-entry table per channel on the
GPU, then the Vibrance adjustment's formula.

### Export, as far as 28.12 needs it

Forge had no export; the metadata policy needs one. `io/exportFormats.ts` registers **PNG, JPEG and
WebP** with the shared dialogue and job tray (25.5, 26.12): the reference compositor a band of tiles at
a time, with progress and cancel, the image's colour space (Display P3 carries its profile), 8 bits, the
resolution, then the metadata the policy allows. What will not survive is said before it runs: layers
flattened, 16 bits written at 8, transparency filled in a JPEG, and — by policy — the location, the
camera's facts, the credit. 28.13 extended all of it, [below](#2813--import-and-export): AVIF, TIFF and a raster PDF,
16-bit output, a size, the selection's box and a layer on its own, and the fidelity table.

### Photo mode

Photo mode plans a shoot (`docs/photo-mode.md`): scenes, shots, lights. The relationship is that a
**planned shot's captured photographs land in Forge**: imported through this pipeline, each image
names its shot (an XMP `lattice:shot` property) and the shot lists the images taken for it. It is
**defined here and not implemented in Phase 28**: the owner's Forge handoff places Photo Studio
outside this phase, and Photo scenes are local-only (`photoStore`, not the Core's store), so a synced
image naming a shot its collaborators do not have would point at nothing. The import pipeline built
here is what that integration would call.

### Tested on what

`io/fixtures.ts` builds files byte by byte, so the readers are checked against values known exactly:
TIFF in every compression, predictor, layout and depth, both byte orders; PNG at every depth and colour
type, interlaced; PSD raw and RLE, with merged transparency; TIFF-shaped, RAF and CR3-shaped raw files
around JPEGs; EXIF, IPTC and XMP blocks. Colour conversions are compared with what the published Adobe
RGB primaries and gamma compute to, not with the profile reader's own answer. In Chromium, the
browser's decoders were exercised through the real worker: a JPEG carrying orientation 6 came out
turned once; a Display P3 JPEG kept its values (153, 101, 51 for 153, 102, 51 through the encoder) and
its space; an Adobe RGB JPEG was converted and said so; an AVIF decoded, an HEIC was refused as HEIF.
Export went through the browser's real JPEG and WebP encoders and back through the importer, metadata
intact. A real drop on the canvas placed a layer as one undo step; **Image › Open image…** opened a
batch, refused an EXR and a Radiance file by name, and showed the tray in Italian.

### Measured (2026-11-08, Chromium, development build)

A synthetic 24-megapixel JPEG of 1.3 MB decoded in the worker in 356 ms, and became 384 tiles in 490 ms
on the main thread, yielding between rows; a photograph's JPEG is larger and slower to decode, and was
not measured. Scanning 50 MB of noise for the preview inside took 44 ms. A 1920 × 1080 image of three
layers exported in 0.3 to 0.5 s once the encoders were loaded. Develop on the GPU against the reference
compositor, four tiles of a gradient with every slider moved: 0 pixels past 2/255, the worst 0.37 of a
level, and 0.45 with the document blending in linear light.

### What 28.12 did not do

- **It has not opened a real camera raw file, or a real third party's TIFF or PSD.** #170's corpus is
  built by `fixtures.ts`, from the formats' specifications: no camera file was available to the work.
  Raw preview extraction is the part this matters most for, and the first thing a real file should test.
- **No demosaicing, lens profiles, chromatic aberration, noise reduction or raw sharpening**: the
  decision above.
- **PSD layers are not imported**, only the flattened composite; CMYK, Lab, duotone and multichannel PSDs
  are refused. 28.10 built the other working spaces, assign against convert and a choice of rendering intent;
  converting CMYK or Lab *files* is still not built.
- A camera set to Adobe RGB that writes no profile, only EXIF's `R03` interoperability index, is read as
  sRGB, as browsers read it.
- What goes through a browser's canvas passes through premultiplied 8-bit storage: semi-transparent
  WebP and AVIF pixels can be off by rounding at low opacity. PNG, TIFF and PSD do not go that way. The
  largest image a browser's canvas holds is the browser's limit, and smaller than 100 megapixels on
  some devices.
- XMP longer than one JPEG segment (extended XMP) is not read; on writing, the original's other
  properties are left out rather than splitting the packet. Non-ASCII text in EXIF's fields is written
  as UTF-8, which readers accept and EXIF 2.x does not define; XMP carries the same fields properly.
- A cancel takes effect between files, and when the current file is being decoded; an image already
  being cut into tiles finishes.
- **Export** was 8-bit and three formats; 28.13 extended it ([below](#2813--import-and-export)). (Its tiles are read
  one at a time since 28.15, under the budget; the finished image is in memory while it is encoded.)
- The link from a Photo mode shot to its images: defined above, not built.

## 28.13 — import and export

#171 asks for images out "at the right size, format, colour and quality, through the shared export pipeline — with a
written fidelity contract". Import was 28.12's; what this built is the export, and the writers it needed. The contract
is a table in [file-formats.md](../file-formats.md#export) that a test holds to the code; this is how it was built, what
was decided, and what was not done.

### What was built

- **Six formats** through the shared dialogue and tray (`io/exportFormats.ts`): PNG, JPEG, WebP, AVIF, TIFF and a
  raster PDF. Each declares its options and its targets, and `forgeExportNotes` says what it will lose before it runs.
- **Writers.** The Core's PNG encoder (`services/png.ts`) writes **16 bits** a channel; `io/tiffWrite.ts` writes a
  baseline little-endian TIFF at 8 or 16 bits, RGB or RGBA with unassociated alpha, in strips of a few hundred
  kilobytes, uncompressed or Deflate with the horizontal predictor, carrying the ICC profile, the resolution and the XMP
  packet; `io/pdfRaster.ts` writes one page the size the image prints at, the picture an `ICCBased` image with a soft
  mask, through the shared PDF writer Trace's PDF is made by.
- **Profiles.** `services/iccWrite.ts` writes the matrix-and-curve ICC profile of each of the four working spaces. The
  PNG, TIFF and PDF carry it, and the browser's JPEG and WebP are tagged with it. Read back by the Core's reader, each
  agrees with the Core's own conversion to 0.002 in XYZ.
- **Choices**: depth, colour space, size and resampling, compression, quality, transparency, metadata.
  `io/exportChoices.ts` holds what the notes and the export must agree on, apart from the encoders, so that saying what
  an export will do does not load them.
- **What of the document** (`io/exportScope.ts`): the picture, the selection's box, or a layer or group on its own, as
  the shared dialogue's targets.
- **Size**: the picture resampled once, a block of the result at a time, each from the window of the picture it reads
  (`resampledBlock`; `compositeLoadedRect` loads what a window needs), by the resampler Image size uses.
- **The dialogue's words.** `ExportDescriptor.words` lets an environment name its targets: the shared words are
  "artboard" and "objects", and a raster editor has a picture and layers.

### Decisions

1. **PSD write is not built.** The issue allows it "if justified", and it is not: a PSD that keeps layers needs a
   writer for every kind of layer Forge has (fill, smart object, adjustment, style, mask) in Photoshop's own structures,
   and a file that Photoshop opens differently from Forge misleads; a flattened PSD adds nothing over a 16-bit TIFF with
   its profile.
2. **A mixed PDF: vectors over the picture.** From the top of the stack down, text and shape layers a PDF draws exactly
   as Forge does are written as vectors (`io/exportVectors.ts`, `io/pdfVectors.ts`); from the first layer that is not
   one, everything is the picture, because what is drawn after it would cover it. Text is text — the face cut to the
   glyphs used, selectable and searchable — or outlines where the face's licence does not let a file carry it. A mask, a
   style, a blend mode, a gradient or an outside stroke keeps a layer in the pixels, and the export says so (`liveUnder`).
3. **The document's own space, with its profile, is the default.** 28.12 converted Adobe RGB and ProPhoto to sRGB on
   export because its encoders tagged two spaces; the profiles are written now, so nothing converts unasked. A conversion
   is a choice, exact between the four spaces, and said first. AVIF is the one format that converts, because the
   browser's encoder writes it in sRGB.
4. **The metadata policy reaches every format**, including the three this adds. *None* strips everything, a TIFF's
   software tag and a PDF's Info dictionary included; the software is named only where the policy keeps "everything read
   and edited" (*all but location* and *all*), as the dialogue's own words for *copyright and author* ("software [is]
   removed") promise.
5. **A slice is a named rectangle the document keeps** (`model/slices.ts`), made from the selection's box in the Select
   menu, and following a crop, a canvas size and an image size. The selection's box is also exported without naming it;
   the export says the box comes with what lies in it outside the selection.
6. **A target that is gone is a failure, never a fallback.** A layer deleted, or a selection cleared, between the
   dialogue and the job fails with a sentence; it does not export the whole picture under the layer's name.
7. **The JPEG, WebP and AVIF encoders stay the browser's.** A JPEG has no 16 bits and the canvas holds 8; writing them
   by hand is not attempted: the browser's are tuned and maintained, and the notes are what say what they cost.
8. **A size past 640 MB of pixels is refused before it starts**, and the dialogue says so in place of enabling Export.
   The finished image is in memory while it is encoded, and the encoder holds copies; a tab that stops loses unsaved work.

### Tested on what

`io/exportWriters.test.ts` writes and reads back: TIFF at 8 and 16 bits with and without alpha, uncompressed and Deflate,
in one strip and in several; PNG at 16 bits; the PDF's structure, soft mask and pixels; the four profiles against the
Core's conversion; an Adobe RGB document and a ProPhoto one through PNG and TIFF back into the importer, same space and
same numbers; every conversion against the Core's; the selection's box, a layer on its own, and a size, each against the
composite or against one resample of the whole picture, to the value. `io/exportFidelityTable.test.ts` holds the
table in the docs to the code. `forgeExport.test.tsx` drives the shared dialogue with Forge's formats: the options, the
notes as they change with an option, Forge's words, and a job that makes a 16-bit PNG in the document's profile and a TIFF of
a layer. The tests were checked to fail against deliberate faults (a blend truncated and not rounded, a crop one pixel
narrow, a wrong alpha tag in the TIFF, a table row that disagrees with the code).

**Reference decoders** (2026-12-07): a 400 × 300 picture with transparency, a text and a shape, at 8 and 16 bits in the four
spaces, was opened by Pillow (PNG, TIFF), MuPDF and PDFium (PDF). sRGB PNG and TIFF come back to the value, at 16 bits
within 1 of Pillow's reduction to 8; the others, through their profile and LittleCMS, within 0.6 of the sRGB on average;
PDFs within 2.3, with "Ciao mondo" read as text. This found a fault the project's own tests had not: the layers of every
other export came out upside down, a cached list reversed in place. Chrome's JPEG and WebP encoders were run in the four
spaces and decoded by it (1.3 on average at quality 95). Chrome has no AVIF encoder: the dialogue asks the browser, and
says so before the export (`noEncoder`).

### Jobs

A job **outlives the editor it was started from**. It did not before: closing an editor emptied its tile store, and a job
still reading it failed. `ExportDescriptor.hold` takes a lease on the store as the job starts (`TileStore.lease`), and an
editor that closes meanwhile leaves the store to the last lease; a test closes one with a two-file job begun. Resampling, PNG
and TIFF run in a worker (`io/exportClient.ts`), ended with the export or its cancel; compositing is on the page, a tile at a
time. Several formats are one job and one archive; a preset keeps them all. The **estimate** of the size is the file
itself under a megapixel, and four encoded samples above it.

Cropping now moves smart objects, shapes, texts and vector masks, which it left where they were.

### Measured (2026-11-13, Node, one core, 1920 × 1080)

| | time |
|---|---|
| Convert sRGB → ProPhoto, 8-bit, exact | 80 ms |
| Convert ProPhoto → sRGB, 16-bit, exact | 175 ms |
| The same through an ICC grid (absolute colorimetric) | 100 ms |
| 16 → 8 bits, 40 tiles: rounded / dithered | 14 ms / 65 ms |
| The proof table, 33³ nodes, a test printer's profile | 88 ms |

A layer is about a seventh of that at 640 × 480 and thirty times it at 8000 × 8000: converting a 24-layer 8000 × 8000
document is minutes, on the main thread with progress, and cannot be cancelled once begun. A real printer's profile
has larger tables than the test one and will cost more to build.

### Checked on a GPU, and what that does not cover

The present shader was compiled, linked and run in a real WebGL2 context in the browser pane, standalone (not through
the compositor of the running app): 18 display cases (Display P3, Adobe RGB, ProPhoto × six colours) agree with their
TypeScript twin **within one level**, and the table sampling in all three proof modes, with the hatch, within **half
a level** of the CPU's trilinear. Nothing else of 28.10 has been seen in a browser.

### What 28.10 did not do

- **No CMYK document mode, no CMYK export.** CMYK exists as the soft proof and the separations preview; converting a
  *file* in CMYK or Lab on import is still refused, named.
- **Screen colour is sRGB.** No monitor profile (a page cannot have one), no Display P3 canvas, so a wide-gamut
  display is not used beyond sRGB. This is the browser's limit and the largest on this list.
- **The shader is verified standalone, not in the app**; the proof and the separations are untested with a real
  printer's profile (the repository ships none), and the paper-white simulation has not been looked at on a screen.
- **Linear-light blending is not offered in Adobe RGB or ProPhoto** (above).
- **The painting colours are numbers in the document's space.** The Colour panel's picker still labels them sRGB; in an
  Adobe RGB document its numbers are Adobe RGB's. Assign does not touch colours held as numbers (fill layers, layer
  styles, gradients, the foreground), and Convert keeps them as the same numbers too: they follow the document's
  space as pixels' numbers do under Assign, not under Convert.
- **The plan's clipping figure is an estimate from a sample**, not a count; a small saturated region can be missed.
- **A conversion cannot be cancelled once begun** and runs on the main thread; no worker (#160).
- **Rendering intents other than the four ICC ones, device-link profiles, named-colour profiles and
  ICC v4 `multiProcessElements`** are the Core's gaps, not Forge's, and are listed with 26.11.
- **Placing an image into Folio or Flux** is not tested: they do not exist. The no-silent-conversion rule is held where
  there is a place to hold it (export, placement into a Forge document).

## 28.11 — typography and vector layers

### Two more computed layers

A **shape layer** and a **text layer** are computed layers, as 28.3's fill and smart object are: what they hold is a
*definition*, their pixels are a function of it, and they are drawn at whatever resolution they are asked at — a tile of
mip level 3 is the outlines at an eighth of the size, not a bitmap made once and scaled — so they are sharp at every zoom
and every canvas size and cost nothing to store. The two compositors, layer styles, masks, clipping, blend modes and
opacity treat them as any layer with tiles (`computed/source.ts` is the one place that knows how a layer's tile is
made); **rasterising** is the one function every computed layer already has, explicit, one undo step, and says what it
gives up. What 28.11 adds is only the definition and the coverage:

- `computed/vectorTiles.ts`: rings (polygons of `x, y` pairs in document pixels) filled **a tile at a time** — each ring
  is clipped to the tile first (Sutherland–Hodgman), so a shape the size of an 8000 × 8000 canvas costs the tiles it
  reaches, not a 256 MB mask — by the scanline coverage 28.4's vector masks use (4 × 4 samples a pixel), then painted
  through the fill the layer holds (`computed/fillTiles.ts`: solid, gradient or pattern, the same code a fill layer is
  drawn with) and, for a shape, its stroke over it.
- A layer that has nothing in a tile does not make one (`baseKey` is null there); a tile's key is its definition, so
  moving the pointer, painting elsewhere or selecting makes none again.

### Shapes are the shared geometry

A shape holds a `PathGeometry` — the Core's path model, **the representation Trace's paths are** — a fill rule, a fill
and a stroke (the shared stroker's style: width, caps, joins, miter limit, dashes), and a matrix. The builders for
rectangle, ellipse, polygon, star, line and spiral are Trace's (`trace/geometry/shapes.ts`); flattening is the
shared flattener; the stroke is the shared stroker's triangles, wound alike and filled as their union. **There is no
Bezier code, no stroker and no shaper in Forge** (#169's criterion, and why `vectorTiles.ts` is only rings). A shape is
stored and read back exactly (tested bit for bit), and a stored path that is not one is refused whole rather than
guessed; an older build refuses a document that has a shape or a text layer, naming it, rather than open it wrong.

### Text is the shared engine

A text layer holds the shared **rich content** (`services/richText.ts`: spans with character attributes, paragraph
attributes on the line ends) and is laid out by the shared **layout** (`services/richLayout.ts`: HarfBuzz shaping, line
breaking, hyphenation, bidirectional runs, area wrapping). The glyphs' outlines are the shared service's
(`glyphOutline`), flattened by the shared cubic flattener. Nothing is a Forge-local text implementation: a text's
size, face and characters are the spans' attributes, and Trace lays its text out by **the same function** — which is why
no test compares the two layouts: there is one to compare. A point text's `(x, y)` is where its first baseline starts, as it is
in Trace's layout (so a text does not jump between them); an area's is the top left of its box.

The engine arrives after the page (HarfBuzz and the faces' bytes are loaded). The canvas draws **nothing** for a text
until it has — never a fallback it would then change — and draws it the frame after; a read of the whole picture
(export, flatten, merge, rasterise, the separations preview) waits for it first (`prepareText`), so a file is never
written without its text. Edits are live: characters, face, size, weight, colour, position, rotation, point or area
(`editor/vectorLayers.ts`; edits in a row are one undo step, as every slider's are). The Properties panel is the
section for each.

### Following the document

A shape and a text are placed by a number, so a canvas size moves them and an image size scales them (a stroke's width
and a text's sizes by the geometric mean of the two factors — text is not stretched), an arrow-key nudge is one exact
step, and none reads or writes a pixel.

### Paths: as selections, and across environments

- **A path as a selection**: `selectFromLayerPath` makes a selection of what a shape or a text covers (its stroke's area
  for a shape with no fill), antialiased, one step. Vector masks are 28.4's.
- **Copy and paste** go through the creative clipboard (25.5), which carries every form the source can offer and lets the
  destination take the best it can use **and say so**. A shape is copied as `native` (its own definition) and as
  `vector` (the geometry and the colours that can travel, flagged **lossy** when a gradient or a pattern was left
  behind). Pasting reads `native` back exactly, or `vector` into shape layers with the geometry **as it came** — checked
  number by number, a path that is not one left out — and a clipboard offering only pixels is refused, saying so, and not
  converted. Several paths are one step.
  **Trace writes this clipboard too** (Ctrl+C there; see trace.md "Cut, copy and paste"), so a path copied in Trace
  arrives here as a shape layer with Ctrl+V, geometry as it came. Forge's Paste takes whichever of its pixel clipboard and
  the suite's was written last (`PixelClipboard.at` against `ClipboardPayload.copiedAt`).
- **Placing content asks how** (`editor/placement.ts`): the Place dialogue offers *Link* (a smart object that updates
  when its source changes), *Embed* (the picture as it is now, the link dropped) and *Rasterize* (pixels, nothing
  kept), says what each does, and offers what was chosen last for this project first. Embed and rasterise are each their
  own undoable step after the placement. Nothing converts without being asked.

### Text on the canvas

The **Type tool** (`t`) places a point text with a click and an area with a drag, and puts the caret in the text it is
pressed on. The canvas draws the text, the selection and the caret; a real text field, the suite's `CanvasTextInput` —
Trace's, moved out of it, with no difference — holds the characters, so input methods, the clipboard and a screen reader
meet a text field. `editor/textEditing.ts` is the caret and what typing and the panels do. Typing in a row is one undo
step, a caret move ends it, a text left empty is removed, and a new text's layer is named by its words.

The **Typography panel** is the suite's own panels (Character, Paragraph, styles, glyphs, fonts) filled by
`type/typeReading.ts`, which Trace's uses too. A change applies to the characters selected, to what is typed next when
there is only a caret, to the text layers selected, or to the next text made. A character's own colour is drawn over the
layer's paint (`textGroups`). Type styles are carried by each text layer, so a text means the same wherever it is copied;
editing a style sets it on every text of the image in one step.

**Text on a path**: the Layer menu sets a text along the path of a shape selected with it, with Trace's function
(`trace/geometry/textOnPath.ts`). The text keeps its own copy of the path.

### Shapes on the canvas

Five tools (rectangle, ellipse, polygon, star, line: `u`, `shift+u`) draw a shape by a drag, with the same arithmetic as
Trace's. The Move tool drags shapes and texts, reading no pixel. The **Pen edits a shape layer's path** where the shape
is, unless its mask is what is being edited. A stroke is centred, inside or outside, with a dash and a gap.

### Tested on what

`vectorLayers.test.ts`, `vectorPaste.test.ts`, `textEditing.test.ts` (which compares a text's outlines with Trace's for the
same content, straight and on a path) and `forgeVector.test.tsx`. The fonts are the bundled faces and HarfBuzz in Node.
Typing a text and drawing a rectangle were also done in a browser.

### What 28.11 did not do

- **No warp text**: the shared engine has none, which is where the issue draws the line.
- **A text does not follow its path's shape** once set on it: it has a copy, and the shape can be deleted.
- **A gradient or a pattern as a text's paint** is in the model; the interface offers a colour. The same for a stroke of
  variable width.
- **A type style needs a text to live in**: an image with no text layer has none.

## 28.12 — RAW and the image pipeline

### The RAW decision (written first, as #170 asks)

**Forge does not develop camera raw files.** It opens a raw file's **embedded preview** — the
full-size or large JPEG every camera writes inside its raw file, rendered by the camera — says so in
words when it does, and offers the developing controls (white balance, exposure, tone, vibrance) as a
non-destructive **Develop** adjustment that works on any photograph, the preview included. A raw file
with no usable preview is refused with a message naming its format.

The three positions #170 names, and why the first two were rejected:

1. **A demosaic pipeline in the browser** — a LibRaw-class decoder compiled to WebAssembly. The
   decoder is the smaller part: `libraw-wasm` 1.6.0 unpacks to 2.1 MB and `libraw.js` 3.0.0 to 6.6 MB,
   loaded on demand as `@ffmpeg/ffmpeg`'s ~30 MB core already is (`src/workers/video.worker.ts`), so
   first-load cost alone would not decide it. What decides it is everything a decoder does not do.
   - **A raw file is not a picture until it is rendered.** Demosaicing gives linear camera RGB; a
     result that looks like the photograph needs per-camera colour matrices and tone rendering (what
     a camera's or a raw developer's profiles hold), lens profiles (Lensfun's database is its own
     licence and download), noise reduction and sharpening tuned per sensor. Without them the output
     is flatter and less accurate than the preview the camera already embedded — a worse photograph,
     at a cost.
   - **The long tail has no end.** Every camera release changes formats or matrices (#170: "a long
     tail with no end"), so a bundled decoder is always behind the newest cameras — which are the
     ones photographers use — and keeping it current is maintenance with no finish line.
   - **Licence and memory.** LibRaw is LGPL 2.1 or CDDL 1.0, obligations a client bundle carries;
     a 45-megapixel frame demosaiced to 16-bit RGB is 270 MB before a single layer, against the 25.7
     memory budget.
   - #170's out-of-scope line — "a full competitor to a dedicated raw developer" — is what doing this
     properly amounts to.
2. **Delegating to the browser or the operating system.** Chromium and Firefox decode no camera raw
   format, and Lattice has no native shell to reach the operating system's decoders. Forge does not
   hand raw files to the browser even to try: one that reads a TIFF-based raw file as a TIFF returns
   the small thumbnail the file also carries, a worse answer than a refusal.
3. **DNG and embedded previews — chosen.** It opens every raw family's picture as the camera made
   it, costs nothing to load, and says plainly what it is: the import notice names the preview's
   size and that it is the camera's rendering, not the sensor data. The honest limits: the preview is
   8-bit and already rendered (white balance and exposure baked in, highlights clipped where the
   camera clipped them), and some cameras embed only a reduced preview — Forge opens the largest one
   and names its size.

**What reopening the decision would take:** a reason the preview is not enough (a print workflow
needing the sensor's 14 bits, say), a decoder licence that suits the product, a plan for camera
profiles and lens data, and the 25.7 budget for a 45-megapixel 16-bit frame in a worker. None of it
is in Phase 28.

### Formats

Forge reads what it must read exactly with its own code — bit depth and colour that a browser canvas
would reduce to 8 bits — and leaves the rest to the browser's decoders. Decoding runs in a worker
(`io/import.worker.ts`), Forge's readers and the browser's alike; cutting the result into tiles runs on
the main thread, a row of tiles at a time, because the tile store lives there. Above 100 megapixels
an import is refused: a 16-bit image of that size is 800 MB of RGBA before it becomes tiles.

| Format | Read by | Bit depth | Colour | Metadata | Notes |
| --- | --- | --- | --- | --- | --- |
| JPEG | browser | 8 | ICC profile (APP2) | EXIF, XMP, IPTC | Orientation applied by Forge, not the browser, so every browser agrees. |
| PNG | Forge | 1–16; 16-bit opens at 16 | `iCCP`, `sRGB` | `eXIf`, XMP (`iTXt`), text chunks | Interlaced and palette images included. `gAMA`/`cHRM` without a profile are not applied (said on import). |
| TIFF | Forge | 1, 8, 16; 16-bit opens at 16 | ICC tag | EXIF, XMP, IPTC | Strips or tiles, chunky or planar; none, LZW, Deflate, PackBits. The first full-size page. JPEG-compressed, CMYK, Lab and floating-point TIFFs go to the browser, and are refused, named, when it cannot read them either. |
| PSD | Forge | 8, 16; 16-bit opens at 16 | ICC resource | EXIF, XMP, IPTC resources | **Read only, flattened**: the composite image a PSD stores; layers are not imported. Greyscale and RGB; a file saved without "Maximise compatibility" has no composite and is refused, saying so. |
| WebP | browser | 8 | `ICCP` | EXIF, XMP | An animated WebP opens its first frame, said on import. |
| AVIF | browser, capability-detected | 8 | ICC or code points (`colr`) | Exif, XMP items | A 10- or 12-bit AVIF opens at 8 bits — what the browser's decoder hands over — and says so. Primaries and transfers other than sRGB's and P3's (HDR) are converted by the browser, and that is said too. |
| HEIF / HEIC | browser where it has a decoder (Safari) | 8 | ICC or code points (`colr`) | Exif, XMP items | Elsewhere refused, naming HEIF and where it opens. Rotations are in the picture (`irot`, `imir`), and the browser's to apply. |
| GIF, BMP | browser | 8 | sRGB | — | A GIF opens its first frame. |
| Camera raw | Forge: the embedded preview | 8 | as the camera rendered it | EXIF of the raw file | DNG, CR2, CR3, NEF, NRW, ARW, SR2, ORF, RW2, PEF, SRW, RAF, ERF, 3FR, IIQ, MOS, MRW, X3F. |
| OpenEXR, Radiance HDR | refused, named | — | — | — | Floating-point light values: Forge's documents are 8 or 16 bits per channel, and choosing a tone mapping is the person's call, not an importer's. |
| JPEG XL | browser if it decodes it (Safari), else refused, named | 8 | | | |
| SVG, PDF, AI, EPS | refused, named | — | — | — | Vector documents: they open in Trace. |

An **unsupported or unreadable file is refused with its format named** — "Canon CR3 raw file: Forge
opens a raw file's embedded preview, not its sensor data, and this one has no preview it can read",
"OpenEXR image: floating-point light values…" — never a generic error (`io/formats.ts`, and
`refusalText` in `ForgeImport.tsx`).

**Orientation** is applied by Forge, not left to a browser, whose handling differs across formats and
paths: the EXIF block is taken out of what the browser is given, the pixels are turned once, and an
export says orientation 1. AVIF and HEIF are the exception noted above.

**Identifying a file** goes by its bytes, whatever it is called, and by its name only where the bytes
cannot tell: most raw formats are TIFF-shaped, so `DSC_0001.NEF` is a Nikon raw file because of its
extension, and a DNG, or a TIFF holding sensor data, under a `.tif` name is found by its tags. **The
preview** is the largest JPEG picture found through the file's structure (directories, sub-directories,
Panasonic's `JpgFromRaw`) or, for what the structure does not say — a maker's private notes, a CR3's
boxes, a RAF — by scanning the file for JPEG streams and walking each to its real end
(`io/raw.ts`). Sensor data stored as lossless JPEG is recognised by its frame marker and passed over.

### Colour on import

A file's **embedded profile is honoured**, never ignored. Forge's working spaces are sRGB and Display
P3 (28.1), and since 28.10 Adobe RGB and ProPhoto too, so: a file in any of the four — recognised by what
its profile does to colours, not by its name — opens in that space with its values untouched; an
untagged file is sRGB, as on the web; a file in any other RGB profile (a scanner's) is **converted** by
the Core's ICC engine (26.11) to Display P3 when its gamut is wider than sRGB's, else to sRGB, relative
colorimetric with black point compensation — and the import says it did, naming both profiles. CMYK and
Lab files are refused, named: 28.10 did not build converting them.

### Metadata

EXIF, IPTC and XMP are **read** on import (camera, lens, exposure, capture time, location, software,
title, author, copyright, description, keywords) and shown in the Document panel, where title,
author, copyright and description are **editable** (one undo step each). The blocks themselves are
**preserved** in the document as read — EXIF's thumbnail dropped, it would be stale — so an export
can write them back.

**Export states what it does with them** — the Metadata option of every Forge export, its default
stated in the dialogue:

| Option | Written |
| --- | --- |
| None | Nothing: no EXIF, IPTC or XMP. (A colour profile is colour, not metadata, and is always written when the pixels need it.) |
| **Copyright and author** (default) | Title, author, copyright, description — what the person can see and edit in the Document panel. Camera, capture time, location and software are removed. |
| All except location | Everything read on import and edited since, without GPS. |
| All | Everything, location included. |

The default is the one that cannot leak what a person did not type: a photograph's location, the
camera's serial number and the moment it was taken leave only when asked for by name.

### Batch import

Opening several files is one background job (25.7), shown in a tray beside the canvas: progress by
file, and cancel — a cancelled batch keeps the images it finished and makes no more. Each file becomes
an image of the project, the last one shown; a file that cannot be opened is listed with its reason,
and the others carry on. A clean import leaves nothing behind in the tray; one with something to say
stays until dismissed. The list is `forgeImports`, not a component's, so leaving Forge does not stop an
import and coming back shows how it went.

**Image › Open image…** (`Ctrl+Alt+O`, since a browser keeps `Ctrl+O`) and files dropped on the empty
screen make new images. **Layer › Place image…** (`Ctrl+Shift+P`, as Trace's import) and files dropped
on the canvas make layers above the active one, centred, cropped to the canvas, converted to the
image's colour space and depth, as one undo step.

### Develop

The controls a photographer reaches for first — exposure, contrast, highlights, shadows, whites, blacks,
temperature, tint, vibrance, saturation — as the seventeenth adjustment kind (`adjust/compile.ts`), so
**non-destructive, re-editable, maskable, saved with the document and round-tripped** by everything
28.8 built, and on any photograph: #170's "RAW parameters", for what the decision above leaves in
scope. The owner's Develop panel edits the active Develop layer, or the image's topmost one, and offers
to add one when there is none. Whites and blacks are additions to the frame's eight sliders.

In the **Photo develop** workspace (2026-11-18) the panel is laid out as a photographer's developer: the
histogram, then three tabs — *Basic* (these sliders), *Colour mixer* (a Hue/Saturation layer) and *Colour
grading* (a Colour balance layer). Each tab edits one adjustment layer: the active one if it is of the
kind, else the topmost in the image, else it offers to add one. The workspace's left dock is the
**Photos** panel (`ForgePhotoPanel.tsx`): the project's live images by the sidebar's `assets` folders,
opened or placed through the same importer as a file picked from disk (`PanelActions.openSources` and
`placeSources`, which the workbench answers with `forgeImports`), the history one tab behind it.

What each does is stated in `developFns`: exposure and white balance are gains on linear light (half a
stop each way at the end of temperature and tint, a grey keeping its brightness), and the tone controls
are one monotone curve on encoded values, so no setting can turn a tone over. It is **not a raw
developer**, and says so in the panel: temperature and tint are a relative shift, because a rendered
image has no white point in kelvin to set; highlights darken the light tones, and cannot bring back
what clipped, because a rendered image holds nothing above white; the curve is global, not local tone
mapping. CPU and GPU share the arithmetic as 28.8's kinds do: a 4,096-entry table per channel on the
GPU, then the Vibrance adjustment's formula.

### Export, as far as 28.12 needs it

Forge had no export; the metadata policy needs one. `io/exportFormats.ts` registers **PNG, JPEG and
WebP** with the shared dialogue and job tray (25.5, 26.12): the reference compositor a band of tiles at
a time, with progress and cancel, the image's colour space (Display P3 carries its profile), 8 bits, the
resolution, then the metadata the policy allows. What will not survive is said before it runs: layers
flattened, 16 bits written at 8, transparency filled in a JPEG, and — by policy — the location, the
camera's facts, the credit. 28.13 extended all of it, [below](#2813--import-and-export): AVIF, TIFF and a raster PDF,
16-bit output, a size, the selection's box and a layer on its own, and the fidelity table.

### Photo mode

Photo mode plans a shoot (`docs/photo-mode.md`): scenes, shots, lights. The relationship is that a
**planned shot's captured photographs land in Forge**: imported through this pipeline, each image
names its shot (an XMP `lattice:shot` property) and the shot lists the images taken for it. It is
**defined here and not implemented in Phase 28**: the owner's Forge handoff places Photo Studio
outside this phase, and Photo scenes are local-only (`photoStore`, not the Core's store), so a synced
image naming a shot its collaborators do not have would point at nothing. The import pipeline built
here is what that integration would call.

### Tested on what

`io/fixtures.ts` builds files byte by byte, so the readers are checked against values known exactly:
TIFF in every compression, predictor, layout and depth, both byte orders; PNG at every depth and colour
type, interlaced; PSD raw and RLE, with merged transparency; TIFF-shaped, RAF and CR3-shaped raw files
around JPEGs; EXIF, IPTC and XMP blocks. Colour conversions are compared with what the published Adobe
RGB primaries and gamma compute to, not with the profile reader's own answer. In Chromium, the
browser's decoders were exercised through the real worker: a JPEG carrying orientation 6 came out
turned once; a Display P3 JPEG kept its values (153, 101, 51 for 153, 102, 51 through the encoder) and
its space; an Adobe RGB JPEG was converted and said so; an AVIF decoded, an HEIC was refused as HEIF.
Export went through the browser's real JPEG and WebP encoders and back through the importer, metadata
intact. A real drop on the canvas placed a layer as one undo step; **Image › Open image…** opened a
batch, refused an EXR and a Radiance file by name, and showed the tray in Italian.

### Measured (2026-11-08, Chromium, development build)

A synthetic 24-megapixel JPEG of 1.3 MB decoded in the worker in 356 ms, and became 384 tiles in 490 ms
on the main thread, yielding between rows; a photograph's JPEG is larger and slower to decode, and was
not measured. Scanning 50 MB of noise for the preview inside took 44 ms. A 1920 × 1080 image of three
layers exported in 0.3 to 0.5 s once the encoders were loaded. Develop on the GPU against the reference
compositor, four tiles of a gradient with every slider moved: 0 pixels past 2/255, the worst 0.37 of a
level, and 0.45 with the document blending in linear light.

### What 28.12 did not do

- **It has not opened a real camera raw file, or a real third party's TIFF or PSD.** #170's corpus is
  built by `fixtures.ts`, from the formats' specifications: no camera file was available to the work.
  Raw preview extraction is the part this matters most for, and the first thing a real file should test.
- **No demosaicing, lens profiles, chromatic aberration, noise reduction or raw sharpening**: the
  decision above.
- **PSD layers are not imported**, only the flattened composite; CMYK, Lab, duotone and multichannel PSDs
  are refused. 28.10 built the other working spaces, assign against convert and a choice of rendering intent;
  converting CMYK or Lab *files* is still not built.
- A camera set to Adobe RGB that writes no profile, only EXIF's `R03` interoperability index, is read as
  sRGB, as browsers read it.
- What goes through a browser's canvas passes through premultiplied 8-bit storage: semi-transparent
  WebP and AVIF pixels can be off by rounding at low opacity. PNG, TIFF and PSD do not go that way. The
  largest image a browser's canvas holds is the browser's limit, and smaller than 100 megapixels on
  some devices.
- XMP longer than one JPEG segment (extended XMP) is not read; on writing, the original's other
  properties are left out rather than splitting the packet. Non-ASCII text in EXIF's fields is written
  as UTF-8, which readers accept and EXIF 2.x does not define; XMP carries the same fields properly.
- A cancel takes effect between files, and when the current file is being decoded; an image already
  being cut into tiles finishes.
- **Export** was 8-bit and three formats; 28.13 extended it ([below](#2813--import-and-export)). (Its tiles are read
  one at a time since 28.15, under the budget; the finished image is in memory while it is encoded.)
- The link from a Photo mode shot to its images: defined above, not built.

## 28.13 — import and export

#171 asks for images out "at the right size, format, colour and quality, through the shared export pipeline — with a
written fidelity contract". Import was 28.12's; what this built is the export, and the writers it needed. The contract
is a table in [file-formats.md](../file-formats.md#export) that a test holds to the code; this is how it was built, what
was decided, and what was not done.

### What was built

- **Six formats** through the shared dialogue and tray (`io/exportFormats.ts`): PNG, JPEG, WebP, AVIF, TIFF and a
  raster PDF. Each declares its options and its targets, and `forgeExportNotes` says what it will lose before it runs.
- **Writers.** The Core's PNG encoder (`services/png.ts`) writes **16 bits** a channel; `io/tiffWrite.ts` writes a
  baseline little-endian TIFF at 8 or 16 bits, RGB or RGBA with unassociated alpha, in strips of a few hundred
  kilobytes, uncompressed or Deflate with the horizontal predictor, carrying the ICC profile, the resolution and the XMP
  packet; `io/pdfRaster.ts` writes one page the size the image prints at, the picture an `ICCBased` image with a soft
  mask, through the shared PDF writer Trace's PDF is made by.
- **Profiles.** `services/iccWrite.ts` writes the matrix-and-curve ICC profile of each of the four working spaces. The
  PNG, TIFF and PDF carry it, and the browser's JPEG and WebP are tagged with it. Read back by the Core's reader, each
  agrees with the Core's own conversion to 0.002 in XYZ.
- **Choices**: depth, colour space, size and resampling, compression, quality, transparency, metadata.
  `io/exportChoices.ts` holds what the notes and the export must agree on, apart from the encoders, so that saying what
  an export will do does not load them.
- **What of the document** (`io/exportScope.ts`): the picture, the selection's box, or a layer or group on its own, as
  the shared dialogue's targets.
- **Size**: the picture resampled once, a block of the result at a time, each from the window of the picture it reads
  (`resampledBlock`; `compositeLoadedRect` loads what a window needs), by the resampler Image size uses.
- **The dialogue's words.** `ExportDescriptor.words` lets an environment name its targets: the shared words are
  "artboard" and "objects", and a raster editor has a picture and layers.

### Decisions

1. **PSD write is not built.** The issue allows it "if justified", and it is not: a PSD that keeps layers needs a
   writer for every kind of layer Forge has (fill, smart object, adjustment, style, mask) in Photoshop's own structures,
   and a file that Photoshop opens differently from Forge misleads; a flattened PSD adds nothing over a 16-bit TIFF with
   its profile.
2. **A mixed PDF: vectors over the picture.** From the top of the stack down, text and shape layers a PDF draws exactly
   as Forge does are written as vectors (`io/exportVectors.ts`, `io/pdfVectors.ts`); from the first layer that is not
   one, everything is the picture, because what is drawn after it would cover it. Text is text — the face cut to the
   glyphs used, selectable and searchable — or outlines where the face's licence does not let a file carry it. A mask, a
   style, a blend mode, a gradient or an outside stroke keeps a layer in the pixels, and the export says so (`liveUnder`).
3. **The document's own space, with its profile, is the default.** 28.12 converted Adobe RGB and ProPhoto to sRGB on
   export because its encoders tagged two spaces; the profiles are written now, so nothing converts unasked. A conversion
   is a choice, exact between the four spaces, and said first. AVIF is the one format that converts, because the
   browser's encoder writes it in sRGB.
4. **The metadata policy reaches every format**, including the three this adds. *None* strips everything, a TIFF's
   software tag and a PDF's Info dictionary included; the software is named only where the policy keeps "everything read
   and edited" (*all but location* and *all*), as the dialogue's own words for *copyright and author* ("software [is]
   removed") promise.
5. **A slice is a named rectangle the document keeps** (`model/slices.ts`), made from the selection's box in the Select
   menu, and following a crop, a canvas size and an image size. The selection's box is also exported without naming it;
   the export says the box comes with what lies in it outside the selection.
6. **A target that is gone is a failure, never a fallback.** A layer deleted, or a selection cleared, between the
   dialogue and the job fails with a sentence; it does not export the whole picture under the layer's name.
7. **The JPEG, WebP and AVIF encoders stay the browser's.** A JPEG has no 16 bits and the canvas holds 8; writing them
   by hand is not attempted: the browser's are tuned and maintained, and the notes are what say what they cost.
8. **A size past 640 MB of pixels is refused before it starts**, and the dialogue says so in place of enabling Export.
   The finished image is in memory while it is encoded, and the encoder holds copies; a tab that stops loses unsaved work.

### Tested on what

`io/exportWriters.test.ts` writes and reads back: TIFF at 8 and 16 bits with and without alpha, uncompressed and Deflate,
in one strip and in several; PNG at 16 bits; the PDF's structure, soft mask and pixels; the four profiles against the
Core's conversion; an Adobe RGB document and a ProPhoto one through PNG and TIFF back into the importer, same space and
same numbers; every conversion against the Core's; the selection's box, a layer on its own, and a size, each against the
composite or against one resample of the whole picture, to the value. `io/exportFidelityTable.test.ts` holds the
table in the docs to the code. `forgeExport.test.tsx` drives the shared dialogue with Forge's formats: the options, the
notes as they change with an option, Forge's words, and a job that makes a 16-bit PNG in the document's profile and a TIFF of
a layer. The tests were checked to fail against deliberate faults (a blend truncated and not rounded, a crop one pixel
narrow, a wrong alpha tag in the TIFF, a table row that disagrees with the code).

**What read the files back is Lattice's own code**: Forge's PNG and TIFF decoders, the shared PDF reader, the Core's ICC
reader. A reference decoder — libtiff, a browser's PDF viewer, Photoshop — has not been run on any of them, and the
issue's first acceptance criterion asks for that.

### Measured (2026-11-13, Node, one core, 1920 × 1080, a smooth gradient with grain)

Time includes compositing and encoding; sizes are of that picture, which compresses better than a photograph.

| | 8 bits | 16 bits |
|---|---|---|
| PNG | 585 ms, 1.44 MB | 1,140 ms, 2.20 MB |
| TIFF, Deflate | 351 ms, 0.93 MB | 494 ms, 1.33 MB |
| TIFF, uncompressed | 90 ms, 6.22 MB | 118 ms, 12.44 MB |
| PDF | 194 ms, 4.52 MB | 334 ms, 11.81 MB |
| PNG at 50 % (Lanczos) | 812 ms, 0.43 MB | 1,065 ms, 1.57 MB |
| PNG at 200 % (bicubic) | 3,474 ms, 6.81 MB | 5,414 ms, 30.43 MB |

Compositing the picture is about 90 ms of that; the rest is the encoder, and for an enlargement the resampler (in a worker since). A browser's JPEG, WebP and AVIF encoders were not measured.

### What 28.13 did not do

- **No AVIF from Chrome**: no encoder is shipped with Lattice, so it is written only by a browser that has one.
- **No PSD write** (decision 1), **no PDF/X, no CMYK conversion, no bleed or marks**: Forge hands the print path a picture
  in a profile.
- **A layer under pixels is pixels in the PDF**, text included; so is a text or shape in a group.
- **Resolution is the picture's, scaled.** There is no field that sets a resolution without resampling (Image size does
  that); the ppi in the file is the document's times the size.
- **The size's limit is a fixed 640 MB**, not what the machine has; on a device with little memory a smaller size can still
  stop a tab.
- The 28.12 note stands: nothing here has been exported from a real camera file.

## 28.14 — Forge and the other environments

#172 asks for Forge's side of the 25.6 contract, "so a Forge composition is a live participant in the project rather
than an exported file". Two of the three environments it names, **Folio and Flux, do not exist**, and **Trace places
files and not documents** (26.13's half of the pairing was built for the library's files), so no flow in the issue can
run end to end across two real environments except the ones that already had a Forge half: a Trace drawing placed in a
Forge picture (28.3). This subphase built what Forge owes the contract, found that some of what 28.3 did was silent, and
made the one Forge → drawing flow that is possible today work with a real drawing on the other side.

### What was built

- **Forge answers the render contract** (`interop/renderProvider.ts`, registered when Forge loads): for a stored
  picture, the region asked for, at the resolution asked for, as 8-bit straight-alpha sRGB (what the contract's raster
  is), with a `ColorStatement` that names the space the picture is in and how many pixels were converted from it, when
  the picture is not sRGB; `renderedFrom`, the moment it was saved; and **`native`** — the picture's pixels and the
  resolution its author meant, a new optional field of `RenderResult` (`interop/renderContract.ts`) that a layout needs
  to say how large the picture may be shown. It opens the stored document and its tiles without an editor
  (`interop/storedPicture.ts`) and reads them a block at a time (`io/pictureBlocks.ts`, the loops 28.13's export was made
  of, now shared): a picture larger than the tile budget is read without holding it, and a render can be stopped.
- **Forge pictures link each other as they are** (`interop/nativeRendition.ts`): a linked Forge picture is read at its
  own depth and in its own working space, and the placing picture does the one conversion there is — into its own space,
  exactly — instead of receiving the contract's 8-bit sRGB copy. A 16-bit Adobe RGB picture placed in a 16-bit Adobe RGB
  one arrives as the very values.
- **A link says what its colours went through** (`SmartSource.converted`, shown as the *Colour* row of a smart object's
  Properties): every conversion on the way — what the source converted for the contract, then into this picture's space,
  then 16 bits to 8 — as pairs of names, saved with the layer. 28.3 converted sRGB into the picture's space silently; it
  does not now.
- **A loop is refused where it is placed** (`interop/projectLinks.ts` over the shared `interop/projectGraph.ts`): the
  project's dependency graph is read from the references every document's envelope recorded, and placing a picture in
  itself, or in one that places it, is declined with the chain it would make — "Placing “B” here would make a loop:
  Host → B → Host".
- **Find Usages** (the Document panel's *Used in*): every other document of the project that places this picture, once
  each, with the number of placements; a row opens that document in the environment that made it. A usage in a document
  the reader cannot open is counted and not named.
- **Links** (the Document panel): how many layers are linked and how many are out of date, and **Update all**, which
  updates the stale ones and draws nothing that is current (`updateStaleLinks`, each its own undo step).
- **Edit original** (a smart object's Properties): opens the linked document in the environment that owns its kind.
- **Publish to the library** (*Image › Publish to library…*, `interop/publish.ts`): the way a drawing links a Forge picture
  today. The picture is written as a PNG (28.13) — its own depth, profile and resolution — and kept as the next
  **version** of one library asset for this document. A drawing that has placed the asset sees it change as it sees any
  file change and updates it in one step; the asset's record carries the profile by name, the resolution and the
  document it came from (`CreativeAssetRecord.ppi`, `.origin`). A picture that has not changed since it was last
  published makes no new version.
- **The library is loaded when a picture opens.** Forge never asked for it, so in a session where only Forge was open a
  project's linked files were invisible to it and a link to one read as missing; it asks now, as a drawing does.
- **The project graph** already drew every creative document's envelope references; a Forge picture's links are in it
  (`graphDocumentsFromMetas` was taken out of the hook so a test can ask it).

- **Transitive staleness** (`interop/staleness.ts`, 2026-12-08): a link that is current with a document whose own links are
  out of date says so, and names the document to open and update; in a smart object's Properties and in *Links*.
- **The project's type styles** (`services/projectTypeStyles.ts`, 2026-12-08): the *Project styles* of the Typography panel, the
  same component in Trace and Forge. A document keeps its own copy of a style, under the same id, with the styles it is
  based on; a copy that differs from the project's is updated, or shared over it, by an action. Forge keeps its styles in
  its texts, so a picture with no text can share none and take none.

### Decisions

1. **Never more pixels than the source has.** A placement shown at 800 % asks for eight pixels to every one of the
   picture's; a raster has none to give beyond its own, so the provider serves the picture's own size at most, reduces
   with the resampler Image size uses, and says what the source is (`native`). The placement scales it as it does any image.
2. **Forge to Forge does not go through the contract.** The contract's raster is 8-bit sRGB: right for an environment that
   works in sRGB, a lossy intermediate between two Forge pictures. A test places the same picture both ways and the contract's
   copy comes back different.
3. **Forge reaches a drawing through the library, today.** A document-to-document link needs Trace to place documents
   through the render contract, which it does not (its linked rows are files). Forge's provider answers the contract
   for whoever asks; until then a published PNG is a file every environment already links, with versions, status,
   update and effective resolution on the placement.
4. **The loop check reads what was saved.** The graph is the envelopes' references, so a link placed and not yet saved is
   not in it; a project that cannot be read does not stop a placement (there is nothing to say a loop from).
5. **Updating is an action.** A stale link shows as stale and the picture changes under nobody; *Update all* is the same
   action over every stale link, and asks each source whether it changed before drawing it.
6. **The provider keeps no cache.** The tiles are the document's own and content-addressed; the placing environment keeps
   the rendition, keyed by its resolution bucket (25.6). A second copy here would be memory for nothing.
7. **Realtime collaboration and versions of Forge documents are not 28.14's.** 28.1 and 28.3 said they were; #172 is
   interoperability, the epic lists collaboration among the services Forge consumes, and no issue of the phase builds
   Forge's side. Those lines of this document are corrected. 45.1 built the realtime half.

### Tested on what

`interop/interop.test.ts` has a real document on each side: the provider (region, resolution, the cap at native, colour
statement, abort, a document that is not there); a Forge picture placed in another, edited at the source, found stale and
updated, and a deleted source; a **real Trace drawing** (its own provider, its own saved document) placed in a Forge
picture, edited, found stale and updated; the native path's values at 16 bits against the contract's clipped copy, and the
statement of what was converted surviving a save; loops, usages and the project graph. `interop/publish.test.ts` publishes
a picture and has a **real Trace drawing** place the file, find it stale when the picture is published again, and update it
with Trace's own link rows, and has a Forge picture link the library file. `interop/projectGraph.test.ts` holds the shared
graph; `forgeInterop.test.tsx` the interface. The tests were checked to fail against deliberate faults (the cap at native,
the loop check, the conversion record, Edit original, the unchanged-publish rule).

### What 28.14 did not do

- **Folio and Flux.** They do not exist, so Forge → Folio (print resolution, effective-resolution warnings), Forge → Flux
  (a composition as a motion source) and Flux → Forge (frame extraction with its clip and timecode) are not built, and
  "effective-resolution warnings are correct in Folio" is not met. Forge supplies the provider and `native`; nothing in a
  layout reads them.
- **A drawing placing a Forge picture as a document.** Trace's link rows are files; the provider is held to the contract
  by a test and not by a drawing that calls it. Trace's `placeAsset` of a published file is the working flow.
- **Layer or comp selection in a link.** The contract's request carries no state to choose with, and a publish is the
  flattened composite: layers, text and shapes become pixels.
- **Native fidelity is Forge to Forge.** Every other environment receives the contract's 8-bit sRGB, and a link says
  what that cost.
- **Nothing was run in a browser.** *Edit original* is tested by replacing the store's action; the provider's
  `createImageBitmap` path is not exercised (the tests take its raw-bytes fallback); publishing is tested with a decoder
  told what the file shows, because a 16-bit PNG is decoded by the browser's and a test has none.
- **A render reads what was saved.** A picture open with unsaved work is rendered as it was last stored.

## 28.15 — the production gate

#173 asks one question: is Forge usable on a real image, or only on a small one? This subphase runs
the 25.8 harnesses on it, and measures it at the 25.7 raster target — 8000 × 8000, 24 layers — in
Node and in a browser.

**It does not make Forge production-ready.** Folio's and Flux's halves of 28.14 cannot be built (28.3, 28.4, 28.6,
28.10, 28.11, 28.13 and 28.14 were built after the target was measured, and the measurements below do not include them), the condition on budgets is not met in full, and nobody has walked the manual accessibility
checklist. Forge was `released: false` when this gate was written; the owner released it on 2026-11-14 with those conditions open. Condition by condition, the gate is in
creative-testing.md.

### The document

`editor/benchmark.ts` writes it, so the benchmark and the browser measure the same thing: a whole
photograph, seventeen layers of retouching with their blend modes, two flat tone layers, Curves,
Develop, and a group with a layer in it. 1,744 content tiles, a 140 KB payload, 103 MB in IndexedDB.
The tile budget holds 768 tiles, so **the document is always larger than what may be in memory**,
which no document measured before this subphase was.

### What the target found

Each of these was invisible at 1920 × 1080, and each was a defect, not a tuning opportunity.

- **The first view of a large image did not finish.** Every tile arriving from storage bumped the
  editor's version, so the whole workbench and every panel rendered once per tile, some 1,700 times:
  a dozen frames in eight seconds, and after a minute React threw *Maximum update depth exceeded* from
  a frame. Tiles now ask for a frame; the workbench hears a few times a second.
- **Levels were made and lost for ever.** A level's name needed its pixels, so a view with more tiles
  under it than the budget holds evicted the levels it had just made, and made them again. Names now
  outlive pixels (`raster/mip.ts`): `pixels(id)` makes a level again only when something really needs
  it. What a level was made from goes first when room is needed, and a frame gives levels 8 ms of its
  time. First view at fit: from not finishing to **9 s, frames of 18 ms at the 95th percentile and 42 at
  worst, saying how far along it is** past 500 ms. Coming back from another environment, everything in
  view: from about 7 s to **about 1 s**, 1.9 the first time.
- **A save in the middle of whole-image work deleted what the work had made.** Work that yields can
  have the autosave run inside it, and collection took tiles nothing named yet: a flatten or a bit
  depth then returned a document naming tiles that no longer existed. `TileStore.holdCollection` holds
  it off, for flatten, merge, bit depth, image size, filters applied and placing files. Written with a
  test that saves over and over through each of them and fails without the hold. The race was already
  there for filters and placing, since 28.9 and 28.12; the new yields made it reach the rest.
- **The same pixels made again while their copy was being deleted** were dropped, with the document
  naming them. A collection now gives such a tile back to what the next save owes.
- **Whole-image work failed on a document larger than the budget.** It loaded everything and then read
  it, the first tiles already let go: flatten and bit depth failed, and a wand read what it could not
  find as transparent, silently. Work now goes a tile at a time (`raster/compositeLoaded.ts`), `ensure`
  keeps its promise for the stretch that follows however many it was asked for, and the page keeps its
  turns throughout, with a progress line. `editor/overBudget.test.ts` works the same image with room
  and with room for six tiles, and every answer must be identical.
- **A marquee across the canvas took 5 seconds** to say what four numbers say: 256 MB of ones. A solid
  mask (`solidMask`) makes no values until something asks. A wand took **118 s**, a string key per pixel
  and a gigabyte of cached floats; it takes 3 to 6. A feather took **19 s**; it reads memory in order
  and skips what cannot change, and takes 2 to 5, to the same values as the definition (a test holds it
  to the definition).
- **A damaged tile held back everything at its tile, on the GPU.** The reference compositor drew it as
  absent, as the failure path says; the renderer waited for it, so every other layer at that tile stayed
  undrawn and the frame loop ran for as long as the image was open. Now it is drawn as absent there too.
  A tile lost after a level was made from it stops that level being named, for the same reason.
- **A filter asked for its surroundings one tile at a time**, and with little room let go of the first
  before the last arrived. They are asked for together now, and an export or a flatten of a filtered
  layer does the same.
- Smaller, and as real: `unsavedBytes` could go negative; tiles only an undo step named were counted as
  owed, so a save could never get them down; an adjustment of a kind this build does not know silently
  became Levels, and is refused now; the context bar called an adjustment layer a pixel layer; export
  errors were shown as raw codes; the keywords field lost its comma; hints in the context bar were
  squeezed to 8 px in both languages.

### Measured at the target

All of it is in `docs/benchmarks/forge.jsonl` with the commit, and
`npm run bench:forge` appends the Node half. **The browser half was measured with the app's window not
in view**: animation frames paused, timers throttled, frames drawn by `window.__forge` and each timed to
the GPU finishing, in a development build. They are upper bounds on one laptop and one GPU, and none of
it has been repeated in the foreground or in a production build (where `__forge` does not exist).

| Budget (p95) | Measured | |
|---|---|---|
| Pan / zoom, 16 ms | at fit 14.6 (a still frame, the same work, 16.6); at 100 % 5.0 | met at 100 %; at the line at fit |
| Pointer to mark, 30 ms | at 100 % 9.9; at fit 21.7; a real pointer event to the GPU finished | met |
| Selection, 50 ms | a marquee 13.7; select all 13, and 81 the first time; undo 9.3 | met, select all's first apart |
| | a marquee nearly the size of the canvas 51, and 60 with its frame | just over |
| | a wand 3.4 s; feather, inverse and expand of a canvas-sized selection 2.2, 1.1 and 5.4 s | **not met**, on the main thread |
| Tool switch, 100 ms | 54 to the rail saying so, 270 for the very first press; up to 150 in a run that also drew a frame, through throttled timers | met by the rail |
| Document open, 2,000 ms | first tile on screen 1,979; **the whole view 9,291** | first paint met, narrowly; says how far along it is |
| Environment switch, 400 ms | back on screen about 590 in a development build; everything in view about 990 | **not met** here; not measured in production |

Past the budgets, in the same build: an adjustment's slider 16.4 ms a frame at 100 % and 47 ms for all 64
projections at fit. A merge 2 s; to 16 bits 43 s and back 29 s; flatten 139 s and a PNG of the whole image
103 s and 35.8 MB, both from a 16-bit document (the undo that would have gone back to 8 did not fit the
budget; flatten at 8 bits is 108 s in Node). **The longest the page went without a turn in any of them was
962 ms**, in the PNG's encoding, and 302 ms otherwise. Back to fit after long work at 100 %, 5 s, levels being
made again, with frames of at most 36 ms.

In Node, engine alone: opening to ready 9 ms, one stroke's save 25 ms, a stroke's frame 1.2 ms; a wand 5.7 s,
feather 5.2, inverse 3.1, expand 7.9. The machine's speed varies about twofold between runs, so Node's numbers
are for comparing with themselves.

### Under sustained editing

120 strokes over 50 seconds, 2,880 real pointer events, moving about the picture with the autosave
running: pointer to mark p95 10 ms, 11 in the first twenty strokes and 8.1 in the last twenty. The heap
rose to the tile budget's worth and stayed at 320 MB; resident tiles never passed 192 MB, textures never
passed 160. Two autosaves fell in it, 458 and 186 ms, the first writing about 90 MB of tiles, with no frame
beside them over 37 ms. Autosave costs what changed: the payload is 140 KB and stringifies in about a millisecond.

`editor/lifecycle.test.ts`: 310 open, paint, look, close cycles; every editor collected, every GPU object
deleted, the heap flat; undo bounded by its budget however much is painted. A step too large for the budget
(a bit depth at this size) is kept, and the steps before it go.

### The GPU

A real `WEBGL_lose_context` on the target at 100 %: the canvas says the GPU was reset and that no pixel was
lost, editing stays possible, and after the restore the whole view is back in **164 ms**. 81 sampled screen
pixels were identical before and after; GPU against the reference compositor on three tiles, 0 pixels over
2/255 on either side, the largest difference 0.36 of one 8-bit level. One GPU. No WebGPU path exists; with
no WebGL2 the environment says so before it opens (`forgeFailurePaths.test.tsx`).

### Failure paths

Each with a stated behaviour and a test, in `editor/failurePaths.test.ts` and
`forgeFailurePaths.test.tsx`: a corrupt document (text that does not parse, a structure that does not hold, a
newer build's, an adjustment of a kind this build does not know), a tile damaged or gone (counted, drawn as
absent, never as someone else's), memory critical (the oldest undo steps and the tiles that can come back),
storage full, a save that fails, a failed export, a failed GPU allocation, a lost context, no WebGL2, realtime
lost and back (45.1).

### Accessibility and the two languages

`forgeAccessibility.test.tsx`, in both languages: a name on every control of every panel, of every adjustment
kind and filter kind, and of every dialogue; Tab kept inside a dialogue and never trapped in a panel; a layer's
visibility and lock stated without colour alone; layers reordered by keyboard; an import's progress as status and
a refusal as an alert. The manual checklist is written
and **not walked**. Every string is in both catalogues. The layout was probed at 1440 × 900 in both languages,
across the four workspaces, every panel tab, the context bars of the tools, every menu and the dialogues: nothing
clipped but the context bar's hints above. It is a script reading boxes, not a person looking, and one window size.

### What 28.15 did not do

- **Selection operations on a large selection are still on the main thread** (#160): a wand, feather,
  inverse and expand of a canvas-sized selection freeze the page for seconds, and values held in memory for
  such a selection are 256 MB. Below the target they shrink with the selection's area.
- **Whole-image work is on the main thread, in turns.** It does not freeze the page, and it is minutes at
  the target, not cancellable, on the CPU compositor rather than the GPU. Depth, merge and flatten are not
  in a worker either.
- **A level is not stored.** Every open at fit reads every level-0 tile once, and that is the 9 seconds;
  storing the upper levels is the way down, with what it costs each save.
- Not measured: anything in the foreground, a production build, another GPU, a device with less memory than
  this laptop, a real 8000 × 8000 photograph (the target's pixels are generated, and compress better than a
  photograph's), 16-bit at the target beyond conversion, a brush of 1,000 px, a filter stack at the target (28.9's
  numbers are at 1920 × 1080).
- The manual accessibility and output-quality checklists have not been walked.

## Replacing what 28.0 mocked

The sample document is gone: `model/` and `raster/` replaced it in 28.1, and the painting panels
went live in 28.5, Curves in 28.8, Filters and blending in 28.9, Develop in 28.12: no panel of the
owner's frames is a drawing any more, and `ForgeMockPanels.tsx` is gone.

## The 3D Studio editor (2026-11-19)

The 3D Studio workspace (`ForgeWorkbench` mounts `studio3d/Studio3D` lazily) was a viewer with a few
primitives; it is now a 3D editor organised the way the established DCC tools are, in Lattice's own look
and words.

- **The kernel is pure** (`lib/studio3d/`): the scene document (`model.ts`, version 2: objects with
  parents, polygon meshes shared by id, PBR materials, lights, cameras, world, output size, the 3D cursor),
  the mesh kernel (`mesh/`: topology, element selection, the operations — extrude, inset, loop cut,
  subdivide, fill, merge, separate… —, primitives, the subdivision/mirror/array/solidify modifiers, and the
  triangle buffers), and the editor store (`editor.ts`, a vanilla zustand store with snapshot history,
  previews for drags, and `redoLast`, which is what "adjust last operation" re-runs). Of three.js it takes
  only the maths (vectors, matrices, quaternions, and `ShapeUtils` for triangulating n-gons) — no renderer,
  no DOM — so all of it is tested in Node.
- **The viewport** (`studio3d/viewport/`) is three.js's `WebGPURenderer` since 28.16.10 (see below): a
  turntable navigator with animated named views and auto-orthographic, a shader grid, an id buffer for
  picking, a mask-and-edge outline pass for the selection, and `Interaction`, which owns the modal operations
  (G/R/S with axis and plane constraints, typed values, snapping and precision; inset; loop cut; box select).
- **Operators** (`operators.ts`) are the one list the menus, pies, F3 search, toolbar and keymap
  (`lib/studio3d/keymap.ts`, by `event.code`) all run; words are `words.ts`, EN and IT.
- **Navigation keeps the owner's mapping of 2026-11-18** as the default preset (LMB drag orbits, MMB pans,
  Ctrl+wheel zooms, the plain wheel stays the page's, RMB is the context menu); a "standard" preset is opt-in.
- **Persistence**: since 28.16.2 each scene is a Forge document with its own tab (see *Scenes as
  documents* below); until then it was the vault document `studio3d:<projectId>`, one per project, which is
  moved into a scene document the first time the 3D Studio opens. View, layout and preferences stay in
  localStorage.
- **No final render.** The owner will provide the render engine: the scene has no render settings, and
  the Rendered shading is shown disabled. What it will read is already there — materials, lights with
  their shadow switch, cameras with lens and clipping, the output size.
- **Bundle**: the `three` chunk's ceiling went from 141 to 144.7 kB (the core three.js the editor uses;
  first load is unchanged). An area light's lookup tables, Material preview's environment and the
  exporters are their own lazily fetched chunks (`studio3dAreaLight`, `studio3dEnvironment`,
  `studio3dExporters`); a chunk's name must be one word, because the budget check cuts it at the first hyphen.

Not done: bevel, knife, UV editing, animation, sending a Photo Studio scene to the 3D Studio. (Collaboration: 45.1.)

### The viewport on WebGPU (28.16.10, #738)

The foundation of the material node editor (#739–#743): three's node materials (TSL) run only on its
`WebGPURenderer`. The viewport now draws with it, on WebGPU where the browser has it and on WebGL 2
otherwise; `localStorage['lattice-studio3d-renderer'] = 'webgl2'` forces the fallback (a support lever).
The stats overlay names the backend in use.

- **Every custom shader is TSL**, one node graph for both backends: the grid (`grid.ts`), face
  orientation, the outline's edge (`outline.ts`), the pick materials (`picking.ts`). Every number is a
  uniform, so following the view never recompiles anything.
- **Tone mapping is per material.** three's WebGPU renderer tone-maps the whole frame on its way out and
  ignores `toneMapped`, which would grey the grid, the outline and the gizmo in Material preview. The
  renderer never tone-maps; Material preview's lit surfaces (the PBR materials, and a model's own
  materials, converted to node materials when it loads) carry AgX in their output node.
- **Picking reads back asynchronously** (WebGPU has none other): `pickObject`, `pickObjects` and
  `pickElements` return promises, and `Interaction` drops an answer when the mode, the mesh or the
  scene changed while it was coming back. One material per kind for the life of the viewport (an
  object's number is a per-object uniform), where WebGL made one per object per click. Two quirks of
  three r176 are handled in `picking.ts`: WebGPU copies rows of a multiple of 256 bytes (the buffer is
  64 pixels wide per step, the camera widened to it with `setViewOffset`, because three applies a
  target's viewport only when it differs from the canvas) and WebGL reads rows bottom-up.
- **The outline takes two scene walks, not four**: one mask pass (additive, no depth: red where something
  selected covers the screen, green where the active object does) and its edge drawn inside the main
  pass as a full-screen mesh, so the frame goes to the canvas once.
- **Edit mode's dots** are instanced squares through `PointsNodeMaterial`, cut round in the shader: WebGPU
  draws points one pixel wide.
- **A lost device is not recovered by three**, so the engine reports it (`onLost`) and the viewport builds
  a new engine; the scene lives in the store. Checked in the browser on both backends (a destroyed WebGPU
  device, `WEBGL_lose_context`): the new engine draws at once, with the same view.
- **Measured** (`window.__studio3d.bench()`, development only; 43,532 triangles, 7 objects outlined,
  856 × 715, hidden pane, so comparisons hold and absolute values do not): WebGL 0.59 ms a frame in Solid
  and 0.65 in Material; WebGPU 0.67 and 0.63 (medians of 7), with nothing outlined 0.55; the WebGL 2
  fallback 0.46 with two objects outlined. Within the noise of each other. The first port drew the outline in three passes and two outputs
  and took 1.14 ms; that is why it is drawn as above.
- **Bundle**: three's WebGPU build and TSL are the lazily fetched `threeWebgpu` chunk, fetched only by
  the 3D Studio; the board's 3D card and the asset viewer keep the classic renderer in `three`.

### The material node editor (28.16.13, #741)

The Figma page "Forge — Materiali" is the specification: a **Materials screen** that takes the 3D
Studio's place (opened from the header's *Materiali*, or *Editor dei materiali* in a material's panel;
*← 3D Studio* goes back), rather than the Shading panel under the viewport #741 first described.

- **Layout, as the frames draw it**: a toolbar (the material being edited, who wears it, undo/redo,
  *Aggiungi nodo*), the node library (search — Tab reaches it —, the eight families, the common nodes,
  the legend of port kinds), the graph (`@xyflow/react`, already the board's: frames, cards, typed links,
  minimap, zoom bar, *Prova collegamento*), the inspector (a preview of the material and the selected
  node's every input and setting), and a status bar that says whether the graph is whole.
- **The library is the frames' 46 nodes in 8 families** (`materials/library.ts`). The catalogue gained
  the nine they list that #739 did not — Attribute, Triplanar, Transform vector, Compare, Glass, Diffuse,
  Metal, Transparent, Add shader — plus a Volume shader, a Volume input on the material output and a World
  output on Texture coordinates. The simple shaders reduce to the PBR surface they stand for (`pbr.ts`), so
  glTF export and the viewport read them today. The catalogue's nodes the frames do not list (Fresnel,
  Gamma, Separate HSV…) open and edit, and the search finds them under *Altri nodi*. *Gruppo nodi* is
  listed and marked *In arrivo*: node groups are not built.
- **Eight port kinds, one colour each** (`material/ports.ts`): colour, value, vector/UV, normal, shader,
  volume, displacement, boolean — the graph's four socket types, told apart by what the socket means. The
  editor links **stricter than the graph**: only kinds of one family join (value↔boolean,
  vector↔normal→displacement), as the frames refuse a texture's Colour into a Roughness. A refused link
  says why and names the node that converts (Luminance, Combine RGB, Separate XYZ…). The graph's implicit
  conversions stay, so graphs from elsewhere load as they are.
- **One undo step per change**, in the studio's own history: a drag of many nodes, a link, a delete, a
  value scrubbed (live while it moves). Dropping a link on empty canvas offers the nodes that take it;
  pulling a link off an input and letting go removes it. Keys: Shift+A add, Shift+D duplicate, Ctrl+J
  frame, Ctrl+X delete keeping the flow, F2 rename, Home fit, Delete, Ctrl+Z / Ctrl+Shift+Z.
- **The cards are drawn from data**: each card's rows and width are the frames' (`cardLayout`); a linked
  socket is always a row; *Mostra tutte le porte* shows every socket of a node.
- **The preview** (`previewShading.ts`) is a sphere or a cube shaded per pixel from the material's PBR
  reduction in a small studio — a swatch, not the render engine and not the viewport.
- **Grafo e 3D** (0.28.16.13-1, the owner's request of 2026-11-21) splits the middle across: the
  studio's own viewport above, the graph below, a divider between them (drag, or the arrows when it has
  focus; the share and the chosen view are a per-browser preference). `Studio3D` hands the screen its
  `Viewport` and its pointer box, so keys go where the pointer is — the viewport's keymap over the 3D
  view, the graph's elsewhere — and opening the split turns Solid shading into Material preview, which
  is what shows the graph's result on the object.
- **Suggestions for a dropped link** (`material/suggest.ts`): a link let go on empty canvas offers up to
  five nodes first — a node artist's order, looked up from this socket, then this node, then this port
  kind (a noise's factor → Colour ramp, Bump's Height, Map range; a roughness ← Noise, Luminance) — each
  joined at the socket that suits it (`bestSocket`: a value lands on Bump's Height, not its Strength), and
  every other compatible node under *Altri nodi compatibili*. Every suggestion passes the editor's link
  rule; a second material output is never offered.

Not done: node groups, mute and collapse, editing RGB curves (shown read-only), and the graph compiled to
TSL (28.16.12): until then the viewport shows the graph's PBR reduction, as before.

### Scenes as documents (28.16.2, #728)

A project holds any number of 3D scenes, each a creative document of the Core (`forge.scene`,
`lib/studio3d/sceneDocument.ts`) with its own id, its own tab and its title in the envelope, where the
first studio kept one record per project.

- **Mesh data leaves the scene.** Each mesh is a blob named by its content (`studio3d:mesh:<id>`, 128 bits
  over its JSON with the hash Forge's tiles use), written once; the payload is the scene with `meshes`
  mapping each mesh id to a content id. Moving an object writes the envelope and the small record, never a
  mesh (tested: no `studio3d:mesh:` write), and equal meshes — a linked duplicate, a scene imported twice —
  share one blob. A blob that is not there is reported (*N meshes could not be found*) and the objects using
  it are dropped by the scene's own repair, never shown broken. A scene written inline (before 28.16.2)
  still reads.
- **A tab per scene, inside Forge.** `scene` is a tab kind beside `image` (`e=scene.<id>` in the URL), in
  the shell's mirror of the documents (`drawingIndex.ts`), so the strip names, groups, closes and reorders
  it under the Core's tab rules, and a deleted scene takes its tab with it. `openCreativeDocument` opens a
  document as the kind its summary says (or the one it is told, before the mirror has it).
- **The rule between workspace and tab kind** (`modes/forge/sceneTabs.ts`, pure and tested): a scene's
  tab selected in a raster workspace shows the 3D Studio; an image's tab selected in the 3D Studio goes
  back to the raster workspace last used; leaving the 3D Studio from a scene opens the last image, or
  Forge's empty state; entering the 3D Studio from an image opens the last scene, or the 3D Studio's empty
  state, which offers *Create scene*, *Import scene* and the project's scenes.
- **One viewport for every scene tab.** Each opened scene keeps its editor store — and so its own undo
  history — while its tab is open (`lib/studio3d/liveScenes.ts`, at most 12 hidden, the oldest let go
  first); the one viewport is rebuilt on the scene shown, and the engine now gives its context back when it
  goes (`WEBGL_lose_context`, or the WebGPU device destroyed) instead of when the canvas is collected, so
  switching between any number of scene tabs holds one live context. Anything that changes an open scene
  from outside goes through its store as one undo step: the Photo Studio's *Send scene to 3D* now sends to
  the project's last scene (a new one when there is none) and opens its tab.
- **The native scene file** (`lib/studio3d/sceneFile.ts`, `.lattice3d`): a zip of `scene.json` (format,
  version, title, the stored scene, and every asset the scene uses by id and name) and one JSON per mesh
  blob; an asset's bytes ride along only when given (28.16.4's backup). *File › Export scene…* writes it,
  *Import scene…* reads one into the project as a new scene in its own tab — modifier stacks, linked meshes
  and materials included — and says how many of the models and images it names this project does not
  hold. A file from a later version is refused rather than read in part.
- **Migration.** `studio3d:<projectId>` (or the first studio's localStorage list) becomes a scene document
  titled *Scene*; the old record is removed only after the new document has been read back whole (same
  objects, same meshes, no blob missing), else it stays and the next entry tries again. The view the
  project was seen from carries over to the scene.

Not done here: Drive sync and concurrent edits (28.16.3), revisions and the restorable backup (28.16.4).
The scene store is the Core's, local IndexedDB, as Trace's drawings and Forge's images are.

### Scenes on Drive (28.16.3, #729)

Scenes ride the `SyncEngine` as a body kind of their own (`lib/sync/sceneSync.ts`, fetched by the engine
only when a project has scenes, so the first load does not carry the 3D kernel).

- **On Drive**: the record — envelope and payload, a few kilobytes — is `scenes/<id>.json` in the
  project's folder, and each mesh blob it names is `scenes/meshes/<content id>.json`, uploaded once (its
  name is its content, so it never changes; the engine's ledger lists the ones Drive holds). A record is
  uploaded after its blobs, so Drive never holds a record naming a blob it lacks. The project's snapshot
  lists the scenes with their modification time; a scene written moves the project's dirty time, and the
  engine's debounced push (10 s) sends it.
- **Moving an object uploads the scene record, not the meshes** (tested: the one file a move puts is
  `scenes/<id>.json`).
- **Concurrent edits are whole-scene last writer wins**, the losing side kept as a recoverable copy — a
  scene of its own in the project, titled *(conflict copy)* — and a conflict entry in the sync panel, which
  is how the person is told. Both directions: Drive newer and this device holding edits it never sent (the
  local version becomes the copy), and this device newer while Drive holds a version it never saw (the
  remote one becomes the copy, then this device's is pushed). No merge here: that is the room's (45.1). A
  scene open in the studio when Drive's version replaces it takes the new scene and starts its history
  again.
- **What has not arrived blocks nothing**: a mesh blob missing on Drive leaves the scene openable with the
  objects that used it left out and the gap reported, and a model or image that asset sync has not
  brought shows as missing in the viewport.
- **Deletions do not propagate**, as for every other entity (`SyncEngine`'s rule).

Checked with `SyncEngine`-shaped tests over a fake Drive and two sets of stores standing for two browsers
(`sceneSync.test.ts`). **Not run against a real Drive in two real browsers**: that is the owner's check.

### Revisions and the restorable backup (28.16.4, #730)

- **Revisions are the version history every document uses** (`VersionHistoryService`, through the Core's
  creative version channel): *File › Scene revisions…* lists them newest first, *Save a revision* takes
  one, and one is taken automatically when the 3D policy says it is due (`SCENE_VERSION_POLICY`: 30 steps
  and 3 minutes since the last). While the scene is open the studio is the version source
  (`provideVersionSource`); a closed scene is captured from its stored payload by the Core's handler, in
  the same shape (`{ schema, raw }`).
- **A revision references its meshes** (`lib/studio3d/sceneRevisions.ts`): it holds the scene as stored,
  each mesh by content id, its blobs written first; blobs are immutable and never deleted. So a revision of
  a large scene is a few kilobytes — inside the version service's 200 KB limit for the copy it mirrors to
  the project's other devices — and its meshes travel with the scene's own sync (28.16.3).
- **A restore is one undoable step**: the service first keeps the current scene as a revision (*Before a
  restore*), then the studio commits the revision's scene to its store — Ctrl+Z takes it back (tested).
- **The backup** (`lib/studio3d/sceneBackup.ts`, *File › Back up scene, with its assets…*) is 28.16.2's
  native file with every asset the scene uses bundled, bytes and the project's record of it. *Import
  scene…* of a backup recreates those assets first, under their own ids — so the scene finds them — in the
  project restored into (a project's own folder and star do not come along), then the scene. Tested as a
  wiped vault: the scene comes back equal and editable, its two assets with their bytes.

### Mesh format v3 (28.16.5, #731)

The attributes UV editing, several materials, editable imported models and Folio's product surfaces need
(`lib/studio3d/mesh/attributes.ts`, scene `version: 3`, payload schema 2, scene file version 2 — a build
that reads only v2 refuses them as newer rather than as damaged):

- **UVs per face corner** (`MeshData.uvs[f]`: u, v for each corner of `faces[f]`), so one vertex can sit in
  two UV islands — that is what a seam is in the data.
- **A material slot per face** (`faceMaterials[f]`), indexing the object's **slot list**: `MeshObject.slots`
  replaces `materialId` (a model keeps its one override). Slots are the object's, so two objects sharing a
  mesh can wear different materials. Properties › Material lists the slots (add, remove, choose a material
  per slot); removing a slot moves its faces to the slot before it, and is refused when the mesh is shared
  and its faces use it.
- **Edge flags `sharp` and `seam`**, kept per face corner (`edgeFlags[f][i]`: the edge from corner i to the
  next). A face carries its own edges' flags, so whatever keeps, moves or copies a face keeps them with no
  bookkeeping; an edge two faces share is flagged in both and reads as flagged when either says so. Smooth
  shading reads `sharp`: normals are averaged per fan of faces around a vertex that no sharp edge cuts
  (`cornerNormals`) — with no sharp edge, exactly the old vertex normal.
- **Migration v2 → v3** (`normalizeMesh`): the box-projected UVs the viewport computed are baked once
  (same formula, so a v2 scene looks the same — tested triangle by triangle against the old computation),
  every face in slot 0, no flags; a v2 object's material is its first slot. A face dropped by the repair
  takes its attributes with it.
- **Every operation keeps the attributes, by rules written in `attributes.ts`**: a face kept, moved, copied
  or re-pointed keeps its own; a vertex inserted on an edge takes the UV interpolated along that edge in
  each face, both halves keeping the edge's flags; faces made inside a face (subdivide's grids and fans,
  loop cut's strips) take UVs interpolated over it — bilinear, barycentric, towards the centre — its slot,
  its flags on its outline and none inside; inset reads its faces' UVs through the source face's affine
  mapping at their new positions, so a texture does not stretch; a face made from nothing (fill) takes the
  box projection of its own shape and the slot the faces around use most; reversing a face (flip,
  recalculate, a mirrored join) keeps each UV on its vertex and each flag on its edge. Extrude's side quads
  take their edge's UVs from the region face (flat in UV space until moved, as in other DCC tools), its
  slot, and the flags of the faces on either side. Merge drops a collapsed corner and hands its outgoing
  edge's flags to the corner before. Join merges the objects' slot lists (a material already listed is the
  same slot). The four modifiers keep them too (Catmull–Clark interpolates over each face).
  `mesh/attributes.test.ts` checks each operation and modifier on one cube whose six faces wear six slots,
  with one sharp edge and one seam: faces left in a cube face's plane must wear its slot and the box
  projection of their own corners, and every edge left along the two segments must still be flagged.
- **Drawing and export**: the buffers order triangles by slot and give one group per slot; the viewport
  draws a mesh with a material per slot (Solid, Material preview, X-ray and Edit mode alike), and glTF
  export writes the mesh's own UVs and one primitive per material (tested: two slots on one cube → two
  primitives, each with `TEXCOORD_0`, two materials). OBJ and STL stay geometry.

Assigning slots to selected faces, unwrapping and the UV editor are 28.16.7.

### Convert to mesh (28.16.6, #732)

*Object › Convert to mesh* (also in the object context menu) turns a model linked from the project's assets
— GLB, glTF, OBJ, STL — into an editable mesh object, in one undo step, keeping its id, name, parent and
transform.

- **The geometry** (`lib/studio3d/mesh/convert.ts`, pure): per primitive (one material of one mesh), a
  **conservative weld** by position, never across two primitives; a weld that would make an edge shared by
  more than two faces is undone for the triangles at that edge. Where the welded corners had different
  normals the edge becomes `sharp`, different UVs a `seam`; each face keeps its corners' UVs, so the mesh,
  drawn smooth with its sharp edges, shades and textures as the model did. A flat-shaded GPU cube comes back
  as 8 vertices with its 12 edges sharp and its diagonals plain (tested).
- **The materials** (`studio3d/convertModel.ts`): one slot per material met, each with its colour, metal,
  roughness, emission, opacity, transmission, IOR, clearcoat, double-sidedness and base-colour image; an
  image a GLB carries inside it is saved to the project as a PNG asset. glTF's UVs run down the image, the
  studio's up, so a glTF's v is flipped as it comes in (the saved image is the file's, so the texture lies
  where it lay). A model's override material, when it had one, wears every slot.
- **Refused**: a model with animations, skinning or morph targets stays a model, and the person is told why.
- **Checked in the app** (dev server): a GLB the studio exported from a two-slot cube, one slot with a
  checker image, converted back to a mesh with two slots, the checker saved as a project image, the colours
  and metal kept, in one *Convert to mesh* step.
- **The budget, fixed before measuring and measured** (`convertBudget.test.ts`, run alone with
  `STUDIO3D_BENCH=1`, recorded in `docs/benchmarks/studio3d.jsonl`; Node 24, this laptop) on a
  100,352-triangle model split as a GLB carries it: conversion **315 ms** (ceiling 2 s); an Edit Mode drag
  step — 1,000 vertices moved, the surface's buffers (smooth) and the edit overlay rebuilt, the CPU half of a
  frame — **14 ms** median (ceiling 20 ms, to stay above 30 fps with the drawing; the first step after a
  conversion builds the topology cache once, 125 ms); 20 undo steps of drags keep **53.7 MB** (ceiling 64 MB).
  The first measurement was 216 ms a step: the buffers rebuilt the triangulation, the smoothing fans (with
  string-keyed maps) and the edge list every frame. They are now kept per topology — per `faces` array,
  checked against the slots and edge flags — and only positions and normals are recomputed while vertices
  move; the edit overlay rewrites its positions in place. Positions did not need to become typed arrays.
  The browser's own frame was not timed (the pane runs hidden).
- A large model's arrays no longer go through a spread (`push(...array)` overflowed the stack at 100k
  triangles — found by the budget run).

### UV unwrap and editor, PBR texture maps (28.16.7, #733)

- **Unwrapping** (`lib/studio3d/mesh/uv.ts`, pure): *Smart UV project* groups faces by direction (the widest
  face not placed sets a direction, every face within the angle limit joins), projects each group along it
  at true scale, splits it into connected pieces, marks their borders as seams and packs them. *Unwrap* cuts
  the selected faces along their seams and flattens each piece by **least-squares conformal maps** (Lévy et
  al.): two points pinned, the normal equations solved by conjugate gradients, over *UV vertices* — corners
  joined only across non-seam edges, so a piece cut along a seam of its own opens flat — then scaled to its
  true area and packed. Tested: a plane comes back as itself (lengths in proportion), a cube cut as a cross
  opens into six squares (sides within 5 %). *Pack* lays islands out in the unit square without overlap,
  their relative scale kept. All act on the selected faces, or every face when none is selected, each one
  undo step with *Adjust last operation* (margin, angle).
- **The UV editor** (`studio3d/UvEditor.tsx`, *Mesh › UV › UV editor*, a panel beside the viewport whose
  width is a preference): the edited mesh's faces in UV space over the image of the slot the selection wears.
  Click selects a face (Shift adds), double-click its island, a drag moves the selection's UVs (one step);
  buttons unwrap, smart-project, pack, fit to the square, turn 90°, flip U/V, ×2, ÷2. One selection with
  the viewport. Above 20,000 faces only the selection's islands are drawn. Checked in the app: Smart UV
  project, a click selecting one face, a drag moving its UVs by exactly the pointer's travel, one step.
- **Seams and sharp edges**: *Mesh › Edges* and the Edit Mode context menu's *UV* mark and clear them on the
  selected edges.
- **A material on some faces** (the acceptance's logo on one face of a box): Properties › Material, in Edit
  Mode, *Assign to selected faces* gives them the slot in view and *Select its faces* selects the faces that
  wear it; fitting their UVs to the square puts the image on them alone (tested on a cube).
- **Texture maps** (`lib/studio3d/material/maps.ts`): normal, roughness, metallic, ambient occlusion,
  emission and alpha, each an image of the project with its own offset, rotation and repeat (and a normal
  map's strength), in Properties › Material › *Texture maps*. They live in the material's graph as the
  chains a node artist builds — Mapping → Image texture → Normal map / Luminance → the PBR input — and the
  node editor accepts every link of them (tested against its link rule). The PBR node gained an *Ambient
  occlusion* input. The viewport sets each map with its colour space (data, or sRGB for emission) and its
  transform; glTF export writes them with `KHR_texture_transform`, and, as glTF has no alpha texture, puts
  an alpha map into the base colour image's alpha. **Checked in the app**: a cube with all six maps exported
  to GLB and read back with three's GLTFLoader has its normal (strength kept), roughness, metalness,
  occlusion and emission maps with their offsets and repeats, and a transparent base colour.

### Bevel and Knife (28.16.8, #734)

- **Bevel** (`lib/studio3d/mesh/bevel.ts`, pure). *Ctrl+B* bevels the selected edges, *Ctrl+Shift+B* the
  selected vertices, with *Adjust last operation* for width (first a tenth of the selection's mean edge
  length), segments and profile (0 a straight chamfer, 0.5 round, 1 a square shoulder). Each face beside a
  bevelled edge pulls its side in by the width — to the point that far from both edges where both are
  bevelled, sliding along the other edge where one is — a strip of quads joins the two sides along a
  quadratic profile, and where bevelled edges meet the profiles' ends close a patch, found by walking the
  faces round the vertex. Two strips meeting end to end (a bevelled loop) share their end curve and leave no
  patch; where a single bevelled edge ends, the profile becomes part of the face across. An edge with other
  than two faces is left alone. Tested closed and wound outwards: a cube bevelled all round at 1 and 3
  segments (6 + 12 × segments + 8 faces), one edge at 1 and 4, the loop round the top, a corner.
- **The Bevel modifier** (*Add modifier › Bevel*): every edge whose faces meet at more than its limit angle
  (30° by default), with the same width, segments and profile, as the mesh is drawn.
- **Knife** (`lib/studio3d/mesh/knife.ts`; *K* in Edit Mode): click points on vertices and edges — the
  middle of an edge snaps within 8 px —, *Backspace* takes the last back, *Enter* cuts, *Esc* or the right
  button cancels. A point on an edge goes into every face that has the edge (so the surface stays joined),
  each with its UV interpolated in that face; each step between two points on one face splits it along a new
  edge, the halves keeping the face's corners' UVs, so a texture runs on across the cut. A step between
  points that share no face cuts nothing (add a point on each edge the cut crosses). **Checked in the app**:
  K, two clicks on the middles of a cube's front edges, Enter: the front split in two (7 faces, 10
  vertices), one *Knife* step, the cut's vertices selected; Ctrl+B on all edges with the panel offering
  width, segments and profile.
- **Attributes** by v3's rules: faces keep their slot and read their new corners' UVs through their own
  mapping; strips take the slot of the face on their first side and, quad by quad, the UV mapping of the
  nearer face; patches the first face's round the vertex; an edge's flags stay on the faces' sides and on the
  strip's borders; new edges are unflagged.

Not done: Blender's interactive drag of the bevel width (the width is set in the panel), knife cuts through
the inside of faces without a point on each crossed edge, and bevel "clamp overlap" (a width past half an
edge is limited to just under it).

### Modelling precision (28.16.9, #735)

- **Snapping to geometry** (the *Snap to* menu beside the magnet): the increment, as before, or a vertex, an
  edge, the middle of an edge, a face. A move with snapping on lands on the geometry under the pointer
  (`engine.snapTarget`: within 18 px, what moves left out, the nearer of two overlapping), with the point of
  what moves that is nearest it, its centre or the active element (`snapBasePoint`), along the axis or plane
  if one is held; with nothing near, the move is free. On a face, *Align rotation to the face* turns an
  object's up to the normal. Menu choices are kept with the other view preferences.
- **Hiding in Edit Mode** (`mesh/hide.ts`): *H* the selection, *Shift+H* the rest, *Alt+H* reveals and
  selects what returns. The hidden set is `EditState.hidden`: in the undo snapshot, gone on leaving Edit
  Mode. The studio's store guards it in one place (`guardHidden`): after any change nothing hidden is
  selected, and after a change of topology the set follows the mesh by position. Drawing and picking read
  `visibleMesh`, where a hidden face has no corners so every index holds.
- **Selection**: circle select (*C*; Shift or the middle button deselects, the wheel sizes it), select similar
  (*Shift+G*, by the select mode: `mesh/selectTools.ts`), the shortest path from the last element clicked
  (*Ctrl+click*), round what is hidden.

**Checked in the app**: a vertex dragged near another cube's vertex lands on it to 1e-12; the circle selects
and deselects a vertex; Ctrl+click across a cube selects the path; two faces hidden are neither drawn nor
counted as picked.

### Material graphs as shaders (28.16.12, #740)

- **The compiler** (`viewport/materialCompiler.ts`, helpers in `materialNodes.ts`): the nodes that reach the
  material output become TSL on a `MeshPhysicalNodeMaterial`. WebGPU and the WebGL 2 fallback take the same
  code. Normals travel in world space; displacement runs the same nodes in the vertex stage.
- **One program per structure** (`lib/studio3d/material/structure.ts`): the key holds what chooses code —
  node types, links, operations, images, a ramp's number of stops, whether a feature input (clearcoat,
  transmission, alpha…) sits at its neutral value — and no numbers or colours. Those are uniforms that read
  the values of the material an object is drawn with, so materials of one structure share one shader.
- **Compiling never blanks a surface** (`viewport/sceneMaterials.ts`): a new structure is compiled with
  `compileAsync` on a hidden probe layer while the object keeps the shader it had (or its flat PBR
  parameters, the first time), then swapped.
- **What fails stays local**: a node that cannot be compiled gives its neutral value and is marked — on its
  card and in the Materials screen's status bar (`lib/studio3d/materialIssues.ts`).
- Texture coordinates left unlinked are the mesh's UVs (28.16.5), no longer the box projection.

**Checked in the app** with `__studio3d.compileCatalogue()` (every node type and every option of it): 485
graphs, none refused, on WebGPU and on the WebGL 2 fallback. Fifty materials of ten structures make ten
programs; dragging a value compiles nothing (about 2 ms a frame). A new structure compiles its pipeline
asynchronously, but three's own shader *generator* is synchronous: in the dev build one pause of 45–60 ms
when the structure changes.

### The node editor, completed (28.16.13, #741)

- **Mute** (*M*) and **collapse** (*H*) are flags of a node (`muted`, `collapsed`). A muted node is passed by:
  `activeGraph` dissolves it — what feeds it feeds what it fed — and both the shader (through
  `graphStructure`) and the PBR reduction read that graph; the links stay in the document. A collapsed card is
  its title, with its linked ports and the first of each side.
- **Ramps and curves** (`materials/RampField.tsx`, in the inspector): stops along the ramp, points on the plot;
  click to add, drag or the arrows to move (one undo step a drag), Delete to remove. They stop at their
  neighbours, so their order never changes under the pointer.
- **Large graphs.** An edit repairs the whole graph, which used to make every node a new object and draw every
  card again: 430 ms an edit at 200 nodes, 199 links. What an edit leaves alone now stays the same object
  (`setMaterialGraph`, the canvas's edges and nodes): about 23 ms in the development build.

### The material library (28.16.14, #742)

- **The Library tab** of the properties panel (`MaterialLibrary.tsx`): the scene's materials — search, sort by
  name, users or most recent, the count of objects wearing each — and 23 presets
  (`lib/studio3d/material/presets.ts`), which are ordinary graphs that use no image.
- **Dragging** (`materialDrag.ts`): onto an object in the viewport (the slot of the face under the pointer),
  onto its row in the outliner, or onto a material slot. A preset becomes a material of the scene in the same
  undo step as its assignment. Double-click or Enter does it for the selection.
- **Users**: duplicate, make single-user, put the active object's materials on the selection
  (`linkMaterials`), delete — the menu says how many wear it — and remove all the unused on purpose. Nothing is
  removed by itself.
- **Thumbnails** (`materials/thumbnails.ts`, drawn by `thumbnail.worker.ts` on its own device, off the main
  thread): once a graph has been still 350 ms and the browser is idle, one at a time, kept by what the graph
  looks like. With no worker or GPU the card shows the colour.

**Checked in the app**: 33 thumbnails drawn with no long task on the main thread while the viewport kept
rendering; a preset dropped on a viewport object and on an outliner row, both undone and redone, one step each.

Not done: presets kept across projects (they are the app's own).

## Panels to be seen, not only read (2026-12-31)

The owner found the panels a list of numbers. They now show what they set, and the numbers stay beside it:

- **Layers**: a thumbnail of each layer; align, flip, size and turn it from Properties, with buttons for each edge.
- **Develop**: tabs (Basic, Mixer, Grading, Detail, Presets) over a histogram, sliders whose track is
  the colour they lead to, wheels for the three tonal ranges, and presets with a swatch of
  their colour and a strength.
- **Adjustments, masks, filters, vectors**: a preview or a graph where there is something to see.

What the owner's pictures have and Forge does not: a Texture slider, a list of camera profiles, orange and
purple ranges in the mixer, blending and balance of the grading, rotation and symmetry of a brush tip.

## A publication as an object (28.18)

The workspace "Product from Folio" shows a publication as the printed thing it will be:
[product-mockups.md](product-mockups.md).
