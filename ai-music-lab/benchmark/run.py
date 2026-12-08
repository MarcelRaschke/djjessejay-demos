#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Benchmark-Runner: Prompts x Modelle x Seeds -> results.csv + WAVs.

Beispiele:
  # Schnelltest lokal (CPU ok, klein halten):
  python benchmark/run.py --models musicgen-small --seconds 4 --seeds 42 --limit 2

  # Voller Benchmark auf GPU-Maschine (24 GB+ fuer yue2):
  python benchmark/run.py --models musicgen-small,musicgen-medium,acestep,yue2 \
      --seconds 8 --seeds 42,43 --out benchmark/results.csv

  # Nur Plan anzeigen, nichts generieren:
  python benchmark/run.py --dry-run

Voraussetzungen je Modell: musicgen* -> ai-music-lab setup (torch/audiocraft);
acestep -> pip install git+https://github.com/ACE-Editor/ACE-Step.git ; yue2 -> HF-Checkpoint.
Ohne GPU laufen nur die musicgen-small/medium-Varianten sinnvoll.
"""
from __future__ import annotations

import argparse
import csv
import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))  # ai-music-lab/ fuer core.py

# Lizenz-Score: 0 = non-commercial (CC-BY-NC etc.), 1 = eingeschraenkt, 2 = frei
LICENSE_SCORE = {
    "musicgen-small": 0, "musicgen-medium": 0, "musicgen-large": 0, "musicgen-melody": 0,  # Gewichte CC-BY-NC
    "acestep": 2,      # Apache 2.0
    "yue2": 0,         # Gewichte CC-BY-NC + Creator-Permission
    "stable-audio-open": 1,  # kommerziell bis 1 Mio. $ Umsatz
    "bark": 2,         # MIT
}

DEFAULT_PROMPTS_FILE = HERE / "prompts.txt"
CSV_FIELDS = [
    "modell", "prompt_id", "seed", "prompt", "out", "device", "vram_gb",
    "inferenz_s", "sekunden", "laenge_s", "lizenz_score", "lizenz", "status", "fehler",
]


def load_prompts(path: pathlib.Path, limit: int | None) -> list[tuple[str, str]]:
    lines = [ln.strip() for ln in path.read_text(encoding="utf-8").splitlines()]
    real = [ln for ln in lines if ln and not ln.startswith("#")]
    prompts = [(f"p{i + 1:02d}", ln) for i, ln in enumerate(real)]
    return prompts[:limit] if limit else prompts


def measure_vram_gb() -> float:
    try:
        import torch
        if torch.cuda.is_available():
            return round(torch.cuda.max_memory_allocated() / 1e9, 2)
    except Exception:
        pass
    return 0.0


def device_name() -> str:
    try:
        import torch
        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "unknown"


def run_musicgen(model: str, prompt: str, seconds: float, seed: int, out: pathlib.Path):
    from core import generate  # lazy: braucht torch/audiocraft
    r = generate(prompt, model=model.replace("musicgen-", ""), seconds=seconds,
                 cfg=3.0, out=str(out), seed=seed)
    return r["seconds"], None


def run_acestep(prompt: str, seconds: float, seed: int, out: pathlib.Path):
    try:
        import torch  # noqa: F401
        from acestep.pipeline import ACEStepPipeline  # type: ignore
    except ImportError as e:
        return None, f"acestep fehlt oder kein GPU: {e}"
    pipe = ACEStepPipeline(checkpoint_path="ACE-Editor/ACE-Step-1.5-3B", dtype="bfloat16")
    audio = pipe(prompt=prompt, seconds=seconds, seed=seed).audios[0]
    import soundfile as sf
    sf.write(str(out), audio, pipe.sample_rate)
    return float(seconds), None


def run_yue2(prompt: str, seconds: float, seed: int, out: pathlib.Path):
    return None, "yue2: HF-Checkpoint + ~24 GB VRAM noetig (siehe docs/roadmap.md Phase 0) – noch nicht verdrahtet"


ENGINES = {"musicgen": run_musicgen, "acestep": run_acestep, "yue2": run_yue2}


def main() -> None:
    ap = argparse.ArgumentParser(description="Benchmark: Prompts x Modelle x Seeds -> CSV")
    ap.add_argument("--models", default="musicgen-small",
                    help="kommagetrennt: musicgen-small,musicgen-medium,musicgen-large,acestep,yue2,stable-audio-open")
    ap.add_argument("--prompts-file", default=str(DEFAULT_PROMPTS_FILE))
    ap.add_argument("--seeds", default="42", help="kommagetrennt, z. B. 42,43")
    ap.add_argument("--seconds", type=float, default=8.0)
    ap.add_argument("--limit", type=int, default=None, help="nur die ersten N Prompts")
    ap.add_argument("--out", default=str(HERE / "results.csv"))
    ap.add_argument("--outdir", default=str(HERE / "out"))
    ap.add_argument("--dry-run", action="store_true", help="nur Kombinationen anzeigen")
    args = ap.parse_args()

    prompts = load_prompts(pathlib.Path(args.prompts_file), args.limit)
    seeds = [int(s) for s in args.seeds.split(",") if s.strip()]
    models = [m.strip() for m in args.models.split(",") if m.strip()]
    combos = [(m, pid, prompt, seed) for m in models for pid, prompt in prompts for seed in seeds]

    print(f"device={device_name()} | Modelle={models} | Prompts={len(prompts)} | Seeds={seeds} | Combos={len(combos)}")
    if args.dry_run:
        for c in combos:
            print("  ", c)
        return

    outdir = pathlib.Path(args.outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    out_csv = pathlib.Path(args.out)
    out_csv.parent.mkdir(parents=True, exist_ok=True)

    with open(out_csv, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=CSV_FIELDS)
        w.writeheader()
        for model, pid, prompt, seed in combos:
            engine = ENGINES.get("musicgen" if model.startswith("musicgen") else model)
            if engine is None:
                w.writerow({"modell": model, "prompt_id": pid, "seed": seed, "prompt": prompt,
                            "status": "SKIP", "fehler": "unbekanntes Modell", "lizenz_score": LICENSE_SCORE.get(model, ""),
                            "lizenz": "?"})
                print(f"SKIP {model} {pid} seed={seed}: unbekannt")
                continue
            out = outdir / f"{model}_{pid}_s{seed}.wav"
            t0 = time.perf_counter()
            try:
                laenge, err = engine(model if model.startswith("musicgen") else model, prompt, args.seconds, seed, out)
                dt = round(time.perf_counter() - t0, 2)
                row = {"modell": model, "prompt_id": pid, "seed": seed, "prompt": prompt, "out": str(out),
                       "device": device_name(), "vram_gb": measure_vram_gb(), "inferenz_s": dt,
                       "sekunden": args.seconds, "laenge_s": laenge or "", "lizenz_score": LICENSE_SCORE.get(model, ""),
                       "lizenz": {0: "CC-BY-NC/non-commercial", 1: "eingeschraenkt", 2: "frei (Apache/MIT)"}.get(LICENSE_SCORE.get(model, -1), "?"),
                       "status": "OK" if err is None else "ERROR", "fehler": err or ""}
            except Exception as e:
                row = {"modell": model, "prompt_id": pid, "seed": seed, "prompt": prompt, "out": str(out),
                       "device": device_name(), "vram_gb": measure_vram_gb(), "inferenz_s": round(time.perf_counter() - t0, 2),
                       "sekunden": args.seconds, "laenge_s": "", "lizenz_score": LICENSE_SCORE.get(model, ""),
                       "lizenz": "", "status": "ERROR", "fehler": f"{type(e).__name__}: {e}"}
            w.writerow(row)
            fh.flush()
            print(f"{'OK ' if row['status']=='OK' else 'ERR'} {model} {pid} seed={seed} {row['inferenz_s']}s vram={row['vram_gb']}GB {row['fehler']}")

    print(f"\nfertig: {out_csv} ({len(combos)} Kombinationen), WAVs in {outdir}/")
    print("naechster Schritt: Blindtest (n>=10) -> MOS/ELO -> report.md mit H1-H4 belegt/widerlegt")


if __name__ == "__main__":
    main()
