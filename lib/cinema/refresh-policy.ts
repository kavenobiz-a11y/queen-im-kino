import type { ScreeningResponse } from "./types";

export const AUTO_REFRESH_MS = 15 * 60_000;
export const RETRY_DELAY_MS = 60_000;

export function shouldRefresh(input: {
  now: number;
  lastSuccessfulCheck: number;
  lastAttempt: number;
  visible: boolean;
  online: boolean;
  loading: boolean;
}): boolean {
  return input.visible && input.online && !input.loading
    && input.now - input.lastSuccessfulCheck >= AUTO_REFRESH_MS
    && input.now - input.lastAttempt >= RETRY_DELAY_MS;
}


/** Keep the latest failure statuses while marking every retained result as old.
 * A network failure must never leave a previous card labelled freshly checked. */
export function retainAfterFailure(previous: ScreeningResponse | null, failed?: ScreeningResponse, now = Date.now()): ScreeningResponse | null {
  const base = failed || previous;
  if (!base) return null;
  const screenings = failed?.screenings.length ? failed.screenings : previous?.screenings || [];
  const unlocated = failed?.unlocatedScreenings?.length ? failed.unlocatedScreenings : previous?.unlocatedScreenings || [];
  return {
    ...base,
    stale: true,
    screenings: screenings.filter(show => Date.parse(show.startsAt) > now).map(show => ({...show, stale:true})),
    unlocatedScreenings: unlocated.filter(show => Date.parse(show.startsAt) > now).map(show => ({...show, stale:true})),
  };
}
