#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Setup für ai-music-lab. Funktioniert auf Python 3.12+ (CPU und GPU).
set -euo pipefail

cd "$(dirname "$0")"

python3 -m venv .venv
# shellcheck disable=SC1091
source .venv/bin/activate
pip install --upgrade pip

# audiocraft ohne seine (auf py3.12 problematischen) Deps; alle echten
# Abhaengigkeiten stehen explizit in requirements.txt:
pip install --no-deps "audiocraft>=1.3"
pip install -r requirements.txt

# spacy-Modell fuer den Lyrics-Conditioner (bei Bedarf nachinstallierbar):
python -m spacy download en_core_web_sm \
  || echo "Warnung: spacy-Modell en_core_web_sm nicht geladen – nachinstallieren mit: python -m spacy download en_core_web_sm"

echo "Fertig. Test:"
echo "  make demo          # Preset synthwave, 8 s (laedt beim ersten Lauf die Gewichte)"
echo "  python generate.py # interaktiv"
