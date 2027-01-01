import js from 'maplibre-gl/dist/maplibre-gl.js?raw'
import css from 'maplibre-gl/dist/maplibre-gl.css?raw'
import license from 'maplibre-gl/LICENSE.txt?raw'

/**
 * MapLibre GL JS as one script, for the map studio and for an exported deck
 * with a world map (#965). Both need the same text: the editor runs it from a
 * blob, and an export writes it into the page, so the deck plays offline of
 * Lattice. It loads only when a world map is opened or exported.
 *
 * The engine comes from the `maplibre-gl` package, pinned to an exact
 * version, rather than a copy under `src/`: the lockfile records its
 * integrity, Dependabot sees its advisories, and an update is a one-line
 * change. The BSD licence travels with the code, as the licence requires.
 */
/** MapLibre's own stylesheet, for a player inside a shadow root, which the page's `<head>` does not reach. */
export const engineCss = css

export const engine =
  '/*\n' +
  license +
  '\n*/\n' +
  js +
  '\n;{const style=document.createElement("style");style.textContent=' +
  JSON.stringify(css) +
  ';document.head.append(style)};\n'
