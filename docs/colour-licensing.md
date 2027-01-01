# Colour — named colour systems and ICC profiles: licensing note (26.11)

*This is an engineering compliance note, not legal advice.*

Issue #155 asks for spot colours and named
colour systems "with the licensing question resolved before any library ships", and points to
[`graph-view-licensing.md`](graph-view-licensing.md) as the precedent for settling a licensing
question explicitly. This is that note for colour.

## The decision

**Lattice ships no named colour system and no ICC profile.** It reads the ones a person brings,
into that person's project. Everything it computes itself is computed from published standards.

## Named colour systems: none ships

Pantone, HKS, Toyo, DIC, RAL and their peers are proprietary systems. Their names, numbers and
the colour definitions behind them are licensed by their owners — the Pantone libraries
disappeared from the free editions of the major design applications in 2022 precisely because
the licence is the owner's to grant. Lattice holds no such licence, so:

- **no library data ships**: no names, no numbers, no colour values, no "look-alike" lists that
  map a system's numbers to approximations;
- **no name is suggested**: a spot ink's name is free text, typed by the person; nothing
  autocompletes or validates it against a system.

What Lattice does instead:

- **a spot ink is the person's own** — a swatch they mark "print as a spot ink", named and defined
  by them (an alternate in Lab or CMYK), kept as an ink through the document, its conversions, its
  separations and its placement in other environments;
- **a library comes from the person's own file** — an Adobe Swatch Exchange (`.ase`) file, the
  exchange format colour books and design applications export. The format is publicly documented
  and implemented by many tools; Lattice reads it (`src/lib/creative/services/ase.ts`, an
  independent implementation) and redistributes nothing. Whether the person may use the library
  they import is between them and its owner, as it is for a font they add (26.8).

## ICC profiles: none ships

- **sRGB, Display P3 and the grey tone curve are code, not files**: computed from their published
  definitions (IEC 61966-2-1 for sRGB and its tone curve; the Display P3 primaries and D65 white),
  with CSS Color 4's published Bradford matrices for the D65 ⇄ D50 adaptation.
- **Printing-condition profiles** — FOGRA/ECI, IDEAlliance GRACoL, SWOP, Japan Color, the set
  bundled with Adobe's applications, a printer's own — each come with their own terms: some are
  freely redistributable under conditions, some are licensed for use with particular software,
  some belong to the printer. Lattice ships none. The person adds the `.icc` or `.icm` file — from
  their printer, or from the standard body — to the project, where it is stored as bytes beside
  the project's documents (`src/lib/creative/services/projectProfiles.ts`).
- **The test suite brings no third-party profile either**: the profiles the tests read are written
  by the tests from a formula (`src/lib/creative/testing/iccWriter.ts`) — a printing condition
  whose answers are known exactly.
- **The Display P3 profile a raster export embeds is written by Lattice** (26.12,
  `src/lib/creative/services/iccWrite.ts`) from the published primaries, white point and sRGB tone
  curve — the same definition the built-in Display P3 is computed from. No vendor's profile file is
  copied.
- **A print PDF embeds the person's own CMYK profile as its output intent** (26.12): that is what a
  PDF/X file is for, and what printing-condition profiles are published for. Whether a particular
  profile's terms allow it travelling inside the person's files is a matter of those terms — the
  profile is the person's, added by them.

## Clean-room statement

- **The ICC reader is an independent implementation of the published specification** (ICC.1:2001-04
  for version 2, ICC.1:2010 for version 4): header, tag table, `curv`, `para`, `XYZ`, `desc`,
  `mluc`, `text`, `mft1`, `mft2`, `mAB`, `mBA`. No colour management module's code — LittleCMS,
  Adobe's CMM, Apple's ColorSync, Windows' ICM — was copied, ported or paraphrased.
- **Black point compensation** follows Adobe's published description of the algorithm; the code is
  written from that description, not from any implementation.
- **CIEDE2000** is the published formula (Sharma, Wu and Dalal, 2005); the paper's published test
  pairs are used as fixtures, as data checked against, not as code.

## Legal review items

- Confirm that reading a person's `.ase` file into their own project raises no concern.
- If a named colour library is ever to ship, or to be offered for purchase inside Lattice, a
  licence from its owner comes first; nothing in the code anticipates one.
