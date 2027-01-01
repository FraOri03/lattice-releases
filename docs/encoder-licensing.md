# The encoders of sound: licensing note (30.15)

*This is an engineering compliance note, not legal advice.*

Browsers do not all write the same sound. Chromium has no FLAC encoder, and its AAC is the system's: on Windows it goes
up to 192 kb/s (asked on 2026-12-24, Chromium 156), and on Linux there is none. #203 asks for both, so Lattice serves its own.

| | What it is | Whose | Licence |
|---|---|---|---|
| `@mediabunny/aac-encoder` 1.66.8 | a bridge, and FFmpeg's AAC encoder in WebAssembly | Vanilagy and contributors; FFmpeg | MPL-2.0; LGPL-2.1-or-later |
| `@mediabunny/flac-encoder` 1.66.8 | a bridge, and libFLAC in WebAssembly | Vanilagy and contributors; Xiph.Org | MPL-2.0; BSD |

Both are as published. The FFmpeg in the first is built with everything off but that encoder: no `--enable-gpl`, no
`--enable-nonfree`. That is what makes it different from the app's other FFmpeg, `@ffmpeg/core`, which has x264 in it, is under
the GPL and is fetched from a CDN so as not to be distributed here (integrations.md).

## What serving them asks, and where it is done

- **The licences, and a notice that they are used**: `public/licenses/`, served at `/licenses/README.txt`.
- **The source of FFmpeg as it was built, and how to build it again**: the notice names the commit and the package whose
  README has every command. The LGPL also asks that one can put a changed copy in its place: Lattice is
  published whole under the AGPL, and the encoder is a dependency of its own.
- **When the packages are updated**, the versions and the two commits in that notice change with them: they are under
  "Provenance" in each package's README.

## Patents

AAC-LC is what is written. Licences of the code do not speak of patents; whoever offers Lattice as a product should ask
someone who does. Where the browser has an encoder of its own for what is asked, that one is used and this one is never fetched.

## Checked

On 2026-12-24, in a production bundle served with `vercel.json`'s headers: AAC at 320 kb/s and FLAC by these encoders, both
decoded again, with nothing refused by the content policy (`'wasm-unsafe-eval'`, `worker-src blob:`).
