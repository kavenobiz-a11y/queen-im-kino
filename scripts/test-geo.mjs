import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEARCH_CENTERS,
  MEAN_EARTH_RADIUS_KM,
  OFFICIAL_CINEMA_COORDINATES,
  VERIFIED_VENUE_GEO,
  SOURCE_VENUE_COORDINATES,
  assessRadius,
  coordinatePair,
  coveredSourceCenters,
  geoLocation,
  haversineKm,
  lookupVenueGeo,
  searchCenterFallback,
} from '../lib/cinema/geo.ts';

const berlin = SEARCH_CENTERS.find(center => center.city === 'Berlin');
const mannheim = SEARCH_CENTERS.find(center => center.city === 'Mannheim');
const point = (latitude, longitude, precision = 'cinema') => ({
  latitude, longitude, precision, sourceUrl: 'https://example.test/location-fixture',
});
// Moving along a meridian gives an independently specified great-circle
// distance and avoids depending on implementation-specific bearing helpers.
const northOf = (center, distanceKm) => point(
  center.latitude + (distanceKm / MEAN_EARTH_RADIUS_KM) * (180 / Math.PI),
  center.longitude,
);

test('30 km is inclusive, but an outside distance is not rounded into the circle', () => {
  const boundary = assessRadius(northOf(berlin, 30), 30, [berlin]);
  assert.equal(boundary.status, 'inside');
  assert.deepEqual(boundary.matchedCenters, ['Berlin']);
  assert.ok(Math.abs(boundary.distanceKm - 30) < 1e-8);
  assert.equal(assessRadius(northOf(berlin, 29.999), 30, [berlin]).status, 'inside');
  const outside = assessRadius(northOf(berlin, 30.001), 30, [berlin]);
  assert.equal(outside.distanceKm.toFixed(1), '30.0');
  assert.equal(outside.status, 'outside');
  assert.deepEqual(outside.matchedCenters, []);
});

test('a neighbouring municipality can qualify without being one of the five city names', () => {
  // Synthetic venue fixture in Ludwigshafen, across the Rhine from Mannheim.
  // Its local city label is metadata; the cinema point decides the radius.
  const screening = {
    city: 'Ludwigshafen am Rhein',
    location: point(49.479, 8.442),
  };
  assert.equal(SEARCH_CENTERS.some(center => center.city === screening.city), false);
  const assessment = assessRadius(screening.location);
  assert.equal(assessment.status, 'inside');
  assert.ok(assessment.matchedCenters.includes('Mannheim'));
  assert.ok(assessment.distanceByCity.Mannheim < 3);
});

test('one assessment preserves every overlapping circle without duplicate centre labels', () => {
  const venue = OFFICIAL_CINEMA_COORDINATES['weinheim-modern'];
  const assessment = assessRadius(venue);
  assert.equal(Array.isArray(assessment), false);
  assert.equal(assessment.status, 'inside');
  assert.deepEqual(assessment.matchedCenters, ['Weinheim', 'Viernheim', 'Mannheim', 'Heidelberg']);
  assert.equal(new Set(assessment.matchedCenters).size, assessment.matchedCenters.length);
  assert.equal(Object.keys(assessment.distanceByCity).length, 5);
  assert.ok(assessment.distanceByCity.Berlin > 30);
});

test('a Berlin city label never admits a venue more than 30 km from Berlin centre', () => {
  const screening = { city: 'Berlin', location: northOf(berlin, 35) };
  const assessment = assessRadius(screening.location);
  assert.equal(screening.city, 'Berlin');
  assert.equal(assessment.status, 'outside');
  assert.deepEqual(assessment.matchedCenters, []);
  assert.ok(assessment.distanceByCity.Berlin > 30);
});

test('missing and municipality-only positions remain uncertain, including distant towns', () => {
  assert.equal(assessRadius().status, 'unverified');
  assert.equal(assessRadius(null).reason, 'missing-coordinates');
  const approximate = assessRadius(searchCenterFallback('Mannheim'));
  assert.equal(approximate.status, 'unverified');
  assert.equal(approximate.reason, 'municipality-only');
  assert.equal(approximate.locationPrecision, 'municipality');
  assert.ok(approximate.matchedCenters.includes('Mannheim'));
  const distantTown = assessRadius({ ...northOf(berlin, 200), precision: 'municipality' });
  assert.equal(distantTown.status, 'unverified');
  assert.deepEqual(distantTown.matchedCenters, []);
  assert.equal(assessRadius(point(mannheim.latitude, mannheim.longitude), 30, []).status, 'unverified');
});

