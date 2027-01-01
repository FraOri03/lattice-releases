# Hyphenation — dictionaries: licensing note (29.4)

*This is an engineering compliance note, not legal advice.*

Issue #177 asks for hyphenation by language. Italian, Spanish,
Portuguese and Turkish divide by rules written in `src/lib/creative/services/hyphenation.ts`. English, French, German
and Dutch need a dictionary of patterns, and those have authors and licences. 29.4 shipped none until that was settled.

## The decision

**Lattice ships five dictionaries**, each of which its authors let anyone redistribute, changed or not, as long as the
notice stays with it. The notice is the head of each file in `src/lib/creative/services/hyphenation-patterns/`, and the
file is what the browser fetches, so the notice travels with the copy.

| File | Language | Authors | Licence |
|---|---|---|---|
| `hyph-en-us.tex` | American English | 1990, 2004, 2005 Gerard D.C. Kuiken | copying and distribution, with or without modification, with the notice |
| `hyph-en-gb.tex` | British English | 1992, 1996, 2005, 2016 Dominik Wujastyk, Graham Toal | MIT |
| `hyph-fr.tex` | French | 1994–2002 Daniel Flipo, Bernard Gaulle, 2016 Arthur Reutenauer | MIT |
| `hyph-de-1996.tex` | German, reformed spelling | 2013–2024 Stephan Hennig, Werner Lemberg, Günter Milde, Sander van Geloven, Georg Pfeiffer, Gisbert W. Selke, Tobias Wendorf, Keno Wehr | MIT |
| `hyph-nl.tex` | Dutch | 1996 Piet Tutelaers | MIT |

## Where they come from

They are the patterns of [hyph-utf8](https://github.com/hyphenation/tex-hyphen), the collection TeX uses; authors and
licences were read from the heads of its own files on 2026-12-23. The patterns were read back from the npm package
`hyphen` 1.14.1 (ISC, © Yevhen Tiurin), which keeps them as a tree: the data was parsed, not run, and written again as
TeX patterns. Order and comments are not the originals', which the head of each file says. American English has the
4,938 patterns and 14 exceptions of the original; the other four were not compared with theirs pattern by pattern.

## What is not shipped

- **No other language's.** Several of the collection are under the LPPL or the GPL; each would need its own look.
- **No list of words** taken from a spelling dictionary.
- **What a project adds** from a file (`projectHyphenation`) stays in that project and is used before Lattice's own.
  Whether it may be used is between the person and its owner.
