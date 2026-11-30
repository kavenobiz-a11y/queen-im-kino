import type { Screening, SourceDefinition } from "../types";
import type { GeoLocation } from "../geo";
import type { OfficialInspection } from "./official";
import { deduplicateScreenings, isTargetFilm, safeUrl, screeningDate } from "../parsers";

type ObjectValue = Record<string, unknown>;
type FetchText = (url: string, init?: RequestInit) => Promise<string>;
type Venue = {
  id: string;
  apiId: number;
  kinoheldId: string;
  ticketingId: number;
  name: string;
  locality: string;
  slug: string;
  address: string;
  latitude: number;
  longitude: number;
};

const ORIGIN = "https://www.cinestar.de";
const INVENTORY_URL = `${ORIGIN}/api/cinema/`;
const TARGET_MOVIE_ID = 15714;

/** Official public cinema inventory, checked 2026-11-30. These are venue
 * positions (the provider rounds to three decimal places), not city centres.
 * Wildau's actual cinema is 26.93 km from our Berlin search centre. Old Berlin
 * Treptow / Sony Center directory entries are absent from this active list. */
const VENUES: readonly Venue[] = [
  { id: "berlin-cinestar-cubix", apiId: 3, kinoheldId: "387", ticketingId: 46776, name: "CineStar CUBIX am Alexanderplatz", locality: "Berlin", slug: "kino-berlin-cubix-am-alexanderplatz", address: "Rathausstraße 1, 10178 Berlin", latitude: 52.52, longitude: 13.412 },
  { id: "berlin-cinestar-tegel", apiId: 5, kinoheldId: "390", ticketingId: 37653, name: "CineStar Berlin Tegel", locality: "Berlin", slug: "kino-berlin-tegel", address: "Am Borsigturm 2, 13507 Berlin", latitude: 52.584, longitude: 13.286 },
  { id: "berlin-cinestar-hellersdorf", apiId: 6, kinoheldId: "388", ticketingId: 33898, name: "CineStar Berlin Hellersdorf", locality: "Berlin", slug: "kino-berlin-hellersdorf", address: "Stendaler Straße 25, 12627 Berlin", latitude: 52.538, longitude: 13.602 },
  { id: "berlin-cinestar-kulturbrauerei", apiId: 9, kinoheldId: "368", ticketingId: 39606, name: "Kino in der KulturBrauerei", locality: "Berlin", slug: "berlin-kino-in-der-kulturbrauerei", address: "Schönhauser Allee 36, 10435 Berlin", latitude: 52.539, longitude: 13.413 },
  { id: "berlin-cinestar-wildau", apiId: 52, kinoheldId: "348", ticketingId: 38776, name: "CineStar Wildau", locality: "Wildau", slug: "kino-wildau", address: "Chausseestraße 1, 15745 Wildau", latitude: 52.315, longitude: 13.604 },
];

export const CINESTAR_SOURCES: SourceDefinition[] = VENUES.map(venue => ({
  id: venue.id, name: venue.name, city: "Berlin", url: `${ORIGIN}/${venue.slug}`, kind: "program",
  locality: venue.locality, coordinates: { latitude: venue.latitude, longitude: venue.longitude },
  providerCinemaId: venue.kinoheldId,
}));

export const CINESTAR_COORDINATES: Record<string, GeoLocation> = Object.fromEntries(VENUES.map(venue => [venue.id, {
  latitude: venue.latitude, longitude: venue.longitude, precision: "cinema", sourceUrl: INVENTORY_URL,
}]));

const record = (value: unknown): ObjectValue | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : undefined;
const text = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;
const positiveInteger = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** CineStar publishes explicit CET / CEST abbreviations. Use that offset and
 * verify the resulting local clock against Europe/Berlin; accepting a guessed
 * offset would silently shift summer screenings or admit impossible DST times. */
