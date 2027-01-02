"""Offline context for LinkUUp. python3 -B location_extract.py land.gpkg boxes.json ways.json

Geofabrik / OpenStreetMap contributors, ODbL 1.0. Keep attribution on the map.
Each output way is one connected component. OSM ids may repeat across components.
The public building envelopes are illustration only, never admission boundaries.
"""
import argparse
import json
import re
import sqlite3
import struct
from collections import defaultdict
from contextlib import closing
from math import floor
from pathlib import Path
from tempfile import TemporaryDirectory


def search_boxes(boxes):
    """Small grid also keeps the unindexed sequential scan linear in feature count."""
    grid, wide = defaultdict(list), []
    for w, s, e, n in boxes:
        if not (-180 <= w < e <= 180 and -90 <= s < n <= 90):
            raise ValueError('Expected [west,south,east,north] in degrees')
        if e-w > 1 or n-s > 1:
            wide.append((w, s, e, n))
            continue
        for x in range(floor(w*50), floor(e*50)+1):
            for y in range(floor(s*50), floor(n*50)+1):
                grid[x, y].append((w, s, e, n))

    def hits(w, s, e, n):
        if e-w > 1 or n-s > 1:
            return any(a <= e and b <= n and c >= w and d >= s for a,b,c,d in boxes)
        if any(a <= e and b <= n and c >= w and d >= s for a,b,c,d in wide):
            return True
        for x in range(floor(w*50), floor(e*50)+1):
            for y in range(floor(s*50), floor(n*50)+1):
                for a,b,c,d in grid.get((x,y), ()):
                    if a <= e and b <= n and c >= w and d >= s:
                        return True
        return False
    return hits


def parts(blob, kind, hits, with_holes=False, srs=4326, all_rings=False):
    """Read standard GeoPackageBinary / ISO WKB, keeping XY of each outer ring or line."""
    if not blob:
        return
    flags = blob[3]
    order = '<' if flags & 1 else '>'
    env = (flags >> 1) & 7
    if blob[:3] != b'GP\0' or env > 4 or flags & 32 or struct.unpack_from(order+'i', blob, 4)[0] != srs:
        raise ValueError('Expected standard EPSG:4326 GeoPackage geometry')
    if flags & 16:
        return
    if env:
        w,e,s,n = struct.unpack_from(order+'4d', blob, 8)
        if not hits(w,s,e,n):
            return
    pos = 8 + (0,32,48,48,64)[env]

    def read(multi):
        nonlocal pos
        order = ('>', '<')[blob[pos]]
        typ, count = struct.unpack_from(order+'II', blob, pos+1)
        pos += 9
        dim, base = divmod(typ, 1000)
        if multi and base == kind+3:
            for _ in range(count):
                yield from read(False)
            return
        if base != kind or dim > 3:
            raise ValueError('Unexpected WKB geometry type')
        fields = struct.Struct(order + ('dd', 'dd8x', 'dd8x', 'dd16x')[dim])
        rings = []
        for ring in range(count if kind == 3 else 1):
            if kind == 3:
                size, = struct.unpack_from(order+'I', blob, pos)
                pos += 4
            else:
                size = count
            start, pos = pos, pos + size*fields.size
            if pos > len(blob):
                raise ValueError('Truncated geometry')
            if (ring and not all_rings) or not size:
                continue
            points = []
            for x,y in fields.iter_unpack(memoryview(blob)[start:pos]):
                if not (-180 <= x <= 180 and -90 <= y <= 90):
                    raise ValueError('Invalid WGS84 position')
                p = (round(x,7), round(y,7))
                if not points or p != points[-1]:
                    points.append(p)
            if len(points) < 2 or (kind == 3 and (len(points)<4 or points[0]!=points[-1])):
                continue
            xs,ys = zip(*points)
            if all_rings:
                rings.append(points)
            elif hits(min(xs),min(ys),max(xs),max(ys)):
                yield (points, kind == 3 and count > 1) if with_holes else points
        if all_rings and kind == 3 and rings and len(rings) == count:
            xs,ys = zip(*rings[0])
            if hits(min(xs),min(ys),max(xs),max(ys)):
                yield rings
    yield from read(True)
    if pos != len(blob):
        raise ValueError('Unexpected trailing geometry data')


def quote(name):
    return '"' + name.replace('"','""') + '"'


