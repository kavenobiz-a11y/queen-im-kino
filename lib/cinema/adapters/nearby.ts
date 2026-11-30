import type { Screening, SourceDefinition } from "../types";
import { assessRadius, coordinatePair } from "../geo";
import { deduplicateScreenings, isTargetFilm, safeUrl, screeningDate } from "../parsers";

const KINOHELD_GRAPHQL = "https://next-live.kinoheld.de/graphql";
const MAX_BATCH_SIZE = 8;
const MAX_PAGES = 3;
type Venue = readonly [id: string, name: string, locality: string, latitude: number, longitude: number, url: string];

/** Actual venue records from Kinoheld's public cinema inventory, independently
 * checked against their own dated future showGroups on 2026-11-30. This is a
 * programme-positive catalogue, not a count of search results or cinema halls.
 * Excludes closed Ludwigshafen, old/duplicate Mannheim entries, moving cinemas,
 * stale Sinema Transtopia coordinates and venues already covered by the original
 * registry or Yorck. Berlin suburbs are admitted by their actual venue point.
 * Public schema: cinemas(proximity:{location:{latitude,longitude},distance:30}).
 * A refresh still requires a fully read live programme; a now-empty or malformed
 * response can NEVER turn a catalogue entry into a successfully checked cinema.
 */
