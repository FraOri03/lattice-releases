<p align="center">
  <a href="https://lattice-apps.com"><img src="public/portal/en/social.png" alt="Lattice: from moodboard to handoff, in one project. Open source creative workspace." width="100%"></a>
</p>

# Lattice

**From moodboard to handoff, in one project.** Boards, documents, sheets, decks, code, drawings, pictures, pages and films live together and point
at each other. Lattice is free, open source, and works on your device, offline too.

Version 0.47.14, alpha · [lattice-apps.com](https://lattice-apps.com) · [In italiano](#lattice-in-italiano)

| | |
| --- | --- |
| **Windows 11** | [Download the installer](https://lattice-apps.com/download/windows) |
| **macOS 14 and later** | [Download the disk image](https://lattice-apps.com/download/mac), for Apple's chips and Intel's |
| **A browser** | [Open it](https://lattice-apps.com), no account needed |

The installers are not signed yet, so the first time your system stops them. On Windows choose *More info*, then *Run anyway*. On macOS allow Lattice in
System Settings, Privacy & Security. Neither asks for an administrator. From then on Lattice finds its updates here, checks that they are genuine, and
installs them when you close it. Settings, Program has it ask first. Every version is in the [releases](https://github.com/FraOri03/lattice-releases/releases).

## Eleven tools

<table>
  <tr>
    <td width="50%"><img src="public/portal/en/board.webp" alt="A board with posters, a brief, a sponsor deck and a budget laid out as cards"></td>
    <td width="50%"><img src="public/portal/en/graph.webp" alt="The graph of a project in 3D, its items drawn as connected cells"></td>
  </tr>
  <tr>
    <td><b>Board</b> · an infinite canvas for references, drafts and files. A card is the real thing, never an old copy</td>
    <td><b>Graph</b> · every item of a project and every link between them, as a flat map or in 3D</td>
  </tr>
  <tr>
    <td><img src="public/portal/en/trace.webp" alt="Trace with a mountain illustration selected on an artboard"></td>
    <td><img src="public/portal/en/forge.webp" alt="Forge with a festival poster made of four layers"></td>
  </tr>
  <tr>
    <td><b>Trace</b> · vectors. Pen, booleans, gradients, masks, symbols, artboards. Opens SVG and PDF</td>
    <td><b>Forge</b> · pictures. Layers, masks, brushes, retouching, a photo studio, a 3D studio, product mockups. Opens PSD</td>
  </tr>
  <tr>
    <td><img src="public/portal/en/folio.webp" alt="Folio with a magazine spread, columns of threaded text and two images"></td>
    <td><img src="public/portal/en/flux.webp" alt="Flux with a festival teaser on its timeline"></td>
  </tr>
  <tr>
    <td><b>Folio</b> · pages. Spreads, masters, threaded text, styles, tables, footnotes. Out as PDF, or PDF/X for print</td>
    <td><b>Flux</b> · films. Cutting on tracks, keyframes, transitions, effects, titles, captions, sound. Out as MP4 or WebM</td>
  </tr>
  <tr>
    <td><img src="public/portal/en/present.webp" alt="Pitch with a four-slide sponsor deck and its speaker notes"></td>
    <td><img src="public/portal/en/doc.webp" alt="A creative brief with headings, a checklist and links"></td>
  </tr>
  <tr>
    <td><b>Pitch</b> · slides that move, with charts, notes and a presenter view. Out as HTML, PDF or PPTX</td>
    <td><b>Doc</b> · headings, lists, tables, images, and links from inside a sentence</td>
  </tr>
  <tr>
    <td><img src="public/portal/en/sheet.webp" alt="A production budget with quantities, prices and a total"></td>
    <td><img src="public/portal/en/code.webp" alt="A TypeScript countdown in the code editor"></td>
  </tr>
  <tr>
    <td><b>Calc</b> · a formula grid, with references, ranges and 52 functions</td>
    <td><b>Code</b> · the editor from VS Code, with two-way GitHub sync for text files</td>
  </tr>
</table>

The eleventh is the **AI**, which makes and retouches pictures and works on text from where you are. It needs an engine: a ComfyUI on your computer, or a
key of yours for Google, OpenAI, Anthropic, Qwen or RunPod.

The screenshots are of Lattice, with an invented demo project.

## Your work stays yours

- **It is on your device**, in the browser's storage or in the program's own. Nothing has to reach a server to be opened or saved.
- **It can be encrypted there.** You turn that on in Settings, Security. Keep the recovery code: nobody else has one.
- **A project can be a file.** An `.ocs` holds all of a project, drawings, pictures and films included. The program saves it where you like and opens it with a
  double click; the browser downloads it. It leaves out comments and versions, and it is not encrypted, even when the rest is.
- **Each tool exports** to [formats](docs/file-formats.md) others read.
- **No analytics, no advertising.** [Privacy](docs/privacy.md) says what leaves the device, and when.
- **Google Drive is a choice.** Lattice sees only the files it made itself, in a folder you can open.

## What it does not do yet

It is an alpha: keep a copy of what matters. There is no version for a phone. Trace, Forge, Folio and Flux have not been tried with a screen reader, and
Folio's print files not yet with a printer. The program and the browser do not see each other's work by themselves: an `.ocs` file carries it. Live editing, calls and hosted AI need an
account.

The whole list is in [limitations](docs/limitations.md), and what is built in [features](docs/features.md).

## The code

Here is the code of the newest version: everything that runs on your computer, in the page and in the program.

| Folder | What it is |
| --- | --- |
| `src/components` | The screens |
| `src/lib/creative` | Trace, Forge, Folio, Flux, and the [core they share](docs/architecture/creative-core.md) |
| `src/lib/pitch` | Presentations: the model, the player, the maps |
| `src/lib/studio3d`, `src/lib/product3d` | The 3D studio and the product mockups |
| `src/lib/crdt`, `src/lib/collab` | Working live with others |
| `src/desktop` | What only the program does |
| `desktop` | The program itself, in Rust with [Tauri](https://v2.tauri.app/), and its installers |
| `docs` | What is built, what is missing, and how the tools work inside |

The server of lattice-apps.com is not here: accounts, hosted AI and live collaboration need it. Without it Lattice is a whole workspace for one person,
which is also how it opens when you build it yourself.

### Building it

Node 22 or later.

```bash
npm ci
npm run dev            # the site, on this computer
npm run build          # the site, in dist
npm run desktop:build  # the program: it also needs Rust, and what Tauri asks for on your system
```

### How this repository is made

Lattice is written in another repository, which is private. At every release its open part is copied here whole, so a commit here is a version, and the
tests and the discussions stay there. A version is named after the task it ships, so a later one can have a lower number: the newest is the one marked
*Latest*.

## Licence

[AGPL-3.0](LICENSE): whoever changes Lattice and offers it to others, over a network included, publishes their changes under the same terms. The licences of
what it is built on are in `public/licenses`, in `docs/*-licensing.md` and inside the program (Settings, Program).

---

# Lattice, in italiano

**Dal moodboard alla consegna, in un solo progetto.** Board, documenti, fogli, presentazioni, codice, disegni, immagini, pagine e film stanno insieme e si
richiamano a vicenda. Lattice è gratis, open source, e funziona sul tuo dispositivo, anche senza rete.

- **Windows 11**: [scarica l'installer](https://lattice-apps.com/download/windows)
- **macOS 14 o successivo**: [scarica l'immagine disco](https://lattice-apps.com/download/mac), per i chip Apple e Intel
- **Nel browser**: [aprilo](https://lattice-apps.com/it/), senza account

Gli installer non sono ancora firmati, quindi la prima volta il sistema li ferma. Su Windows scegli *Ulteriori informazioni*, poi *Esegui comunque*. Su macOS
consenti Lattice in Impostazioni di Sistema, Privacy e sicurezza. Nessuno dei due chiede un amministratore. Poi Lattice trova qui i suoi aggiornamenti,
controlla che siano autentici e chiede prima di installarli.

**Undici strumenti:** Board, Graph (la mappa del progetto), Doc, Calc (i fogli), Pitch (le presentazioni), Code, Trace (i vettori), Forge (le immagini, lo
studio fotografico e il 3D), Folio (l'impaginazione), Flux (il video) e l'AI, che usa un ComfyUI sul tuo computer o una tua chiave.

**Il lavoro resta tuo.** Sta sul tuo dispositivo, e puoi cifrarlo dalle Impostazioni, in Sicurezza. Niente statistiche d'uso, niente pubblicità. Google Drive è
una scelta. Un progetto può anche essere un file, `.ocs`: lo salvi dove vuoi, lo riapri con un doppio clic, lo dai a qualcuno. Il file non è cifrato.

**È un'alpha:** tieni una copia di quello che conta. Non c'è una versione per telefono, e programma e browser da soli non vedono l'uno il lavoro dell'altro.
L'elenco completo di quello che manca è in [limitations](docs/limitations.md), in inglese.

Qui c'è il codice dell'ultima versione: tutto quello che gira sul tuo computer, nella pagina e nel programma. Il server di lattice-apps.com non c'è: serve per
gli account, l'AI ospitata e la collaborazione dal vivo. Senza, Lattice è uno spazio di lavoro completo per una persona.
