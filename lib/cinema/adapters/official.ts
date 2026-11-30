import type { Screening, SourceDefinition } from "../types";
import { deduplicateScreenings, isTargetFilm, safeUrl, screeningDate } from "../parsers";
import { coordinatePair } from "../geo";

export type OfficialInspection = { screenings: Screening[]; complete: boolean; detail: string };
type FetchText = (url: string, init?: RequestInit) => Promise<string>;
type RecordValue = Record<string, unknown>;

const record = (value: unknown): RecordValue | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : undefined;
const string = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;
const fields = (value: unknown) => record(record(value)?.fields);

function decode(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#(?:0*39|x0*27);/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => Number(n) > 0 && Number(n) <= 0x10ffff ? String.fromCodePoint(Number(n)) : "")
    .replace(/&(?:nbsp|#160);/g, " ").replace(/\s+/g, " ").trim();
}

function attribute(tag: string, name: string): string | undefined {
  return tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2];
}

function target(title: unknown): boolean {
  return typeof title === "string" && isTargetFilm(decode(title).replace(/\[(2018|OV|OmU|OmeU|DF)\]/gi, "($1)"));
}

function calendarDate(value: string): boolean {
  const parts = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!parts || Number(parts[4]) > 23 || Number(parts[5]) > 59 || Number(parts[6] || 0) > 59) return false;
  return new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))).toISOString().slice(0, 10) === value.slice(0, 10);
}

function inspectionDetail(count: number, futureDates: string[], matches: number, label: string): string {
  const through = futureDates.length ? new Intl.DateTimeFormat("de-DE", {timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric"}).format(new Date(futureDates.sort().at(-1)!)) : "";
  return `${label}: ${count} veröffentlichte Programmeinträge automatisch gelesen${through ? `, Termine bis ${through}` : ""}. ${matches ? `${matches} passende zukünftige Vorstellung${matches === 1 ? "" : "en"}.` : "Darin derzeit kein zukünftiger Termin für Bohemian Rhapsody."}`;
}

/** Parse one JavaScript JSON assignment without evaluating publisher code. */
export function jsonAssignment(html: string, variable: string): unknown {
  const marker = html.match(new RegExp(`\\b(?:var|let|const)\\s+${variable}\\s*=\\s*(?=\\{)`));
  if (!marker || marker.index === undefined) return;
  const start = marker.index + marker[0].length;
  let nesting = 0, quoted = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (quoted) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === '"') quoted = false; continue; }
    if (char === '"') quoted = true;
    else if (char === "{") nesting++;
    else if (char === "}" && --nesting === 0) {
      try { return JSON.parse(html.slice(start, i + 1)); } catch { return; }
    }
  }
}

