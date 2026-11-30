# Kinodaten: Quellen, Abdeckung und Prüfung

## Erweiterung vom 30. November 2026

Die Suche enthält jetzt zusätzlich 67 einzeln überprüfte Kinoprogramme aus dem
öffentlichen Kinoheld-Programmangebot und die fünf offiziellen CineStar-Programme
von CUBIX, Tegel, Hellersdorf, KulturBrauerei und Wildau. Bensheim und Walldorf
werden außerdem direkt über die vollständigen Luxor-Programme gelesen.

Der zusätzliche Katalog steht mit Anbieter-ID, Name, tatsächlichem Ort,
Kinokoordinaten und Quellenlink in `lib/cinema/adapters/nearby.ts`. Er umfasst
unter anderem Hemsbach, Hirschberg, Speyer, Biblis, Frankenthal, Ketsch,
Limburgerhof, Erbach, Grünstadt, Neustadt, Sinsheim sowie Oranienburg, Bernau,
Kleinmachnow, Erkner, Falkensee, Potsdam und Königs Wusterhausen. Entscheidend
ist immer der ungerundete Abstand zum tatsächlichen Kinostandort.

Verzeichnisdaten alleine wurden **nicht** als geprüfte Programme gezählt:
Die öffentlichen `cinemas`-Daten enthalten auch alte, geschlossene, doppelte,
mobile oder falsch verortete Einträge. Aufgenommen wurden nur Standorte mit
positiv bestätigten zukünftigen, datierten Programmen. Veraltete oder unklare
Standorte wie die alte Sinema-Transtopia-Position wurden ausgeschlossen.
`isBookable` bezeichnet die Ticketbuchung über den Anbieter und ist kein
Nachweis, ob Programmdaten verfügbar sind.

Bei jedem neuen Suchlauf werden bis zu acht einzelne Programme in einer
öffentlichen GraphQL-Anfrage gebündelt. Die äußeren Filmgruppen werden
paginiert; ein nicht vollständig gelesenes oder aktuell leeres Programm bleibt
`review`. Ein vollständig gelesenes, datiertes Programm ohne den gesuchten
Film kann als `checked` gelten. Jede Kinoprüfung bekommt einen eigenen echten
Start- und Abschlussstatus. Die Livesichtung des tatsächlichen Adapters am
30. November bestätigte alle 67 Programme mit neun HTTP-Abfragen.

Primärquellen:

- Öffentliche Kinoheld-Daten: https://next-live.kinoheld.de/graphql
- Offizielle CineStar-Kinodaten: https://www.cinestar.de/api/cinema/
- Beispiel eines offiziellen Programms: https://www.cinestar.de/api/cinema/3/show/
- Ziel-Filmmetadaten bei CineStar: https://www.cinestar.de/api/movie/15714/
- Luxor Bensheim: https://bensheim.luxor-kino.de/de/programm?date=all
- Luxor Walldorf: https://walldorf.luxor-kino.de/de/programm?date=all

Die Oberfläche nennt ausdrücklich **Programmquellen**. Die fünf Stadtzeilen
eines überregionalen Verzeichnisses werden nur einmal gezählt. Damit wird aus
einem einzigen Verzeichnis keine scheinbare Anzahl verschiedener Kinos.
„Termine neu laden“ umgeht den Ergebnis-Cache bei jedem Klick; nur automatische
Aufrufe dürfen einen bis zu 15 Minuten alten Stand verwenden.

Recherche und technische Prüfung: 29. November 2026, Zeitzone Europe/Berlin.

## Ergebnis der Erstprüfung (vor der Umkreiserweiterung)

Für **Bohemian Rhapsody (2018)** wurde bei der Erstprüfung keine künftige Vorstellung in Weinheim, Viernheim, Mannheim, Heidelberg oder Berlin bestätigt. Dies ist kein Beleg dafür, dass es dort auf unbestimmte Zeit keine Vorstellungen geben wird. Der veröffentlichte Programmhorizont ist je nach Kino unterschiedlich; Sondervorstellungen können später hinzukommen.

