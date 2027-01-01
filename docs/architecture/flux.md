# Flux — the video and motion environment

Phase 30 (milestone 20, epic
#209). Flux is built on the Creative Core
([creative-core.md](creative-core.md)), as [Trace](trace.md), [Forge](forge.md) and [Folio](folio.md) are. This
document says what is built, what was decided, and what is not done.

Code: `src/lib/creative/modes/flux/` (model, media, playback, render, audio, twins, output, making, agent, editor,
words) and `src/components/creative/flux/` (workbench, monitors, timeline, panels, bar). Its look follows the owner's
Figma frames.

Flux is registered with an engine and **released**: the owner offered it in production builds on 2026-12-25
(`released: true`), with its production gate met in six conditions
of seven.

## Where each subphase is

| Subphase | State | What there is, and what is missing |
|---|---|---|
| 30.1 Media and time | **functional** | Projects, sequences, sources and clips kept apart; rational frame rates; drop-frame and non-drop timecode; import with the properties read from the file; offline media and relinking. |
| 30.2 Playback | **functional** | Source and program monitors, exact seeking, playback timed by the sound, J K L up to 8×, loop, marked range, full to quarter quality, dropped frames counted and said, sound while the film is gone over by hand, waveform, vectorscope and histogram measured off the main thread. No full screen. |
| 30.3 Timeline | **functional** | Ruler, tracks to be put in order, zoom, scroll, a map of the whole film, tracks each as tall as one makes it, snapping, markers, comments, waveforms, pictures along the clips, keys shown under a clip. |
| 30.4 Tracks and clips | **functional** | Hide, mute, solo, lock and targets; linked picture and sound; blending; speed and reverse; sequences inside sequences; adjustment clips; parents; masks and mattes. |
| 30.5 Editing | **functional** | Insert, overwrite, fit to fill, lift, extract, split, trim, ripple, roll, slip, slide, close gap, each one step of undo. No dynamic trimming while it plays, no multicam. |
| 30.6 Movement | **functional** | Keys on every property, with curves drawn by hand, chosen by name or kept as one's own; a frame box on the monitor; ways bent by handles; ready-made moves; motion blur. No expressions, no tracking. |
| 30.7 Passages | **functional** | Entrances, exits and passages between two clips; crop, corner pin. **No stabilisation**: none is offered, and none is planned here. |
| 30.8 Effects and colour | **functional** | More than seventy effects of the picture on the graphics card, each with a strength; masks drawn point by point, moving by keys; primaries, log wheels, curves, hues, a qualifier and film; a library of over 160 looks, treatments, entrances, titles and sounds, below. No LUT files, no node graph, no tracked windows, no HDR. |
| 30.9 Sound | **functional** | Mixer with peak and RMS meters, and faders and pans that move by keys; sources with up to eight channels and more, brought to two or one of them picked; equaliser, compressor, gate, de-esser, reverb, delay, drive, noise taken out, crossfades, loudness by EBU R 128, beats, silences, spectrogram, voice-over; speed that changes along a clip. No plug-ins, no repair by painting on the spectrogram. |
| 30.10 Titles | **functional** | Text and shapes, set by the suite's text engine and in the project's type styles; letters that come in one by one; credits that roll or crawl; safe areas; captions with SRT in and out. No text along a path. |
| 30.11, 30.12 Trace, Forge, Folio | **functional** | Linked twins, below. A frame goes to Forge as an image, comes back retouched over that frame, or goes on a page of Folio; numbered pictures come in as one film; the project's swatches are on its colours, below. |
| 30.13 Making | **functional, not tried on the live service** | MiniMax, below. |
| 30.14 Reactivity | **functional** | Proxies made in the background, in the worker that converts uploads, frames hard to draw drawn ahead and kept, decoded frames shared, one queue of background work that waits while something plays, and a panel that says what all of it takes on the device and empties it. |
| 30.15 Export and agents | **functional** | A queue of films, each read back once written, below; agents over MCP, below. |
| 30.16 Release | **six of seven conditions** | The gate. The manual checklists have not been walked. The owner released it on 2026-12-25. |

## Twins: a drawing brought in to be animated

A Trace drawing, a Forge image or a Folio page is brought in without a file being written. The document is the
**mother**: Flux never writes to it. What is brought in is a **twin**, a copy whole and by itself, kept as a document of its
own (`services/documentCopies.ts`, `twins/twins.ts`).

- It is drawn by the environment that made its mother, through the suite's render contract, at the size it is seen
  at. A vector stays sharp when a clip grows.
- It remembers its mother. When she has changed it says so, and can be made again from her with every key and effect
  kept; or it follows by itself, when that is asked.
- Its layers can become clips, each to be moved on its own.
- An agent names the drawing; the copy is made by the first open editor, because the server cannot make one.

## The project's swatches

The palette Trace, Forge and Folio have (`services/projectPalette.ts`) is in Flux too, in the same panel, and every colour is
chosen in the suite's own picker. **A colour taken from a project swatch keeps its name beside it** (`model/swatches.ts`):
when the swatch is edited, here or in a drawing, the film shows the new one, exports and stills included. When the swatch is
deleted the colour stays. Choosing a colour by hand, a type style that says one or an agent's order lets go of the swatch.
A swatch of one document is a colour and no more, as elsewhere, and so is one put on a colour that moves by keys.

- What is on the server has no palette: an agent that reads a film reads the colour that was last written.
- An ink with no sRGB of its own is refused, and that is said: a film has no print profile to read it through.

## An agent at work

An AI client makes and changes films over MCP with the tools it has for decks: `content_guide`,
`content_create`, `content_edit`, `content_read`, `content_outline`, `content_check`. As HyperFrames does with HTML, a film is
written as a short list of clips with times, styles and moves (`agent/film.ts`, `api/_lib/fluxGuide.ts`). Unlike it, there
is nothing to render first: the list becomes ordinary clips and keys, which a person goes on editing.

- **It is saved before it is shown.** The browser works out an order from the film before and after
  (`agent/show.ts`), and plays it in at most ten seconds: cutting, titles, movement, look and sound each have a cursor, on the
  timeline and on the picture.
- Any key or click ends it. It does not start while somebody plays, drags or types, nor with reduced motion on.
- The strip has *Watch*, *Undo its work* and *Bring it back*. What people changed since stays. A version is kept from
  before each session.

## Making with MiniMax

The Generate panel makes a film from words, from a first or last frame, or a still. `src/lib/ai/minimax.ts` has the models
and the prices; the panel says the price and asks before anything is sent.

- **On the person's own key only** (Settings, AI). It travels with each request to `/api/ai/minimax`, is used for it and is
  not kept. The deployment has no MiniMax account.
- The project's AI policy and the person's role are asked, as for `text-to-image`.
- A film takes minutes: its task is kept on the device, and taken up again when the project is opened. MiniMax keeps a task for
  seven days.
- Only the models MiniMax publishes a price for are offered, so nothing is asked for without one.

## Export

A queue that writes while one goes on working: MP4 (H.264, HEVC, AV1), WebM, MOV, WebM with transparency, WAV, FLAC, M4A,
PNG frames and GIF. Presets for screens, vertical and square; the marked part only; captions drawn in or beside; loudness
brought to a target; how often there is a key frame. Straight to a file on the disk where the browser allows it, or in memory.

**A film is read back before it is called done** (`output/check.ts`): how long it is, its size, its rate, its sound, and whether
its first and last frames can be decoded. What is not as asked is said on the film in the queue, and so is every clip that
had to be left out or drawn without its effects.

**What pictures it can write is what the browser can encode.** Sound does not depend on it: where the browser has no AAC or no
FLAC, the app fetches an encoder of its own when a film is written (`output/encoders.ts`; [whose they are](../encoder-licensing.md)).
ProRes and DNxHR are not there.

| | What is written | How fast, once, on the development laptop |
|---|---|---|
| Films | H.264, HEVC and AV1 in MP4, H.264 in MOV, VP9 in WebM, to 3840 × 2160 | about three times the film's speed at 1080p, twice at 4K |
| With transparency | VP9 in WebM | one and a half times |
| Sound alone | WAV, FLAC, M4A | eighteen times (WAV) |
| Pictures | PNG frames, GIF | not measured |

The panel asks the browser before it offers a format, so what a computer cannot write is never begun. The films behind the numbers,
and how the picture compares with the monitor's, are in the
performance record.

## Working quickly

- **A proxy** is the same film smaller, frame for frame at the same moments. It takes the film's place on a monitor and nowhere else:
  an export asks for files, and is given the film's. It is made in `video.worker.ts`, beside the conversions of uploads and not in
  their queue; the page tells it when to go on, so it stops within twelve frames of a film being played. Without a worker it is made
  on the page.
- **Frames drawn ahead** (`playback/rendered.ts`). With nobody at the keys, what is hard to draw is drawn once and then plays
  as a picture does. A frame is kept under what is in it, so nothing has to be told that it is out of date, and an undo
  finds the first ones again. They are in memory and go with the page.
- **Background work is one queue** (`media/work.ts`): one thing at a time, none of it while something plays or a film is written.
- **When memory runs short** (`playback/relief.ts`) what was drawn ahead goes first, then pictures that can be read again.

## Comments, and the way to the other environments

- **A comment is said of a time**: a clip, a stretch or a moment. It is the app's own comment, with a timecode. When its
  clip goes it stays, detached, at the moment it was.
- **The project graph and Find Usages** know what a film places: its files, and the documents its twins came from.
- **A frame goes out with where it came from**: the film, the moment, the clips and their effects. Its colour is sRGB,
  as the monitor's and the export's; Forge and Folio are told so.
- **Folio to Flux** is a twin of a page. **Flux to Folio** is a still, not a film: a page does not move. A still is a picture of
  its moment and does not follow the film.
- **What a twin's mother exposes** (a colour, a text to be changed from outside) is not offered on a clip: take her layers
  apart, or change her and make the twin again.

## Decisions

- **Time is whole frames of the sequence, and rates are fractions.** A clip's start and duration are integers; 29.97 is
  30000/1001. Seconds exist only at the edges, where a file or a clock wants them, so nothing drifts over hours.
- **A clip's place in its source is finer than a frame.** `in` is counted in 1/`speed.den` of a frame, so a clip slowed
  to a third can be cut anywhere and its two halves show exactly what it showed whole.
- **A project names its films; it does not hold them.** A source is known by the SHA-256 of its bytes. The files stay on the
  device, once each, outside the document and outside the shared state. Elsewhere, or once deleted here, a source is
  *offline*: the cut stays whole, the monitor says what is missing, and *Relink* finds it again. A file that is not the
  same is accepted if it is long enough for what is used of it, and that is said.
- **One path draws a frame.** `model/evaluate.ts` turns a sequence and a frame into a list of layers; `render/compose.ts`
  draws the list. The monitors, *Save frame as PNG* and the export go through the same two functions.
  A test holds what is drawn at half and at quarter size to what is drawn whole.
- **Sound is the clock.** The picture due is asked of the audio context at every step; a picture not ready in time is
  dropped and counted, never shown late. When a third are lost, the picture is made smaller, and an arrow says so.
- **A trim is shown before it is made.** Whether dragged or typed, it is worked out by the operation that will write it.
  Escape leaves no trace; Apply writes one step.
- **A ripple moves every unlocked track.** A track with a clip in the time being closed cannot follow without losing
  something: it is held where it is, and named. If that would part a picture from its sound, the whole edit is refused.
- **Two edits at once are settled the same way everywhere.** Records merge one by one, so two people can put clips on the
  same frames. `model/settle.ts` makes one timeline of it with no agreement needed: the later clip stands on the earlier
  one; of two that start together, the second goes after the end of the track, whole.
- **Changing a sequence's rate keeps its moments.** Every edge goes to the nearest frame of the new rate. Changing its size
  scales every placement by the same amount.
- **What is shared is written a moment after.** Every edit is in the shared state within a tenth of a second, and before
  anything of somebody else's is taken in, a save, or a close. Working out which records changed goes through the whole
  film, so it is not done under the hand that is editing.
- **An undo puts overlaps right once, at its end.** Half-way through a step in several parts, clips may lie one on the other.
- **A radius and a stop are the suite's.** A blur of 20 is as soft as Forge's of 20, and a stop of exposure doubles the light
  and not the number (30.16; the presets were changed so that they look as they did, and films made before it are a little
  softer and exposed less). The effects themselves are Flux's: they run on the graphics card, where Forge's run on the processor.
  What the two share is the list of blend modes, names, units and arithmetic, held to each other by `crossMode.test.ts`.
- **Sound that stops, or a card that is lost, is said and taken up again.** When the audio device goes, the picture goes on by the
  clock and the sound is made anew at the next step; when the graphics card's context is lost, a clip is shown without its
  effects until it is back.
- **How one works is not in the project**: time format, snapping, targets, quality and zoom belong to the person.
- **Files are read with mediabunny** (MPL-2.0) over WebCodecs: it reads exact frames and packets, where a `<video>`
  element seeks to about the right place. What reads is fetched when there is a film, and what writes when one is
  exported: together they weigh more than the rest of Flux. What it cannot read goes to the converter the app already has
  (`lib/video/videoConversion.ts`).

## Where Flux differs from the suite

| What | The suite | Flux | Why |
|---|---|---|---|
| Place of a picture | an affine matrix | position, scale, rotation and anchor as numbers | each is keyed on its own; a matrix cannot be interpolated into a turn |
| Order | z-order by key | time by frame, layers by track; the order key of a clip is constant | two clips of one track are never one above the other |
| `I` | eyedropper | mark In | every editor of film has it, and Flux has no eyedropper. Said with `overrides` on the binding |
| Tools | rail on the left | bar under the timeline | the owner's frames |
| Bottom dock | under the canvas | from edge to edge | a timeline needs the width |

`Alt` and `Ctrl`/`⌘` both suspend snapping during a drag: the frames say the first, the suite uses the second. `Shift` drops
a clip as an insert. The frames give `N` to both Roll and Snap: Roll keeps it, Snap is `S`.

## The library of looks and presets

*Looks and presets* is a panel of the right dock, in every workspace that makes something. `model/library.ts` is the list:
a preset is effects with numbers, movements of them, ready-made moves or the way letters come in, and nothing else. Once on a
clip it is ordinary effects and keys, to be changed or taken away one by one. No new kind of object is saved.

- **A look is one at a time.** Looks, film stocks and monochromes are `grade` presets: their effects carry the name they
  came with (`Effect.look`), so another takes their place, one slider weakens them all, and one button hides them.
- **Corrections go before looks.** The grading panel edits the clip's own correction, never the look's, and puts it first:
  a look is made for a picture that is already right.
- **Lengths are said for 1920 by 1080** and made to the size of the film.
- **A thumbnail is the film.** `render/thumbs.ts` puts the preset on a copy of the clip and draws it with `evaluate` and
  `compose`, on the frame under the playhead. Only what is in sight is drawn, a few milliseconds at a time, and never while
  the film plays. One pointed at moves, unless less motion was asked for.
- **One's own** are kept on the device, not in the project. They hold effects and their numbers, not keys.
- **An agent has the same list**: the field `preset` of a clip, and the topic `presets` of the guide.

## What it does not do, said plainly

- **Media does not travel.** Another device, or another person, has the cut and not the films, until they relink them.
- **A clip played backwards is silent**, and one at another speed changes pitch.
- **Proxies and frames drawn ahead stay on the device** they were made on, and are made again elsewhere.
- **No multicam, no dynamic trimming, no tracking, no stabilisation, no text along a path.**
- **Everything is Rec. 709.** An HDR source is recognised and named, not tone-mapped.
- **What a browser can decode varies.** Without WebCodecs the monitors say that they cannot play films.
- **Without WebGL a clip is shown without its effects**, and that is said.

## How it was checked

- **Cutting and playing.** A film whose frames carry their own number was imported and cut in a development build: 36 seeks,
  20 of them random, each showed the frame asked for; in six seconds of playback at 25 fps no frame was missing and none
  was late, at half and at full quality (1280 × 720, one laptop, pane in the background).
- **Export.** Eight seconds of 1920 × 1080 with a gradient, titles, a moving shape and a Trace twin were written as H.264 in
  about three seconds on that laptop, and pixels read back from the file were the colours of the film.
- **Drawing.** A sequence of five clips with a glow, a blur and a twin takes 4 ms of the page's time a frame, 5 at most, at
  1920 × 1080 on that laptop and at the pace of playing; 25 fps leaves 40.
- **A long film.** 4,500 clips, fifty minutes, in a development build: a trim that ripples is done in about 40 ms with every
  panel drawn again, and shown under the pointer in 11; the timeline is drawn in 3 ms with all of the film in it; six
  seconds of it played with no frame lost (driven by a timer: the pane was in the background).
- **Sound.** Each effect, the sides, the limiter and the mixdown were run through the browser's own audio and measured, and the
  meters read while a tone played. This found that nothing had been playing at all: a node was built with an option
  browsers refuse, which no test without a real audio context could see.
- **Effects.** Each video effect was compiled and run on the graphics card. The corrections that begin at nothing left the
  picture as it was, and the others changed it.
- **The library.** Every preset with a picture was drawn on the same scene and looked at; those that were too strong or did not read were changed.
- **A twin.** Two shapes drawn in Trace were asked for as an agent would, copied, fitted and animated.
- **The timeline against the project (30.16).** With two films, a sound and a title on it: pictures along the clips, the map, what is
  drawn ahead, a comment on the ruler and a track moved were looked at in a development build. The first pass found that the
  half of 30.3 that shows them had never been connected; `connected.test.ts` now refuses a thing that only a test uses.
- **The box round a clip (30.16).** In a monitor wider than the film it was drawn beside what it was about. It is placed on the film now,
  and so are the agents' pointers.
- **The same picture everywhere (30.16).** The monitor and the still are the same, pixel for pixel, at six moments of a film with
  effects, a mask and a title; a blur is Forge's to 2 % of the scale at a radius of 60, and an exposure is the formula to
  half a level.
- **To and from the others (30.16).** A frame was opened in Forge and stood over its own frame in the film as a linked copy; one was put on a
  page of Folio; 29 numbered pictures with one missing came in as a film of 30 frames.
- **An agent.** The server's part and the browser's are tested. The show was watched with the server's writes made by hand in
  one browser, *Undo* and *Bring it back* included.

**Not checked:** MiniMax with a real key; an MCP client against the live backend; two accounts on one film;
films from a camera, 4K among them (one written here was read, proxied and written); sound by ear, and the microphone; looks on real footage and a calibrated screen; a phone; a screen reader.
