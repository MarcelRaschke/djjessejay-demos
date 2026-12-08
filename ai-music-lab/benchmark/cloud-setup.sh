#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# cloud-setup.sh – idempotentes Setup auf einer frischen Cloud-GPU-Instanz (Ubuntu 22.04+).
# Aufruf: bash benchmark/cloud-setup.sh   (aus ai-music-lab/ heraus, oder mit REPO_DIR)
set -euo pipefail

REPO_DIR="${REPO_DIR:-$HOME/djjessejay-demos}"
LAB_DIR="$REPO_DIR/ai-music-lab"

echo "== 0) Basis-Pakete =="
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y git python3-venv python3-pip
fi

echo "== 1) GPU check =="
nvidia-smi || echo "WARNUNG: nvidia-smi nicht gefunden – Instanz ohne GPU?"

echo "== 2) Repo holen =="
if [ ! -d "$REPO_DIR" ]; then
  git clone https://github.com/MarcelRaschke/djjessejay-demos.git "$REPO_DIR"
fi
cd "$LAB_DIR"

echo "== 3) venv + Deps (setup.sh: torch CUDA, audiocraft --no-deps, requirements, spacy) =="
bash setup.sh

echo "== 4) CUDA-Check =="
.venv/bin/python -c "import torch; print('torch', torch.__version__, '| cuda:', torch.cuda.is_available(), '|', torch.cuda.get_device_name(0) if torch.cuda.is_available() else '')"

echo
echo "bereit. Benchmark starten mit:"
echo "  python benchmark/run.py --models musicgen-small,musicgen-medium,acestep,yue2 --seconds 8 --seeds 42,43"
echo "Ergebnisse danach: benchmark/results.csv + benchmark/out/ (via scp oder git push sichern!)"