test('coordinate parsing rejects missing, blank, boolean, nonfinite and out-of-range evidence', () => {
  for (const invalid of [null, undefined, '', '   ', false, true, NaN, Infinity, -Infinity, 'not-a-number']) {
    assert.equal(coordinatePair(invalid, 8), undefined);
    assert.equal(coordinatePair(49, invalid), undefined);
  }
  assert.equal(coordinatePair(90.1, 8), undefined);
  assert.equal(coordinatePair(49, -180.1), undefined);
  assert.deepEqual(coordinatePair('49.5', '8.5'), { latitude: 49.5, longitude: 8.5 });
  assert.deepEqual(coordinatePair(0, 0), { latitude: 0, longitude: 0 });
  assert.equal(geoLocation(null, 8, 'cinema', 'https://example.test'), undefined);
  assert.equal(assessRadius(point(NaN, 8)).reason, 'invalid-coordinates');
  assert.equal(assessRadius(point(49, 8, 'unknown')).status, 'unverified');
});

test('distance is symmetric and stable at identical and antipodal points', () => {
  assert.equal(haversineKm(berlin, berlin), 0);
  assert.ok(Math.abs(haversineKm(berlin, mannheim) - haversineKm(mannheim, berlin)) < 1e-9);
  const antipodal = haversineKm(point(0, 0), point(0, 180));
  assert.ok(Number.isFinite(antipodal));
  assert.ok(Math.abs(antipodal - Math.PI * MEAN_EARTH_RADIUS_KM) < 1e-8);
  assert.throws(() => haversineKm(point(Infinity, 0), berlin), RangeError);
  assert.throws(() => assessRadius(point(49, 8), -1), RangeError);
});

test('known venue corrections require both the locality and the cinema name', () => {
  assert.equal(lookupVenueGeo('Karlstorkino Heidelberg', 'Heidelberg (Neckar)').latitude, 49.3868694);
  assert.equal(lookupVenueGeo('Arsenal', 'Berlin').latitude, 52.5463041);
  assert.equal(lookupVenueGeo('Odeon', 'Mannheim').longitude, 8.462585);
  assert.equal(lookupVenueGeo('Odeon', 'Berlin'), undefined);
  assert.equal(lookupVenueGeo('Arsenal', 'Tübingen'), undefined);
  assert.equal(lookupVenueGeo('Unknown Cinema', 'Berlin'), undefined);
  assert.equal(lookupVenueGeo(null, 'Berlin'), undefined);
  assert.equal(lookupVenueGeo('Modernes Theater', 'Weinheim (Bergstraße)').latitude, 49.5494671);
});

test('cinema groups receive no misleading single point, and individual sources are valid', () => {
  for (const group of ['heidelberg-gloria', 'berlin-yorck', 'berlin-portal']) {
    assert.equal(OFFICIAL_CINEMA_COORDINATES[group], undefined);
  }
  assert.notEqual(lookupVenueGeo('Gloria', 'Heidelberg').longitude, lookupVenueGeo('Kamera', 'Heidelberg').longitude);
  assert.equal(VERIFIED_VENUE_GEO.length, 14);
  for (const venue of VERIFIED_VENUE_GEO) {
    assert.equal(venue.precision, 'cinema');
    assert.ok(coordinatePair(venue.latitude, venue.longitude));
    assert.ok(venue.sourceUrl.startsWith('https://www.openstreetmap.org/'));
    assert.equal(assessRadius(venue).status, 'inside');
  }
});

test('group source coverage is the union of known real venues without a group coordinate', () => {
  assert.equal(SOURCE_VENUE_COORDINATES['heidelberg-gloria'].length, 2);
  assert.deepEqual(coveredSourceCenters('heidelberg-gloria'), ['Weinheim', 'Viernheim', 'Mannheim', 'Heidelberg']);
  assert.equal(OFFICIAL_CINEMA_COORDINATES['heidelberg-gloria'], undefined);
  assert.deepEqual(coveredSourceCenters('viernheim-kinopolis-vorverkauf'), coveredSourceCenters('viernheim-kinopolis'));
  assert.deepEqual(coveredSourceCenters('unknown-group'), []);
});
