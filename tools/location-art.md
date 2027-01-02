# Ortsgrafik aktualisieren

Die Ansicht nutzt dieselbe Komponente für alle Orte. Die Quelle und der exakt übermittelte Polygonring bestimmen die Grafik. Fehlt bei einem älteren Ort das Flächenfeld vollständig, kann der Atlas die registrierte Zeichnung anhand von Quellkennung, Name, Kategorie und öffentlichem Ortsmittelpunkt laden. Für Gebäude gelten die Rundungsgrenzen der früheren Ortsdaten. Bei Deutschland und Peine muss der bekannte Ortspunkt in der hinterlegten Fläche liegen. Fehlerhafte und abweichende Flächen schließen diesen Ersatzweg aus. Die Anzeige selbst trifft keine Entscheidung über den Chatbeitritt.

## Datengrundlage

- Für neue geprüfte Ortsflächen im Einlesepfad „location-expansion-4“ müssen die fünf Prüfungen, der Importstatus und die Herkunft der Geometrie vorliegen. Neue Dateien dieses Formats werden vom Generator erfasst.
- Enthält der zweite Bestand nur das umgebende Gebäude, ist die hervorgehobene Kontur die Gebäudehülle. Sie sagt nichts über gemietete Räume oder Stockwerke aus. Weitere Chargen erst nach Prüfung der Quelldaten in die Liste in `location-art-atlas.cjs` aufnehmen. Die Quelldateien und die GeoJSON-Objekte müssen einander entsprechen.
- Deutschland erhält seine Darstellung aus 22 Teilkonturen von [Natural Earth 1:10m, Admin 0, Version 5.1.1](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/). Diese Landesgrenze dient zur Orientierung. Der im Katalog hinterlegte, gröbere Ring für den Chat bleibt getrennt. Zur Reproduktion das [Originalarchiv](https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries.zip) mit »python3 -B tools/location-country.py ne_10m_admin_0_countries.zip« prüfen. Mit der Option --write aktualisiert das Werkzeug nur die Zeichenkoordinaten der Landesform. Die feinen Linien sind Dekor. Umgebungsstraßen und Nachbargebäude stammen aus öffentlichen Geometrien. Die Angabe © OpenStreetMap contributors mit Link zur Lizenz muss erhalten bleiben.
- Ein unbekannter, geänderter oder mehrteiliger Umriss zeigt das Kategoriezeichen. Automatische Radiuspolygone gelten nicht als Gebäude.

## Karte in der Detailansicht

Die Wischliste zeigt weiter die bisherige Ortsmarke. Erst der Reiter „Ort“ nach „Ort entdecken“ lädt den lokalen Atlas. Bei gültigem Standort öffnet ein Tipp auf die Grafik den bestehenden Chatweg. GPS-Prüfung, Serverbeitritt und die getrennte Online-Zeile bleiben erhalten.

Die eigene Position kommt aus der vorhandenen aktuellen Gerätemessung. Ohne gültigen Wert oder außerhalb des sichtbaren Ausschnitts entfällt der Punkt. Nur auf app.localhost zeigt ein gestrichelter Ring die ausdrücklich konfigurierte Testposition, wenn diese im Positionsdienst aktiv ist und beide Koordinaten übereinstimmen. Sonstige simulierte Standorte entfallen. Die Grafik löst keine Standortabfrage aus. Sie zeichnet Nordrichtung, Höhe und Breite gemeinsam mit den Konturen und dem Straßenbild. Die Gerätekoordinaten werden dafür weder gespeichert noch versendet. Der Einstieg folgt auch bei abweichender Anzeige am Rand der bestehenden Ortsprüfung und ihren Toleranzen.

