import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conflictObservations, corridorObservations } from '../src/regionalData.js';
const read = name => JSON.parse(readFileSync(new URL('../public/'+name,import.meta.url)));
const cables = read('reference/cables.json');
const conflict = read('reference/conflict.json');

test('country estimates include only measured years and matching Natural Earth country labels', () => {
  const countries = read('countries.geojson').features.map(f => ({
    ...f.properties, title:f.properties.name, details:f.properties,
  }));
  const rows = conflictObservations(conflict,countries);
  assert.equal(rows.length, Object.keys(conflict.counts).length);
  for (const row of rows) {
    const country = countries.find(item => item.iso3 === row.details.iso3);
    assert.equal(row.lat,country.lat);
    assert.equal(row.lon,country.lon);
    assert.equal(row.time,undefined);
    assert.equal(row.details.year,conflict.year);
    assert.equal(row.details.battleRelatedDeaths,conflict.counts[country.iso3]);
  }
  const zero = conflictObservations({year:2023, counts:{FJI:0,USA:null,CAN:-1,DEU:'5'}}, countries);
  assert.equal(zero.length,1);
  assert.equal(zero[0].details.battleRelatedDeaths,0);
});

test('EMODnet reference contains coarse, valid paths, unique groups and original attribution', () => {
  const rows = corridorObservations(cables);
  assert.equal(rows.length,6);
  assert.equal(new Set(rows.map(row=>row.id)).size,rows.length);
  assert.match(cables.source,/Cogea Srl/);
  for (const source of [conflict,cables]) assert.equal(source.license,'https://creativecommons.org/licenses/by/4.0/');
  for (const f of cables.features) {
    for (const line of f.geometry.coordinates) {
      for (let i=1;i<line.length;i++) {
        assert.notDeepEqual(line[i],line[i-1]);
        assert.ok(Math.abs(line[i][0]-line[i-1][0])<180);
      }
    }
  }
  const invalid = structuredClone(cables);
  invalid.features[0].geometry.coordinates[0][0] = [4.0001,53];
  assert.throws(()=>corridorObservations(invalid),/geometry/);
  assert.throws(()=>corridorObservations({}),/overview/);
});
