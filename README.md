# linkuup-app

## App-Paket bauen

`php build.php` in einem eigenen, unveröffentlichten Arbeitsverzeichnis mit passender PHPGDO-Konfiguration und den in build.php genannten Werkzeugen ausführen. Für jeden Lauf einen unveränderten Quellstand verwenden. Der Build bündelt CSS und JavaScript. Die beim Profil, bei der Anmeldung und beim Anlegen eines Orts benötigten zentralen Vorlagen liegen zusätzlich unter ihrer versionierten Adresse im Angular-Vorlagenspeicher.

Ein erfolgreicher Lauf liefert Exitcode 0, eine erhöhte Versionsnummer und die Dateien `index.php`, `app/linkuup.css` und `app/linkuup.js`. Die neue Kennung muss in der Startseite und beiden Asset-URLs übereinstimmen. Fehlende Eingaben, konkurrierende Builds im gleichen Ordner, leere Ergebnisse und Syntaxfehler der erzeugten Skripte oder der PHP-Startseite brechen den Lauf ab. Auch bei Exitcode 0 CSS-Warnungen prüfen.

Die letzten Schreibschritte sind mehrere Dateisystemoperationen. Nach einem Fehler den gesamten Ausgabestand verwerfen. Ein vollständiges Paket einschließlich der weiterhin einzeln geladenen Seiten, Schriftarten und Sprachdateien separat testen und zusammen ausliefern. Ein Merge allein aktualisiert den Webserver nicht.

## Prüfen

- `node --test --test-concurrency=2 tests/*.test.cjs` und `php tests/build-assets.php` prüfen die lokalen Abläufe und den Vorlagenspeicher ohne Anmeldung.
- Im Testsystem das eigene Profil aufrufen. Über die Statuszeile in die Einstellungen springen, Text speichern und wieder löschen. „Über mich“ und „Galerie“ per Berührung und Tastatur wechseln. Bei einem fremden, gesperrten Profil dürfen keine eigenen Werte erscheinen.
- Einen Galerie-Link abgemeldet aufrufen und nach der Anmeldung den Zielreiter prüfen. In einem zweiten Tab das Konto wechseln und abmelden. Zurück in der App dürfen keine Ansichten des alten Kontos weiterverwendet werden. Bei geöffnetem Foto die Rückkehr einmal offline prüfen. Das Profil muss bis zur Bestätigung verdeckt bleiben. Danach die Zurück-Navigation prüfen.
- Tag und Nacht in App und Backend in beide Richtungen prüfen. Beim Umschalten auf den beiden HTTPS-Adressen app.www.linkuup.de und backend.www.linkuup.de wird die Farbwahl als `linkuup_theme` für www.linkuup.de gespeichert (light oder dark, 180 Tage, Secure, SameSite=Lax, Pfad /). Der Wert ist für weitere Unterdomains dieser Domain lesbar. Keine Benutzerkennung. An anderen Adressen bleibt die Wahl lokal. Bei gesperrtem Speicher kann die Wahl beim nächsten Aufruf verloren gehen.
- Geräteabnahme mit den tatsächlich vorgesehenen Cookie-, CORS- und WebSocket-Einstellungen durchführen. Fremde Konten, echte Käufe und produktive Ortsänderungen sind für die Abnahme nicht erforderlich.

### Persönliche Akzentfarbe

In den App-Einstellungen stehen Mix, Minze, Koralle und Flieder zur Wahl. Die öffentliche Profilfarbe und die Bedeutung von Warnungen bleiben erhalten. Die Auswahl gilt für den Browser, unabhängig vom Konto. App und Backend lesen sie vor dem ersten Zeichnen und bei der Rückkehr zur Seite. Nur die App schreibt bei aktiver Auswahl auf den vorgesehenen HTTPS-Adressen das zusätzliche Einstellungscookie `linkuup_accent` (auto, mint, sunset oder iris, 180 Tage, www.linkuup.de einschließlich Unterdomains, Pfad /, Secure, SameSite=Lax). Andere Adressen verwenden den lokalen Schlüssel `lup.ui.accent.v1` je Origin. Ist das Cookie gesperrt, kann der Abgleich zwischen den beiden Hosts entfallen. Bereits lokal gewählte Farben lassen sich durch erneutes Antippen übertragen.
