import test from "node:test";
import assert from "node:assert/strict";
import { backupLimit, exportWorkspace, parseWorkspace, restoreWorkspace, writeWorkspace, openHistoryStore, writeImports, asImportedPoint, checkWorkspaceEdit, writeZones, WorkspaceChanged } from "../src/workspaceBackup.js";
import { evaluateAlerts, groupAlerts, trackHistory } from "../src/workspace.js";

function storage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data, writes: 0,
    getItem(key) { return data.get(key) ?? null; },
    setItem(key,value) { this.writes++; data.set(key, String(value)); },
    removeItem(key) { this.writes++; data.delete(key); },
  };
}
const point = {id:"ac1", kind:"flights", title:"Report A", lat: 24, lon: 153, time: 1727000000000, source:"Test fixture", details:{altitude:1010}};
const camera = { ...point, kind:"cameras", id:"camera-custom-one", details:{streamUrl:"https://example.org/camera.m3u8",mode:"video"} };
const zone = {id:"zone",name:"Watched area",lat:24,lon:153,radiusKm:20,kinds:["flights"]};
const scene = {id:"pan",title:"Coast",duration:8,view:{height:7000,heading:7,pitch:-45,lat:23,lon:12}};
const sample = {
  viewMode:"atlas",layers:{flights:true,flightTrails:false,radar:true},renderQuality:"auto",
  watchIds:[point.id],watchRecords:{ac1:point},fences:[zone],note:"A\nB 🚀",director:[scene],
  history:trackHistory([], [point], 1727000000000),
  imported:[{...point,kind:"custom",id:"import-111",details:{imported:true}}],
  cameras:[camera], wallIds:[camera.id],wallLayout:"rotate",wallSeconds:15,
  quietEnabled:false, quietHours:{start:"21:00",end:"05:00"},
  alerts:evaluateAlerts([point],[zone]).alerts, seenAlerts:["zone:ac1"],
  desk:[{id:"aq",kind:"airQuality",sort:"newest",format:"figure",wide:false,filter:""}],
};
const make = data => JSON.stringify({format:"TurboWorld workspace",version:1,createdAt:"2026-02-01T12:00:00Z",data});
test("backup round trips supported settings, raw notebook, legacy layout and retained records", () => {
  const source = storage({"app.other":"leave me","turboworld.unknown":"ignore me"});
  writeWorkspace(source,sample);
  source.setItem("turboworld.wallLayout","rotate");
  const text = exportWorkspace(source);
  assert.deepEqual(parseWorkspace(text).data, sample);
  assert.equal(text.includes("ignore me"),false);
  const target = storage({"app.other":"keep","turboworld.unknown":"keep","turboworld.globeAutoScan":"true"});
  restoreWorkspace(target,text);
  assert.equal(target.getItem("app.other"),"keep");
  assert.equal(target.getItem("turboworld.unknown"),"keep");
  assert.equal(target.getItem("turboworld.globeAutoScan"),null);
  assert.equal(target.getItem("turboworld.note"),sample.note);
  assert.deepEqual(parseWorkspace(exportWorkspace(target)).data,sample);
});
test("invalid, unsupported, truncated and prototype-bearing files never mutate storage",() => {
  const target = storage({"turboworld.note":"keep"});
  for(const bad of ["", "{", "null", "[]", make({}),make({other:true}),make({history:[]}).replace('"version":1','"version":2'),
    make({note:"x"}).replace('"note":"x"','"__proto__":{"viewMode":"atlas"}'),
    make({watchRecords:{ac1:{...point,details:{constructor:"invalid"}}}})]) {
    assert.throws(() => restoreWorkspace(target,bad));
  }
  assert.equal(target.writes,0);
  assert.equal(target.getItem("turboworld.note"),"keep");
});
test("malformed settings and non-observations in history are rejected before replacing any key",() => {
  const invalid = [
    {watchIds:{}},{watchRecords:{wrong:point}}, {note:"z".repeat(50001)}, {wallIds:Array.from({length:17},(_,i)=>String(i))},
    {layers:{flights:"true"}}, {quietHours:{start:"25:12",end:"05:59"}}, {renderQuality:"wrong"},
    {cameraFilter:{}}, {wallSeconds:NaN}, {wallLayout:"unknown"},{history:[point]},
    {history:[{...sample.history[0],positionStatus:"predicted"}]}, {history:[{...sample.history[0],details:{modelBased:true}}]},
    {fences:[{...zone,id:"bad-\ud800"}]}, {watchIds:["\udc01"]},
    {watchRecords:{ac1:{...point,kind:"countries",details:{iso3:"\udc02"}}}},
    {fences:[{...zone,lat:94}]}, {fences:[zone,zone]}, {alerts:[{...sample.alerts[0],lon:-181}]},
    {director:[{...scene,duration:90}]}, {director:[{...scene,date:"2023-02-29"}]}, {director:[scene,scene]},
    {cameras:[{...camera,details:{mode:"video",streamUrl:"https://a:b@example.org"}}]},
    {cameras:[{...camera,details:{mode:"video",streamUrl:"javascript:alert(1)"}}]},
    {imported:[point]}, {watchRecords:{ac1:{...point,url:"javascript:alert(1)"}}},
  ];
  const target = storage();
  for (const data of invalid) assert.throws(() => restoreWorkspace(target,make({...sample,...data})),undefined,JSON.stringify(data).slice(0,60));
  assert.equal(target.writes,0);
});
test("exact 10 MB is accepted, multibyte input over the byte limit fails, and notebook limits are enforced",() => {
  const text=make({note:"x".repeat(50000)});
  assert.equal(parseWorkspace(text.padEnd(backupLimit)).data.note.length,50000);
  assert.throws(()=>parseWorkspace(text.padEnd(backupLimit + 1)),/10 MB/);
  assert.throws(()=>parseWorkspace("🌍".repeat(2_500_001)),/10 MB/);
  assert.throws(()=>exportWorkspace(storage({"turboworld.note":"n".repeat(50001)})),/note/);
});
test("quota failure rolls back previous writes, including removed keys and raw notebook", () => {
  const prior={"turboworld.viewMode":'"3d"', "turboworld.clearMapStyle":'"satellite"', "turboworld.note":"before","unrelated":"xyz"};
  for (let at=1; at<10; at++) {
    const target=storage(prior);
    let n = 0;
    for (const key of ["setItem","removeItem"]) {
      const apply = target[key].bind(target);
      target[key] = (...args) => {if (++n === at) throw new Error("QuotaExceededError"); apply(...args);};
    }
    assert.throws(()=>restoreWorkspace(target,make(sample)),/preserved/);
    assert.deepEqual(Object.fromEntries(target.data), prior);
  }
});
test("storage rollback failure is disclosed and does not claim a successful restore",() => {
  const target = storage({"turboworld.note":"old","turboworld.viewMode":'"3d"'});
  target.setItem = () => {throw new Error("denied");};
  assert.throws(()=>restoreWorkspace(target,make({wallLayout:"grid"})), /rollback/);
});
test("backup uses buffered history and notebook without writing to the source",()=>{
  const source=storage({"turboworld.note":"old"});
  assert.deepEqual(parseWorkspace(exportWorkspace(source,{note:"draft",history:sample.history})).data,{note:"draft",history:sample.history});
  assert.equal(source.writes,0);
  assert.throws(()=>exportWorkspace(storage({"turboworld.history":"["})),/history/);
});
test("watch zones group aircraft independently and ignore modelled and imported positions",()=>{
  const second={...zone,id:"second"};
  const inputs = [point,{...point,id:"ac2"},{...point,id:"ac3",details:{imported:true}},{...point,id:"iss",details:{modelBased:true}}];
  const {alerts,seenIds}=evaluateAlerts(inputs,[zone,second]);
  assert.deepEqual(groupAlerts(alerts).map(g => g.map(x=>x.itemId)), [["ac1","ac2"],["ac1","ac2"]]);
  assert.equal(evaluateAlerts(inputs,[zone,second],seenIds).alerts.length,0);
  assert.equal(trackHistory([],inputs).length,2);
  assert.equal(groupAlerts([...alerts,{...alerts[0],kind:"earthquakes"}]).length,3);
});
test("Atlas projection and per-feed preferences round trip with type checks", () => {
  const options = {globe:true, freshOnly:false, autoScan:false, showFlightCoverage:true, compactFlightOpen:true, cameraFilter:"snapshots",
    cameraRegion:"all", flightFilter:"jets", explorerSorts:{flights:"speed",cameras:"nearest"}, explorerSaved:{events:true}};
  const store = storage();
  writeWorkspace(store, {atlasOptions:options});
  assert.deepEqual(parseWorkspace(exportWorkspace(store)).data.atlasOptions, options);
  for (const bad of [{flightFilter:"simulated"}, {globe:1}, {compactFlightOpen:"true"}, {explorerSaved:{events:1}},
                     {explorerSorts:{flights:"unknown"}}, {unknown:false}]) {
    assert.throws(() => parseWorkspace(make({atlasOptions:bad})));
  }
});
test("a buffered copy cannot hide damaged persisted history during export", () => {
  assert.throws(() => exportWorkspace(storage({"turboworld.history":"["}),{history:[]}), /history/);
  assert.throws(() => exportWorkspace(storage({"turboworld.note":"a".repeat(50001)}),{note:""}), /note/);
});

