import { getScreenings, logSearchFailure } from "../../../lib/cinema/service";
import { CITIES, type City, type ScreeningResponse, type SearchProgressEvent } from "../../../lib/cinema/types";
export const dynamic = "force-dynamic";
const ERROR_MESSAGE = "Die Kinosuche ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.";
const NO_CACHE_HEADERS = { "Cache-Control": "no-store, no-transform", "X-Content-Type-Options": "nosniff" };
const PAGES_ORIGIN = "https://kavenobiz-a11y.github.io";
function allowedOrigin(request: Request): boolean {
    const origin = request.headers.get("Origin");
    return origin === null || origin === new URL(request.url).origin || origin === PAGES_ORIGIN;
}
function responseHeaders(request: Request): Record<string, string> {
    const origin = request.headers.get("Origin");
    return { ...NO_CACHE_HEADERS, Vary: "Origin", ...(origin === PAGES_ORIGIN ? { "Access-Control-Allow-Origin": PAGES_ORIGIN } : {}) };
}
export function OPTIONS(request: Request) {
    const headers = { ...responseHeaders(request), Allow: "GET, OPTIONS" };
    if (!allowedOrigin(request))
        return Response.json({ error: "Dieser Website-Ursprung ist für die Kinosuche nicht freigegeben." }, { status: 403, headers });
    const method = request.headers.get("Access-Control-Request-Method");
    if (method && method.toUpperCase() !== "GET")
        return Response.json({ error: "Die Kinosuche unterstützt ausschließlich GET-Anfragen." }, { status: 405, headers });
    const requestedHeaders = (request.headers.get("Access-Control-Request-Headers") || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
    if (requestedHeaders.some(header => header !== "accept"))
        return Response.json({ error: "Diese Anfrage-Header werden für die Kinosuche nicht benötigt." }, { status: 400, headers });
    return new Response(null, { status: 204, headers: { ...headers, "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Accept", "Access-Control-Max-Age": "600" } });
}
function forCity(data: ScreeningResponse, city?: City): ScreeningResponse {
    return city ? { ...data, screenings: data.screenings.filter(show => show.matchedCenters?.includes(city)), sources: data.sources.filter(source => source.coveredCenters?.includes(city) || source.city === city) } : data;
}
export async function GET(request: Request) {
    const headers = responseHeaders(request);
    if (!allowedOrigin(request))
        return Response.json({ error: "Dieser Website-Ursprung ist für die Kinosuche nicht freigegeben." }, { status: 403, headers });
    const url = new URL(request.url);
    const cityParam = url.searchParams.get("city") || "all";
    const city = CITIES.find(value => value.toLowerCase() === cityParam.toLowerCase());
    if (cityParam !== "all" && !city)
        return Response.json({ error: "Bitte eine der fünf angebotenen Städte wählen." }, { status: 400, headers });
    if (url.searchParams.has("radius") && url.searchParams.get("radius") !== "30")
        return Response.json({ error: "Der Suchradius beträgt 30 km ab dem jeweiligen Stadtzentrum." }, { status: 400, headers });
    const force = url.searchParams.get("refresh") === "1";
    if (url.searchParams.get("stream") === "1") {
        // All async work, stream state and cancellation belong to this request.
        // Stream cancellation is required even on Worker compatibility dates
        // where a client disconnect does not propagate to Request.signal.
        const cancellation = new AbortController(), encoder = new TextEncoder();
        let cancelled = false;
        const abort = () => cancellation.abort(new DOMException("Search request cancelled", "AbortError"));
        request.signal.addEventListener("abort", abort, { once: true });
        if (request.signal.aborted) abort();
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                const send = (event: SearchProgressEvent) => {
                    if (cancelled || cancellation.signal.aborted) return;
                    try {
                        const output = event.type === "cached" ? { ...event, result: forCity(event.result, city) } : event;
                        controller.enqueue(encoder.encode(`${JSON.stringify(output)}\n`));
                    } catch {
                        cancelled = true;
                        abort();
                    }
                };
                // Do not return this promise from start(): the HTTP response
                // must be available before the first provider has completed.
                void (async () => {
                    try {
                        const result = await getScreenings(force, url.origin, { signal: cancellation.signal, onProgress: send });
                        send({ type: "result", result: forCity(result, city) });
                    } catch (error) {
                        if (!cancellation.signal.aborted) {
                            logSearchFailure("request", error);
                            send({ type: "error", message: ERROR_MESSAGE });
                        }
                    } finally {
                        request.signal.removeEventListener("abort", abort);
                        if (!cancelled) {
                            try { controller.close(); } catch { /* Consumer already closed. */ }
                        }
                    }
                })();
            },
            cancel() {
                cancelled = true;
                abort();
                request.signal.removeEventListener("abort", abort);
            },
        });
        return new Response(stream, { headers: { ...headers, "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no" } });
    }
    try {
        const data = await getScreenings(force, url.origin, { signal: request.signal });
        return Response.json(forCity(data, city), { headers });
    }
    catch (error) {
        logSearchFailure("request", error);
        return Response.json({ error: ERROR_MESSAGE }, { status: 503, headers });
    }
}
