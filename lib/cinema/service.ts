import { CITIES, type City, type CinemaSource, type Screening, type ScreeningResponse, type SourceDefinition, type SourceJob, type SearchProgressEvent, type SearchProgressCounts } from "./types";
import { cinemaSources, COVERAGE_NOTE } from "./sources";
import { deduplicateScreenings, parseKinoheldGroups, inspectKinoprogrammPage, parseStructuredScreenings, visibleText } from "./parsers";
import { assessRadius, coveredSourceCenters, lookupVenueGeo, OFFICIAL_CINEMA_COORDINATES, SEARCH_RADIUS_KM } from "./geo";
import { inspectRegional } from "./adapters/regional";
import { inspectOfficial } from "./adapters/official";
import { inspectExtra } from "./adapters/extra";
import { inspectNearbyBatch } from "./adapters/nearby";
import { inspectCineStar } from "./adapters/cinestar";
const CACHE_MS = 15 * 60000;
const TIMEOUT_MS = 8000;
const REFRESH_DEADLINE_MS = 46000;
const MAX_FETCHES = 48;
const MAX_BYTES = 3100000;
// Workers I/O belongs to the request which created it. Never keep pending
// promises, fetch Responses, streams or AbortControllers at module scope.
// Only completed, serialised JSON can safely survive a cancelled invocation.
let lastSnapshot: { key: string; json: string } | undefined;
export type SearchOptions = {
    signal?: AbortSignal;
    onProgress?: (event: SearchProgressEvent) => void;
};
type FetchText = (url: string, init?: RequestInit) => Promise<string>;
type AdapterResult = {
    screenings: Screening[];
    unlocatedScreenings: Screening[];
    sources: CinemaSource[];
};
type ProgrammeInspection = { screenings: Screening[]; complete: boolean; detail: string };
function createFetcher(deadline: number, requestSignal: AbortSignal, force: boolean): FetchText {
    let count = 0;
    return async (url, init = {}) => {
        requestSignal.throwIfAborted();
        if (++count > MAX_FETCHES)
            throw new Error("Abrufbudget erreicht");
        const remaining = deadline - Date.now();
        if (remaining <= 0)
            throw new Error("Timeout: Gesamtlaufzeit erreicht");
        const controller = new AbortController();
        const signals = [requestSignal, ...(init.signal ? [init.signal] : [])];
        const abort = () => controller.abort(new DOMException("Search request cancelled", "AbortError"));
        for (const signal of signals) signal.throwIfAborted();
        for (const signal of signals) {
            signal.addEventListener("abort", abort, { once: true });
        }
        const timer = setTimeout(() => controller.abort(new DOMException("Source deadline reached", "TimeoutError")), Math.min(TIMEOUT_MS, remaining));
        try {
            // A manual refresh must also bypass the HTTP cache for programme
            // GETs, not just this service's completed-result cache.
            const refreshCache = force && (init.method || "GET").toUpperCase() === "GET" ? { cache: "no-store" as RequestCache } : {};
            const response = await fetch(url, { ...init, ...refreshCache, signal: controller.signal, headers: { Accept: "text/html, application/json;q=0.9", "Accept-Language": "de-DE,de;q=0.9", ...init.headers }, redirect: "follow" });
            if (!response.ok) {
                await response.body?.cancel();
                throw new Error(`HTTP ${response.status}`);
            }
            if (Number(response.headers.get("content-length") || 0) > MAX_BYTES) {
                await response.body?.cancel();
                throw new Error("Programmseite zu groß");
            }
            if (!response.body)
                throw new Error("Leere Antwort");
            const reader = response.body.getReader(), decoder = new TextDecoder();
            let bytes = 0, text = "";
            try {
                while (true) {
                    controller.signal.throwIfAborted();
                    const chunk = await reader.read();
                    if (chunk.done)
                        break;
                    bytes += chunk.value.byteLength;
                    if (bytes > MAX_BYTES) {
                        await reader.cancel();
                        throw new Error("Programmseite zu groß");
                    }
                    text += decoder.decode(chunk.value, { stream: true });
                }
                return text + decoder.decode();
            } finally {
                reader.releaseLock();
            }
        } finally {
            clearTimeout(timer);
            for (const signal of signals)
                signal.removeEventListener("abort", abort);
        }
    };
}
function failureDetail(error: unknown): string {
    if (error instanceof Error && /timeout|abort/i.test(error.name + error.message))
        return "Die Quelle hat nicht rechtzeitig geantwortet. Beim nächsten Abruf wird sie erneut geprüft.";
    if (error instanceof Error && /^HTTP (403|429)/.test(error.message))
        return "Die Quelle blockiert gerade den automatischen Abruf. Weitere Datenanbieter werden parallel geprüft.";
    if (error instanceof Error && /budget/i.test(error.message))
        return "Der Abruf musste begrenzt werden. Diese Quelle ist noch nicht vollständig geprüft.";
    return "Die Quelle konnte gerade nicht zuverlässig verarbeitet werden. Beim nächsten Abruf wird sie erneut geprüft.";
}
function logSourceFailure(url: string, error: unknown): void {
    if (error instanceof Error && error.name === "AbortError") return;
    const name = error instanceof Error ? error.name : "UnknownError";
    const message = (error instanceof Error ? error.message : "Unexpected source response").replace(/https?:\/\/\S+/gi, "[URL]").replace(/[\r\n]+/g, " ").slice(0, 220);
    console.warn("[cinema-source]", new URL(url).hostname, name, message);
}
/** No request bodies, credentials, raw URLs or stack traces in production logs. */
export function logSearchFailure(stage: "request" | "cache-read" | "cache-write", error: unknown): void {
    if (error instanceof Error && error.name === "AbortError") return;
    const name = error instanceof Error ? error.name : "UnknownError";
    const message = (error instanceof Error ? error.message : "Unexpected runtime failure")
        .replace(/https?:\/\/\S+/gi, "[URL]").replace(/[\r\n]+/g, " ").slice(0, 220);
    console.warn("[cinema-runtime]", stage, name, message);
}
export function locateScreenings(candidates: Screening[], sourceId?: string): {
    screenings: Screening[];
    unlocatedScreenings: Screening[];
} {
    const screenings: Screening[] = [], unlocatedScreenings: Screening[] = [];
    for (const candidate of candidates) {
        const definition = sourceId ? cinemaSources.find(source => source.id === sourceId) : undefined;
        const defaultAllowed = definition && candidate.city === (definition.locality || definition.city) && candidate.cinema === definition.name.split(" · ")[0];
        const fallback = defaultAllowed
            ? definition.coordinates ? { ...definition.coordinates, precision: "cinema" as const, sourceUrl: definition.url }
                : OFFICIAL_CINEMA_COORDINATES[sourceId!.replace(/-vorverkauf$/, "")]
            : undefined;
        const location = lookupVenueGeo(candidate.cinema, candidate.city) || (candidate.coordinates ? { ...candidate.coordinates, precision: candidate.locationPrecision || "cinema" as const, sourceUrl: candidate.locationSourceUrl || candidate.sourceUrl } : fallback);
        const assessment = assessRadius(location);
        if (assessment.status === "outside")
            continue;
        const enriched: Screening = { ...candidate, ...(location ? { coordinates: { latitude: location.latitude, longitude: location.longitude }, locationSourceUrl: location.sourceUrl } : {}), locationStatus: assessment.status, matchedCenters: assessment.status === "inside" ? assessment.matchedCenters : [], distanceByCity: assessment.distanceByCity, nearestCenter: assessment.nearestCenter, distanceKm: assessment.distanceKm, locationPrecision: assessment.locationPrecision };
        if (assessment.status === "inside")
            screenings.push(enriched);
        else
            unlocatedScreenings.push(enriched);
    }
    return { screenings, unlocatedScreenings };
}
function coveredCenters(source: SourceDefinition): City[] {
    if (source.coordinates) {
        const assessment = assessRadius({ ...source.coordinates, precision: "cinema", sourceUrl: source.url });
        if (assessment.status === "inside" || assessment.status === "outside") return assessment.matchedCenters;
    }
    const matched = coveredSourceCenters(source.id);
    return matched.length ? matched : [source.city];
}
function inspectionResult(source: SourceDefinition, specific: ProgrammeInspection, now: number): AdapterResult {
    const located = locateScreenings(specific.screenings, source.id);
    return { ...located, sources: [{ ...source, coveredCenters: coveredCenters(source), status: specific.complete && !located.unlocatedScreenings.length ? "checked" : "review", checkedAt: new Date(now).toISOString(), matches: located.screenings.length, detail: specific.detail + (located.unlocatedScreenings.length ? ` ${located.unlocatedScreenings.length} Termine ohne verifizierte Kinoposition werden separat geführt.` : "") }] };
}
function unavailableResult(source: SourceDefinition, error: unknown, now: number): AdapterResult {
    return { screenings: [], unlocatedScreenings: [], sources: [{ ...source, coveredCenters: coveredCenters(source), status: "unavailable", checkedAt: new Date(now).toISOString(), matches: 0, detail: failureDetail(error) }] };
}
function aggregatorSources(id: string, name: string, url: string, now: number, located: ReturnType<typeof locateScreenings>, complete: boolean, detail: string): CinemaSource[] {
    return CITIES.map(city => ({ id: `${id}-${city.toLowerCase()}`, name, city, url, coveredCenters: [city], status: complete && !located.unlocatedScreenings.length ? "checked" : "review", checkedAt: new Date(now).toISOString(), matches: located.screenings.filter(show => show.matchedCenters?.includes(city)).length, detail: detail + (located.unlocatedScreenings.length ? ` ${located.unlocatedScreenings.length} Filmtermine haben noch keine verifizierbaren Kinokoordinaten und werden separat geführt.` : "") }));
}
async function kinoheld(now: number, fetchText: FetchText): Promise<AdapterResult> {
    const candidates: Screening[] = [];
    let complete = false;
    try {
        for (let page = 1; page <= 4; page++) {
            // Public schema verified 2026-11-29: ShowListWrapper exposes only data
            // and filterOptions; it has no first/page args or nested paginator.
            // The outer showGroups list is paginated explicitly below.
            const query = `query { showGroups(movieId:"10842", first:100,page:${page}) { paginatorInfo{hasMorePages currentPage} data { uuid name urlSlug movie{title productionYear} cinema{id name urlSlug latitude longitude city{name urlSlug latitude longitude}} shows{data{id name urlSlug deeplink beginning flags{name code description} cinema{id name urlSlug street latitude longitude city{name urlSlug timezone latitude longitude}}}}}}}`;
            const payload = JSON.parse(await fetchText("https://next-live.kinoheld.de/graphql", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://www.kinoheld.de" }, body: JSON.stringify({ query }) }));
            const groups = payload?.data?.showGroups;
            if (payload.errors?.length || !Array.isArray(groups?.data) || typeof groups.paginatorInfo?.hasMorePages !== "boolean")
                throw new Error("Unbekanntes Antwortformat");
            candidates.push(...parseKinoheldGroups(groups.data, now));
            if (!groups.paginatorInfo.hasMorePages) {
                complete = true;
                break;
            }
        }
        const located = locateScreenings(candidates);
        const detail = complete ? `Bundesweiter Spielplan des Films (2018) automatisch gelesen; jeder datierte Termin anhand der Kinokoordinaten gegen alle fünf 30-km-Umkreise geprüft. Erfasst sind teilnehmende Kinos.` : "Der bundesweite Kinoheld-Spielplan konnte nur teilweise eingelesen werden. Gefundene Termine werden weiterhin geografisch geprüft.";
        return { ...located, sources: aggregatorSources("kinoheld", "Kinoheld · 30-km-Filmsuche", "https://www.kinoheld.de/film/bohemian-rhapsody", now, located, complete, detail) };
    }
    catch (error) {
        logSourceFailure("https://next-live.kinoheld.de/graphql", error);
        const located = locateScreenings(candidates);
        return { ...located, sources: aggregatorSources("kinoheld", "Kinoheld · 30-km-Filmsuche", "https://www.kinoheld.de/film/bohemian-rhapsody", now, located, false, failureDetail(error)).map(source => ({ ...source, status: "unavailable" })) };
    }
}
async function readSource(source: SourceDefinition, now: number, fetchText: FetchText): Promise<AdapterResult> {
    const checkedAt = new Date(now).toISOString();
    try {
        const specific = await inspectRegional(source, now, fetchText) || await inspectOfficial(source, now, fetchText) || await inspectExtra(source, now, fetchText) || await inspectCineStar(source, now, fetchText);
        if (specific) return inspectionResult(source, specific, now);
        const html = await fetchText(source.url), text = visibleText(html);
        if (text.length < 150 || /just a moment|checking your browser|verify you are human/i.test(text.slice(0, 1500)))
            throw new Error("Unlesbares Programm");
        const located = locateScreenings(parseStructuredScreenings(html, source, now), source.id);
        const detail = located.screenings.length ? "Strukturierte, datierte Filmvorstellungen automatisch gelesen. Weitere unstrukturierte Termine können fehlen." : /bohemian\s+rhapsody/i.test(text) ? "Filmtitel erkannt; die Quelle liefert derzeit keine sicher zuordenbaren strukturierten Spielzeiten. Die regionalen Programmdatenbanken werden zusätzlich automatisch geprüft." : "Automatischer Abruf erfolgt; das Format liefert derzeit keinen vollständigen maschinenlesbaren Spielplan. Die regionalen Programmdatenbanken werden zusätzlich geprüft.";
        return { ...located, sources: [{ ...source, coveredCenters: coveredCenters(source), status: "review", checkedAt, matches: located.screenings.length, detail }] };
    }
    catch (error) {
        logSourceFailure(source.url, error);
        return unavailableResult(source, error, now);
    }
}
async function limited<T, R>(values: T[], concurrency: number, run: (value: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(values.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => { while (cursor < values.length) {
        const index = cursor++;
        results[index] = await run(values[index]);
    } }));
    return results;
}
async function kinoProgram(now: number, fetchText: FetchText): Promise<AdapterResult> {
    const url = "https://www.kinoprogramm.com/kinofilm/bohemian-rhapsody-346674";
    const candidates: Screening[] = [];
    let complete = true;
    try {
        const html = await fetchText(url), start = html.indexOf("data-film-city-directory");
        if (start < 0 || !/<h1\b[^>]*>[\s\S]*?Bohemian Rhapsody[\s\S]*?<\/h1>/i.test(html))
            throw new Error("Verzeichnisformat geändert");
        const directory = html.slice(start).split('data-film-pane="map"')[0];
        if (!/Bohemian Rhapsody läuft in diesen Städten/i.test(visibleText(directory)))
            throw new Error("Unbekanntes Städteverzeichnis");
        const links = [...new Set([...directory.matchAll(/href=["'](\/kino\/[a-z0-9-]+\/film\/bohemian-rhapsody-346674)["']/gi)].map(match => match[1]))];
        if (!links.length && !/keine (?:Vorstellungen|Städte)|derzeit nicht|keine zukünftigen/i.test(visibleText(directory)))
            throw new Error("Leeres Verzeichnis ohne überprüfbaren Status");
        if (links.length > 16)
            complete = false;
        const pages = await limited(links.slice(0, 16), 4, async (path) => {
            const source: SourceDefinition = { id: `kinoprogramm-${path.split('/')[2]}`, city: "Berlin", name: "Kinoprogramm.com", url: `https://www.kinoprogramm.com${path}`, kind: "movie" };
            try {
                const page = await fetchText(source.url);
                if (!/data-city-film-cinema\b|Aktuell keine Vorstellungen|Für diesen Film sind derzeit keine zukünftigen Spielzeiten hinterlegt/i.test(page))
                    throw new Error("Stadtprogrammformat geändert");
                const inspected = inspectKinoprogrammPage(page, source, now);
                if (!inspected.complete)
                    complete = false;
                return inspected.screenings;
            }
            catch (error) {
                complete = false;
                logSourceFailure(source.url, error);
                return [];
            }
        });
        candidates.push(...pages.flat());
        const located = locateScreenings(candidates);
        const detail = `${Math.min(links.length, 16)} von ${links.length} Orten im bundesweiten Filmverzeichnis automatisch mit konkreten Kino-Spielzeiten und Kinokoordinaten abgeglichen. Die Umkreise umfassen auch Nachbarorte. Der Anbieter veröffentlicht hier meist die kommenden 14 Tage.` + (complete ? "" : " Der Abgleich ist aktuell unvollständig.");
        return { ...located, sources: aggregatorSources("kinoprogramm", "Kinoprogramm.com · 30-km-Filmsuche", url, now, located, complete, detail) };
    }
    catch (error) {
        logSourceFailure(url, error);
        const located = locateScreenings(candidates);
        return { ...located, sources: aggregatorSources("kinoprogramm", "Kinoprogramm.com · 30-km-Filmsuche", url, now, located, false, failureDetail(error)).map(source => ({ ...source, status: "unavailable" })) };
    }
}
export function preserveUnavailableScreenings(current: Screening[], previous: Screening[], sources: CinemaSource[], now: number): Screening[] {
    const uncertainUrls = new Set(sources.filter(source => source.status !== "checked").map(source => source.url));
    const kinoProgramUncertain = sources.some(source => source.id.startsWith("kinoprogramm-") && source.status !== "checked");
    const retained = previous.filter(show => (uncertainUrls.has(show.sourceUrl) || (kinoProgramUncertain && show.source === "Kinoprogramm.com")) && new Date(show.startsAt).getTime() > now).map(show => ({ ...show, stale: true }));
    return deduplicateScreenings([...current, ...retained]);
}
async function refresh(previous: ScreeningResponse | undefined, options: SearchOptions, signal: AbortSignal, startedAt: number, force: boolean): Promise<ScreeningResponse> {
    const now = Date.now(), fetchText = createFetcher(now + REFRESH_DEADLINE_MS, signal, force);
    const jobs: SourceJob[] = [
        { id: "kinoheld", name: "Kinoheld · bundesweite Filmsuche", coveredCenters: [...CITIES], status: "pending" },
        { id: "kinoprogramm", name: "Kinoprogramm.com · bundesweite Filmsuche", coveredCenters: [...CITIES], status: "pending" },
        ...cinemaSources.map(source => ({ id: source.id, name: source.name, city: source.city, coveredCenters: coveredCenters(source), status: "pending" as const })),
    ];
    const counts: SearchProgressCounts = { total: jobs.length, completed: 0, succeeded: 0, failed: 0, partial: 0 };
    const emit = (event: SearchProgressEvent) => { signal.throwIfAborted(); options.onProgress?.(event); };
    emit({ type: "start", checkedAt: new Date(now).toISOString(), elapsedMs: Date.now() - startedAt, jobs, ...counts });
    async function run(job: SourceJob, inspect: () => Promise<AdapterResult>): Promise<AdapterResult> {
        emit({ type: "source", phase: "started", ...job, status: "running", elapsedMs: Date.now() - startedAt, ...counts });
        let result: AdapterResult;
        try {
            result = await inspect();
        } catch (error) {
            signal.throwIfAborted();
            logSearchFailure("request", error);
            const definition = cinemaSources.find(source => source.id === job.id);
            const sourceRows: CinemaSource[] = definition
                ? [{ ...definition, coveredCenters: coveredCenters(definition), status: "unavailable", checkedAt: new Date(now).toISOString(), detail: failureDetail(error), matches: 0 }]
                : aggregatorSources(job.id, job.name, job.id === "kinoheld" ? "https://www.kinoheld.de/film/bohemian-rhapsody" : "https://www.kinoprogramm.com/kinofilm/bohemian-rhapsody-346674", now, {screenings: [], unlocatedScreenings: []}, false, failureDetail(error)).map(source => ({...source, status: "unavailable"}));
            result = { screenings: [], unlocatedScreenings: [], sources: sourceRows };
        }
        signal.throwIfAborted();
        const status = result.sources.length && result.sources.every(source => source.status === "checked") ? "checked"
            : result.sources.length && result.sources.every(source => source.status === "unavailable") ? "unavailable" : "review";
        counts.completed++;
        if (status === "checked") counts.succeeded++;
        else if (status === "unavailable") counts.failed++;
        else counts.partial++;
        emit({ type: "source", phase: "completed", ...job, status, detail: result.sources[0]?.detail,
            source: result.sources[0], elapsedMs: Date.now() - startedAt, ...counts });
        return result;
    }
    const nearby = cinemaSources.filter(source => source.id.startsWith("nearby-kinoheld-"));
    const nearbyChunks: SourceDefinition[][] = [];
    for (let index = 0; index < nearby.length; index += 8) nearbyChunks.push(nearby.slice(index, index + 8));
    const [aggregator, directory, direct, nearbyResults] = await Promise.all([
        run(jobs[0], () => kinoheld(now, fetchText)),
        run(jobs[1], () => kinoProgram(now, fetchText)),
        limited(cinemaSources.filter(source => !source.id.startsWith("nearby-kinoheld-")), 5, source => run(jobs.find(job => job.id === source.id)!, () => readSource(source, now, fetchText))),
        limited(nearbyChunks, 2, async chunk => {
            // Sharing this promise is safe: it is created and consumed only
            // within this request. All cinema starts are emitted before the
            // batch's first microtask performs its actual provider request.
            const inspection = Promise.resolve().then(() => {
                signal.throwIfAborted();
                return inspectNearbyBatch(chunk, now, fetchText);
            }).then(results => ({ results }), (failure: unknown) => {
                signal.throwIfAborted();
                // One transport failure belongs to the whole request batch.
                // Log it once while preserving a failed status for each kino.
                logSourceFailure("https://next-live.kinoheld.de/graphql", failure);
                return { failure };
            });
            return Promise.all(chunk.map(source => run(jobs.find(job => job.id === source.id)!, async () => {
                const batch = await inspection;
                if ("failure" in batch) return unavailableResult(source, batch.failure, now);
                return inspectionResult(source, batch.results[source.id] || { screenings: [], complete: false, detail: "Die gemeinsame Programmabfrage lieferte für dieses Kino keine verlässlich zuordenbaren Daten." }, now);
            })));
        }),
    ]);
    signal.throwIfAborted();
    const batches = [aggregator, directory, ...direct, ...nearbyResults.flat()], sources = batches.flatMap(result => result.sources);
    const retained = preserveUnavailableScreenings(batches.flatMap(result => result.screenings), previous?.screenings || [], sources, now);
    const unique = deduplicateScreenings([...retained, ...batches.flatMap(result => result.unlocatedScreenings)]);
    const screenings = unique.filter(show => show.locationStatus === "inside");
    const unlocatedScreenings = unique.filter(show => show.locationStatus !== "inside");
    const stale = sources.every(source => source.status === "unavailable") || screenings.some(show => show.stale);
    const result: ScreeningResponse = { checkedAt: new Date(now).toISOString(), screenings, unlocatedScreenings, sources, radiusKm: SEARCH_RADIUS_KM, cached: false, ...(stale ? { stale: true } : {}), coverageNote: COVERAGE_NOTE };
    return result;
}
type EdgeCache = {
    match(request: Request): Promise<Response | undefined>;
    put(request: Request, response: Response): Promise<void>;
};
function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function date(value: unknown): value is string {
    if (!text(value) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
    const parts = value.slice(0,10).split("-").map(Number);
    return new Date(Date.UTC(parts[0],parts[1]-1,parts[2])).toISOString().slice(0,10) === value.slice(0,10);
}
function publicUrl(value: unknown): value is string {
    if (!text(value)) return false;
    try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password; }
    catch { return false; }
}
function centers(value: unknown): value is City[] {
    return Array.isArray(value) && value.length <= CITIES.length && value.every(city => CITIES.includes(city)) && new Set(value).size === value.length;
}
function validScreening(value: unknown, located: boolean): value is Screening {
    if (!object(value) || ![value.id,value.cinema,value.city,value.source].every(text)
        || !date(value.startsAt) || !date(value.verifiedAt) || !publicUrl(value.url) || !publicUrl(value.sourceUrl)
        || !centers(value.matchedCenters) || (value.stale !== undefined && typeof value.stale !== "boolean")
        || (value.language !== undefined && typeof value.language !== "string")
        || (value.address !== undefined && typeof value.address !== "string")
        || (value.locationSourceUrl !== undefined && !publicUrl(value.locationSourceUrl))
        || (value.nearestCenter !== undefined && !CITIES.includes(value.nearestCenter as City))
        || (value.locationPrecision !== undefined && !["cinema","municipality"].includes(String(value.locationPrecision)))
        || (value.distanceKm !== undefined && (typeof value.distanceKm !== "number" || !Number.isFinite(value.distanceKm) || value.distanceKm < 0))
        || (value.distanceByCity !== undefined && (!object(value.distanceByCity) || !Object.entries(value.distanceByCity).every(([city,distance]) => CITIES.includes(city as City) && typeof distance === "number" && Number.isFinite(distance) && distance >= 0)))) return false;
    if (value.coordinates !== undefined && (!object(value.coordinates)
        || typeof value.coordinates.latitude !== "number" || typeof value.coordinates.longitude !== "number"
        || !Number.isFinite(value.coordinates.latitude) || !Number.isFinite(value.coordinates.longitude)
        || Math.abs(value.coordinates.latitude) > 90 || Math.abs(value.coordinates.longitude) > 180)) return false;
    if (!located) return value.locationStatus === "unverified" && value.matchedCenters.length === 0;
    if (value.locationStatus !== "inside" || value.locationPrecision !== "cinema" || !object(value.coordinates)
        || typeof value.coordinates.latitude !== "number" || typeof value.coordinates.longitude !== "number"
        || !Number.isFinite(value.coordinates.latitude) || !Number.isFinite(value.coordinates.longitude)
        || Math.abs(value.coordinates.latitude) > 90 || Math.abs(value.coordinates.longitude) > 180) return false;
    const assessment = assessRadius({ latitude: value.coordinates.latitude, longitude: value.coordinates.longitude, precision: "cinema", sourceUrl: value.sourceUrl });
    return assessment.status === "inside" && value.matchedCenters.length > 0
        && value.matchedCenters.every(city => assessment.matchedCenters.includes(city));
}
/** Cache data is untrusted input, including a leftover response from an older
 * deployment. Reject invalid envelopes before accessing arrays or timestamps. */
export function isScreeningResponse(value: unknown, now = Date.now()): value is ScreeningResponse {
    if (!object(value) || !date(value.checkedAt) || typeof value.cached !== "boolean" || value.radiusKm !== SEARCH_RADIUS_KM
        || !text(value.coverageNote) || (value.stale !== undefined && typeof value.stale !== "boolean")
        || !Array.isArray(value.sources) || !value.sources.length || value.sources.length > 200
        || !Array.isArray(value.screenings) || value.screenings.length > 2000
        || (value.unlocatedScreenings !== undefined && (!Array.isArray(value.unlocatedScreenings) || value.unlocatedScreenings.length > 2000))) return false;
    const checkedAt = Date.parse(value.checkedAt);
    if (checkedAt > now + 60000 || checkedAt < now - 7 * 86400000) return false;
    if (!value.sources.every(source => object(source) && [source.id,source.name,source.detail].every(text)
        && CITIES.includes(source.city as City) && publicUrl(source.url) && date(source.checkedAt)
        && ["checked","review","unavailable"].includes(String(source.status))
        && Number.isInteger(source.matches) && Number(source.matches) >= 0
        && (source.locality === undefined || text(source.locality))
        && (source.providerCinemaId === undefined || text(source.providerCinemaId))
        && (source.coveredCenters === undefined || centers(source.coveredCenters)))) return false;
    return value.screenings.every(show => validScreening(show, true))
        && (value.unlocatedScreenings === undefined || value.unlocatedScreenings.every(show => validScreening(show, false)));
}
function remembered(key: string): ScreeningResponse | undefined {
    if (lastSnapshot?.key !== key) return;
    try {
        const value: unknown = JSON.parse(lastSnapshot.json);
        if (isScreeningResponse(value)) return value;
    } catch { /* Invalid plain-data snapshots are discarded, never reused. */ }
    lastSnapshot = undefined;
}
function remember(key: string, value: ScreeningResponse): boolean {
    const previous = remembered(key);
    // A slower earlier invocation must not overwrite a newer completed result.
    if (!previous || Date.parse(previous.checkedAt) <= Date.parse(value.checkedAt)) {
        lastSnapshot = { key, json: JSON.stringify(value) };
        return true;
    }
    return false;
}
export async function getScreenings(force: boolean, origin: string, options: SearchOptions = {}): Promise<ScreeningResponse> {
    const startedAt = Date.now(), signal = options.signal || new AbortController().signal;
    signal.throwIfAborted();
    const edgeCache = (globalThis as unknown as {
        caches?: {
            default?: EdgeCache;
        };
    }).caches?.default;
    const key = new Request(`${origin}/__screening-cache/queen-v5-expanded-programmes-radius30`);
    let previous = remembered(key.url);
    if (!previous && edgeCache) {
        try {
            const cached = await edgeCache.match(key);
            if (cached) {
                const value: unknown = await cached.json();
                if (isScreeningResponse(value)) { previous = value; remember(key.url, value); }
                else console.warn("[cinema-runtime]", "cache-read", "InvalidCache", "Rejected invalid cached search data");
            }
        }
        catch (error) { logSearchFailure("cache-read", error); }
    }
    signal.throwIfAborted();
    const age = previous ? Date.now() - Date.parse(previous.checkedAt) : Infinity;
    const maxAge = previous?.sources.every(source => source.status === "unavailable") ? 15000 : CACHE_MS;
    // Explicit user refreshes always run the sources again. Previous data is
    // retained only as a labelled fallback if a newly attempted source fails.
    if (!force && previous && age >= 0 && age < maxAge) {
        const result = { ...previous, cached: true, screenings: previous.screenings.filter(show => Date.parse(show.startsAt) > Date.now()), unlocatedScreenings: previous.unlocatedScreenings?.filter(show => Date.parse(show.startsAt) > Date.now()) };
        options.onProgress?.({ type: "cached", checkedAt: result.checkedAt, elapsedMs: Date.now() - startedAt, result });
        return result;
    }
    // Deliberately request-scoped: another request may start its own refresh,
    // but can never await I/O or a promise owned by a cancelled invocation.
    const result = await refresh(previous, options, signal, startedAt, force);
    signal.throwIfAborted();
    const newest = remember(key.url, result);
    if (edgeCache && newest) {
        try {
            await edgeCache.put(key, new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=900" } }));
        }
        catch (error) { logSearchFailure("cache-write", error); }
    }
    signal.throwIfAborted();
    return result;
}
