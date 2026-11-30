import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && /\/(lib\/cinema|app\/api\/screenings)\//.test(context.parentURL || '') && !/\.[a-z]+$/i.test(specifier)) {
    try { return nextResolve(`${specifier}.ts`, context); } catch {}
  }
  return nextResolve(specifier, context);
}});
const { GET } = await import('../app/api/screenings/route.ts');
const { getScreenings, isScreeningResponse, locateScreenings } = await import('../lib/cinema/service.ts');
const { cinemaSources } = await import('../lib/cinema/sources.ts');
const { assessRadius } = await import('../lib/cinema/geo.ts');

function environment(t, overrides = {}) {
  const previous = { fetch: globalThis.fetch, caches: globalThis.caches, warn: console.warn };
  const logs = [], requests = [], requestOptions = [];
  console.warn = (...args) => logs.push(args);
  globalThis.caches = overrides.cache ? { default: overrides.cache } : undefined;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push(url);
    requestOptions.push({url,method:(init.method||'GET').toUpperCase(),cache:init.cache});
    const intercepted = overrides.fetch?.(url, init);
    if (intercepted !== undefined) return intercepted;
    if (url === 'https://next-live.kinoheld.de/graphql') {
      return Response.json({ data: { showGroups: { data: [], paginatorInfo: { hasMorePages: false, currentPage: 1 } } } });
    }
    if (url === 'https://www.kinoprogramm.com/kinofilm/bohemian-rhapsody-346674') {
      return new Response('<h1>Bohemian Rhapsody</h1><section data-film-city-directory>Bohemian Rhapsody läuft in diesen Städten. Aktuell keine Vorstellungen.</section>');
    }
    if (url.includes('www.berlin.de/')) return new Response(`<h1>Kinoprogramm</h1><p>${'Weitere Filmprogramme. '.repeat(30)}</p>`);
    return new Response('Unavailable fixture', { status: 503 });
  };
  t.after(() => {
    globalThis.fetch = previous.fetch;
    globalThis.caches = previous.caches;
    console.warn = previous.warn;
  });
  return { requests, requestOptions, logs };
}

async function events(response) {
  return (await response.text()).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

test('NDJSON exposes genuine source activity before a blocked provider finishes, and counts every outcome', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const env = environment(t, { fetch(url, init) {
    if (url === 'https://next-live.kinoheld.de/graphql' && JSON.parse(init.body).query.includes('movieId:"10842"')) return held;
  }});
  const response = await GET(new Request('https://progress-fixture.example/api/screenings?stream=1&refresh=1'));
  assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  const initial = await reader.read();
  const first = decoder.decode(initial.value);
  const initialEvent = JSON.parse(first.trim());
  assert.equal(initialEvent.type, 'start');
  assert.ok(initialEvent.jobs.length > 2);
  assert.equal(initialEvent.completed, 0);
  // This read has succeeded while the real aggregator job is still waiting.
  release(Response.json({data:{showGroups:{data:[],paginatorInfo:{hasMorePages:false,currentPage:1}}}}));
  let body = first;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    body += decoder.decode(chunk.value, {stream:true});
  }
  const rows = body.trim().split('\n').map(line => JSON.parse(line));
  const starts = rows.filter(row => row.type === 'source' && row.phase === 'started');
  const completed = rows.filter(row => row.type === 'source' && row.phase === 'completed');
  assert.equal(starts.length, initialEvent.jobs.length); assert.equal(completed.length, initialEvent.jobs.length);
  assert.equal(new Set(completed.map(row => row.id)).size, initialEvent.jobs.length);
  for (const [index,row] of completed.entries()) {
    assert.equal(row.completed, index+1);
    assert.equal(row.succeeded+row.failed+row.partial, row.completed);
    assert.ok(rows.findIndex(item => item.type === 'source' && item.id === row.id && item.phase === 'started') < rows.indexOf(row));
    assert.ok(['checked','review','unavailable'].includes(row.status));
    assert.equal(typeof row.detail, 'string');
  }
  const last = completed.at(-1);
  assert.deepEqual([last.succeeded,last.partial,last.failed], ['checked','review','unavailable'].map(status=>completed.filter(row=>row.status===status).length));
  assert.ok(last.succeeded > 0 && last.failed > 0);
  assert.equal(rows.at(-1).type, 'result');
  assert.ok(rows.at(-1).result.sources.length > 0);
  assert.equal(isScreeningResponse(rows.at(-1).result), true);
  assert.ok(env.requests.includes('https://next-live.kinoheld.de/graphql'));

  const before = env.requests.length;
  const cached = await events(await GET(new Request('https://progress-fixture.example/api/screenings?stream=1')));
  assert.deepEqual(cached.map(row=>row.type), ['cached','result']);
  assert.equal(cached[0].result.cached, true);
  assert.equal(cached[0].checkedAt, rows.at(-1).result.checkedAt);
  assert.equal(env.requests.length, before, 'cache has no invented source starts or provider calls');
});

