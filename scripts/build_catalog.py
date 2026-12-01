#!/usr/bin/env python3
"""Build a scalable, genuine reference catalogue as a PMTiles v3 vector archive.

Setup (outside the repository):
  python3 -m venv /tmp/turboworld-catalog-venv
  /tmp/turboworld-catalog-venv/bin/pip install pmtiles==3.8.1 mapbox-vector-tile==2.2.0
  /tmp/turboworld-catalog-venv/bin/python scripts/build_catalog.py

Raw sources stay in ../scratch/catalog-sources. --refresh downloads new daily
snapshots. Neither dataset is a live aircraft/camera/ship telemetry service.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
import math
import mmap
import os
from pathlib import Path
import subprocess
import sys
import zipfile

try:
    import mapbox_vector_tile
    from pmtiles.reader import Reader
    from pmtiles.tile import Compression, TileType, zxy_to_tileid
    from pmtiles.writer import Writer
except ImportError as exc:
    raise SystemExit('Install pmtiles==3.8.1 and mapbox-vector-tile==2.2.0 in a virtual environment; see this script docstring.') from exc

ROOT = Path(__file__).resolve().parents[1]
EXTENT = 4096
GRID = 8
MERCATOR_MAX_LAT = 85.0511287798066
SOURCE_LAYER = 'catalog'
SOURCES = {
    'places': {
        'name': 'GeoNames', 'filename': 'cities500.zip',
        'url': 'https://download.geonames.org/export/dump/cities500.zip',
        'website': 'https://www.geonames.org/',
        'license': 'Creative Commons Attribution 4.0 International',
        'licenseUrl': 'https://creativecommons.org/licenses/by/4.0/',
        'documentation': 'https://download.geonames.org/export/dump/readme.txt',
        'updateCadence': 'Daily downloadable reference snapshot',
        'description': 'Populated places with population greater than 500, or administrative seats through PPLA4. Not all records have population estimates; record modification dates are not population estimate dates.',
    },
    'airports': {
        'name': 'OurAirports', 'filename': 'airports.csv',
        'url': 'https://davidmegginson.github.io/ourairports-data/airports.csv',
        'website': 'https://ourairports.com/data/',
        'license': 'The Unlicense (public domain)',
        'licenseUrl': 'https://github.com/davidmegginson/ourairports-data/blob/main/LICENSE',
        'documentation': 'https://github.com/davidmegginson/ourairports-data/blob/main/README.md',
        'updateCadence': 'Daily downloadable reference snapshot',
        'description': 'Airports and other airfields, including heliports, seaplane bases, balloonports and closed facilities. Airport type is preserved; records do not imply operation or live traffic.',
    },
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def download_sources(cache_dir: Path, refresh: bool) -> dict[str, Path]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    paths = {}
    for kind, source in SOURCES.items():
        path = cache_dir / source['filename']
        if refresh or not path.exists():
            temporary = path.with_suffix(path.suffix + '.download')
            # curl retains TLS/certificate verification and environment proxy support.
            subprocess.run(['curl', '--fail', '--location', '--show-error', '--silent', '--retry', '2', '--max-time', '180', source['url'], '--output', str(temporary)], check=True)
            if not temporary.stat().st_size:
                raise ValueError(f'Empty download from {source["name"]}')
            temporary.replace(path)
        paths[kind] = path
    return paths


def optional_number(value, scale=1):
    try:
        number = float(value)
        return round(number * scale, 3) if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def position(lon, lat):
    lon, lat = float(lon), float(lat)
    if not math.isfinite(lon) or not math.isfinite(lat) or not -180 <= lon <= 180 or not -90 <= lat <= 90:
        raise ValueError('invalid WGS84 coordinate')
    if abs(lat) > MERCATOR_MAX_LAT:
        raise OverflowError('outside Web Mercator coverage')
    return lon, lat


def world_point(lon, lat):
    return (lon + 180) / 360, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2


def load_records(paths):
    records = []
    stats = {kind: {'downloadedRecords': 0, 'records': 0, 'excludedInvalid': 0, 'excludedPolar': 0, 'duplicateIds': 0} for kind in SOURCES}
    identifiers = set()

    def append_record(kind, numeric_id, properties, lon, lat):
        summary = stats[kind]
        summary['downloadedRecords'] += 1
        ident = properties['id']
        if ident in identifiers:
            summary['duplicateIds'] += 1
            raise ValueError(f'Duplicate source ID: {ident}')
        identifiers.add(ident)
        try:
            lon, lat = position(lon, lat)
        except OverflowError:
            summary['excludedPolar'] += 1
            return
        except (TypeError, ValueError):
            summary['excludedInvalid'] += 1
            return
        if not properties['name'].strip():
            summary['excludedInvalid'] += 1
            return
        properties.update({'kind': kind, 'lat': lat, 'lon': lon, 'cluster': False, 'count': 1})
        properties = {key: value for key, value in properties.items() if value is not None and value != ''}
        x, y = world_point(lon, lat)
        records.append((x, y, numeric_id, properties))
        summary['records'] += 1

    with zipfile.ZipFile(paths['places']) as archive:
        if corrupt_member := archive.testzip():
            raise ValueError(f'GeoNames ZIP CRC failed for {corrupt_member}')
        with archive.open('cities500.txt') as source:
            for row in csv.reader(io.TextIOWrapper(source, encoding='utf-8'), delimiter='\t'):
                if len(row) != 19:
                    raise ValueError('Unexpected GeoNames column count')
                ident = int(row[0])
                measured_elevation = optional_number(row[15])
                dem_elevation = optional_number(row[16])
                elevation = measured_elevation if measured_elevation is not None else dem_elevation
                append_record('places', ident, {
                    'id': f'geonames-{ident}', 'name': row[1], 'country': row[8],
                    'population': int(row[14]) if row[14] else None,
                    'elevation': elevation,
                    'elevationSource': ('GeoNames elevation' if measured_elevation is not None else 'GeoNames DEM') if elevation is not None else None,
                    'source': 'GeoNames', 'featureCode': row[7], 'modified': row[18],
                }, row[5], row[4])
    with paths['airports'].open(encoding='utf-8', newline='') as source:
        airport_types = Counter()
        for row in csv.DictReader(source):
            ident = int(row['id'])
            airport_types[row['type']] += 1
            append_record('airports', 1_000_000_000 + ident, {
                'id': f'ourairports-{ident}', 'name': row['name'], 'country': row['iso_country'],
                'elevation': optional_number(row['elevation_ft'], .3048),
                'elevationSource': 'OurAirports feet converted to metres' if row['elevation_ft'] else None,
                'source': 'OurAirports', 'airportType': row['type'], 'ident': row['ident'],
                'icao': row.get('icao_code') or None, 'iata': row.get('iata_code') or None,
                'municipality': row.get('municipality') or None,
            }, row['longitude_deg'], row['latitude_deg'])
        stats['airports']['typesInDownloadedSource'] = dict(airport_types)
    return records, stats


def tile_position(x, y, zoom):
    scale = 1 << zoom
    tx = min(scale - 1, max(0, int(x * scale)))
    ty = min(scale - 1, max(0, int(y * scale)))
    return tx, ty, (x * scale - tx) * EXTENT, (y * scale - ty) * EXTENT


def encode_tile(features):
    raw = mapbox_vector_tile.encode({'name': SOURCE_LAYER, 'features': features}, default_options={
        'extents': EXTENT, 'quantize_bounds': (0, 0, EXTENT, EXTENT),
        'y_coord_down': True, 'check_winding_order': False,
    })
    return gzip.compress(raw, compresslevel=6, mtime=0)


def make_tiles(records, max_zoom):
    """Yield one zoom at a time; no browser-side JSON/DOM catalogue is required."""
    for zoom in range(max_zoom + 1):
        groups = defaultdict(list)
        if zoom == max_zoom:
            for x, y, numeric_id, properties in records:
                tx, ty, local_x, local_y = tile_position(x, y, zoom)
                groups[(tx, ty)].append({'id': numeric_id, 'geometry': {'type': 'Point', 'coordinates': [local_x, local_y]}, 'properties': properties})
        else:
            bins = {}
            for x, y, _numeric_id, properties in records:
                tx, ty, local_x, local_y = tile_position(x, y, zoom)
                bx, by = min(GRID - 1, int(local_x / EXTENT * GRID)), min(GRID - 1, int(local_y / EXTENT * GRID))
                key = (tx, ty, bx, by, properties['kind'])
                if key not in bins:
                    bins[key] = [0, 0.0, 0.0]
                aggregate = bins[key]
                aggregate[0] += 1
                aggregate[1] += local_x
                aggregate[2] += local_y
            for (tx, ty, bx, by, kind), (count, sum_x, sum_y) in bins.items():
                ident = f'cluster-{zoom}-{tx}-{ty}-{kind}-{bx}-{by}'
                properties = {'id': ident, 'cluster': True, 'count': count, 'kind': kind,
                    'name': f'{count:,} reference {"places" if kind == "places" else "airfields"}',
                    'source': SOURCES[kind]['name']}
                groups[(tx, ty)].append({'geometry': {'type': 'Point', 'coordinates': [sum_x / count, sum_y / count]}, 'properties': properties})
        features_count = sum(len(features) for features in groups.values())
        print(f'Encoding z{zoom}: {len(groups):,} tiles, {features_count:,} point features', flush=True)
        for (x, y), features in sorted(groups.items(), key=lambda entry: zxy_to_tileid(zoom, *entry[0])):
            yield (zoom, x, y), encode_tile(features), len(features)


def verify_archive(path, tile_keys, expected_records, max_zoom):
    """Read back every written tile; check genuine record uniqueness and totals."""
    zoom_feature_counts = Counter()
    zoom_record_totals = Counter()
    kinds = Counter()
    identities = set()
    sampled_points = 0
    with path.open('rb') as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as memory:
        reader = Reader(lambda offset, length: memory[offset:offset + length])
        header = reader.header()
        assert header['tile_type'] == TileType.MVT
        assert header['tile_compression'] == Compression.GZIP
        assert header['min_zoom'] == 0 and header['max_zoom'] == max_zoom
        assert reader.metadata()['vector_layers'][0]['id'] == SOURCE_LAYER
        for zoom, x, y in tile_keys:
            packed = reader.get(zoom, x, y)
            assert packed, f'Missing tile {(zoom, x, y)}'
            tile = mapbox_vector_tile.decode(gzip.decompress(packed), default_options={'y_coord_down': True})
            assert set(tile) == {SOURCE_LAYER}
            features = tile[SOURCE_LAYER]['features']
            zoom_feature_counts[zoom] += len(features)
            for feature in features:
                properties = feature['properties']
                count = properties['count']
                assert isinstance(count, (int, float)) and not isinstance(count, bool) and float(count).is_integer() and count > 0
                zoom_record_totals[zoom] += int(count)
                assert properties['kind'] in SOURCES
                if zoom < max_zoom:
                    assert properties['cluster'] is True
                else:
                    assert properties['cluster'] is False and count == 1
                    ident = properties['id']
                    assert ident not in identities, f'Duplicate archived observation: {ident}'
                    identities.add(ident)
                    kinds[properties['kind']] += 1
                    # Confirm the MVT's tile position/y-axis against original coordinates.
                    wx, wy = world_point(properties['lon'], properties['lat'])
                    tx, ty, expected_x, expected_y = tile_position(wx, wy, zoom)
                    assert (tx, ty) == (x, y)
                    actual_x, actual_y = feature['geometry']['coordinates']
                    assert abs(actual_x - expected_x) <= 1 and abs(actual_y - expected_y) <= 1
                    sampled_points += 1
        assert len(identities) == expected_records
        assert all(zoom_record_totals[z] == expected_records for z in range(max_zoom + 1))
        return {'verified': True, 'uniqueDetailRecords': len(identities), 'detailRecordKinds': dict(kinds),
            'tileCount': len(tile_keys), 'pointGeometryChecks': sampled_points,
            'featureCountsByZoom': dict(sorted(zoom_feature_counts.items())),
            'underlyingRecordTotalsByZoom': dict(sorted(zoom_record_totals.items()))}


def build(args):
    paths = download_sources(args.cache_dir, args.refresh)
    records, statistics = load_records(paths)
    if len(records) < args.minimum_records:
        raise ValueError(f'Catalogue has only {len(records):,} usable genuine records; expected at least {args.minimum_records:,}')
    print(f'Loaded {len(records):,} valid unique reference records', flush=True)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    archive = args.output_dir / 'catalog.pmtiles'
    temporary = archive.with_suffix('.pmtiles.tmp')
    attribution = '<a href="https://www.geonames.org/">GeoNames</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>) · <a href="https://ourairports.com/data/">OurAirports</a> (public domain)'
    fields = {'id': 'String', 'name': 'String', 'kind': 'String', 'country': 'String',
        'source': 'String', 'lat': 'Number', 'lon': 'Number', 'population': 'Number',
        'elevation': 'Number', 'elevationSource': 'String', 'modified': 'String',
        'airportType': 'String', 'ident': 'String', 'icao': 'String', 'iata': 'String',
        'municipality': 'String', 'featureCode': 'String', 'cluster': 'Boolean', 'count': 'Number'}
    datasets = []
    for kind, source in SOURCES.items():
        record = {**source, 'kind': kind, **statistics[kind]}
        path = paths[kind]
        record.update({'downloadedAt': datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z'), 'downloadBytes': path.stat().st_size, 'downloadSha256': sha256_file(path)})
        if kind == 'places':
            with zipfile.ZipFile(path) as z:
                record['archiveMemberTimestamp'] = datetime(*z.getinfo('cities500.txt').date_time).isoformat() + ' (ZIP entry; timezone unspecified)'
        datasets.append(record)
    manifest = {'schemaVersion': 1, 'name': 'TurboWorld reference catalogue',
        'description': 'Genuine populated-place and airfield reference records. These are NOT live cameras, aircraft positions, vessel tracks or telemetry.',
        'dataType': 'reference', 'isLive': False, 'generatedAt': now_iso(),
        'archive': '/catalog.pmtiles', 'format': 'pmtiles', 'sourceLayer': SOURCE_LAYER,
        'minZoom': 0, 'maxZoom': args.max_zoom, 'detailZoom': args.max_zoom, 'extent': EXTENT,
        'recordCount': len(records), 'totalRecords': len(records),
        'counts': {kind: statistics[kind]['records'] for kind in SOURCES},
        'attribution': attribution, 'datasets': datasets, 'sources': datasets,
        'notes': [
            'Daily source exports are immutable snapshots in this build, not live telemetry.',
            'Zooms below detailZoom contain spatial aggregates separated by dataset kind. Each count sums underlying genuine unique records; centroids are representative locations.',
            'At detailZoom every usable source record appears once. Overzoom reuses detail tiles. MVT coordinates are quantised; original WGS84 lat/lon are retained in properties for precise cards.',
            'Records outside Web Mercator latitude coverage are excluded and counted per source.',
            'Airport records include closed facilities and heliports; airportType is retained. ident is an OurAirports internal identifier and need not be an ICAO code.',
            'Population dates are not provided per record. GeoNames modified is a record modification date, not a population estimate date.',
            'Elevation is in metres; GeoNames measured elevation and DEM fallback remain distinguished by elevationSource.',
        ]}
    tile_metadata = {'name': manifest['name'], 'description': manifest['description'], 'type': 'overlay', 'version': '1',
        'format': 'pbf', 'minzoom': 0, 'maxzoom': args.max_zoom, 'attribution': attribution,
        'bounds': [-180, -MERCATOR_MAX_LAT, 180, MERCATOR_MAX_LAT], 'center': [0, 20, 2],
        'recordCount': len(records), 'counts': manifest['counts'], 'dataType': 'reference',
        'generatedAt': manifest['generatedAt'], 'vector_layers': [{'id': SOURCE_LAYER, 'fields': fields, 'minzoom': 0, 'maxzoom': args.max_zoom}]}
    tile_keys = []
    with temporary.open('wb') as handle:
        writer = Writer(handle)
        for key, encoded, _count in make_tiles(records, args.max_zoom):
            writer.write_tile(zxy_to_tileid(*key), encoded)
            tile_keys.append(key)
        writer.finalize({'tile_type': TileType.MVT, 'tile_compression': Compression.GZIP,
            'min_zoom': 0, 'max_zoom': args.max_zoom,
            'min_lon_e7': -1_800_000_000, 'max_lon_e7': 1_800_000_000,
            'min_lat_e7': round(-MERCATOR_MAX_LAT * 1e7), 'max_lat_e7': round(MERCATOR_MAX_LAT * 1e7),
            'center_lon_e7': 0, 'center_lat_e7': 200_000_000, 'center_zoom': 2}, tile_metadata)
    validation = verify_archive(temporary, tile_keys, len(records), args.max_zoom)
    manifest.update({'tileCount': validation['tileCount'], 'archiveBytes': temporary.stat().st_size, 'archiveSha256': sha256_file(temporary), 'validation': validation})
    temporary.replace(archive)
    metadata_path = args.output_dir / 'catalog-metadata.json'
    metadata_tmp = metadata_path.with_suffix('.json.tmp')
    metadata_tmp.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    metadata_tmp.replace(metadata_path)
    print(json.dumps({'recordCount': len(records), 'counts': manifest['counts'], 'archiveBytes': manifest['archiveBytes'], 'archiveSha256': manifest['archiveSha256'], 'validation': validation}, indent=2), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cache-dir', type=Path, default=ROOT.parent / 'scratch/catalog-sources')
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'public')
    parser.add_argument('--refresh', action='store_true')
    parser.add_argument('--max-zoom', type=int, default=6, choices=range(1, 9))
    parser.add_argument('--minimum-records', type=int, default=200_000)
    build(parser.parse_args())
