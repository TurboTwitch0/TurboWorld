import { pollInterval, cacheHeader, feedCacheMs } from "../lib/feedTiming.js";
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeFeedResult, nextFeedAttempt, sameFeedCenter, retryDelayMs, newestSelection, partialFeedNote, missedRefresh, olderSnapshot } from '../src/feed-state.js';

const observed = { status:'live', items:[{id:'real-observed-flight',lat:40.7,lon:-74,time:'2026-11-16T15:00:00Z'}], source:'Provider', updatedAt:'2026-11-16T15:00:01Z', center:{lat:40.7,lon:-74} };
test('a new fetch cannot roll back the underlying provider timestamp for the same source', () => {
  const prior = {...observed, providerUpdatedAt: '2026-11-16T15:00:00Z'};
  const older = {...observed, updatedAt:'2026-11-16T15:00:10Z', providerUpdatedAt:'2026-11-16T14:59:30Z'};
  assert.ok(olderSnapshot(prior,older));
  assert.equal(mergeFeedResult(prior,older).stale,true);
  const outage = {...older, status:"unavailable", stale:true, items:[{...observed.items[0],lon:0}]};
  assert.equal(mergeFeedResult(prior,outage).items,prior.items);
  assert.equal(olderSnapshot(prior,{...older,source:"Other source"}),false);
  assert.equal(olderSnapshot(prior,{...older,providerUpdatedAt:undefined}),false);
  assert.equal(olderSnapshot({updatedAt:1700000023000},{updatedAt:1700000022000}),true);
  assert.equal(olderSnapshot(undefined,older),false);
});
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

test('the API coordinate precision scopes every last-known regional observation', () => {
  assert.equal(sameFeedCenter({lat:40.7004,lon:-74}, observed.center),true);
  assert.equal(sameFeedCenter({lat:40.7006,lon:-74}, observed.center),false);
  assert.equal(sameFeedCenter(undefined, undefined),false);
  const nearby = {status:"unavailable",items:[],center:{lat:40.701,lon:-74}};
  assert.equal(mergeFeedResult(observed,nearby),nearby);
});

test('cadence matches successful fast feeds and gives failed providers increasing rest', () => {
  const when = (failures, finished=250, retryAfter=0) =>
    nextFeedAttempt({started:0,finished,interval:8000,failures,retryAfter});
  assert.equal(when(0),8_000);
  assert.equal(when(0,9_000),10_000);
  assert.deepEqual([1,2,3,4,5,6].map(n=>when(n)),[10_000,20_000,40_000,80_000,120_000,120_000]);
  assert.equal(when(1,9_000),10_000);
  assert.equal(when(2,250,180_000),180_000);
});

test("manual and automatic retry headers respect delta seconds and HTTP dates without unbounded waits", () => {
  const now=Date.parse("2026-12-02T18:50:00Z");
  assert.equal(retryDelayMs("10",now),10_000);
  assert.equal(retryDelayMs("Wed, 02 Dec 2026 18:51:00 GMT",now),60_000);
  assert.equal(retryDelayMs("5000",now),3_600_000);
  for (const v of ["-4","0","",null,"bad","2.5","Wed, 02 Dec 2026 12:00:00 GMT"]) {
    assert.equal(retryDelayMs(v,now),0);
  }
});

test("a cached response with an older successful fetch time cannot roll the same scan back", () => {
  const incoming = { ...observed, items: [], updatedAt: '2026-11-16T14:59:59Z' };
  const retained = mergeFeedResult(observed, incoming);
  assert.equal(retained.items, observed.items);
  assert.equal(retained.stale, true);
  assert.match(retained.error, /older/);
  assert.equal(mergeFeedResult(observed, { ...incoming, center:{lat:0,lon:0} }).items.length, 0);
  assert.equal(mergeFeedResult(retained, observed), observed);
});

