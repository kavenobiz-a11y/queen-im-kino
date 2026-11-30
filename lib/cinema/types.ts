export const CITIES = ["Weinheim", "Viernheim", "Mannheim", "Heidelberg", "Berlin"] as const;
export type City = (typeof CITIES)[number];
export type Screening = {
    id: string;
    cinema: string;
    city: string;
    startsAt: string;
    url: string;
    source: string;
    sourceUrl: string;
    verifiedAt: string;
    language?: string;
    address?: string;
    stale?: boolean;
    coordinates?: {
        latitude: number;
        longitude: number;
    };
    matchedCenters?: City[];
    nearestCenter?: City;
    distanceKm?: number;
    distanceByCity?: Partial<Record<City, number>>;
    locationPrecision?: "cinema" | "municipality";
    locationStatus?: "inside" | "unverified";
    locationSourceUrl?: string;
};
export type CinemaSource = {
    id: string;
    name: string;
    city: City;
    url: string;
    status: "checked" | "unavailable" | "review";
    checkedAt: string;
    detail: string;
    matches: number;
    coveredCenters?: City[];
    /** Actual town, which can differ from the selected search centre. */
    locality?: string;
    /** Stable provider venue ID for individually inspected cinema programmes. */
    providerCinemaId?: string;
};
export type ScreeningResponse = {
    checkedAt: string;
    screenings: Screening[];
    sources: CinemaSource[];
    cached: boolean;
    stale?: boolean;
    coverageNote: string;
    radiusKm?: number;
    unlocatedScreenings?: Screening[];
};
export type SourceDefinition = {
    id: string;
    name: string;
    city: City;
    url: string;
    kind: "program" | "directory" | "movie";
    locality?: string;
    coordinates?: { latitude: number; longitude: number };
    providerCinemaId?: string;
};

/** One real adapter job; aggregators may produce a source row per search area. */
export type SourceJob = {
    id: string;
    name: string;
    city?: City;
    coveredCenters: City[];
    status: "pending" | "running" | "checked" | "review" | "unavailable";
    detail?: string;
};
export type SearchProgressCounts = {
    total: number;
    completed: number;
    succeeded: number;
    failed: number;
    partial: number;
};
export type SearchProgressEvent =
    | ({ type: "start"; checkedAt: string; elapsedMs: number; jobs: SourceJob[] } & SearchProgressCounts)
    | ({ type: "source"; phase: "started" | "completed"; elapsedMs: number; source?: CinemaSource } & SourceJob & SearchProgressCounts)
    | { type: "cached"; checkedAt: string; elapsedMs: number; result: ScreeningResponse }
    | { type: "result"; result: ScreeningResponse }
    | { type: "error"; message: string };
