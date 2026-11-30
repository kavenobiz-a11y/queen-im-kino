import type { Screening, SourceDefinition } from "../types";
import { attribute, isTargetFilm, jsonLdObjects, parseCoordinates, parseStructuredScreenings, safeUrl, screeningDate, visibleText } from "../parsers";
export type ProgrammeResult = {
    screenings: Screening[];
    complete: boolean;
    detail: string;
};
type FetchText = (url: string, init?: RequestInit) => Promise<string>;
function row(source: SourceDefinition, startsAt: string, id: string, url?: string): Screening {
    return { id: `${source.id}-${id}`, cinema: source.name.split(" · ")[0], city: source.locality || source.city, startsAt, url: safeUrl(url, source.url) || source.url, source: source.name, sourceUrl: source.url, verifiedAt: new Date().toISOString() };
}
function isoDay(day: number, month: number, year: number): string | undefined {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
        return;
    return date.toISOString().slice(0, 10);
}
function inferDay(text: string, base: string): string | undefined {
    if (/^Heute/i.test(text))
        return base;
    if (/^Morgen/i.test(text))
        return new Date(Date.parse(base) + 86400000).toISOString().slice(0, 10);
    const match = text.match(/\b(\d{1,2})\.(\d{1,2})\.(?:(\d{4}|\d{2})(?:\D|$))?/);
    if (!match)
        return;
    let year = match[3] ? Number(match[3]) : Number(base.slice(0, 4));
    if (year < 100)
        year += 2000;
    let value = isoDay(+match[1], +match[2], year);
    if (!match[3] && value && Date.parse(value) < Date.parse(base) - 30 * 86400000)
        value = isoDay(+match[1], +match[2], year + 1);
    return value;
}
export function parseKinopolisProgramme(html: string, source: SourceDefinition, now = Date.now()): ProgrammeResult {
    const base = html.match(/programDate\s*=\s*new Date\(['"](\d{4}-\d{2}-\d{2})['"]\)/)?.[1]
        || html.match(/data-x-date=['"](\d{4}-\d{2}-\d{2}) /)?.[1];
    const starts = [...html.matchAll(/<(?:section|div)\b[^>]*class=['"][^'"]*\bmovie\s+mb-2\b[^'"]*['"][^>]*>/gi)];
    const detailHeading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
    const detailTitle = detailHeading ? visibleText(detailHeading.split(/<span\b/i)[0]).replace(/\s*\/\s*$/, "") : "";
    if (!base || (!starts.length && (!detailTitle || !html.includes("data-performance-ids"))))
        return { screenings: [], complete: false, detail: "Das veröffentlichte Programmformat konnte nicht sicher zugeordnet werden." };
    const screenings: Screening[] = [];
    let valid = 0;
    let targetFailed = false;
    let futureEvidence = false;
    for (let i = 0; i < Math.max(starts.length, 1); i++) {
        const block = starts.length ? html.slice(starts[i].index, starts[i + 1]?.index || html.length) : html;
        const title = starts.length ? visibleText(block.match(/<a\b[^>]*class=['"][^'"]*\bhl-link\b[^'"]*['"][^>]*>([\s\S]*?)<\/a>/i)?.[1] || "") : detailTitle;
        if (!title)
            continue;
        const dates = new Map<string, string>();
        for (const nav of block.matchAll(/<div\b[^>]*\bdata-performance-ids\s*=\s*['"]?\[([^\]]+)\]['"]?[^>]*>[\s\S]*?<div\b[^>]*class=['"]prog-nav__day['"][^>]*>([\s\S]*?)<\/div>/gi)) {
            const date = inferDay(visibleText(nav[2]), base);
            if (date) {
                if (Date.parse(date) + 86400000 > now)
                    futureEvidence = true;
                for (const id of nav[1].split(","))
                    dates.set(id.trim().replace(/['"]/g, ""), date);
            }
        }
        if (dates.size)
            valid++;
        const year = visibleText(block).match(/Produktionsjahr:\s*(\d{4})/)?.[1];
        if (!isTargetFilm(title, year))
            continue;
        const performances = [...block.matchAll(/<div\b[^>]*class=['"][^'"]*\bprog2__cont\b[^'"]*['"][^>]*data-performance-id=['"]([^'"]+)['"][^>]*>/gi)];
        if (!performances.length)
            targetFailed = true;
        for (let p = 0; p < performances.length; p++) {
            const item = block.slice(performances[p].index, performances[p + 1]?.index || block.length);
            const date = dates.get(performances[p][1]);
            const time = item.match(/<(?:a|div)\b[^>]*class=['"][^'"]*\bprog2__time\b[^'"]*['"][^>]*>\s*(\d{1,2}:\d{2})\s*<\//i)?.[1];
            if (!date || !time) {
                targetFailed = true;
                continue;
            }
            const startsAt = screeningDate(`${date}T${time.padStart(5, "0")}:00`, now);
            if (!startsAt)
                continue;
            const link = item.match(/href=['"]([^'"]*\/programm\/vorstellung\/[^'"]+)['"]/i)?.[1];
            const s = row(source, startsAt, performances[p][1], link);
            s.verifiedAt = new Date(now).toISOString();
            screenings.push(s);
        }
    }
    return { screenings, complete: valid > 0 && !targetFailed && futureEvidence, detail: `${valid} veröffentlichte Filmprogramme mit datierten Vorstellungs-IDs automatisch abgeglichen${futureEvidence ? "" : "; ein aktueller Zeitraum ist nicht bestätigt"}.` };
}
function jsonValue(text: string, offset: number): unknown {
    let depth = 0, quoted = false, escaped = false;
    for (let i = offset; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (escaped)
                escaped = false;
            else if (c === "\\")
                escaped = true;
            else if (c === '"')
                quoted = false;
            continue;
        }
        if (c === '"') {
            quoted = true;
            continue;
        }
        if (c === "[" || c === "{")
            depth++;
        else if (c === "]" || c === "}") {
            depth--;
            if (depth === 0) {
                try {
                    return JSON.parse(text.slice(offset, i + 1));
                }
                catch {
                    return;
                }
            }
        }
    }
}
function rscStream(html: string): string {
    let stream = "";
    for (const chunk of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
        try {
            stream += JSON.parse(chunk[1]);
        }
        catch { /* A malformed chunk cannot establish completeness. */ }
    }
    return stream;
}
export function parseLuxorProgramme(html: string, source: SourceDefinition, now = Date.now()): ProgrammeResult {
    const stream = rscStream(html);
    const showsAt = stream.indexOf('"initialShowings":[');
    const moviesAt = stream.indexOf('"allContents":[');
    const shows = showsAt >= 0 ? jsonValue(stream, showsAt + '"initialShowings":'.length) : undefined;
    const movies = moviesAt >= 0 ? jsonValue(stream, moviesAt + '"allContents":'.length) : undefined;
    if (!Array.isArray(shows) || !Array.isArray(movies) || !shows.length || !movies.length)
        return { screenings: [], complete: false, detail: "Die strukturierten Vorstellungsdaten waren nicht vollständig lesbar." };
    const titles = new Map(movies.map(movie => [String(movie.id), movie]));
    const screenings: Screening[] = [];
    let malformed = false, futureEvidence = false;
    for (const show of shows) {
        const movie = titles.get(String(show.contentId));
        if (!movie || typeof show.startDatetime !== "string") {
            malformed = true;
            continue;
        }
        const startsAt = screeningDate(show.startDatetime, now);
        if (!startsAt || show.state !== "scheduled")
            continue;
        futureEvidence = true;
        if (!isTargetFilm(movie.title, movie.releaseYear))
            continue;
        const s = row(source, startsAt, String(show.id), show.onlineTicketUrl || show.ticketUrls?.default);
        s.verifiedAt = new Date(now).toISOString();
        s.cinema = source.id === "heidelberg-luxor" ? "Luxor-Filmpalast Heidelberg" : source.name;
        s.language = [show.isOriginalLanguage ? "OV" : null, show.isSubtitled ? "OmU" : null, show.language].filter(Boolean).join(" · ");
        const geo = html.match(/"@type":"MovieTheater"[\s\S]*?"geo":\{"@type":"GeoCoordinates","latitude":([\d.]+),"longitude":([\d.]+)/);
        const coordinates = parseCoordinates(geo?.[1], geo?.[2]);
        if (coordinates) {
            s.coordinates = coordinates;
            s.locationPrecision = "cinema";
            s.locationSourceUrl = source.url;
        }
        screenings.push(s);
    }
    return { screenings, complete: !malformed && futureEvidence, detail: `${movies.length} Filme und ${shows.length} veröffentlichte Vorstellungen mit Datum, Uhrzeit und Ticketlink automatisch abgeglichen (einschließlich angekündigter Specials)${futureEvidence ? "" : "; ein aktueller Zeitraum ist nicht bestätigt"}.` };
}
export function parseWeinheimProgramme(html: string, source: SourceDefinition, now = Date.now()): ProgrammeResult {
    const range = visibleText(html).match(/Programm von\s*(\d{1,2})\.(\d{1,2})\.\s*-\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/i);
    const headings = [...html.matchAll(/<h4\b[^>]*class=['"]mt_title['"][^>]*>([\s\S]*?)<\/h4>/gi)];
    if (!range || !headings.length)
        return { screenings: [], complete: false, detail: "Die datierte Wochenübersicht konnte nicht vollständig gelesen werden." };
    const endYear = +range[5];
    const year = +range[2] > +range[4] ? endYear - 1 : endYear;
    const start = isoDay(+range[1], +range[2], year);
    if (!start)
        return { screenings: [], complete: false, detail: "Das Programmdatum ist ungültig." };
    const screenings: Screening[] = [];
    let valid = 0, targetFailed = false;
    for (let i = 0; i < headings.length; i++) {
        const block = html.slice(headings[i].index, headings[i + 1]?.index || html.length);
        const title = visibleText(headings[i][1]);
        const table = block.match(/<table\b[^>]*>([\s\S]*?)<\/table>/i)?.[1];
        const rows = table ? [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(match => [...match[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell => visibleText(cell[1]))) : [];
        const expected = ["Donnerstag", "Freitag", "Samstag", "Sonntag", "Montag", "Dienstag", "Mittwoch"];
        if (!expected.every((day, index) => rows[0]?.[index] === day)) {
            if (isTargetFilm(title))
                targetFailed = true;
            continue;
        }
        valid++;
        if (!isTargetFilm(title))
            continue;
        for (const cells of rows.slice(1)) {
            if (cells.length !== 7) {
                targetFailed = true;
                continue;
            }
            cells.forEach((cell, dayIndex) => {
                for (const match of cell.matchAll(/\b(\d{1,2}):(\d{2})\b/g)) {
                    const date = new Date(Date.parse(start) + dayIndex * 86400000).toISOString().slice(0, 10);
                    const startsAt = screeningDate(`${date}T${match[1].padStart(2, "0")}:${match[2]}:00`, now);
                    if (!startsAt)
                        continue;
                    const link = block.match(/<a\b[^>]*href=['"]([^'"]*\/pages\/topics\/[^'"]+)['"]/i)?.[1];
                    const s = row(source, startsAt, startsAt, link);
                    s.verifiedAt = new Date(now).toISOString();
                    screenings.push(s);
                }
            });
        }
    }
    const end = isoDay(+range[3], +range[4], endYear);
    const fresh = !!end && !!screeningDate(`${end}T23:59:59`, now);
    return { screenings, complete: valid === headings.length && !targetFailed && fresh, detail: `${valid} Filmprogramme in der datierten Wochenübersicht vom ${range[1]}.${range[2]}. bis ${range[3]}.${range[4]}.${range[5]} automatisch abgeglichen${fresh ? "" : "; dieser Zeitraum ist nicht mehr aktuell"}.` };
}
export function parseAugustinumProgramme(html: string, source: SourceDefinition, now = Date.now()): ProgrammeResult {
    const panels = [...html.matchAll(/<div\b[^>]*class=['"]accordion__panel['"][^>]*>/gi)];
    const screenings: Screening[] = [];
    let events = 0, malformed = false, futureEvidence = false;
    for (let i = 0; i < panels.length; i++) {
        const block = html.slice(panels[i].index, panels[i + 1]?.index || html.length);
        if (!/CINEMA AUGUSTINUM|<dt>Veranstaltungsart<\/dt><dd>Filmvorführung<\/dd>/i.test(block))
            continue;
        const title = visibleText(block.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || "");
        const dateText = visibleText(block.match(/<dt>Datum<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/i)?.[1] || "");
        const timeText = visibleText(block.match(/<dt>Uhrzeit<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/i)?.[1] || "");
        const date = dateText.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s*$/);
        const time = timeText.match(/^(\d{1,2}):(\d{2})\s*Uhr$/);
        if (!title || !date || !time) {
            malformed = true;
            continue;
        }
        events++;
        const day = isoDay(+date[1], +date[2], +date[3]);
        const startsAt = day && screeningDate(`${day}T${time[1].padStart(2, "0")}:${time[2]}:00`, now);
        if (!startsAt)
            continue;
        futureEvidence = true;
        if (!isTargetFilm(title))
            continue;
        const link = block.match(/href=['"](#[^'"]+)['"]/i)?.[1];
        const s = row(source, startsAt, startsAt, link);
        s.verifiedAt = new Date(now).toISOString();
        screenings.push(s);
    }
    return { screenings, complete: events > 0 && !malformed && futureEvidence, detail: `${events} veröffentlichte Filmveranstaltungen mit eindeutigem Datum und Uhrzeit automatisch abgeglichen${futureEvidence ? "" : "; ein zukünftiger Zeitraum ist nicht bestätigt"}.` };
}
export function parseCineplexProgramme(html: string, source: SourceDefinition, now = Date.now()): ProgrammeResult {
    const stream = rscStream(html), start = stream.indexOf('"programUIData":['), cityStart = stream.indexOf('"cityList":[');
    const movies = start >= 0 ? jsonValue(stream, start + '"programUIData":'.length) : undefined;
    const cities = cityStart >= 0 ? jsonValue(stream, cityStart + '"cityList":'.length) : undefined;
    if (!Array.isArray(movies) || !movies.length)
        return { screenings: [], complete: false, detail: "Das Cineplex-Programm konnte nicht vollständig gelesen werden." };
    const venues = new Map<string, {
        city: string;
        coordinates?: {
            latitude: number;
            longitude: number;
        };
    }>();
    if (Array.isArray(cities))
        for (const city of cities)
            for (const venue of city.cityCenters || [])
                if (typeof venue.centerName === "string")
                    venues.set(venue.centerName, { city: city.cityName, coordinates: parseCoordinates(venue.centerLocation?.lat, venue.centerLocation?.lon) });
    const screenings: Screening[] = [];
    let valid = 0, futureEvidence = false, invalid = false;
    for (const movie of movies) {
        if (typeof movie.movieTitle !== "string" || !Array.isArray(movie.performances)) {
            invalid = true;
            continue;
        }
        for (const show of movie.performances) {
            if (typeof show.performanceDateAndTime !== "string" || !show.performanceId || typeof show.centerName !== "string") {
                invalid = true;
                continue;
            }
            valid++;
            const startsAt = screeningDate(show.performanceDateAndTime, now);
            if (!startsAt)
                continue;
            futureEvidence = true;
            if (!isTargetFilm(movie.movieTitle, movie.movieProductionYear) || show.performanceIsCancelled === true)
                continue;
            if (show.performanceIsPaused === true) {
                invalid = true;
                continue;
            }
            const venue = venues.get(show.centerName), id = String(show.performanceId), kasse = String(show.centerCineOrderNumber || "");
            const url = /^[A-Z0-9]+$/i.test(id) && /^\d+$/.test(kasse) ? `https://tickets.cineplex.de/checkout/${kasse}/${id}` : source.url;
            const s = row(source, startsAt, id, url);
            s.cinema = show.centerName;
            s.city = venue?.city || source.city;
            s.verifiedAt = new Date(now).toISOString();
            if (venue?.coordinates) {
                s.coordinates = venue.coordinates;
                s.locationPrecision = "cinema";
                s.locationSourceUrl = source.url;
            }
            screenings.push(s);
        }
    }
    return { screenings, complete: !invalid && valid > 0 && futureEvidence, detail: `${movies.length} Filme und ${valid} veröffentlichte Cineplex-Vorstellungen mit eindeutigen Vorstellungs-IDs automatisch abgeglichen${futureEvidence ? "" : "; ein aktueller Zeitraum ist nicht bestätigt"}.` };
}
async function inspectKinopolisPresale(html: string, source: SourceDefinition, now: number, fetchText: FetchText): Promise<ProgrammeResult> {
    const entries = [...html.matchAll(/<a\b[^>]*href=['"]([^'"]*\/filmdetail\/[^'"]+)['"][^>]*class=['"][^'"]*\bhl-link\b[^'"]*['"][^>]*>([\s\S]*?)<\/a>/gi)];
    const titles = new Map(entries.map(entry => [entry[1], visibleText(entry[2])]));
    if (!titles.size || !/<body\b[^>]*data-x-date=['"]\d{4}-\d{2}-\d{2}/i.test(html))
        return { screenings: [], complete: false, detail: "Die offizielle Vorverkaufsliste konnte nicht vollständig gelesen werden." };
    const target = [...titles].filter(([, title]) => isTargetFilm(title));
    if (!target.length)
        return { screenings: [], complete: true, detail: `${titles.size} aktuell veröffentlichte Vorverkaufsfilme automatisch abgeglichen. Bohemian Rhapsody ist darin nicht gelistet.` };
    const results = await Promise.all(target.slice(0, 3).map(async ([path]) => {
        const url = safeUrl(path, source.url);
        if (!url || new URL(url).hostname !== new URL(source.url).hostname)
            return { screenings: [], complete: false, detail: "Ungültiger Programmlink." };
        return parseKinopolisProgramme(await fetchText(url), source, now);
    }));
    return { screenings: results.flatMap(result => result.screenings), complete: target.length <= 3 && results.every(result => result.complete), detail: "Die passenden Filme im offiziellen Vorverkauf wurden einschließlich ihrer verlinkten Spielzeiten automatisch geprüft." };
}
function karlstorProgrammeRows(html: string, source: SourceDefinition) {
    const start=html.indexOf("Unser Spielplan"), rows: {title:string;url:string;day:string;time:string}[]=[];
    if(start<0) return rows;
    let day="";
    for(const match of html.slice(start).matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)) {
        const cells=[...match[2].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
        const date=cells[1]&&visibleText(cells[1][1]).match(/\b(\d{2})\.(\d{2})\.?/);
        if(date) day=`${date[1]}.${date[2]}`;
        if(/vorstellung-vergangen/.test(match[1])) continue;
        const link=[...match[2].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].find(link=>/\bLinkBold\b/.test(attribute(link[1],"class")||""));
        if(!link) continue;
        const title=visibleText(link[2]).replace(/,\s*(DF|OV|OmU|OmeU|OmdtU)\s*$/i," ($1)");
        const url=safeUrl(attribute(link[1],"href")?.trim(),source.url);
        if(!title||!url||new URL(url).origin!==new URL(source.url).origin||!new URL(url).pathname.startsWith("/programm/")) continue;
        rows.push({title,url,day,time:cells[2]&&visibleText(cells[2][1]).match(/\b(\d{2}:\d{2})\s*Uhr/)?.[1]||""});
    }
    return rows;
}
/** The homepage JSON-LD is only a short preview. Search every published table
 * title, and resolve matching film pages for complete year-bearing timestamps. */
export function parseKarlstorProgramme(html:string,source:SourceDefinition,now=Date.now(),details:string[]=[]):ProgrammeResult {
    const rows=karlstorProgrammeRows(html,source), targets=rows.filter(row=>isTargetFilm(row.title));
    const documents=[html,...details],events=documents.flatMap(jsonLdObjects).filter(object=>object["@type"]==="ScreeningEvent");
    const future=events.filter(event=>screeningDate(event.startDate,now));
    const valid=events.every(event=>{
        const location=event.location as {name?:unknown;address?:{addressLocality?:unknown}}|undefined;
        return typeof event.name==="string"&&typeof event.startDate==="string"&&!!screeningDate(event.startDate,Date.parse(event.startDate.slice(0,10))-86400000)&&typeof location?.name==="string"&&typeof location.address?.addressLocality==="string";
    });
    const screenings=documents.flatMap(document=>parseStructuredScreenings(document,source,now)).map(show=>show.cinema==="Karlstorkino, Heidelberg"?{...show,cinema:"Karlstorkino (Südstadt)"}:show);
    const resolved=targets.every(row=>events.some(event=>{
        const work=event.workPresented as {name?:unknown}|undefined;
        if(!isTargetFilm(work?.name||event.name)||safeUrl(event.url,source.url)!==row.url||typeof event.startDate!=="string") return false;
        const date=screeningDate(event.startDate,now-86400000);
        if(!date) return false;
        const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Berlin",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(date));
        const part=(type:string)=>parts.find(part=>part.type===type)?.value;
        return `${part("day")}.${part("month")}`===row.day&&`${part("hour")}:${part("minute")}`===row.time;
    }));
    const complete=rows.length>0&&events.length>0&&future.length>0&&valid&&resolved;
    return {screenings,complete,detail:`${rows.length} Programmeinträge im vollständigen offiziellen Karlstorkino-Spielplan automatisch nach dem Filmtitel geprüft; ${events.length} strukturierte Termine zum Datumsabgleich gelesen.${complete?"":" Nicht alle passenden Spielzeiten oder der aktuelle Zeitraum konnten eindeutig bestätigt werden."}`};
}
export async function inspectRegional(source: SourceDefinition, now: number, fetchText: FetchText): Promise<ProgrammeResult | null> {
    if (source.id === "viernheim-kinopolis-vorverkauf")
        return inspectKinopolisPresale(await fetchText(source.url), source, now, fetchText);
    if(source.id==="heidelberg-karlstor") {
        const html=await fetchText(source.url),links=[...new Set(karlstorProgrammeRows(html,source).filter(row=>isTargetFilm(row.title)).map(row=>row.url))];
        const details=await Promise.all(links.slice(0,3).map(async url=>{try{return await fetchText(url);}catch{return "";}}));
        const result=parseKarlstorProgramme(html,source,now,details);
        return {...result,complete:result.complete&&links.length<=3};
    }
    const parser = source.id === "weinheim-modern" ? parseWeinheimProgramme : source.id === "viernheim-kinopolis" ? parseKinopolisProgramme : ["heidelberg-luxor", "bensheim-luxor", "walldorf-luxor"].includes(source.id) ? parseLuxorProgramme : source.id === "heidelberg-augustinum" ? parseAugustinumProgramme : source.id === "mannheim-cineplex" ? parseCineplexProgramme : null;
    if (!parser)
        return null;
    return parser(await fetchText(source.url), source, now);
}
