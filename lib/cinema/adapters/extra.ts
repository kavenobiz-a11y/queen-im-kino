import type { Screening, SourceDefinition } from "../types";
import { deduplicateScreenings, isTargetFilm, parseKinoheldGroups, safeUrl, screeningDate } from "../parsers";

type FetchText = (url: string, init?: RequestInit) => Promise<string>;
export type ExtraInspection = { screenings: Screening[]; complete: boolean; detail: string };
type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : undefined;
const text = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value.trim() : undefined;
const ARSENAL_ORIGIN = "https://www.arsenal-berlin.de";
const ARSENAL_CALENDAR = `${ARSENAL_ORIGIN}/kalender/`;
const ARSENAL_API = `${ARSENAL_ORIGIN}/api/v1/search/calendar/`;
const GLORIA_PAGES = [
  "https://www.gloria-kamera-kinos.de/de/programm-tickets/gloria-gloriette-altstadt",
  "https://www.gloria-kamera-kinos.de/de/programm-tickets/kamera-neuenheim",
];

/** Public calendar endpoint and tx_solr[page] are declared by Arsenal's own
 * calendar HTML and client. Validate the total, page and document identities
 * before interpreting an absence as a complete published-calendar search. */
export function arsenalCalendarPage(payload: unknown): { rows: ObjectValue[]; total: number; page: number; pages: number } | undefined {
  const content = object(object(payload)?.content);
  const columns = content?.colPos0;
  if (!Array.isArray(columns)) return;
  const data = object(object(object(columns[0])?.content)?.data);
  const documents = object(data?.documents), list = object(documents?.list), pagination = object(documents?.pagination);
  if (object(data?.form)?.pluginNamespace !== "tx_solr" || !Array.isArray(list?.results)) return;
  const total = data?.allResultCount, page = pagination?.current, pages = pagination?.numberOfPages;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0 || list.count !== total
    || typeof page !== "number" || !Number.isInteger(page) || page < 1
    || typeof pages !== "number" || !Number.isInteger(pages) || pages < 0 || (total > 0 && pages < page)) return;
  const rows: ObjectValue[] = [];
  for (const value of list.results) {
    const row = object(value);
    if (!row || row.type !== "movieIndex" || typeof row.id !== "number" || typeof row.title !== "string"
      || (row.movieTitles !== null && (!Array.isArray(row.movieTitles) || !row.movieTitles.every(title => typeof title === "string")))
      || !text(row.dateText) || !Array.isArray(row.location)) return;
    rows.push(row);
  }
  return { rows, total, page, pages };
}

function arsenalFilm(row: ObjectValue): boolean {
  return isTargetFilm(row.title, row.year) || (Array.isArray(row.movieTitles) && row.movieTitles.some(title => isTargetFilm(title, row.year)));
}

function arsenalUrl(value: unknown): string | undefined {
  const url = safeUrl(value, ARSENAL_ORIGIN);
  return url && new URL(url).origin === ARSENAL_ORIGIN ? url : undefined;
}

/** Calendar dateText omits the year. An accepted result MUST instead use the
 * exact UTC/TZID timestamp in that event's linked iCalendar file. */
export function parseArsenalEvent(ics: string, row: ObjectValue, source: SourceDefinition, now: number): { screenings: Screening[]; valid: boolean } {
  const events = [...ics.replace(/\r?\n[ \t]/g, "").matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)\r?\nEND:VEVENT/g)];
  if (!arsenalFilm(row) || events.length !== 1) return { screenings: [], valid: false };
  const body = events[0][1];
  if (/^STATUS:(?:CANCELLED|TENTATIVE)\s*$/m.test(body)) return { screenings: [], valid: true };
  const summary = body.match(/^SUMMARY:(.*)$/m)?.[1].trim().replace(/\s*·\s*$/, "");
  if (!summary || (!isTargetFilm(summary, row.year) && summary !== row.title)) return { screenings: [], valid: false };
  const date = body.match(/^DTSTART(?:;TZID=([^:\r\n]+))?:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)\s*$/m);
  if (!date || (date[1] && !["Europe/Berlin", "UTC"].includes(date[1])) || (!date[1] && !date[8])) return { screenings: [], valid: false };
  const raw = `${date[2]}-${date[3]}-${date[4]}T${date[5]}:${date[6]}:${date[7]}${date[8] || (date[1] === "UTC" ? "Z" : "")}`;
  const startsAt = screeningDate(raw, now);
  if (!startsAt) return { screenings: [], valid: Number.isFinite(Date.parse(raw)) && Date.parse(raw) <= now };
  const location = body.match(/^LOCATION:(.*)$/m)?.[1].trim();
  const declared = Array.isArray(row.location) && row.location.length === 1 ? text(row.location[0]) : undefined;
  if (!location || !declared || location !== declared) return { screenings: [], valid: false };
  const cinema = location;
  // The institute also runs events away from its own cinema. Do not assign the
  // Wedding venue point to another explicitly named event location.
  const city = /^(?:Kino )?Arsenal$/i.test(cinema) ? "Berlin" : "Ort nicht angegeben";
  const url = safeUrl(row.salesUrl, ARSENAL_ORIGIN) || arsenalUrl(row.url) || ARSENAL_CALENDAR;
  return { valid: true, screenings: [{ id: `arsenal-${row.id}-${startsAt}`, cinema, city, startsAt, url,
    source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(),
    ...(text(row.languageVersion) ? {language: text(row.languageVersion)} : {}) }] };
}