Die zusätzlichen Linien stammen aus [OpenStreetMap](https://www.openstreetmap.org/copyright) über die [Geofabrik-Auszüge](https://download.geofabrik.de/europe/germany.html) für Niedersachsen, Schwaben, Hessen, Oberpfalz und Schleswig-Holstein, Stand 1. Januar 2027, ODbL 1.0. Der Offline-Export verwendet nur die Geometrien und die Wegklasse. Größen, Winkel und Orientierung aller Ebenen folgen derselben Projektion. Die Darstellung ist vereinfacht und nordorientiert. Bei vielen Linien begrenzt das Werkzeug den Umfang je Ebene.

Für die festen Ortskataloge aus `Install.php` prüft das Werkzeug Kennung, Name, Kategorie und öffentlichen Ortspunkt. Eine eindeutige Hülle darf als Orientierung erscheinen. Mehrere Treffer, Innenhöfe und Punkte dicht an der Wand behalten eine Markierung. Das Eintracht-Stadion und sein Spielfeld sind in `location-sites.json` mit eigenen OSM-Quellkennungen hinterlegt. Die Mittelmarkierung ist stilisiert. Der Atlas verändert weder gespeicherte Ortsgrenzen noch Eintrittsradien.

## Städte mit freigegebenem Ortsmittelpunkt

Für die zwölf Stadtchats mit Radius liefert der Atlas die Gemeindegrenzen nur zur Orientierung. Für die Zuordnung müssen Kennung, Name, Kategorie und der registrierte Mittelpunkt übereinstimmen. Andere oder fehlerhafte Umrisse werden nicht überschrieben. Die historischen Katalogpolygone von Deutschland und Peine bleiben unverändert.

Stadtflächen aus [VG250 vom 01.01.2025](https://gdz.bkg.bund.de/index.php/default/verwaltungsgebiete-1-250-000-stand-01-01-vg250-01-01.html), © BKG 2027, [dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0). Aufbereitung [Open Data Product](https://github.com/open-data-product/open-data-product-germany-municipalities/blob/main/docs/data-product-canvas.md), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Aus der [vereinfachten Deutschlanddatei](https://media.githubusercontent.com/media/open-data-product/open-data-product-germany-municipalities/refs/heads/main/data/03-gold/germany-municipalities-geodata-2025-01-low-res/germany-2025-01-municipalities.geojson) werden anhand der amtlichen Gemeindeschlüssel nur die benötigten Teilflächen ausgewählt und auf das Zeichenraster gerundet. Die Originaldatei lokal als gemeinden.geojson im Arbeitsverzeichnis ablegen.

## Lokaler Ablauf

`MODUL` verweist auf das zugehörige LinkUUp-Modul, `STRASSEN` auf den bisherigen lokalen Straßenexport und `GPKG` auf das entpackte GeoPackage. `TMP` ist ein lokales Arbeitsverzeichnis außerhalb des Webroots. Für mehrere Regionen jeweils den passenden Auszug aus den erzeugten Boxen verwenden und die Listen unter »elements« in einer gemeinsamen Datei zusammenführen. Das Programm verarbeitet die Daten offline. Bei einem anderen Gebiet oder Aktualisierungsstand die Zuordnungen und Bildausschnitte erneut prüfen.

```sh
node tools/reviewed-location-art.cjs "$MODUL" --write
node tools/location-districts.cjs "$MODUL" > "$TMP/boxes.json"
python3 -B tools/location_extract.py "$GPKG" "$TMP/boxes.json" "$TMP/ways.json"
node tools/location-art-atlas.cjs "$MODUL" "$STRASSEN" "$TMP/ways.json" "$TMP/gemeinden.geojson" --write
node tools/reviewed-location-art.cjs "$MODUL"
node tools/location-art-atlas.cjs "$MODUL" "$STRASSEN" "$TMP/ways.json" "$TMP/gemeinden.geojson"
node --test tests/living-location.test.cjs tests/location-context.test.cjs
python3 -B -m unittest discover -s tools -p test_location_extract.py
```

Ohne die beiden Kartenauszüge prüft `node tools/location-art-atlas.cjs "$MODUL"` nur die Zuordnung zum bestehenden Atlas und die Version. Für eine vollständige Neuberechnung sind die Straßen-, Umgebungs- und Gemeindedaten erforderlich. Nur den fertigen Atlas und die zugehörige Direktive ausliefern. In der Browserprüfung bekannte und unbekannte Umrisse, verspätete Antworten, Außenansicht, Beitritt und beide Farbmodi prüfen.

## Einmalige Pflege je Ort

Die Ortsliste berücksichtigt auch die festen Einträge aus install/LocationRegistry.php und install/InstallPeine.php. Bei abweichenden alten Mittelpunkten von Garage, Rathaus & Bürgerbüro und Standesamt in Peine bleiben die alten Koordinaten als eigene Zuordnungen erhalten. Hier gilt eine Markierung im richtigen Umfeld, bis die Hülle zweifelsfrei zugeordnet ist. Die Linien um ein Gebäude sind keine Grenze für den Chatzutritt.

Für einen neuen Ort den öffentlichen Ortspunkt und die freigegebene Geometrie im jeweiligen Katalog prüfen, den Offline-Ablauf oben wiederholen und das Ergebnis bei „Ort entdecken“ mit der Quelle vergleichen. Bei Gelände mit mehreren Gebäuden nur geprüfte Quellobjekte in location-sites.json eintragen. Markierungen bei uneindeutigen Treffern erhalten. Neue oder verschobene Orte außerhalb der vorhandenen Auszüge benötigen einen passenden Kartenausschnitt. Eine Änderung am Server allein aktualisiert den ausgelieferten Atlas nicht.

Gebäude, Wege, Gewässerflächen und Gewässerlinien aus dem [Niedersachsen-Auszug vom 1. Januar 2027](https://download.geofabrik.de/europe/germany/niedersachsen/niedersachsen-270101-free.gpkg.zip) von [Geofabrik](https://download.geofabrik.de/europe/germany/niedersachsen.html), © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), ODbL 1.0. Nur die benötigten Ausschnitte werden vereinfacht, Gelände und Wasser getrennt gezeichnet. Der Browser lädt den versionierten Atlas vom eigenen Server und verwendet ihn bei weiteren Ortswechseln wieder. Keine externen Kartenaufrufe und keine Übertragung des eigenen Standorts durch die Grafik.