Die öffentlich erreichbare Kinoheld-Abfrage lieferte für den Film vier eindeutig datierte Vorstellungen: Capitol-Kino Plauen am 5. und 6. Dezember 2026, jeweils 16:45 Uhr, sowie Central-Kino Hof am 12. Dezember um 19:45 Uhr und 13. Dezember um 16:45 Uhr. Diese Kinos liegen weit außerhalb aller fünf Suchkreise und dürfen deshalb nicht als Treffer der regionalen Suche erscheinen. Die Datensätze dienten als echte positive Kontrolle für die Erkennung von Film, Ort und Uhrzeit.

Kinoprogramm.com ergänzte bei der nationalen Filmliste Hamburg. Alle fünf unten verlinkten Stadtseiten lieferten beim direkten HTTP-Abruf ausdrücklich keine hinterlegten zukünftigen Spielzeiten. Die Erstprüfung wird nicht als dauerhafter Spielplan gespeichert; maßgeblich ist jeweils eine neue erfolgreiche Abfrage.

## Erweiterung auf 30 km

Die fünf Städtenamen sind jetzt Suchmittelpunkte. Vorstellungen in Nachbargemeinden werden anhand der tatsächlichen Kinokoordinaten aufgenommen, wenn die Luftlinie zu mindestens einem Mittelpunkt höchstens 30 km beträgt. Ein Stadtname allein entscheidet weder über Aufnahme noch Ausschluss. Auch ein Kino mit Ortsangabe Berlin muss die Entfernungsprüfung bestehen. Herkunft der Punkte, genaue Grenzen und fehlende Koordinaten sind in [geo.md](geo.md) dokumentiert.

Die automatische Suche nutzt überregionale Filmverzeichnisse, damit Nachbarorte nicht an einer fest vorgegebenen Ortsliste scheitern. Der angezeigte Status beschreibt immer die auswertbaren veröffentlichten Daten des jeweiligen Anbieters, nicht eine Garantie für sämtliche Kinos in der Region.

## Datenquellen für die automatische Suche

### Kinoheld: öffentlich genutzte Programmschnittstelle

- Filmseite: https://www.kinoheld.de/film/bohemian-rhapsody
- Öffentlicher GraphQL-Endpunkt der Webseite: https://next-live.kinoheld.de/graphql
- Film-ID: `10842`.
- Der beim Aufbau geprüfte Datensatz trägt den Titel `Bohemian Rhapsody` und `productionYear: "2018"`.
- Die öffentlich ausgelieferten Frontend-Abfragen `FetchShowGroupsForMoviePlaytimes` und `FetchCinemasForMovieCards` wurden verwendet, um das Datenformat zu prüfen. Die Abfrage benötigt derzeit keinen Schlüssel. Es handelt sich nicht um eine vertraglich garantierte, dokumentierte Fremdnutzungs-API.
- HTTP-Methode: POST; JSON-Inhalt `{ "query": "…", "variables": { … } }`; `Content-Type: application/json`, `Accept-Language: de`.
- Erforderliche Ergebnisfelder: Kinoname, Stadt, Filmname/Jahr, `beginning` als ISO-Zeitstempel mit Offset, Originalquelle und gültiger Ziel-Link.

Geprüfte minimale Abfrage:

```graphql
query {
  showGroups(movieId: "10842", first: 100, page: 1) {
    paginatorInfo { hasMorePages currentPage }
    data {
      uuid
      name
      urlSlug
      movie { title productionYear }
      cinema {
        id name urlSlug latitude longitude
        city { name urlSlug latitude longitude }
      }
      shows {
        data {
          id
          name
          urlSlug
          deeplink
          beginning
          flags { name code description }
          cinema {
            id name urlSlug street latitude longitude
            city { name urlSlug timezone latitude longitude }
          }
        }
      }
    }
  }
}
```

Das Kinoheld-Frontend verwendet bei fehlendem `deeplink` unter anderem das Muster `https://www.kinoheld.de/kino/{cityUrlSlug}/{cinemaUrlSlug}/vorstellung/{showUrlSlug}`. Hier muss `show.urlSlug` verwendet werden, nicht die globale numerische `show.id`. Ein Kino- oder Film-Programmlink ist ein zulässiger Rückfall, darf aber nicht als bereits gebuchtes Ticket dargestellt werden.

