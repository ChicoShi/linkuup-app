"""Generate the display-only German outline from the pinned Natural Earth archive.

Usage: python3 -B tools/location-country.py ne_10m_admin_0_countries.zip [--write]
Source https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries.zip
"""
import argparse
import hashlib
import json
import math
import re
import struct
import zipfile
from pathlib import Path

SHA256 = 'ce1ac7036499a0edd641fbc093cd209a98f96a49d2eca8480aaacad35138a7f6'


def simplify(points):
    """Keep deviations below 1.65 per thousand of map height (0.25px at 150px)."""
    if len(points) <= 2:
        return points
    x, y = points[0]
    dx, dy = points[-1][0] - x, points[-1][1] - y

    def gap(p):
        u, v = p[0] - x, p[1] - y
        t = min(1, max(0, (u * dx + v * dy) / (dx * dx + dy * dy or 1)))
        return math.hypot(u - t * dx, v - t * dy)

    error, cut = max((gap(points[i]), i) for i in range(1, len(points) - 1))
    if error <= 1.65:
        return [points[0], points[-1]]
    return simplify(points[:cut + 1])[:-1] + simplify(points[cut:])


def outline(archive):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != SHA256:
        raise ValueError('Expected Natural Earth Admin 0 at 1:10m, version 5.1.1')
    with zipfile.ZipFile(archive) as source:
        shp = source.read('ne_10m_admin_0_countries.shp')
    # The pinned file has Germany at record 50, EPSG:4326, Polygon with islands.
    pos = 100
    while pos < len(shp):
        record, words = struct.unpack_from('>2i', shp, pos)
        pos += 8
        if record == 50:
            break
        pos += 2 * words
    kind, west, south, east, north, count, size = struct.unpack_from('<i4dii', shp, pos)
    if kind != 5 or count != 22 or size != 3027 or [round(n, 2) for n in (west, south, east, north)] != [5.85, 47.27, 15.02, 55.07]:
        raise ValueError('Unexpected Germany geometry')
    offsets = (*struct.unpack_from(f'<{count}i', shp, pos + 44), size)
    coords = list(struct.iter_unpack('<dd', shp[pos + 44 + 4 * count:pos + 2 * words]))
    path = ''
    for a, b in zip(offsets, offsets[1:]):
        ring = [(1000 * (x - west) / (east - west), 1000 * (north - y) / (north - south)) for x, y in coords[a:b]]
        reduced = simplify(ring)
        pts = reduced if len(reduced) >= 4 else ring
        path += 'M' + 'L'.join(f'{round(x)} {round(y)}' for x, y in pts[:-1]) + 'Z'
    return json.dumps(dict(west=west, south=south, east=east, north=north, path=path), separators=(',', ':'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    file = Path(__file__).resolve().parents[1] / 'js/directives/lup-living-location.js'
    original = file.read_text()
    update, changed = re.subn(r'const germany = .*?;', 'const germany = ' + outline(args.archive) + ';', original)
    if changed != 1 or (not args.write and original != update):
        raise SystemExit('Country illustration out of date')
    if args.write and original != update:
        file.write_text(update)
    print('DE · Natural Earth 5.1.1 · 22 rings')
