import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpstream, loadFeed } from '../api/feed.js';

const clock = Date.parse('2026-12-21T00:53:48Z');
const feature = (properties, coordinates = [24.5,60.1]) => ({
  type: 'Feature', geometry: {type: 'Point', coordinates},
  properties: { mmsi: 230000001, timestampExternal: clock - 12_000, ...properties },
});
const positions = (features, at = clock) => ({
  type: 'FeatureCollection', dataUpdatedTime: new Date(at).toISOString(), features,
});

function load(data, names = [], opts = {}) {
  const request = async url => {
    if (url.endsWith('/locations')) return data;
    if (names instanceof Error) throw names;
    return names;
  };
  return loadFeed('ships', {}, { storage:new Map(), now:()=>clock, request, ...opts });
}

test('AIS uses receipt time, ship MMSI, actual course and speed, and the newest position only', async () => {
  const result = await load(positions([
    feature({sog:0,cog:91.2,heading:78}),
    feature({timestampExternal:clock-20_000}, [22,59]),
    feature({mmsi: 990000001}), feature({mmsi:null}),
    feature({mmsi: 230000002, timestampExternal:clock-901_000}),
    feature({mmsi: 230000003, timestampExternal:undefined,timestamp:23}),
    feature({mmsi: 230000004, timestampExternal:clock+60_000}),
    feature({mmsi: 230000005}, [181,91]), feature({mmsi: 230000006}, [0,0]),
    feature({mmsi: 230000007}, [null,61]),
  ]),[{mmsi:230000001,name:' Vessel@@',callSign:' ABC '}]);
  assert.equal(result.items.length,1);
  const [item] = result.items;
  assert.equal(item.title, 'Vessel');
  assert.equal(item.details.callSign,'ABC');
  assert.equal(item.details.course,91.2);
  assert.equal(item.details.heading,78);
  assert.equal(item.details.speed,0);
  assert.equal(item.time, new Date(clock-12_000).toISOString());
  assert.equal(item.lon,24.5);
  assert.equal(result.partial,false);
});
test('AIS unavailable telemetry and failed metadata retain real positions without guessed fields', async () => {
  const result = await load(positions([feature({sog:102.3, cog:360, heading:511})]),new Error('outage'));
  assert.equal(result.partial,true);
  assert.equal(result.items[0].title,'MMSI 230000001');
  const d=result.items[0].details;
  assert.equal(d.course,null);
  assert.equal(d.heading,null);
  assert.equal(d.speed,null);
});
test('stale, malformed and wholly invalid AIS feeds fail while valid empty coverage remains empty', async () => {
  await assert.rejects(load(positions([],clock-901_000)), /stale/);
  await assert.rejects(load({}), /Missing/);
  await assert.rejects(load(positions([feature({timestampExternal:1})])), /recent/);
  assert.deepEqual((await load(positions([]))).items,[]);
});
test('Fintraffic requests are fixed, identified, compressed and shared for one minute', async () => {
  const calls = [];
  let now = clock;
  const request = createUpstream({now:()=>now,fetchRequest:async (url,init) => {
    calls.push(url);
    assert.equal(new URL(url).origin,'https://meri.digitraffic.fi');
    assert.equal(init.headers['Accept-Encoding'],'gzip');
    assert.match(init.headers['Digitraffic-User'],/TurboWorld/);
    assert.equal(init.redirect,'error');
    return Response.json(url.endsWith('locations') ? positions([feature({})]) : [{mmsi:230000001,name:'Vessel'}]);
  }});
  const storage = new Map();
  const run = () => loadFeed('ships',{url:'https://example.invalid'},{storage,request,now:()=>now});
  await Promise.all([run(),run()]);
  now += 59_999;
  await run();
  assert.equal(calls.length,2);
  now++;
  await run();
  assert.equal(calls.length,4);
});