function showRecords(value: unknown, depth = 0): RecordValue[] {
  if (depth > 8 || value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(item => showRecords(item, depth + 1));
  const object = value as RecordValue;
  if ("datum" in object || "zeit" in object) return [object];
  return Object.values(object).flatMap(item => showRecords(item, depth + 1));
}

/** Planken and Atlantis/Odeon publish the complete displayed programme as JSON.
 * A successful HTML request alone is never counted as an automated check. */
export function inspectCineorderProgramme(html: string, source: SourceDefinition, now: number): OfficialInspection {
  const model = record(jsonAssignment(html, "programm"));
  const films = record(model?.filme);
  if (!films || !Object.keys(films).length || typeof model?.kasse !== "string") return {screenings: [], complete: false, detail: "Das strukturierte Kinoprogramm konnte nicht vollständig gelesen werden."};
  const screenings: Screening[] = [], futureDates: string[] = [];
  let invalid = 0, programmeRows = 0;
  for (const filmValue of Object.values(films)) {
    const film = record(filmValue), facts = record(film?.filmfakten);
    const variants = Array.isArray(film?.vorstellungen) ? film.vorstellungen : [film?.vorstellungen];
    const title = string(facts?.titel);
    if (!title || film?.vorstellungen === undefined) { invalid++; continue; }
    programmeRows++;
    for (const variant of variants) {
    const performances = record(variant);
    if (!performances) { invalid++; continue; }
    // Preview titles legitimately have no dated "termine" yet.
    if (performances.termine === undefined) continue;
    if (performances.termine === null || typeof performances.termine !== "object") { invalid++; continue; }
    for (const show of showRecords(performances.termine)) {
      const date = string(show.datum), time = string(show.zeit);
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !time || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time) || !calendarDate(`${date}T${time}`)) { invalid++; continue; }
      const startsAt = screeningDate(`${date}T${time}`, now);
      if (!startsAt) continue;
      futureDates.push(startsAt);
      if (!target(title)) continue;
      const hall = string(show.saal_bezeichnung);
      const explicitHouse = hall && /\bPlanken\b/i.test(hall) ? "Planken Lichtspiele"
        : hall && /\bAtlantis\b/i.test(hall) ? "Atlantis"
        : hall && /\bOdeon\b/i.test(hall) ? "Odeon" : undefined;
      // The Atlantis/Odeon programme is shared. An unnamed hall must not
      // silently inherit Odeon's venue coordinates.
      const cinema = explicitHouse || (source.id === "mannheim-odeon" ? "Atlantis + Odeon" : source.name);
      const url = safeUrl(show.link_desktop || show.link_mobile || show.link_fixticket, source.url) || source.url;
      const version = string(facts?.Versionsmarker);
      screenings.push({id: `${source.id}-${startsAt}-${cinema}`.replace(/\s+/g, "-"), cinema, city: source.city, startsAt, url,
        source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(), ...(version ? {language: version.replace(/\|/g, " · ")} : {})});
    }
    }
  }
  const result = deduplicateScreenings(screenings);
  const complete = invalid === 0 && programmeRows > 0 && futureDates.length > 0;
  return {screenings: result, complete, detail: complete ? inspectionDetail(programmeRows, futureDates, result.length, "Offizieller Kino-Spielplan") : "Das Kino liefert Programmdaten, aber einzelne Einträge oder der aktuelle Zeitraum sind unvollständig. Gefundene Termine bleiben sichtbar."};
}

/** Babylon's own programme renders every dated tile server-side. The page uses
 * MixItUp only to filter those existing rows; archived articles are excluded. */
