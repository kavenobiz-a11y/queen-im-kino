import type { SearchProgressEvent, ScreeningResponse, SourceJob } from "./types";

export type SearchProgress = {
  state: "connecting" | "running" | "complete" | "cached" | "error";
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  partial: number;
  elapsedMs: number;
  jobs: SourceJob[];
};

export function initialProgress(): SearchProgress {
  return { state: "connecting", total: 0, completed: 0, succeeded: 0, failed: 0, partial: 0, elapsedMs: 0, jobs: [] };
}

/** Progress advances only when the server reports actual adapter completions. */
export function applyProgress(previous: SearchProgress, event: SearchProgressEvent): SearchProgress {
  if (event.type === "start") return { ...previous, state: "running", total: event.total, completed: event.completed, succeeded: event.succeeded, failed: event.failed, partial: event.partial, elapsedMs: event.elapsedMs, jobs: event.jobs };
  if (event.type === "source") return {
    ...previous,
    state: "running",
    total: event.total,
    completed: event.completed,
    succeeded: event.succeeded,
    failed: event.failed,
    partial: event.partial,
    elapsedMs: event.elapsedMs,
    jobs: previous.jobs.map(job => job.id === event.id ? { ...job, status: event.status, detail: event.detail } : job),
  };
  if (event.type === "cached") return { ...initialProgress(), state: "cached", elapsedMs: event.elapsedMs };
  if (event.type === "result") return { ...previous, state: event.result.cached ? "cached" : "complete" };
  if (event.type === "error") return { ...previous, state: "error" };
  return previous;
}

function isResult(value: unknown): value is ScreeningResponse {
  if (!value || typeof value !== "object") return false;
  const item = value as ScreeningResponse;
  return typeof item.checkedAt === "string" && Number.isFinite(Date.parse(item.checkedAt))
    && typeof item.cached === "boolean" && typeof item.coverageNote === "string"
    && Array.isArray(item.screenings) && Array.isArray(item.sources)
    && item.sources.every(source => source && typeof source.id === "string" && ["checked", "review", "unavailable"].includes(source.status));
}

function decodeEvent(line: string): SearchProgressEvent {
  const value: unknown = JSON.parse(line);
  if (!value || typeof value !== "object") throw new Error("Ungültige Fortschrittsmeldung.");
  const event = value as SearchProgressEvent;
  if (event.type === "result" || event.type === "cached") {
    if (!isResult(event.result)) throw new Error("Das Suchergebnis ist unvollständig.");
  } else if (event.type === "error") {
    if (typeof event.message !== "string") throw new Error("Ungültige Fehlermeldung.");
  } else if (event.type === "start" || event.type === "source") {
    if (![event.total, event.completed, event.succeeded, event.failed, event.partial, event.elapsedMs].every(number => Number.isFinite(number) && number >= 0)
      || event.completed > event.total || event.succeeded + event.failed + event.partial !== event.completed) throw new Error("Ungültiger Suchfortschritt.");
    if (event.type === "start" && (!Array.isArray(event.jobs) || event.jobs.length !== event.total)) throw new Error("Unvollständige Quellenliste.");
    if (event.type === "source" && (typeof event.id !== "string" || typeof event.name !== "string" || !["started", "completed"].includes(event.phase)
      || !["running", "checked", "review", "unavailable"].includes(event.status))) throw new Error("Ungültiger Quellenstatus.");
  } else throw new Error("Unbekannte Fortschrittsmeldung.");
  return event;
}

/** NDJSON can be split anywhere, including inside a UTF-8 character or JSON line. */
export async function readSearchResponse(response: Response, onEvent: (event: SearchProgressEvent) => void): Promise<ScreeningResponse> {
  if (!response.ok) throw new Error(`Der Suchdienst hat mit HTTP ${response.status} geantwortet.`);
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) {
    const result: unknown = await response.json();
    if (!isResult(result)) throw new Error("Das Suchergebnis ist unvollständig.");
    onEvent({ type: "result", result });
    return result;
  }
  if (!response.body) throw new Error("Die Fortschrittsverbindung fehlt.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", result: ScreeningResponse | undefined, eventCount = 0;
  const accept = (line: string) => {
    if (!line.trim()) return;
    if (++eventCount > 256 || result) throw new Error("Ungültiger Abschluss der Suche.");
    const event = decodeEvent(line);
    onEvent(event);
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "result") result = event.result;
  };
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      if (buffer.length > 3_500_000) throw new Error("Die Suchantwort ist zu groß.");
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        accept(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
      }
      if (chunk.done) break;
    }
    if (buffer.trim()) accept(buffer);
    if (!result) throw new Error("Die Verbindung wurde vor Abschluss der Suche unterbrochen.");
    return result;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}
