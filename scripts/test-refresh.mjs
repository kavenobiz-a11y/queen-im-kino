import test from "node:test";
import assert from "node:assert/strict";
import { retainAfterFailure, shouldRefresh } from "../lib/cinema/refresh-policy.ts";

const now = Date.parse("2026-11-29T19:00:00Z");
const state = {now,lastSuccessfulCheck:now - 16 * 60_000,lastAttempt:now - 16 * 60_000,visible:true,online:true,loading:false};

test("an open, visible page refreshes after 15 minutes, including on return", () => {
  assert.equal(shouldRefresh(state), true);
  assert.equal(shouldRefresh({...state,lastSuccessfulCheck:now - 15 * 60_000}), true);
  assert.equal(shouldRefresh({...state,lastSuccessfulCheck:now - 15 * 60_000 + 1}), false);
});

test("background, offline and already-running searches do not issue duplicates", () => {
  assert.equal(shouldRefresh({...state,visible:false}), false);
  assert.equal(shouldRefresh({...state,online:false}), false);
  assert.equal(shouldRefresh({...state,loading:true}), false);
});

test("a failed search can retry after a minute without hammering providers", () => {
  assert.equal(shouldRefresh({...state,lastSuccessfulCheck:0,lastAttempt:now - 59_999}), false);
  assert.equal(shouldRefresh({...state,lastSuccessfulCheck:0,lastAttempt:now - 60_000}), true);
});

const previous = {
  checkedAt: "2026-11-29T18:40:00Z", cached:false, coverageNote:"Testfixture", radiusKm:30,
  screenings:[{id:"future",cinema:"Testkino",city:"Mannheim",startsAt:"2026-12-05T19:00:00Z",url:"https://example.test/film",source:"Testquelle",sourceUrl:"https://example.test/programm",verifiedAt:"2026-11-29T18:40:00Z"}],
  sources:[{id:"source",name:"Testquelle",city:"Mannheim",url:"https://example.test/programm",status:"checked",checkedAt:"2026-11-29T18:40:00Z",detail:"OK",matches:1}],
};

test("provider failure preserves old cards but exposes the new failed source statuses", () => {
  const failed={...previous,checkedAt:"2026-11-29T19:00:00Z",screenings:[],sources:previous.sources.map(source=>({...source,status:"unavailable",matches:0,detail:"Timeout"}))};
  const result=retainAfterFailure(previous,failed,now);
  assert.equal(result.sources[0].status,"unavailable");
  assert.equal(result.sources[0].detail,"Timeout");
  assert.equal(result.screenings[0].stale,true);
  assert.equal(result.screenings[0].verifiedAt,"2026-11-29T18:40:00Z");
  assert.equal(result.checkedAt,failed.checkedAt);
  assert.equal(previous.screenings[0].stale,undefined);
});

test("a network failure also marks individual cards stale and removes expired dates", () => {
  const result=retainAfterFailure({...previous,screenings:[...previous.screenings,{...previous.screenings[0],id:"past",startsAt:"2026-11-28T19:00:00Z"}]},undefined,now);
  assert.deepEqual(result.screenings.map(show=>show.id),["future"]);
  assert.equal(result.screenings[0].stale,true);
  assert.equal(result.stale,true);
  assert.equal(retainAfterFailure(null),null);
});
