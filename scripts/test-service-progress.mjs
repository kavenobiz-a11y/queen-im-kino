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
const { getScreenings, isScreeningResponse } = await import('../lib/cinema/service.ts');

function environment(t, overrides = {}) {
  const previous = { fetch: globalThis.fetch, caches: globalThis.caches, warn: console.warn };
  const logs = [], requests = [];
  console.warn = (...args) => logs.push(args);
  globalThis.caches = overrides.cache ? { default: overrides.cache } : undefined;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push(url);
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
  return { requests, logs };
}

async function events(response) {
  return (await response.text()).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

test('NDJSON exposes genuine source activity before a blocked provider finishes, and counts every outcome', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const env = environment(t, { fetch(url) {
    if (url === 'https://next-live.kinoheld.de/graphql') return held;
  }});
  const response = await GET(new Request('https://progress-fixture.example/api/screenings?stream=1&refresh=1'));
  assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  const initial = await reader.read();
  const first = decoder.decode(initial.value);
  assert.equal(JSON.parse(first.trim()).type, 'start');
  assert.equal(JSON.parse(first.trim()).jobs.length, 18);
  assert.equal(JSON.parse(first.trim()).completed, 0);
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
  assert.equal(starts.length, 18); assert.equal(completed.length, 18);
  assert.equal(new Set(completed.map(row => row.id)).size, 18);
  for (const [index,row] of completed.entries()) {
    assert.equal(row.completed, index+1);
    assert.equal(row.succeeded+row.failed+row.partial, row.completed);
    assert.ok(rows.findIndex(item => item.type === 'source' && item.id === row.id && item.phase === 'started') < rows.indexOf(row));
    assert.ok(['checked','review','unavailable'].includes(row.status));
    assert.equal(typeof row.detail, 'string');
  }
  const last = completed.at(-1);
  assert.deepEqual([last.succeeded,last.partial,last.failed], [2,1,15]);
  assert.equal(rows.at(-1).type, 'result');
  assert.equal(rows.at(-1).result.sources.length, 26);
  assert.equal(isScreeningResponse(rows.at(-1).result), true);
  assert.ok(env.requests.length >= 18);

  const before = env.requests.length;
  const cached = await events(await GET(new Request('https://progress-fixture.example/api/screenings?stream=1&refresh=1')));
  assert.deepEqual(cached.map(row=>row.type), ['cached','result']);
  assert.equal(cached[0].result.cached, true);
  assert.equal(cached[0].checkedAt, rows.at(-1).result.checkedAt);
  assert.equal(env.requests.length, before, 'cache has no invented source starts or provider calls');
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
  assert.equal(second.filter(row=>row.type==='source'&&row.phase==='completed').length, 18);
});

test('invalid edge data is discarded and a cache exception cannot poison later searches', async t => {
  let stored, fail = false;
  const env = environment(t, {cache:{
    async match() { if (fail) throw new Error('Cache unavailable'); return Response.json({screenings:'wrong',sources:null}); },
    async put(key,response) { stored = await response.json(); },
  }});
  const first = await getScreenings(false, 'https://bad-cache-fixture.example');
  assert.equal(isScreeningResponse(first), true);
  assert.equal(isScreeningResponse(stored), true);
  assert.ok(env.logs.some(row=>row.includes('InvalidCache')));
  first.sources.length = 0;
  const cached = await getScreenings(false, 'https://bad-cache-fixture.example');
  assert.equal(cached.cached, true);
  assert.equal(cached.sources.length, 26, 'returned objects cannot mutate the serialised memory cache');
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
