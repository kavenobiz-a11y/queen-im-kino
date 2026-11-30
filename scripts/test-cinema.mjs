import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

// The application bundler resolves extensionless TS imports. Mirror only that
// local resolution for Node's built-in test runner, without transpiling code.
registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.includes('/lib/cinema/') && !/\.[a-z]+$/i.test(specifier)) {
    try { return nextResolve(`${specifier}.ts`, context); } catch {}
  }
  return nextResolve(specifier, context);
}});
const {parseKinoheldGroups,parseKinoprogramm,inspectKinoprogrammPage,parseCoordinates,parseStructuredScreenings,screeningDate,isTargetFilm,deduplicateScreenings}=await import('../lib/cinema/parsers.ts');
const {locateScreenings,preserveUnavailableScreenings}=await import('../lib/cinema/service.ts');
const {parseKinopolisProgramme,parseLuxorProgramme,parseWeinheimProgramme,parseAugustinumProgramme,parseCineplexProgramme,parseKarlstorProgramme}=await import('../lib/cinema/adapters/regional.ts');

const now=Date.parse('2026-11-29T12:00:00Z');
const source={id:'test',name:'Testprogramm',city:'Berlin',url:'https://example.com/film',kind:'movie'};
const example={id:'s1',cinema:'Testkino',city:'Worms',startsAt:'2026-12-05T19:00:00.000Z',url:'https://example.com/book',source:'Kinoprogramm.com',sourceUrl:'https://www.kinoprogramm.com/kino/worms/film/bohemian-rhapsody-346674',verifiedAt:new Date(now).toISOString(),coordinates:{latitude:49.63,longitude:8.36},locationPrecision:'cinema'};

test('film identity excludes concerts, song mentions and wrong film years',()=>{
  assert.equal(isTargetFilm('Bohemian Rhapsody',2018),true);
  assert.equal(isTargetFilm('Bohemian Rhapsody (2018) – Sing-Along'),true);
  assert.equal(isTargetFilm('Bohemian Rhapsody (Best of Cinema)'),true);
  assert.equal(isTargetFilm('Queen: Hungarian Rhapsody – Bohemian Rhapsody'),false);
  assert.equal(isTargetFilm('Bohemian Rhapsody',2026),false);
});

test('dates reject archives, release dates and invalid dates; Berlin DST is respected',()=>{
  assert.equal(screeningDate('2018-11-01',now),undefined);
  assert.equal(screeningDate('2026-11-28T20:00:00+01:00',now),undefined);
  assert.equal(screeningDate('2027-02-30T20:00:00+01:00',now),undefined);
  assert.equal(screeningDate('2026-12-05T25:00:00',now),undefined);
  assert.equal(screeningDate('2026-12-05T20:00:00',now),'2026-12-05T19:00:00.000Z');
  assert.equal(screeningDate('2027-07-05T20:00:00',now),'2027-07-05T18:00:00.000Z');
});

test('Kinoheld keeps nationwide dated candidates with venue coordinates for radius filtering',()=>{
  const show={id:'12',urlSlug:'slug12',name:'Bohemian Rhapsody',beginning:'2026-12-05T20:00:00+01:00',cinema:{name:'Testkino',urlSlug:'testkino',latitude:49.63,longitude:8.36,city:{name:'Worms',urlSlug:'worms'}}};
  const group={movie:{title:'Bohemian Rhapsody',productionYear:'2018'},shows:{data:[show]}};
  const rows=parseKinoheldGroups([group],now);
  assert.equal(rows.length,1);assert.equal(rows[0].city,'Worms');
  assert.deepEqual(rows[0].coordinates,{latitude:49.63,longitude:8.36});
  assert.equal(rows[0].url,'https://www.kinoheld.de/kino/worms/testkino/vorstellung/slug12');
  assert.equal(parseKinoheldGroups([{...group,movie:{title:'Queen Budapest',productionYear:'1986'}}],now).length,0);
});

test('JSON-LD ignores movie release dates, cancelled events and unsafe URLs',()=>{
  const event={'@type':'ScreeningEvent',name:'Bohemian Rhapsody',startDate:'2026-12-05T20:00:00+01:00',location:{name:'Testkino',address:{addressLocality:'Potsdam'},geo:{latitude:52.4,longitude:13.07}},url:'javascript:alert(1)'};
  const html=`<script type="application/ld+json">${JSON.stringify([{'@type':'Movie',name:'Bohemian Rhapsody',datePublished:'2018-11-01'},event,{...event,eventStatus:'https://schema.org/EventCancelled'},{...event,name:'Queen in Budapest'}])}</script>`;
  const rows=parseStructuredScreenings(html,source,now);assert.equal(rows.length,1);assert.equal(rows[0].url,source.url);assert.equal(rows[0].city,'Potsdam');
});