test("a pagehide flush respects another tab's save, restore or deletion", () => {
  const source = storage();
  const first = openHistoryStore(() => source);
  const second = openHistoryStore(() => source);
  assert.deepEqual(first.load(), []);
  assert.deepEqual(second.load(), []);
  assert.equal(first.flush(sample.history), "saved");
  assert.equal(second.flush([]), "changed");
  assert.deepEqual(JSON.parse(source.getItem("turboworld.history")), sample.history);
  restoreWorkspace(source,make({history:[]}));
  assert.equal(first.flush(sample.history), "changed");
  assert.equal(source.getItem("turboworld.history"), "[]");
  assert.deepEqual(first.load(), []);
  second.clear();
  assert.equal(first.flush(sample.history), "changed");
  assert.equal(source.getItem("turboworld.history"), null);
  assert.equal(second.flush(sample.history), "saved");
});

test("corrupt history stays intact both at startup and after edits during an open session", () => {
  const source = storage();
  const history = openHistoryStore(() => source);
  history.load();
  for (const raw of ['[', '{"kind":"flights"}', '[{"id":"malformed"}]']) {
    source.setItem("turboworld.history", raw);
    assert.equal(history.flush(sample.history), "changed");
    assert.deepEqual(history.load(), []);
    assert.equal(history.flush(sample.history), "damaged");
    assert.equal(source.getItem("turboworld.history"), raw);
    history.clear();
    assert.equal(history.flush(sample.history), "saved");
  }
  const denied = openHistoryStore(() => { throw new Error("SecurityError"); });
  assert.deepEqual(denied.load(), []);
  assert.equal(denied.flush([]), "damaged");
});

