import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.includes('/lib/cinema/') && !/\.[a-z]+$/i.test(specifier)) {
    try { return nextResolve(`${specifier}.ts`, context); } catch {}
  }
  return nextResolve(specifier, context);
}});
const {arsenalCalendarPage, parseArsenalEvent, inspectExtra} = await import('../lib/cinema/adapters/extra.ts');
const now = Date.parse('2026-11-29T12:00:00Z');
const source = {id:'berlin-arsenal',name:'Arsenal Kino',city:'Berlin',url:'https://www.arsenal-berlin.de/kino/',kind:'program'};
const row = {id:100,type:'movieIndex',title:'Bohemian Rhapsody',movieTitles:['Bohemian Rhapsody'],year:'2018',dateText:'Sa 05.12. 20:00',location:['Arsenal'],url:'/kino/filmvorfuehrung/test/',icsUrl:'/kino/filmvorfuehrung/icalendar/test/calendar.ics',salesUrl:'https://example.test/booking'};
const ics = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:test\nDTSTART:20261205T190000Z\nSUMMARY:Bohemian Rhapsody · \nLOCATION:Arsenal\nEND:VEVENT\nEND:VCALENDAR';
const page = (rows, total = rows.length, current = 1, pages = 1) => ({
  content: {colPos0: [{content: {data: {
    form: {pluginNamespace:'tx_solr'}, allResultCount: total,
    documents: {pagination: {current,numberOfPages:pages}, list: {count:total,results:rows}},
  }}}]},
});

test('Arsenal validates paginated calendar structure and retains its observed empty-title variant', () => {
  const parsed = arsenalCalendarPage(page([row],52,1,5));
  assert.equal(parsed.total,52);
  assert.equal(parsed.pages,5);
  assert.equal(parsed.rows[0].id,100);
  assert.equal(arsenalCalendarPage({}),undefined);
  assert.equal(arsenalCalendarPage(page([row],1,2,1)),undefined);
  assert.equal(arsenalCalendarPage(page([{...row,title:'',movieTitles:null}])).rows.length,1);
});

test('Arsenal accepts the exact event UTC or Europe/Berlin timestamp, never its yearless display date', () => {
  const result = parseArsenalEvent(ics,row,source,now);
  assert.equal(result.valid,true);
  assert.equal(result.screenings[0].startsAt,'2026-12-05T19:00:00.000Z');
  assert.equal(result.screenings[0].city,'Berlin');
  assert.equal(result.screenings[0].url,'https://example.test/booking');
  const local = parseArsenalEvent(ics.replace('DTSTART:20261205T190000Z','DTSTART;TZID=Europe/Berlin:20261205T200000'),row,source,now);
  assert.equal(local.screenings[0].startsAt,result.screenings[0].startsAt);
  assert.equal(parseArsenalEvent(ics.replace('20261205T190000Z','20261205'),row,source,now).valid,false);
  assert.equal(parseArsenalEvent(ics.replace('DTSTART:20261205T190000Z','DTSTART;TZID=Unknown/Zone:20261205T200000'),row,source,now).valid,false);
});

test('Arsenal rejects wrong film identities and mismatched or cancelled calendar events', () => {
  assert.equal(parseArsenalEvent(ics,{...row,year:'2026'},source,now).valid,false);
  assert.equal(parseArsenalEvent(ics.replace('SUMMARY:Bohemian Rhapsody · ','SUMMARY:Another film'),row,source,now).valid,false);
  assert.equal(parseArsenalEvent(ics.replace('LOCATION:Arsenal','LOCATION:Another Venue'),row,source,now).valid,false);
  assert.equal(parseArsenalEvent(ics.replace('UID:test','UID:test\nSTATUS:CANCELLED'),row,source,now).screenings.length,0);
});

test('an Arsenal event at another venue never inherits the Wedding cinema position', () => {
  const result = parseArsenalEvent(ics.replace('LOCATION:Arsenal','LOCATION:Another Venue'),{...row,location:['Another Venue']},source,now);
  assert.equal(result.valid,true);
  assert.equal(result.screenings[0].city,'Ort nicht angegeben');
  assert.equal(result.screenings[0].cinema,'Another Venue');
  assert.equal(result.screenings[0].coordinates,undefined);
});