export function inspectBabylonProgramme(html: string, source: SourceDefinition, now: number): OfficialInspection {
  const programme = html.match(/<ul\b[^>]*\bid=["']regridart-\d+["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1];
  if (!programme || !/mixItUp/.test(html) || /(?:class=["'][^"']*pagination|data-load-more)/i.test(programme)) return {screenings: [], complete: false, detail: "Das datierte Babylon-Programm konnte nicht vollständig gelesen werden."};
  const entries = [...programme.matchAll(/<li\b([^>]*\bdata-date=["'][^"']+["'][^>]*)>([\s\S]*?)<\/li>/gi)];
  const screenings: Screening[] = [], futureDates: string[] = [];
  let invalid = 0;
  for (const [, attrs, contents] of entries) {
    const rawDate = attribute(attrs, "data-date");
    const image = contents.match(/<img\b([^>]*)>/i);
    const title = image && attribute(image[1], "alt");
    const articleLink = contents.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/i)?.[1];
    if (!rawDate || !/^\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d:[0-5]\d$/.test(rawDate) || !calendarDate(rawDate) || !title || !articleLink || !attribute(attrs, "data-title")) { invalid++; continue; }
    const startsAt = screeningDate(rawDate.replace(" ", "T"), now);
    if (!startsAt) continue;
    futureDates.push(startsAt);
    if (!target(title)) continue;
    const url = safeUrl(articleLink, source.url);
    if (!url || new URL(url).hostname.replace(/^www\./, "") !== "babylonberlin.eu") { invalid++; continue; }
    screenings.push({id: `${source.id}-${startsAt}`, cinema: "Babylon", city: "Berlin", startsAt, url,
      source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(), address: "Rosa-Luxemburg-Straße 30, 10178 Berlin"});
  }
  const result = deduplicateScreenings(screenings);
  const complete = invalid === 0 && entries.length > 0 && futureDates.length > 0;
  return {screenings: result, complete, detail: complete ? inspectionDetail(entries.length, futureDates, result.length, "Offizielles Babylon-Programm") : "Die datierten Babylon-Einträge sind unvollständig oder nicht mehr aktuell. Gefundene Termine bleiben sichtbar."};
}

/** Next's public page-data response is the same complete film/session model
 * served by Yorck's programme UI. No key, login, or private endpoint is used. */
export function inspectYorckProgramme(payload: unknown, source: SourceDefinition, now: number): OfficialInspection {
  const root = record(payload);
  const page = record(root?.pageProps) || record(record(root?.props)?.pageProps);
  const films = page?.films;
  const meta = record(page?.metaData);
  if (!Array.isArray(films) || !films.length || !Array.isArray(page?.activeDates) || !/Yorck.*Berlin/i.test(String(meta?.title || ""))) return {screenings: [], complete: false, detail: "Das öffentliche Yorck-Programmformat konnte nicht sicher gelesen werden."};
  const screenings: Screening[] = [], futureDates: string[] = [];
  const venueMetadata = new Map<string, RecordValue>();
  if (Array.isArray(page?.specials)) for (const special of page.specials) {
    const cinemas = fields(special)?.cinemas;
    if (Array.isArray(cinemas)) for (const cinema of cinemas) {
      const details = fields(cinema), name = string(details?.name);
      if (name && details) venueMetadata.set(name.toLocaleLowerCase("de-DE"), details);
    }
  }
  let invalid = 0;
  for (const film of films) {
    const info = fields(film);
    const title = string(info?.title), sessions = info?.sessions;
    if (!title || !Array.isArray(sessions)) { invalid++; continue; }
    for (const session of sessions) {
      const row = fields(session), cinemaFields = fields(row?.cinema);
      const rawDate = string(row?.startTime), cinema = string(cinemaFields?.name), id = string(record(record(session)?.sys)?.id);
      if (!rawDate || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(rawDate) || !calendarDate(rawDate) || !cinema || !id) { invalid++; continue; }
      const startsAt = screeningDate(rawDate, now);
      if (!startsAt) continue;
      futureDates.push(startsAt);
      if (!target(title)) continue;
      const formats = Array.isArray(row?.formats) ? row.formats.filter((value): value is string => typeof value === "string") : [];
      const venue = venueMetadata.get(cinema.toLocaleLowerCase("de-DE"));
      const directPoint = record(cinemaFields?.coordinates), venuePoint = record(venue?.coordinates);
      const coordinates = coordinatePair(directPoint?.lat, directPoint?.lon) || coordinatePair(venuePoint?.lat, venuePoint?.lon);
      const address = string(cinemaFields?.address) || string(venue?.address);
      screenings.push({id: `yorck-${id}`, cinema, city: "Berlin", startsAt,
        url: "https://www.yorck.de/filme/bohemian-rhapsody", source: source.name, sourceUrl: source.url,
        verifiedAt: new Date(now).toISOString(), ...(formats.length ? {language: formats.join(" · ")} : {}),
        ...(coordinates ? {coordinates, locationPrecision: "cinema" as const, locationSourceUrl: source.url} : {}), ...(address ? {address} : {})});
    }
  }
  const result = deduplicateScreenings(screenings);
  const complete = invalid === 0 && futureDates.length > 0;
  return {screenings: result, complete, detail: complete ? inspectionDetail(films.length, futureDates, result.length, "Offizielles Yorck-Filmprogramm") : "Die Yorck-Programmdaten sind unvollständig oder nicht mehr aktuell. Gefundene Termine bleiben sichtbar."};
}

/** This cinema deliberately stores screening starts in the local `date` of
 * published custom posts of type `showtime`. That field was cross-checked
 * against its official December 2026 programme PDF (e.g. 1 Dec, Diya, 17:30).
 * `date_gmt`/`modified` are editorial dates and must NEVER be used instead. */
export function inspectQuadratShows(payload: unknown, source: SourceDefinition, now: number): OfficialInspection {
  if (!Array.isArray(payload)) return {screenings: [], complete: false, detail: "Das Cinema-Quadrat-Vorstellungsformat konnte nicht gelesen werden."};
  const screenings: Screening[] = [], dates: string[] = [];
  let invalid = 0;
  for (const value of payload) {
    const item = record(value), titleObject = record(item?.title);
    const title = string(titleObject?.rendered), rawDate = string(item?.date), rawUrl = string(item?.link);
    if (item?.type !== "showtime" || item?.status !== "publish" || typeof item?.id !== "number" || !title || !rawDate || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(rawDate) || !calendarDate(rawDate) || !rawUrl) { invalid++; continue; }
    const url = safeUrl(rawUrl, source.url);
    if (!url || new URL(url).hostname !== "cinema-quadrat.de" || !new URL(url).pathname.startsWith("/showtime/")) { invalid++; continue; }
    const startsAt = screeningDate(rawDate, now);
    if (!startsAt) continue;
    dates.push(startsAt);
    if (!target(title.replace(/<[^>]+>/g, " "))) continue;
    screenings.push({id: `quadrat-${item.id}`, cinema: "Cinema Quadrat", city: "Mannheim", startsAt, url,
      source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(), address: "K1, 2, 68159 Mannheim"});
  }
  const result = deduplicateScreenings(screenings);
  return {screenings: result, complete: invalid === 0, detail: invalid ? "Einzelne veröffentlichte Cinema-Quadrat-Vorstellungen konnten nicht sicher gelesen werden." : inspectionDetail(payload.length, dates, result.length, "Offizielle Cinema-Quadrat-Terminliste")};
}

export function inspectBrotfabrikEvents(payload: unknown, source: SourceDefinition, now: number): OfficialInspection {
  const response = record(payload), events = response?.events;
  if (!Array.isArray(events) || typeof response?.total !== "number" || response.total < 0 || typeof response.total_pages !== "number" || !string(response.rest_url)) return {screenings: [], complete: false, detail: "Die öffentliche Brotfabrik-Terminsuche konnte nicht sicher gelesen werden."};
  let declaredUrl: URL;
  try { declaredUrl = new URL(String(response.rest_url)); } catch { return {screenings: [], complete: false, detail: "Die Brotfabrik-Antwort enthält keine gültige Suchreferenz."}; }
  if (declaredUrl.hostname !== "brotfabrik-berlin.de" || declaredUrl.searchParams.get("search") !== "Bohemian Rhapsody") return {screenings: [], complete: false, detail: "Die Brotfabrik-Antwort bestätigt die Filmsuche nicht."};
  const screenings: Screening[] = [];
  let invalid = 0;
  for (const value of events) {
    const event = record(value), title = string(event?.title);
    if (!event || !title || typeof event.id !== "number" || event.status !== "publish") { invalid++; continue; }
    if (!target(title) || /cancel|postpon/i.test(String(event.event_status || ""))) continue;
    const venue = record(event.venue), name = string(venue?.venue);
    // This calendar also lists exhibitions, theatre and concerts. A matching
    // phrase outside the actual cinema cannot become a film screening.
    if (!name || !/kino.*brotfabrik|brotfabrik.*kino/i.test(name) || venue?.city !== "Berlin") continue;
    if (event.all_day !== false) { invalid++; continue; }
    const utc = string(event.utc_start_date), local = string(event.start_date);
    const rawDate = utc ? `${utc.replace(" ", "T")}Z` : event.timezone === "Europe/Berlin" && local ? local.replace(" ", "T") : undefined;
    if (!rawDate || !calendarDate(rawDate)) { invalid++; continue; }
    const startsAt = screeningDate(rawDate, now);
    if (!startsAt) continue;
    const url = safeUrl(event.url, source.url);
    if (!url || new URL(url).hostname.replace(/^www\./, "") !== "brotfabrik-berlin.de") { invalid++; continue; }
    screenings.push({id: `brotfabrik-${event.id}`, cinema: "Brotfabrik Kino", city: "Berlin", startsAt, url,
      source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(), address: "Caligariplatz 1, 13086 Berlin"});
  }
  const result = deduplicateScreenings(screenings);
  const complete = invalid === 0 && events.length === response.total;
  return {screenings: result, complete, detail: complete ? `Offizielle Brotfabrik-Terminsuche automatisch vollständig abgefragt (${events.length} Suchtreffer). ${result.length ? `${result.length} passende zukünftige Kinovorstellung${result.length === 1 ? "" : "en"}.` : "Kein zukünftiger Kinotermin für Bohemian Rhapsody veröffentlicht."}` : "Die Brotfabrik-Terminsuche konnte nur teilweise ausgewertet werden. Gefundene Termine bleiben sichtbar."};
}

export async function inspectOfficial(source: SourceDefinition, now: number, fetchText: FetchText): Promise<OfficialInspection | null> {
  const host = new URL(source.url).hostname.replace(/^www\./, "");
  if (host === "kino-mannheim.de" || host === "atlantis-kino.de") return inspectCineorderProgramme(await fetchText(source.url), source, now);
  if (host === "babylonberlin.eu" && new URL(source.url).pathname === "/programm") return inspectBabylonProgramme(await fetchText(source.url), source, now);
  if (host === "brotfabrik-berlin.de") {
    const all: unknown[] = [];
    let latest: RecordValue | undefined;
    const start = `${new Date(now - 86_400_000).toISOString().slice(0, 10)} 00:00:00`;
    for (let page = 1; page <= 4; page++) {
      const params = new URLSearchParams({search: "Bohemian Rhapsody", start_date: start, per_page: "50", page: String(page)});
      latest = record(JSON.parse(await fetchText(`https://brotfabrik-berlin.de/wp-json/tribe/events/v1/events?${params}`)));
      if (!Array.isArray(latest?.events) || typeof latest.total !== "number" || typeof latest.total_pages !== "number") throw new Error("Brotfabrik-Terminformat geändert");
      all.push(...latest.events);
      if (page >= latest.total_pages) break;
    }
    return inspectBrotfabrikEvents({...latest, events: all}, source, now);
  }
  if (host === "cinema-quadrat.de") {
    const all: unknown[] = [];
    // Include the preceding day so a UTC/local boundary cannot drop tonight.
    const after = `${new Date(now - 86_400_000).toISOString().slice(0, 10)}T00:00:00`;
    let exhausted = false;
    for (let page = 1; page <= 5; page++) {
      const params = new URLSearchParams({after, orderby: "date", order: "asc", per_page: "100", page: String(page), status: "publish", _fields: "id,type,status,date,link,title"});
      const response = JSON.parse(await fetchText(`https://cinema-quadrat.de/wp-json/wp/v2/showtime?${params}`));
      if (!Array.isArray(response)) throw new Error("Cinema-Quadrat-Terminformat geändert");
      all.push(...response);
      if (response.length < 100) { exhausted = true; break; }
    }
    const inspection = inspectQuadratShows(all, source, now);
    if (!exhausted) return {...inspection, complete: false, detail: "Die öffentliche Terminliste ist größer als das Abruflimit. Gefundene Termine bleiben sichtbar; die Suche ist unvollständig."};
    return inspection;
  }
  if (host === "yorck.de") {
    // Film shells are small and reveal the current deployment's public build ID;
    // the programme JSON avoids fetching the larger, duplicated full HTML page.
    const shell = await fetchText(source.url);
    const script = shell.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
    if (!script) return {screenings: [], complete: false, detail: "Yorcks öffentliches Programm ist gerade nicht automatisch lesbar."};
    let initial: unknown;
    try { initial = JSON.parse(script); } catch { return {screenings: [], complete: false, detail: "Yorcks Programmdaten sind derzeit unvollständig."}; }
    const buildId = string(record(initial)?.buildId);
    if (!buildId || !/^[\w-]{5,100}$/.test(buildId)) return {screenings: [], complete: false, detail: "Die aktuelle Yorck-Programmversion konnte nicht ermittelt werden."};
    const data = JSON.parse(await fetchText(`https://www.yorck.de/_next/data/${buildId}/de/filme.json`));
    return inspectYorckProgramme(data, source, now);
  }
  return null;
}
