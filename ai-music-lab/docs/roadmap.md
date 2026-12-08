<!-- SPDX-License-Identifier: MIT -->
# Roadmap: ai-music-lab

Stand: 2026-12-08 · Default-Branch `3550e38` · Releases v1.0.0–v1.1.1 · Pages-Tag `pages-2026-12-08`

Arbeitsweise pro Phase: Branch `vibe/<slug>-499c5f` → PR → CI (`ai-music-lab-test.yml`: Python 3.11–3.14, Node 26/lts, DCO) → Squash-Merge auf Default-Branch → Tag/Release. Jede Phase hat Hypothesen + Akzeptanzkriterien (belegen/widerlegen, nicht Bauchgefühl).

## Ist-Zustand

- CLI (`generate.py`): interaktiv / `-p` / `--preset` / `--prompts-file` (Batch), Auto-Dateinamen, `--list-models/--list-presets`
- Web-UI (`app.py`, Gradio, `requirements-ui.txt`): Preset-Dropdown, Slider, Audio-Player
- `core.py`: MusicGen (small/medium/large/melody), CPU-Shim (xformers), soundfile-Save, Modell-Cache
- Setup robust auf Python 3.11–3.14 (torch≥2.10), `setup.sh` mit `--no-deps` audiocraft + expliziten Deps
- Doku: `architecture.md`, `licenses.md`, `security.md`; Benchmark-Plan: `benchmark/plan.md` (H1–H4 **noch nicht ausgeführt**)
- CI: `.github/workflows/ai-music-lab-test.yml` (Python-Matrix 3.11–3.14, Node 26/lts)
- Lokal verifiziert: `make demo` → WAV 32 kHz/8 s auf CPU; UI → HTTP 200 auf 127.0.0.1:7860
- **Nicht öffentlich**: `ai-music-lab/` ist vom Pages-Deploy ausgeschlossen

## Phasen

### Phase 0 — Benchmark ausführen (Hypothesen H1–H4 prüfen) · Priorität: **kritisch** · Status: Skript fertig
- `benchmark/run.py` (Prompts x Modelle x Seeds -> `results.csv` + WAVs) und `benchmark/prompts.txt` (p01–p10) sind fertig; lokal auf CPU mit musicgen-small validiert (2 Prompts, 1 Seed, WAV + CSV OK). **Offen: GPU-Lauf** mit allen Modellen — am einfachsten gemietete Cloud-GPU, siehe **[docs/cloud-gpu.md](cloud-gpu.md)** (RunPod/Spheron/Vast.ai, RTX 4090 ab ~$0.07–0.89/h, geschätzt < $2 gesamt) + `benchmark/cloud-setup.sh`.
- **Ziel**: ACE-Step 1.5 vs. YuE2-3B vs. MusicGen-medium messen (Plan in `benchmark/plan.md`)
- **Hypothesen** (aus plan.md): H1 ACE-Step <4 GB VRAM mit Vocals · H2 MusicGen beste Instrumental-Qualität/30 s-Limit · H3 YuE2 beste Songstruktur, ~24 GB, langsamstes · H4 nur ACE-Step (Apache 2.0) + Bark (MIT) kommerziell frei
- **Akzeptanz**: `benchmark/results.csv` + `report.md` mit MOS/ELO (n≥10, blind), Lyrics-Adhärenz, VRAM-Peak, Inferenzzeit, Lizenz-Score; H1–H4 jeweils belegt/widerlegt
- **Voraussetzung**: GPU (24 GB für YuE2) — lokal oder Cloud (z. B. Spheron); CPU-only nur für MusicGen-Small machbar
- **Risiko**: YuE2-Gewichte CC-BY-NC → Benchmark-Ergebnisse nicht kommerziell veröffentlichen

