<!-- SPDX-License-Identifier: MIT -->
# DJ Jesse Jay Demos

Browser demos, published via GitHub Pages:

- `beat-architekt/` — Beat Architekt (Phases 1–34)
- `ivdj-v3/`, `ivdj-v4/`, `ivdj-v5/` — iVDJ versions
- `ivdj-v6/` — iVDJ v6 (Release 1.0, Phasen 46–56, eingefroren)
- `ivdj-v7/` — iVDJ v7+ — Blue Dimension Studio (aktive Version, Phasen 57+)
- `xdj-hardware/` — XDJ/DJM hardware mapping and live MIDI monitor

## Pages-Routen

`pages.yml` deployt alle Demo-Verzeichnisse mit `index.html`; die Landing-Page
(https://marcelraschke.github.io/djjessejay-demos/) wird im Workflow automatisch aus
den Verzeichnissen generiert. Jede Demo hat damit eine eigene Route nach dem Muster
`https://marcelraschke.github.io/djjessejay-demos/<verzeichnis>/` — z. B.
`/ivdj-v7/` für iVDJ v7. Diese Liste hier im README ist die kuratierte Übersicht;
einzige Wahrheit für das Routing sind die Verzeichnisse mit `index.html` im
Default-Branch.

## Branch-Schema

Default-Branch: `main`. Feature-Branches nach dem Schema `<typ>/<kurzbeschreibung>`:

- `feat/…` — neue Funktionen und Phasen-Arbeit
- `fix/…` — Fehlerbehebungen
- `chore/…` — CI, Workflows, Doku, Aufräumarbeiten

Alte Präfixe (`vibe/`, `dot/`, `setup/`, `imgbot`) sind ausgedient; gemergte
Branches werden nach dem Merge gelöscht.

Pages source: GitHub Actions (`.github/workflows/pages.yml`).

Not published to Pages (excluded in the workflow):

- `ai-music-lab/` — local text-to-music experiments (Python, MusicGen + open models), docs and benchmark plan

## License

- **Code** (HTML/JS/CSS/Python/YAML/Markdown): **MIT** — siehe `LICENSE` im Repo-Root, SPDX-Header in jeder Datei.
- **Demo-Bilder/Artwork** in `*/assets/`: © 2026 Marcel Raschke, **all rights reserved** (nicht MIT) — siehe `.reuse/dep5`.
- **`ai-music-lab/`** ist als eigenstaendiges Subprojekt ebenfalls MIT (`ai-music-lab/LICENSE`); Default-Engine MusicGen bleibt CC-BY-NC — Details in `ai-music-lab/docs/licenses.md`.
