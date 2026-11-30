import type { City } from "./types";

/** Radius is a great-circle distance from each fixed city centre, not a route
 * distance and not a buffer around a municipal boundary. */
export const SEARCH_RADIUS_KM = 30;
export const MEAN_EARTH_RADIUS_KM = 6371.0088;
const BOUNDARY_EPSILON_KM = 1e-8;

export type Coordinates = { latitude: number; longitude: number };
export type LocationPrecision = "cinema" | "municipality";
export type GeoLocation = Coordinates & {
  precision: LocationPrecision;
  sourceUrl: string;
};

export type SearchCenter = Coordinates & {
  city: City;
  sourceUrl: string;
  providerSlug: string;
};

/** Public Kinoheld City coordinates, retrieved 2026-11-29. The exact queries
 * and source provenance are documented in docs/geo.md. */
export const SEARCH_CENTERS: readonly SearchCenter[] = [
  { city: "Weinheim", latitude: 49.548302, longitude: 8.66611, providerSlug: "weinheim-bergstrasse", sourceUrl: "https://next-live.kinoheld.de/graphql" },
  { city: "Viernheim", latitude: 49.541698, longitude: 8.57861, providerSlug: "viernheim", sourceUrl: "https://next-live.kinoheld.de/graphql" },
  { city: "Mannheim", latitude: 49.4883, longitude: 8.46472, providerSlug: "mannheim", sourceUrl: "https://next-live.kinoheld.de/graphql" },
  { city: "Heidelberg", latitude: 49.4077, longitude: 8.6908, providerSlug: "heidelberg", sourceUrl: "https://next-live.kinoheld.de/graphql" },
  { city: "Berlin", latitude: 52.524681, longitude: 13.40535, providerSlug: "berlin", sourceUrl: "https://next-live.kinoheld.de/graphql" },
];

export type RadiusAssessment = {
  status: "inside" | "outside" | "unverified";
  radiusKm: number;
  matchedCenters: City[];
  distanceByCity: Partial<Record<City, number>>;
  nearestCenter?: City;
  distanceKm?: number;
  locationPrecision?: LocationPrecision;
  sourceUrl?: string;
  reason?: "missing-coordinates" | "invalid-coordinates" | "municipality-only";
};

function finiteNumber(value: unknown): number | undefined {
  // Number(null), Number("") and Number(false) are all zero, but none of those
  // values supplies geographical evidence.
  if (typeof value !== "number" && typeof value !== "string") return;
  if (typeof value === "string" && !value.trim()) return;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/** Read decimal coordinates from publisher JSON or HTML data attributes. */
export function coordinatePair(latitude: unknown, longitude: unknown): Coordinates | undefined {
  const lat = finiteNumber(latitude);
  const lon = finiteNumber(longitude);
  if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  return { latitude: lat, longitude: lon };
}

export function geoLocation(
  latitude: unknown,
  longitude: unknown,
  precision: LocationPrecision,
  sourceUrl: string,
): GeoLocation | undefined {
  const coordinates = coordinatePair(latitude, longitude);
  return coordinates ? { ...coordinates, precision, sourceUrl } : undefined;
}

/** Spherical great-circle distance. The clamp protects the antipodal case
 * from floating-point values infinitesimally greater than one. */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  if (!coordinatePair(a.latitude, a.longitude) || !coordinatePair(b.latitude, b.longitude)) {
    throw new RangeError("Invalid geographical coordinates");
  }
  const radians = Math.PI / 180;
  const phi1 = a.latitude * radians;
  const phi2 = b.latitude * radians;
  const deltaPhi = (b.latitude - a.latitude) * radians;
  const deltaLambda = (b.longitude - a.longitude) * radians;
  const haversine = Math.sin(deltaPhi / 2) ** 2
    + Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
  const bounded = Math.max(0, Math.min(1, haversine));
  return 2 * MEAN_EARTH_RADIUS_KM * Math.atan2(Math.sqrt(bounded), Math.sqrt(1 - bounded));
}

/** One venue can belong to several overlapping search circles. The caller
 * keeps one screening with all matchedCenters, rather than duplicating it.
 *
 * Municipality-only points yield approximate distances but NEVER a verified
 * inside/outside decision. A town's centre does not prove where its cinema is.
 * Keep these candidates visible as unverified, even when matchedCenters is
 * empty; that is not proof of exclusion. */
