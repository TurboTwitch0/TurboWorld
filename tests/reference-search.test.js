import test from "node:test";
import assert from "node:assert/strict";
import { coordinateSearch, placeDescription } from "../src/placeSearch.js";
import { combineMatches, findReferences, packReference, referenceBucket, referenceKey, referenceKeys,
         referenceObservation, searchResultKey, unpackReference } from "../src/referenceSearch.js";

const jfk = {kind:"airports",id:"ourairports-3622",name:"John F. Kennedy International Airport",
  country:"US",lat:40.639447,lon:-73.779317,airportType:"large_airport",municipality:"New York",
  iata:"JFK",icao:"KJFK",ident:"KJFK"};
const place = {kind:"places",id:"geonames-3448439",name:"São Paulo",country:"BR",
  lat:-23.5475,lon:-46.63611,population:12400000,featureCode:"PPLA",elevation:760};
const encode = p => JSON.parse(JSON.stringify(packReference(p)));

test("decimal coordinates accept signed pairs, compass letters and the copied Atlas readout", () => {
  for (const [query, lat, lon] of [
    ["40.712818, −74.006", 40.712818, -74.006],
    ["51.50° N / 0.120° W · Z 8.5", 51.5, -0.12],
    ["23.5475°s 46.63611°w", -23.5475, -46.63611],
    ["33.86882 S,151.2093 E", -33.86882, 151.2093],
    [".25, +180", .25, 180], ["-90,0", -90, 0], ["0, 0", 0, 0],
  ]) {
    const found = coordinateSearch(query);
    assert.deepEqual([found.item.lat, found.item.lon], [lat,lon]);
    assert.equal(found.item.kind, "search");
    assert.equal(found.item.source, "Entered coordinates");
    assert.ok(!found.error);
  }
  assert.match(coordinateSearch("-86, 149",true).error,/3D/);
  assert.equal(coordinateSearch("85, 149",true).item.title, "85°N 149°E");
  for (const query of ["−90.01, 10", "0, 181", "-20S, 55W", "1E, 5N", "13,,4", "13,",
    "4.2, 5.1, 6", "23.1.2, −4", "32.1, 2 0", "42, -75.6N"]) {
    assert.ok(coordinateSearch(query).error, query);
    assert.ok(!coordinateSearch(query).item, query);
  }
  for (const query of ["11", "12345", "A320", "4BA947", "Paris, FR", "São Paulo", "17, Main St", "THY1"])
    assert.equal(coordinateSearch(query), undefined, query);
});

test("only indistinguishable places gain coordinate labels, even if very close", () => {
  const original = referenceObservation(place);
  const other = {...original, id:"geonames-2", lat:original.lat-.001};
  const far = {...other,id:"geonames-3",lat:-10};
  const samePoint = {...other, id:"geonames-4"};
  const online = {...original, kind:"search", description:"São Paulo, Brazil"};
  const choices = [original,other,far,online];
  assert.equal(placeDescription(original,[original,online]), "BR · GeoNames");
  assert.equal(placeDescription(online,choices), online.description);
  assert.match(placeDescription(original,choices), /23\.5475°S/);
  assert.match(placeDescription(far,choices), /10°S 46\.64°W/);
  const all = [...choices,samePoint];
  assert.equal(new Set(all.map(o=>placeDescription(o,all))).size, all.length);
  assert.equal(placeDescription(referenceObservation(jfk),all), "JFK · KJFK · US · OurAirports");
});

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
  assert.equal(searchResultKey(online), searchResultKey(town));
  assert.equal(searchResultKey({...online,id:"search-3448439"}), searchResultKey(town));
  assert.notEqual(searchResultKey(field), searchResultKey(town));
  const official = {kind:"airports",id:"airport-jfk",details:{code:"JFK"}};
  assert.deepEqual(combineMatches([official],[online],[field,town]),[online,field]);
  assert.deepEqual(combineMatches([town,official],[online], [town]),[town,official]);
  assert.deepEqual(combineMatches([field],[], [field]),[field]);
});
