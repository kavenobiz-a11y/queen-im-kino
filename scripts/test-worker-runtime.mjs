import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare, Log, LogLevel } from 'miniflare';

// Real workerd regression, not a Node imitation of request ownership.
// Docs: https://developers.cloudflare.com/workers/observability/errors/#cannot-perform-io-on-behalf-of-a-different-request
// https://developers.cloudflare.com/workers/configuration/compatibility-flags/#handle-cross-request-promise-resolution-correctly
// No external cinema request leaves this test process.
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const source = await readFile(new URL('../lib/cinema/service.ts', import.meta.url), 'utf8');
const cachePath = source.match(/\/__screening-cache\/queen-[a-z0-9-]+/)?.[0];
assert.ok(cachePath, 'Find the actual service cache key so corruption tests cannot accidentally seed an unused version');
const bundled = await build({
  absWorkingDir:projectRoot, entryPoints:['scripts/fixtures/cinema-runtime-worker.mjs'],
  bundle:true, write:false, format:'esm', platform:'neutral', target:'es2022', logLevel:'silent',
});
const workerScript = bundled.outputFiles[0].text;
const origin = 'https://cinema-runtime.test';
const noShows = {data:{showGroups:{paginatorInfo:{hasMorePages:false,currentPage:1},data:[]}}};
const emptyDirectory = '<h1>Bohemian Rhapsody</h1><section data-film-city-directory><h2>Bohemian Rhapsody läuft in diesen Städten</h2><p>Aktuell keine Vorstellungen</p></section><section data-film-pane="map"></section>';

function deferred() {
  let resolve;
  const promise = new Promise(done => {resolve=done;});
  return {promise,resolve};
}

function harness({holdFirstPrimary=false}={}) {
  const firstStarted=deferred(), releaseFirst=deferred();
  const state={primaryCalls:0,totalCalls:0};
  const mf = new Miniflare({
    modules:true, compatibilityDate:'2026-05-15', compatibilityFlags:['nodejs_compat'],
    script:workerScript, log:new Log(LogLevel.ERROR),
    outboundService:async request => {
      state.totalCalls++;
      const url = new URL(request.url);
      if (url.hostname === 'next-live.kinoheld.de' && request.method === 'POST') {
        const payload = JSON.parse(await request.text());
        if (payload.query.includes('movieId:"10842"')) {
          state.primaryCalls++;
          if (state.primaryCalls === 1) {
            firstStarted.resolve();
            if (holdFirstPrimary) await releaseFirst.promise;
          }
          return Response.json(noShows);
        }
      }
      if (url.hostname === 'www.kinoprogramm.com' && url.pathname === '/kinofilm/bohemian-rhapsody-346674') {
        return new Response(emptyDirectory, {headers:{'Content-Type':'text/html'}});
      }
      // Explicit failures exercise partial-coverage handling without mocking
      // the parsers or service and without pretending every cinema was checked.
      return new Response('Controlled fixture: provider unavailable', {status:503});
    },
  });
  return {mf,state,firstStarted,releaseFirst};
}

async function finish(h) {
  h.releaseFirst.resolve();
  await h.mf.dispose();
}

async function within(promise, milliseconds, label) {
  let timer;
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label)),milliseconds);})]);
  } finally {clearTimeout(timer);}
}

function assertUsable(payload) {
  assert.equal(Array.isArray(payload.screenings),true);
  assert.equal(Array.isArray(payload.sources),true);
  assert.ok(payload.sources.length >= 10);
  assert.ok(payload.sources.some(item=>item.id.startsWith('kinoheld-') && item.status === 'checked'));
  assert.ok(payload.sources.some(item=>item.status === 'unavailable'), 'Provider failures stay visible');
  assert.equal(payload.radiusKm,30);
}

test('workerd: canceling the first client cannot make a later request depend on its unfinished fetch', {timeout:20_000}, async () => {
  const h=harness({holdFirstPrimary:true});
  const controller=new AbortController();
  let first;
  try {
    first=h.mf.dispatchFetch(`${origin}/service?refresh=1`,{signal:controller.signal})
      .then(async response=>({status:response.status,body:await response.text()}),error=>({error}));
    await within(h.firstStarted.promise,8_000,'First provider request never began');
    controller.abort();
    const canceled=await within(first,2_000,'The disconnected client did not settle');
    assert.ok(canceled.error, 'First client really aborted while its provider remained held');
    // Do not release the first provider until finally. The second request must
    // make its own refresh and complete, even if a local runtime leaves the
    // disconnected owner's upstream work alive temporarily.
    const next=await within(h.mf.dispatchFetch(`${origin}/service?refresh=1`),4_000,'Second request reused the canceled owner’s pending work');
    assert.equal(next.status,200,await next.clone().text());
    assertUsable(await next.json());
    assert.ok(h.state.primaryCalls >= 2,'The next request owns an independent provider operation');
    assert.ok(Number(next.headers.get('X-Fixture-Invocation')) >= 2);
    const count=h.state.primaryCalls;
    const later=await h.mf.dispatchFetch(`${origin}/service`);
    assert.equal(later.status,200);
    const cached=await later.json();
    assertUsable(cached);
    assert.equal(cached.cached,true);
    assert.equal(h.state.primaryCalls,count,'Only completed plain data is reused');
  } finally {
    controller.abort();
    await finish(h);
    await first;
  }
});

