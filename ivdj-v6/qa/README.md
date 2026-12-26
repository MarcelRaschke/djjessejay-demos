# iVDJ v6: Abnahme 53, 55, 56

Die drei Phasen bleiben offen, bis die unten genannten Originalbelege existieren. Ein geschlossenes Ticket, ein generierter Bericht oder ein kurzer Smoke-Test ist kein Abnahmenachweis. Keine Befunde aus privaten Produktionssystemen für dieses Prüfverfahren exportieren.

## Phase 53: Zugänglichkeit

1. Starte die App lokal, z.B. vom Repo-Root mit `python -m http.server 8000 --bind 127.0.0.1`.
2. Installiere das in eurem CI festgelegte Playwright/Chromium sowie z.B. `npm install --no-save --save-exact axe-core@4.10.3` im temporären Testverzeichnis.
3. `python ivdj-v6/qa/acceptance.py axe --url http://127.0.0.1:8000/ivdj-v6/ --axe-js /pfad/zu/axe-core/axe.min.js`. Testet vier Kernansichten; injiziert ausschliesslich das lokale Analysewerkzeug. Der normale CSP-Test läuft getrennt ohne diese Testinjektion. Dieser automatisierte Test ersetzt keine Screenreader-Durchläufe.
4. Reale Sessions mit **NVDA + Firefox** und **VoiceOver + Safari** auf dem exakten Prüfcommit ohne Maus. Betriebssystem-, Browser- und Screenreader-Version notieren. Für jeden Schritt Tastensequenz, erwartete Ansage und tatsächliche Ansage protokollieren. Anonyme Testerkennung genügt.

| Aufgaben-ID | Handlung und Soll |
|---|---|
| `navigation` | Hauptnavigation, Ansichten und Überschriften bedienen; Fokus bleibt sichtbar und folgt der Aufgabe. |
| `local_audio` | Test-WAV in Deck A/B wählen; Wiedergabe, Pause und Lautstärke sind benannt und bedienbar. |
| `sequencer` | BPM ändern, Beat starten und stoppen; Statuswechsel werden verständlich angekündigt. |
| `sync` | Opt-in und Status prüfen, Abbruch/Deaktivierung nur mit Tastatur bedienen. |
| `collaboration` | Raum beitreten, Auswahl/Rolle erkennen und Änderungen bzw. Ablehnung hören. |
| `stems` | Datei wählen, Verarbeitung und Fehler verfolgen, alle vier Ergebnisse eindeutig finden. |
| `privacy` | Eigene Daten exportieren; Löschbestätigung abbrechen, dann mit separatem Testprofil vollständig durchführen. |

Automatisierte Vorstufe: `.github/workflows/ivdj-v6-screenreader.yml` fährt die Aufgabe `navigation` mit NVDA + Firefox (Windows) und VoiceOver + Playwright-WebKit (macOS) über Guidepup und sichert die tatsächlichen Ansagen als Artefakt (`ivdj-v6/qa/screenreader/`). Das ist ein Rohprotokoll für die Sitzung, keine Abnahme: WebKit ist nicht Safari, sechs Aufgaben fehlen, und Erwartet-gegen-Tatsächlich bewertet ein Mensch.

Pro Sitzung: `screenreader`, `screenreader_version`, `browser`, `browser_version`, `os_version`, `tested_at`, `reviewer`, `evidence` (geschützt abgelegter Protokollverweis), `tasks` (ID → `{"status":"pass","observed":"..." }`), `findings` (Liste mit `severity`: `blocker`/`major`/`minor`). Erkenntnisse nie stillschweigend löschen; Blocker als Ticket dokumentieren, mit `issue`, `retested_commit` und `retest_result` nachtesten. Top-Level: `commit` und `sessions`. `acceptance.py screenreader --commit <sha> --evidence report.json` prüft **Form und Vollständigkeit** und bestätigt ausdrücklich keine Echtheit.

## Phase 55: Performance

