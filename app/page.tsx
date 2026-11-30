"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, CalendarDays, Check, CheckCheck, ChevronDown, ChevronUp, CircleHelp, Clapperboard, Clock3, ExternalLink, MapPin, Music2, Play, Printer, RefreshCw, Search, Share2, Ticket, X } from "lucide-react";
import type { City, Screening, ScreeningResponse, SourceJob } from "../lib/cinema/types";
import { retainAfterFailure, shouldRefresh } from "../lib/cinema/refresh-policy";
import { applyProgress, initialProgress, readSearchResponse, type SearchProgress } from "../lib/cinema/progress-client";
import { invitationUrl, publicAsset, screeningsUrl } from "../lib/cinema/client-config";
import { uniqueProgrammeSources } from "../lib/cinema/source-display";

const CITIES = ["Weinheim", "Viernheim", "Mannheim", "Heidelberg", "Berlin"];
const STORAGE = "queen-evening-v1";
type Modal = "ticket" | "info" | null;
const formatDate = (date: string, options?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", ...options }).format(new Date(date));
const safeLink = (value: string) => { try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : "#"; } catch { return "#"; } };
const JOB_LABEL: Record<SourceJob["status"], string> = { pending: "Wartet", running: "Wird geprüft", checked: "Geprüft", review: "Teilweise auswertbar", unavailable: "Nicht erreichbar" };

