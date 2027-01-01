import assert from "node:assert/strict";
import test from "node:test";
import { datedPlaylistRestart, bufferedLiveTarget, bufferedRecoveryTarget, exhaustedStreamDelay, interruptedLiveRetry, operatorDeadline, recentSegments, shortLiveWindow, streamDeadline, streamRetry } from "../src/streamRetry.js";

test("a programme restart requires newer, advancing dates on two lower-numbered live windows", () => {
  const now = Date.now() - 300_000;
  const feed = (sn, t) => ({ live:true, fragments:[0,1,2].map(index => ({
    sn:sn + index, rawProgramDateTime:new Date(now + (t + index) * 4000).toISOString(),
  })) });
  const check = datedPlaylistRestart();
  assert.equal(check(0, feed(22, 0)), false);
  assert.equal(check(0, feed(23, 1)), false);
  assert.equal(check(0, feed(0, 8)), false);
  assert.equal(check(0, feed(0, 8)), false, "cached response");
  assert.equal(check(0, feed(1, 9)), true);
  assert.equal(check(0, feed(2, 10)), false, "the same restart is reported once");
  for (const middle of [
    feed(1, -30), feed(21, 1), feed(22, 0), feed(0, 9999),
    { ...feed(0, 7), live:false }, { ...feed(0, 7), partTarget:1 },
    { live:true, fragments:[] },
    { live:true, fragments:[{ sn:2, programDateTime:now + 20000 }] },
  ]) {
    const track = datedPlaylistRestart();
    assert.equal(track(0, feed(22, 0)), false);
    assert.equal(track(0, middle), false);
    assert.equal(track(0, feed(1, 9)), false);
  }
  const switched = datedPlaylistRestart();
  assert.equal(switched(0, feed(22, 0)), false);
  assert.equal(switched(0, feed(0, 8)), false);
  assert.equal(switched(1, feed(1, 9)), false);
});

test("a snapshot cooldown is shared across players until the latest deadline for that image", () => {
  const url = "https://example.org/camera.jpg";
  assert.equal(operatorDeadline(url, 200, "99", 500), 0);
  assert.equal(operatorDeadline(url, 503, null, 500), 0);
  assert.equal(operatorDeadline(url, 503, "90", 500), 90500);
  assert.equal(operatorDeadline(url, 429, null, 1000), 90500);
  assert.equal(streamDeadline(url + "?view=2", 1100), 0);
  assert.equal(streamDeadline(url, 90499), 90500);
  assert.equal(streamDeadline(url, 90500), 0);
  assert.equal(operatorDeadline(url, 429, null, 91000), 151000);
  assert.equal(streamDeadline(url, 151000), 0);
});

test("an interrupted native stream needs live evidence and gets at most two delayed attempts", () => {
  assert.equal(interruptedLiveRetry({live:false, attempts:0}, 0), undefined);
  for (const [attempts, delay] of [[0,15000], [1,60000]]) {
    const state = {live:true, attempts};
    const plan = interruptedLiveRetry(state, 1000);
    assert.deepEqual(plan, {until: 1000+delay, operator:false, auto:true});
    assert.deepEqual(streamRetry("road", {fatal:true}, state, 1000), plan);
  }
  assert.equal(interruptedLiveRetry({live:true, attempts:2}, 1000), undefined);
});

test("only ordinary three-segment live windows need an extra segment behind the playhead", () => {
  const fragments = [0,2,4].map(start=>({start, duration:2}));
  const stream = {live:true,targetduration:2,fragments};
  assert.equal(shortLiveWindow(stream),true);
  for (const change of [
    {live:false}, {startTimeOffset:0}, {startTimeOffset:-5}, {partTarget:.3}, {holdBack:6},
    {fragments:fragments.slice(1)}, {fragments:fragments.concat({start:6,duration:2})},
    {fragments:fragments.map(f=>({...f,gap:true}))}, {targetduration:5},
  ]) assert.equal(shortLiveWindow({...stream,...change}),false);
});