test('city-film rows retain neighbouring towns and associate each exact date/time/venue point',()=>{
  const article=(city,id,date,time)=>`<article data-city-film-cinema data-cinema-id="${id}" data-name="Kino ${id}"><a href="/cinema?datum=${date}" data-city-film-cinema-link>Kino ${id} in ${city}: Bohemian Rhapsody</a><div data-city-film-date-group="${date}"><span data-city-film-showing data-time="${time}" data-version="standard">${time}</span></div></article>`;
  const html=`<h1>Bohemian Rhapsody in Berlin</h1>${article('Berlin','1','2026-12-05','20:00')}${article('Potsdam','2','2026-12-10','19:00')}<div data-city-map-markers><span data-city-map-marker data-name="Kino 2" data-lat="52.4" data-lon="13.07" data-url="/kino/potsdam/kino-2?datum=2026-12-10"></span></div>`;
  const rows=parseKinoprogramm(html,source,now);assert.equal(rows.length,2);
  assert.equal(rows[0].startsAt,'2026-12-05T19:00:00.000Z');assert.equal(rows[1].city,'Potsdam');
  assert.deepEqual(rows[1].coordinates,{latitude:52.4,longitude:13.07});assert.equal(deduplicateScreenings([...rows,...rows]).length,2);
});

test('invalid coordinate values and mismatched publisher venue IDs never become verified points',()=>{
  assert.equal(parseCoordinates('  ',8),undefined);assert.equal(parseCoordinates(false,8),undefined);
  const html='<h1>Bohemian Rhapsody</h1><article data-city-film-cinema data-cinema-id="9" data-name="Central"><a data-city-film-cinema-link href="/film">Central in Potsdam: Bohemian Rhapsody</a><div data-city-film-date-group="2026-12-05"><span data-city-film-showing data-time="20:00"></span></div></article><span data-city-map-marker data-name="Central" data-lat="52.5" data-lon="13.4" data-url="/kino/berlin/central-3?datum=2026-12-05"></span>';
  assert.equal(parseKinoprogramm(html,source,now)[0].coordinates,undefined);
  assert.equal(inspectKinoprogrammPage(html.replace('data-time="20:00"','data-time="bad"'),source,now).complete,false);
});

test('radius accepts a neighbouring municipality and excludes a distant venue',()=>{
  const result=locateScreenings([example,{...example,id:'far',city:'Hof',coordinates:{latitude:50.32,longitude:11.92}}]);
  assert.equal(result.screenings.length,1);assert.equal(result.screenings[0].city,'Worms');
  assert.equal(result.screenings[0].matchedCenters.includes('Mannheim'),true);assert.equal(result.screenings[0].matchedCenters.includes('Berlin'),false);
  assert.equal(result.screenings[0].locationStatus,'inside');
});

test('overlapping origin circles produce one screening, while missing/municipality points remain unverified',()=>{
  const exact={...example,city:'Viernheim',coordinates:{latitude:49.53,longitude:8.57}};
  const result=locateScreenings([exact,{...example,id:'unknown',coordinates:undefined},{...exact,id:'approximate',locationPrecision:'municipality'}]);
  assert.equal(result.screenings.length,1);assert.ok(result.screenings[0].matchedCenters.length>=3);
  assert.equal(result.unlocatedScreenings.length,2);assert.ok(result.unlocatedScreenings.every(row=>row.locationStatus==='unverified'&&row.matchedCenters.length===0));
});

test('provider failure retains future neighbouring-town records; successful empty removes them',()=>{
  const failed=[{id:'kinoprogramm-mannheim',url:'https://www.kinoprogramm.com/kinofilm/bohemian-rhapsody-346674',status:'unavailable'}];
  const expired={...example,id:'expired',startsAt:'2026-11-28T20:00:00Z'};
  const kept=preserveUnavailableScreenings([], [example,expired], failed,now);
  assert.equal(kept.length,1);assert.equal(kept[0].stale,true);assert.equal(kept[0].verifiedAt,example.verifiedAt);
  assert.equal(preserveUnavailableScreenings([], [example], failed.map(row=>({...row,status:'checked'})),now).length,0);
  assert.equal(preserveUnavailableScreenings([example],[{...example,stale:true}],failed,now)[0].stale,undefined);
});

test('verified known-venue aliases deduplicate without merging merely nearby cinemas',()=>{
  const a={...example,cinema:'Karlstorkino',city:'Heidelberg',language:undefined};
  const b={...a,cinema:'Karlstorkino Heidelberg',city:'Heidelberg (Neckar)',locationStatus:'inside'};
  assert.equal(deduplicateScreenings([a,b]).length,1);assert.equal(deduplicateScreenings([a,b])[0].locationStatus,'inside');
});

