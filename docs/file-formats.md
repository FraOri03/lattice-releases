# File formats

What Lattice can import, export, edit, preview or preserve — and the fidelity limits of
each. This mirrors `src/lib/registry/formatMatrix.ts`, the single source of truth that
also backs the in-app format view (code and docs cannot drift).

## A project in a file

`.ocs` holds a whole project, with its boards, documents, drawings, scenes and files: ocs-format.md. It is
saved and opened from the menu of a project and the dashboard, and *Export* in the sidebar makes one of every project. The
`.lattice.json` file it replaces can still be imported; it had no drawings, and it replaces what is in the browser.

## Support states

| State | Meaning |
|---|---|
| **Native editable** | Created and edited in Lattice's own format. |
| **Converted to editable** | Converted to an editable internal document on import. |
| **Preview only** | Rendered, not editable. |
| **Preserved original** | Imported and kept as the original attachment. |
| **Needs conversion backend** | Converts only when the remote conversion worker is configured. |
| **Unsupported** | No reliable browser path — preserved as an attachment. |

## Text & documents

| Ext | Format | Support | Exports to | Notes |
|---|---|---|---|---|
| txt | Plain text | Native editable | txt, md | |
| md | Markdown | Native editable | md | Imports as a wiki note with `[[wikilinks]]`. |
| html | HTML | Converted | html | Imports into the code editor; rich docs export standalone HTML. |
| rtf | Rich Text Format | Converted | rtf | Basic marks/paragraphs; tables/images not converted. |
| docx | Word (DOCX) | Converted | docx, pdf, odt, rtf, html, md | mammoth.js import; **native** WordprocessingML export; source preserved. |
| doc | Legacy Word (DOC) | Needs backend | — | Preserved; converts only with a conversion backend. |
| odt | OpenDocument Text | Converted | odt, docx, pdf, rtf, html, md | In-browser ODF parser/serializer; embedded images skipped on import. |
| docg / odf | Non-standard / generic ODF | Preserved | — | Routed by MIME signature; original preserved. |

## Spreadsheets

| Ext | Format | Support | Exports to | Notes |
|---|---|---|---|---|
| csv | CSV | Converted | csv, xlsx | Native sheet engine; formulas evaluated in-app. |
| tsv | TSV | Converted | csv, xlsx | |
| xlsx | Excel (XLSX) | Converted | xlsx, csv | SheetJS: values, formulas, number formats; source preserved. |
| xls | Legacy Excel (XLS) | Converted | xlsx, csv | Imported via SheetJS; export upgrades to XLSX. |
| ods | OpenDocument Spreadsheet | Converted | xlsx, csv | ODS **export not yet available** (fidelity report on import). |

## Presentations

| Ext | Format | Support | Exports to | Notes |
|---|---|---|---|---|
| pptx | PowerPoint (PPTX) | Converted | pdf, pptx | Text/images extracted into the presentation engine; complex layouts flattened; source preserved. PPTX export is **basic fidelity**. |
| odp | OpenDocument Presentation | Converted | pdf, pptx | Text extracted into the editor; source preserved. |
| ppt | Legacy PowerPoint (PPT) | Needs backend | — | Preserved; converts only with a conversion backend. |

## PDF

