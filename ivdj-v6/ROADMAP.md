<!-- SPDX-License-Identifier: MIT -->
# Roadmap iVDJ v6: Phasen 46–56

Stand: 2026-12-10. Elf Phasen in sechs Stufen. Jede Phase ist erst abgenommen, wenn ihr Abnahmekriterium als automatischer Test im CI läuft und grün ist. Ausnahme ist Phase 53, ein manueller Test mit Protokoll. Ein einmal eingeführtes Gate bleibt für alle späteren Phasen Pflicht.

Gesetzte Reihenfolge: 46 vor 49 und 51, 49 vor 50. Alle anderen Abhängigkeiten sind Vorschläge und als solche markiert.

## Überblick

| Phase | Ziel | Abnahme | CI-Gate | Nach | Stufe | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| 46 | Sicherheitsbasis: kein Fremdinhalt als HTML, CSP, keine Fremdabrufe beim Start | XSS-Nutzlast in jedem Eingabepfad ohne Wirkung; Startprotokoll nur eigene Origin | `gate/security` | – | 1 | #18 |
| 47 | Attrappen entfernen: Stem-Trennung, Release-Planung, Workspaces, Landing-Page-Angaben | keine Erfolgsmeldung ohne Ereignis; keine doppelten Deklarationen | `gate/no-stubs` | – | 1 | #19 |
| 48 | Cloud Sync mit Firebase reparieren, Opt-in, eigene Konfiguration | Specs gegen Firebase-Emulator; ohne Konfiguration kein Abruf zu Google | `gate/sync` | 46 (Vorschlag) | 2 | #20 |
| 49 | KI-Proxy im Compose-Stack, Schlüssel nur serverseitig | Schlüssel in keiner Browser-Anfrage; 401 ohne Anmeldung | `gate/ai-proxy` | 46 | 2 | #21 |
| 50 | KI-Kennzeichnung für Video und Stems | `ffprobe` und `mkvinfo` zeigen die Kennzeichnung | `gate/ai-label` | 49 | 3 | #22 |
| 51 | Kollaboration über eigenes WebSocket-Relay | zwei Kontexte konvergieren; Viewer serverseitig abgewiesen | `gate/collab` | 46 | 2 | #23 |
| 52 | Echte Stem-Trennung (HTDemucs, ONNX) | SDR je Stem über festgelegter Schwelle | `gate/stems-sdr` | 47, 50 (Vorschlag) | 4 | #24 |
| 53 | Bildschirmleser-Test mit NVDA und VoiceOver | Protokoll ohne Blocker | `a11y/axe`, `a11y/screenreader` | 47, 51, 52 (Vorschlag) | 5 | #25 |
| 54 | Datenschutz und Compliance (revDSG, DSGVO, EU AI Act) | Datenflussinventar vollständig; Export und Löschung Ende-zu-Ende; keine Personendaten in Logs | `gate/privacy` | 48, 50, 51 (Vorschlag) | 4 | #26 |
| 55 | Leistung und Last | Latenzbudgets (P95, P99) unter Ziel-Last; keine Audio-Aussetzer | `gate/perf` | 51, 52 (Vorschlag) | 5 | #27 |
| 56 | Release 1.0 und Abschluss | alle Gates in einem Lauf; Build reproduzierbar und signiert; Rollback in Staging erprobt | `gate/release` | 53, 54, 55 (Vorschlag) | 6 | #28 |

## Definition of Done (jede Phase)

- Abnahmekriterium als Test im Repository, läuft im Gate der Phase
- Negativtest: Der Test schlägt fehl, wenn die Schutzmassnahme entfernt wird
- Alle Gates früherer Phasen bleiben grün
- Kurze Notiz im Changelog, was sich für Nutzer ändert

## Phasen im Detail

Jede Phase hat ein eigenes Issue mit Umfang, Testplan, CI-Gate und Abhängigkeiten (Label `roadmap-46-56`, #18 bis #28). Phase 52 kann auf dem Entwurf #17 (HT-Demucs im Web Worker) aufbauen. Die ausführliche Spezifikation liegt im privaten Planungsdokument; die Issues sind die öffentliche Arbeitsfassung.

## Offene Entscheidungen

- [ ] Vorgeschlagene Abhängigkeiten verbindlich machen
- [ ] Konvergenzverfahren in 51: CRDT oder Server-Reihenfolge mit Versionsnummer
- [ ] Laufort in 52: ONNX Runtime im Browser oder im Compose-Stack
- [ ] Testset und SDR-Schwellen in 52 (MUSDB18-HQ erlaubt nur nicht kommerzielle Nutzung)
- [ ] Tag-Namen in 50 und ob ein Urheber-Feld dazugehört
- [ ] Grenzen im Proxy (49), Budgets und Ziel-Last in 55
- [ ] Signatur- und Provenance-Werkzeug in 56, Freigabe durch wen
- [ ] Prüfperson für 53