test('individual nearby cinema jobs share bounded request-local batches while preserving venue positions and coverage', {timeout:10_000}, async t => {
  const nearby = cinemaSources.filter(source=>source.id.startsWith('nearby-kinoheld-'));
  assert.ok(nearby.length > 16,'exercise multiple batches and both concurrent slots');
  const byId = new Map(nearby.map(source=>[source.providerCinemaId,source]));
  const batches = [], progress = [];
  let release, firstTwoStarted, active = 0, maximumActive = 0;
  const gate = new Promise(resolve=>{release=resolve;});
  const waiting = new Promise(resolve=>{firstTwoStarted=resolve;});
  t.after(()=>release());
  const now = Date.now(), future = new Date(now+86400000).toISOString();
  const env = environment(t,{fetch(url,init) {
    if (url !== 'https://next-live.kinoheld.de/graphql') return;
    const query=JSON.parse(init.body).query;
    const ids=[...query.matchAll(/\bc(\d+)\s*:\s*showGroups/g)].map(match=>match[1]);
    if (!ids.length) return;
    batches.push(ids); active++; maximumActive=Math.max(maximumActive,active);
    if (batches.length===2) firstTwoStarted();
    return (async()=>{
      try {
        await gate;
        const data=Object.fromEntries(ids.map(id=>{
          const source=byId.get(id), target=id===nearby[0].providerCinemaId, title=target?'Bohemian Rhapsody':'Another Film';
          assert.ok(source,'every requested alias belongs to a configured physical venue');
          return [`c${id}`,{paginatorInfo:{hasMorePages:false,currentPage:1},data:[{uuid:`group-${id}`,name:title,movie:{id:target?'10842':'123',title,productionYear:target?'2018':'2026'},cinema:{id,name:source.name},shows:{data:[{id:`show-${id}`,name:title,beginning:future,deeplink:null,flags:[],cinema:{id,street:'Teststraße 1'}}]}}]}];
        }));
        return Response.json({data});
      } finally {active--;}
    })();
  }});
  const pending=getScreenings(true,'https://nearby-batch-fixture.example',{onProgress:event=>progress.push(event)});
  await waiting;
  assert.equal(batches.length,2,'a third batch waits for a slot');
  assert.equal(active,2);
  assert.equal(progress.filter(event=>event.type==='source'&&event.id.startsWith('nearby-kinoheld-')&&event.phase==='completed').length,0);
  release();
  const result=await pending;
  assert.equal(batches.length,Math.ceil(nearby.length/8));
  assert.ok(batches.every(ids=>ids.length<=8));
  assert.equal(maximumActive,2);
  assert.equal(new Set(batches.flat()).size,nearby.length,'each physical cinema is requested once');
  for (const source of nearby) {
    const events=progress.filter(event=>event.type==='source'&&event.id===source.id);
    assert.deepEqual(events.map(event=>event.phase),['started','completed']);
    assert.equal(events[1].status,'checked');
    const row=result.sources.find(row=>row.id===source.id);
    assert.equal(row.status,'checked'); assert.equal(row.locality,source.locality);
    assert.deepEqual(row.coveredCenters,assessRadius({...source.coordinates,precision:'cinema',sourceUrl:source.url}).matchedCenters);
  }
  const directUrls=new Set(cinemaSources.filter(source=>!source.id.startsWith('nearby-kinoheld-')).map(source=>source.url));
  assert.ok(nearby.filter(source=>!directUrls.has(source.url)).every(source=>!env.requests.includes(source.url)),'batch sources are not redundantly fetched as individual HTML pages');
  const target=result.screenings.find(show=>show.id===`kinoheld-show-${nearby[0].providerCinemaId}`);
  assert.ok(target); assert.equal(target.city,nearby[0].locality); assert.equal(target.locationStatus,'inside');
  const withoutCoordinates={...target,coordinates:undefined,locationStatus:undefined,matchedCenters:undefined};
  const fallback=locateScreenings([withoutCoordinates],nearby[0].id);
  assert.equal(fallback.screenings.length,1); assert.deepEqual(fallback.screenings[0].coordinates,nearby[0].coordinates);
  const mismatch=locateScreenings([{...withoutCoordinates,city:'A different locality'}],nearby[0].id);
  assert.equal(mismatch.screenings.length,0); assert.equal(mismatch.unlocatedScreenings.length,1);
});

