import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { countriesMetadata, countryObservations, countryFeatureToObservation, COUNTRY_DATA_SOURCE } from '../src/countries.ts';

const collection = JSON.parse(await readFile(new URL('../public/countries.geojson', import.meta.url), 'utf8'));

test('country geometry is complete, bounded and composed of closed polygons', () => {
  assert.equal(collection.type, 'FeatureCollection');
  assert.equal(collection.features.length, COUNTRY_DATA_SOURCE.featureCount);
  const ids = new Set();
  let positions = 0;
  for (const feature of collection.features) {
    assert.ok(!ids.has(feature.id), `Duplicate country ID ${feature.id}`);
    ids.add(feature.id);
    assert.match(feature.properties.iso3, /^[A-Z]{3}$/);
    assert.equal(feature.id, `country-${feature.properties.iso3}`);
    assert.equal(feature.properties.name.length > 0, true);
    const geometry = feature.geometry;
    assert.ok(['Polygon', 'MultiPolygon'].includes(geometry.type));
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const polygon of polygons) {
      assert.ok(polygon.length > 0);
      for (const ring of polygon) {
        assert.ok(ring.length >= 4);
        assert.deepEqual(ring[0], ring.at(-1), `Unclosed ring: ${feature.properties.name}`);
        for (const [longitude, latitude] of ring) {
          assert.ok(Number.isFinite(longitude) && Math.abs(longitude) <= 180);
          assert.ok(Number.isFinite(latitude) && Math.abs(latitude) <= 90);
          positions++;
        }
      }
    }
  }
  assert.ok(positions > 10000, 'Full reference geometry was retained');
});

test('search metadata matches every geometry and retains estimate dates and USD units', () => {
  assert.equal(countriesMetadata.length, collection.features.length);
  assert.equal(countryObservations.length, collection.features.length);
  const byId = new Map(countriesMetadata.map(country => [country.id, country]));
  for (const feature of collection.features) {
    const country = byId.get(feature.id);
    assert.deepEqual(country, feature.properties);
    assert.ok(country.populationEstimate > 0);
    assert.ok(country.populationYear >= 2000 && country.populationYear <= new Date().getUTCFullYear());
    assert.ok(country.gdpEstimate > 0);
    assert.ok(country.gdpYear >= 2000 && country.gdpYear <= new Date().getUTCFullYear());
    const card = countryFeatureToObservation(feature);
    assert.equal(card.id, feature.id);
    assert.equal(card.kind, 'countries');
    assert.equal(card.details.gdpEstimateUnit, 'USD');
    assert.match(card.description, /historical estimates/);
  }
  const us = byId.get('country-USA');
  assert.equal(us.iso2, 'US');
  assert.equal(us.gdpYear, 2019);
  assert.ok(us.gdpEstimate > 20_000_000_000_000, 'GDP_MD was converted from million USD');
});

test('non-ISO fallback codes stay explicitly identified and missing ISO2 values are null', () => {
  const fallbacks = countriesMetadata.filter(country => country.codeType === 'natural-earth');
  assert.deepEqual(fallbacks.map(country => country.code).sort(), ['CYN', 'KOS', 'SOL']);
  assert.equal(fallbacks.find(country => country.code === 'CYN').iso2, null);
  assert.equal(fallbacks.find(country => country.code === 'SOL').iso2, null);
  assert.equal(fallbacks.find(country => country.code === 'KOS').iso2, 'XK');
});

test('country cards reject malformed features rather than inventing a zero coordinate', () => {
  assert.throws(() => countryFeatureToObservation({ properties: { iso3: 'USA', name: 'United States' } }), /label coordinates/);
  assert.throws(() => countryFeatureToObservation({ properties: { iso3: 'USA', name: 'United States', lat: '', lon: '' } }), /label coordinates/);
  assert.throws(() => countryFeatureToObservation({ properties: { iso3: 'USA', name: 'United States', lat: 91, lon: 0 } }), /label coordinates/);
});