def rows(db, table, column, kind, boxes, water=False):
    names = {r[1].lower() for r in db.execute('PRAGMA table_info('+quote(table)+')')}
    labels = ('highway','fclass') if kind == 2 else ('building','type','fclass')
    if water:
        labels = ('fclass','waterway','water')
    label = next((quote(c) for c in labels if c in names), 'NULL')
    if 'osm_id' not in names or (kind == 2 and label == 'NULL'):
        raise ValueError('Missing OSM id or road class in '+table)
    sql = f'SELECT osm_id,{label},{quote(column)} FROM {quote(table)}'
    idx = f'rtree_{table}_{column}'
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (idx,)).fetchone():
        print(table, 'sequential')
        yield from db.execute(sql+' ORDER BY rowid')
        return
    select = f'SELECT id FROM {quote(idx)} WHERE maxx>=? AND maxy>=? AND minx<=? AND miny<=?'
    ids = sorted({row[0] for box in boxes for row in db.execute(select,box)})
    print(table, 'RTree candidates', len(ids))
    for j in range(0,len(ids),500):
        batch = ids[j:j+500]
        yield from db.execute(sql+' WHERE rowid IN ('+','.join('?'*len(batch))+') ORDER BY rowid', batch)


def extract(db, boxes):
    hits = search_boxes(boxes)
    layers = {}
    for table,column,srs in db.execute('SELECT table_name,column_name,srs_id FROM gpkg_geometry_columns'):
        match = re.search(r'(?:^|_)(buildings?|roads?|waterways?|water)(?:_|$)', table.lower())
        if not match:
            continue
        kind = {'water':5, 'waterway':4,'road':2,'building':3}[match[1].rstrip('s')]
        # GeoPackage may allocate a local numeric ID for OGC CRS84.
        if srs != 4326:
            row = db.execute("SELECT definition FROM gpkg_spatial_ref_sys WHERE srs_id=?", (srs,)).fetchone() if db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='gpkg_spatial_ref_sys'").fetchone() else None
            if not row or 'AUTHORITY["OGC","CRS84"]' not in row[0] or 'AXIS["Longitude",EAST],AXIS["Latitude",NORTH]' not in row[0]:
                raise ValueError('Unsupported spatial reference')
        if kind in layers:
            raise ValueError('Expected one WGS84 road and building layer')
        layers[kind] = (table,column,srs)
    if not {2,3}.issubset(layers):
        raise ValueError('Missing Geofabrik roads or buildings layer')
    for layer in (3,2,5,4):
        if layer not in layers:
            continue
        table,column,srs=layers[layer]
        water = layer in (4,5)
        kind = layer-2 if water else layer
        for osm_id, label, blob in rows(db,table,column,kind,boxes,water):
            if water:
                if label in ('ditch','drain','weir','dam','lock_gate','dam_wall','wetland','glacier'):
                    continue
                tag = 'water' if kind == 3 else 'waterway'
                for geo in parts(blob,kind,hits,srs=srs,all_rings=kind==3):
                    yield {'type':'way','id':int(osm_id),'tags':{tag:label or 'yes'},'points':geo}
                continue
            if label in ('no','construction','proposed','abandoned','demolished'):
                continue
            if kind == 2 and not re.fullmatch('[a-z][a-z0-9_]{0,40}',label or ''):
                continue
            tags = {'building':'yes'} if kind == 3 else {'highway':label}
            for points, hollow in parts(blob,kind,hits,True,srs):
                yield {'type':'way','id':int(osm_id),'tags':tags, **({'hollow':True} if hollow else {}),
                       'geometry':[{'lon':x,'lat':y} for x,y in points]}


def main(gpkg, areas, output):
    if output.resolve() in (gpkg.resolve(),areas.resolve()):
        raise ValueError('Output must differ from inputs')
    boxes = json.loads(areas.read_text(encoding='utf-8'))
    if not isinstance(boxes,list) or not boxes:
        raise ValueError('No search boxes')
    uri = gpkg.resolve(strict=True).as_uri()+'?mode=ro&immutable=1'
    counts = {'building':0,'highway':0,'water':0,'waterway':0}
    with closing(sqlite3.connect(uri,uri=True)) as db:
        db.execute('PRAGMA query_only=ON')
        with TemporaryDirectory(dir=output.parent) as stage:
            target = Path(stage)/'ways.json'
            with target.open('w',encoding='utf-8') as tmp:
                tmp.write('{"elements":[')
                for i,way in enumerate(extract(db,boxes)):
                    counts[next(iter(way['tags']))] += 1
                    tmp.write((',' if i else '')+json.dumps(way,separators=(',',':'),allow_nan=False))
                tmp.write(']}\n')
            target.replace(output)
    print(json.dumps(counts))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('gpkg','areas','output'):
        parser.add_argument(name,type=Path)
    main(**vars(parser.parse_args()))
