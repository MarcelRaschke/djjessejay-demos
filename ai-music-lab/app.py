#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Optionale Web-UI fuer ai-music-lab.

Start:  python app.py     ->  http://127.0.0.1:7860

Gradio ist eine optionale Zusatz-Dependency (requirements-ui.txt), damit die
CLI allein schlank bleibt.
"""
from __future__ import annotations

import sys

try:
    import gradio as gr
except ImportError:
    sys.exit("Gradio fehlt. Bitte zuerst: pip install -r requirements-ui.txt")

from core import MODELS, PRESETS, auto_out_path, generate


def on_preset(preset: str):
    """Preset waehlen fuellt Prompt und Laenge automatisch aus."""
    if preset in PRESETS:
        return PRESETS[preset]["prompt"], float(PRESETS[preset]["seconds"])
    return "", 8.0


def run(prompt: str, preset: str, model: str, seconds: float, cfg: float, seed: int):
    if preset in PRESETS:
        prompt = PRESETS[preset]["prompt"]
    if not prompt.strip():
        return None, "Bitte Prompt eingeben oder ein Preset waehlen."
    out = auto_out_path(prompt, model, seconds)
    try:
        r = generate(prompt, model=model, seconds=seconds, cfg=cfg, out=out, seed=int(seed))
    except Exception as exc:  # UI-freundlich statt Traceback
        return None, f"Fehler: {exc}"
    return r["out"], f"OK: {r['out']} ({r['sample_rate']} Hz, {r['seconds']}s, {r['device']})"


with gr.Blocks(title="ai-music-lab") as demo:
    gr.Markdown(
        "# 🎛️ ai-music-lab\n"
        "Lokaler Text-zu-Musik-Generator (MusicGen). Alles laeuft lokal – keine Cloud.\n"
        "⚠️ MusicGen-Gewichte sind CC-BY-NC 4.0: Output nur nicht-kommerziell (siehe docs/licenses.md)."
    )
    with gr.Row():
        with gr.Column():
            preset = gr.Dropdown(
                choices=list(PRESETS), value=None, label="Preset (fuellt Prompt+Laenge)", allow_custom_value=False
            )
            prompt = gr.Textbox(label="Prompt", lines=3, placeholder="z. B. epischer Synthwave, 120 BPM")
            model = gr.Dropdown(
                choices=list(MODELS), value="small", label="Modell",
                info="; ".join(f"{k}: {v[1]}" for k, v in MODELS.items()),
            )
            seconds = gr.Slider(2, 30, value=8, step=1, label="Laenge (Sekunden)")
            cfg = gr.Slider(1.0, 10.0, value=3.0, step=0.5, label="Guidance (cfg)")
            seed = gr.Slider(0, 9999, value=42, step=1, label="Seed")
            btn = gr.Button("🎵 Generieren", variant="primary")
        with gr.Column():
            audio = gr.Audio(label="Ergebnis", type="filepath")
            status = gr.Textbox(label="Status", interactive=False)

    preset.change(on_preset, inputs=preset, outputs=[prompt, seconds])
    btn.click(run, inputs=[prompt, preset, model, seconds, cfg, seed], outputs=[audio, status])

if __name__ == "__main__":
    demo.launch(server_name="127.0.0.1", server_port=7860)
