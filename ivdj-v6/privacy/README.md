# iVDJ v6: Datenflussinventar (Phase 54)

`inventory.json` listet jeden Ort, an dem iVDJ v6 Daten hält oder weitergibt: Browser-Speicher, IndexedDB, Sitzungscookie, Arbeitsspeicher des Dienstes, Kontodatei des Betreibers, KI-Anbieter, Firebase und Dienst-Logs. Zu jedem Eintrag stehen Zweck, vorgeschlagene Rechtsgrundlage, Aufbewahrung, Exportweg, Löschweg und Empfänger.

`gate/privacy` (`ivdj-v6/tests/test_privacy_gate.py`, Workflow `ivdj-v6-services.yml`) prüft:

1. **Vollständigkeit.** Die Speicherorte werden aus dem Quelltext abgeleitet und mit dem Inventar verglichen, in beide Richtungen. Ein neuer Speicherschlüssel ohne Inventareintrag lässt das Gate scheitern; die Gegenprobe schleust einen ein. Zusammengesetzte Schlüssel sind nur als Schleife über eine feste Liste erlaubt.
2. **Export und Löschung Ende-zu-Ende.** Lokal über die Schaltflächen des Dialogs „Studio-Dienste und Datenschutz“ (Export als Datei, Abbruch der Löschbestätigung, Löschung mit Neustart). Beim Dienst mit dem echten Server-Prozess: eigene Beiträge exportieren, löschen, Sitzung auf dem zweiten Gerät beendet, Beiträge anderer Raummitglieder bleiben. Firestore-Export und -Löschung prüft `services/tests/firebase.test.mjs` im Emulator (`gate/sync`).
3. **Keine Personendaten in Dienst-Logs.** Jede Log-Ausgabe des Dienstes ist ein fester Ereigniscode. Während Anmeldung, Fehlanmeldung, Raumarbeit, KI-Anfrage, Export und Löschung darf weder Benutzername, Passwort, Raumwert, Prompt, IP-Adresse noch Cookie in der Ausgabe stehen. Konsolenausgaben im Browser bleiben beim Nutzer und sind nicht Teil dieser Prüfung.

Offen und nicht durch das Gate belegbar: rechtliche Prüfung der Übermittlung von Prompts an Anthropic (USA) nach DSG Art. 16 f. und DSGVO Kapitel V, Auftragsverarbeitung mit Google für Firebase, Einstufung nach EU AI Act (Kennzeichnung der KI-Ausgabe ist umgesetzt). Die Rechtsgrundlagen im Inventar sind Vorschläge und keine Rechtsberatung.
