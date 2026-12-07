"""Kern-Logik von ai-music-lab (wird von generate.py und app.py verwendet).

Bewusst ohne schwere Imports auf Modulebene: torch/audiocraft werden erst
beim ersten Generieren geladen, damit --list-models/--list-presets auch ohne
installierte ML-Dependencies funktionieren.
"""
from __future__ import annotations

import pathlib
import re
import time

# name -> (HuggingFace-Checkpoint, Hinweis zu VRAM/Qualitaet)
MODELS: dict[str, tuple[str, str]] = {
    "small": ("facebook/musicgen-small", "schnell, ca. 4-6 GB VRAM"),
    "medium": ("facebook/musicgen-medium", "ca. 8-12 GB VRAM, gute Qualitaet"),
    "large": ("facebook/musicgen-large", "16+ GB VRAM, beste Qualitaet"),
    "melody": ("facebook/musicgen-melody", "Melodie-Conditioning, ca. 8-12 GB VRAM"),
}

# Preset -> (Prompt, empfohlene Laenge)
PRESETS: dict[str, dict[str, object]] = {
    "synthwave": {"prompt": "epischer Synthwave-Soundtrack, 120 BPM, Neon-Noir-Atmosphaere", "seconds": 10},
    "lofi": {"prompt": "entspannter Lo-Fi Hip-Hop Beat, warmes Vinyl-Knistern, Regen im Hintergrund", "seconds": 12},
    "cinematic": {"prompt": "cinematischer Orchester-Soundtrack, aufsteigend und heroisch, Streicher und Pauken", "seconds": 15},
    "techno": {"prompt": "harter Techno, 140 BPM, pumpende Kick, industrielle Halle", "seconds": 10},
    "ambient": {"prompt": "ruhige Ambient-Flaechen, pad-lastig, ideal zum Arbeiten oder Einschlafen", "seconds": 20},
    "jazz": {"prompt": "melancholisches Jazz-Piano in einer regnerischen Bar, Besen auf der Snare", "seconds": 12},
}

_MODEL_CACHE: dict[tuple[str, str], object] = {}


def slugify(text: str, max_len: int = 40) -> str:
    """Prompt -> dateitauglicher Slug."""
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:max_len].strip("-") or "song"


def auto_out_path(prompt: str, model: str, seconds: float) -> str:
    """Automatischer Ausgabepfad: out/<slug>_<modell>_<sek>s_<timestamp>.wav"""
    ts = time.strftime("%Y%m%d-%H%M%S")
    return f"out/{slugify(prompt)}_{model}_{int(seconds)}s_{ts}.wav"


def load_model(name: str, device: str | None = None):
    """Laedt (und cached) ein MusicGen-Modell."""
    import torch
    from audiocraft.models import MusicGen

    if device is None:
        device = "cuda" if torch.cuda.is_available() else "cpu"
    key = (name, device)
    if key not in _MODEL_CACHE:
        hf_name = MODELS[name][0]
        print(f"lade Modell {hf_name} auf {device} ... (erster Lauf dauert, Gewichte werden gecacht)")
        _MODEL_CACHE[key] = MusicGen.get_pretrained(hf_name, device=device)
    return _MODEL_CACHE[key], device


def generate(
    prompt: str,
    model: str = "small",
    seconds: float = 8.0,
    cfg: float = 3.0,
    out: str = "out/song.wav",
    seed: int = 42,
) -> dict:
    """Generiert einen Track und speichert ihn als WAV. Gibt Metadaten zurueck."""
    import torch
    import torchaudio

    if model not in MODELS:
        raise ValueError(f"unbekanntes Modell '{model}' – verfuegbar: {', '.join(MODELS)}")

    torch.manual_seed(seed)
    m, device = load_model(model)
    m.set_generation_params(
        duration=seconds, cfg_coef=cfg, temperature=1.0, top_k=250, top_p=0.0
    )
    print(f"generiere: {prompt!r} ({model}, {seconds}s, cfg={cfg}, seed={seed})")
    wav = m.generate([prompt])  # [1, channels, samples]

    out_path = pathlib.Path(out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    torchaudio.save(str(out_path), wav[0].cpu(), m.sample_rate)
    return {
        "out": str(out_path),
        "sample_rate": m.sample_rate,
        "seconds": seconds,
        "model": model,
        "device": device,
        "prompt": prompt,
        "seed": seed,
    }