const VENUES: readonly Venue[] = [
  ["811", "Kinocenter Theaterhaus Speyer", "Speyer", 49.337719, 8.421762, "https://www.theaterhaus-speyer.de/programm"],
  ["450", "Die Filminsel - Kommunales Kino Biblis", "Biblis", 49.685772, 8.454237, "http://www.filminsel-biblis.de/"],
  ["91", "Brennessel-Programmkino", "Hemsbach (Bergstraße)", 49.592926, 8.656567, "https://www.brennessel-kino.de/programm/aktuelle-woche/"],
  ["1024", "Olympia Kino", "Hirschberg an der Bergstraße", 49.499447, 8.660879, "https://www.olympia-leutershausen.de/programm"],
  ["1508", "Luxor-Filmpalast Bensheim", "Bensheim", 49.670712, 8.605147, "https://bensheim.luxor-kino.de/de/programm?date=all"],
  ["945", "Luxor Filmpalast", "Walldorf (Baden)", 49.292702, 8.66405, "https://walldorf.luxor-kino.de/de/programm?date=all"],
  ["942", "Lux Kinos", "Frankenthal (Pfalz)", 49.536232, 8.355354, "https://www.lux-kinos.de/programm"],
  ["165", "Central-Kino", "Ketsch (Rhein)", 49.366261, 8.531487, "http://www.luxor-kino.de/ketsch/"],
  ["136", "Capitol Lichtspiele", "Limburgerhof", 49.422894, 8.39249, "http://www.kino-limburgerhof.de/"],
  ["474", "Erbacher Lichtspiele", "Erbach (Odenwald)", 49.661964, 8.995452, "http://www.erbacher-lichtspiele.de/"],
  ["3501", "Kino im Stadthaus", "Mannheim", 49.487202, 8.4658, "https://www.kino-mannheim.de/"],
  ["695", "Filmwelt Grünstadt", "Grünstadt", 49.5550116, 8.1731613, "https://www.filmwelt-gruenstadt.de/programm"],
  ["636", "IMAX Dome Filmtheater", "Speyer", 49.312485, 8.445821, "http://www.imax.com/theatres/t/imax-dome-speyer-technik-museum-speyer/"],
  ["1109", "Roxy Kinos Neustadt an der Weinstraße", "Neustadt an der Weinstraße", 49.353661, 8.142471, "https://www.roxy.de/programm"],
  ["2098", "Europa Kinos", "Grünstadt", 49.567299, 8.1634, "http://www.kino-gruenstadt.de/"],
  ["635", "IMAX 3D Laser 4K Kino Sinsheim", "Sinsheim", 49.238461, 8.89793, "https://sinsheim.technik-museum.de/de/imax-3d-laser-4k"],
  ["412", "Citydome", "Sinsheim", 49.254105, 8.879194, "http://www.citydome-sinsheim.com/"],
  ["254", "CineMotion Berlin-Hohenschönhausen", "Berlin", 52.565865, 13.509307, "https://berlin.cinemotion-kino.de/"],
  ["614", "Hackesche Höfe Kino Berlin", "Berlin", 52.52478, 13.40171, "http://www.hoefekino.de/"],
  ["1247", "Kino UNION Friedrichshagen Berlin", "Berlin", 52.45649, 13.625645, "http://www.kino-union.de/"],
  ["108", "b-ware! Ladenkino", "Berlin", 52.511948, 13.461576, "http://www.ladenkino.de/"],
  ["756", "Toni Berlin", "Berlin", 52.548817, 13.450964, "http://www.kino-toni.de/"],
  ["1193", "Thalia Kino Berlin", "Berlin", 52.43483, 13.342921, "http://www.thalia-berlin.de/"],
  ["988", "Moviemento Kino Berlin", "Berlin", 52.490273, 13.423544, "http://www.moviemento.de/"],
  ["2423", "Kino Intimes Berlin", "Berlin", 52.512848, 13.458125, "https://kino-intimes.de"],
  ["163", "Central-Kino Berlin", "Berlin", 52.524227, 13.402718, "http://www.kino-central.de/"],
  ["1856", "Wolf Kino Berlin", "Berlin", 52.482712, 13.44193, "https://www.wolfberlin.org"],
  ["1203", "Tilsiter Lichtspiele Berlin", "Berlin", 52.520714, 13.447298, "https://tilsiter-lichtspiele.de/"],
  ["1166", "Sputnik Kino Berlin", "Berlin", 52.489021, 13.410038, "http://www.sputnik-kino.com/"],
  ["3039", "Kino im Kulturhaus Spandau Berlin", "Berlin", 52.5354787, 13.2023117, "https://www.kinoimkulturhaus.de/Home"],
  ["764", "Kino Zukunft Berlin", "Berlin", 52.4974597, 13.4658621, "http://kino-zukunft.de/"],
  ["679", "Kino Casablanca Berlin", "Berlin", 52.435829, 13.54783, "http://www.casablanca-berlin.de/"],
  ["1563", "IL Kino Berlin", "Berlin", 52.491596, 13.433057, "http://www.ilkino.de/"],
  ["3305", "City Kino Wedding Berlin", "Berlin", 52.5583852, 13.3391068, "https://citykinowedding.de/"],
  ["904", "Lichtblick-Kino Berlin", "Berlin", 52.536381, 13.40811, "https://www.lichtblick-kino.org/"],
  ["535", "Filmrauschpalast Berlin", "Berlin", 52.534237, 13.359172, "http://www.filmrausch.de/"],
  ["820", "Kino Krokodil Berlin", "Berlin", 52.552525, 13.419586, "http://www.kino-krokodil.de/"],
  ["1926", "Klick Kino Berlin", "Berlin", 52.5054681, 13.2971185, "http://www.klickkino.de/"],
  ["3529", "Cosima-Filmtheater Berlin", "Berlin", 52.4769042, 13.3302276, "http://cosima-filmtheater.de/"],
  ["3851", "Colosseum Filmtheater Berlin", "Berlin", 52.5479337, 13.4121388, "https://kino.colosseumberlin.com/"],
  ["526", "Filmpalast Oranienburg", "Oranienburg", 52.750031, 13.23757, "https://oranienburg.cinemotion-kino.de/"],
  ["3867", "THALIA – DAS PROGRAMMKINO POTSDAM", "Potsdam", 52.3920968, 13.0952527, "http://www.thalia-potsdam.de/"],
  ["525", "Filmpalast Bernau", "Bernau bei Berlin", 52.676174, 13.595785, "http://www.filmpalast-bernau.de/"],
  ["998", "Neue Kammerspiele Kleinmachnow", "Kleinmachnow", 52.41758, 13.226089, "http://www.neuekammerspiele.de"],
  ["736", "Kino Movieland Erkner", "Erkner", 52.422043, 13.753491, "http://www.kino-movieland.de/"],
  ["327", "Cineplex Titania-Palast", "Berlin", 52.464214, 13.326625, "http://www.cineplex.de/kino/home/city61/"],
  ["317", "Cineplex Alhambra", "Berlin", 52.550423, 13.351144, "http://www.cineplex.de/kino/home/city58"],
  ["319", "Cineplex Berlin - Spandau", "Berlin", 52.538677, 13.20626, "http://www.cineplex.de/kino/home/city9/"],
  ["318", "Cineplex Berlin - In den Neukölln Acarden", "Berlin", 52.481964, 13.433185, "http://www.cineplex.de/kino/ueber-uns/city60/"],
  ["316", "Cineplex Adria Filmtheater Steglitz", "Berlin", 52.454533, 13.317608, "http://www.cineplex.de/kino/tree/node2210/city61/"],
  ["40", "Astra Filmpalast Berlin", "Berlin", 52.446552, 13.506858, "http://www.astra-filmpalast.de/"],
  ["242", "CinemaxX Berlin - Potsdamer Platz", "Berlin", 52.508671, 13.373433, "http://www.cinemaxx.de/berlin"],
  ["1328", "Zoo Palast", "Berlin", 52.505901, 13.33421, "http://www.zoopalast-berlin.de"],
  ["477", "Eva-Lichtspiele", "Berlin", 52.484737, 13.320049, "http://www.eva-lichtspiele.de/"],
  ["590", "FSK Kino", "Berlin", 52.501495, 13.414639, "http://www.fsk-kino.de/"],
  ["1228", "UCI Kinowelt Am Eastgate", "Berlin", 52.541828, 13.541617, "http://www.uci-kinowelt.de/"],
  ["1232", "UCI Kinowelt Gropius Passagen", "Berlin", 52.43005, 13.45761, "http://www.uci-kinowelt.de/"],
  ["2213", "UCI Kinowelt Berlin - Mercedes Platz | Luxe", "Berlin", 52.505421, 13.442169, "https://www.uci-kinowelt.de/kinoinformation/berlin-mercedes-platz-luxe/82/"],
  ["1325", "Acud Kino Berlin", "Berlin", 52.533531, 13.40086, "http://www.acud.de"],
  ["1290", "Zeughauskino", "Berlin", 52.518211, 13.397484, "http://www.zeughauskino.de/"],
  ["96", "Bundesplatz-Kino", "Berlin", 52.479019, 13.329316, "http://www.bundesplatz-kino.de/"],
  ["2144", "Kino im Zeiss-Großplanetarium Berlin", "Berlin", 52.543301, 13.4268, "http://www.planetarium.berlin.de/"],
  ["1221", "UCI Kinowelt Potsdam", "Potsdam", 52.39267, 13.065324, "http://www.uci-kinowelt.de/"],
  ["321", "Cineplex Falkensee - Kino Ala", "Falkensee", 52.558739, 13.090519, "http://www.cineplex.de/kino/home/city72/"],
  ["699", "Kino im Filmmuseum", "Potsdam", 52.395264, 13.05773, "http://www.filmmuseum-potsdam.de/"],
  ["122", "Capitol - Das Kulturkino", "Königs Wusterhausen", 52.296761, 13.629923, "http://www.capitol-kw.de/"],
  ["753", "Kino Spreehöfe", "Berlin", 52.462181, 13.512218, "http://www.kino-spreehoefe.de/"],
];

