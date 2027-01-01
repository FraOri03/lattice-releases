# Folio — the layout environment

Phase 29 (milestone 19, epic
#208). Folio is built on the Creative Core
([creative-core.md](creative-core.md)), as [Trace](trace.md) and [Forge](forge.md) are. This document says what
is built, what was decided, and what is not done.

Code: `src/lib/creative/modes/folio/` (model, layout, editor, render, words) and
`src/components/creative/folio/` (workbench, canvas, panels, bars). Three generic services were added to the
Core for it: `services/textFlow.ts`, `services/storyText.ts`, and paragraph rules in `services/richLayout.ts`.

Folio is registered with an engine and **released**: the owner offered it in production builds on 2026-12-23
(`released: true`), with its production gate met in six conditions
of seven.

## Where each subphase is

| Subphase | State | What there is, and what is missing |
|---|---|---|
| 29.1 Page and document engine | **functional** | Pages, spreads, bleed, slug, margins, incremental layout, virtualised drawing, round trip. Two people's reorders converge, carried between browsers by Liveblocks since 45.2. |
| 29.2 Pages, spreads, masters | **functional** | Page operations, spreads of several pages, a size per page, masters with inheritance, override, reset and detach, sections and numbering, the Pages panel. |
| 29.3 Frames | **functional** | Text, image, shape and empty frames, conversion, fitting, frame and content selection; rectangles with four kinds of corner, ellipses and free shapes from the pen, from a ready shape or from Trace's clipboard, edited by their points; wrap whose edge is seen and dragged; frames that stand in the text, in its line or beside it, and push it aside; blending and shadow; a linear, radial or conic gradient instead of a colour. No other effect. |
| 29.4 Typography | **functional** | Two composers, justification limits, hyphenation by language — by rule, or by the dictionaries that come with the app — with a document's own words and a project's patterns, optical margins and kerning, OpenType features, a language for each run, typographic quotes, glyphs, the baseline grid. No nested or GREP styles, no vertical writing. |
| 29.5 Text flow | **functional** | Threads, overset, autoflow, reflow of only what an edit changes; keeps, widows, orphans and where a paragraph begins, set from the Type panel; paragraphs across all the columns of their frame, or in columns of their own. A paragraph cannot go across some of the columns and leave the others. |
| 29.6 Styles | **functional** | Paragraph and character styles, the same model as Trace and Forge, and object styles; based on one another, in groups, with the style of the next paragraph; what is changed by hand shown and taken back one attribute at a time; redefining says how many change; search and quick apply from the keyboard; a project's shared styles, and another publication's brought in with a chosen policy for the ones in both. Table and cell styles are 29.10's, worked with the same way. |
| 29.7 Grids, margins, guides | **functional** | Margins, columns and baseline grid by document, master, page and frame; page and spread guides; smart guides; layout adjustment. |
| 29.8 Images and linked files | **functional** | Linked or embedded placing, one by one, in frames, in a grid or a page each; the Links panel with status, resolution, colour and pages; relink to a file, a folder or the library; outlines from alpha and from a file's paths, edited point by point on the page; the package. "Ignore beneath" of the frames is not built. |
| 29.9 Live Trace and Forge content | **functional** | A drawing (all of it, an artboard, a symbol) or a picture (as it stands, or a saved state), with some or all of its layers, placed through the render contract; drawn again as closely as it is looked at; status, update, relink, Find Usages and the project graph shared with files; *edit original* taken in on the way back; embedding at 300 ppi. Folio itself is not yet a source others can place. |
| 29.10 Tables | **functional** | Rows, columns, merged and split cells, header and footer rows that repeat; a table carries on over linked frames; cells hold text and frames anchored in it; insets, vertical alignment, diagonals; table and cell styles with alternating fills; fixed, fitted, even, least and most sizes; sorting; values from a spreadsheet of the project, linked, from CSV or pasted. A row goes on in the next frame where one frame cannot hold it, or where the table lets its rows; a table that is a paragraph of running text goes on through that text's columns. One in a cell, in its line with other words, raised from its line, or turned, stands in one frame. |
| 29.11 Long documents | **functional** | Footnotes at the foot of the column that calls them, running on when they are long, and endnotes; numbering by section or page; cross-references to paragraphs, named places and pages; an index with sub-entries and page ranges; a table of contents of up to six levels; text variables, running headers and conditional text; a book of several publications with one numbering and one set of styles; find and replace. A note cannot be called from a table or from another note, and conditions apply to text, not to frames. |
| 29.12 Prepress | **functional** | The suite's colour management, with the document's mode, profiles and intent; spot inks from swatches and from placed drawings, each on its own plate; previews of overprint, of the plates and of what becomes a picture; the ink limit; overprint and non-printing by frame; the ink manager (another ink's plate, process, coverage); live or resolved transparency; marks, colour bars and bleed; a print profile whose findings join Checks. No traps are made, and the ink manager's density is a coverage from 0 to 100 %. |
| 29.13 PDF | **functional** | PDF/X-4, X-1a and X-3 with their output intent, spot inks kept, fonts embedded and cut as their licence bits allow, marks, bleed, scaling, paper, tiles, spreads and booklets; PDF for reading with structure, bookmarks and links; pages as PNG and JPEG. Settings kept as presets of the project, checks before it goes out with a way past them, a background job with progress that can be stopped and outlives its editor, a whole book as one file, the file in the package, printing here. Print files are read back by the suite's own preflight before they are handed over; Acrobat Pro's Preflight finds nothing against PDF/X-4 in them, and what it found against X-1a and X-3 is [below](#what-acrobat-says-of-the-files); pypdf, pdfplumber, MuPDF and PDFium read them without a complaint (2026-12-23). No EPUB, HTML or IDML. |
| 29.14 Review and co-editing | **functional** | Two people in one publication, in the same text, tables and pages, with their places shown and followed; comments on words, frames, pages and parts of pages; checkpoints with a picture and what changed in words, compared and restored; changes to the text marked and accepted or refused; work done apart brought back whole. **Proven between two browsers on a local Liveblocks server (`npm run test:realtime`), not yet with two accounts in production.** |
| 29.15 Hardening | **functional; the manual walks open** | The eight harnesses on a publication with everything in it, pages held to their PDF, a corpus of what each earlier build wrote, failure paths, a soak at 500 pages, every time budget met in a production build. Not walked: a screen reader, a printed proof. See [the production gate](#the-production-gate-2915). |

## Decisions

- **One unit is one point.** The unit shown (mm by default) is the reader's, kept in this browser, not the document's.
- **One text engine.** Folio has no shaper: a story goes through `richLayout`, as Trace's text does. `textFlow` runs it
  through any number of columns and starts again only where an edit changed something.
- **A master's items are not copied.** A page draws them from the master and keeps only what it changed, so a change
  to the master arrives everywhere it was not overridden.
- **Everything is a patch with an inverse.** A drag shows a preview and writes one step when the pointer is released;
  Escape writes nothing. Autoflow, with all the pages it adds, is one step.
- **Page order is a key, not an index**, so inserting a page at the front moves no other object.
- **Composition is lazy.** A story is set as far as the page being looked at, and the rest when the browser is idle.
- **Commands are one table** (`editor/commands.ts`): keys, menus, the command gate and the words read it.

- **Linked or embedded is asked, not assumed.** A linked picture is a file of the project's creative library, which every
  document can place; an embedded one is the publication's own copy. Nothing about colour or resolution is converted
  either way: a CMYK file, or one with another profile than sRGB, is placed as it is, and that is said.
- **A page shows a picture as small as it is looked at.** `services/imagePreviews.ts` decodes each file at 512 px, 2048 px
  or whole, two at a time, within 192 MB; a file's full pixels are read only for output. A drawn page is not drawn again
  because one of its previews was let go.
- **A package holds what is on the pages.** Of a linked file it takes the version placed, not the library's newest, and
  the report says so when they differ. A font is left out when its own file forbids passing it on; for any font the
  project added, the report asks for the licence to be checked, since a file cannot say what was bought.

- **A frame in the text is a frame and a character.** The character says how much room it takes; the frame is on no page,
  since the text decides which. One function, run on every edit (`model/anchors.ts`), keeps the two in step: a character
  deleted takes its frame, a frame deleted its character.
- **A gradient is beside the fill, not instead of it** (`model/gradient.ts`). The fill stays the colour a frame with a
  gradient has, so what only asks whether a frame is filled goes on asking that, and a build without gradients shows a
  colour. Giving a frame a colour takes its gradient away. It is the suite's gradient, painted by the suite's ramp on
  screen, in the plates and as a shading in the PDF. Its stops are mixed, so a spot ink in one is what the ink looks
  like, without its name. It always clears the inks beneath it: the PDF writer overprints no shading.
- **Paragraphs across columns make bands** (`services/flowBands.ts`). The paragraphs one after the other set in as many
  columns are a band; a frame is filled a band at a time, each as low as its text and what stands in it need, its columns
  even. So the text above a title is read to its end before the title. A frame with bands is set whole and kept whole
  while nothing it looked at changed; a text without them goes through `textFlow` as before. Cells and notes have one
  column, and ignore it.
- **What Folio leaves out, and why.** No nested or GREP styles and no vertical writing (29.4): each is a second way for
  the shared text engine to decide a letter's look or a line's direction, and would have to come to Trace and Forge with it.
  No alternate or liquid layouts (29.2): layout adjustment covers a change of size; a second set of pages for one text is
  not something the page model has. No EPUB, HTML or IDML (29.13): #186 asks for them only with a reason, and none has been
  given; the reading PDF is tagged. Of the effects (29.3), opacity, blend modes and the shadow, which at no distance is a
  glow; inner shadows and feathers are made in Forge and placed.
- **What stands in the text pushes aside only what comes after it.** Where such a frame is follows from the line its
  character is on, so the engine asks for it once that line is set (`FlowFloats` in `services/textFlow.ts`, answered by
  `layout/standing.ts`). The line itself is set again beside the frame when the frame then stays where it was; when it
  would move, the line stays and the next ones go round. Lines before it are never gone back to, so composition ends. It
  pushes only the column it stands in, and not another text's.
- **A free shape is the suite's path model**, kept as fractions of its frame; Folio has no curve of its own.
- **A frame keeps its own look, and its style's name.** So nothing that reads a frame resolves a style. What a frame has
  changed is what differs from its style; when the style changes, the frames that had the old value take the new one
  (`model/objectStyles.ts`). A value set by hand to what the style says is therefore not a change.
- **Pasting never changes the page.** A style that comes with a paste is the document's own when it has one of that id or
  name; only an import may be asked to replace or to keep both (`services/styleMerge.ts`).
- **A justified line gives by the paragraph's own limits, and no further.** Word spaces, letter spaces and glyphs each have a
  least, a wanted and a most; what those do not cover goes to the word spaces. The paragraph composer weighs the same
  numbers the line is then set with (`services/lineBreaks.ts`), and over a corpus of two languages and sixteen measures it
  is held by a test to at most 60% of the single-line composer's badness.
- **Dictionaries come with the app, one at a time.** Italian, Spanish, Portuguese and Turkish are divided by their rules;
  English (American and British), French, German and Dutch by patterns whose licences allow it
  ([hyphenation-licensing.md](../hyphenation-licensing.md)). Each is fetched the first time a word of its language is
  divided (`services/hyphenationDictionaries.ts`); until then, or with no connection, the division is a guess and the panel says
  so. An export waits for the ones it needs. A document's own words come first, then a project's patterns.
- **An outline worked on by hand is kept as such** (`ImageOutline.edited`): another version of the picture in the same
  proportions keeps it, where an untouched one is taken from the new file again.
- **Where a table has got to is a value** (`TableRest` in `layout/tableLayout.ts`): what a frame shows follows from it
  and the frame alone. So linked frames and the columns of a text divide a table in one way. A part in a text is a copy of
  the table's frame as high as the part, known by `pieceOf`.
- **A table is a story, and so is each of its cells.** Threads, overset, autoflow, copying and search work on tables without
  knowing them, and text in a cell is set by the one text engine.
- **One rule says which border is drawn** (`resolveEdge` in `model/tables.ts`) where two cells meet: one set by hand before one
  from a style, then the wider, then the cell above or to the left. The same table always draws the same lines.
- **A linked table keeps a mark of what it took in**, of the values and not of how they read, so two people whose
  decimals are written differently do not update it back and forth. An update replaces words and keeps looks.

- **What the text says and what is written are two texts.** A page number, a reference, a variable is one character in the
  story and words on the page; a condition that is off is words in the story and nothing on the page. `layout/say.ts` makes the
  one from the other and keeps the way back, so carets and selections are always offsets of the story.
- **A note is a story, called by a character.** Delete the character and the note goes, copy it and the note is copied
  (`settleNotes` in `model/long.ts`, run on every edit). Its place is found by the text engine while the column is set: a line
  whose note has no room moves on with it.
- **What depends on where text lands is set at most three times.** A reference that changes length may move its own target;
  after three rounds the pages are left as they are (`SPEECH_PASSES`).
- **Contents and index are never made again by themselves.** When the pages have come to rest they are compared with what they
  would be now, and said to be out of date; one action brings all of them up to date, as one step to undo. Those of a whole
  book are not compared until they are asked for, because that means reading the book.
- **A book is a document that names others.** It holds no page. The publication the styles come from is named in it, and
  numbering or synchronising writes into the others at once: only the open one can be undone.

## What holds it

`layout` tests count what is set again rather than time it: a keystroke on page 250 of 500 relays only the columns it
changes, and moving a frame leaves every other story alone. `textFlow.test.ts` checks that an edited flow equals the
flow made from nothing.

Measured once on 2026-12-22 in a development build, one laptop, engine only and without drawing: 500 pages open in
6 ms; pasting about 370,000 characters takes 270 ms and carrying them on over 397 pages 280 ms; a keystroke at the
start of that text has a median of 1.2 ms, the slowest of thirty 244 ms. The text was one paragraph repeated, so the
shaping cache helps more than it would in a real book. A table of 2,000 rows and six columns over
222 frames is made in 0.7 s, and a keystroke in one of its cells takes 9 ms. What was measured since, drawing
included and on varied text, is under [the production gate](#the-production-gate-2915).

## The production gate (29.15)

The definition and what is met of it are in
creative-testing.md, the numbers in
creative-performance.md. What it found,
and what was done about it:

- **A page was drawn as many as fitted in a frame's time, and the time that was counted was not the time it
  took**: glyphs are rasterised after the call returns, 6 ms a page. One page is drawn each frame now, and the ones
  about the view are drawn while nothing else is. Scrolling went from 50 ms to 8.5 (p95).
- **A key in a book took half a second**, and nothing measured in Node could show it. Three things read the whole
  text: the type panel, letter by letter; the Layers panel, which had the browser lay the page out at every key; and
  the field behind the text, which held a million letters and was laid out again for each. The panel reads by spans and
  once for each text; the rows are looked for only when they move; the field holds the stretch about the caret. The
  first two were Trace's and Forge's too.
- **Two places written in within a second were one step to undo.** Moving the caret ends the step.
- **What was saved and read again came back in another order** where guides and table rows were made: harmless,
  but it made two equal files differ.
- **The Frame panel stopped on a frame filled with ink**: it wrote a CMYK colour as a hex code, for which there was no
  profile. It says the inks now, and the colour window opens on the colour there is. The suite's own Colours and
  Swatches panels, which Folio left empty, show the publication's.
- **Every panel read the document again at every key.** They follow 120 ms after the last one, or twice a second.
- **The memory test measured editors that were still waiting for their timers**, and passed or failed by chance. It
  waits for them, and gives the same figures to a hundredth of a megabyte at each run.
- **The keys of Folio's own tools did nothing** (F, M, L, P, N, G, C): the shell asks the environment first, which asked the
  shell back, for ever. The rail's buttons took another way, so it went unseen until the walk used the keyboard.
- **A picture that is missing was not in the export's report.** It is, by name.
- **A long text was set four columns at a time** in the background, which made a turn of 24 ms: one at a time, 3.

### How the page is held to its PDF

`io/pdfMatchesScreen.test.ts` draws every page of the publication with everything in it on a canvas that writes down
what it is asked for, reads the same page back out of the exported PDF, and compares the letters, their sizes, the fills, the
strokes and the pictures: each within **0.01 pt**. It compares positions, not pixels: colour is compared by the
colour service's own tests, and what a printer's program makes of the file is not known here. A shape with a shadow
goes out as a picture and is held only to covering its place.

## The interface and the frames

The shell, rail, options bar, Pages, Masters, Frame, Margins, Guides, Grids, Document, Sections and Checks panels
follow the owner's frames. The workspaces are Layout, Typography, Book, Prepress and Review. The frames also draw a
Lattice AI panel for Folio (479:397376), which no issue of phase 29 asks for: it is not built.

## Print (29.12)

- **One list, drawn by whoever needs it** (`render/printList.ts`). A page is
  turned into the display list Trace compiles its drawings to, and Trace's
  rasteriser and plate resolver do the rest: the plates of a page and of a
  drawing are one function (`separate`), so they cannot disagree.
- **Placed drawings bring their plates.** The contract is asked twice, for a
  picture and for separations of the same size, and the page takes the ink from
  the second: a spot ink in a drawing is that ink on the page. A Forge picture is
  converted through the page's profile.
- **How it prints is in the document** (`model/print.ts`): the ink manager's
  rules, the limit, marks and transparency are the job's, and are undone like
  anything else. How it is looked at is not.
- **A rule never rewrites a colour.** Printing a spot ink in process, or on
  another's plate, changes the plan; taking the rule off gives the colours back.
- **Trapping is the printer's.** Lattice makes none and says so. A trap made here
  and again at the RIP is worse than none.
- **Live transparency is the default**, and resolving it here is a choice, for a
  printer who asks for PDF/X-1a or X-3. What is see-through becomes a picture with
  all that lies under it, inside its own box; what is over it stays lines and text.
- **Plain black is black ink alone, overprinting**, for text, lines and fills; a
  setting turns it off.
- **A frame that is see-through is faded as one thing**, on screen as in print: its
  text does not show its own fill through it.
- **The preview is a simulation and says so** over the page. It is made a plate at
  a time while nothing else happens, coarse and then fine. On a page of a hundred
  cells, five plates showed after 0.6 s, and no task held the window over 0.16 s.

## PDF (29.13)

- **One painter** (`trace/io/pdfPainter.ts`). A page is compiled to the display list
  its plates are made of, and Trace's PDF writer paints it: a drawing placed on a page
  and the same drawing exported from Trace go through the same code. A placed drawing
  goes in as vectors, read from Trace's own export of it.
- **Sheets are arithmetic** (`io/sheets.ts`): pages, spreads, booklets, scale and tiles
  say where each page goes on which paper, and know nothing of PDF. Printing here and
  the booklet's preview use the same sums.
- **Settings are a plain record** (`io/settings.ts`). A job, a preset and the dialogue
  hold the same one, and what it changes is told from it before the writer is loaded.
  What is marked on the paper, and how colour is printed, are the document's.
- **What cannot be done and what should not be are two things.** A print file without a
  CMYK profile, or X-1a with a version 4 profile, is refused. Errors in the publication
  stop the export until the person says to go on, and the button says that it is
  with the errors.
- **Every print file is read back** (`services/pdf/preflight.ts`) and is not handed over
  if it does not keep to its standard. That is this suite's own reading of the standards:
  it finds what it was written to find. Before a job goes to a printer, theirs is the one
  that counts.
- **Structure is for reading, not a claim.** Headings, paragraphs, tables with their
  header cells, notes and pictures with their words are tagged in reading order; what
  comes from a master is an artifact. PDF/UA is not claimed: see below.
- <a id="what-acrobat-says-of-the-files"></a>**What Acrobat says of the files** (Acrobat Pro 26 Preflight, 2026-12-24,
  on the files `pdfExport.test.ts` writes, made for Coated FOGRA39). PDF/X-4, with pictures, spot inks, gradients, and as a
  booklet: no findings. PDF/X-1a:2003, with pictures and with gradients, and PDF/X-3:2003: no findings, with the profiles
  *Verify compliance with PDF/X-1a* and *PDF/X-3* of the library *Acrobat Pro DC 2015 Profiles*. The library Acrobat opens
  with, *Essentials*, knows X-1a:2001 only and says so of ours, and has none for X-3. That the profiles do look was seen on a
  PDF for reading: 77 errors against X-1a, 42 against X-3. PDF syntax: no findings in any. PDF/UA-1, the checks a machine can make, on the tagged files: one, that the file
  does not claim PDF/UA. It does not, because half of that standard is for a person to judge. It found one real defect,
  the dots before a page number and the tab they fill had no text behind them, which is corrected.
  To do it again: `FOLIO_PDF_OUT=<folder> FOLIO_ICC=<profile> npx vitest run src/lib/creative/modes/folio/io/pdfExport.test.ts`.
- **Licences**: the embedding bits of each font are obeyed — not cut when it forbids
  it, drawn as shapes when it forbids embedding — and shown. Whether a font was bought
  for this is not something a file says.
- **Printing here sends pictures** at 300 ppi to the browser's own print window, which
  chooses the printer. A press gets a PDF.
- In 223 pages with a table of 12,000 cells, the reading PDF took 3.0 s in a
  development build and never held the window over 0.1 s (2026-12-22, one laptop).

## Review and co-editing (29.14)

- **Every edit was already a patch**, and the shared state is written from the same
  ones (`model/crdt.ts`): texts letter by letter, everything else a value and the
  parts of it that were changed since (`services/sharedFields.ts`). Two people who
  change a frame's place and its colour change both; its place and its place, the last.
- **Two reorderings meet.** Pages and frames have fractional orders, and what the merge
  of two valid publications leaves invalid — a frame on a page the other deleted, a text
  with no frame — is put right *in the reading*, the same way by everybody, and never
  written: there is nothing for two repairs to fight over. A deletion is a mark. What
  somebody was still working on when it was deleted comes back.
- **Undo is of one's own work.** What others do goes under one's history, whose steps are
  moved over it (`model/rebase.ts`). A step whose object is gone does nothing.
- **A text is changed by what differs in it.** Typing a letter where three alike are
  cannot say which of them is new: the letters are the same, and only a comment or a
  caret exactly there could tell.
- **Working apart keeps everything.** A copy that was changed where nobody could be told
  is recognised when it is opened with the others (its state vector is one nobody has
  seen), and what it has and they do not is brought in as one step that can be undone:
  pages, frames and words. Where both changed one value, this copy's stands. What was
  deleted in it comes back, since nobody can say that it was deleted and not new to the others.
- **A comment keeps the letters it is about** — their places in the shared text and what
  they said — and is where they are, whatever page that is now. Gone, it says it is
  detached, and is shown where it was; it is never put on other words. Undo the deletion
  and it is back on them. On a page, it goes where the page goes.
- **Review follows the text letter by letter, and the layout by checkpoints.** #187 left
  that to be decided. An editor and an author pass words back and forth; a frame moved
  twice and coloured once is not a list anybody accepts item by item. So writing and
  deleting are marked, with whose they are, and accepted or refused; pages added, moved,
  removed and changed are read from two checkpoints compared.
- **The pages always show the text as it would print with every change accepted.** Deleted
  words are out of the lines at once, marked where they were, and read in the panel. So
  line breaks and page numbers are never approximate during a review. Formatting, tables'
  rows and texts made of others are not marked.
- **Checkpoints** are the publication as it is saved. One is kept after twenty steps and
  ten minutes, further apart the longer the publication (`FOLIO_VERSION_POLICY`).
  Restoring is one step, for everybody, that can be undone.
- **Roles are the project's.** Who may only comment is in review mode, as everywhere, and
  has the Comment tool there; Folio has no rule of its own.
- On 275 pages and 685,000 characters: joining 0.2 s, somebody's change read in 2 ms, a
  letter typed while shared 6 ms at the median (node, one laptop, 2026-12-22). The shared
  state is a little over one byte a letter.

## Live content (29.9)

- **A placement keeps a picture of itself** (`DocumentSource.blobId`), 1,024 pixels
  on the long side for a drawing. It is what shows from afar, what outlines and
  packages read, and what stays when the original is gone or belongs to another
  project: a page never goes blank.
- **Nearer, it is drawn again** (`interop/liveRenders.ts`), at 2,048 or 4,096
  pixels, one at a time and when nothing else is happening — but only while the
  original is the one that was placed. A changed original shows as changed and is
  taken in when asked, as a file is.
- **Edit original is the exception**: a document opened from its placement is
  taken in when the publication is come back to, and for fifteen seconds after.
- **For print the contract answers with a page of PDF** (`format: 'pdf'`), so lines
  stay lines and a spot ink stays an ink.

## A publication as an object (28.18)

The Product workspace makes a book, a card or a poster of the publication and opens it in 3D, with its paper
and its finishes: [product-mockups.md](product-mockups.md). A frame called `finishing` is where a finish goes.
