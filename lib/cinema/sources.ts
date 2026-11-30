import type { SourceDefinition } from "./types";
import { NEARBY_SOURCES } from "./adapters/nearby";
import { CINESTAR_SOURCES } from "./adapters/cinestar";
/** Public programme pages. This is a transparent source list, not a claim that
 * every cinema publishes all its future screenings in a machine-readable form. */
export const cinemaSources: SourceDefinition[] = [
    { id: "weinheim-modern", city: "Weinheim", name: "Modernes Theater", url: "https://kinoweinheim.de/pages/programm/aktuelles-programm.php", kind: "program" },
    { id: "viernheim-kinopolis", city: "Viernheim", name: "KINOPOLIS Rhein-Neckar", url: "https://www.kinopolis.de/vi/programm/woche", kind: "program" },
    { id: "viernheim-kinopolis-vorverkauf", city: "Viernheim", name: "KINOPOLIS Rhein-Neckar · Vorverkauf", url: "https://www.kinopolis.de/vi/vorverkauf", kind: "program" },
    { id: "mannheim-cineplex", city: "Mannheim", name: "Cineplex Mannheim", url: "https://www.cineplex.de/mannheim/programm", kind: "program" },
    { id: "mannheim-planken", city: "Mannheim", name: "Planken Lichtspiele", url: "https://www.kino-mannheim.de/programm", kind: "program" },
    { id: "mannheim-odeon", city: "Mannheim", name: "Odeon Mannheim", url: "https://www.atlantis-kino.de/programm", kind: "program" },
    { id: "mannheim-quadrat", city: "Mannheim", name: "Cinema Quadrat", url: "https://cinema-quadrat.de/", kind: "program" },
    { id: "heidelberg-luxor", city: "Heidelberg", name: "Luxor Filmpalast", url: "https://heidelberg.luxor-kino.de/de/programm?date=all", kind: "program" },
    { id: "heidelberg-gloria", city: "Heidelberg", name: "Gloria · Gloriette · Die Kamera", url: "https://www.gloria-kamera-kinos.de/", kind: "program" },
    { id: "heidelberg-karlstor", city: "Heidelberg", name: "Karlstorkino", url: "https://www.karlstorkino.de/", kind: "program" },
    { id: "heidelberg-augustinum", city: "Heidelberg", name: "Cinema Augustinum", url: "https://augustinum.de/heidelberg/kultur-und-aktivitaeten/veranstaltungskalender/", kind: "program" },
    { id: "berlin-portal", city: "Berlin", name: "Berlin.de · stadtweite Filmsuche", url: "https://www.berlin.de/kino/_bin/trefferliste.php?freitext=Bohemian%20Rhapsody&suche=1", kind: "movie" },
    { id: "berlin-yorck", city: "Berlin", name: "Yorck-Kinos · Bohemian Rhapsody", url: "https://www.yorck.de/filme/bohemian-rhapsody", kind: "movie" },
    { id: "berlin-babylon", city: "Berlin", name: "Babylon · Programm", url: "https://babylonberlin.eu/programm", kind: "program" },
    { id: "berlin-brotfabrik", city: "Berlin", name: "Brotfabrik Kino", url: "https://www.brotfabrik-berlin.de/kino/", kind: "program" },
    { id: "berlin-arsenal", city: "Berlin", name: "Arsenal Kino", url: "https://www.arsenal-berlin.de/kino/", kind: "program" },
    { id: "bensheim-luxor", city: "Weinheim", locality: "Bensheim", name: "Luxor-Filmpalast Bensheim", url: "https://bensheim.luxor-kino.de/de/programm?date=all", kind: "program", coordinates: { latitude: 49.670712, longitude: 8.605147 }, providerCinemaId: "1508" },
    { id: "walldorf-luxor", city: "Heidelberg", locality: "Walldorf (Baden)", name: "Luxor-Filmpalast Walldorf", url: "https://walldorf.luxor-kino.de/de/programm?date=all", kind: "program", coordinates: { latitude: 49.292702, longitude: 8.66405 }, providerCinemaId: "945" },
    ...NEARBY_SOURCES,
    ...CINESTAR_SOURCES,
];
export const COVERAGE_NOTE = "Gesucht wird innerhalb von 30 km Luftlinie um die fünf Stadtzentren. Bundesweite Filmlisten von Kinoheld und Kinoprogramm.com liefern auch Vorstellungen in Nachbarorten; die konkreten Kinokoordinaten entscheiden über den Umkreis. Dazu kommen automatisch ausgewertete offizielle Spielpläne und angekündigte Sondervorstellungen. Orte ohne verifizierbare Kinoposition werden separat geführt. Fehlende oder blockierte Quellen bleiben als eingeschränkt sichtbar. Programme reichen je nach Anbieter nur wenige Tage oder Wochen voraus; eine lückenlose Erfassung aller Kinos kann deshalb nicht garantiert werden.";