`python ivdj-v6/qa/acceptance.py playback-smoke --url http://127.0.0.1:8000/ivdj-v6/ --seconds 12` bedient den Beat-Architekt in einem lokalen Browser und misst Seitenstart sowie Verspätung von Sequencer-Terminen. Der erste Termin dient als Warmstart; später mehr als 5 ms verspätete Termine sind ein Smoke-Fehler. Mit `--seconds 1800` läuft derselbe Check 30 Minuten. **Das beobachtet den Anwendungs-Scheduler, keine Soundkarten-Underruns**; gemeldete null Scheduler-Aussetzer sind kein Audio-Abnahmebeleg.

Vorschlag zur Vorab-Festlegung (noch keine Projektfreigabe):

| Pfad | Ziel-Last | Kandidat P95 / P99 |
|---|---|---|
| App-Start | 100 kalte Kontexte, identisches Chromium-/Lighthouse-Profil | 1500 / 2000 ms |
| Proxy | 8 authentifizierte Clients, lokaler deterministischer Provider-Fixture, 1000 Anfragen | 150 / 300 ms App-Overhead; gesonderte Provider-Latenz |
| Relay | 16 Clients in 4 Räumen mit je 2 Änderungen/Sekunde, ≥1000 ACKs | 100 / 200 ms vom Senden bis zum ACK |
| Audio | 30 Minuten kontinuierliche Standard-Pattern-Wiedergabe unter obiger Last | 5 / 10 ms Scheduler-Verspätung; zusätzlich null tatsächlich gemessene Underruns |
| Stem-Trennung | identisch versionierte Modell-/Runtime-/Testdaten, 4-minütiges rechtmässiges Signal | vor Messung nach Zielhardware und Gerätekategorie festlegen |

`ivdj-v6/qa/run-perf.sh 1800 perf-report` (vom Repo-Root) spielt 30 Minuten und erzeugt währenddessen ununterbrochen Proxy- und Relay-Last (`services-perf.mjs --while-file`: 8 Proxy-Clients mit je 5 Anfragen/s und 16 Relay-Clients mit je 2 Änderungen/s, unabhängig getaktet; die grösste Lücke zwischen zwei Anfragestarts wird gemessen und darf 1 s nicht überschreiten). Zusätzlich zur Scheduler-Verspätung zählt `playback-smoke --require-underrun-stats` die Underruns der Browser-Audioausgabe über `AudioContext.playbackStats`. Die Gegenprobe `acceptance.py underrun-selftest` überlastet absichtlich einen Audio-Thread und muss Underruns sehen, sonst schlägt der Lauf fehl. Workflow: `.github/workflows/ivdj-v6-perf.yml` (`gate/perf`). Grenze: Im CI ist die Ausgabe ein virtuelles Gerät. Gemessen wird die Render-Pipeline des Browsers bis zur Senke, kein Gerät-Xrun und kein Ausgang einer Soundkarte. `phase55Accepted` bleibt `false`; für die Abnahme braucht es denselben Lauf auf einem isolierten Desktop mit echtem Ausgabepfad (PHASE-56-PLUS.md, Punkt 3).

Für `gate/perf`: Budget/Zielhardware beschliessen; Rohdaten und Stichprobengrösse mitführen. Vorher-/Nachher-Läufe auf derselben Hardware, derselben Runtime, derselben Effekt-/Stimmlast und derselben Testdatei. Vorher: letzter Default-Branch-Commit. Lighthouse-Profil und Drosselungsparameter konservieren. Nur loopback/isolierten Compose-Stack testen; keine Last gegen öffentliche Dienste. Für Audio muss ein Gerät-/Loopback-Messverfahren Aussetzer wirklich sehen. Für den Negativtest Budgets in einem lokalen Fixture bewusst unterschreiten oder synthetische Verspätung einspielen; keine Produktionsprofile verändern.

## Phase 56: Release

