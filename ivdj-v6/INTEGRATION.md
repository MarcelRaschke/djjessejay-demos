# iVDJ v6: Integration und Betrieb (Phasen 46–56)

Arbeitsbasis: `b71ac2704b80178d7b29878405321865abec72e1` im Repository `MarcelRaschke/djjessejay-demos`. Der gleichnamige Beat-Architekt-PR in `MarcelRaschke/html` betrifft eine andere Auslieferung. Geschlossene GitHub-Issues sind kein Testnachweis.

## Lokal benutzen

- **Browser-Demo:** vom Repo-Root `python -m http.server 8000 --bind 127.0.0.1`; dann `http://127.0.0.1:8000/ivdj-v6/`. Erst der Klick im Dialog **Studio-Dienste und Datenschutz** schaltet einen optionalen Dienst ein. Statische Pages betreiben weder KI-Proxy noch Relay.
- **Dienste:** Node 22+; im Verzeichnis `ivdj-v6/services` `npm ci --omit=dev`, dann `npm start`. Der Server liefert dieselbe Oberfläche aus und bindet standardmässig nur an Loopback. Für Tests `IVDJ_ORIGIN` auf die im Browser verwendete Origin setzen. `/healthz` meldet nur Erreichbarkeit, keine Produktionsbereitschaft. Siehe die Dienste-Dokumentation für eingerichtete Konten, Raumrollen und serverseitige Provider-Konfiguration.
- **Compose:** `docker compose -f ivdj-v6/compose.yml up --build` startet die lokale, isolierte Instanz. Optional die Operator-Vorlage separat mit privaten Dateien und korrekten Lese-Rechten für den Containerbenutzer einbinden. Niemals Beispielprofile oder Provider-Schlüssel veröffentlichen. Konten und Provider-Schlüssel werden separat auf dem Host provisioniert.
- **Medien:** siehe [Medien, KI-Metadaten und Stem-Tests](media/README.md). Der native Videoexport erzeugt WebM; Bei einem aufgezeichneten KI-Pattern bietet **KI-Beleg zum Video herunterladen** einen SHA-256-gebundenen Beleg an. `python ivdj-v6/media/label-export.py aufnahme.webm aufnahme.mkv --provenance aufnahme.webm.ai.json` prüft die Dateibindung und schreibt die Kennzeichnung ins MKV ohne Neukodierung. Nicht jeden Export pauschal als KI-generiert markieren.

## Datenflüsse und Löschgrenzen

| Aktion nach Einwilligung | Tatsächliches Ziel | Übertragene Daten und Aufbewahrung |
| --- | --- | --- |
| Kein optionaler Dienst | Eigene Origin | Statische Assets, Browserzustand. Lokale Patterns/Automation in IndexedDB, ausgewählte Einstellungen in Web Storage. |
| Cloud Sync | Firebase-Endpoints des konfigurierten Projekts plus gepinnter Firebase-SDK-Host | Projektkonfiguration, Anmeldung und Pattern-Teilmenge in `users/{uid}/patterns`; Konto bleibt bei Pattern-Löschung bestehen. Betreiber des Firebase-Projekts bestimmt Sicherung und Serveraufbewahrung. |
| KI-Prompt/Remix | Zuerst eigener iVDJ-Server, dann weiterhin nur serverseitig der konfigurierte Anthropic-Endpunkt | Texteingabe, ggf. Pattern-Raster für Remix; kein Provider-Key im Browser. Lokaler Server speichert Prompts nicht. Globale Anbieteraufbewahrung ist nicht durch den lokalen Löschknopf abgedeckt. |
| Relay | WebSocket an der eigenen Origin | Konto, Raum, Tempo/Groove; Server akzeptiert Änderungen in Reihenfolge, mit Rollenprüfung. Relay-Zustand und Sitzungen sind in dieser Ausbaustufe flüchtig. |
| Stem-Analyse | Erst beim Start der Trennung Modell-/Runtime-Download aus dem dokumentierten Ursprung | Kein Upload der Audiodatei an das Modellhosting. Audio bleibt im Browser/Worker. |
| Zusätzliche lokale Exportpfade | Einzelne Encoder können zur Laufzeit von einem Paket-CDN geladen werden | Abruf erst bei der gewählten Exportaktion; kein Startabruf. Externe Plattformen können über ausdrücklich gewählte Links separat geöffnet werden. |

Im Dialog sind lokale Daten, Firebase und Relay **getrennte** Export-/Löschaktionen. Löschen am besten bei nur einem geöffneten iVDJ-Tab durchführen und parallele Sync-Geräte vorher trennen. Relay-Löschen entfernt die aktuellen Beiträge und Sitzungen des eigenen Kontos; fest provisionierte Kontodateien ändert der Dienst nicht. Externe Anbieter- und Backup-Löschung sind gesonderte Betreiberaufgaben. Ohne diese Klärung keine Konformitäts- oder Produktionsfreigabe behaupten.

## Abnahme statt Ticketstatus

Der Integrations-Smoke in CI ist nicht `gate/release`. Er prüft ausgewählte ausführbare Teile. Für den vollständigen Nachweis gelten weiterhin [Roadmap](ROADMAP.md), [QA-Gates](qa/README.md) und die Phase-spezifischen Voraussetzungen. Insbesondere braucht der Release echte NVDA- und VoiceOver-Protokolle, eine rechtmässige SDR-Referenz plus vier Minuten Audio, eine tatsächliche Underrun-Messung unter freigegebener Last sowie die signierte Release- und Staging-Rollback-Evidenz. Ohne diese Belege bleibt v1.0 gesperrt.
