# 30-km-Suche: Bezugspunkte und Standortprüfung

Stand der Quellenprüfung: 29. November 2026.

## Bedeutung des Radius

Gesucht wird in der Vereinigung von fünf Kreisen mit jeweils **30 km Luftlinie ab einem festen Stadtmittelpunkt**: Weinheim, Viernheim, Mannheim, Heidelberg und Berlin. Dies ist weder eine Fahrstrecke noch ein 30-km-Puffer um die Stadtgrenze. Eine Berliner Adresse allein ist deshalb kein Einschlusskriterium. Ein Kino mit Berliner Postanschrift kann mehr als 30 km vom gewählten Berliner Bezugspunkt entfernt sein.

Die Distanz wird mit der Haversine-Formel und einem mittleren Erdradius von 6.371,0088 km berechnet. Die unveränderte Distanz wird mit `<= 30` verglichen; die Rundung für die Anzeige erfolgt erst danach. Eine numerische Toleranz von `1e-8` km gleicht ausschließlich Rundungsrauschen aus. Ein rechnerischer Punkt genau auf der Grenze wird eingeschlossen, ein Punkt bei 30,0001 km ausgeschlossen. Das ist eine sphärische Entfernungsberechnung anhand veröffentlichter Standortangaben, keine Vermessung des Eingangs.

## Reproduzierbare Stadtmittelpunkte

Alle fünf Punkte stammen aus den öffentlich von Kinoheld verwendeten `City`-Daten. Sie wurden mit der unten genannten Abfrage abgerufen. Die Verwendung einer einheitlichen Quelle macht die Bezugspunkte nachvollziehbar; andere Kartenanbieter können einen leicht abweichenden Stadtmittelpunkt wählen.

| Suchzentrum | Breitengrad | Längengrad | Kinoheld-Orts-Slug |
| --- | ---: | ---: | --- |
| Weinheim | 49.548302 | 8.666110 | `weinheim-bergstrasse` |
| Viernheim | 49.541698 | 8.578610 | `viernheim` |
| Mannheim | 49.488300 | 8.464720 | `mannheim` |
| Heidelberg | 49.407700 | 8.690800 | `heidelberg` |
| Berlin | 52.524681 | 13.405350 | `berlin` |

Quelle: https://next-live.kinoheld.de/graphql

Beispielabfrage, ohne Benutzerkonto oder API-Schlüssel:

```graphql
query {
  weinheim: city(urlSlug: "weinheim-bergstrasse") { name latitude longitude }
  viernheim: city(urlSlug: "viernheim") { name latitude longitude }
  mannheim: city(urlSlug: "mannheim") { name latitude longitude }
  heidelberg: city(urlSlug: "heidelberg") { name latitude longitude }
  berlin: city(urlSlug: "berlin") { name latitude longitude }
}
```

Weinheim wurde zusätzlich über `cities(search: "Weinheim", first: 10)` eindeutig von Gau-Weinheim unterschieden. Der Datensatz heißt `Weinheim (Bergstraße)`, ID `14923`. Ein frei erfundener oder unvollständig passender Ortsname wird nicht geokodiert.

## Geodaten der tatsächlichen Kinos

Vorrang haben Koordinaten des konkreten Kinostandorts:

1. Kinoheld liefert `cinema { latitude longitude street city { name latitude longitude } }` innerhalb derselben Vorstellungsabfrage. Die Felder des Kinos und die Felder seiner Gemeinde dürfen nicht vertauscht werden.
2. Kinoprogramm.com liefert auf den Film-Stadt-Seiten Kartenmarker mit `data-city-map-marker`, `data-lat`, `data-lon`, `data-name` und `data-url`. Der Marker wird über Kino-ID beziehungsweise eindeutig zugeordneten Kinonamen dem Vorstellungsblock zugeordnet, nicht bloß über die Stadt.
3. Für die bekannten direkten Programmquellen gibt es geprüfte Standortdaten und Korrekturen in `lib/cinema/geo.ts`.

Beispiel für tatsächlich beobachtetes Kinoprogramm.com-Markup:

```html
<span data-city-map-marker
      data-lat="50.318298339844"
      data-lon="11.915800094604"
      data-name="Central-Kino"
      data-url="/kino/hof/centralkino-32794?datum=2026-12-12"></span>
```