async function inspectArsenal(source: SourceDefinition, now: number, fetchText: FetchText): Promise<ExtraInspection> {
  const shell = await fetchText(ARSENAL_CALENDAR);
  if (!shell.includes(`data-endpoint="${ARSENAL_API}"`)) return { screenings: [], complete: false, detail: "Der offizielle Arsenal-Kalender hat sein Datenformat geändert." };
  const first = arsenalCalendarPage(JSON.parse(await fetchText(ARSENAL_API)));
  if (!first || first.page !== 1) return { screenings: [], complete: false, detail: "Die offiziellen Arsenal-Kalenderdaten konnten nicht sicher gelesen werden." };
  const rows = [...first.rows];
  let complete = first.pages <= 6;
  for (let page = 2; page <= Math.min(first.pages, 6); page++) {
    const params = new URLSearchParams({"tx_solr[page]": String(page)});
    try {
      const next = arsenalCalendarPage(JSON.parse(await fetchText(`${ARSENAL_API}?${params}`)));
      if (!next || next.page !== page || next.total !== first.total || next.pages !== first.pages) { complete = false; break; }
      rows.push(...next.rows);
    } catch { complete = false; break; }
  }
  const unique = new Map(rows.map(row => [row.id, row]));
  if (unique.size !== first.total) complete = false;
  // Arsenal currently publishes an occasional row with an empty title and
  // null movieTitles (observed for Critico). Its own linked ICS still supplies
  // SUMMARY. Resolve that explicit omission instead of stopping the whole page
  // or silently claiming that the unidentified film cannot be our target.
  const recoveredCalendars = new Map<unknown, string>();
  const missingTitles = [...unique.values()].filter(row => !text(row.title) && (!Array.isArray(row.movieTitles) || !row.movieTitles.some(title => text(title))));
  if (missingTitles.length > 4) complete = false;
  for (const row of missingTitles.slice(0, 4)) {
    const url = arsenalUrl(row.icsUrl);
    if (!url || !new URL(url).pathname.endsWith("/calendar.ics")) { complete = false; continue; }
    try {
      const ics = await fetchText(url);
      const summary = ics.replace(/\r?\n[ \t]/g, "").match(/^SUMMARY:(.*)$/m)?.[1].trim().replace(/\s*·\s*$/, "");
      if (!summary || !ics.includes("BEGIN:VEVENT")) { complete = false; continue; }
      row.title = summary; row.movieTitles = [summary]; recoveredCalendars.set(row.id, ics);
    } catch { complete = false; }
  }
  const unresolvedTitles = missingTitles.filter(row => !text(row.title)).length;
  const targets = [...unique.values()].filter(arsenalFilm), screenings: Screening[] = [];
  if (targets.length > 6) complete = false;
  for (const row of targets.slice(0, 6)) {
    const ics = arsenalUrl(row.icsUrl);
    if (!ics || !new URL(ics).pathname.endsWith("/calendar.ics")) { complete = false; continue; }
    try {
      const parsed = parseArsenalEvent(recoveredCalendars.get(row.id) || await fetchText(ics), row, source, now);
      screenings.push(...parsed.screenings);
      if (!parsed.valid) complete = false;
    } catch { complete = false; }
  }
  return {screenings: deduplicateScreenings(screenings), complete,
    detail: `Offizieller Arsenal-Kalender: ${unique.size} von ${first.total} veröffentlichten Programmeinträgen automatisch geprüft. ${targets.length ? "Passende Termine werden mit dem verknüpften Kalenderdatum einschließlich Jahr und Uhrzeit abgeglichen." : `${complete ? "Darin" : "In den lesbaren Titeln"} kein Eintrag für Bohemian Rhapsody (2018).`}${unresolvedTitles ? ` ${unresolvedTitles} ${unresolvedTitles === 1 ? "Eintrag hat" : "Einträge haben"} keinen eindeutig lesbaren Filmtitel.` : ""}${complete ? "" : " Der Abgleich ist unvollständig; gefundene Termine bleiben sichtbar."}`};
}

