import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && /\/(lib\/cinema|app\/api\/screenings)\//.test(context.parentURL || '') && !/\.[a-z]+$/i.test(specifier)) {
    try { return nextResolve(`${specifier}.ts`, context); } catch {}
  }
  return nextResolve(specifier, context);
}});
const { GET, OPTIONS } = await import('../app/api/screenings/route.ts');
const pagesOrigin = 'https://kavenobiz-a11y.github.io';

function fixtures(t) {
  const previous = { fetch: globalThis.fetch, caches: globalThis.caches, warn: console.warn };
  let calls = 0;
  globalThis.caches = undefined;
  console.warn = () => {};
  globalThis.fetch = async input => {
    calls++;
    if (String(input) === 'https://next-live.kinoheld.de/graphql')
      return Response.json({data:{showGroups:{data:[],paginatorInfo:{hasMorePages:false,currentPage:1}}}});
    if (String(input) === 'https://www.kinoprogramm.com/kinofilm/bohemian-rhapsody-346674')
      return new Response('<h1>Bohemian Rhapsody</h1><section data-film-city-directory>Bohemian Rhapsody läuft in diesen Städten. Aktuell keine Vorstellungen.</section>');
    return new Response('Controlled provider failure', {status:503});
  };
  t.after(() => { globalThis.fetch=previous.fetch; globalThis.caches=previous.caches; console.warn=previous.warn; });
  return { calls:()=>calls };
}
function assertCors(response, allowed = true) {
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), allowed ? pagesOrigin : null);
  assert.equal(response.headers.get('Access-Control-Allow-Credentials'), null);
  assert.match(response.headers.get('Vary') || '', /\bOrigin\b/);
  assert.match(response.headers.get('Cache-Control') || '', /no-store/);
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
}

test('Pages preflight permits GET and Accept, without credentials or arbitrary headers', () => {
  const request = (extra={}) => new Request('https://preflight-fixture.example/api/screenings', {method:'OPTIONS',headers:{Origin:pagesOrigin,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'accept',...extra}});
  const good = OPTIONS(request());
  assert.equal(good.status,204); assertCors(good);
  assert.equal(good.headers.get('Access-Control-Allow-Methods'),'GET, OPTIONS');
  assert.equal(good.headers.get('Access-Control-Allow-Headers'),'Accept');
  assert.equal(OPTIONS(request({'Access-Control-Request-Method':'POST'})).status,405);
  const credentials = OPTIONS(request({'Access-Control-Request-Headers':'authorization'}));
  assert.equal(credentials.status,400); assertCors(credentials);
});

test('other browser origins are rejected before a provider request, including lookalike and null origins', async t => {
  const environment = fixtures(t);
  for (const origin of ['https://example.org','https://kavenobiz-a11y.github.io.evil.test','http://kavenobiz-a11y.github.io','https://kaikmedia-create.github.io','null']) {
    const get = await GET(new Request('https://rejected-cors-fixture.example/api/screenings?stream=1', {headers:{Origin:origin}}));
    assert.equal(get.status,403); assertCors(get,false);
    const preflight = OPTIONS(new Request('https://rejected-cors-fixture.example/api/screenings', {method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'GET'}}));
    assert.equal(preflight.status,403); assertCors(preflight,false);
  }
  assert.equal(environment.calls(),0);
});

test('allowed JSON and cached JSON retain CORS, while same-origin and no-Origin access keep working', async t => {
  const environment = fixtures(t), url = 'https://json-cors-fixture.example/api/screenings';
  const first = await GET(new Request(url,{headers:{Origin:pagesOrigin}}));
  assert.equal(first.status,200); assertCors(first);
  assert.equal((await first.json()).cached,false);
  const calls = environment.calls();
  const cached = await GET(new Request(url,{headers:{Origin:pagesOrigin}}));
  assertCors(cached); assert.equal((await cached.json()).cached,true);
  assert.equal(environment.calls(),calls);
  for (const headers of [{},{Origin:new URL(url).origin}]) {
    const local = await GET(new Request(url,{headers}));
    assert.equal(local.status,200); assertCors(local,false);
  }
});

test('validation and runtime error responses expose errors to the allowed Pages origin', async t => {
  const environment = fixtures(t);
  for (const query of ['city=Paris','radius=50']) {
    const response = await GET(new Request(`https://error-cors-fixture.example/api/screenings?${query}`,{headers:{Origin:pagesOrigin}}));
    assert.equal(response.status,400); assertCors(response);
    assert.equal(typeof (await response.json()).error,'string');
  }
  const controller = new AbortController(); controller.abort();
  const unavailable = await GET(new Request('https://error-cors-fixture.example/api/screenings',{headers:{Origin:pagesOrigin},signal:controller.signal}));
  assert.equal(unavailable.status,503); assertCors(unavailable);
  assert.equal(typeof (await unavailable.json()).error,'string');
  assert.equal(environment.calls(),0);
});