Quelle des Beispiels: https://www.kinoprogramm.com/kino/hof/film/bohemian-rhapsody-346674

Die Entdeckung weiterer Orte erfolgt über die landesweite Film- und Kinoabfrage. Es gibt **keine handgeschriebene Liste vermeintlich benachbarter Städte**, mit der Orte ein- oder ausgeschlossen werden.

## Fehlende und ungenaue Koordinaten

`GeoLocation.precision` unterscheidet `cinema` und `municipality`.

- `cinema`: Die Quelle ordnet den Punkt einem konkreten Veranstaltungsort zu. Der Radius entscheidet `inside` oder `outside`.
- `municipality`: Nur der Gemeindemittelpunkt ist vorhanden. Die errechneten Entfernungen sind Schätzwerte. Das Ergebnis bleibt **`unverified`**, selbst wenn dieser Mittelpunkt innerhalb eines Suchkreises liegt. Ein außerhalb liegender Gemeindemittelpunkt beweist ebenso wenig, dass jedes Kino der Gemeinde außerhalb liegt.
- Fehlende, leere, ungültige oder nicht endliche Werte ergeben **`unverified`**. `null`, leere Strings und boolesche Werte werden niemals zu Null-Koordinaten umgewandelt.

Ungeklärte Kandidaten sind separat sichtbar zu halten. Sie dürfen weder als sicher passende Vorstellung noch als erfolgreich ausgeschlossener Treffer gezählt werden. Die Anwendung soll bei Gemeindeentfernungen „ca.“ anzeigen und den offenen Standortstatus erhalten.

## Überschneidungen und Duplikate

Für einen Kinostandort wird die Distanz zu allen fünf Zentren berechnet. `matchedCenters` enthält sämtliche passenden Kreise, `distanceByCity` die jeweiligen Entfernungen. Ein Kino im Rhein-Neckar-Raum kann so zu mehreren Zentren gehören. Die Vorstellung wird trotzdem nur einmal gespeichert und angezeigt. Die Zentrenliste ist Filtermetadatum, keine Anweisung, mehrere Kopien der Vorstellung zu erzeugen.

## Bekannte veraltete Anbieterkoordinaten

Bei der Prüfung wurden konkrete Widersprüche gefunden:

- Das Karlstorkino befindet sich heute am Marlene-Dietrich-Platz 3 in der Heidelberger Südstadt. Einige Aggregatoren lieferten weiterhin den früheren Standort in der Altstadt. Aktuelle offizielle Anfahrt: https://www.karlstorbahnhof.de/anfahrt/ ; aktuelle Kinoadresse: https://karlstorkino.de/index.php?Document=10&RUBRIK=8
- Das Arsenal eröffnete am 3. Mai 2026 in der Plantagenstraße 30 in Berlin-Wedding. Kinoheld lieferte noch den früheren Potsdamer-Platz-Punkt. Auch die geprüfte Besucherkarten-Koordinate von visitBerlin passte nicht zur neuen Adresse. Deshalb gilt für diesen bekannten Fall die geprüfte Korrektur. Offizielle Umzugs- und Eröffnungsquelle: https://www.arsenal-berlin.de/institut/ein-kino-entsteht/

Die Korrekturen greifen nur bei eindeutigem Kinonamen **und** tatsächlicher Stadt. Ein `Odeon` in Mannheim darf beispielsweise niemals die Position eines gleichnamigen Berliner Kinos erhalten. Gruppenseiten wie Yorck oder Gloria/Kamera bekommen keinen einzigen pauschalen Standort.

## Geprüfte direkte Veranstaltungsorte

Die folgende Tabelle ist der Datenbestand von `VERIFIED_VENUE_GEO`. Die verlinkten OpenStreetMap-Objekte bezeichnen das konkrete Kino beziehungsweise dessen Gebäude. Die Namen und aktuellen Adressen wurden mit den direkten Programm- und Kontaktseiten abgeglichen. Bei flächigen Objekten ist der Punkt ein repräsentativer Gebäudepunkt; beim Cinema Augustinum ist dies das Augustinum-Gebäude mit dem öffentlichen Kinosaal, keine separat vermessene Saaltür. Für einen 30-km-Umkreis ist diese Genauigkeit verwendbar, sie verspricht keine metergenaue Eingangsnavigation.

