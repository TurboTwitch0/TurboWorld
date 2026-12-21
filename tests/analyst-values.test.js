import test from 'node:test';
import assert from 'node:assert/strict';
import { byReading, meanSpeedKnots, numeric, speedKnots, strongestQuake } from '../src/analystValues.js';

test('an unknown magnitude is distinct from zero and sorts after negative readings', () => {
  const rows = [null, -1.2, undefined, -0.5].map(magnitude => ({details:{magnitude}}));
  assert.equal(strongestQuake(rows), rows[3]);
  assert.equal(strongestQuake([rows[0]]), undefined);
  assert.deepEqual(rows.map(row => numeric(row.details.magnitude)).sort(byReading), [-0.5,-1.2,undefined,undefined]);
  assert.equal(byReading(undefined, undefined), 0);
  assert.equal(byReading(undefined, 0), 1);
  assert.equal(byReading(-0.2, undefined), -1);
});

test('mean ground speed excludes missing telemetry, counts a stop and preserves units', () => {
  const rows = [null, undefined, '', '0', NaN, Infinity].map(speed => ({details:{speed}}));
  assert.equal(meanSpeedKnots(rows), undefined);
  rows.push({details:{speed:0}}, {details:{speed:200}});
  assert.equal(meanSpeedKnots(rows), 100);
  assert.equal(speedKnots({kind:'iss', details:{velocity:1852}}), 1000);
});
