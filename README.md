# Queen im Kino · Bohemian Rhapsody

Eine schlichte, mobile Geschenkseite für Weihnachten 2026. Druckbarer Gutschein, Queen-Musik, gemerkte Termine, Kalenderexport und eine automatische Suche nach Vorstellungen von **Bohemian Rhapsody (2018)** bis zu **30 km rund um Weinheim, Viernheim, Mannheim, Heidelberg und Berlin**. Ein Live-Fortschritt zeigt tatsächliche Quellenabrufe einschließlich Teilergebnissen und Fehlern.

## Lokal starten

Voraussetzung: Node.js 22.18+ oder Node.js 24, npm und Internetzugang.

```sh
npm ci
npm run dev
```

Die vom Entwicklungsserver ausgegebene lokale URL öffnen. Die Anwendung braucht keine API-Schlüssel und keine Datenbank. Die Geschenkseite funktioniert auch, wenn einzelne Kinoseiten vorübergehend ausfallen.

```sh
npm test
npm run typecheck
npm run build
```

`npm start` startet den gebauten Cloudflare Worker lokal. Hinweise zur Hosting-Integration und zum Starter stehen in [docs/starter.md](docs/starter.md).

## Aufbau

- `app/page.tsx`: Suche, echter Fortschritt, Filter, Gutschein, Teilen und Kalenderexport.
- `app/globals.css`: responsive Gestaltung, lokale Schriftarten und separate A4-Druckansicht.
- `app/api/screenings/route.ts`: serverseitige API. `GET /api/screenings`, optional `city=Berlin`, `refresh=1` und `stream=1` für NDJSON-Fortschritt.
- `lib/cinema/service.ts`: begrenzte parallele Abrufe, Quellenstatus, Cache und Erhalt früherer Treffer bei Quellenausfällen.
- `lib/cinema/parsers.ts`: Filmidentität, echte zukünftige Spielzeiten, Berlin-Zeitzone, JSON-LD und Anbieterformate.
- `lib/cinema/adapters/`: zusätzliche Auswertung der von Kinos veröffentlichten Programmformate.
- `lib/cinema/geo.ts`: feste Stadtmittelpunkte, belegte Kinokoordinaten und Berechnung der 30-km-Umkreise.
- `lib/cinema/refresh-policy.ts`: automatische Aktualisierung und Wiederholungsabstand bei Fehlern.
- `lib/cinema/progress-client.ts`: inkrementelles Lesen des Fortschritts; getrennte Behandlung von Cache, Abbruch und vollständigem Ergebnis.
- `lib/cinema/sources.ts`: gepflegte Liste zusätzlicher Kinoprogramme.
- `docs/sources.md`: Recherche, Quellenherkunft und Grenzen der Abdeckung.
- `docs/geo.md`: Herkunft der Koordinaten und Regeln für die Entfernungsprüfung.
- `scripts/test-*.mjs`: Schutz vor falschen Filmen, Archivdaten, unzuverlässigen Terminen und falscher Zuordnung zum Umkreis; Prüfung der Aktualisierungslogik.

## Die Live-Suche

Die Anwendung ruft Kinohelds öffentliche Filmsuche für die exakte Film-ID `10842` und die Filmsuche von Kinoprogramm.com für die Film-ID `346674` ab. Die überregionalen Filmverzeichnisse werden auch auf Vorstellungen in Nachbarorten geprüft. Zusätzlich liest sie öffentliche Kinoprogramme bzw. Programmgruppen über eigene Adapter. Die Oberfläche zählt unterschiedliche Programmquellen. Die fünf Stadtzeilen eines überregionalen Verzeichnisses werden dabei nur einmal gezählt. Einzelne Kinoverbünde können mehrere Kinos abdecken.

Die Suchaufträge bestehen aus den beiden überregionalen Verzeichnissen, direkten offiziellen Programmquellen und zusätzlich einzeln geprüften Kinoprogrammen aus dem 30-km-Umkreis. `adapters/nearby.ts` enthält einen anhand tatsächlich veröffentlichter, zukünftiger Vorstellungen geprüften Kinokatalog. Die Programme werden bei jedem manuellen Lauf erneut geladen. Je acht Kinoheld-Programme werden in einer öffentlichen GraphQL-Anfrage gebündelt; pro Kino wird trotzdem ein eigener realer Fortschrittsstatus ausgegeben. `adapters/cinestar.ts` liest die offiziellen Programme von CUBIX, Tegel, Hellersdorf, KulturBrauerei und Wildau. Bensheim und Walldorf werden zusätzlich direkt über die vollständigen Luxor-Programme geprüft. Der Server sendet beim Start und nach dem tatsächlichen Abschluss eines Adapters eine NDJSON-Zeile. Der Fortschrittsbalken zählt abgeschlossene Aufträge; erfolgreiche, teilweise lesbare und fehlgeschlagene Prüfungen bleiben getrennt. Es gibt keinen simulierten Fortschritt durch einen Timer. Ein geladenes Cache-Ergebnis startet keine erfundenen Arbeitsschritte. Eine vor dem abschließenden `result`-Ereignis unterbrochene Verbindung gilt als Fehler, niemals als leeres Suchergebnis.

