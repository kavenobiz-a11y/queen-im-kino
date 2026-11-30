import type { City, Screening, SourceDefinition } from "./types";
import { coordinatePair, lookupVenueGeo } from "./geo";
const TARGET_CITIES: City[] = ["Weinheim", "Viernheim", "Mannheim", "Heidelberg", "Berlin"];
const FILM_TITLE = /^bohemian\s+rhapsody(?:\s*(?:[–—-]\s*)?\(?(?:2018|ov|omu|omeu|omdtu|df|sing[- ]?along|mitsingversion|best of cinema|4k)\)?)*$/i;
export function normalizeTitle(value: unknown): string {
    return typeof value === "string" ? value.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim() : "";
}
export function isTargetFilm(title: unknown, year?: unknown): boolean {
    return FILM_TITLE.test(normalizeTitle(title)) && (year === undefined || year === null || String(year) === "2018");
}
export function matchCity(value: unknown): City | undefined {
    if (typeof value !== "string")
        return;
    const normal = value.trim().toLowerCase().replace(/,\s*(universitätsstadt|neckar|bergstraße)$/, "");
    return TARGET_CITIES.find(city => city.toLowerCase() === normal);
}
export function safeUrl(value: unknown, base: string): string | undefined {
    if (typeof value !== "string" || !value.trim())
        return;
    try {
        const url = new URL(value, base);
        if (url.protocol !== "https:" && url.protocol !== "http:")
            return;
        if (url.username || url.password)
            return;
        return url.toString();
    }
    catch {
        return;
    }
}
/** A showtime must have a calendar date AND a time. Bare release dates cannot
 * become screenings. Offset-free structured showtimes are German local time. */