test('Arsenal automatically resolves a missing title using the same linked event ICS', async () => {
  const calls = [];
  const result = await inspectExtra(source,now,async url => {
    calls.push(url);
    if (url.endsWith('/kalender/')) return '<section data-endpoint="https://www.arsenal-berlin.de/api/v1/search/calendar/">';
    if (url.endsWith('/api/v1/search/calendar/')) return JSON.stringify(page([{...row,title:'',movieTitles:null}]));
    if (url.endsWith('/test/calendar.ics')) return ics;
    throw new Error('Unexpected source request');
  });
  assert.equal(result.complete,true);
  assert.equal(result.screenings.length,1);
  assert.equal(calls.filter(url => url.endsWith('.ics')).length,1);
});

test('Arsenal pagination disagreement stays incomplete instead of claiming a successful empty search', async () => {
  const otherFilm = {...row,title:'Another film',movieTitles:['Another film']};
  const result = await inspectExtra(source,now,async url => {
    if (url.endsWith('/kalender/')) return '<section data-endpoint="https://www.arsenal-berlin.de/api/v1/search/calendar/">';
    if (url.includes('?')) return JSON.stringify(page([{...otherFilm,id:101}],3,2,2));
    return JSON.stringify(page([otherFilm],2,1,2));
  });
  assert.equal(result.complete,false);
  assert.equal(result.screenings.length,0);
});

function gloriaPayload() {
  const cinema = {id:'640',name:'Kamera Heidelberg',urlSlug:'kamera',latitude:49.4154426,longitude:8.6922667,city:{name:'Heidelberg',urlSlug:'heidelberg'}};
  return {data:{gloria:{id:'597',name:'Gloria & Gloriette Heidelberg',city:{name:'Heidelberg'}},kamera:{id:'640',name:'Kamera Heidelberg',city:{name:'Heidelberg'}},showGroups:{paginatorInfo:{hasMorePages:false,currentPage:1},data:[{name:'Bohemian Rhapsody',movie:{title:'Bohemian Rhapsody',productionYear:'2018'},cinema,shows:{data:[{id:'test-show',name:'Bohemian Rhapsody',urlSlug:'test-show',beginning:'2026-12-05T20:00:00+01:00',cinema}]}}]}}};
}
const gloriaSource = {...source,id:'heidelberg-gloria',name:'Gloria · Gloriette · Die Kamera',city:'Heidelberg',url:'https://www.gloria-kamera-kinos.de/'};
function gloriaFetch(payload, validShell = true) {
  return async (url,init) => {
    if (url.endsWith('/graphql')) {
      const query = JSON.parse(init.body).query;
      assert.match(query,/cinemaIds:\["597","640"\]/);
      return JSON.stringify(payload);
    }
    const settings = {baseUrl:'https://www.kinoheld.de',cinemaPath:'site/cinemaGroup/shows/movies',ref:'597',cid:url.endsWith('kamera-neuenheim') ? 'Nzc1Njgw' : 'NzIzNTY0'};
    return validShell ? `<script>var kinoheldEframeSettings = ${JSON.stringify(settings)};</script>` : '<h1>Unknown programme layout</h1>';
  };
}

test('Gloria/Kamera validates both public widget identities and keeps the actual venue', async () => {
  const result = await inspectExtra(gloriaSource,now,gloriaFetch(gloriaPayload()));
  assert.equal(result.complete,true);
  assert.equal(result.screenings.length,1);
  assert.equal(result.screenings[0].cinema,'Kamera Heidelberg');
  assert.equal(result.screenings[0].coordinates.latitude,49.4154426);
  assert.ok(result.screenings[0].url.includes('/kamera/vorstellung/'));
});

test('Gloria/Kamera refuses changed widget settings or a different cinema identity', async () => {
  assert.equal((await inspectExtra(gloriaSource,now,gloriaFetch(gloriaPayload(),false))).complete,false);
  const wrongCinema = gloriaPayload();
  wrongCinema.data.kamera.id = '641';
  const result = await inspectExtra(gloriaSource,now,gloriaFetch(wrongCinema));
  assert.equal(result.complete,false);
  assert.equal(result.screenings.length,0);
});