export const NEARBY_SOURCES: SourceDefinition[] = VENUES.map(([providerCinemaId, name, locality, latitude, longitude, url]) => {
  const coordinates = { latitude, longitude };
  const area = assessRadius({ ...coordinates, precision: "cinema", sourceUrl: KINOHELD_GRAPHQL });
  if (area.status !== "inside" || !area.nearestCenter) throw new Error(`Cinema ${providerCinemaId} has no verified search area`);
  return { id: `nearby-kinoheld-${providerCinemaId}`, name, locality, city: area.nearestCenter,
    url, kind: "program", coordinates, providerCinemaId };
});

export type NearbyInspection = { screenings: Screening[]; complete: boolean; detail: string };
type FetchText = (url: string, init?: RequestInit) => Promise<string>;
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : undefined;
const text = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;
type State = {
  source: SourceDefinition;
  providerId: string;
  page: number;
  finished: boolean;
  valid: boolean;
  groups: Set<string>;
  shows: Set<string>;
  futureShows: number;
  screenings: Screening[];
};

function futureTime(value: unknown, now: number): { valid: boolean; startsAt?: string } {
  // The provider returns a complete offset-bearing timestamp. A release date,
  // a yearless display string or an impossible calendar day is not evidence.
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return { valid: false };
  const instant = Date.parse(value);
  if (!Number.isFinite(instant) || !screeningDate(value, instant - 1)) return { valid: false };
  return { valid: true, startsAt: screeningDate(value, now) };
}

