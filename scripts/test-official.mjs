import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {buildSync} from 'esbuild';

// Bundle the isolated adapter so the tests exercise the same TypeScript and
// transitive date/coordinate validation as the Worker build.
const compiled = buildSync({entryPoints:[fileURLToPath(new URL('../lib/cinema/adapters/official.ts', import.meta.url))],bundle:true,write:false,format:'esm',platform:'node'});
const api = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const now = Date.parse('2026-11-29T12:00:00Z');
const source = (id = 'mannheim-planken', url = 'https://www.kino-mannheim.de/programm') => ({id,name:'Planken Lichtspiele',city:id.startsWith('berlin-') ? 'Berlin' : 'Mannheim',url,kind:'program'});
const show = (overrides = {}) => ({datum:'2026-12-05',zeit:'20:00',saal_bezeichnung:'Kino 1',link_desktop:'https://tickets.example.org/123',...overrides});
const film = (title, shows) => ({filmfakten:{titel:title,Versionsmarker:'2D|OmU'},vorstellungen:{termine:{day:shows}}});
const programme = (filme) => `<script>var programm = ${JSON.stringify({kasse:'CINEORDER',filme})};</script>`;

test('a reachable shell or changed schema never becomes a completed empty check', () => {
  const html = '<html>Bohemian Rhapsody. Programm lädt gleich.</html>';
  assert.equal(api.inspectCineorderProgramme(html,source(),now).complete,false);
  assert.equal(api.inspectBabylonProgramme(html,source('berlin-babylon','https://babylonberlin.eu/programm'),now).complete,false);
  assert.equal(api.inspectYorckProgramme({pageProps:{films:[]}},source('berlin-yorck','https://www.yorck.de/filme/bohemian-rhapsody'),now).complete,false);
  assert.equal(api.inspectQuadratShows({error:'blocked'},source(),now).complete,false);
});

test('Cineorder supports nested format variants and ignores archived shows and concert descriptions', () => {
  const target = film('Bohemian Rhapsody',[]);
  target.vorstellungen = [{termine:{a:show(),b:[show({datum:'2026-11-01'}),show({datum:'2026-12-06',zeit:'18:00'})]}}];
  const html = programme({a:target,b:{...film('Queen Budapest',show()),description:'Bohemian Rhapsody'}});
  const result = api.inspectCineorderProgramme(html,source(),now);
  assert.equal(result.complete,true);
  assert.equal(result.screenings.length,2);
  assert.equal(result.screenings[0].startsAt,'2026-12-05T19:00:00.000Z');
  assert.equal(result.screenings[0].url,'https://tickets.example.org/123');
  assert.equal(result.screenings[0].language,'2D · OmU');
});

test('shared Atlantis/Odeon programmes retain an explicit Planken house and leave an unnamed house unresolved', () => {
  const html = programme({a:film('Bohemian Rhapsody',[show({saal_bezeichnung:'Planken Kino 1'}),show({datum:'2026-12-06',saal_bezeichnung:'Saal 3'})])});
  const result = api.inspectCineorderProgramme(html,source('mannheim-odeon','https://www.atlantis-kino.de/programm'),now);
  assert.deepEqual(result.screenings.map(row=>row.cinema),['Planken Lichtspiele','Atlantis + Odeon']);
  assert.ok(result.screenings.every(row=>row.coordinates === undefined));
});

test('malformed future dates mark a programme incomplete without hiding other valid matches', () => {
  const html = programme({a:film('Bohemian Rhapsody',[show(),show({datum:'2027-02-30'})])});
  const result = api.inspectCineorderProgramme(html,source(),now);
  assert.equal(result.complete,false);
  assert.equal(result.screenings.length,1);
  assert.equal(api.jsonAssignment('<script>var programm = (()=>alert(1))();</script>','programm'),undefined);
});

test('Babylon associates a film only with its own dated tile, including the new-year boundary', () => {
  const tile = (title,date) => `<li class="mix" data-title="film" data-date="${date}"><a href="/programm/film/123"><img alt="${title}" /></a><p>Song: Bohemian Rhapsody</p></li>`;
  const html = `<script>mixItUp()</script><ul id="regridart-207">${tile('Bohemian Rhapsody','2027-01-02 20:00:00')}${tile('Queen Budapest','2026-12-01 21:00:00')}${tile('Bohemian Rhapsody','2026-11-01 20:00:00')}</ul>`;
  const result = api.inspectBabylonProgramme(html,source('berlin-babylon','https://babylonberlin.eu/programm'),now);
  assert.equal(result.complete,true);
  assert.equal(result.screenings.length,1);
  assert.equal(result.screenings[0].startsAt,'2027-01-02T19:00:00.000Z');
});