Die Entfernung ist die **Luftlinie vom festgelegten Stadtmittelpunkt zum tatsächlichen Kino**, berechnet mit der Haversine-Formel. Es wird kein Standort des Besuchers abgefragt. Ein Kino bis einschließlich 30 km kann zu mehreren der fünf Suchkreise gehören. Eine Vorstellung wird trotzdem nur einmal angezeigt und bleibt unter allen passenden Stadtfiltern auffindbar. Der Vergleich erfolgt vor dem Runden; ein Kino bei 30,04 km wird nicht durch die Anzeige „30,0 km“ aufgenommen.

Koordinaten kommen aus den öffentlichen Programmdaten, Kartenmarkierungen oder belegten standortbezogenen Einträgen. Fehlt eine verlässliche Kinokoordinate, erscheint der Termin gesondert mit ungeprüfter Entfernung. Der Mittelpunkt einer Gemeinde reicht nicht als Nachweis für einen Treffer innerhalb des Umkreises.

Nur eindeutig zuordenbare, zukünftige Vorführungen mit Datum, Uhrzeit und Kino erscheinen als Termin. Eine reine Filmseite, ein Filmstartdatum von 2018 oder ein Queen-Konzert mit dem Song im Beschreibungstext reichen nicht aus. Veröffentlichte Angaben können sich ändern; beim Kino prüfen und Tickets separat buchen.

Die Quellenliste trennt drei Zustände:

1. `checked`: strukturierte Spieltermine oder ein verlässlich lesbares leeres Suchergebnis.
2. `review`: Seite erreichbar, aber kein vollständiger automatischer Abgleich möglich.
3. `unavailable`: Abruf fehlgeschlagen, blockiert oder zeitlich begrenzt.

Es gibt **keine Garantie, dass jedes Kino und jeder Sondertermin erfasst ist**. Viele Kinos veröffentlichen nur kurzfristige Programme. Die Anwendung zeigt diese Einschränkung ausdrücklich. Die offiziellen Quellen ergänzen die beiden Terminportale und lassen sich direkt öffnen.

Die Seite lädt beim Öffnen automatisch. Solange sie sichtbar geöffnet ist, prüft sie ungefähr alle 15 Minuten erneut; beim Zurückkehren zu einer veralteten Ansicht ebenso. Verdeckte Tabs, Offline-Zustände und bereits laufende Abrufe starten keine zusätzlichen Anfragen. Nach einem Fehler gilt mindestens eine Minute Abstand bis zum nächsten automatischen Versuch. Manuelle Wiederholungen haben keine solche Wartezeit.

Automatische Abfragen dürfen einen bis zu 15 Minuten alten Stand verwenden. Jeder manuelle Klick (`refresh=1`) umgeht diesen Cache vollständig und startet neue ausgehende Abfragen, auch direkt nach einer abgeschlossenen Suche. Provider-GETs verwenden dabei `cache: no-store`; die Client-URL enthält zusätzlich eine neue Laufkennung. Der Fortschrittsbalken steht direkt unter dem Neuladen-Button, und der letzte Prüfzeitpunkt enthält Sekunden. Der Produktions-Worker nutzt zusätzlich den Cloudflare-Cache. Zwischen Anfragen werden ausschließlich fertig serialisierte Ergebnisse gespeichert, keine laufenden Promises oder Antwortstreams. Jeder Suchlauf besitzt seinen eigenen Abbruchzustand. Ein abgebrochener Besuch darf nachfolgende Anfragen nicht an einen gescheiterten Suchlauf binden. Frühere zukünftige Treffer aus ausgefallenen Quellen werden als veraltet gekennzeichnet. Bei geschlossener Seite läuft kein geplanter Hintergrundauftrag; der nächste Besuch startet die Prüfung. Es gibt kein automatisches E-Mail- oder Push-Abo und keine kostenpflichtigen KI-Aufrufe.

## Persönliche Funktionen

