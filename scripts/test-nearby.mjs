import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.includes('/lib/cinema/') && !/\.[a-z]+$/i.test(specifier)) {
    try { return nextResolve(`${specifier}.ts`, context); } catch {}
  }
  return nextResolve(specifier, context);
}});

const { NEARBY_SOURCES, inspectNearbyBatch } = await import('../lib/cinema/adapters/nearby.ts');
const { assessRadius } = await import('../lib/cinema/geo.ts');
const now = Date.parse('2026-11-30T12:00:00Z');
const source = NEARBY_SOURCES.find(item => item.providerCinemaId === '811');
const second = NEARBY_SOURCES.find(item => item.providerCinemaId === '450');

function programme(venue = source, {page = 1, more = false, target = false, year = target ? '2018' : '2026', movieId = target ? '10842' : '123', title = target ? 'Bohemian Rhapsody' : 'Another film'} = {}) {
  const cinema = {id:venue.providerCinemaId,name:venue.name,street:'A real cinema street'};
  return {
    paginatorInfo:{currentPage:page,hasMorePages:more},
    data:[{uuid:`group-${venue.providerCinemaId}-${page}`,name:title,movie:{id:movieId,title,productionYear:year},cinema,
      shows:{data:[{id:`show-${venue.providerCinemaId}-${page}`,name:title,beginning:'2026-12-05T20:00:00+01:00',deeplink:'https://tickets.example/one-specific-show',cinema,flags:[]}]}}],
  };
}
const response = (venue, value) => ({data:{[`c${venue.providerCinemaId}`]:value}});
const fetchPayload = payload => async () => JSON.stringify(payload);

test('catalogue contains 67 distinct programme-verified venues within the real 30km radius', () => {
  assert.equal(NEARBY_SOURCES.length,67);
  assert.equal(new Set(NEARBY_SOURCES.map(item => item.providerCinemaId)).size,67);
  for (const venue of NEARBY_SOURCES) {
    const area = assessRadius({...venue.coordinates,precision:'cinema',sourceUrl:venue.url});
    assert.equal(area.status,'inside',venue.name);
    assert.equal(venue.city,area.nearestCenter);
    assert.ok(venue.locality);
    assert.match(venue.id,/^nearby-kinoheld-\d+$/);
  }
  const ids = new Set(NEARBY_SOURCES.map(item => item.providerCinemaId));
  for (const included of ['1109','474','1221','321','699','122','753','526','3867','525','998','736']) assert.ok(ids.has(included));
  for (const excluded of ['355','247','1509','1510','1621','2933','295','434','670','387','390','388','368','348','640','597','211','839','1368']) assert.ok(!ids.has(excluded));
  assert.equal(NEARBY_SOURCES.find(item => item.providerCinemaId === '122').locality,'Königs Wusterhausen');
});

test('a complete dated programme without the target is a real successful negative check', async () => {
  const result = await inspectNearbyBatch([source],now,fetchPayload(response(source,programme())));
  assert.equal(result[source.id].complete,true);
  assert.equal(result[source.id].screenings.length,0);
  assert.match(result[source.id].detail,/1 zukünftige Vorstellungen/);
});

test('confirmed 2018 film keeps the actual town, fixed cinema point and exact booking link', async () => {
  const result = await inspectNearbyBatch([source],now,fetchPayload(response(source,programme(source,{target:true}))));
  const row = result[source.id].screenings[0];
  assert.equal(result[source.id].complete,true);
  assert.equal(row.city,'Speyer');
  assert.equal(row.cinema,source.name);
  assert.deepEqual(row.coordinates,source.coordinates);
  assert.equal(row.locationPrecision,'cinema');
  assert.equal(row.startsAt,'2026-12-05T19:00:00.000Z');
  assert.equal(row.url,'https://tickets.example/one-specific-show');
  assert.equal(row.sourceUrl,source.url);
  assert.equal(row.id,'kinoheld-show-811-1');
});

test('wrong production year and unrelated titles never become the requested film', async () => {
  for (const overrides of [{target:true,year:'2026'},{target:true,title:'Queen tribute: Bohemian Rhapsody live'}]) {
    const result = await inspectNearbyBatch([source],now,fetchPayload(response(source,programme(source,overrides))));
    assert.equal(result[source.id].screenings.length,0);
    assert.equal(result[source.id].complete,true);
  }
});

test('missing year is resolved only by the exact known film ID', async () => {
  const unknown = await inspectNearbyBatch([source],now,fetchPayload(response(source,programme(source,{target:true,year:null,movieId:'unknown'}))));
  assert.equal(unknown[source.id].complete,false);
  assert.equal(unknown[source.id].screenings.length,0);
  const known = await inspectNearbyBatch([source],now,fetchPayload(response(source,programme(source,{target:true,year:null,movieId:'10842'}))));
  assert.equal(known[source.id].complete,true);
  assert.equal(known[source.id].screenings.length,1);
});

test('empty and wholly expired programmes stay incomplete, regardless of inventory membership', async () => {
  const expired = programme();
  expired.data[0].shows.data[0].beginning = '2026-11-01T20:00:00+01:00';
  for (const value of [{paginatorInfo:{currentPage:1,hasMorePages:false},data:[]},expired]) {
    const result = await inspectNearbyBatch([source],now,fetchPayload(response(source,value)));
    assert.equal(result[source.id].complete,false);
    assert.equal(result[source.id].screenings.length,0);
  }
});