test('Kinopolis associates performance IDs with their own film and dated navigation',()=>{
  const movie=(title,year,id)=>`<section class="bg-2 movie mb-2"><a class="hl-link">${title}</a><span>Produktionsjahr: ${year}</span><div data-performance-ids=[${id}]><div class="prog-nav__day">Sa. 05.12.</div></div><div class="prog2__cont" data-performance-id="${id}"><a class="prog2__time time__buy_btn" href="/vi/programm/vorstellung/${id}">20:00</a></div></section>`;
  const html=`<script>let programDate = new Date('2026-11-29')</script>${movie('Queen Budapest',1986,'OTHER')}${movie('Bohemian Rhapsody',2018,'RIGHT')}`;
  const result=parseKinopolisProgramme(html,{...source,city:'Viernheim'},now);assert.equal(result.complete,true);assert.equal(result.screenings.length,1);assert.ok(result.screenings[0].url.endsWith('/RIGHT'));
  const detail='<body data-x-date="2026-11-29 19:00:00x"><h1>Bohemian Rhapsody / <span>Bohemian Rhapsody</span></h1><span>Produktionsjahr: 2018</span><div data-performance-ids=[RIGHT]><div class="prog-nav__day">Sa. 05.12.</div></div><div class="prog2__cont" data-performance-id="RIGHT"><a class="prog2__time time__buy_btn" href="/vi/programm/vorstellung/RIGHT">20:00</a></div></body>';
  assert.equal(parseKinopolisProgramme(detail,source,now).screenings.length,1);
});

test('Luxor joins scheduled showings to exact film content IDs instead of synopsis mentions',()=>{
  const model={initialShowings:[{id:1,contentId:10,startDatetime:'2026-12-05T19:00:00Z',state:'scheduled',onlineTicketUrl:'https://example.com/ticket'},{id:2,contentId:11,startDatetime:'2026-12-05T20:00:00Z',state:'scheduled'},{id:3,contentId:10,startDatetime:'2026-12-05T21:00:00Z',state:'cancelled'}],allContents:[{id:10,title:'Bohemian Rhapsody',releaseYear:'2018'},{id:11,title:'Queen Budapest',releaseYear:'1986',description:'Featuring Bohemian Rhapsody'}]};
  const html=`<script>self.__next_f.push([1,${JSON.stringify('a:'+JSON.stringify(model))}])</script>`;
  const result=parseLuxorProgramme(html,{...source,city:'Heidelberg'},now);assert.equal(result.complete,true);assert.equal(result.screenings.length,1);assert.equal(result.screenings[0].url,'https://example.com/ticket');
  assert.equal(parseLuxorProgramme(html,{...source,city:'Heidelberg'},Date.parse('2027-01-01T00:00:00Z')).complete,false);
});

test('expanded Luxor programmes preserve their actual town and venue instead of inheriting Heidelberg',()=>{
  const model={initialShowings:[{id:1,contentId:10,startDatetime:'2026-12-05T19:00:00Z',state:'scheduled'}],allContents:[{id:10,title:'Bohemian Rhapsody',releaseYear:'2018'}]};
  const html=`<script>self.__next_f.push([1,${JSON.stringify('a:'+JSON.stringify(model))}])</script>`;
  const bensheim={id:'bensheim-luxor',name:'Luxor-Filmpalast Bensheim',city:'Weinheim',locality:'Bensheim',url:'https://bensheim.luxor-kino.de/de/programm?date=all',kind:'program'};
  const result=parseLuxorProgramme(html,bensheim,now);
  assert.equal(result.complete,true);
  assert.equal(result.screenings[0].city,'Bensheim');
  assert.equal(result.screenings[0].cinema,'Luxor-Filmpalast Bensheim');
  const located=locateScreenings(result.screenings,'bensheim-luxor');
  assert.equal(located.screenings.length,1);
  assert.ok(located.screenings[0].matchedCenters.includes('Weinheim'));
  assert.ok(located.screenings[0].matchedCenters.includes('Heidelberg'));
  assert.equal(located.screenings[0].matchedCenters.includes('Berlin'),false);
});

