import test from "node:test";
import assert from "node:assert/strict";
import {uniqueProgrammeSources} from "../lib/cinema/source-display.ts";

const source = {name:"Kinoheld · 30-km-Filmsuche",url:"https://www.kinoheld.de/film/bohemian-rhapsody",status:"checked",checkedAt:"2026-11-30T12:00:00Z",detail:"Programm geprüft",matches:0};

test("one nationwide index is not counted as five cinemas", () => {
  const rows = ["Weinheim","Viernheim","Mannheim","Heidelberg","Berlin"].map(city => ({...source,id:`kinoheld-${city.toLowerCase()}`,city,coveredCenters:[city]}));
  const result = uniqueProgrammeSources(rows);
  assert.equal(result.length,1);
  assert.equal(result[0].coveredCenters.length,5);
  assert.equal(uniqueProgrammeSources(rows.filter(row=>row.city==="Berlin")).length,1);
});

test("independent programmes stay separate and source errors are never hidden by deduplication", () => {
  const result = uniqueProgrammeSources([
    {...source,id:"kinoheld-weinheim",city:"Weinheim"},
    {...source,id:"kinoheld-berlin",city:"Berlin",status:"unavailable"},
    {...source,id:"nearby-kinoheld-811",city:"Mannheim",locality:"Speyer"},
    {...source,id:"nearby-kinoheld-450",city:"Weinheim",locality:"Biblis"},
  ]);
  assert.equal(result.length,3);
  assert.equal(result[0].status,"unavailable");
  assert.deepEqual(result.slice(1).map(row=>row.locality),["Speyer","Biblis"]);
});
