<!-- SPDX-License-Identifier: MIT -->
# iVDJ v6 · Kennzeichnung und lokale Stem-Inferenz

## Was integriert ist

- Die vorhandenen v6-STEM-Schaltflächen starten einen dedizierten Worker. Laufzeit und Modell werden erst beim Nutzerklick geladen, die Audiodatei bleibt lokal. Die UI ist abbrechbar und zeigt keine fertigen Stems bei einem Fehler. 30 s, maximal 32 MiB, Mono oder Stereo.
- Jeder heruntergeladene HT-Demucs-Stem enthält den sichtbaren Hinweis in der UI und die Felder AI_GENERATED, AI_MODEL, AI_PROVIDER und CREATED im RIFF-INFO-Kommentar der WAV-Datei. Alle vier Stems eines Auftrags teilen sich denselben Zeitstempel und gegebenenfalls eine gemeinsame Pegelabsenkung.
- Die lokale Nachbearbeitung für MP4, MOV, MKV, MKA, WAV und FLAC übernimmt provider und model aus dem serverseitigen Proxy-Resultat. Der Export passt die Metadaten ohne Neukodierung an und überschreibt keine vorhandene Datei. WAV beschreibt die Felder im ICMT-Kommentar als JSON; MP4/MOV verwenden das native Metadaten-Mapping der MOV-Familie. Die Kennzeichnung ist keine Signatur.
- Die vorhandene Videoaufnahme in der Seite erzeugt WebM. Diese Ausgabe lässt sich für die Kennzeichnung ohne Neukodierung nach MKV remuxen. Automatisches Mitführen einer KI-Provenienz an der Browseraufnahme ist separat zu integrieren; ein normales, nicht KI-generiertes Video darf nicht pauschal als KI-generiert gelten.

Beispiel für Video mit belegter KI-Beteiligung (proxy-response.json ist die Antwort des eigenen Proxys, kein API-Schlüssel):

    python ivdj-v6/media/label-export.py clip.webm clip-labelled.mkv --provenance proxy-response.json
    ffprobe -v error -show_format -show_streams -of json clip-labelled.mkv
    mkvinfo --all clip-labelled.mkv

## Herkunft und Integrität

Der Worker basiert auf dem früheren iVDJ-v7-Entwurf aus [PR #17](https://github.com/MarcelRaschke/djjessejay-demos/pull/17). Wie dort wird [das ONNX-Modell von StemSplitio](https://huggingface.co/StemSplitio/htdemucs-onnx/tree/d54ed9eb60e258ea82131c6ee14578628816456a) in der fixierten Revision d54ed9eb60e258ea82131c6ee14578628816456a (Grösse 165612636 Bytes, SHA-256 siehe model-integrity.mjs) geprüft, bevor ONNX Runtime die Bytes interpretiert. Die explizit aufgerufene Browser-Funktion bezieht [ONNX Runtime Web 1.26.0](https://www.npmjs.com/package/onnxruntime-web/v/1.26.0) zur Laufzeit. Dieses Repository enthält keine fremden Modellgewichte, Laufzeitdateien oder Musikdaten. Die Upstream-Referenz für den separaten Qualitätsvergleich ist [Meta Demucs HT-Demucs 955717e8](https://github.com/facebookresearch/demucs/blob/main/demucs/remote/htdemucs.yaml); Referenzcheckpoint und alle Messsignale werden privat bereitgestellt und gehasht.

## Prüfungen

    node --test ivdj-v6/test-stem-engine.cjs
    python ivdj-v6/tests/test_ai_disclosure.py --require-mkvinfo
    python ivdj-v6/tests/stems_browser.py
    python ivdj-v6/tests/stems_browser.py --model

Der Browser-Test benötigt Playwright mit Chromium; der Formattest FFmpeg, ffprobe und mkvinfo. Der optionale echte Browserlauf trennt einen synthetischen 8,1-Sekunden-Ausschnitt. Vier unterschiedliche WAV-Dateien sind ein Inferenznachweis, kein Musik-Qualitätsnachweis.

Phase 52 hat zusätzlich ein striktes Auswertungsskript. Ohne echte referenzierte Mehrspuraufnahmen bleibt das Gate offen und der Prozess liefert einen Fehler, nicht einen Erfolg mit Ersatzsignalen. Nutze eine eigene Linux-CI-Umgebung mit Python, CPU-PyTorch, demucs==4.0.1, numpy, soundfile, museval und onnxruntime. Fixiere die Paketversionen und nenne CPU sowie RAM im Laufprotokoll. Keine kommerziell ungeklärten Datensätze im Produkt-CI verwenden.

    python ivdj-v6/tests/stems_quality.py --model /private/htdemucs_fp16weights.onnx --fixtures /private/fixtures.json --report /private/stems-result.json

Die private JSON-Datei erwartet drei oder mehr eindeutige Tracks mit id, licence, rights_evidence, reusable_for_evaluation=true und files, einem Objekt mit mix, drums, bass, other und vocals. Jeder Dateieintrag hat einen relativen path und vollständigen SHA-256 in sha256. Oben stehen ausserdem performance (exakt 240 s) und pytorch_reference (offizieller Checkpoint 955717e8-8726e21a.th), jeweils ebenfalls mit path und sha256. Mix und Stems liegen synchron, in 44,1 kHz, Stereo und mit hörbaren Referenzstems vor. Keine Audio- oder Gewichtsdateien in die öffentlichen Testartefakte übernehmen.

Vorläufige, vor der Messung festgelegte Mindestwerte: Median-SDR in dB für Drums 2, Bass 1, Other 0, Vocals 2. Alle Stems müssen die unveränderte Mischung um mindestens 1 dB (Median) übertreffen. ONNX darf pro Track und Stem maximal 1,5 dB vom offiziellen FP32-Referenzmodell abweichen. Diese Kriterien schützen gegen trivialen Ausgabeersatz und ONNX-Exportregression, sind aber keine behaupteten Leistungswerte. Einmalig nach fachlicher Bewertung an das bestätigte Testmaterial anpassen, nicht nachträglich auf einen aktuellen Fehlversuch optimieren. Der native Linux CPU-4-Minuten-Lauf hat zunächst 1200 Sekunden und 4096 MiB Prozess-RSS als Ausfallgrenzen. Er belegt keine Vier-Minuten-Stabilität im Browser; dafür bleibt der mobile Browserpfad auf 30 s begrenzt.
