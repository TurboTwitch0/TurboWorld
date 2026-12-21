/** Join published national statistics to label points. Never infer incident
 * coordinates or values for countries without a measurement. */
export function conflictObservations(data, countries) {
  if (!Number.isInteger(data?.year) || !data.counts || typeof data.counts !== 'object')
    throw new Error('Invalid annual statistics');
  const items = [];
  for (const country of countries) {
    const iso3 = country.details?.iso3;
    const value = data.counts[iso3];
    if (!Number.isSafeInteger(value) || value < 0 || country.details?.codeType === 'natural-earth') continue;
    items.push({
      id: `conflict-${iso3}-${data.year}`, kind: 'conflict',
      title: `${country.title} · ${data.year}`,
      lat: country.lat, lon: country.lon,
      description: `${value.toLocaleString('en-US')} estimated battle-related deaths in ${data.year}. This annual figure includes combatants and civilians. The marker identifies the country. Individual incidents and front lines are outside the scope of this dataset.`,
      url: 'https://data.worldbank.org/indicator/VC.BTL.DETH',
      source: 'UCDP via World Bank · CC BY 4.0',
      details: { dataType:'Annual country estimate', year:data.year, battleRelatedDeaths:value,
        iso3, indicator:'VC.BTL.DETH', release:data.updated },
    });
  }
  if (!items.length) throw new Error('No matching country estimates');
  return items;
}

/** The cable layer carries only regional-scale paths and no operability
 * claims. Search results use a point on each collection for orientation. */
export function corridorObservations(data) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) ||
      !data.features.length || !/^\d{4}-\d\d-\d\d$/.test(data.release))
    throw new Error('Invalid cable overview');
  return data.features.map(({ geometry, properties }) => {
    if (!/^cables-[a-z]+$/.test(properties?.id) || typeof properties.area !== 'string' ||
        geometry?.type !== 'MultiLineString' || !Array.isArray(geometry.coordinates) ||
        !geometry.coordinates.length) throw new Error('Invalid cable collection');
    const lines = geometry.coordinates;
    for (const path of lines) {
      if (!Array.isArray(path) || path.length < 2 ||
          path.some(point => !Array.isArray(point) || point.length !== 2 ||
            point.some((value, i) => !Number.isFinite(value) || Math.abs(value) > (i ? 90 : 180) ||
              !Number.isInteger(value * 4)))) throw new Error('Invalid corridor geometry');
    }
    const longest = lines.reduce((a,b) => a.length < b.length ? b : a);
    const [lon,lat] = longest[Math.floor(longest.length / 2)];
    return {
      id: properties.id, kind:'cables',
      title: `Submarine cables · ${properties.area}`, lat, lon,
      description: 'Regional cable overview. Paths are rounded to a quarter-degree grid and include historical records. They may cross land. Use the source for coverage and publication details.',
      url: 'https://emodnet.ec.europa.eu/en/human-activities',
      source: 'EMODnet · Cogea Srl · CC BY 4.0',
      details: { dataType:'Generalized cable corridors', collection:properties.area, release:data.release,
        overviewPaths:lines.length, status:'Operating status unavailable' },
    };
  });
}