test("history retries the original version after a storage quota error", () => {
  const source = storage();
  const history = openHistoryStore(() => source);
  history.load();
  const write = source.setItem;
  source.setItem = () => { throw new Error("quota"); };
  assert.equal(history.flush(sample.history), "unavailable");
  assert.equal(source.getItem("turboworld.history"), null);
  source.setItem = write;
  assert.equal(history.flush(sample.history), "saved");
  const before = source.writes;
  assert.equal(history.flush(sample.history), "saved");
  assert.equal(source.writes, before);
});

test("background watchlist and zone updates cannot overwrite damaged local records", () => {
  for (const key of ["watchIds","watchRecords","alerts","seenAlerts"]) {
    const target = storage({["turboworld."+key]:"["});
    assert.throws(()=>writeWorkspace(target, {note:"safe", [key]:sample[key]}),/Unable to read stored/);
    assert.equal(target.writes,0);
    assert.equal(target.getItem("turboworld."+key),"[");
    restoreWorkspace(target,make(sample));
    assert.deepEqual(parseWorkspace(exportWorkspace(target)).data, sample);
  }
});

test("point edits preserve saved copies and reject concurrent or damaged imports", () => {
  const memory = storage({"turboworld.watchIds": '["other"]'});
  const old = sample.imported[0];
  const current = [asImportedPoint(old)];
  memory.setItem("turboworld.imported",JSON.stringify([old]));
  assert.throws(() => writeImports(memory, [], []), /another tab/);
  assert.equal(JSON.parse(memory.getItem("turboworld.imported")).length, 1);
  writeImports(memory, current, []);
  assert.equal(memory.getItem("turboworld.imported"), "[]");
  assert.equal(memory.getItem("turboworld.watchIds"), '["other"]');
  memory.setItem("turboworld.imported", "{");
  assert.throws(() => writeImports(memory, [], current), /Unable to read/);
  assert.equal(memory.getItem("turboworld.imported"), "{");
  const marker = asImportedPoint({ ...point, details: { imported: true, speed: 320 } });
  assert.equal(marker.kind, "custom");
  assert.deepEqual(marker.details, { imported: true });
});

test("zone shortcuts persist and clean only markers belonging to removed zones", () => {
  const db = storage();
  const other = {...zone, id:"second:zone"};
  const ids = ["zone:f1","second%3Azone:f2"];
  writeZones(db, [], [zone,other], []);
  writeWorkspace(db, {seenAlerts:ids});
  assert.deepEqual(writeZones(db,[zone,other],[other],ids),["second%3Azone:f2"]);
  assert.deepEqual(JSON.parse(db.getItem("turboworld.fences")),[other]);
  assert.deepEqual(JSON.parse(db.getItem("turboworld.seenAlerts")),["second%3Azone:f2"]);
  assert.throws(() => writeZones(db, [zone], [], ids), WorkspaceChanged);
  assert.throws(() => writeZones(db, [other], Array(501).fill(zone), []), /make room/);
  assert.deepEqual(JSON.parse(db.getItem("turboworld.fences")),[other]);
});

test("a stale tab cannot replace newer saved items, alerts, camera slots or notes", () => {
  const db = storage();
  const original = {wallIds:null,watchIds:[],watchRecords:{},cameras:[],note:"",fences:[],alerts:[],seenAlerts:[]};
  checkWorkspaceEdit(db,original);
  writeWorkspace(db,sample);
  for (const [key,old] of Object.entries(original)) {
    assert.throws(() => checkWorkspaceEdit(db,{[key]:old}),WorkspaceChanged);
    checkWorkspaceEdit(db,{[key]:sample[key]});
  }
  db.setItem("turboworld.fences","invalid");
  assert.throws(() => writeZones(db, [], [zone], []), /No data was replaced/);
  assert.equal(db.getItem("turboworld.fences"),"invalid");
});