export function assessRadius(
  location?: GeoLocation | null,
  radiusKm = SEARCH_RADIUS_KM,
  centers: readonly SearchCenter[] = SEARCH_CENTERS,
): RadiusAssessment {
  if (!Number.isFinite(radiusKm) || radiusKm < 0) throw new RangeError("Invalid search radius");
  const empty: RadiusAssessment = { status: "unverified", radiusKm, matchedCenters: [], distanceByCity: {} };
  if (!location) return { ...empty, reason: "missing-coordinates" };
  const coordinates = coordinatePair(location.latitude, location.longitude);
  if (!coordinates || !["cinema", "municipality"].includes(location.precision)) {
    return { ...empty, reason: "invalid-coordinates" };
  }
  let nearestCenter: City | undefined;
  let distanceKm = Infinity;
  const distanceByCity: Partial<Record<City, number>> = {};
  const matchedCenters: City[] = [];
  for (const center of centers) {
    const distance = haversineKm(coordinates, center);
    distanceByCity[center.city] = distance;
    if (distance < distanceKm) { distanceKm = distance; nearestCenter = center.city; }
    // Compare the unrounded distance. Formatting to 30.0 km must not admit a
    // point at 30.04 km; the epsilon is only sub-millimetre numerical noise.
    if (distance <= radiusKm + BOUNDARY_EPSILON_KM && !matchedCenters.includes(center.city)) {
      matchedCenters.push(center.city);
    }
  }
  const measured = {
    radiusKm,
    matchedCenters,
    distanceByCity,
    ...(nearestCenter !== undefined ? { nearestCenter, distanceKm } : {}),
    locationPrecision: location.precision,
    sourceUrl: location.sourceUrl,
  };
  if (!centers.length) return { ...empty, ...measured, reason: "missing-coordinates" };
  if (location.precision === "municipality") {
    return { ...measured, status: "unverified", reason: "municipality-only" };
  }
  return { ...measured, status: matchedCenters.length ? "inside" : "outside" };
}

/** This fallback is deliberately labelled as a municipality point. It never
 * upgrades an exact city-name match into proof that a venue lies in radius. */
export function searchCenterFallback(city: City): GeoLocation | undefined {
  const center = SEARCH_CENTERS.find(item => item.city === city);
  return center ? { latitude: center.latitude, longitude: center.longitude, precision: "municipality", sourceUrl: center.sourceUrl } : undefined;
}

export type VerifiedVenueGeo = GeoLocation & {
  city: City;
  name: string;
  aliases: readonly string[];
  sourceIds: readonly string[];
};

/** Named OSM amenities/buildings, checked against the current official venue
 * addresses on 2026-11-29. These are venue points, not Google Maps viewport
 * centres. Data © OpenStreetMap contributors, ODbL 1.0; see docs/geo.md. */
