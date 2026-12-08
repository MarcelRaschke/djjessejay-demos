#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""ai-music-lab CLI – intuitiv bedienbar.

Beispiele:
  python generate.py                          # interaktiv: fragt alles ab
  python generate.py -p "epischer Synthwave, 120 BPM"
  python generate.py --preset lofi -s 12      # Preset + eigene Laenge
  python generate.py --prompts-file prompts.txt   # Batch: eine Zeile = ein Prompt
  python generate.py --list-models            # verfuegbare Modelle
  python generate.py --list-presets           # verfuegbare Presets
"""
from __future__ import annotations

import argparse
import sys

from core import MODELS, PRESETS, auto_out_path, generate


def _ask(question: str, default: str) -> str:
    """Fragt mit Default; Enter uebernimmt den Default."""
    answer = input(f"{question} [{default}]: ").strip()
    return answer or default


def interactive() -> tuple[str, str, float, float]:
    print("== ai-music-lab (interaktiv) ==")
    print("Modelle:")
    for key, (hf, desc) in MODELS.items():
        print(f"  {key:8s} {hf}  ({desc})")
    model = _ask("Modell", "small")
    if model not in MODELS:
        sys.exit(f"unbekanntes Modell: {model!r} – siehe --list-models")

    print(f"Presets: {', '.join(PRESETS)}")
    preset = input("Preset waehlen (leer = eigener Prompt): ").strip()
    if preset and preset in PRESETS:
        prompt = PRESETS[preset]["prompt"]
        default_seconds = str(PRESETS[preset]["seconds"])
        print(f"Preset-Prompt: {prompt}")
    else:
        prompt = input("Prompt: ").strip()
        default_seconds = "8"
    if not prompt:
        sys.exit("kein Prompt eingegeben – Abbruch.")

    seconds = float(_ask("Sekunden", default_seconds))
    cfg = float(_ask("Guidance (cfg, hoeher = staerker am Prompt)", "3.0"))
    return prompt, model, seconds, cfg


def main() -> None:
    ap = argparse.ArgumentParser(
        description="Lokaler Text-zu-Musik-Generator (intuitive CLI). Ohne Argumente startet der interaktive Modus.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    ap.add_argument("-p", "--prompt", help="Text-Prompt, z. B. 'epischer Synthwave, 120 BPM'")
    ap.add_argument("-m", "--model", default="small", choices=list(MODELS), help="Modell (Default: small)")
    ap.add_argument("-s", "--seconds", type=float, default=None, help="Laenge in Sekunden")
    ap.add_argument("--cfg", type=float, default=3.0, help="Classifier-free guidance (Default: 3.0)")
    ap.add_argument("--preset", choices=list(PRESETS), help="Fertiger Prompt + Laenge, z. B. lofi")
    ap.add_argument("--seed", type=int, default=42, help="Zufalls-Seed (Default: 42)")
    ap.add_argument("-o", "--out", default=None, help="Ausgabedatei (Default: automatisch out/<slug>_<modell>_<sek>s_<ts>.wav)")
    ap.add_argument("--prompts-file", help="Batch-Modus: Datei mit einem Prompt pro Zeile (# = Kommentar)")
    ap.add_argument("-i", "--interactive", action="store_true", help="interaktiver Modus erzwingen")
    ap.add_argument("--list-models", action="store_true", help="Modelle anzeigen und beenden")
    ap.add_argument("--list-presets", action="store_true", help="Presets anzeigen und beenden")
    args = ap.parse_args()

    if args.list_models:
        for key, (hf, desc) in MODELS.items():
            print(f"{key:8s} {hf}  ({desc})")
        return
    if args.list_presets:
        for key, p in PRESETS.items():
            print(f"{key:10s} {p['seconds']:>3}s  {p['prompt']}")
        return

    results: list[dict] = []

    # Batch-Modus: eine Zeile pro Prompt
    if args.prompts_file:
        with open(args.prompts_file, encoding="utf-8") as fh:
            prompts = [ln.strip() for ln in fh if ln.strip() and not ln.startswith("#")]
        if not prompts:
            sys.exit(f"keine Prompts in {args.prompts_file} gefunden")
        print(f"Batch: {len(prompts)} Prompts aus {args.prompts_file}")
        for i, prompt in enumerate(prompts, 1):
            seconds = args.seconds or 8.0
            out = args.out if (args.out and len(prompts) == 1) else auto_out_path(prompt, args.model, seconds)
            results.append(generate(prompt, model=args.model, seconds=seconds, cfg=args.cfg, out=out, seed=args.seed + i))
    else:
        # Einzel-Modus: interaktiv, wenn gar keine Argumente oder -i
        if args.interactive or len(sys.argv) == 1:
            prompt, model, seconds, cfg = interactive()
            args.model, args.seconds, args.cfg = model, seconds, cfg
        else:
            prompt = args.prompt
            if not prompt and args.preset:
                prompt = PRESETS[args.preset]["prompt"]
                if args.seconds is None:
                    args.seconds = float(PRESETS[args.preset]["seconds"])
            if not prompt:
                ap.error("gib -p/--prompt, --preset oder --prompts-file an (oder starte ohne Argumente fuer interaktiv)")
        seconds = args.seconds if args.seconds is not None else 8.0
        out = args.out or auto_out_path(prompt, args.model, seconds)
        results.append(generate(prompt, model=args.model, seconds=seconds, cfg=args.cfg, out=out, seed=args.seed))

    print("\n== fertig ==")
    for r in results:
        print(f"  {r['out']}  ({r['sample_rate']} Hz, {r['seconds']}s, Modell {r['model']}, {r['device']})")
        print(f"    Prompt: {r['prompt']}")


if __name__ == "__main__":
    main()
