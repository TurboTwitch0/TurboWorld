import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeFeedResult } from '../src/feed-state.js';

const observed = { status:'live', items:[{id:'real-observed-flight',lat:40.7,lon:-74,time:'2026-11-16T15:00:00Z'}], source:'Provider', updatedAt:'2026-11-16T15:00:01Z', center:{lat:40.7,lon:-74} };
test('same-region outages retain original received positions and timestamps as stale',()=>{
 const next=mergeFeedResult(observed,{status:'unavailable',items:[],updatedAt:'2026-11-16T15:00:08Z',center:{lat:40.7,lon:-74},error:'Source unavailable'});
 assert.equal(next.items,observed.items);assert.equal(next.updatedAt,observed.updatedAt);assert.equal(next.lastAttemptAt,'2026-11-16T15:00:08Z');assert.equal(next.stale,true);assert.equal(next.status,'unavailable');
});
test('failed region switch never presents previous-region aircraft as new-region data',()=>{
 const failed={status:'unavailable',items:[],center:{lat:35.68,lon:139.76},updatedAt:'2026-11-16T15:00:08Z'};
 assert.equal(mergeFeedResult(observed,failed),failed);
});
test('unknown regional provenance does not retain potentially wrong-region data',()=>{
 const failed={status:'unavailable',items:[],center:{lat:35.68,lon:139.76}};
 assert.equal(mergeFeedResult({...observed,center:undefined},failed),failed);
});
test('genuine empty successful region and unlocated last-good feeds preserve their meaning',()=>{
 const empty={status:'live',items:[],center:{lat:0,lon:0}};assert.equal(mergeFeedResult(observed,empty),empty);
 const news={status:'live',items:[{id:'actual-headline'}],updatedAt:'2026-11-16T15:00:00Z'};
 const stale=mergeFeedResult(news,{status:'unavailable',items:[],updatedAt:'2026-11-16T15:02:00Z'});assert.equal(stale.items,news.items);assert.equal(stale.stale,true);
});

test('an outage keeps the newer same-region snapshot and the actual retry timestamp', () => {
  const cached = {
    ...observed,
    status: 'unavailable',
    stale: true,
    items: [{ ...observed.items[0], lon: -73.99, time: '2026-11-16T15:00:05Z' }],
    updatedAt: '2026-11-16T15:00:06Z',
    lastAttemptAt: '2026-11-16T15:00:11Z',
  };
  assert.deepEqual(mergeFeedResult(observed, cached), { ...cached, error: undefined });
  const older = mergeFeedResult({ ...observed, updatedAt: '2026-11-16T15:00:07Z' }, cached);
  assert.equal(older.items, observed.items);
  assert.equal(older.lastAttemptAt, cached.lastAttemptAt);
});
