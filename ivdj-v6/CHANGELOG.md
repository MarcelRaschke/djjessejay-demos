<!-- SPDX-License-Identifier: MIT -->
# iVDJ v6: Änderungen

## Phase 46/47

- Skripte werden durch eine strengere CSP geschützt. Bedienelemente führen keine aus HTML-Attributen gelesenen Codefragmente aus. Gespeicherte Legacy-Firebase-Einstellungen lösen beim Start keinen Verbindungsaufbau aus.
- Der Bereich für Vertriebsmetadaten ist eine lokale Vorschau; es gibt keine simulierten Plattform-Logins, Auslieferungen oder Abrufstatistiken. Termin- und Batchnotizen bleiben lokale, temporäre Entwürfe.
- Lokale Arbeitsbereiche melden Speicherung erst nach erfolgreichem Browser-Schreibzugriff. Die statische Demo gibt sich nicht als verbundener Mehrbenutzer-Workspace aus.
- Export meldet nicht verfügbare Formate als Fehler statt WAV-Daten mit falscher Endung auszuliefern. Leere Videoaufnahmen erzeugen keinen Download.
- Separate Bezeichnungen verhindern, dass Master- und Stem-WAV-Encoder, Wellenformdarstellungen und Performance-Ansichten einander überschreiben.

## Prüfen

```sh
cd ivdj-v6/tests
npm ci
npm run check
node sync-csp.mjs --check
cd ../..
python ivdj-v6/tests/test_phase46_47.py -v
```

Nach einer Änderung am Inline-JavaScript die CSP mit `node ivdj-v6/tests/sync-csp.mjs` synchronisieren.
Die Browserchecks nutzen ausschliesslich harmlose Testdaten. Die Tests versenden keine echten Anfrageinhalte an Drittanbieter.

## Integration 48–56 (Kandidat)

- Firebase: explizite Anmeldung am eigenen Projekt; lokale Änderungen wurden nicht als Cloud-Erfolg ausgegeben.
- KI: serverseitiger Schlüssel und eigenes opt-in; Relay synchronisiert Raumtempo und Pattern, Viewer bleiben lesend.
- Optionaler HT-Demucs-Worker erzeugt vier WAVs mit KI-Kennzeichnung. Video-Beleg ist an die genaue WebM-Datei gebunden.
- Lokaler Datenexport und Löschung getrennt von Firebase und Relay; reproduzierbarer Kandidatenbau und Abnahmeprotokolle.
- Kein Release 1.0 und keine Produktionsfreigabe aus diesen Smoke-Tests.