function downloadCalendar(item: Screening) {
  const clean = (text: string) => text.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z/, "Z");
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Queen im Kino//DE", "CALSCALE:GREGORIAN", "BEGIN:VEVENT",
    `UID:${crypto.randomUUID()}@ein-abend-mit-queen`, `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(new Date(item.startsAt))}`, `DTEND:${stamp(new Date(Date.parse(item.startsAt) + 132 * 60_000))}`,
    `SUMMARY:${clean("Bohemian Rhapsody · Mama & Kai")}`, `LOCATION:${clean(`${item.cinema}, ${item.city}`)}`,
    `DESCRIPTION:${clean(`Kinotickets bitte separat buchen und Uhrzeit beim Kino prüfen. ${item.url}`)}`,
    "STATUS:TENTATIVE", "END:VEVENT", "END:VCALENDAR",
  ];
  const fold = (line: string) => {
    let output = "", size = 0;
    for (const char of line) {
      const count = new TextEncoder().encode(char).length;
      if (size + count > 73) { output += "\r\n "; size = 1; }
      output += char; size += count;
    }
    return output;
  };
  const blob = new Blob([lines.map(fold).join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = "unser-queen-abend.ics"; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function ProgressPanel({ progress, loading, checkedAt, onCancel }: { progress: SearchProgress; loading: boolean; checkedAt?: string; onCancel: () => void }) {
  const percent = progress.total ? Math.floor(progress.completed / progress.total * 100) : 0;
  const running = progress.jobs.filter(job => job.status === "running");
  const title = progress.state === "cached" ? "Gespeicherte Prüfung geladen"
    : progress.state === "error" ? "Suche unterbrochen"
    : progress.state === "complete" ? "Prüfung abgeschlossen"
    : progress.state === "connecting" ? "Verbindung wird aufgebaut"
    : progress.completed === progress.total ? "Ergebnisse werden zusammengeführt" : "Kinoprogramme werden live geprüft";
  return <section id="search-progress" className="search-progress" data-state={progress.state} data-quality={progress.failed || progress.partial ? "partial" : "checked"} aria-label="Fortschritt der Kinosuche">
    <div className="progress-heading">
      <strong aria-live="polite">{title}</strong>
      {loading ? <button className="progress-cancel" onClick={onCancel}>Abbrechen</button>
        : progress.total > 0 && <span>{progress.completed} / {progress.total}</span>}
    </div>
    {progress.state !== "cached" && <div className="progress-track" role="progressbar" aria-label="Abgeschlossene Suchquellen" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={progress.total ? `${progress.completed} von ${progress.total} Suchquellen abgeschlossen` : "Verbindung wird aufgebaut"}>
      <div className="progress-fill" style={{ width: `${percent}%` }}/>
    </div>}
    <div className="progress-meta">
      {progress.state === "cached" ? <p>{checkedAt ? `Stand: ${formatDate(checkedAt, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })} Uhr. ` : ""}Automatisch gespeicherter Stand. Mit „Termine neu laden“ werden alle Programme sofort frisch abgefragt.</p>
        : <>
          <p>{progress.total ? <><strong>{progress.completed} von {progress.total}</strong> Suchquellen abgeschlossen{progress.elapsedMs > 0 ? ` · ${(progress.elapsedMs / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} Sek.` : ""}</> : "Der Server startet die Abfrage der Kino- und Programmquellen."}</p>
          {loading && running.length > 0 && <p className="running-sources"><RefreshCw size={14} className="spin"/><span>Gerade: {running.slice(0, 3).map(job => job.name).join(" · ")}{running.length > 3 ? ` · +${running.length - 3} weitere` : ""}</span></p>}
          {progress.completed > 0 && <p className="progress-counts">{progress.succeeded} ausgewertet · {progress.partial} teilweise auswertbar · {progress.failed} nicht erreichbar</p>}
          {progress.state === "complete" && <p>Abgeschlossen bedeutet: alle Quellen wurden bearbeitet. Nicht erreichbare Quellen bleiben ausdrücklich gekennzeichnet.</p>}
        </>}
    </div>
    {progress.jobs.length > 0 && <details className="progress-details">
      <summary>Einzelne Arbeitsschritte ansehen <ChevronDown size={16}/></summary>
      <ul className="progress-jobs">
        {progress.jobs.map(job => <li className="progress-job" key={job.id} data-status={job.status}>
          <span className="job-icon">{job.status === "running" ? <RefreshCw size={16} className="spin"/> : job.status === "checked" ? <Check size={16}/> : job.status === "pending" ? <Clock3 size={16}/> : <CircleHelp size={16}/>}</span>
          <div className="job-copy"><strong>{job.name}</strong>{job.detail && <small>{job.detail}</small>}</div>
          <span className="job-state">{JOB_LABEL[job.status]}</span>
        </li>)}
      </ul>
    </details>}
  </section>;
}

export default function Home() {
  const [modal, setModal] = useState<Modal>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [city, setCity] = useState("Alle Städte");
  const [period, setPeriod] = useState("all");
  const [onlySaved, setOnlySaved] = useState(false);
  const [data, setData] = useState<ScreeningResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<SearchProgress | null>(null);
  const [error, setError] = useState("");
  const [showSources, setShowSources] = useState(false);
  const [toast, setToast] = useState("");
  const [sharingFallback, setSharingFallback] = useState("");
  const [localStorageOk, setLocalStorageOk] = useState(true);
  const controller = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);
  const lastSuccessfulCheck = useRef(0);
  const lastAttempt = useRef(0);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE) || "null");
      if (Array.isArray(stored?.saved)) setSaved(stored.saved.filter((value: unknown) => typeof value === "string"));
    } catch { setLocalStorageOk(false); }
    setReady(true);
    void refresh(false);
    const checkIfDue = () => {
      if (shouldRefresh({ now: Date.now(), lastSuccessfulCheck: lastSuccessfulCheck.current, lastAttempt: lastAttempt.current, visible: document.visibilityState === "visible", online: navigator.onLine, loading: loadingRef.current })) void refresh(false);
    };
    const interval = window.setInterval(checkIfDue, 60_000);
    document.addEventListener("visibilitychange", checkIfDue);
    window.addEventListener("focus", checkIfDue);
    window.addEventListener("online", checkIfDue);
    return () => {
      const current = controller.current; controller.current = null; current?.abort("unmounted");
      loadingRef.current = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", checkIfDue);
      window.removeEventListener("focus", checkIfDue);
      window.removeEventListener("online", checkIfDue);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem(STORAGE, JSON.stringify({ saved })); }
    catch { setLocalStorageOk(false); }
  }, [saved, ready]);

  useEffect(() => {
    if (modal && dialog.current && !dialog.current.open) dialog.current.showModal();
    else if (!modal && dialog.current?.open) dialog.current.close();
    document.body.style.overflow = modal ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [modal]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(""), 5000); return () => clearTimeout(timer); }, [toast]);

  async function refresh(force = true) {
    if (loadingRef.current) return;
    controller.current?.abort("replaced");
    const current = new AbortController(); controller.current = current;
    loadingRef.current = true; lastAttempt.current = Date.now();
    setLoading(true); setError(""); setProgress(initialProgress());
    const timer = setTimeout(() => current.abort("timeout"), 55_000);
    try {
      const response = await fetch(screeningsUrl(force), { signal: current.signal, cache: "no-store", headers: { Accept: "application/x-ndjson" } });
      const result = await readSearchResponse(response, event => {
        if (controller.current === current) setProgress(previous => applyProgress(previous || initialProgress(), event));
      });
      if (controller.current !== current || current.signal.aborted) return;
      if (!result.sources.length || result.sources.every(source => source.status === "unavailable")) {
        setData(previous => retainAfterFailure(previous, result));
        setError("Bei der letzten Prüfung waren die Programmquellen nicht erreichbar. Das ist kein Nachweis, dass es keine Vorstellungen gibt. Bitte erneut versuchen.");
      } else {
        setData(result);
        if (result.sources.some(source => source.status === "checked")) lastSuccessfulCheck.current = Date.parse(result.checkedAt) || Date.now();
      }
      if (force && result.cached) setToast("Der Suchserver hat einen gespeicherten Stand geliefert. Bitte die Prüfung erneut starten.");
    } catch {
      if (controller.current === current) {
        setProgress(previous => ({ ...(previous || initialProgress()), state: "error" }));
        setData(previous => retainAfterFailure(previous));
        setError(current.signal.reason === "user" ? "Suche abgebrochen. Du kannst sofort eine neue Prüfung starten."
          : current.signal.reason === "timeout" ? "Die Suche hat nicht rechtzeitig geantwortet. Bitte erneut starten. Frühere Ergebnisse bleiben als veraltet gekennzeichnet."
          : !navigator.onLine ? "Du bist gerade offline. Sobald die Verbindung zurück ist, wird die Suche erneut versucht."
          : "Die Verbindung zur Suche wurde unterbrochen. Bitte erneut starten. Frühere Ergebnisse bleiben als veraltet gekennzeichnet.");
      }
    } finally {
      clearTimeout(timer);
      if (controller.current === current) { loadingRef.current = false; setLoading(false); }
    }
  }

  async function share() {
    const text = "Mama & Kai · Bohemian Rhapsody zusammen im Kino. Hier finden wir unseren Termin.", url = invitationUrl(window.location.origin);
    if (navigator.share) {
      try { await navigator.share({ title: "Queen im Kino", text, url }); return; }
      catch (error) { if (error instanceof Error && error.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); setToast("Link in die Zwischenablage kopiert."); }
    catch { setModal(null); setSharingFallback(`${text}\n${url}`); setToast("Den Link kannst du unten auswählen und kopieren."); setTimeout(() => document.getElementById("share-text")?.scrollIntoView({ block: "center" }), 50); }
  }

  const toggleSaved = (id: string) => setSaved(old => old.includes(id) ? old.filter(item => item !== id) : [...old, id]);
  const upcoming = (data?.screenings || []).filter(item => Number.isFinite(Date.parse(item.startsAt)) && Date.parse(item.startsAt) >= Date.now());
  const screenings = upcoming.filter(item => item.locationStatus === "inside" && (city === "Alle Städte" || item.matchedCenters?.includes(city as City)) && (!onlySaved || saved.includes(item.id)) && (period === "all" || Date.parse(item.startsAt) <= Date.now() + Number(period) * 86_400_000));
  const relevantSources = uniqueProgrammeSources((data?.sources || []).filter(source => city === "Alle Städte" || source.coveredCenters?.includes(city as City) || source.city === city));
  const checked = relevantSources.filter(source => source.status === "checked").length;
  const failed = relevantSources.filter(source => source.status === "unavailable").length;
  const needsReview = relevantSources.filter(source => source.status === "review").length;
  const sourceStatus = loading ? "Programme werden frisch geprüft …" : data ? `${checked} Programmquellen geprüft${needsReview ? ` · ${needsReview} unvollständig` : ""}${failed ? ` · ${failed} nicht erreichbar` : ""}` : "Quellenstatus nach der ersten Prüfung";
  const distanceLabel = (screening: Screening) => {
    const origin = city === "Alle Städte" ? screening.nearestCenter : city as City;
    const distance = origin ? screening.distanceByCity?.[origin] ?? screening.distanceKm : screening.distanceKm;
    return distance === undefined || !origin ? "" : `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(distance)} km ab ${origin}`;
  };

  const emptyTitle = loading && !data ? "Die Programme werden geprüft."
    : onlySaved ? "Kein passender Termin gemerkt."
    : error && !upcoming.length ? "Noch kein verlässliches Suchergebnis."
    : upcoming.length ? "Kein Termin für diese Auswahl."
    : data && checked ? "Aktuell kein bestätigter Termin gefunden."
    : data ? "Programme derzeit nicht vollständig prüfbar."
    : "Die Suche startet automatisch.";

  return <>
    <div className="site-content">
      <a className="skip-link" href="#kinofinder">Zu den Kinoterminen</a>
      <header className="header shell">
        <a className="brand" href="#"><span className="brand-mark"><Clapperboard size={22}/></span><span>Queen im Kino<span className="brand-dot">.</span></span></a>
        <nav aria-label="Hauptnavigation"><a href="#kinofinder">Kinotermine</a><a href="#gutschein">Gutschein</a></nav>
        <button className="header-gift" onClick={() => void share()}><Share2 size={18}/><span>Link teilen</span></button>
      </header>
      <main>
        <section className="hero shell" aria-labelledby="hero-title">
          <img className="hero-image" src={publicAsset("images/concert.jpg")} alt="Queen auf der Bühne: eine Szene aus Bohemian Rhapsody" fetchPriority="high"/>
          <div className="hero-shade"/>
          <div className="hero-content">
            <div className="gift-label"><span>Für Mama · Weihnachten 2026</span></div>
            <h1 id="hero-title">Bohemian<br/>Rhapsody.</h1>
            <p className="hero-subtitle">Zusammen im Kino.</p>
            <div className="hero-actions"><a className="button gold" href="#kinofinder"><Search size={18}/>Kinotermine finden</a><button className="hero-secondary" onClick={() => setModal("ticket")}>Gutschein ansehen</button></div>
          </div>
          <a className="hero-film" href="https://www.youtube.com/watch?v=mP0VHJYFOAU" target="_blank" rel="noopener noreferrer"><span className="play-circle"><Play size={17} fill="currentColor"/></span><span><strong>Der Film mit Rami Malek</strong><span>2018 · 132 Min. · Trailer</span></span></a>
        </section>

        <section className="finder section-shell" id="kinofinder" aria-labelledby="finder-title">
          <div className="section-heading">
            <div><span className="eyebrow"><span/> Die Kinosuche</span><h2 id="finder-title">Wann läuft der Film wieder?</h2><p>Weinheim, Viernheim, Mannheim, Heidelberg und Berlin – jeweils mit 30 km Umgebung.</p></div>
            <button className="button dark refresh-button" onClick={() => void refresh()} disabled={loading}><RefreshCw size={18} className={loading ? "spin" : ""}/>{loading ? "Suche läuft …" : "Termine neu laden"}</button>
          </div>
          <div className="finder-card">
            {progress && <ProgressPanel progress={progress} loading={loading} checkedAt={data?.checkedAt} onCancel={() => controller.current?.abort("user")}/>}
            <div className="filter-top">
              <div className="city-tabs" aria-label="Stadtmitte für die Umkreissuche auswählen">{["Alle Städte", ...CITIES].map(item => <button key={item} onClick={() => setCity(item)} aria-pressed={city === item} className={city === item ? "active" : ""}>{item === "Alle Städte" && <MapPin size={15}/>} {item}</button>)}</div>
              <div className="radius-info"><span><MapPin size={15}/><span><strong>30 km Umkreis</strong> · Luftlinie ab Stadtmitte</span></span><span><RefreshCw size={14}/><span>Automatisch beim Öffnen und alle 15 Min. bei sichtbarer Seite</span></span></div>
              <div className="filter-options">
                <label className="period-label"><span className="sr-only">Zeitraum</span><select value={period} onChange={event => setPeriod(event.target.value)}><option value="all">Alle angekündigten Termine</option><option value="30">Die nächsten 30 Tage</option><option value="90">Die nächsten 3 Monate</option></select><ChevronDown size={14}/></label>
                <button className={`saved-filter ${onlySaved ? "selected" : ""}`} onClick={() => setOnlySaved(!onlySaved)} aria-pressed={onlySaved}><Bookmark size={16} fill={onlySaved ? "currentColor" : "none"}/><span>Gemerkte{saved.length ? ` (${saved.length})` : ""}</span></button>
              </div>
            </div>
            <div className="search-meta"><span><span className={`status-dot ${loading ? "checking" : ""}`}/>{loading ? "Alle Programme werden jetzt neu abgefragt" : data ? `Letzte Prüfung: ${formatDate(data.checkedAt, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })} Uhr` : "Noch keine abgeschlossene Prüfung"}</span><button onClick={() => setModal("info")}><CircleHelp size={16}/><span>So funktioniert’s</span></button></div>
            {error && <div className="search-error" role="alert"><CircleHelp size={19}/><p>{error}</p><button onClick={() => void refresh()} disabled={loading}>Erneut versuchen</button></div>}
            {data?.stale && !error && <div className="search-error" role="status"><Clock3 size={18}/><p>Ein Teil der Programme war nicht erreichbar. Frühere Treffer sind gekennzeichnet – bitte beim Kino nachprüfen.</p></div>}
            {!!data?.unlocatedScreenings?.length && <div className="location-note"><MapPin size={17}/><p>Bei {data.unlocatedScreenings.length === 1 ? "einem weiteren Termin" : `${data.unlocatedScreenings.length} weiteren Terminen`} ist die Entfernung noch ungeprüft. {data.unlocatedScreenings.map((item, index) => <span key={item.id}>{index > 0 ? " · " : ""}<a href={safeLink(item.url)} target="_blank" rel="noopener noreferrer">{item.cinema}, {item.city}</a></span>)}</p></div>}
            {screenings.length ? <div className="screenings">{screenings.map(item => <article key={item.id} className="screening">
              <div className="date-tile"><span>{formatDate(item.startsAt, { month: "short" }).replace(".", "")}</span><strong>{formatDate(item.startsAt, { day: "2-digit" })}</strong><span>{formatDate(item.startsAt, { weekday: "short" })}</span></div>
              <div className="screening-info"><span className="confirmed">{item.stale ? <Clock3 size={13}/> : <CheckCheck size={13}/>}{item.stale ? "Früherer Treffer · bitte prüfen" : "Veröffentlichter Spieltermin"}</span><h3>{item.cinema}</h3>{distanceLabel(item) && <span className="screening-distance">{distanceLabel(item)} · Luftlinie</span>}<p><MapPin size={15}/>{item.city}<span className="bullet">·</span><Clock3 size={15}/>{formatDate(item.startsAt, { hour: "2-digit", minute: "2-digit" })} Uhr{item.language ? ` · ${item.language}` : ""}</p><small>Bohemian Rhapsody (2018) · Quelle: {item.source}{item.stale ? ` · Stand ${formatDate(item.verifiedAt, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}</small></div>
              <div className="screening-actions"><button className={`icon-button bookmark ${saved.includes(item.id) ? "is-saved" : ""}`} aria-label={saved.includes(item.id) ? "Termin nicht mehr merken" : "Termin merken"} aria-pressed={saved.includes(item.id)} onClick={() => toggleSaved(item.id)}><Bookmark size={19} fill={saved.includes(item.id) ? "currentColor" : "none"}/></button><button className="icon-button" aria-label="Kinotermin im Kalender vormerken" onClick={() => { downloadCalendar(item); setToast("Kalenderdatei heruntergeladen. Kinotickets bitte separat buchen."); }}><CalendarDays size={19}/></button><a className="button dark small-button" href={safeLink(item.url)} target="_blank" rel="noopener noreferrer">Zum Kino <ExternalLink size={15}/></a></div>
            </article>)}</div> : <div className="empty-state">
              <div className="empty-illustration" aria-hidden="true"><Clapperboard size={35} strokeWidth={1.5}/></div>
              <div className="empty-copy"><span className="mini-label">Bohemian Rhapsody · 2018</span><h3>{emptyTitle}</h3><p>{onlySaved ? "Mit dem Lesezeichen an einer Vorstellung speicherst du den Termin auf diesem Gerät."
                : loading && !data ? "Die Anzeige oben zeigt, welche Programme tatsächlich bearbeitet werden."
                : error ? "Ein fehlgeschlagener Abruf sagt nichts darüber aus, ob der Film gezeigt wird. Starte die Prüfung erneut oder öffne die Kinoquellen direkt."
                : upcoming.length ? "Ändere die Stadt oder den Zeitraum, um weitere gefundene Vorstellungen zu sehen."
                : data && checked ? `In den auswertbaren Programmen ist für diese Auswahl kein Termin bestätigt.${failed || needsReview ? " Einige Quellen sind nur teilweise lesbar oder nicht erreichbar; Details stehen unten." : ""} Sondervorstellungen können später angekündigt werden.`
                : "Erst nach einer erfolgreichen Prüfung lässt sich sagen, ob in den gelesenen Programmen Termine stehen."}</p>{onlySaved && <button className="text-button" onClick={() => setOnlySaved(false)}>Alle Termine zeigen</button>}</div>
              <img className="empty-poster" src={publicAsset("images/bohemian-poster.jpg")} alt="Filmplakat von Bohemian Rhapsody" loading="lazy"/>
            </div>}
            <div className="source-bar"><span><Search size={16}/>{sourceStatus}</span><button onClick={() => setShowSources(!showSources)} aria-expanded={showSources} aria-controls="source-details">{showSources ? "Quellen ausblenden" : "Quellen & Kinoprogramme"}{showSources ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}</button></div>
            {showSources && <div className="source-details" id="source-details">
              <p>{data?.coverageNote || "Die Suche prüft öffentliche Terminportale und zusätzliche Kinoprogramme. Nicht jedes Kino und jeder Sondertermin ist vollständig erfasst."}</p>
              {relevantSources.length ? <div className="source-grid">{relevantSources.map(source => <a key={source.id} href={safeLink(source.url)} target="_blank" rel="noopener noreferrer" className="source-item"><div><strong>{source.name}</strong><span>{source.locality || (source.id.startsWith("kinoheld-") || source.id.startsWith("kinoprogramm-") ? "Überregional" : source.city)} · {source.status === "checked" ? "Ausgewertet" : source.status === "review" ? "Teilweise auswertbar" : "Nicht erreichbar"}</span><small>{source.detail}</small></div><span className={`source-state ${source.status}`}>{source.status === "checked" ? <Check size={16}/> : source.status === "review" ? <ExternalLink size={16}/> : <Clock3 size={16}/>}</span></a>)}</div> : <p>Die Quellen erscheinen nach der ersten Prüfung. <a href="https://www.kinoheld.de/film/bohemian-rhapsody" target="_blank" rel="noopener noreferrer">Kinoheld direkt öffnen</a></p>}
              <p className="geo-attribution">Standortdaten: öffentliche Programmquellen und <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap-Mitwirkende</a>.</p>
            </div>}
          </div>
          <p className="finder-footnote"><Clock3 size={14}/>Nur veröffentlichte, zukünftige Vorstellungen. Uhrzeit und Tickets bitte beim Kino prüfen.</p>
        </section>

        <section className="surprises section-shell" id="gutschein" aria-labelledby="surprise-title">
          <div className="section-heading small"><div><h2 id="surprise-title">Für unseren Kinoabend.</h2></div></div>
          <div className="surprise-grid">
            <article className="ticket-card"><div className="card-top"><span className="card-icon"><Ticket size={24}/></span><span className="mini-label">Mama & Kai</span></div><h3>Zwei Plätze für uns.</h3><p>Der Gutschein für Bohemian Rhapsody. Den passenden Termin suchen wir hier zusammen aus.</p><button onClick={() => setModal("ticket")} className="card-link">Gutschein ansehen & drucken <Ticket size={17}/></button><div className="ticket-perforation"/><div className="ticket-bottom"><span>BOHEMIAN RHAPSODY</span><span>WEIHNACHTEN 2026</span></div></article>
            <article className="music-card"><div className="music-copy"><span className="card-icon"><Music2 size={24}/></span><span className="mini-label">Der Soundtrack</span><h3>Bis dahin: Queen.</h3><p>Die Musik zum Film – über den offiziellen Musiklink der Band.</p><a href="https://queen.lnk.to/BestOfQueen" target="_blank" rel="noopener noreferrer" className="card-link">Queen anhören <ExternalLink size={17}/></a></div></article>
          </div>
        </section>
      </main>
      <footer className="footer shell"><div><span className="footer-brand">Mama & Kai · Weihnachten 2026</span><span className="footer-small">{localStorageOk ? "Gemerkte Termine bleiben auf diesem Gerät." : "Speichern ist in diesem Browser nicht verfügbar."}</span></div><div className="footer-links"><button onClick={() => void share()}><Share2 size={16}/>Link teilen</button><button onClick={() => setModal("info")}>Über die Suche</button><a href="https://www.20thcenturystudios.com/movies/bohemian-rhapsody" target="_blank" rel="noopener noreferrer">Film & Bildnachweis</a></div></footer>
      {sharingFallback && <div className="share-fallback section-shell"><label htmlFor="share-text">Link zum Kopieren</label><textarea id="share-text" readOnly value={sharingFallback} onFocus={event => event.target.select()}/><button className="text-button" onClick={() => setSharingFallback("")}>Schließen</button></div>}
      <div className={`toast ${toast ? "visible" : ""}`} role="status" aria-live="polite"><Check size={18}/>{toast}</div>
    </div>

    <dialog className="gift-dialog" ref={dialog} onClose={() => setModal(null)} onClick={event => { if (event.target === event.currentTarget) setModal(null); }} aria-labelledby="dialog-title">
      <button className="dialog-close icon-button" onClick={() => setModal(null)} aria-label="Fenster schließen"><X size={21}/></button>
      {modal === "ticket" && <div className="voucher-modal">
        <span className="eyebrow">Weihnachten 2026</span><h2 id="dialog-title">Unser Kinogutschein.</h2>
        <div className="voucher"><div className="voucher-head"><Ticket size={22}/><span>GUTSCHEIN FÜR ZWEI</span></div><h3>Bohemian<br/>Rhapsody</h3><span className="voucher-sub">Ein Kinoabend für</span><strong className="voucher-names">Mama & Kai</strong><div className="voucher-details"><span>PLÄTZE<strong>2 · nebeneinander</strong></span><span>TERMIN<strong>Sobald der Film wieder läuft</strong></span></div><div className="voucher-tear"/><div className="voucher-end"><Clapperboard size={18}/><span>Zusammen auf die große Leinwand freuen.</span></div></div>
        <p className="voucher-note">Persönliche Einladung. Die Kinotickets buchen wir separat.</p>
        <div className="dialog-actions"><button className="button dark" onClick={() => window.print()}><Printer size={17}/>Drucken / als PDF</button><button className="button light" onClick={() => void share()}><Share2 size={17}/>Link teilen</button></div>
      </div>}
      {modal === "info" && <div className="info-modal">
        <span className="eyebrow">Die automatische Suche</span><h2 id="dialog-title">Was wird geprüft?</h2>
        <p>Die Seite sucht nach veröffentlichten Vorstellungen von Bohemian Rhapsody (2018). Sie benötigt keinen API-Schlüssel.</p>
        <ul>
          <li><strong>30 km Umgebung:</strong> Luftlinie ab den Stadtmitten von Weinheim, Viernheim, Mannheim, Heidelberg und Berlin bis zum tatsächlichen Kino. Überschneidungen erscheinen nur einmal.</li>
          <li><strong>Echter Fortschritt:</strong> Der Server meldet den Start und Abschluss jeder Suchquelle. Der Balken zählt bearbeitete Quellen. Fehler und unvollständig lesbare Programme werden gesondert gezeigt.</li>
          <li><strong>Mehr Kinoprogramme:</strong> Neben den Filmverzeichnissen werden viele einzelne Kinos in der Rhein-Neckar-Region und rund um Berlin geprüft. Dazu gehören auch Vorverkaufs- und Sonderprogramme. Eine Programmquelle kann mehrere Kinos abdecken; doppelte Stadtzeilen der Verzeichnisse werden nicht mehrfach gezählt.</li>
          <li><strong>Jeder Klick lädt frisch:</strong> „Termine neu laden“ fragt die Programme sofort erneut ab – auch direkt nach einer abgeschlossenen Suche. Der Ladebalken zeigt die tatsächlich abgeschlossenen Prüfungen. Nur automatische Abfragen beim Öffnen und bei sichtbarer Seite können einen bis zu 15 Minuten alten Stand verwenden.</li>
          <li><strong>Nur belegte Spieltermine:</strong> Eine Filmseite allein reicht nicht. Ein Treffer braucht ein zukünftiges Datum, Uhrzeit und Kino. Die endgültige Buchung erfolgt beim Anbieter.</li>
          <li><strong>Grenzen:</strong> Manche Programme blockieren automatische Abrufe oder veröffentlichen Sondervorstellungen erst kurzfristig. Ein Abruffehler gilt niemals als leerer Spielplan. Eine vollständige Erfassung aller Kinos ist nicht garantiert.</li>
        </ul>
        <p className="info-note">Gemerkte Termine bleiben in diesem Browser. Bei geschlossener Seite gibt es keine Hintergrundprüfung und keine automatischen Nachrichten.</p>
        <button className="button dark" onClick={() => { setModal(null); setShowSources(true); document.getElementById("kinofinder")?.scrollIntoView({ behavior: "smooth" }); }}>Quellen ansehen</button>
      </div>}
    </dialog>
    <div className="print-voucher"><p>FÜR MAMA · WEIHNACHTEN 2026</p><h1>Bohemian<br/>Rhapsody.</h1><div className="print-film">ZUSAMMEN IM KINO</div><h2>Mama & Kai</h2><p>Ein Gutschein für zwei Plätze.</p><div className="print-rule"/><p>Wir wählen gemeinsam eine Vorstellung aus,<br/>sobald der Film wieder im Kino läuft.</p><p className="print-signature">Ich freue mich auf unseren Abend.<br/><strong>Dein Kai</strong></p><small>Persönliche Einladung. Die Kinotickets buchen wir separat.</small></div>
  </>;
}