test('every immediate manual refresh fetches sources again and streams real progress; only automatic checks reuse the 15-minute cache', async t => {
  const env = environment(t), origin = 'https://manual-refresh-fixture.example';
  let now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const first = await events(await GET(new Request(`${origin}/api/screenings?stream=1&refresh=1`)));
  const firstCalls = env.requests.length, firstResult = first.at(-1).result;
  assert.equal(first[0].type,'start'); assert.equal(firstResult.cached,false);
  assert.ok(firstCalls > 0);
  now += 1;
  const second = await events(await GET(new Request(`${origin}/api/screenings?stream=1&refresh=1`)));
  const secondResult = second.at(-1).result, secondCheckedAt = now;
  assert.equal(second[0].type,'start'); assert.equal(second.at(-1).type,'result');
  assert.equal(second.some(event=>event.type==='cached'),false);
  assert.equal(secondResult.cached,false);
  assert.equal(secondResult.checkedAt,new Date(secondCheckedAt).toISOString());
  assert.notEqual(secondResult.checkedAt,firstResult.checkedAt);
  assert.ok(env.requests.length > firstCalls,'the second click makes new outbound requests');
  assert.equal(second.filter(event=>event.type==='source'&&event.phase==='completed').length,second[0].jobs.length);
  const manualGets = env.requestOptions.filter(request=>request.method==='GET');
  assert.ok(manualGets.length > 0);
  assert.ok(manualGets.every(request=>request.cache==='no-store'),'manual programme GETs bypass the HTTP cache too');

  const beforeAutomatic = env.requests.length;
  now = secondCheckedAt + 15*60000 - 1;
  const automatic = await events(await GET(new Request(`${origin}/api/screenings?stream=1`)));
  assert.deepEqual(automatic.map(event=>event.type),['cached','result']);
  assert.equal(automatic.at(-1).result.checkedAt,secondResult.checkedAt);
  assert.equal(env.requests.length,beforeAutomatic);
  now = secondCheckedAt + 15*60000;
  const expired = await events(await GET(new Request(`${origin}/api/screenings?stream=1`)));
  assert.equal(expired[0].type,'start'); assert.equal(expired.at(-1).result.cached,false);
  assert.ok(env.requests.length > beforeAutomatic,'automatic cache expires at 15 minutes');
});

test('cancelling a response stream aborts only its own provider work and the next request starts cleanly', async t => {
  let first = true, aborted = false;
  environment(t, { fetch(url, init) {
    if (url === 'https://next-live.kinoheld.de/graphql' && first) {
      first = false;
      return new Promise((resolve,reject) => {
        init.signal.addEventListener('abort', () => { aborted = true; reject(init.signal.reason); }, {once:true});
      });
    }
  }});
  const firstResponse = await GET(new Request('https://cancel-fixture.example/api/screenings?stream=1&refresh=1'));
  const reader = firstResponse.body.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(aborted, true);
  const second = await events(await GET(new Request('https://cancel-fixture.example/api/screenings?stream=1&refresh=1')));
  assert.equal(second[0].type, 'start');
  assert.equal(second.at(-1).type, 'result');
  assert.equal(second.at(-1).result.cached, false);
  assert.equal(second.filter(row=>row.type==='source'&&row.phase==='completed').length, second[0].jobs.length);
});

test('invalid edge data is discarded and a cache exception cannot poison later searches', async t => {
  let stored, fail = false;
  const env = environment(t, {cache:{
    async match() { if (fail) throw new Error('Cache unavailable'); return Response.json({screenings:'wrong',sources:null}); },
    async put(key,response) { stored = await response.json(); },
  }});
  const first = await getScreenings(false, 'https://bad-cache-fixture.example');
  const sourceCount = first.sources.length;
  assert.equal(isScreeningResponse(first), true);
  assert.equal(isScreeningResponse(stored), true);
  assert.ok(env.logs.some(row=>row.includes('InvalidCache')));
  first.sources.length = 0;
  const cached = await getScreenings(false, 'https://bad-cache-fixture.example');
  assert.equal(cached.cached, true);
  assert.equal(cached.sources.length, sourceCount, 'returned objects cannot mutate the serialised memory cache');
  fail = true;
  const other = await getScreenings(false, 'https://cache-error-fixture.example');
  assert.equal(isScreeningResponse(other), true);
  assert.equal(other.cached, false);
});

test('cache validation rejects broken arrays, impossible dates and unverified radius claims', async t => {
  environment(t);
  const valid = await getScreenings(false, 'https://validation-fixture.example');
  assert.equal(isScreeningResponse(valid), true);
  assert.equal(isScreeningResponse({...valid,sources:null}), false);
  assert.equal(isScreeningResponse({...valid,screenings:{}}), false);
  assert.equal(isScreeningResponse({...valid,checkedAt:'not-a-date'}), false);
  assert.equal(isScreeningResponse({...valid,checkedAt:new Date(Date.now()+86400000).toISOString()}), false);
  assert.equal(isScreeningResponse({...valid,screenings:[{id:'unverified',locationStatus:'inside'}]}), false);
});

test('the JSON endpoint stays compatible and applies the same radius city filter', async t => {
  environment(t);
  const response = await GET(new Request('https://json-fixture.example/api/screenings?city=Berlin'));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const result = await response.json();
  assert.equal(result.radiusKm, 30);
  assert.ok(result.sources.every(source=>source.city==='Berlin'||source.coveredCenters?.includes('Berlin')));
  assert.equal((await GET(new Request('https://json-fixture.example/api/screenings?radius=50'))).status, 400);
});
