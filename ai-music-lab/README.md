<!-- SPDX-License-Identifier: MIT -->
# ai-music-lab — lokaler Text-zu-Musik-Generator

Lokales Experimentieren mit offenen Text-zu-Musik-Modellen (MusicGen / Meta
AudioCraft). Keine Cloud, keine unofficial API-Wrapper, volle Datenkontrolle.

## Unterstützte Versionen (Stand Dez. 2026)

| Komponente | Version | Hinweis |
|---|---|---|
| Python | **3.11 – 3.14** (CI-Matrix inkl. **3.14**) | `pyproject.toml`: `requires-python = ">=3.11,<3.15"`; torch liefert cp314-Wheels ab 2.10. Python 3.15 erst, sobald PyTorch Wheels dafür baut |
| Node.js | **26 „Lithium" (LTS)** / `lts/*` | CI-Job prüft die statischen Demos auf Node 26; lokal hier mit Node getestet |
| PyTorch | >= 2.10 | ab 2.15 ist Python 3.11 Minimum |

CI: `.github/workflows/ai-music-lab-test.yml` testet die CLI (ohne ML-Stack, dank
Lazy-Imports) auf Python 3.11–3.14 und die Demos auf Node 26 / latest LTS.

## Intuitive Bedienung

```bash
bash setup.sh                 # einmalig: venv + Dependencies
source .venv/bin/activate
```

| Was du willst | Befehl |
|---|---|
| 🧭 Interaktiv (fragt alles ab) | `python generate.py` oder `make run` |
| ⚡ Schnell mit Preset | `python generate.py --preset lofi` oder `make demo` |
| ✍️ Eigener Prompt | `python generate.py -p "epischer Synthwave, 120 BPM" -s 12` |
| 📚 Batch (eine Zeile = ein Prompt) | `prompts.txt` editieren, dann `make batch` |
| 🌐 Web-UI (Browser) | `pip install -r requirements-ui.txt` → `python app.py` → http://127.0.0.1:7860 |
| ℹ️ Übersicht | `python generate.py --list-models` / `--list-presets` (`make list`) |

Ausgaben landen automatisch in `out/<slug>_<modell>_<sek>s_<zeitstempel>.wav`
(ueberschreibbar mit `-o meine_datei.wav`).

### Presets

| Preset | Prompt | Laenge |
|---|---|---|
| `synthwave` | epischer Synthwave, 120 BPM, Neon-Noir | 10 s |
| `lofi` | entspannter Lo-Fi Beat, Vinyl-Knistern, Regen | 12 s |
| `cinematic` | aufsteigender Orchester-Soundtrack, heroisch | 15 s |
| `techno` | harter Techno, 140 BPM, pumpende Kick | 10 s |
| `ambient` | ruhige Ambient-Pads | 20 s |
| `jazz` | melancholisches Jazz-Piano in regnerischer Bar | 12 s |

### Web-UI (optional)

`app.py` startet eine Gradio-Oberflaeche: Preset-Dropdown fuellt Prompt und
Laenge automatisch, Slider fuer Laenge/Guidance/Seed, Audio-Player fuer das
Ergebnis. Modell wird gecacht (nur erster Lauf laedt Gewichte).

## Code-Struktur

- `core.py` — gemeinsame Logik: `MODELS`, `PRESETS`, `generate()`, Auto-Dateinamen, Modell-Cache (wird von CLI und UI genutzt)
- `generate.py` — CLI: interaktiv / Flags / Batch (`--prompts-file`)
- `app.py` — optionale Gradio-Web-UI (braucht `requirements-ui.txt`)
- `Makefile` — Shortcuts: `make setup run demo batch ui list clean`
- `prompts.txt` — Beispiel-Batch mit Kommentaren
- `docs/` — Architektur-Vergleich, Lizenz-Matrix, Security-Checkliste
- `benchmark/` — Vergleichsplan lokaler Modelle (ACE-Step vs. YuE2 vs. MusicGen)

## Modelle & Hardware (Richtwerte)

| Modell | Checkpoint | VRAM (ca.) |
|---|---|---|
| `small` (Default) | `facebook/musicgen-small` | 4–6 GB |
| `medium` | `facebook/musicgen-medium` | 8–12 GB |
| `large` | `facebook/musicgen-large` | 16+ GB |
| `melody` | `facebook/musicgen-melody` | 8–12 GB |

CPU-Fallback moeglich, aber sehr langsam. Gewichte (1–6 GB) werden beim ersten
Lauf geladen und lokal gecacht.

## Troubleshooting

- **Python 3.12 / `av` baut fehl**: `setup.sh` installiert `audiocraft` mit `--no-deps`
  und alle echten Deps (inkl. `av>=14` als Wheel) aus `requirements.txt`.
- **CPU-only: `ImportError: xformers is not installed`**: wird automatisch gepatcht
  (`core.py::_patch_audiocraft_cpu`) – Torch-SDPA wird als Attention-Backend genutzt.
- **spacy-Modell fehlt**: `python -m spacy download en_core_web_sm`
- **Erster Lauf dauert**: Gewichte (~1–6 GB) werden einmalig von Hugging Face geladen und gecacht.

## Lizenz & FOSS

- **Code ist FOSS (MIT)**: `LICENSE` + `SPDX-License-Identifier: MIT` in jeder Datei; CI prueft das (`license`-Job).
- ⚠️ **Default-Engine (MusicGen) ist NICHT FOSS**: Gewichte CC-BY-NC 4.0 → Output nur nicht-kommerziell. Fuer FOSS-sauberen Output: `--models acestep` (Apache 2.0) oder `bark` (MIT).

## ⚠️ Lizenz-Hinweis (wichtig)

- MusicGen-**Gewichte** sind **CC-BY-NC 4.0** → Output nur **nicht-kommerziell**.
- Kommerziell uneingeschraenkt nutzbar: **ACE-Step 1.5** (Apache 2.0), **Bark** (MIT).
- **Stable Audio Open**: kommerziell bis 1 Mio. $ Jahresumsatz.
- Details: `docs/licenses.md` — immer die Lizenz des konkreten Checkpoints pruefen.

## Roadmap

Die Phasen-Planung (Benchmark H1–H4, ACE-Step-Engine, Lyrics-Pipeline mit lokalem MoE,
Post-Processing, Compliance/Release) liegt in [`docs/roadmap.md`](docs/roadmap.md).

## Erweiterungen (geplant)

- ACE-Step 1.5 / YuE2 ueber dasselbe CLI/UI anbinden (volle Songs mit Vocals)
- Lyrics-Pipeline: eigenes LLM erzeugt Lyrics + Struktur-Tags (`[Verse]`, `[Chorus]`)

## Verwandte Themen in diesem Repo

`beat-architekt/` und `ivdj-v3..v5` sind die Browser-Demos; dieses Verzeichnis ist
bewusst **kein** Pages-Eintrag (siehe `pages.yml`-Exclude).