test('invalid calendar dates, a different cinema ID and mismatched target show title remain incomplete', async () => {
  for (const mutate of [
    p => {p.data[0].shows.data[0].beginning = '2026-02-30T20:00:00+01:00';},
    p => {p.data[0].shows.data[0].beginning = '2026-12-05';},
    p => {p.data[0].cinema.id = '999';},
    p => {p.data[0].shows.data[0].cinema = {id:'999'};},
    p => {p.data[0].shows.data[0].name = 'Another film';},
  ]) {
    const value = programme(source,{target:true}); mutate(value);
    const result = await inspectNearbyBatch([source],now,fetchPayload(response(source,value)));
    assert.equal(result[source.id].complete,false);
    assert.equal(result[source.id].screenings.length,0);
  }
});

test('unsafe booking URLs fall back to the real source page without executing or inventing a link', async () => {
  const value = programme(source,{target:true});
  value.data[0].shows.data[0].deeplink = 'javascript:alert(1)';
  const result = await inspectNearbyBatch([source],now,fetchPayload(response(source,value)));
  assert.equal(result[source.id].screenings[0].url,source.url);
});

test('up to eight cinemas share one call but their programme identities remain separate', async () => {
  const venues = NEARBY_SOURCES.slice(0,8); let calls = 0;
  const result = await inspectNearbyBatch(venues,now,async (url,init) => {
    calls++;
    assert.equal(url,'https://next-live.kinoheld.de/graphql');
    const query = JSON.parse(init.body).query;
    assert.equal((query.match(/:showGroups\(/g)||[]).length,8);
    assert.match(query,/excludeExpired:true/);
    assert.ok(!query.includes('movieId:'));
    return JSON.stringify({data:Object.fromEntries(venues.map(venue => [`c${venue.providerCinemaId}`,programme(venue)]))});
  });
  assert.equal(calls,1);
  assert.equal(Object.keys(result).length,8);
  assert.ok(Object.values(result).every(item => item.complete));
  await assert.rejects(() => inspectNearbyBatch(NEARBY_SOURCES.slice(0,9),now,async () => {throw Error('must not fetch');}),RangeError);
});

test('a missing or failed alias cannot turn its neighbours into failed or falsely successful checks', async () => {
  const value = {data:{[`c${source.providerCinemaId}`]:programme(),[`c${second.providerCinemaId}`]:null},errors:[{message:'no data',path:[`c${second.providerCinemaId}`]}]};
  const result = await inspectNearbyBatch([source,second],now,fetchPayload(value));
  assert.equal(result[source.id].complete,true);
  assert.equal(result[second.id].complete,false);
});

test('pagination requests only unfinished venues and keeps the first page confirmed screening', async () => {
  const calls = [];
  const result = await inspectNearbyBatch([source,second],now,async (url,init) => {
    const query = JSON.parse(init.body).query; calls.push(query);
    if (calls.length === 1) return JSON.stringify({data:{[`c${source.providerCinemaId}`]:programme(source,{more:true,target:true}),[`c${second.providerCinemaId}`]:programme(second)}});
    assert.ok(!query.includes(`c${second.providerCinemaId}:`));
    assert.match(query,/page:2/);
    return JSON.stringify(response(source,programme(source,{page:2})));
  });
  assert.equal(calls.length,2);
  assert.equal(result[source.id].complete,true);
  assert.equal(result[source.id].screenings.length,1);
  assert.equal(result[second.id].complete,true);
});

test('three-page ceiling and repeated pages stay incomplete while preserving confirmed hits', async () => {
  let calls = 0;
  const capped = await inspectNearbyBatch([source],now,async () => {
    calls++;
    return JSON.stringify(response(source,programme(source,{page:calls,more:true,target:calls===1})));
  });
  assert.equal(calls,3);
  assert.equal(capped[source.id].complete,false);
  assert.equal(capped[source.id].screenings.length,1);
  let repeatedCalls = 0;
  const repeated = await inspectNearbyBatch([source],now,async () => {
    repeatedCalls++;
    const value = programme(source,{more:repeatedCalls===1,target:true});
    value.paginatorInfo.currentPage = repeatedCalls;
    return JSON.stringify(response(source,value));
  });
  assert.equal(repeated[source.id].complete,false);
  assert.equal(repeated[source.id].screenings.length,1);
});

test('later transport failure retains confirmed matches; first-call failure propagates for unavailable status', async () => {
  let calls = 0;
  const result = await inspectNearbyBatch([source],now,async () => {
    if (++calls === 1) return JSON.stringify(response(source,programme(source,{more:true,target:true})));
    throw new Error('network interrupted');
  });
  assert.equal(result[source.id].complete,false);
  assert.equal(result[source.id].screenings.length,1);
  await assert.rejects(() => inspectNearbyBatch([source],now,async () => {throw Error('network interrupted');}),/network interrupted/);
  const fresh = await inspectNearbyBatch([source],now,fetchPayload(response(source,programme())));
  assert.equal(fresh[source.id].complete,true);
});

test('invalid or out-of-radius source metadata cannot produce a programme query or inside-radius screening', async () => {
  for (const venue of [{...source,providerCinemaId:'811\") malicious'}, {...source,coordinates:{latitude:null,longitude:null}}, {...source,coordinates:{latitude:0,longitude:0}}, {...source,locality:''}]) {
    const result = await inspectNearbyBatch([venue],now,async () => {throw Error('must not fetch');});
    assert.equal(result[venue.id].complete,false);
    assert.equal(result[venue.id].screenings.length,0);
  }
});