test('workerd: two consecutive manual streamed refreshes each fetch providers, while an automatic request reuses completed data', {timeout:20_000}, async () => {
  const h=harness();
  try {
    const read=async query=>{
      const response=await h.mf.dispatchFetch(`${origin}/api/screenings?stream=1${query}`);
      assert.equal(response.status,200);
      return (await response.text()).trim().split('\n').map(line=>JSON.parse(line));
    };
    const first=await read('&refresh=1'), firstCalls=h.state.totalCalls;
    assert.equal(first[0].type,'start'); assert.equal(first.at(-1).result.cached,false);
    const second=await read('&refresh=1'), secondCalls=h.state.totalCalls;
    assert.equal(second[0].type,'start');
    assert.equal(second.some(event=>event.type==='cached'),false);
    assert.equal(second.at(-1).type,'result');
    assert.equal(second.at(-1).result.cached,false);
    assert.ok(Date.parse(second.at(-1).result.checkedAt)>Date.parse(first.at(-1).result.checkedAt));
    assert.ok(secondCalls>firstCalls,'a second click starts new outbound provider operations');
    assert.equal(second.filter(event=>event.type==='source'&&event.phase==='completed').length,second[0].jobs.length);
    assert.ok(second.at(-1).result.sources.some(source=>source.id.startsWith('kinoprogramm-')&&source.status==='checked'),'workerd accepts and executes the no-store GET requests');
    const automatic=await read('');
    assert.deepEqual(automatic.map(event=>event.type),['cached','result']);
    assert.equal(automatic.at(-1).result.checkedAt,second.at(-1).result.checkedAt);
    assert.equal(h.state.totalCalls,secondCalls);
  } finally {await finish(h);}
});

test('workerd: two overlapping requests can complete independently before the older provider resolves', {timeout:20_000}, async () => {
  const h=harness({holdFirstPrimary:true});
  const controller=new AbortController();
  const first=h.mf.dispatchFetch(`${origin}/service?refresh=1`,{signal:controller.signal}).then(response=>response.text(),()=>undefined);
  try {
    await within(h.firstStarted.promise,8_000,'First provider request never began');
    const second=await within(h.mf.dispatchFetch(`${origin}/service?refresh=1`),4_000,'Concurrent request waited on another invocation’s I/O');
    assert.equal(second.status,200,await second.clone().text());
    assertUsable(await second.json());
    assert.ok(h.state.primaryCalls >= 2);
  } finally {
    controller.abort();
    await finish(h);
    await first;
  }
});

test('workerd: malformed cached JSON is rejected and cannot poison later requests in one isolate', {timeout:20_000}, async () => {
  const h=harness();
  try {
    const seeded=await h.mf.dispatchFetch(`${origin}/fixture/seed-cache`,{
      method:'POST',headers:{'X-Fixture-Cache-Path':cachePath},
      body:JSON.stringify({checkedAt:new Date().toISOString(),screenings:[],sources:null,cached:false,coverageNote:'Invalid test cache',radiusKm:30}),
    });
    assert.equal(seeded.status,200);
    const response=await h.mf.dispatchFetch(`${origin}/service?refresh=1`);
    assert.equal(response.status,200,await response.clone().text());
    assertUsable(await response.json());
    assert.ok(h.state.primaryCalls > 0,'Malformed cache triggered a real fixture refresh');
    const repeat=await h.mf.dispatchFetch(`${origin}/service?refresh=1`);
    assert.equal(repeat.status,200,await repeat.clone().text());
    assertUsable(await repeat.json());
    assert.equal(repeat.headers.get('X-Fixture-Invocation'),'3');
  } finally {await finish(h);}
});

test('workerd: live NDJSON starts before providers finish and canceling its stream leaves the next search healthy', {timeout:20_000}, async () => {
  const h=harness({holdFirstPrimary:true});
  let reader;
  try {
    const response=await within(h.mf.dispatchFetch(`${origin}/api/screenings?refresh=1&stream=1`),8_000,'Streaming headers waited for the held provider');
    assert.equal(response.status,200);
    assert.match(response.headers.get('Content-Type'),/application\/x-ndjson/);
    reader=response.body.getReader();
    const initial=await within(reader.read(),2_000,'Initial real progress was not streamed');
    assert.equal(initial.done,false);
    const text=new TextDecoder().decode(initial.value);
    assert.ok(text.split('\n').filter(Boolean).map(line=>JSON.parse(line)).some(event=>event.type === 'start'));
    await within(h.firstStarted.promise,2_000,'Streaming search never started its provider');
    await within(reader.cancel(),2_000,'Consumer could not cancel its search stream');
    reader=undefined;
    const next=await h.mf.dispatchFetch(`${origin}/api/screenings?refresh=1&stream=1`);
    assert.equal(next.status,200);
    const body=await within(next.text(),4_000,'New streamed search reused canceled provider work');
    const events=body.trim().split('\n').map(line=>JSON.parse(line));
    assert.ok(events.some(event=>event.type === 'source' && event.phase === 'started'));
    assert.ok(events.some(event=>event.type === 'source' && event.phase === 'completed'));
    assert.equal(events.some(event=>event.type === 'error'),false);
    const results=events.filter(event=>event.type === 'result');
    assert.equal(results.length,1);
    assertUsable(results[0].result);
    assert.ok(h.state.primaryCalls >= 2);
  } finally {
    await reader?.cancel();
    await finish(h);
  }
});