- Der Gutschein lässt sich über den System-Druckdialog drucken oder als PDF speichern. Er ist eine persönliche Einladung, keine gekaufte Eintrittskarte.
- Der offizielle Queen-Musiklink öffnet sich in einem neuen Tab.
- Der Link zur Seite kann über das native Teilen-Menü oder die Zwischenablage geteilt werden.
- Veröffentlichte Vorstellungen lassen sich mit genauer Uhrzeit als Kalenderdatei herunterladen. Der Export ist eine unverbindliche Vormerkung ohne Ticketbuchung.
- Das Lesezeichen an echten Spielterminen merkt diese lokal.
- Brief, Essens- und Drinkplanung sind entfernt. Aus älteren lokal gespeicherten Daten werden ausschließlich gemerkte Termine übernommen.

## GitHub Pages

Repository: [kavenobiz-a11y/queen-im-kino](https://github.com/kavenobiz-a11y/queen-im-kino). Die Seitenadresse lautet [kavenobiz-a11y.github.io/queen-im-kino/](https://kavenobiz-a11y.github.io/queen-im-kino/).

Das Projekt enthält den vollständigen Quellcode für Oberfläche und Suchserver. Ein separater Build veröffentlicht dieselbe React-Oberfläche unter `/queen-im-kino/` auf GitHub Pages:

```sh
npm ci
npm run build:pages
```

Die fertigen statischen Dateien liegen in `dist-pages/`. In den Repository-Einstellungen unter **Settings → Pages → Source** wird **GitHub Actions** gewählt. Der Workflow `.github/workflows/pages.yml` prüft den Code und veröffentlicht bei jedem Push auf `main` automatisch eine neue Version. Bilder, lokale Schriftarten, Metadaten und geteilte Links berücksichtigen den Projekt-Unterpfad.

**Die Live-Suche läuft weiterhin auf dem vorhandenen Suchserver:** `https://ein-abend-mit-queen-kai.kaveno1.chatgpt.site/api/screenings`. GitHub Pages kann den serverseitigen Scraper nicht selbst ausführen. Die API erlaubt den öffentlichen, nicht authentifizierten Browserzugriff genau von `https://kavenobiz-a11y.github.io`; Fortschritt und Abbrechen funktionieren dabei weiterhin. Es wird kein API-Schlüssel in den Browser oder das Repository geschrieben.

Die optionalen Build-Variablen `PAGES_BASE_PATH`, `PAGES_API_URL` und `PAGES_SITE_ORIGIN` ändern Projektpfad, Suchdienst oder Zieladresse. Beim Wechsel auf einen anderen GitHub-Account muss dessen Origin zusätzlich im Suchserver freigegeben und der Server neu veröffentlicht werden.

## Repository und Suchserver

Das Projekt ist ein normales Git-Repository mit Lockdatei, ignorierten temporären Dateien und GitHub-Actions-Prüfungen. Es enthält keine Zugangsschlüssel. Der bestehende Sites-Remote bleibt für Änderungen am Suchserver erhalten.

**GitHub Pages allein genügt nicht für die Live-Suche:** Sie braucht einen Server, der die externen Kinodaten abruft. Der aktuelle Build erzeugt dafür einen Cloudflare Worker unter `dist/server/`. Bei einem späteren Umzug kann dieser Worker weiterlaufen oder die API auf einem anderen Server bereitgestellt werden.

Die persönliche Ansprache lässt sich direkt in `app/page.tsx` ändern. Schriftarten und Filmbilder liegen lokal unter `public/`, sodass Besucher keine Google-Fonts-Anfrage auslösen. Die Metadaten bitten Suchmaschinen, die Geschenkseite nicht zu indexieren; dies ist kein Zugangsschutz.

## Quellen und Medien

- Filminformationen, Poster und Szenenbild: [20th Century Studios](https://www.20thcenturystudios.com/movies/bohemian-rhapsody). Die Rechte an den Filmbildern verbleiben bei den jeweiligen Rechteinhabern; keine allgemeine Lizenz für spätere kommerzielle Weiterverwendung wird zugesichert.
- Trailer: offizieller Kanal von [20th Century Studios](https://www.youtube.com/watch?v=mP0VHJYFOAU).
- Musik: [offizieller Queen-Musiklink](https://queen.lnk.to/BestOfQueen).
- DM Sans und DM Serif Display: Google Fonts, SIL Open Font License; Lizenztexte in `public/fonts/`.

Die Seite ist ein privates persönliches Geschenkprojekt und steht nicht in Verbindung mit Queen, den Kinobetreibern oder dem Filmstudio.