| Ext | Format | Support | Notes |
|---|---|---|---|
| pdf | PDF | Preview only | Browser-native page preview with text selection. Rich docs/sheets/slides export **to** PDF. Trace imports PDF as artwork and exports PDF and PDF/X-4 — see [Vector drawings](#vector-drawings-trace). |

## Images

| Ext | Support | Notes |
|---|---|---|
| png, jpg, webp, gif, bmp | Preview only | |
| svg | Preview only | Rendered sandboxed (`img` element — scripts never execute). Trace imports SVG as editable artwork — see [Vector drawings](#vector-drawings-trace). |
| avif | Preview only | Depends on browser codec support. |
| tiff | Preserved | Browsers cannot decode TIFF — preserved with download; the preview says so. |

Forge opens these, and more, as editable images: see [Raster images (Forge)](#raster-images-forge).

## Video & audio

| Ext | Support | Notes |
|---|---|---|
| mp4, webm, mov, m4v, ogv | Converted (video) | Uploads up to 150 MB auto-convert to H.264/AAC MP4 in a background worker (ffmpeg.wasm) — see below. Over that ceiling, or if the worker is unavailable, the original upload is kept and played as-is. |
| mp3, wav, ogg, m4a, flac | Preview only | m4a/aac codec-dependent. |

### Video upload conversion

Every uploaded video is transcoded client-side to H.264/AAC MP4 (`+faststart`,
so playback can begin before the whole file has downloaded) — the format
combination with the widest browser support, notably including Safari, which
WebM cannot rely on. A JPEG thumbnail is extracted from the result when
possible.

- Runs entirely in a dedicated Web Worker via [ffmpeg.wasm](https://ffmpegwasm.netlify.app/)
  (single-thread core — no SharedArrayBuffer/COOP-COEP, which would otherwise
  break cross-origin WebEmbed iframes elsewhere in the app), so the main
  thread never blocks regardless of file size.
- One conversion runs at a time; others wait their turn. The card shows
  queued/converting/done/error/skipped state and an inline progress
  percentage while running.
- The **same** asset is replaced in place once conversion succeeds — there is
  never a second, permanently-kept copy of the pre-conversion bytes. If
  conversion fails or is skipped, the original upload is untouched and is
  what plays; a card in that state offers a manual retry.
- The ffmpeg-core WASM/JS build (~30 MB) is fetched lazily, on first use,
  from jsDelivr, and runs only if its SHA-256 is the pinned one. It is GPL, so
  Lattice does not distribute it. See integrations.md.

## 3D

| Ext | Support | Notes |
|---|---|---|
| glb | Preview only | three.js viewer; self-contained single file. |
| gltf | Preview only | Asset bundles resolve external `.bin`/textures; missing-dependency diagnostics + relink. |
| obj (+mtl) | Preview only | MTL companion + textures resolved through asset bundles. |
| stl | Preview only | three.js STL loader. |
| fbx | Unsupported | No reliable browser loader — preserved as attachment. |

## Code & data

30+ languages are **native editable** in Monaco with CRDT collaboration and download-as-
source: js, jsx, ts, tsx, css, scss, less, json, xml, yaml, py, java, c, cpp, cs, php, rb,
rs, go, sql, sh, toml, ini, and more.

| Ext | Support | Notes |
|---|---|---|
| env | Native editable | **Secret detection** on import: privacy warning, never auto-committed or shared. |

## Archives & generic

| Ext | Support | Notes |
|---|---|---|
| zip | Preserved | 3D asset bundles can be imported from a ZIP; otherwise preserved as an attachment. |
| * (any other) | Preserved | Generic binary attachment: stored, synced to Drive, downloadable. |

## Vector drawings (Trace)

Trace (26.12) exports through the shared export dialogue and imports with **Import…**
(`Ctrl/Cmd+Shift+P`). Every export says, before it runs, what it will change; every import
says how faithfully it came in. The table below is the contract — `src/lib/creative/modes/trace/io/fidelity.ts`
holds the same table as data, the exporters decide through it, and a test holds this page to it.

### Export

| Format | Makes | Options | Notes |
|---|---|---|---|
| PDF | a page per artboard, or one artboard, or selected objects as assets | for **screen** (RGB) or **print** (PDF/X-4, CMYK); text; bleed; resolution for what must be pixels | Print passes a PDF/X-4 preflight for the document's CMYK profile, embedded as the output intent; spot inks are Separations, overprint is kept, `Trapped` is False. |
| SVG | a file per artboard, or per asset | text; resolution for what must be pixels | In the artboard's own coordinates; layers are named top-level groups. |
| PNG, JPEG, WebP | an image per artboard, or per asset | resolution; sRGB or Display P3; background (PNG, WebP); quality (JPEG, WebP) | Drawn by the reference rasteriser; raster effects at the document's raster resolution. Display P3 is drawn in P3 and carries its profile. JPEG and WebP need the browser's encoders. |
| Trace drawing (JSON) | the document | — | Everything kept: Lattice's own format. |

Several files download as one ZIP. File names come from a template — `{document}`, `{target}`,
`{index}`, `{scale}`, `{date}` — and presets (format, options, targets, names) belong to the project.
Large exports run in the background with real progress and can be cancelled.

**Text**, chosen per export, with its licensing: *outlines* (no font travels, no licence involved,
the words are no longer text); *live* (PDF embeds the whole font, which its licence must allow; SVG
names the font and a viewer without it substitutes); *subset* (only the glyphs used travel — what most
embedding licences allow). A font whose licence (`OS/2 fsType`) forbids embedding is drawn as
outlines, and the export says so. Variable fonts are embedded as a static instance at the weight drawn.

**EPS** is not offered, in either direction: it is a PostScript program, it has no transparency, and
PDF/X-4 is what a press asks for instead. Reading it would mean shipping a PostScript interpreter.

### What survives each export

`native` — the format's own construct, editable as such · `outlined` — kept as filled outlines ·
`flattened` — drawn as pixels at the export's stated resolution · `converted` — colours converted
into the output's space through the document's profiles · `expanded` — a symbol instance written as
the artwork it shows · `embedded` — a linked image's pixels written into the file · `option` — what
the text option says · `rasterised` — a raster export is pixels · `lost` — not in the file.

<!-- trace-fidelity:start -->
| Feature | PDF (print) | PDF (screen) | SVG | PNG · JPEG · WebP |
|---|---|---|---|---|
| Paths and fill rules (`paths`) | native | native | native | rasterised |
| Strokes, centred and uniform (`strokes`) | native | native | native | rasterised |
| Strokes aligned inside or outside (`alignedStrokes`) | outlined | outlined | outlined | rasterised |
| Strokes with a width profile (`widthProfiles`) | outlined | outlined | outlined | rasterised |
| Dashes aligned to corners (`cornerDashes`) | outlined | outlined | outlined | rasterised |
| RGB and Lab colour (`rgbColour`) | converted | native | native | native |
| CMYK colour (`cmykColour`) | native | converted | converted | converted |
| Spot inks (`spotInks`) | native | converted | converted | converted |
| Overprint (`overprint`) | native | lost | lost | lost |
| Linear and radial gradients (`gradients`) | native | native | native | rasterised |
| Transparency in gradients (`gradientTransparency`) | native | native | native | rasterised |
| Conic gradients (`conicGradients`) | flattened | flattened | flattened | rasterised |
| Freeform gradients (`freeformGradients`) | flattened | flattened | flattened | rasterised |
| Patterns (`patterns`) | native | native | native | rasterised |
| Opacity and blend modes (`opacityBlend`) | native | native | native | rasterised |
| Clipping groups (`clipping`) | native | native | native | rasterised |
| Opacity masks (`masks`) | native | native | native | rasterised |
| Knockout and non-isolated groups (`knockout`) | native | native | flattened | rasterised |
| Raster effects: shadows, glows, blurs (`effects`) | flattened | flattened | flattened | rasterised |
| Text (`text`) | option | option | option | rasterised |
| Text in a font that forbids embedding (`restrictedFonts`) | outlined | outlined | outlined | rasterised |
| Symbol instances (`symbols`) | expanded | expanded | expanded | rasterised |
| Layers (`layers`) | lost | lost | native | lost |
| Placed images (`images`) | converted | native | native | rasterised |
| Linked images (`linkedImages`) | embedded | embedded | embedded | rasterised |
| Images whose pixels are missing (`missingImages`) | lost | lost | lost | lost |
<!-- trace-fidelity:end -->

SVG draws as pixels what SVG cannot draw alike in every viewer — SVG filters render differently
everywhere, a group that clips, masks or fades is always isolated in SVG — rather than approximate it
without saying so. In a print PDF, what is drawn as pixels is drawn ink by ink: a black shadow stays
black ink, a spot ink stays its own channel.

### Import

| Ext | Comes in as | What is said |
|---|---|---|
| svg | Editable paths (transforms applied), groups, clipping and opacity-mask groups, Trace gradients, simple patterns, blurs and drop shadows as effects, live text, embedded images, `use` and `symbol` content | Filters other than a blur or drop shadow, markers, external images, a gradient's repeat or reflect, a radial's off-centre focus, unreadable patterns, `foreignObject`, animation, text laid out again |
| pdf | Editable paths, clipping and opacity-mask groups, **CMYK kept as CMYK, Separations as spot inks, overprint kept**, axial and radial shadings as gradients, coloured tiling patterns, images (a JPEG as itself), forms and transparency groups, live text joined into lines; pages chosen, optionally an artboard each | Knockout groups, Type 3 text, text used as a clip, annotations and form fields, JPEG 2000 / JBIG2 / CCITT images, DeviceN colours (kept as their alternate), text laid out again. Encrypted files are refused. |
| ai | As PDF, when saved with PDF content (Illustrator's default, *Create PDF Compatible File*) | An Illustrator file without PDF content is refused, with how to resave it |
| eps | Not imported (see above) | |
| png, jpg, webp, gif, avif, bmp | A placed image — **embedded** in the drawing, or **linked** from the project's asset library — at the size its own resolution gives it | An image too large to hold, or one the browser cannot read, is refused |

**Fonts** referenced by imported artwork are named, not installed: imported text is live text in
the family the file names, and a family the project does not have is shown in a fallback and
reported as missing (26.8), with Replace Font. Fonts embedded in a PDF are not added to the project —
a licence that allows embedding a font in a document does not allow installing it.

## Raster images (Forge)

Forge (28.12) opens files as images with **Image › Open image…** and places them as layers with
**Layer › Place image…**, or by dropping them on it. A file that cannot be opened is refused naming its
format; one that opens with something to say — converted, flattened, an embedded preview — says it.
The decisions behind this table, camera raw above all, are in
[architecture/forge.md](architecture/forge.md#2812--raw-and-the-image-pipeline).

### Import

| Format | Opens at | Notes |
|---|---|---|
| JPEG, WebP, GIF, BMP | 8 bits | The browser's decoders. A GIF or animated WebP opens its first frame. A CMYK JPEG is converted by the browser. |
| PNG | Its depth: 16-bit opens at 16 | Forge's own reader: every bit depth and colour type, interlaced. |
| TIFF | Its depth: 16-bit opens at 16 | Forge's own reader: strips or tiles, chunky or planar, none, LZW, Deflate or PackBits; grey, RGB, palette, 1-bit. The first full-size page. JPEG-compressed, CMYK, Lab and floating-point TIFFs go to the browser, and are refused when it cannot read them. |
| PSD, PSB | Its depth: 16-bit opens at 16 | **Flattened**: the composite image, not the layers. Greyscale, RGB, indexed, bitmap. A file saved without "Maximise compatibility" has no composite, and is refused. |
| AVIF, HEIF | 8 bits | Where the browser has a decoder; refused by name where it has not. A deeper file opens at 8 bits and says so. |
| JPEG XL, JPEG 2000 | 8 bits | Only where the browser decodes them. |
| Camera raw (DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF and others) | 8 bits | **The camera's embedded JPEG preview, not the sensor data**: Forge does not develop raw files, and says so when it opens one. Refused by name when it has no preview. |
| OpenEXR, Radiance HDR | Refused | Floating-point light values: Forge's images are 8 or 16 bits per channel. |
| SVG, PDF, EPS, AI | Refused | Vector documents: they open in Trace. |

A file's embedded profile is honoured: a file in sRGB, Display P3, Adobe RGB or ProPhoto opens in that
space with its numbers untouched, recognised by what the profile does and not its name; any other RGB
profile is converted by the Core's ICC engine to Display P3 (when it reaches beyond sRGB) or to sRGB, and
the import says so. An untagged file is sRGB.

### Metadata

EXIF, IPTC and XMP are read, shown in the Document panel, editable there (title, author, copyright,
description, keywords) and kept with the image, without EXIF's thumbnail and the camera maker's private
notes. Every export chooses what it writes:

| Option | Written |
|---|---|
| None | No EXIF, IPTC or XMP. A colour profile is colour, and is written when the pixels need it. |
| **Copyright and author** (the default) | Title, author, copyright and description. No camera, capture time, location or software. |
| All except location | Everything read and edited, without GPS or place names. |
| All | Everything, location included. |

### Export

Export (28.12, 28.13) goes through the shared dialogue and job tray that Trace's does (25.5, 26.12): the
format, the options it declares, what to make a file of, how the files are named, presets kept by the
project, and — before anything runs — **what this export will change**. It runs as a background job with
real progress and a cancel; the compositing is a block of pixels at a time, so a picture larger than
memory is exported without being held whole until it is encoded.

#### The fidelity contract

What each format keeps. **A test reads this table and holds it to the code** (`exportFidelityTable.test.ts`):
a row that says what the format does not is a row the export's notes say too.

| Format | Bits | Transparency | Profile | Metadata | Choices |
|---|---|---|---|---|---|
| PNG | 8, 16 | kept | embedded | by policy: EXIF and XMP | metadata, transparent areas, colour space, bit depth, size, resampling |
| JPEG | 8 | filled with white | embedded | by policy: EXIF and XMP | metadata, colour space, size, resampling, quality |
| WebP | 8 | kept | embedded | by policy: EXIF and XMP | metadata, transparent areas, colour space, size, resampling, quality |
| AVIF | 8 | kept | none: written in sRGB | none | transparent areas, size, resampling, quality |
| TIFF | 8, 16 | kept | embedded | XMP | metadata, transparent areas, colour space, bit depth, size, resampling, compression |
| PDF | 8, 16 | kept (a soft mask) | embedded | title | metadata, colour space, bit depth, size, resampling, vectors |

- **Bits.** A 16-bit document is written at 16 where the format has them (PNG, TIFF, PDF) and 8 was not
  asked for; elsewhere it is rounded to 8, and the export says so. The document's values are written, not
  re-derived: a 16-bit PNG or TIFF re-imported is the same numbers.
- **Profile.** The document's working space — sRGB, Display P3, Adobe RGB or ProPhoto — is written as the
  space's own ICC profile, made by the Core and read back as the colours the Core's own conversion gives (to
  0.002 in XYZ), so a file means what the document meant. AVIF is the exception: the browser's encoder writes
  it in sRGB, so a document in another space is converted for it, and the export says so. Choosing another
  space converts, exactly, and says so first; nothing converts unasked.
- **Metadata.** What is written follows the policy chosen in the dialogue — none, copyright and author (the
  default), all but location, or all. A TIFF carries the XMP packet; a PDF carries its title; AVIF none.
  *None* writes nothing, not even the name of the software; the software is named only under *all but
  location* and *all*.
- **Transparency.** A format without it fills with white, and says so; an exported picture can also be
  filled with white where it has transparency.
- **Compression.** TIFF is uncompressed or **Deflate** with the horizontal predictor; PNG is Deflate; JPEG,
  WebP and AVIF have a quality.

#### What of the document

The picture (the default), **the selection's box**, or **one layer or group on its own** — through the
shared dialogue's targets, so *the selected layers, each its own file* is the mechanism a drawing's artboards
use, with the same file naming. A layer on its own is the size of the picture it is in, with nothing else
showing. The selection's box is the bounding box and not the selection's shape: what lies in the box and
outside the selection comes with it (and the export says so). A layer or a selection that is gone since the
dialogue offered it is a failure the tray says in words, never the whole picture under another name. Named,
saved **slices** are not a thing Forge has: the selection's box is the slice.

#### Size

The picture can be written at **25, 50, 200, 300 or 400 %** of its own size, resampled once by the resampler
*Image size* uses (Lanczos reducing, bicubic enlarging, or a method chosen). The file keeps the picture's
physical size: its resolution rises and falls with its pixels (72 ppi at 30 × 20 is 144 ppi at 60 × 40).
A size that would make a pixel buffer past 640 MB is refused before anything is made, and the dialogue says so
instead of enabling Export; 8000 × 8000 at 16 bits (512 MB) is made.

#### Into the project's library

*Image › Publish to library…* (28.14) writes the picture as a PNG — its own depth, profile and resolution, layers flattened
— as the next **version** of one library asset for this document, so a drawing or a layout links it as it links any file:
its status, its update, its effective resolution. The asset's record carries the profile by name, the resolution and the
document it came from. A picture that has not changed since it was last published makes no new version, so a placement is
not made stale by nothing.

#### What an export says before it runs

Every change is a sentence in the dialogue, in both languages, before the job starts. A test (`forgeImport.test.tsx`)
asks every one of these for its sentence, and the table below is held to the catalogue by `exportFidelityTable.test.ts`.

| Note | When |
|---|---|
| `layers` | more than one layer is flattened into the picture |
| `live` | live text or shapes are drawn into the pixels: the format keeps no text or vectors, or a PDF was asked not to |
| `liveUnder` | a PDF draws some text or shapes into the pixels: they are under them, or have an effect it cannot draw |
| `selection` | only the selection's box is exported |
| `depth` | a 16-bit document is written at 8 bits |
| `resample` | the size is not the picture's own: every pixel is recalculated |
| `noEncoder` | the browser has no encoder for the format (AVIF, in Chrome); **stops the export** |
| `tooLarge` | the size would be too large to make; **stops the export** |
| `convert` | the colours are converted between two spaces: by choice, or because AVIF is sRGB |
| `transparency` | transparent areas are filled with white |
| `noMetadata` | the format keeps no metadata (AVIF) |
| `pdfMetadata` | a PDF carries the title alone |
| `tiffExif` | a TIFF carries XMP, not EXIF's camera block |
| `location` | the photograph's location is not written |
| `camera` | the camera, lens, exposure and capture time are not written |
| `credit` | the title, author, copyright and description are not written |

#### What is verified, and how

PNG, TIFF and PDF are **written and read back by the readers Lattice has** and compared with the document's
pixels to the value; the profiles are compared with the Core's conversion, a resampled export with one resample of the
whole picture. They have also been opened by **Pillow, MuPDF and PDFium**, and JPEG and WebP written and read by
**Chrome**, in all four spaces (2026-12-07; the figures are in [forge.md](architecture/forge.md)). Photoshop has not.

#### A PDF's text and shapes

Text and shapes **over the picture** are vectors in the PDF, unless *vectors* is turned off: a shape its path, a text its
words in its own face. From the first layer that is pixels, an effect or a mask down, everything is the picture.

#### Not built

- **PSD write.** The issue allowed it "if justified", and it is not: a PSD that keeps layers needs a writer for
  every kind of layer Forge has (fill, smart object, adjustment, style, mask), in Photoshop's own structures,
  and a file that Photoshop opens differently from Forge misleads; a flattened PSD adds nothing over a 16-bit
  TIFF with its profile.
- **Print handoff.** No CMYK conversion, no PDF/X, no bleed or marks: Forge hands the print path pixels, in a
  profile. The print path is the layout environment's (29.13).
- **An AVIF encoder.** AVIF is written by a browser that has one; Chrome has not, and the dialogue says so.

## Pipeline & dependencies

- Every office format is declared by a `FormatAdapter`/`FormatCapability` with honest
  `limitations`; nothing pretends to be editable when it isn't.
- Heavy converters are **lazy-loaded**: SheetJS (`xlsx`) for spreadsheets, jsPDF for PDF
  export, `mammoth` for DOCX import, `jszip` for archives/asset bundles, three.js for 3D.
- **Legacy DOC/PPT** and higher-fidelity office conversion route to the optional remote
  conversion backend (integrations.md); with
  it disabled, originals are preserved and the UI states what is missing.
- 3D **asset bundles** resolve external buffers/textures and surface missing-dependency
  diagnostics with a "Relink missing files" flow — never a silent empty viewport.
