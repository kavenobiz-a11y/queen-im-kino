import type { CinemaSource } from "./types";

/** The two nationwide indexes return one radius result per city. Those rows
 * describe one programme source, rather than five different cinemas. */
export function uniqueProgrammeSources(sources: CinemaSource[]): CinemaSource[] {
  const grouped = new Map<string, CinemaSource>();
  for (const source of sources) {
    const key = source.id.replace(/^(kinoheld|kinoprogramm)-(weinheim|viernheim|mannheim|heidelberg|berlin)$/, "$1");
    const previous = grouped.get(key);
    if (!previous) grouped.set(key, source);
    else {
      const statuses = [previous.status, source.status];
      grouped.set(key, {
        ...previous,
        coveredCenters: [...new Set([...(previous.coveredCenters || [previous.city]), ...(source.coveredCenters || [source.city])])],
        status: statuses.includes("unavailable") ? "unavailable" : statuses.includes("review") ? "review" : "checked",
      });
    }
  }
  return [...grouped.values()];
}
