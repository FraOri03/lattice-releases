# Lattice

One place for boards, documents, sheets, slides, code, drawings, pictures, pages and films. It works on your device, offline too.
**[lattice-apps.com](https://lattice-apps.com)** · version 0.47.13, alpha

| | |
| --- | --- |
| **Windows 11** | [Download the installer](https://lattice-apps.com/download/windows) |
| **macOS 14 and later** | [Download the disk image](https://lattice-apps.com/download/mac) |
| **A browser** | [Open it](https://lattice-apps.com), no account needed |

An installed Lattice finds its updates here, and checks that they are genuine before it installs them. All the versions are in the
[releases](https://github.com/FraOri03/lattice-releases/releases).

## What is in here

The code of the newest version: everything that runs on your computer, in the page and in the program.

| Folder | What it is |
| --- | --- |
| `src/components` | The screens |
| `src/lib/creative` | Trace (vectors), Forge (pictures), Folio (pages), Flux (films), and the core they share |
| `src/lib/pitch` | Presentations: the model, the player, the maps |
| `src/lib/studio3d`, `src/lib/product3d` | The 3D studio and the product mockups |
| `src/lib/crdt`, `src/lib/collab` | Working live with others |
| `src/desktop` | What only the program does |
| `desktop` | The program itself, in Rust with [Tauri](https://v2.tauri.app/), and its installers |
| `docs` | [What is built](docs/features.md), [what is missing](docs/limitations.md), and how the tools work inside |

The server of lattice-apps.com is not here: accounts, hosted AI and live collaboration need it. Without it Lattice is a whole workspace
for one person, which is also how it opens when you build it yourself.

## Building it

Node 22 or later.

```bash
npm ci
npm run dev            # the site, on this computer
npm run build          # the site, in dist
npm run desktop:build  # the program: it also needs Rust, and what Tauri asks for on your system
```

## How this repository is made

Lattice is written in another repository, which is private. At every version its open part is copied here whole, so a commit here is a
version, and the tests and the discussions stay there. [Issues](https://github.com/FraOri03/lattice-releases/issues) are welcome here.

## Licence

[AGPL-3.0](LICENSE). The licences of what it is built on are in `public/licenses`, in `docs/*-licensing.md` and inside the program
(Settings, Program).

---

# Lattice, in italiano

Un posto solo per board, documenti, fogli, presentazioni, codice, disegni, immagini, pagine e film. Funziona sul tuo dispositivo, anche
senza rete.

- **Windows 11**: [scarica l'installer](https://lattice-apps.com/download/windows)
- **macOS 14 o successivo**: [scarica l'immagine disco](https://lattice-apps.com/download/mac)
- **Nel browser**: [aprilo](https://lattice-apps.com/it/), senza account

Qui c'è il codice dell'ultima versione: tutto quello che gira sul tuo computer, nella pagina e nel programma. Il server di
lattice-apps.com non c'è: serve per gli account, l'AI ospitata e la collaborazione dal vivo. Senza, Lattice è uno spazio di lavoro
completo per una persona.
