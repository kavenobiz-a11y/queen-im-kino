import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare, Log, LogLevel } from 'miniflare';

const pagesOrigin = 'https://kavenobiz-a11y.github.io';
const api = 'https://cors-runtime.test/api/screenings';
const bundle = await build({absWorkingDir:fileURLToPath(new URL('../',import.meta.url)),entryPoints:['scripts/fixtures/cors-runtime-worker.mjs'],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022',logLevel:'silent'});
function deferred() { let resolve; const promise = new Promise(done=>{resolve=done;}); return {promise,resolve}; }
function harness(holdFirst=false) {
  const started=deferred(), release=deferred(), state={calls:0,primaryCalls:0};
  const mf = new Miniflare({modules:true,compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],script:bundle.outputFiles[0].text,log:new Log(LogLevel.ERROR),outboundService:async request=>{
    state.calls++;
    const url = new URL(request.url);
    if(url.hostname==='next-live.kinoheld.de') {
      state.primaryCalls++;
      if(state.primaryCalls===1) { started.resolve(); if(holdFirst) await release.promise; }
      return Response.json({data:{showGroups:{data:[],paginatorInfo:{hasMorePages:false,currentPage:1}}}});
    }
    if(url.hostname==='www.kinoprogramm.com') return new Response('<h1>Bohemian Rhapsody</h1><section data-film-city-directory>Bohemian Rhapsody läuft in diesen Städten. Aktuell keine Vorstellungen.</section>');
    return new Response('Controlled provider failure',{status:503});
  }});
  return {mf,state,started,release};
}
async function within(promise,ms,label) {
  let timer;
  try {return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label)),ms);})]);}
  finally {clearTimeout(timer);}
}
function assertCors(response) {
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),pagesOrigin);
  assert.equal(response.headers.get('Access-Control-Allow-Credentials'),null);
  assert.match(response.headers.get('Vary') || '',/Origin/);
  assert.match(response.headers.get('Cache-Control') || '',/no-store/);
}

test('workerd CORS: real preflight, rejected origin and validation errors use the intended response headers', {timeout:15_000}, async()=>{
  const h=harness();
  try {
    const preflight=await h.mf.dispatchFetch(api,{method:'OPTIONS',headers:{Origin:pagesOrigin,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'Accept'}});
    assert.equal(preflight.status,204); assertCors(preflight);
    const rejected=await h.mf.dispatchFetch(`${api}?stream=1`,{headers:{Origin:'https://not-approved.example'}});
    assert.equal(rejected.status,403); assert.equal(rejected.headers.get('Access-Control-Allow-Origin'),null);
    const invalid=await h.mf.dispatchFetch(`${api}?radius=99`,{headers:{Origin:pagesOrigin}});
    assert.equal(invalid.status,400); assertCors(invalid);
    assert.equal(h.state.calls,0,'rejected requests do not start cinema searches');
  } finally {h.release.resolve(); await h.mf.dispose();}
});

test('workerd CORS: allowed progress streams immediately, remains cancellable and supports independent retry plus cache', {timeout:20_000}, async()=>{
  const h=harness(true); let reader;
  try {
    const response=await within(h.mf.dispatchFetch(`${api}?stream=1&refresh=1`,{headers:{Origin:pagesOrigin,Accept:'application/x-ndjson'}}),8_000,'CORS response waited for the held cinema provider');
    assert.equal(response.status,200); assertCors(response);
    assert.match(response.headers.get('Content-Type'),/application\/x-ndjson/);
    reader=response.body.getReader();
    const first=await within(reader.read(),2_000,'CORS buffered the first progress event');
    assert.ok(new TextDecoder().decode(first.value).split('\n').filter(Boolean).map(JSON.parse).some(row=>row.type==='start'));
    await within(h.started.promise,2_000,'provider did not start');
    await within(reader.cancel(),2_000,'cross-origin stream could not be cancelled'); reader=undefined;
    const retry=await h.mf.dispatchFetch(`${api}?stream=1&refresh=1`,{headers:{Origin:pagesOrigin}});
    assertCors(retry);
    const events=(await within(retry.text(),4_000,'new cross-origin request reused cancelled work')).trim().split('\n').map(JSON.parse);
    assert.equal(events.filter(row=>row.type==='result').length,1);
    assert.equal(events.some(row=>row.type==='source'&&row.phase==='completed'),true);
    assert.ok(h.state.primaryCalls>=2);
    const calls=h.state.calls;
    const cached=await h.mf.dispatchFetch(`${api}?stream=1&refresh=1`,{headers:{Origin:pagesOrigin}});
    assertCors(cached);
    const cacheEvents=(await cached.text()).trim().split('\n').map(JSON.parse);
    assert.deepEqual(cacheEvents.map(row=>row.type),['cached','result']);
    assert.equal(cacheEvents.at(-1).result.cached,true);
    assert.equal(h.state.calls,calls);
  } finally {await reader?.cancel(); h.release.resolve(); await h.mf.dispose();}
});