test('followed selections refuse regressions and still allow corrections and new reports', () => {
  for (const kind of ['flights', 'quotes', 'iss']) {
    const item = { ...observed.items[0], kind };
    for (const time of [undefined, null, 'invalid', '2026-11-16T14:59:59Z']) {
      assert.equal(newestSelection(item, { ...item, time }), item);
    }
    const later = { ...item, time:'2026-11-16T15:00:05Z' };
    assert.equal(newestSelection(item, later), later);
    assert.equal(newestSelection(later, { ...later, id:'unrelated' }), later);
    assert.equal(newestSelection(item, undefined), item);
    assert.equal(newestSelection({ ...item, time:null }, item), item);
  }
});

test('partial lists name missing market instruments and count successful camera listings', () => {
  assert.equal(partialFeedNote({partial:true, unavailableSymbols:['BTC'], incompleteSymbols:['SOL']}),
    'No quote for BTC. Some fields missing for SOL.');
  assert.equal(partialFeedNote({partial:true, sourceStatuses:[{status:'ok'}, {status:'unavailable'}]}),
    '1 of 2 camera lists loaded.');
  assert.equal(partialFeedNote({partial:true, stale:true}), '');
  assert.equal(partialFeedNote(observed), '');
});

test('an idle snapshot is visibly held until the next refresh, independently of event dates', () => {
  const fetched = Date.parse(observed.updatedAt);
  assert.equal(missedRefresh(observed, 8_000, fetched + 26_000), false);
  assert.equal(missedRefresh(observed, 8_000, fetched + 26_001), true);
  assert.equal(missedRefresh(observed, 60_000, fetched + 130_000), false);
  assert.equal(missedRefresh(observed, 60_000, fetched + 130_001), true);
  assert.equal(missedRefresh({...observed, status:'unavailable'}, 8_000, fetched + 135_000), false);
  assert.equal(missedRefresh({...observed, stale:true}, 8_000, fetched + 135_000), false);
});

test("returning to local readings after sleep checks API age, independently of model or publication dates", () => {
  const now = Date.UTC(2026, 11, 28, 12);
  for (const missing of [undefined, {}, {updatedAt:null}, {updatedAt:"invalid"}])
    assert.equal(missedRefresh(missing, 300_000, now), false);
  assert.equal(missedRefresh({updatedAt:now-300_000, providerUpdatedAt:"2001-01-01"}, 300_000, now), false);
  const cached = {updatedAt:new Date(now-12*3600_000).toISOString(), status:"available", cached:true};
  assert.equal(missedRefresh(cached, 300_000, now), true);
  assert.equal(missedRefresh(cached, 3600_000, now), true);
});

test("valid 4-minute BBC snapshots stay available through the next scheduled update", () => {
  const received = Date.parse(observed.updatedAt);
  assert.equal(pollInterval("news"), 300_000);
  assert.equal(missedRefresh(observed, pollInterval("news"), received + 240_000), false);
  assert.equal(missedRefresh(observed, pollInterval("news"), received + 610_001), true);
  for (const [kind, lifetime] of Object.entries(feedCacheMs)) {
    assert.ok(pollInterval(kind) >= lifetime);
  }
  assert.equal(pollInterval("quotes"), 60_000);
  assert.equal(pollInterval("flights"), 8_000);
  assert.equal(pollInterval("iss"), 8_000);
});

test("shared caches cannot renew an already cached response for its full lifetime", () => {
  const cached = { ...observed, cached: true };
  const at = Date.parse(observed.updatedAt);
  const lifetime = (ttl, elapsed) => cacheHeader(cached, ttl, at + elapsed);
  assert.match(lifetime(5_000, 3_200), /s-maxage=1,/);
  assert.match(lifetime(5_000, 6_000), /s-maxage=0,/);
  assert.match(lifetime(300_000, 240_000), /s-maxage=60,/);
  assert.match(lifetime(60_000, -5_000), /s-maxage=60,/);
  assert.match(cacheHeader({cached:true}, 60_000), /s-maxage=0,/);
});
