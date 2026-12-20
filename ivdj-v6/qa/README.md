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

Für `gate/perf`: Budget/Zielhardware beschliessen; Rohdaten und Stichprobengrösse mitführen. Vorher-/Nachher-Läufe auf derselben Hardware, derselben Runtime, derselben Effekt-/Stimmlast und derselben Testdatei. Vorher: letzter Default-Branch-Commit. Lighthouse-Profil und Drosselungsparameter konservieren. Nur loopback/isolierten Compose-Stack testen; keine Last gegen öffentliche Dienste. Für Audio muss ein Gerät-/Loopback-Messverfahren Aussetzer wirklich sehen. Für den Negativtest Budgets in einem lokalen Fixture bewusst unterschreiten oder synthetische Verspätung einspielen; keine Produktionsprofile verändern.

## Phase 56: Release

`python ivdj-v6/qa/acceptance.py package --repo . --commit <full-sha> --output ivdj-v6-candidate.zip` baut aus Git zweimal ein ZIP und prüft lokal den gleichen SHA-256. Es enthält nur den versionierten `ivdj-v6`-Baum, keine Arbeitskopie und keinen Release-Tag. Das ist ein **unsignierter Kandidat**, noch kein attestierter Release.

Freigabeprüfung:
1. Einen CI-Lauf für denselben Commit belegen: `gate/security`, `gate/no-stubs`, `gate/sync`, `gate/ai-proxy`, `gate/ai-label`, `gate/collab`, `gate/stems-sdr`, `a11y/axe`, manuelles `a11y/screenreader`-Protokoll, `gate/privacy`, `gate/perf`. Keine ausgelassenen oder als optional behandelten Gates.
2. Zweiter Build auf unabhängiger, gepinnter Umgebung; identische ZIP-Prüfsummen. SBOM für tatsächlich verpackte Komponenten, separate SBOM für Container-Images. Keine unbekannte Modell- oder Assetlizenz übergehen.
3. Freigegebenen Signer/Workflow und Release-Tag an Commit und Artefakt-Digest binden; Signatur und Provenance über das etablierte Verifikationswerkzeug gegen den festgelegten Workflow prüfen. Lokale geänderte Kopie muss abgewiesen werden. Bestehende Schutzregeln unverändert lassen; niemals private Schlüssel einchecken.
4. Staging: vorherige bekannte Version und Datenbestand protokollieren. Update, Healthcheck und Browser-Smoketests ausführen. Zur vorherigen Version plus kompatiblem Datensnapshot zurückkehren. Rückwärtsmigration separat testen, Wiederherstellung und Datenintegrität prüfen; danach Kandidat erneut installieren.
5. Health-/Alarm-Kanäle, Vorfall-Logbuch, Bedienungsdoku, Changelog und leeres Phase-47-Attrappen-Inventar prüfen. Erst danach signierten Release veröffentlichen. Kein automatisches Deployment durch diese Werkzeuge.

Lokale Tests: `python -m unittest discover -s ivdj-v6/qa -p 'test_*.py'`.
