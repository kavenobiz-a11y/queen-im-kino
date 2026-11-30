import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.includes('/lib/cinema/') && !/\.[a-z]+$/i.test(specifier)) {
    try { return nextResolve(`${specifier}.ts`, context); } catch {}
  }
  return nextResolve(specifier, context);
}});

const { CINESTAR_SOURCES, CINESTAR_COORDINATES, cineStarDate, inspectCineStarProgramme, inspectCineStar } = await import('../lib/cinema/adapters/cinestar.ts');
const { assessRadius } = await import('../lib/cinema/geo.ts');
const source = CINESTAR_SOURCES.find(item => item.id === 'berlin-cinestar-cubix');
const now = Date.parse('2026-11-30T12:00:00Z');
const facts = new Map([[15714, {id:15714,title:'Bohemian Rhapsody',productionYear:'2018'}]]);
const show = {id:4105604,name:'Bohemian Rhapsody (OV)',cinema:3,datetime:'2026-12-05 20:00 CET',systemId:'262562',system:'vista',show:230133,attributes:['LANG_EN','AUDIO_OV']};
const row = {_type:'movie',id:230133,cinema:3,title:'Bohemian Rhapsody',movie:15714,showtimes:[show],detailLink:'/kino-berlin-cubix-am-alexanderplatz/film/bohemian-rhapsody'};

test('CineStar converts explicit winter and summer offsets and rejects impossible local times', () => {
  assert.equal(cineStarDate('2026-12-05 20:00 CET'),'2026-12-05T19:00:00.000Z');
  assert.equal(cineStarDate('2027-06-05 20:00 CEST'),'2027-06-05T18:00:00.000Z');
  for (const invalid of ['2026-12-05 20:00 CEST','2027-06-05 20:00 CET','2027-03-28 02:30 CET','2027-02-31 20:00 CET','2026-12-05 24:00 CET','2026-12-05','2026-12-05 20:00 UTC',null]) {
    assert.equal(cineStarDate(invalid),undefined,String(invalid));
  }
  // Both published offsets are meaningful during the autumn repeated hour.
  assert.notEqual(cineStarDate('2027-10-31 02:30 CET'),cineStarDate('2027-10-31 02:30 CEST'));
});

test('a same-film dated session has the correct venue, 2018 identity, booking link and coordinates', () => {
  const result = inspectCineStarProgramme([row],source,now,facts);
  assert.equal(result.complete,true);
  assert.equal(result.screenings.length,1);
  const screening = result.screenings[0];
  assert.equal(screening.startsAt,'2026-12-05T19:00:00.000Z');
  assert.equal(screening.url,'https://webticketing3.cinestar.de/?cinemaId=46776&movieSessionId=262562');
  assert.equal(screening.city,'Berlin');
  assert.equal(screening.language,'Englisch · Originalfassung');
  assert.equal(screening.locationPrecision,'cinema');
  assert.deepEqual(screening.coordinates,{latitude:52.52,longitude:13.412});
});

test('empty arrays, release dates and undated announcements do not prove a checked programme or become screenings', () => {
  for (const payload of [[],{},[false],[{...row,showtimes:[],date:'2026-12-05 20:00 CET',startDate:'2026-12-05 00:00 CET'}]]) {
    const result = inspectCineStarProgramme(payload,source,now,facts);
    assert.equal(result.complete,false);
    assert.equal(result.screenings.length,0);
  }
  const anotherFilm = {...row,title:'Another film',movie:99,showtimes:[{...show,name:'Another film'}]};
  const result = inspectCineStarProgramme([anotherFilm],source,now);
  assert.equal(result.complete,true);
  assert.equal(result.screenings.length,0);
});

test('missing year, wrong film metadata, another cinema or mismatched parent session never create a match', () => {
  for (const metadata of [new Map(),new Map([[15714,{id:15714,title:'Bohemian Rhapsody',productionYear:'2026'}]]),new Map([[15714,{id:99,title:'Bohemian Rhapsody',productionYear:'2018'}]]),new Map([[15714,{id:15714,title:'Bohemian Rhapsody'}]])]) {
    const result = inspectCineStarProgramme([row],source,now,metadata);
    assert.equal(result.complete,false);
    assert.equal(result.screenings.length,0);
  }
  for (const invalidRow of [{...row,cinema:5},{...row,showtimes:[{...show,cinema:5}]},{...row,showtimes:[{...show,show:7}]},{...row,showtimes:[{...show,name:'A Queen tribute concert'}]}]) {
    const result = inspectCineStarProgramme([invalidRow],source,now,facts);
    assert.equal(result.complete,false);
    assert.equal(result.screenings.length,0);
  }
});

test('event variants use only their actual nested same-film sessions and retain partial valid results', () => {
  const event = {...row,_type:'event',title:'CineSpecial: Bohemian Rhapsody',showtimes:[{...show,name:'Bohemian Rhapsody (OV) - 05.12.2026 | 20:00 Uhr'},{...show,id:4105605,name:'Another film'}]};
  const result = inspectCineStarProgramme([event],source,now,facts);
  assert.equal(result.complete,false);
  assert.equal(result.screenings.length,1);
  const expired = {...row,showtimes:[{...show,datetime:'2026-11-29 20:00 CET'}]};
  assert.equal(inspectCineStarProgramme([expired],source,now,facts).screenings.length,0);
});

test('unsafe publisher URLs or booking identifiers fall back to the official cinema programme', () => {
  const unsafe = {...row,detailLink:'https://cinestar.de.evil.test/booking',showtimes:[{...show,systemId:'javascript:alert(1)'}]};
  const result = inspectCineStarProgramme([unsafe],source,now,facts);
  assert.equal(result.screenings[0].url,source.url);
});

test('CineStar fetches only the known public cinema endpoint and the linked target movie metadata', async () => {
  const calls = [];
  const result = await inspectCineStar(source,now,async url => {
    calls.push(url);
    if (url === 'https://www.cinestar.de/api/cinema/3/show/') return JSON.stringify([row]);
    if (url === 'https://www.cinestar.de/api/movie/15714/') return JSON.stringify(facts.get(15714));
    throw new Error('Unexpected public endpoint');
  });
  assert.equal(result.complete,true);
  assert.deepEqual(calls,['https://www.cinestar.de/api/cinema/3/show/','https://www.cinestar.de/api/movie/15714/']);
  assert.equal(await inspectCineStar({...source,id:'unrelated-source'},now,async () => {throw new Error('must not fetch');}),null);
});

test('all five active cinemas lie inside the circle and Wildau keeps its actual town', () => {
  assert.equal(CINESTAR_SOURCES.length,5);
  for (const source of CINESTAR_SOURCES) assert.equal(assessRadius(CINESTAR_COORDINATES[source.id]).status,'inside');
  const wildau = CINESTAR_SOURCES.find(item => item.id === 'berlin-cinestar-wildau');
  const result = inspectCineStarProgramme([{...row,cinema:52,showtimes:[{...show,cinema:52}]}],wildau,now,facts);
  assert.equal(result.screenings[0].city,'Wildau');
  assert.ok(result.screenings[0].url.includes('cinemaId=38776'));
  const assessed = assessRadius(CINESTAR_COORDINATES[wildau.id]);
  assert.ok(assessed.distanceKm > 26 && assessed.distanceKm < 28);
});
