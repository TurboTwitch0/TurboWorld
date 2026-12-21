import test from "node:test";
import assert from "node:assert/strict";
import { combineMatches, findReferences, packReference, referenceBucket, referenceKey, referenceKeys,
         referenceObservation, unpackReference } from "../src/referenceSearch.js";

const jfk = {kind:"airports",id:"ourairports-3622",name:"John F. Kennedy International Airport",
  country:"US",lat:40.639447,lon:-73.779317,airportType:"large_airport",municipality:"New York",
  iata:"JFK",icao:"KJFK",ident:"KJFK"};
const place = {kind:"places",id:"geonames-3448439",name:"São Paulo",country:"BR",
  lat:-23.5475,lon:-46.63611,population:12400000,featureCode:"PPLA",elevation:760};
const encode = p => JSON.parse(JSON.stringify(packReference(p)));

test("local and map airport cards share precise coordinates, codes and the source URL",()=>{
  const stored = referenceObservation(unpackReference(encode(jfk)));
  assert.deepEqual(stored,referenceObservation(jfk));
  assert.equal(stored.url,"https://ourairports.com/airports/KJFK/");
  assert.ok(stored.description.includes("JFK / KJFK"));
  assert.equal(stored.details.municipality, "New York");
  assert.equal(stored.details.elevationMetres,undefined);
  for (const q of ["JFK","kjfk","JOHN F KENNEDY","Kennedy"]) {
    assert.ok([...referenceKeys(jfk)].some(key=>key.startsWith(referenceKey(q))));
    assert.deepEqual(findReferences([encode(jfk)],q),[stored]);
  }
});

test("accent, punctuation and prefix partitions select just one stable lookup bucket",()=>{
  assert.equal(referenceBucket("São Paulo"),referenceBucket("sao paulo"));
  assert.equal(referenceBucket(" "),null);
  const routes = new Set(["san","sanf"]);
  assert.equal(referenceBucket("San Francisco",routes),referenceBucket("San-Fran",routes));
  assert.notEqual(referenceBucket("San",routes),referenceBucket("San Fran",routes));
  assert.notEqual(referenceBucket("San José",routes),referenceBucket("San Fran",routes));
  assert.equal(referenceBucket("US-102"),referenceBucket("US102"));
  assert.ok(referenceKeys({...place,name:"Å",country:"NO"}).has("ano"));
  assert.equal(findReferences([encode(place)],"sao paulo")[0].title,"São Paulo");
});

test("rank exact codes, population and closed status before limiting reference results",()=>{
  const small = {...place,id:"geonames-1",population:53};
  const suburb = {...place,id:"geonames-2",name:"São Paulo do Potengi"};
  const closed = {...jfk,id:"ourairports-2",airportType:"closed"};
  const rows = [small,suburb,closed,jfk,place].map(encode);
  assert.deepEqual(findReferences(rows,"Sao Paulo",2).map(r=>r.id),[place.id,small.id]);
  assert.equal(findReferences(rows,"JFK",1)[0].id,jfk.id);
  assert.equal(findReferences(rows,"JFK")[1].details.airportType,"closed");
  assert.deepEqual(findReferences(rows,"ZZZY"),[]);
  assert.deepEqual(findReferences([null,[],[7,"Missing","US",null,1],[7,"Missing","US",1,200]],"Missing"),[]);
  assert.throws(()=>findReferences({},"Sao"));
});

test("a saved reference, online GeoNames result and curated airport have no duplicate matches",()=>{
  const field = referenceObservation(jfk), town = referenceObservation(place);
  const online = {...town,id:"3448439",kind:"search"};
  const official = {kind:"airports",id:"airport-jfk",details:{code:"JFK"}};
  assert.deepEqual(combineMatches([official],[online],[field,town]),[online,field]);
  assert.deepEqual(combineMatches([town,official],[online], [town]),[town,official]);
  assert.deepEqual(combineMatches([field],[], [field]),[field]);
});