function validGloriaShell(html: string, index: number): boolean {
  const raw = html.match(/var\s+kinoheldEframeSettings\s*=\s*(\{[\s\S]*?\})\s*;/)?.[1];
  if (!raw) return false;
  try {
    const settings = JSON.parse(raw);
    return settings.baseUrl === "https://www.kinoheld.de" && settings.cinemaPath === "site/cinemaGroup/shows/movies"
      && settings.ref === "597" && settings.cid === ["NzIzNTY0", "Nzc1Njgw"][index];
  } catch { return false; }
}

/** Both official programme pages embed Kinoheld. Their public widget metadata
 * identifies cinema 597 (Gloria/Gloriette) and 640 (Kamera). Read both actual
 * cinema programmes, never a single made-up location for the group. */
async function inspectGloria(source: SourceDefinition, now: number, fetchText: FetchText): Promise<ExtraInspection> {
  const shells = await Promise.all(GLORIA_PAGES.map(url => fetchText(url)));
  if (!shells.every(validGloriaShell)) return { screenings: [], complete: false, detail: "Die offiziellen Gloria/Kamera-Programmverknüpfungen konnten nicht bestätigt werden." };
  const groups: Parameters<typeof parseKinoheldGroups>[0] = [];
  let complete = false, valid = true, futureShows = 0;
  for (let page = 1; page <= 3; page++) {
    const query = `query { gloria:cinema(id:"597"){id name city{name}} kamera:cinema(id:"640"){id name city{name}} showGroups(cinemaIds:["597","640"],first:100,page:${page}) { paginatorInfo{hasMorePages currentPage} data { name movie{title productionYear} cinema{id name urlSlug latitude longitude city{name urlSlug}} shows(excludeExpired:true){data{id name urlSlug beginning deeplink flags{name code} cinema{id name urlSlug street latitude longitude city{name urlSlug latitude longitude}}}} } } }`;
    const payload = JSON.parse(await fetchText("https://next-live.kinoheld.de/graphql", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({query})}));
    const data = payload?.data, programme = data?.showGroups;
    if (payload.errors?.length || data?.gloria?.id !== "597" || data?.kamera?.id !== "640"
      || data.gloria.city?.name !== "Heidelberg" || data.kamera.city?.name !== "Heidelberg"
      || !/Gloria.*Gloriette/i.test(data.gloria.name) || !/Kamera/i.test(data.kamera.name)
      || !Array.isArray(programme?.data) || typeof programme.paginatorInfo?.hasMorePages !== "boolean" || programme.paginatorInfo.currentPage !== page) {
      valid = false; break;
    }
    for (const group of programme.data) {
      if (!text(group.name) || !text(group.movie?.title) || !["597", "640"].includes(String(group.cinema?.id)) || !Array.isArray(group.shows?.data)) { valid = false; continue; }
      for (const show of group.shows.data) {
        if (!text(show.name) || !text(show.id) || !text(show.beginning) || !["597", "640"].includes(String(show.cinema?.id)) || !Number.isFinite(Date.parse(show.beginning))) { valid = false; continue; }
        if (screeningDate(show.beginning, now)) futureShows++;
      }
      groups.push(group);
    }
    if (!programme.paginatorInfo.hasMorePages) { complete = true; break; }
  }
  const screenings = parseKinoheldGroups(groups, now).map(show => ({...show, source: source.name, sourceUrl: source.url}));
  return {screenings: deduplicateScreenings(screenings), complete: complete && valid,
    detail: `Offizielle Gloria/Kamera-Programme: ${groups.length} Filmprogramme und ${futureShows} zukünftige Vorstellungen beider Kinostandorte automatisch gelesen (Gloria/Gloriette und Kamera).${complete && valid ? "" : " Der Abgleich ist unvollständig; gefundene Termine bleiben sichtbar."}`};
}

export async function inspectExtra(source: SourceDefinition, now: number, fetchText: FetchText): Promise<ExtraInspection | null> {
  if (source.id === "berlin-arsenal") return inspectArsenal(source, now, fetchText);
  if (source.id === "heidelberg-gloria") return inspectGloria(source, now, fetchText);
  return null;
}