export const VERIFIED_VENUE_GEO: readonly VerifiedVenueGeo[] = [
  { name: "Modernes Theater", city: "Weinheim", latitude: 49.5494671, longitude: 8.6723736, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/128450047", aliases: ["Modernes Theater Weinheim"], sourceIds: ["weinheim-modern"] },
  { name: "KINOPOLIS Rhein-Neckar", city: "Viernheim", latitude: 49.5280002, longitude: 8.5669712, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/way/71130359", aliases: ["Kinopolis", "Kinopolis Rhein-Neckar Viernheim"], sourceIds: ["viernheim-kinopolis"] },
  { name: "Cineplex Mannheim", city: "Mannheim", latitude: 49.4836677, longitude: 8.471752, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/way/1165166087", aliases: ["Cineplex", "Cineplex Mannheim N7"], sourceIds: ["mannheim-cineplex"] },
  { name: "Planken Lichtspiele", city: "Mannheim", latitude: 49.4867519, longitude: 8.469303, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/2062773147", aliases: ["Planken Lichtspiele Mannheim"], sourceIds: ["mannheim-planken"] },
  { name: "Odeon Mannheim", city: "Mannheim", latitude: 49.4920012, longitude: 8.462585, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/823457242", aliases: ["Odeon", "Odeon Kino", "Odeon Kino Mannheim"], sourceIds: ["mannheim-odeon"] },
  { name: "Cinema Quadrat", city: "Mannheim", latitude: 49.4918043, longitude: 8.4697252, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/879389986", aliases: ["Cinema Quadrat Mannheim", "Cinema Quadrat e.V", "Cinema Quadrat e.V."], sourceIds: ["mannheim-quadrat"] },
  { name: "Luxor Filmpalast Heidelberg", city: "Heidelberg", latitude: 49.4056545, longitude: 8.6666233, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/way/266580534", aliases: ["Luxor-Filmpalast", "Luxor-Filmpalast Heidelberg", "Luxor Filmpalast"], sourceIds: ["heidelberg-luxor"] },
  // Gloria/Gloriette and Kamera have different addresses. The original
  // group-wide source id `heidelberg-gloria` is intentionally absent.
  { name: "Gloria & Gloriette", city: "Heidelberg", latitude: 49.4116785, longitude: 8.7073149, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/1965123483", aliases: ["Gloria", "Gloriette", "Gloria & Gloriette Heidelberg", "Gloria und Gloriette"], sourceIds: ["heidelberg-gloria-gloriette"] },
  { name: "Die Kamera", city: "Heidelberg", latitude: 49.4154426, longitude: 8.6922667, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/369999801", aliases: ["Kamera", "Kamera Heidelberg"], sourceIds: ["heidelberg-kamera"] },
  { name: "Karlstorkino", city: "Heidelberg", latitude: 49.3868694, longitude: 8.6809909, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/10128888666", aliases: ["Karlstorkino Heidelberg", "Karlstorkino (Südstadt)", "Karlstor-Kino"], sourceIds: ["heidelberg-karlstor"] },
  { name: "Cinema Augustinum", city: "Heidelberg", latitude: 49.3633122, longitude: 8.7017443, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/way/105890139", aliases: ["Cinema Augustinum Heidelberg", "Augustinum Heidelberg"], sourceIds: ["heidelberg-augustinum"] },
  { name: "Babylon", city: "Berlin", latitude: 52.5258989, longitude: 13.4114358, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/256754256", aliases: ["Babylon Berlin", "Babylon Mitte"], sourceIds: ["berlin-babylon"] },
  { name: "Brotfabrik", city: "Berlin", latitude: 52.5525596, longitude: 13.4305846, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/447078290", aliases: ["Brotfabrik Kino", "BrotfabrikKINO", "Kino in der Brotfabrik"], sourceIds: ["berlin-brotfabrik"] },
  { name: "Arsenal", city: "Berlin", latitude: 52.5463041, longitude: 13.3662652, precision: "cinema", sourceUrl: "https://www.openstreetmap.org/node/13763655009", aliases: ["Kino Arsenal", "Arsenal Kino", "Arsenal Berlin"], sourceIds: ["berlin-arsenal"] },
];

function venuePoint(venue: VerifiedVenueGeo): GeoLocation {
  return { latitude: venue.latitude, longitude: venue.longitude, precision: venue.precision, sourceUrl: venue.sourceUrl };
}

/** Single physical-venue defaults only. Never use one of these to override an
 * event which explicitly names a different venue or locality. */
export const OFFICIAL_CINEMA_COORDINATES: Readonly<Record<string, GeoLocation>> = Object.fromEntries(
  VERIFIED_VENUE_GEO.flatMap(venue => venue.sourceIds.map(id => [id, venuePoint(venue)])),
);

/** Source coverage is a set of real venues, not an invented group midpoint.
 * These points describe where a source may publish screenings; they MUST NOT
 * be assigned to an individual screening with an unknown venue. */
export const SOURCE_VENUE_COORDINATES: Readonly<Record<string, readonly GeoLocation[]>> = {
  ...Object.fromEntries(Object.entries(OFFICIAL_CINEMA_COORDINATES).map(([id, location]) => [id, [location]])),
  "heidelberg-gloria": [
    OFFICIAL_CINEMA_COORDINATES["heidelberg-gloria-gloriette"],
    OFFICIAL_CINEMA_COORDINATES["heidelberg-kamera"],
  ],
};

export function coveredSourceCenters(sourceId: string): City[] {
  const venues = SOURCE_VENUE_COORDINATES[sourceId.replace(/-vorverkauf$/, "")] || [];
  const covered = new Set(venues.flatMap(venue => assessRadius(venue).matchedCenters));
  return SEARCH_CENTERS.map(center => center.city).filter(city => covered.has(city));
}

function normalizedName(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizedLocality(value: string): string {
  return normalizedName(value.replace(/\s*\((?:Bergstraße|Bergstrasse|Kernstadt|Neckar)\)\s*$/i, "")
    .replace(/,?\s+Universitätsstadt\s*$/i, ""));
}

export function venueGeoKey(cinemaName: string, locality: string): string {
  return `${normalizedLocality(locality)}:${normalizedName(cinemaName)}`;
}

/** Corrections are keyed by locality AND cinema name to prevent collisions
 * between Odeon/Babylon/Gloria houses in different cities. */
export const VENUE_GEO_OVERRIDES: Readonly<Record<string, GeoLocation>> = Object.fromEntries(
  VERIFIED_VENUE_GEO.flatMap(venue => [venue.name, ...venue.aliases]
    .map(name => [venueGeoKey(name, venue.city), venuePoint(venue)])),
);

export function lookupVenueGeo(cinemaName: unknown, locality: unknown): GeoLocation | undefined {
  if (typeof cinemaName !== "string" || typeof locality !== "string") return;
  return VENUE_GEO_OVERRIDES[venueGeoKey(cinemaName, locality)];
}