test('Weinheim weekly table derives weekday dates from explicit programme range',()=>{
  const weekdays=['Donnerstag','Freitag','Samstag','Sonntag','Montag','Dienstag','Mittwoch'];
  const html=`<b>Programm von 26.11. - 02.12.2026</b><h4 class="mt_title">Bohemian Rhapsody</h4><table><tr>${weekdays.map(day=>`<td>${day}</td>`).join('')}</tr><tr>${['','','','20:00','','',''].map(time=>`<td>${time}</td>`).join('')}</tr></table>`;
  const result=parseWeinheimProgramme(html,{...source,city:'Weinheim'},now);assert.equal(result.complete,true);assert.equal(result.screenings[0].startsAt,'2026-11-29T19:00:00.000Z');
  assert.equal(parseWeinheimProgramme(html,{...source,city:'Weinheim'},Date.parse('2027-01-01T00:00:00Z')).complete,false);
});

test('Augustinum matches film event title, exact calendar day and clock time',()=>{
  const panel=(title,day)=>`<div class="accordion__panel"><a href="#film">Film</a><p>CINEMA AUGUSTINUM</p><h3>${title}</h3><dt>Datum</dt><dd>${day}</dd><dt>Uhrzeit</dt><dd>15:30 Uhr</dd></div>`;
  const result=parseAugustinumProgramme(panel('Queen Budapest','05.12.2026')+panel('Bohemian Rhapsody','06.12.2026'),{...source,city:'Heidelberg'},now);
  assert.equal(result.complete,true);assert.equal(result.screenings.length,1);assert.equal(result.screenings[0].startsAt,'2026-12-06T14:30:00.000Z');
  assert.equal(parseAugustinumProgramme(panel('Bohemian Rhapsody','06.12.2025'),source,now).complete,false);
});

test('Cineplex matches film production year and keeps booking IDs associated with their own showtime',()=>{
  const data={programUIData:[{movieTitle:'Bohemian Rhapsody',movieProductionYear:2018,performances:[{centerName:'Cineplex Mannheim',performanceId:'ABC123',centerCineOrderNumber:'391',performanceDateAndTime:'2026-12-05T20:00:00+01:00',performanceIsSellable:true,performanceIsCancellable:false}]}],cityList:[{cityName:'Mannheim',cityCenters:[{centerName:'Cineplex Mannheim',centerLocation:{lat:49.48,lon:8.47}}]}]};
  const html=`<script>self.__next_f.push([1,${JSON.stringify('a:'+JSON.stringify(data))}])</script>`;
  const result=parseCineplexProgramme(html,{...source,city:'Mannheim'},now);assert.equal(result.complete,true);assert.equal(result.screenings.length,1);assert.equal(result.screenings[0].url,'https://tickets.cineplex.de/checkout/391/ABC123');
});

test('Karlstorkino searches the full table rather than declaring its short JSON-LD preview complete',()=>{
  const karlstor={...source,city:'Heidelberg',url:'https://www.karlstorkino.de/'};
  const event={'@type':'ScreeningEvent',name:'Bohemian Rhapsody',url:'https://www.karlstorkino.de/programm/bohemian-rhapsody/',workPresented:{name:'Bohemian Rhapsody (OmdtU)'},startDate:'2026-12-05T19:00:00+01:00',location:{name:'Karlstorkino, Heidelberg',address:{addressLocality:'Heidelberg'}}};
  const table=`<table><tr><td>Sa.</td><td>05.12 /</td><td>19:00 Uhr /</td><td><a class="LinkBold" href="\n /programm/bohemian-rhapsody/">Bohemian Rhapsody , OmdtU</a></td></tr></table>`;
  const json=(events)=>`<script type="application/ld+json">${JSON.stringify(events)}</script>`;
  const page=(events,rows=table)=>`<h2>Unser Spielplan</h2>${rows}${json(events)}`;
  const result=parseKarlstorProgramme(page([event]),karlstor,now);assert.equal(result.complete,true);assert.equal(result.screenings.length,1);assert.equal(result.screenings[0].cinema,'Karlstorkino (Südstadt)');
  assert.equal(parseKarlstorProgramme(page([event,{...event,startDate:'bad'}]),karlstor,now).complete,false);
  assert.equal(parseKarlstorProgramme(page([event],''),karlstor,now).complete,false);
  const preview=[{...event,name:'Another Film',workPresented:{name:'Another Film'},url:'https://www.karlstorkino.de/programm/other/'}];
  assert.equal(parseKarlstorProgramme(page(preview),karlstor,now).complete,false,'a later exact-title table row absent from the preview must be resolved');
  const resolved=parseKarlstorProgramme(page(preview),karlstor,now,[json([event])]);
  assert.equal(resolved.complete,true);assert.equal(resolved.screenings.length,1);
  assert.equal(parseKarlstorProgramme(page(preview,table.replace('Bohemian Rhapsody , OmdtU','Another Film')),karlstor,now).complete,true);
});