test("a padded target duration need not put the playhead at the expiring edge", () => {
  function choose(targetduration, durations, options={}) {
    let start = 0;
    const fragments = durations.map(duration => {
      const clip = {duration, start};
      start += duration;
      return clip;
    });
    return shortLiveWindow({live:true, targetduration, fragments, ...options});
  }
  assert.equal(choose(7,[5,4.999,5]),true);
  assert.equal(choose(9,[6,4,6]),true);
  assert.equal(choose(9,[4,6,4]),true);
  assert.equal(choose(10,[5,5,5]),false); // no reserve beyond one reload
  assert.equal(choose(8,[8,4,5]),false);  // too little relative to the longest segment
  assert.equal(choose(7,[5,Infinity,5]),false);
  assert.equal(choose(7,[5,5,5],{holdBack:15}),false);
  assert.equal(choose(7,[5,5,5],{partTarget:1}),false);
  assert.equal(choose(7,[5,5,5],{startTimeOffset:0}),false);
});

const now = Date.UTC(2026, 11, 28, 1);
const first = { live:false, attempts:0 };
const live = { live:true, attempts:0 };
const error = (code, headers = "") => ({
  fatal:true, response:{ code }, networkDetails:{ getAllResponseHeaders:() => headers },
});

test("a reconnect cannot turn repeated HLS segments into new live footage", () => {
  const session = recentSegments();
  const first = session.begin();
  for (const sn of [306,307,308]) {
    first.select({ sn, cc:0 });
    assert.equal(first.progressed(), true);
    assert.equal(first.progressed(), true);
  }
  const again = session.begin();
  assert.equal(again.progressed(), false);
  for (const sn of [306,307,308]) {
    again.select({ sn, cc:0 });
    assert.equal(again.progressed(), false);
  }
  again.select({ sn:309, cc:0 });
  assert.equal(again.progressed(), true);
  again.select({ sn:310, cc:0, programDateTime:now });
  assert.equal(again.progressed(), true);
  const restart = session.begin();
  restart.select({ sn:1, cc:1, programDateTime:now });
  assert.equal(restart.progressed(), false, "same program time after renumbering");
  restart.select({ sn:1, cc:1, programDateTime:now+5000 });
  assert.equal(restart.progressed(), true);
});

test("quick reconnect skips played segments, gaps and failed starts without declaring playback", () => {
  const session = recentSegments();
  const playing = session.begin();
  const fragments = Array.from({ length: 6 }, (_, i) => ({ sn: 100 + i, cc: 1, start: i*4, duration: 4 }));
  const window = { live: true, fragments };
  const failed = new Set();
  assert.equal(playing.afterReplay(window, 3, failed), undefined);
  playing.select(fragments[3]);
  assert.equal(playing.progressed(), true);
  const resumed = session.begin();
  assert.equal(resumed.afterReplay(window, 3, failed), fragments[4]);
  assert.equal(resumed.afterReplay(window, 4, failed), undefined);
  assert.equal(resumed.progressed(), false);
  fragments[4].gap = true;
  assert.equal(resumed.afterReplay(window, 3, failed), fragments[5]);
  failed.add(105);
  assert.equal(resumed.afterReplay(window, 3, failed), undefined);
  resumed.select(fragments[3]);
  assert.equal(resumed.progressed(), false);
});

test("reconnect respects program time, explicit offsets and operator latency", () => {
  const session = recentSegments();
  const playing = session.begin();
  playing.select({sn:88, cc:0, programDateTime:now});
  assert.equal(playing.progressed(), true);
  const check = session.begin();
  const fragments = [0,1,2].map(i => ({sn:i, cc:2, start:i*3, duration:3, programDateTime:now+i*3000}));
  const window = {live:true, fragments};
  assert.equal(check.afterReplay(window, 0, new Set()), fragments[1]);
  for (const rule of [{live:false},{holdBack:3},{partTarget:.4},{startTimeOffset:0},{startTimeOffset:-5}])
    assert.equal(check.afterReplay({...window,...rule}, 0, new Set()), undefined);
});

test("a paused player can rejoin only a buffered range inside the latest live window", () => {
  const old = { length:1, start:()=>60, end:()=>92 };
  const gap = { length:2, start:i=>i===0?60:171, end:i=>i===0?92:183 };
  assert.equal(bufferedLiveTarget(old, 160, 178), undefined);
  assert.equal(bufferedLiveTarget(gap, 182.8, 178), undefined);
  assert.equal(bufferedLiveTarget(gap, 160, 178), 178);
  assert.equal(bufferedLiveTarget(gap, 160, 151), 171.05);
  assert.equal(bufferedLiveTarget(gap, 160, 190), 182.75);
  assert.equal(bufferedLiveTarget(gap, 160, null), 181);
});