| Stadt | Kino | Breitengrad | Längengrad | Geodatenquelle |
| --- | --- | ---: | ---: | --- |
| Weinheim | Modernes Theater | 49.5494671 | 8.6723736 | [OSM-Kino](https://www.openstreetmap.org/node/128450047) |
| Viernheim | KINOPOLIS Rhein-Neckar | 49.5280002 | 8.5669712 | [OSM-Gebäude](https://www.openstreetmap.org/way/71130359) |
| Mannheim | Cineplex Mannheim | 49.4836677 | 8.4717520 | [OSM-Gebäude](https://www.openstreetmap.org/way/1165166087) |
| Mannheim | Planken Lichtspiele | 49.4867519 | 8.4693030 | [OSM-Kino](https://www.openstreetmap.org/node/2062773147) |
| Mannheim | Odeon | 49.4920012 | 8.4625850 | [OSM-Kino](https://www.openstreetmap.org/node/823457242) |
| Mannheim | Cinema Quadrat | 49.4918043 | 8.4697252 | [OSM-Kino](https://www.openstreetmap.org/node/879389986) |
| Heidelberg | Luxor Filmpalast | 49.4056545 | 8.6666233 | [OSM-Gebäude](https://www.openstreetmap.org/way/266580534) |
| Heidelberg | Gloria & Gloriette | 49.4116785 | 8.7073149 | [OSM-Kino](https://www.openstreetmap.org/node/1965123483) |
| Heidelberg | Die Kamera | 49.4154426 | 8.6922667 | [OSM-Kino](https://www.openstreetmap.org/node/369999801) |
| Heidelberg | Karlstorkino, Südstadt | 49.3868694 | 8.6809909 | [OSM-Kino](https://www.openstreetmap.org/node/10128888666) |
| Heidelberg | Cinema Augustinum | 49.3633122 | 8.7017443 | [OSM-Gebäude](https://www.openstreetmap.org/way/105890139) |
| Berlin | Babylon, Mitte | 52.5258989 | 13.4114358 | [OSM-Kino](https://www.openstreetmap.org/node/256754256) |
| Berlin | Brotfabrik | 52.5525596 | 13.4305846 | [OSM-Kino](https://www.openstreetmap.org/node/447078290) |
| Berlin | Arsenal, Wedding | 52.5463041 | 13.3662652 | [OSM-Kino](https://www.openstreetmap.org/node/13763655009) |

Aktuelle Betreiberadressen wurden unter anderem über [Modernes Theater](https://www.kinoweinheim.de/pages/kontakt/anfahrt-lage.php), [Cineplex Mannheim](https://www.cineplex.de/mannheim/cineplex-mannheim/infos-und-preise), [Planken](https://www.kino-mannheim.de/kontakt), [Odeon](https://www.atlantis-kino.de/kontakt), [Cinema Quadrat](https://cinema-quadrat.de/kontakt-anfahrt/), [Gloria/Kamera](https://www.gloria-kamera-kinos.de/de/kontakt), [Karlstorbahnhof](https://www.karlstorbahnhof.de/anfahrt/), [Augustinum](https://augustinum.de/heidelberg/kultur-und-aktivitaeten/veranstaltungskalender/) und [Arsenal](https://www.arsenal-berlin.de/institut/ein-kino-entsteht/) geprüft. Google-Maps-Links mit einer Kameramittelpunkt-Koordinate (`@…`) wurden nicht als Kinoposition übernommen.

Geodaten: © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Die 14 Punkte wurden einmalig über die öffentliche OSM-Suche ermittelt; die Anwendung führt keine Geokodierung pro Seitenbesuch aus. Auch zukünftige automatische Funde können durch die Koordinaten aus Kinoheld beziehungsweise Kinoprogramm.com bewertet werden, ohne diese Tabelle zu erweitern.

## Exporte und Prüfung

`lib/cinema/geo.ts` stellt `SEARCH_RADIUS_KM`, `SEARCH_CENTERS`, `coordinatePair`, `geoLocation`, `haversineKm`, `assessRadius` und `searchCenterFallback` bereit. `OFFICIAL_CINEMA_COORDINATES` enthält nur einzelne physische Veranstaltungsorte und darf einen ausdrücklich anders benannten Veranstaltungsort nicht überschreiben. `lookupVenueGeo(kinoname, tatsächlicheStadt)` und `VENUE_GEO_OVERRIDES` sind nach Stadt **und** Namen indiziert und korrigieren bekannte alte Anbieterstandorte. `VERIFIED_VENUE_GEO` enthält die Originalnamen, Aliasse und Quellzuordnung.

Die Gruppen-IDs `heidelberg-gloria`, `berlin-yorck` und `berlin-portal` haben bewusst keinen Standortstandard. Gloria/Gloriette und Kamera lassen sich nur anhand der jeweiligen Kinonamen oder der einzelnen IDs `heidelberg-gloria-gloriette` und `heidelberg-kamera` zuordnen.

Für den Quellenfilter gibt es getrennt davon `SOURCE_VENUE_COORDINATES` und `coveredSourceCenters(sourceId)`. Die Gloria/Kamera-Quelle enthält darin beide tatsächlich bekannten Veranstaltungsorte. Ihre Quellenabdeckung ist die Vereinigung der Suchkreise dieser Orte; die Gruppe erhält weiterhin keinen Punkt für einzelne Vorstellungen. Unbekannte Kinogruppen liefern eine leere Abdeckungsliste, sodass der Aufrufer ihre Unsicherheit erhalten kann.

### Zusätzliche automatische Programmzuordnung

`adapters/extra.ts` liest beide offiziellen [Gloria/Gloriette](https://www.gloria-kamera-kinos.de/de/programm-tickets/gloria-gloriette-altstadt)- und [Kamera](https://www.gloria-kamera-kinos.de/de/programm-tickets/kamera-neuenheim)-Programmseiten. Deren öffentlich eingebettete Kinoheld-Widgets identifizieren die Kinos `597` (Gloria/Gloriette) und `640` (Kamera). Die Abfrage überprüft beide Namen und Städte erneut und liest die vollständigen veröffentlichten Filmgruppen mit datierten Vorstellungen, einschließlich Pagination. Die Kennung `ref=597` bezeichnet die Einbettung und ist kein Beleg dafür, dass Kamera im Gloria-Gebäude liegt.

Der [Arsenal-Kalender](https://www.arsenal-berlin.de/kalender/) veröffentlicht seinen Datenendpunkt `https://www.arsenal-berlin.de/api/v1/search/calendar/` im HTML. Der Adapter liest alle paginierten Einträge innerhalb des Abruflimits und vergleicht eindeutige Datensatz-IDs mit der angegebenen Gesamtzahl. Die sichtbare Datumszeile enthält kein Jahr; ein tatsächlicher Treffer wird deshalb ausschließlich mit dem eigenen verlinkten iCalendar-Datensatz übernommen. Dessen `DTSTART` liefert Jahr, Uhrzeit und Zeitzone. Andere Veranstaltungsorte übernehmen weder die Berliner Stadtzuordnung noch die Arsenal-Koordinaten. Fehlende Filmtitel werden über das eigene Kalender-`SUMMARY` nachgelesen; bleiben sie auch dort unbekannt, bleibt die Quelle eingeschränkt.

Live-Prüfung am 29.11.2026: Die Gloria/Kamera-Abfrage enthielt 28 Filmgruppen und 36 zukünftige Vorstellungen, ohne Bohemian-Rhapsody-Termin. Der Arsenal-Kalender lieferte 52 Einträge auf fünf Seiten. Mindestens ein Eintrag lieferte keinen zuverlässig lesbaren Filmtitel; dies wird als Einschränkung erhalten und nicht in eine sicher leere Filmsuche umgedeutet. Die 30-km-Bewertung erfolgt anschließend zentral im Dienst.

`scripts/test-geo.mjs` prüft die geografischen Entscheidungen unabhängig von den Programmparsern: exakt 30 km; knapp innerhalb; knapp außerhalb ohne vorzeitige Rundung; ein Veranstaltungsort in einer Nachbargemeinde; überschneidende Rhein-Neckar-Kreise; ein als „Berlin“ benanntes Kino außerhalb des Kreises; Gemeindepunkte ohne Kinoposition; fehlende und ungültige Koordinaten; numerisch stabile Berechnung antipodaler Punkte; ortsgebundene Standortkorrekturen; keine pauschalen Koordinaten für Kinogruppen.