function parsePage(state: State, value: unknown, now: number): void {
  const programme = object(value), pagination = object(programme?.paginatorInfo);
  if (!Array.isArray(programme?.data) || !pagination || pagination.currentPage !== state.page
    || typeof pagination.hasMorePages !== "boolean" || (pagination.hasMorePages && !programme.data.length)) {
    state.valid = false; state.finished = true; return;
  }
  for (const raw of programme.data) {
    const group = object(raw), movie = object(group?.movie), cinema = object(group?.cinema), shows = object(group?.shows);
    const groupId = text(group?.uuid), title = text(movie?.title);
    if (!group || !groupId || !text(group.name) || !title || cinema?.id !== state.providerId || !text(cinema.name) || !Array.isArray(shows?.data)) {
      state.valid = false; continue;
    }
    if (state.groups.has(groupId)) { state.valid = false; continue; }
    state.groups.add(groupId);
    const titleMatches = isTargetFilm(title);
    const target = titleMatches && isTargetFilm(title, movie?.productionYear)
      && (String(movie?.productionYear) === "2018" || (movie?.id === "10842" && movie.productionYear == null));
    // An identically named work without its production year or known film ID
    // is unresolved, rather than a confident negative for the 2018 film.
    if (titleMatches && movie?.productionYear == null && movie?.id !== "10842") state.valid = false;
    for (const rawShow of shows.data) {
      const show = object(rawShow), showCinema = object(show?.cinema), id = text(show?.id);
      if (!show || !id || !text(show.name) || showCinema?.id !== state.providerId) { state.valid = false; continue; }
      const time = futureTime(show.beginning, now);
      if (!time.valid) { state.valid = false; continue; }
      if (!time.startsAt || state.shows.has(id)) continue;
      state.shows.add(id);
      const flags = Array.isArray(show.flags) ? show.flags.map(flag => text(object(flag)?.code) || text(object(flag)?.name) || "").filter(Boolean) : [];
      if (flags.some(flag => /^(?:cancelled|canceled|abgesagt)$/i.test(flag))) continue;
      state.futureShows++;
      if (!target) continue;
      if (!isTargetFilm(show.name)) { state.valid = false; continue; }
      const source = state.source;
      // A direct booking URL is preferred. The official cinema page is a
      // transparent fallback when the publisher has no event-specific link.
      const url = safeUrl(show.deeplink, source.url) || source.url;
      state.screenings.push({ id: `kinoheld-${id}`, cinema: source.name, city: source.locality!, startsAt: time.startsAt,
        url, source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(),
        coordinates: { ...source.coordinates! }, locationPrecision: "cinema", locationSourceUrl: KINOHELD_GRAPHQL,
        ...(text(showCinema.street) ? { address: text(showCinema.street) } : {}),
        ...(flags.length ? { language: flags.join(" · ") } : {}) });
    }
  }
  state.finished = !pagination.hasMorePages;
  if (pagination.hasMorePages) state.page++;
}