Eine zusätzliche Abfrage `cinemasForMovie(movieId: "10842", first: 100, page: 1)` liefert `paginatorInfo { total hasMorePages }` und die Kinos mit diesem Film. Seitengrenzen dürfen nicht stillschweigend als vollständige Ergebnisliste interpretiert werden.

Die öffentliche Schemaabfrage bestätigte für `shows` den nicht paginierten Typ `ShowListWrapper` mit `data` und `filterOptions`. Er akzeptiert keine verschachtelten `first`- oder `paginatorInfo`-Argumente. Die äußeren `showGroups` werden dagegen seitenweise eingelesen; ist nach dem begrenzten Abruf `hasMorePages` noch wahr, wird die Quelle als unvollständig gekennzeichnet.

### Kinoprogramm.com: zweite, breitere Film- und Stadtsuche

Nationale Filmliste:

https://www.kinoprogramm.com/kinofilm/bohemian-rhapsody-346674

| Stadt | Exakte Stadt-Film-Seite |
| --- | --- |
| Weinheim | https://www.kinoprogramm.com/kino/weinheim/film/bohemian-rhapsody-346674 |
| Viernheim | https://www.kinoprogramm.com/kino/viernheim/film/bohemian-rhapsody-346674 |
| Mannheim | https://www.kinoprogramm.com/kino/mannheim-universitaetsstadt/film/bohemian-rhapsody-346674 |
| Heidelberg | https://www.kinoprogramm.com/kino/heidelberg-neckar/film/bohemian-rhapsody-346674 |
| Berlin | https://www.kinoprogramm.com/kino/berlin/film/bohemian-rhapsody-346674 |

Alle fünf URLs wurden direkt per HTTP erfolgreich geprüft. Achtung: `mannheim` ist hier nicht der richtige Orts-Slug und lieferte einen 404-Fehler; korrekt ist `mannheim-universitaetsstadt`.

Technische Struktur der erfolgreich geprüften positiven Stadtseite für Hof:

- Kinoblock: `data-city-film-cinema`, `data-cinema-id`, `data-name`.
- Link und Ortsname: `a[data-city-film-cinema-link]`, beispielsweise `Central-Kino in Hof: Bohemian Rhapsody`.
- Tagesblock: `data-city-film-date-group="2026-12-12"`.
- Vorstellung: `data-city-film-showing`, `data-time="19:45"`, `data-version="standard"`.
- Einträge ohne `data-city-film-showing` sind keine Vorstellung.
- Die Seite kann zusätzliche Kinos im Umkreis enthalten. Deshalb werden Kinoname, tatsächliche Gemeinde und die zugehörigen Kartenmarkierungen mit `data-lat` und `data-lon` ausgewertet. Der Stadtname im Seitentitel allein genügt nicht.
- Die JSON-LD-Daten der geprüften Seiten enthalten Film- und Seitendaten, aber keine vollständigen Ereignisdatensätze. Ein Kinostartdatum ist keine aktuelle Vorstellungszeit.
- Bei keinen gespeicherten Terminen erschien der ausdrückliche Seitenstatus „Aktuell keine Vorstellungen“. Die Kalenderoptionen der Suchfilter sind keine Termine.
- Die Seite zeigt normalerweise die laufende und folgende Woche, kann jedoch zur nächsten bekannten Vorstellung springen. Daraus folgt keine garantierte Abdeckung der nächsten Monate.

## Direkte regionale Programmquellen

Diese Liste erfasst die recherchierten regulären Kinos und Programmhäuser. Ein Kinoverzeichnis oder eine reine Startseite bedeutet nicht automatisch, dass dessen gesamter Spielplan erfolgreich ausgelesen wurde.

