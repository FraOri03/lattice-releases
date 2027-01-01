# Product mockups — Forge × Folio (28.18)

A publication made in Folio, seen as the object it will be: a book that opens, a card, a sticker, a
roll-up, a poster, a display (#705, the owner's frame
`486:101368`). The artwork stays in Folio; the product takes pictures of it and says when they are old.

A product is a document of the project (`forge.product`), with a tab, sharing, history and trash of its
own. Folio ("Product") and Forge ("Product from Folio") show the same one, each in a workspace of its own.

Code: `src/lib/product3d/` (model, catalogues, sources, the solids in `stage/`) and
`src/components/creative/product/` (the wizard, the desk, its panels). Neither imports Folio or Forge:
artwork is asked for through the render contract (creative-interop.md).

## Decisions

- **A surface is a link and a picture.** The link names a document and a page, or one thing on a page. The
  picture is kept, so a product never goes blank: with its source gone, changed or in another project it
  shows what it last had, and says so.
- **What has changed is told page by page.** Folio gives each page and each thing a mark of what it shows
  (`stamp`): a correction on page 7 does not make the cover old.
- **Pages are taken without their paper** (`clear` in the render contract), so ink that is white is told
  from no ink. On a dark stock that is the difference between lettering and a hole.
- **A book is built from its binding, not animated from a file** (`stage/book.ts`). A hard cover is a board:
  it turns in one piece round a joint, and stands out 3 mm round the pages. A soft cover is paper: it bends
  from the spine, by as much as its caliper lets it. The pages lie on a block as thick as their number and
  their paper make it. Bindings: glued, sewn, stapled, spiral, case.
- **A book opens on the spreads Folio shows**: 2–3, 4–5, with the first page alone on the right. The first and
  the last pair have the inside of the cover beside them.
- **Pages are drawn by a worker** (`folio/io/drawPixels.ts`), some 200 ms each, so the page being turned never
  waits for the next. Without workers the page itself draws them.
- **Another type of the same kind keeps the papers**, the light and where it is open; a hard cover in place of
  a soft one does not trim the pages.
- **Leafing is one number** (`leafing.ts`): the arrows, the keyboard and the hand all move it. A page
  follows the pointer that holds it. Where the book is left is kept; it is no step of the history.
- **Read from the right** (`rtl`) is the same book in a mirror, and the arrows stay the sides of the book.

## Finishes

A flat layer or frame called `finishing` in Folio is not ink: it is where a finish goes. `finish`,
`finitura` and `nobilitazione` say the same, and so does a spot ink of that name. Words after it tell one
finish from another ("finishing oro"). It is left out of the picture of the page and taken apart as a mask.

In the product each such layer is given a look: **raised 3D UV varnish**, **gold**, **silver** or none.
Gold and silver are chosen by themselves when the name says them. All three answer to the light of the
studio, and *Relief* says how far a varnish stands out.

Folio's own PDF does not leave the layer out by itself: for a real job, set the frame's ink as a spot
colour that overprints, or as non-printing ([folio.md](folio.md#print-2912)).

## Papers

`papers.ts` holds 53 ranges of Fedrigoni Special Papers with 266 shades. Names, shades, weights, bulk and
roughness are facts read from the maker's paper selector and technical sheets on 2026-12-31. The colours on
screen are ours, taken from the photograph of each swatch; how each surface is drawn is ours too. No picture
or text of theirs is in the app.

A paper sets the colour, the grain, how much the ink sinks in, the caliper, and so the thickness of the
book and how a soft cover bends. *Simulate paper* prints on it as ink does: the paper shows through.
*White under the colours* is for a dark stock.

**It is a simulation on a screen, not a proof.** Nobody has compared it with a printed sheet. A few bulks
are not stated by the maker and are taken from papers of the same kind; the app says which.

The list does not update by itself: it is a file, to be read again when the range changes.

## Through MCP

`content_guide`, `content_outline`, `content_read`, `content_check`, `content_create` and `content_edit`
take the kind `product` (mcp.md). The server has no browser: it says which page goes on
which surface, and the first browser that opens the product draws them.

## What it does not do

- No structural templates are imported: the 26 shapes are ours, each with a size that can be changed.
- Surfaces are flat pictures: no video, no 3D file out.
- Not tried: an AI app against a real online account. `e2e/product.walk.ts` walks the official MCP client and
  two people at browsers of their own through one product, against the real functions and Liveblocks' local
  server (collaboration.md).