test("a stopped decoder can only seek forward inside a contiguous, current, well buffered window", () => {
  const gap = { length:2, start:i=>i===0?60:171, end:i=>i===0?92:183 };
  assert.equal(bufferedRecoveryTarget(gap, 176, 170, 179), 179);
  assert.equal(bufferedRecoveryTarget(gap, 180, 170, 189), 182);
  for (const time of [90, 104, 170, 181, 190, NaN])
    assert.equal(bufferedRecoveryTarget(gap, time, 60, 190), undefined);
  assert.equal(bufferedRecoveryTarget(gap, 176, 180, 182), undefined);
  for (const sync of [null, undefined, NaN, Infinity, 171, 176.5])
    assert.equal(bufferedRecoveryTarget(gap, 176, 170, sync), undefined);
});

test("reopening an exhausted live window waits for the next segment and leaves buffered data alone", () => {
  const buffered = { length:2, end:n=>n===0 ? 2 : 15 };
  assert.equal(exhaustedStreamDelay(buffered,2,2), 20000);
  assert.equal(exhaustedStreamDelay(buffered,14.9,2), 8000);
  assert.equal(exhaustedStreamDelay(buffered,15,12), 13000);
  for (const target of [0, 60, NaN]) assert.equal(exhaustedStreamDelay({ length:0 },15,target),20000);
});

test("operator deadlines cover nonfatal playlist errors and survive a reopened source", () => {
  const url = "https://example.org/live.m3u8";
  const data = error(503, "Content-Length: 0\r\nrEtRy-aFteR: 18\r\n");
  data.fatal = false;
  assert.deepEqual(streamRetry(url, data, live, now), { until:now+18000, auto:true, operator:true });
  assert.equal(streamDeadline(url, now+15000), now+18000);
  assert.equal(streamDeadline("https://example.org/elsewhere.m3u8", now), 0);
  assert.equal(streamRetry(url, error(503,"Retry-After: 1"), first, now+1000).until, now+18000);
  assert.equal(streamDeadline(url, now+18000), 0);
});

test("HTTP dates and unexposed rate limits keep their cooldown after two retries", () => {
  const data = { fatal:true, networkDetails:new Response("", {
    status:429, headers:{ "Retry-After":new Date(now+90000).toUTCString() },
  }) };
  assert.deepEqual(streamRetry("camera-a", data, { live:true, attempts:2 }, now, now),
    { until:now+90000, auto:false, operator:true });
  const aborted = error(429);
  aborted.networkDetails.getAllResponseHeaders = () => { throw new Error("XHR cancelled"); };
  assert.equal(streamRetry("camera-b", aborted, first, now).until, now+60000);
});

test("an operator's HTTP date is converted to an elapsed deadline just once", t => {
  let wall = now, elapsed = 72000;
  t.mock.method(performance, "now", () => elapsed);
  t.mock.method(Date, "now", () => wall);
  const url = "https://example.org/test-clock.m3u8";
  const data = error(503, "Retry-After: " + new Date(wall + 30_000).toUTCString());
  assert.equal(streamRetry(url, data, live).until, 102000);
  wall += 3_600_000;
  elapsed += 29999;
  assert.equal(streamDeadline(url), 102000);
  wall -= 7_200_000;
  elapsed++;
  assert.equal(streamDeadline(url), 0);
});

test("a live stream gets at most two delayed network retries, never on a refusal or a missing playlist", () => {
  for (const code of [400,401,403,404,410,451]) assert.equal(streamRetry("source", error(code), live, now), undefined);
  for (const code of [0,408,500,502,503,504]) {
    const data = error(code);
    assert.equal(streamRetry("source", data, first, now), undefined);
    assert.equal(streamRetry("source", { ...data, fatal:false }, live, now), undefined);
    assert.equal(streamRetry("source", data, live, now).until, now+15000);
    assert.equal(streamRetry("source", data, { ...live, attempts:1 }, now).until, now+60000);
    assert.equal(streamRetry("source", data, { ...live, attempts:2 }, now), undefined);
  }
});
