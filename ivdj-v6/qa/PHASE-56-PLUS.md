# iVDJ v6: Phase 56 abschliessen, danach ausbauen

**Keine Freigabe.** PR #32 wurde als `d6333e3` integriert. [GitHub Pages](https://github.com/MarcelRaschke/djjessejay-demos/actions/runs/50576529817) hat die statische Demo ausgeliefert, nicht den Node-Dienst. Das [Review nach dem Merge](https://github.com/MarcelRaschke/djjessejay-demos/pull/32#pullrequestreview-6428061727) gehört vor die nächste Abnahme.

## Phase 56: Entscheidungskriterien

1. Review-Funde korrigieren und auf dem Release-Commit prüfen: Cloud-Einwilligung widerrufen, identische autoritative Patterns nach lokaler Abweichung erneut anwenden, 8-/16-Step-Abgleich, Swing-Roundtrip und dauerhafte KI-Kennzeichnung.
2. Vier-Minuten-Stems: Instabilität nach Modellfenster 10 reproduzierbar eingrenzen. Für 30/60/120/240 s erst deterministisch, dann mit fest gepinntem ONNX-Modell Prozessspeicher, Laufzeit, Fenster und Anzahl der Ausgabeframes protokollieren. Die aktuelle 30-s-Grenze bleibt bis zum bestandenen echten Test. SDR pro Stem auf drei rechtegeklärten Referenztracks mit vorab festgelegten Schwellwerten und PyTorch-Abgleich bewerten; ein Track ist keine Freigabe.
3. 30-Minuten-Audio auf einem isolierten Desktop mit echtem Ausgabepfad messen. Separat protokollieren: Scheduler, PCM-Kontinuität, Gerät-Xruns. Einen absichtlich eingefügten Messfehler erkennen lassen und Teilberichte sichern. Eine Browser-Stoppuhr reicht nicht.
4. NVDA/Firefox unter Windows und VoiceOver/Safari unter macOS: echte Ansagen für die sieben Bedienaufgaben im [QA-Protokoll](README.md) erfassen. axe bleibt ein Vorcheck.
5. Auf offiziellem Staging Update und Rollback mit kompatiblem Datensnapshot und erneuter Installation testen. Isolierten Loopback-Rollback als Vorbeleg behalten. Exakten Release-Commit in unabhängig gepinnter Umgebung bauen, ZIP-/Container-SBOM prüfen und erst mit zugelassenem Signer/Workflow Tag, Digest und Attestation binden. Signaturverifikation muss eine veränderte Kopie ablehnen.

## Phase 56+: Vorschlag, keine bereits akzeptierten Phasennummern

- **57: Langform als getrennte Datenpipeline.** Decoder und temporäre Ausgabedateien separat messen, gemeinsam normalisieren und mit identischen Ausgabeframes belegen. Der Overlap-Diagnosetest übt kleine Blöcke und eine synchrone Senke; er ist kein Datei-Decoder oder vollständiger Export. Für echte 24-bit-WAV-Ausgabe bei global gemeinsamer Verstärkung braucht es eine zweite Ausgabepassage oder eine begrenzte temporäre PCM-Ablage. Speicherkapazität vorher prüfen, Dateisystemzugriff nur lokal und temporäre Ausgaben bei Abbruch zuverlässig entfernen.
- **58: Geräteabnahme.** Reales Windows/macOS-Zugänglichkeitsprotokoll, reproduzierbares Desktop-Audio-Gate und separates Android-Profil. Desktop-Werte nicht auf das Handy übertragen.
- **59: Betrieb.** Offizielles Staging, Rollback-Übung, Signatur und belegtes Release. Danach Monitoring und Release-Regressionen, keine stillschweigende Freigabe nach grünem Smoke-Test.

## Deterministische Messung

`node --test ivdj-v6/qa/test-overlap-probe.mjs` prüft framegenaue Parität des Overlap-Add mit der App-Referenz und 30/60/120/240 Sekunden ohne Modell. Der Puffer des Overlap-Add bleibt bei 16'511'040 Bytes (≈15,75 MiB) plus je ein Modell-Ausgabefenster. 240 s ergeben 10'584'000 Frames pro Kanal und 41 Fenster. Dieses Budget umfasst weder Browser, Decoder, Modell/WASM noch vollständige WAV-Dateien und ist **kein gemessener Prozess-Peak**.