`python ivdj-v6/qa/acceptance.py package --repo . --commit <full-sha> --output ivdj-v6-candidate.zip` baut aus Git zweimal ein ZIP und prüft lokal den gleichen SHA-256. Es enthält nur den versionierten `ivdj-v6`-Baum, keine Arbeitskopie und keinen Release-Tag. Das ist ein **unsignierter Kandidat**, noch kein attestierter Release.

Freigabeprüfung:
1. Einen CI-Lauf für denselben Commit belegen: `gate/security`, `gate/no-stubs`, `gate/sync`, `gate/ai-proxy`, `gate/ai-label`, `gate/collab`, `gate/stems-sdr`, `a11y/axe`, manuelles `a11y/screenreader`-Protokoll, `gate/privacy`, `gate/perf`. Keine ausgelassenen oder als optional behandelten Gates.
2. Zweiter Build auf unabhängiger, gepinnter Umgebung; identische ZIP-Prüfsummen. SBOM für tatsächlich verpackte Komponenten, separate SBOM für Container-Images. Keine unbekannte Modell- oder Assetlizenz übergehen.
3. Freigegebenen Signer/Workflow und Release-Tag an Commit und Artefakt-Digest binden; Signatur und Provenance über das etablierte Verifikationswerkzeug gegen den festgelegten Workflow prüfen. Lokale geänderte Kopie muss abgewiesen werden. Bestehende Schutzregeln unverändert lassen; niemals private Schlüssel einchecken.
4. Staging: vorherige bekannte Version und Datenbestand protokollieren. Update, Healthcheck und Browser-Smoketests ausführen. Zur vorherigen Version plus kompatiblem Datensnapshot zurückkehren. Rückwärtsmigration separat testen, Wiederherstellung und Datenintegrität prüfen; danach Kandidat erneut installieren.
5. Health-/Alarm-Kanäle, Vorfall-Logbuch, Bedienungsdoku, Changelog und leeres Phase-47-Attrappen-Inventar prüfen. Erst danach signierten Release veröffentlichen. Kein automatisches Deployment durch diese Werkzeuge.

Werkzeuge für Schritte 1 bis 4 (`.github/workflows/ivdj-v6-release.yml`, veröffentlicht nichts):

- `release/build`, `release/rebuild`, `release/reproducible`: Kandidat auf `ubuntu-24.04`/Python 3.12 und unabhängig auf `ubuntu-22.04`/Python 3.11; abweichende SHA-256 lassen den Lauf scheitern.
- `ivdj-v6/qa/sbom.py`: CycloneDX-1.5-SBOM nur aus dem ZIP (jede verpackte Datei mit SHA-256, Laufzeitabhängigkeiten aus dem verpackten Lockfile, unbekannte Lizenzen ausdrücklich markiert). Das Container-Image erhält eine eigene SPDX-SBOM über BuildKit.
- `release/attest` (nicht bei PRs aus Forks, dort fehlt das Schreibrecht): Sigstore-signierte Build-Provenance und SBOM-Attestierung über GitHub-Attestierungen, gebunden an Commit, Workflow und ZIP-Digest.
- `release/verify`: `gh attestation verify` gegen den festgelegten Signer-Workflow; eine um ein Byte geänderte Kopie muss abgewiesen werden.
- `release/rollback-drill` (`ivdj-v6/qa/rollback-drill.sh <vorher> <kandidat>`): vorherige Version, Update, Rollback, erneute Installation als gehärtete Container auf Loopback, je mit Healthcheck, Anmelde-, Proxy-Grenz- und Browser-Smoketest sowie SHA-256 des provisionierten Datenbestands. Prüft ausserdem, dass Sitzungen des Kandidaten nach dem Rollback nicht mehr gelten. Rückwärtsmigration ist nicht anwendbar, solange der Dienst kein persistentes Schema hat.

Diese Läufe sind Vorbelege. Offen bleiben: Release-Tag und zugelassener Signer (Schritt 3 erst bei Freigabe), Update/Rollback auf der offiziellen Staging-Umgebung (Schritt 4) und Schritt 5.

Lokale Tests: `python -m unittest discover -s ivdj-v6/qa -p 'test_*.py'`.