/** Up to eight independent cinema programmes per HTTP request. All mutable
 * state and pagination belong to this invocation; no shared pending promises
 * or request-owned I/O escape into a module cache. A partial GraphQL failure is
 * attributed to its alias, while confirmed rows from other cinemas survive. */
export async function inspectNearbyBatch(sources: SourceDefinition[], now: number, fetchText: FetchText): Promise<Record<string, NearbyInspection>> {
  if (sources.length > MAX_BATCH_SIZE) throw new RangeError(`At most ${MAX_BATCH_SIZE} cinema programmes per batch`);
  const result: Record<string, NearbyInspection> = {};
  const states: State[] = [];
  for (const source of sources) {
    const providerId = source.providerCinemaId, coordinates = source.coordinates;
    if (!providerId || !/^\d+$/.test(providerId) || source.id !== `nearby-kinoheld-${providerId}` || !text(source.locality)
      || !coordinates || !coordinatePair(coordinates.latitude, coordinates.longitude) || !safeUrl(source.url, KINOHELD_GRAPHQL)
      || assessRadius({ ...coordinates, precision: "cinema", sourceUrl: KINOHELD_GRAPHQL }).status !== "inside") {
      result[source.id] = { screenings: [], complete: false, detail: "Kinostandort oder Anbieterkennung konnten nicht sicher zugeordnet werden." };
      continue;
    }
    if (states.some(state => state.providerId === providerId)) continue;
    states.push({ source, providerId, page: 1, finished: false, valid: true, groups: new Set(), shows: new Set(), futureShows: 0, screenings: [] });
  }
  for (let round = 1; round <= MAX_PAGES; round++) {
    const pending = states.filter(state => !state.finished && state.page <= MAX_PAGES);
    if (!pending.length) break;
    const query = `query NearbyCinemaProgrammes { ${pending.map(state => `c${state.providerId}:showGroups(cinemaIds:["${state.providerId}"],first:100,page:${state.page}){paginatorInfo{hasMorePages currentPage}data{uuid name movie{id title productionYear}cinema{id name}shows(excludeExpired:true){data{id name beginning deeplink flags{name code}cinema{id street}}}}}`).join(" ")} }`;
    let payload: ObjectValue | undefined;
    try {
      payload = object(JSON.parse(await fetchText(KINOHELD_GRAPHQL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) })));
    } catch (error) {
      if (round === 1) throw error;
      for (const state of pending) { state.valid = false; state.finished = true; }
      break;
    }
    const data = object(payload?.data), errors = Array.isArray(payload?.errors) ? payload.errors : [];
    for (const state of pending) {
      const alias = `c${state.providerId}`;
      if (errors.some(error => { const path = object(error)?.path; return !Array.isArray(path) || path[0] === alias; })) state.valid = false;
      parsePage(state, data?.[alias], now);
    }
  }
  for (const state of states) {
    const complete = state.valid && state.finished && state.futureShows > 0;
    const screenings = deduplicateScreenings(state.screenings);
    result[state.source.id] = { screenings, complete,
      detail: state.futureShows
        ? `Kinoheld-Programm dieses Kinostandorts: ${state.groups.size} Filmprogramme und ${state.futureShows} zukünftige Vorstellungen automatisch gelesen. ${complete ? (screenings.length ? "Passende Termine für Bohemian Rhapsody (2018) gefunden." : "Darin kein Termin für Bohemian Rhapsody (2018).") : "Der Abgleich ist unvollständig; bestätigte Treffer bleiben sichtbar."}`
        : "Kinoheld liefert derzeit kein sicher lesbares zukünftiges Programm für diesen Kinostandort. Daraus lässt sich keine vollständige Prüfung des Kinos ableiten." };
  }
  return result;
}