### Phase 1 — Zweite Engine: ACE-Step 1.5 (Songs mit Vocals) · Priorität: **wichtig**
- **Ziel**: `--engine acestep` in `core.py`/`generate.py`, Modell-Dropdown in `app.py`
- **Hypothese**: ACE-Step 1.5 (Apache 2.0) liefert auf <4 GB VRAM brauchbare Songs mit Vocals → belegbar via Phase-0-Benchmark + eigener Blindtest
- **Akzeptanz**: `python generate.py --engine acestep --prompt "..." --lyrics-file l.txt` erzeugt WAV; Lizenz-Check automatisiert (Apache 2.0 → kommerziell ok)
- **Risiko**: VRAM/Qualität auf kleiner Hardware; Lizenz pro Checkpoint prüfen

### Phase 2 — Lyrics-Pipeline mit lokalem MoE-LLM · Priorität: **wichtig**
- **Ziel**: Lyrics + Struktur-Tags (`[Verse]`, `[Chorus]`) lokal generieren und an Engine übergeben
- **Modell**: open MoE lokal, z. B. Qwen3-30B-A3B (30B total / 3B aktiv, Apache 2.0, ~22 GB Q4) — siehe Skill `moe` in djjessejay.ch (`.claude/skills/moe/SKILL.md`) für MoE-Auswahl/Routing
- **Hypothese**: MoE-Router (Top-k + Shared Experts) wählt pro Aufgabe den passenden Experten — analog Skill-Routing; lokal MoE spart Compute gegenüber Dense bei gleicher Qualität
- **Akzeptanz**: `generate.py --lyrics-auto "Stimmung: melancholisch, Genre: House"` → Lyrics-Datei + Song; VRAM < 24 GB
- **Risiko**: MoE braucht VRAM für ALLE Experten (total params), Compute nur für aktive — Hardware-Planung siehe `docs/roadmap.md` Phase 0

### Phase 3 — Post-Processing (Mastering-Light) · Priorität: **optional**
- ffmpeg: Normalisieren (Spotify −14 LUFS), Fades, optionale Stems (falls Engine liefert)
- Akzeptanz: `make master out/x.wav` → `out/x.master.wav` mit LUFS-Report

### Phase 4 — Compliance & Release-Automatisierung · Priorität: **wichtig**
- Lizenz-Check pro Checkpoint automatisieren (JSON-Mapping Modell→Lizenz, CI-Warnung bei CC-BY-NC in kommerziellem Kontext)
- C2PA/Provenance-Metadaten im Export; Doku zu EU AI Act Art. 50 (KI-Labeling) — siehe ivdj-Demos
- Release-Prozess dokumentieren: Tag pushen → Release im UI daraus (API-Token darf nicht)

### Phase 5 — Optional / Backlog
- Web-UI-Deploy (Hugging Face Spaces o. ä.) mit Queue
- Preset-Community (`presets/` als JSON, teilbar)
- Benchmark um Stable Audio Open 1.5 erweitern (47 s, 44,1 kHz, kommerziell <1 Mio. $)

## Risiken (übergreifend)

| Risiko | Auswirkung | Mitigation |
|---|---|---|
| Lizenzverstoß (CC-BY-NC Output kommerziell) | rechtlich heikel | `docs/licenses.md` + Phase-4-Check; nie unlizenzierte Checkpoints in Prod |
| VRAM unterschätzt (MoE = total params resident) | OOM | Phase 0 messen, Roadmap-Hinweis in README |
| Suno/Udio-Klagen-Umfeld (Major-Labels) | Plattform-Risiko bei gehosteten Diensten | lokal/open weights bevorzugen (ist der Plan) |
| CI-Drift (Actions deprecations, Node 20 EOL) | Deploy bricht | ai-music-lab-test.yml pinnt Python/Node; Pages-Workflow auf upload-artifact v4 |

## Nächste konkrete Schritte (Reihenfolge)

1. [ ] GPU bereitstellen und Phase 0 ausführen (`benchmark/plan.md`), Ergebnisse committen
2. [ ] Phase 1: ACE-Step-Engine (Branch `vibe/acestep-engine-499c5f`)
3. [ ] Phase 2: Lyrics-Pipeline (Branch `vibe/lyrics-moe-499c5f`)
4. [ ] Nach jedem Merge: Tag v1.2.0 / v1.3.0 … + Release im UI