export function screeningDate(value: unknown, now: number): string | undefined {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value))
        return;
    const parts = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)!;
    const day = new Date(Date.UTC(+parts[1], +parts[2] - 1, +parts[3]));
    if (day.toISOString().slice(0, 10) !== value.slice(0, 10) || +parts[4] > 23 || +parts[5] > 59)
        return;
    let date: Date;
    if (/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
        date = new Date(value);
    }
    else {
        const clean = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
        if (!clean)
            return;
        const utc = Date.UTC(+clean[1], +clean[2] - 1, +clean[3], +clean[4], +clean[5], +(clean[6] || 0));
        const zone = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", timeZoneName: "shortOffset" }).formatToParts(new Date(utc)).find(part => part.type === "timeZoneName")?.value;
        const offset = zone?.match(/GMT([+-]\d+)/)?.[1];
        if (!offset)
            return;
        date = new Date(utc - Number(offset) * 3600000);
    }
    if (!Number.isFinite(date.getTime()) || date.getTime() <= now)
        return;
    // Ignore malformed distant-future years, while retaining announced specials.
    if (date.getTime() > now + 730 * 86400000)
        return;
    return date.toISOString();
}
type KinoheldShow = {
    id?: string;
    name?: string;
    beginning?: string;
    deeplink?: string;
    urlSlug?: string;
    flags?: Array<{
        name?: string;
        code?: string;
    }>;
    cinema?: {
        name?: string;
        street?: string;
        urlSlug?: string;
        latitude?: number | string;
        longitude?: number | string;
        city?: {
            name?: string;
            urlSlug?: string;
            latitude?: number | string;
            longitude?: number | string;
        };
    };
};
type KinoheldGroup = {
    name?: string;
    movie?: {
        title?: string;
        productionYear?: string | number;
    };
    cinema?: KinoheldShow["cinema"];
    shows?: {
        data?: KinoheldShow[];
    };
};
export function parseKinoheldGroups(groups: KinoheldGroup[], now = Date.now()): Screening[] {
    const screenings: Screening[] = [];
    const verifiedAt = new Date(now).toISOString();
    for (const group of groups) {
        // API is scoped by movie ID as well, but validate the returned identity.
        if (!group.movie || !isTargetFilm(group.movie.title, group.movie.productionYear))
            continue;
        for (const show of group.shows?.data || []) {
            if (!isTargetFilm(show.name || group.name))
                continue;
            const cinema = show.cinema || group.cinema;
            const city = normalizeTitle(cinema?.city?.name);
            const startsAt = screeningDate(show.beginning, now);
            if (!city || !startsAt || !cinema?.name || !show.id)
                continue;
            const sourceUrl = "https://www.kinoheld.de/film/bohemian-rhapsody";
            const publicBookingUrl = cinema.city?.urlSlug && cinema.urlSlug && show.urlSlug
                ? `https://www.kinoheld.de/kino/${encodeURIComponent(cinema.city.urlSlug)}/${encodeURIComponent(cinema.urlSlug)}/vorstellung/${encodeURIComponent(show.urlSlug)}` : sourceUrl;
            const url = safeUrl(show.deeplink, sourceUrl) || publicBookingUrl;
            const flags = (show.flags || []).map(flag => flag.code || flag.name || "").filter(Boolean);
            const coordinates = parseCoordinates(cinema.latitude, cinema.longitude);
            const municipality = parseCoordinates(cinema.city?.latitude, cinema.city?.longitude);
            screenings.push({ id: `kinoheld-${show.id}`, cinema: cinema.name, city, startsAt, url, source: "Kinoheld", sourceUrl, verifiedAt, ...(coordinates ? { coordinates, locationPrecision: "cinema" as const, locationSourceUrl: sourceUrl } : municipality ? { coordinates: municipality, locationPrecision: "municipality" as const, locationSourceUrl: sourceUrl } : {}), ...(cinema.street ? { address: cinema.street } : {}), ...(flags.length ? { language: flags.join(" · ") } : {}) });
        }
    }
    return screenings;
}
export function visibleText(html: string): string {
    return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&(?:nbsp|#160);/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}
function collectObjects(value: unknown, result: Record<string, unknown>[], depth = 0): void {
    if (depth > 20 || !value || typeof value !== "object")
        return;
    if (Array.isArray(value)) {
        for (const item of value)
            collectObjects(item, result, depth + 1);
        return;
    }
    const object = value as Record<string, unknown>;
    result.push(object);
    for (const child of Object.values(object))
        collectObjects(child, result, depth + 1);
}
/** Only parse an event whose OWN identity is the film. A movie page's release
 * date, unrelated programme date, song mention, or article is never accepted. */
export function jsonLdObjects(html: string): Record<string, unknown>[] {
    const objects: Record<string, unknown>[] = [];
    for (const script of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
            collectObjects(JSON.parse(script[1]), objects);
        }
        catch { /* Invalid publisher JSON is not evidence. */ }
    }
    return objects;
}
export function parseStructuredScreenings(html: string, source: SourceDefinition, now = Date.now()): Screening[] {
    const objects=jsonLdObjects(html);
    const screenings: Screening[] = [];
    for (const event of objects) {
        const type = event["@type"];
        if (!(Array.isArray(type) ? type : [type]).some(t => /^(ScreeningEvent|Event)$/.test(String(t))))
            continue;
        const work = event.workPresented as Record<string, unknown> | undefined;
        const title = work?.name || event.name;
        if (!isTargetFilm(title, work?.dateCreated && String(work.dateCreated).slice(0, 4)))
            continue;
        if (String(event.eventStatus || "").includes("Cancelled") || String(event.eventStatus || "").includes("Postponed"))
            continue;
        const startsAt = screeningDate(event.startDate, now);
        if (!startsAt)
            continue;
        const location = event.location as Record<string, unknown> | undefined;
        if (!location || typeof location !== "object" || typeof location.name !== "string")
            continue;
        const address = location.address as Record<string, unknown> | undefined;
        const city = normalizeTitle(address?.addressLocality);
        // Explicit city provenance is required; an aggregate page may include suburbs.
        if (!city)
            continue;
        const url = safeUrl(event.url, source.url) || source.url;
        const geo = location.geo as Record<string, unknown> | undefined;
        const coordinates = parseCoordinates(geo?.latitude, geo?.longitude);
        screenings.push({ id: `${source.id}-${startsAt}-${location.name}`.replace(/\s+/g, "-"), cinema: location.name, city, startsAt, url, source: source.name, sourceUrl: source.url, verifiedAt: new Date(now).toISOString(), ...(coordinates ? { coordinates, locationPrecision: "cinema" as const, locationSourceUrl: source.url } : {}), ...(typeof address?.streetAddress === "string" ? { address: address.streetAddress } : {}) });
    }
    return screenings;
}
export function deduplicateScreenings(screenings: Screening[]): Screening[] {
    const found = new Map<string, Screening>();
    for (const screening of screenings) {
        const known = lookupVenueGeo(screening.cinema, screening.city);
        const identity = known?.sourceUrl || `${screening.city.toLowerCase().replace(/\s*\([^)]*\)\s*$/g, "")}|${screening.cinema.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")}`;
        const key = `${identity}|${screening.startsAt}|${(screening.language || "").toLowerCase()}`;
        const previous = found.get(key);
        if (!previous || (previous.locationStatus !== "inside" && screening.locationStatus === "inside") || (previous.stale && !screening.stale))
            found.set(key, screening);
    }
    return [...found.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
export function attribute(tag: string, name: string): string | undefined {
    const found = tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i"));
    return found?.[2].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
export function parseCoordinates(latitude: unknown, longitude: unknown): {
    latitude: number;
    longitude: number;
} | undefined {
    const coordinates = coordinatePair(latitude, longitude);
    return coordinates && !(coordinates.latitude === 0 && coordinates.longitude === 0) ? coordinates : undefined;
}
export function inspectKinoprogrammPage(html: string, source: SourceDefinition, now = Date.now()): {
    screenings: Screening[];
    complete: boolean;
} {
    const screenings = parseKinoprogramm(html, source, now);
    if (!/<h1\b[^>]*>[\s\S]*?Bohemian Rhapsody[\s\S]*?<\/h1>/i.test(html))
        return { screenings, complete: false };
    const rows = [...html.matchAll(/<article\b([^>]*\bdata-city-film-cinema\b[^>]*)>([\s\S]*?)<\/article>/gi)];
    if (!rows.length)
        return { screenings, complete: /Aktuell keine Vorstellungen|Für diesen Film sind derzeit keine zukünftigen Spielzeiten hinterlegt/i.test(visibleText(html)) };
    let expected = 0, invalid = false;
    for (const [, attrs, body] of rows) {
        const link = body.match(/<a\b([^>]*\bdata-city-film-cinema-link\b[^>]*)>([\s\S]*?)<\/a>/i);
        if (!attribute(attrs, "data-name") || !attribute(attrs, "data-cinema-id") || !link || !visibleText(link[2]).match(/\s+in\s+(.+?):\s*Bohemian Rhapsody\s*$/i)) {
            invalid = true;
            continue;
        }
        const dates = [...body.matchAll(/<div\b[^>]*\bdata-city-film-date-group=["'](\d{4}-\d{2}-\d{2})["'][^>]*>/gi)];
        if (!dates.length) {
            invalid = true;
            continue;
        }
        for (let i = 0; i < dates.length; i++) {
            const fragment = body.slice(dates[i].index! + dates[i][0].length, dates[i + 1]?.index || body.length);
            for (const timeTag of fragment.matchAll(/<(?:span|a)\b([^>]*\bdata-city-film-showing\b[^>]*)>/gi)) {
                const time = attribute(timeTag[1], "data-time"), date = dates[i][1];
                if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !screeningDate(`${date}T${time}:00`, Date.parse(date) - 86400000)) {
                    invalid = true;
                    continue;
                }
                if (screeningDate(`${date}T${time}:00`, now))
                    expected++;
            }
        }
    }
    return { screenings, complete: !invalid && expected > 0 && expected === screenings.length };
}
/** kinoprogramm.com's own film/city HTML exposes stable explicit date/time
 * attributes. Scope to cinema rows, never the unrelated film recommendations. */
export function parseKinoprogramm(html: string, source: SourceDefinition, now = Date.now()): Screening[] {
    if (!/<h1\b[^>]*>[\s\S]*?Bohemian Rhapsody[\s\S]*?<\/h1>/i.test(html))
        return [];
    const results: Screening[] = [];
    const markers = [...html.matchAll(/<span\b([^>]*\bdata-city-map-marker\b[^>]*)>/gi)].map(match => ({ id: attribute(match[1], "data-url")?.match(/-(\d+)(?:\?|$)/)?.[1], name: attribute(match[1], "data-name"), coordinates: parseCoordinates(attribute(match[1], "data-lat"), attribute(match[1], "data-lon")) }));
    for (const article of html.matchAll(/<article\b([^>]*\bdata-city-film-cinema\b[^>]*)>([\s\S]*?)<\/article>/gi)) {
        const cinema = attribute(article[1], "data-name");
        const cinemaId = attribute(article[1], "data-cinema-id");
        const link = article[2].match(/<a\b([^>]*\bdata-city-film-cinema-link\b[^>]*)>([\s\S]*?)<\/a>/i);
        if (!cinema || !cinemaId || !link)
            continue;
        const linkText = visibleText(link[2]);
        const location = linkText.match(/\s+in\s+(.+?):\s*Bohemian Rhapsody\s*$/i)?.[1];
        const city = normalizeTitle(location);
        if (!city)
            continue;
        // A common cinema name is not a stable location identity: never use a
        // neighbouring town's marker when its publisher cinema ID differs.
        const marker = markers.find(item => item.id === cinemaId);
        const url = safeUrl(attribute(link[1], "href"), source.url) || source.url;
        const groups = [...article[2].matchAll(/<div\b[^>]*\bdata-city-film-date-group=["'](\d{4}-\d{2}-\d{2})["'][^>]*>/gi)];
        for (let i = 0; i < groups.length; i++) {
            const group = groups[i];
            const start = group.index! + group[0].length;
            const end = groups[i + 1]?.index ?? article[2].length;
            const contents = article[2].slice(start, end);
            for (const showing of contents.matchAll(/<(?:span|a)\b([^>]*\bdata-city-film-showing\b[^>]*)>/gi)) {
                const time = attribute(showing[1], "data-time");
                if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
                    continue;
                const startsAt = screeningDate(`${group[1]}T${time}:00`, now);
                if (!startsAt)
                    continue;
                const version = attribute(showing[1], "data-version");
                const dayLink = new URL(url);
                dayLink.searchParams.set("datum", group[1]);
                results.push({ id: `kinoprogramm-${cinemaId}-${startsAt}`, cinema, city, startsAt, url: safeUrl(attribute(showing[1], "href"), source.url) || dayLink.toString(), source: "Kinoprogramm.com", sourceUrl: source.url, verifiedAt: new Date(now).toISOString(), ...(marker?.coordinates ? { coordinates: marker.coordinates, locationPrecision: "cinema" as const, locationSourceUrl: source.url } : {}), ...(version && version !== "standard" ? { language: version } : {}) });
            }
        }
    }
    return results;
}