| Stadt | Kino / Programmanbieter | Offizielle Programmquelle | Beobachtung bei Recherche |
| --- | --- | --- | --- |
| Weinheim | Modernes Theater | https://kinoweinheim.de/pages/programm/aktuelles-programm.php | Serverseitig lesbares aktuelles Programm; weitere Programmwoche über die Navigation. |
| Viernheim | KINOPOLIS Rhein-Neckar | https://www.kinopolis.de/vi/programm/woche | Umfangreicher serverseitiger Wochenplan; korrekter Standortcode `vi`, nicht `rn`. |
| Mannheim | Cineplex Mannheim | https://www.cineplex.de/mannheim/programm | Die öffentlich eingebetteten Filmdaten und Vorstellungen werden über Film-ID, Produktionsjahr und Buchungs-ID zugeordnet. |
| Mannheim | Planken Lichtspiele | https://www.kino-mannheim.de/programm | Der eingebettete JSON-Spielplan `programm` enthält Titel, Tage, Uhrzeiten und Buchungslinks und wird automatisch ausgelesen. |
| Mannheim | Odeon / Atlantis-Programmanbieter | https://www.atlantis-kino.de/programm | Derselbe strukturierte Spielplan wie bei Planken. Die tatsächliche Spielstätte im Programmeintrag wird berücksichtigt; gemeinsame Anbieter bedeuten nicht denselben Standort. |
| Mannheim | Cinema Quadrat | https://cinema-quadrat.de/ | Die öffentliche WordPress-Terminliste `/wp-json/wp/v2/showtime` liefert paginierte Filmvorstellungen mit Datum und Uhrzeit. |
| Heidelberg | Luxor-Filmpalast | https://heidelberg.luxor-kino.de/de/programm?date=all | Umfangreicher serverseitiger Plan mit strukturierten Frontend-Daten. |
| Heidelberg | Gloria, Gloriette und Die Kamera | https://www.gloria-kamera-kinos.de/ | Die offiziellen Widgets identifizieren zwei konkrete Kinoheld-Standorte. Beide Programme werden automatisch ausgelesen, mit getrennten Kinopositionen. |
| Heidelberg | Karlstorkino | https://www.karlstorkino.de/ | Alle 64 beobachteten Titelzeilen der sichtbaren Programmtabelle werden abgeglichen. Die kürzere JSON-LD-Vorschau allein reicht nicht; bei passenden Filmen werden auch die offiziellen Detailseiten gelesen. Ein früherer Probeabruf hatte 410 geliefert. |
| Heidelberg | Cinema Augustinum | https://augustinum.de/heidelberg/kultur-und-aktivitaeten/veranstaltungskalender/ | Öffentliche Kulturveranstaltungen einschließlich Filmvorstellungen; serverseitig lesbar. |

Die Stadt Mannheim verweist auf Cinema Quadrat, Atlantis/Odeon, Cineplex und Planken Lichtspiele:

https://www.mannheim.de/de/kultur-erleben/film/kinos-in-mannheim

Die Reihe „Atlantis Programm im Planken“ ist direkt beim Betreiber ausgewiesen:

https://www.kino-mannheim.de/reihe/S20/Atlantis_Programm_im_Planken

Das Augustinum beschreibt seine Veranstaltungen ausdrücklich als öffentlich; Gäste von außerhalb sind willkommen:

https://augustinum.de/heidelberg/kultur-und-aktivitaeten/

## Ergänzende automatische Programmformate

Die direkten Adapter prüfen die tatsächlich veröffentlichte Programmstruktur. Eine erreichbare Filmseite allein ist kein erfolgreicher vollständiger Abgleich. Bei geändertem Format, unvollständigen Einträgen, nicht vollständig gelesener Pagination oder veralteten Daten bleibt der Status eingeschränkt.

