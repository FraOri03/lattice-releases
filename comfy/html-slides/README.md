# HTML Slides / Lightweight

The ComfyUI workflow behind **Optimize with Comfy** in Lattice Pitch (43.16,
#942). It runs on the
user's **own** ComfyUI, at the address in their profile (local or remote),
fetched by their browser and never by a Lattice server. It is not part of the
hosted image built from `../Dockerfile`, so nothing in `../pins.json`
describes it.

## Install

1. Copy `lattice_html_slides/` into `ComfyUI/custom_nodes/`. The dialog's
   **Download nodes** button gives the same folder as a ZIP.
2. Restart ComfyUI. Lattice checks for the five nodes before it sends anything.

Pictures need Pillow, which ComfyUI already installs. Video needs `ffmpeg` on
the `PATH` of the machine running ComfyUI: without it each video is kept as it
was, and the report says why.

## What travels

Lattice uploads a ZIP with `manifest.json` (`format: lattice-html-slides`,
`version: 1`, the profile and each asset's id, kind, MIME type and file) and
the deck's media under `assets/`. Scenes, text and custom code stay in the
browser. The first node deletes the upload once it has read it.

| Node | Stage | Does |
|---|---|---|
| 1 | Analyse HTML | opens the package (no paths outside it, at most 5,000 files and 4 GB) and lists what is there |
| 2 | Optimize media | pictures to WebP within the profile's longest edge (AVIF too on Smallest, when smaller); video to H.264 MP4 with `ffmpeg` |
| 3 | Minify & deduplicate | SVG and JSON lose comments and spacing; identical files become one |
| 4 | Verify slides | every changed picture opens; every listed asset has an answer |
| 5 | Rebuild HTML | writes `result.json` and the changed files to `output/lattice-slides/` |

A file that would not get smaller keeps its original bytes. Lattice then
rebuilds the copy, checks it against the original scene by scene and saves it
only when you choose to. The original is never changed.

Profiles: **Quality** 3,840 px / 92, **Balanced** 2,560 px / 84, **Smallest**
1,920 px / 70 (x264 CRF 20 / 24 / 28). The browser fallback uses the same
numbers (`src/lib/pitch/optimize.ts`).

Tests: `python -m unittest comfy/tests/test_html_slides.py`.
