/** Public build values only. The Sites build intentionally uses these defaults. */
declare const __QUEEN_BASE_PATH__: string | undefined;
declare const __QUEEN_SCREENINGS_API__: string | undefined;

const basePath = typeof __QUEEN_BASE_PATH__ === "string" ? __QUEEN_BASE_PATH__ : "/";
const apiUrl = typeof __QUEEN_SCREENINGS_API__ === "string" ? __QUEEN_SCREENINGS_API__ : "/api/screenings";

/** Public files live below the repository path when published on GitHub Pages. */
export function publicAsset(path: string): string {
  return `${basePath}${path.replace(/^\/+/, "")}`;
}

/** Keep the existing streaming endpoint and manual-refresh semantics on both hosts. */
export function screeningsUrl(force: boolean): string {
  return `${apiUrl}?stream=1${force ? `&refresh=1&run=${Date.now().toString(36)}` : ""}`;
}

/** Share the app root, excluding any currently open section, query, or hash. */
export function invitationUrl(origin: string): string {
  return new URL(basePath, origin).href;
}