- **Planken und Odeon:** verschachtelter JSON-Spielplan `programm`, einschließlich Formatvarianten und Buchungslinks. Die im Eintrag benannte Spielstätte hat Vorrang vor einem gemeinsamen Anbieterlabel.
- **Babylon:** datierte, serverseitig gerenderte Programmzeilen; eine reine Archivbeschreibung wird nicht als Vorstellung akzeptiert.
- **Yorck:** öffentliche Next-Programmdaten mit Filmen, Sessions und tatsächlichen Kinostandorten. Der aktuelle Build-Identifier wird bei jedem vollständigen Abruf neu aus der Filmseite gelesen.
- **Cinema Quadrat:** paginierte `showtime`-Datensätze. Die Bedeutung des Datumsfelds wurde mit dem offiziellen [Dezemberprogramm 2026](https://cinema-quadrat.de/wp-content/uploads/2026/11/Programmflyer-CQ-Dezember-2026_web.pdf) abgeglichen: *Diya – Blutgeld* am 1. Dezember um 17:30 Uhr stimmt mit dem gedruckten Spielplan überein.
- **Brotfabrik:** öffentliche WordPress-Events-Suche unter `/wp-json/tribe/events/v1/events`, mit Filmsuche, Startdatum und ausdrücklichen Gesamtzahlen. Ein leerer Suchtreffer wird nur bei einem bestätigten, vollständigen leeren Ergebnis akzeptiert. Nichtkinoprogramme werden ausgeschlossen.
- **Arsenal:** offizieller Kalender unter `/kalender/` und dessen deklarierte paginierte Schnittstelle `/api/v1/search/calendar/`. Bei passenden Filmen wird das verknüpfte iCalendar-Ereignis für ein vollständiges Datum mit Jahr und Uhrzeit gelesen. Abweichende Veranstaltungsorte erhalten nicht pauschal die Position des Arsenal-Kinos.
- **Gloria/Gloriette und Kamera:** die zwei offiziellen Programmseiten bestätigen ihre Kinoheld-Widget-Verknüpfungen. Die Programme der veröffentlichten Kino-IDs `597` und `640` werden gemeinsam ausgelesen, die tatsächlichen Veranstaltungsorte bleiben getrennt.
- **KINOPOLIS:** datierte Vorstellungs-IDs im Wochenprogramm und zusätzliche Vorverkaufsseite; Film- und Vorstellungsdaten bleiben jeweils im zugehörigen Block.
- **Luxor:** öffentlich eingebettete Film- und Vorstellungsdaten werden über die Film-ID verknüpft; abgesagte bzw. nicht geplante Vorstellungen bleiben draußen.
- **Modernes Theater:** die sieben Wochentagsspalten werden dem explizit angegebenen aktuellen Programmzeitraum zugeordnet.
- **Cinema Augustinum:** ausschließlich Filmveranstaltungen mit eigenem Titel, Kalendertag und Uhrzeit; ein Songname im Beschreibungstext anderer Veranstaltungen reicht nicht aus.

## Berlin: stadtweite Abdeckung

Berlin wird über die stadtweite Kinoprogramm.com-Suche, Kinoheld und gegebenenfalls zusätzliche offizielle Programmquellen geprüft. Eine Garantie, jede temporäre Sondervorführung zu erfassen, wäre unbelegt.

Zusätzliche offizielle Stadtübersichten:

- https://www.berlin.de/kino/_bin/
- https://www.berlin.de/kino/_bin/azkino.php
- https://www.berlin.de/kino/_bin/azfilm.php
- Suchformular: `GET https://www.berlin.de/kino/_bin/trefferliste.php?freitext=Bohemian%20Rhapsody&suche=1`

Das echte Formular der Hauptstadtseite bietet eine umfangreiche Kinosammlung, darunter Yorck-Häuser, große Ketten und unabhängige Kinos. Es umfasst auch das Umland. Der bei der Prüfung angebotene Datumshorizont war 29. November bis 2. Dezember 2026. Die index- und Verzeichnisseiten waren direkt erreichbar, die ausgefüllte Such-URL lieferte beim direkten Test 403. Ein Fehler dieser Quelle darf deshalb nicht als „keine Vorstellung in Berlin“ ausgegeben werden.

Im offiziellen Auswahlfeld gelistete Berliner Häuser umfassen unter anderem:

Acud, Adria, Arsenal, Astra-Filmpalast, B-ware! Ladenkino, Babylon, Babylon Kreuzberg, Bali, Blauer Stern, BrotfabrikKINO, Bundesplatz-Kino, Capitol Dahlem, Casablanca, Central, Cinema Paris, CinemaxX Berlin, CineMotion Hohenschönhausen, Cineplex Alhambra, Cineplex Neukölln Arcaden, Cineplex Spandau, Cineplex Titania, CineStar Hellersdorf, CineStar Cubix, CineStar Tegel, City Kino Wedding, Colosseum, Cosima, Delphi Filmpalast, Delphi LUX, Eva-Lichtspiele, Filmkunst 66, Filmrauschpalast, Filmtheater am Friedrichshain, fsk, Hackesche Höfe Kino, Il Kino, International, Kant Kino, Kino & Bar in der Königstadt, Kino im Kulturhaus Spandau, KulturBrauerei, Intimes, Spreehöfe, Zukunft, KLICK, Krokodil, Lichtblick, Moviemento, Neues Off, Odeon, Passage, Rollberg, Sinema Transtopia, Sputnik Südstern, Thalia, Tilsiter-Lichtspiele, Toni & Tonino, UCI Eastgate, UCI Gropius Passagen, UCI East Side Gallery (im Verzeichnis noch unter Mercedes Platz), Union Friedrichshagen, Wolf, Xenon, Yorck/New Yorck, Z-inema, Zeiss-Großplanetarium, Zeughauskino und Zoo Palast.

Die Liste ist eine Wiedergabe der beobachteten offiziellen Verzeichnisabdeckung, keine Behauptung, dass jeder dieser Spielpläne separat und vollständig ausgelesen wurde.

## Weitere geprüfte Quellen und Grenzen

- Filmstarts verwendet für den Film die ID `185719`: https://www.filmstarts.de/kritiken/185719/kinoprogramm/
- Bekannte Stadt-IDs: Weinheim `140872`, Viernheim `140399`, Mannheim `126302`, Heidelberg `126249`.
- Muster: `https://www.filmstarts.de/kritiken/185719/kinoprogramm/in-und-um-{cityId}/`.
- Die Stadtseiten lieferten bei mehreren direkten Versuchen 403, obwohl Suchdienst-Auszüge zugänglich waren. Sie sind daher kein verlässlicher alleiniger Live-Abruf.
- Kino.de unter dem vermuteten Pfad `/film/bohemian-rhapsody-2018/kinoprogramm/` lieferte 404 und wird nicht als geprüfte Quelle behauptet.
- Yorck hat eine Filmseite unter https://www.yorck.de/filme/bohemian-rhapsody und die Film-ID `HO00000420`. Die Filmseite liefert den aktuellen öffentlichen Next-Build-Identifier. Der zugehörige öffentliche Datensatz `/_next/data/{buildId}/de/filme.json` enthält das eigentliche Programm mit Filmen und datierten Sessions. Die neue Auswertung nutzt diese Programmstruktur, nicht nur die Filmbeschreibung; Kinokoordinaten kommen aus den veröffentlichten Standortdaten.
- Cineville führt https://cineville.de/de-DE/filme/bohemian_rhapsody_2018. Eine Filmseite ohne datierte Vorstellung beweist keinen aktuellen Termin.

## Regeln für vertrauenswürdige Ergebnisse

1. Nur den Film von 2018 akzeptieren. Der gleichnamige Queen-Song in der Inhaltsangabe von „Queen Budapest“ oder anderen Filmen ist kein Treffer.
2. Eine Vorstellung braucht ein konkretes Datum, eine Uhrzeit, ein zugeordnetes Kino und eine überprüfbare Quelle. Ein regulärer Umkreistreffer benötigt zusätzlich eine belegte Kinokoordinate innerhalb von 30 km um mindestens einen Suchmittelpunkt; ungeklärte Orte werden gesondert ausgewiesen.
3. Vergangene Termine verwerfen. Insbesondere der häufig gefundene Augustinum-Termin vom 2. Oktober 2025 ist vergangen.
4. Ein Veröffentlichungsdatum, ein Jahr im Filmtitel, ein Kalenderfilter oder ein allgemeines Filmarchiv ist kein Aufführungstermin.
5. Uhrzeiten in Europe/Berlin interpretieren; Sommer- und Winterzeit berücksichtigen.
6. Fehler, Zeitüberschreitungen, unlesbare dynamische Seiten und unvollständige Seiten getrennt von erfolgreich geprüften leeren Ergebnissen anzeigen.
7. Keine erfundenen Uhrzeiten, Preise, verfügbare Plätze oder bestätigten Buchungen anzeigen.
8. Mehrere Quellen können dieselbe Vorstellung nennen. Nach Kino, Film und Beginn zusammenführen, die Quellen erhalten.
9. Bei Wiederholungsabfragen kurze Zwischenspeicherung und begrenzte parallele Anfragen nutzen; keine unbegrenzten Hintergrundabrufe.
10. Die Benutzeroberfläche soll „keine bestätigte Vorstellung gefunden“ sagen, solange die Abdeckung nicht lückenlos nachweisbar ist.

