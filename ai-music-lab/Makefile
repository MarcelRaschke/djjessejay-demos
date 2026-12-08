# SPDX-License-Identifier: MIT
PY := .venv/bin/python

.PHONY: setup run demo ui batch list clean

setup:          ## Virtuelle Umgebung + Dependencies installieren
	bash setup.sh

run:            ## Interaktive CLI (fragt Prompt/Modell/Laenge ab)
	$(PY) generate.py

demo:           ## Schneller Demo-Lauf mit Preset
	$(PY) generate.py --preset synthwave -s 8

batch:          ## Batch-Modus (prompts.txt bearbeiten, dann ausfuehren)
	$(PY) generate.py --prompts-file prompts.txt

ui:             ## Web-UI starten -> http://127.0.0.1:7860 (braucht requirements-ui.txt)
	$(PY) app.py

list:           ## Modelle und Presets anzeigen
	$(PY) generate.py --list-models
	$(PY) generate.py --list-presets

clean:          ## Aufraeumen (Outputs, venv, Caches)
	rm -rf out/ .venv/ __pycache__/