export function cineStarDate(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const parts = value.match(/^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))? (CET|CEST)$/);
  if (!parts) return;
  const [, year, month, day, hour, minute, seconds = "00", zone] = parts;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${seconds}${zone === "CET" ? "+01:00" : "+02:00"}`);
  if (!Number.isFinite(date.getTime())) return;
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(date);
  if (local !== `${year}-${month}-${day} ${hour}:${minute}:${seconds}`) return;
  return date.toISOString();
}

function filmTitle(value: unknown): string {
  return (text(value) || "")
    .replace(/^(?:CineSpecial|CineClassic|CineEvent|CineStar Classics)\s*:\s*/i, "")
    // Event session names append the displayed date; identity comes from the
    // same row's movie ID and the separately validated movie metadata.
    .replace(/\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}\s*\|\s*\d{2}:\d{2}\s*Uhr\s*$/i, "");
}

function candidate(row: ObjectValue): boolean {
  return row.movie === TARGET_MOVIE_ID || isTargetFilm(filmTitle(row.title));
}

function language(value: unknown): string | undefined {
  if (!Array.isArray(value)) return;
  const flags = value.filter((item): item is string => typeof item === "string").map(item => item.toUpperCase());
  const labels = [
    flags.includes("LANG_DE") ? "Deutsch" : flags.includes("LANG_EN") ? "Englisch" : "",
    flags.includes("AUDIO_OMEU") || flags.includes("OMEU") ? "OmeU" : flags.includes("AUDIO_OMU") || flags.includes("OMU") ? "OmU" : flags.includes("AUDIO_OV") || flags.includes("OV") ? "Originalfassung" : "",
  ].filter(Boolean);
  return labels.length ? labels.join(" · ") : undefined;
}

/** Read the complete current / presale list used by CineStar's own programme
 * widget. Release dates, event announcements and presale launch timestamps are
 * never screenings: only the nested showtimes[].datetime is used. */
export function inspectCineStarProgramme(
  payload: unknown,
  source: SourceDefinition,
  now: number,
  movieMetadata: ReadonlyMap<number, unknown> = new Map(),
): OfficialInspection {
  const venue = VENUES.find(item => item.id === source.id);
  if (!venue || !Array.isArray(payload) || !payload.length || payload.length > 2000) {
    return { screenings: [], complete: false, detail: "Das vollständige CineStar-Programm konnte nicht sicher gelesen werden." };
  }
  let invalid = 0;
  let programmeRows = 0;
  const screenings: Screening[] = [];
  const futureDates: string[] = [];
  for (const value of payload) {
    const row = record(value);
    if (!row || !["movie", "event"].includes(String(row._type)) || !positiveInteger(row.id)
      || row.cinema !== venue.apiId || !text(row.title) || !Array.isArray(row.showtimes)) { invalid++; continue; }
    programmeRows++;
    const possiblyTarget = candidate(row);
    const facts = positiveInteger(row.movie) ? record(movieMetadata.get(row.movie)) : undefined;
    const verifiedFilm = facts?.id === row.movie && isTargetFilm(facts?.title, facts?.productionYear) && String(facts?.productionYear) === "2018";
    if (possiblyTarget && !verifiedFilm) invalid++;
    for (const item of row.showtimes) {
      const show = record(item);
      const absoluteDate = cineStarDate(show?.datetime);
      if (!show || !positiveInteger(show.id) || show.cinema !== venue.apiId || show.show !== row.id
        || !text(show.name) || !absoluteDate) { invalid++; continue; }
      const startsAt = screeningDate(absoluteDate, now);
      if (!startsAt) continue;
      futureDates.push(startsAt);
      if (!possiblyTarget || !verifiedFilm) continue;
      // A shared event may contain several films. Each actual session must
      // independently name the requested film, never only its parent event.
      if (!isTargetFilm(filmTitle(show.name))) { invalid++; continue; }
      const detail = safeUrl(row.detailLink, ORIGIN);
      const allowedDetail = detail && new URL(detail).origin === ORIGIN && new URL(detail).pathname.startsWith(`/${venue.slug}/`);
      const systemId = text(show.systemId);
      const url = show.system === "vista" && systemId && /^\d+$/.test(systemId)
        ? `https://webticketing3.cinestar.de/?cinemaId=${venue.ticketingId}&movieSessionId=${systemId}`
        : allowedDetail ? detail : `${ORIGIN}/${venue.slug}`;
      const version = language(show.attributes);
      screenings.push({
        id: `cinestar-${venue.apiId}-${show.id}`, cinema: venue.name, city: venue.locality, startsAt, url,
        source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(), address: venue.address,
        coordinates: { latitude: venue.latitude, longitude: venue.longitude }, locationPrecision: "cinema", locationSourceUrl: INVENTORY_URL,
        ...(version ? { language: version } : {}),
      });
    }
  }
  const result = deduplicateScreenings(screenings);
  const complete = invalid === 0 && programmeRows > 0 && futureDates.length > 0;
  const through = futureDates.length ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(futureDates.sort().at(-1)!)) : "";
  return {
    screenings: result,
    complete,
    detail: complete
      ? `Offizielles CineStar-Programm: ${programmeRows} Filme und Veranstaltungen mit ${futureDates.length} veröffentlichten zukünftigen Spielzeiten bis ${through} automatisch gelesen. ${result.length ? `${result.length} passende Vorstellung${result.length === 1 ? "" : "en"} für Bohemian Rhapsody (2018).` : "Darin derzeit kein zukünftiger Termin für Bohemian Rhapsody (2018)."}`
      : "Das CineStar-Programm enthält unvollständige Angaben oder bestätigt keinen aktuellen Programmzeitraum. Sicher gelesene passende Termine bleiben sichtbar.",
  };
}

export async function inspectCineStar(source: SourceDefinition, now: number, fetchText: FetchText): Promise<OfficialInspection | null> {
  const venue = VENUES.find(item => item.id === source.id);
  if (!venue) return null;
  const payload: unknown = JSON.parse(await fetchText(`${ORIGIN}/api/cinema/${venue.apiId}/show/`));
  const targetIds = Array.isArray(payload) ? [...new Set(payload.map(record).filter((row): row is ObjectValue => !!row && candidate(row)).map(row => row.movie).filter(positiveInteger))] : [];
  if (targetIds.length > 8) return { screenings: [], complete: false, detail: "Das CineStar-Programm liefert widersprüchliche Filmzuordnungen und benötigt eine erneute Prüfung." };
  // Request-local metadata work; no global in-flight promises or cached I/O.
  const movieMetadata = new Map<number, unknown>(await Promise.all(targetIds.map(async id => [id, JSON.parse(await fetchText(`${ORIGIN}/api/movie/${id}/`))] as const)));
  return inspectCineStarProgramme(payload, source, now, movieMetadata);
}