const yorck = (coordinates) => ({pageProps:{metaData:{title:'Programm | Yorck Kinos Berlin'},activeDates:[{}],films:[{fields:{title:'Bohemian Rhapsody',sessions:[{sys:{id:'123'},fields:{startTime:'2026-12-05T20:00:00+01:00',formats:['OmU'],cinema:{fields:{name:'Kant Kino'}}}}]}}],specials:[{fields:{cinemas:[{fields:{name:'Kant Kino',coordinates,address:'Kantstraße, Berlin'}}]}}]}});
test('Yorck returns venue coordinates from its own published metadata and rejects null coordinates', () => {
  const src = source('berlin-yorck','https://www.yorck.de/filme/bohemian-rhapsody');
  const valid = api.inspectYorckProgramme(yorck({lat:52.5,lon:13.3}),src,now);
  assert.equal(valid.complete,true);
  assert.deepEqual(valid.screenings[0].coordinates,{latitude:52.5,longitude:13.3});
  assert.equal(valid.screenings[0].locationPrecision,'cinema');
  const invalid = api.inspectYorckProgramme(yorck({lat:null,lon:null}),src,now);
  assert.equal(invalid.screenings[0].coordinates,undefined);
  const noTarget = yorck({lat:52.5,lon:13.3}); noTarget.pageProps.films[0].fields.title = 'Queen Budapest';
  const empty = api.inspectYorckProgramme(noTarget,src,now);
  assert.equal(empty.complete,true); assert.equal(empty.screenings.length,0);
});

const quadratShow = (overrides={}) => ({id:123,type:'showtime',status:'publish',title:{rendered:'Bohemian Rhapsody'},date:'2026-12-05T20:00:00',date_gmt:'2026-11-01T08:00:00',link:'https://cinema-quadrat.de/showtime/bohemian-rhapsody/',...overrides});
test('Cinema Quadrat uses the explicit showtime post date, excluding generic posts and editorial dates', () => {
  const src = source('mannheim-quadrat','https://cinema-quadrat.de/');
  const result = api.inspectQuadratShows([quadratShow()],src,now);
  assert.equal(result.complete,true); assert.equal(result.screenings[0].startsAt,'2026-12-05T19:00:00.000Z');
  const unrelated = api.inspectQuadratShows([quadratShow({type:'post'})],src,now);
  assert.equal(unrelated.complete,false); assert.equal(unrelated.screenings.length,0);
});

test('Cinema Quadrat paginates its public programme before calling the result complete', async () => {
  const src = source('mannheim-quadrat','https://cinema-quadrat.de/');
  const calls=[];
  const result = await api.inspectOfficial(src,now,async url=>{
    calls.push(url); const page=new URL(url).searchParams.get('page');
    return JSON.stringify(page==='1' ? Array.from({length:100},(_,i)=>quadratShow({id:i,title:{rendered:'Another Film'}})) : [quadratShow()]);
  });
  assert.equal(calls.length,2); assert.equal(result.complete,true); assert.equal(result.screenings.length,1);
  await assert.rejects(()=>api.inspectOfficial(src,now,async url=>{
    if(new URL(url).searchParams.get('page')==='2') throw Error('timeout');
    return JSON.stringify(Array.from({length:100},(_,i)=>quadratShow({id:i})));
  }),/timeout/);
});

const brot = (events=[]) => ({events,total:events.length,total_pages:events.length ? 1 : 0,rest_url:'https://brotfabrik-berlin.de/wp-json/tribe/events/v1/events/?search=Bohemian%20Rhapsody&start_date=2026-11-29'});
test('Brotfabrik accepts an explicit empty API result and excludes same-title non-cinema events', () => {
  const src=source('berlin-brotfabrik','https://www.brotfabrik-berlin.de/kino/');
  assert.equal(api.inspectBrotfabrikEvents(brot(),src,now).complete,true);
  const event={id:1,title:'Bohemian Rhapsody',status:'publish',all_day:false,start_date:'2026-12-05 20:00:00',utc_start_date:'2026-12-05 19:00:00',timezone:'Europe/Berlin',venue:{venue:'KINO Brotfabrik',city:'Berlin'},url:'https://brotfabrik-berlin.de/veranstaltung/film/'};
  const result=api.inspectBrotfabrikEvents(brot([event,{...event,id:2,venue:{venue:'GALERIE Brotfabrik',city:'Berlin'}}]),src,now);
  assert.equal(result.complete,true); assert.equal(result.screenings.length,1); assert.equal(result.screenings[0].startsAt,'2026-12-05T19:00:00.000Z');
  assert.equal(api.inspectBrotfabrikEvents({...brot([event]),total:2},src,now).complete,false);
  assert.equal(api.inspectBrotfabrikEvents({...brot(),rest_url:'https://brotfabrik-berlin.de/?search=Queen'},src,now).complete,false);
});

test('Yorck resolves the current public build version and never guesses a deployment ID', async () => {
  const src=source('berlin-yorck','https://www.yorck.de/filme/bohemian-rhapsody'),calls=[];
  const result=await api.inspectOfficial(src,now,async url=>{
    calls.push(url);
    return calls.length===1 ? '<script id="__NEXT_DATA__" type="application/json">{"buildId":"current-build","isFallback":true}</script>' : JSON.stringify(yorck({lat:52.5,lon:13.3}));
  });
  assert.equal(calls[1],'https://www.yorck.de/_next/data/current-build/de/filme.json');
  assert.equal(result.complete,true); assert.equal(result.screenings.length,1);
});
