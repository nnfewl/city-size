"""
Read the GHSL Functional Urban Areas (EU JRC, GHS-FUA R2019A, CC BY 4.0): each city with the
commuting zone around it, i.e. the whole city people mean by "Los Angeles" or "Toronto".

    https://ghsl.jrc.ec.europa.eu/ghs_fua.php
    GHS_FUA_UCDB2015_GLOBE_R2019A_54009_1K_V1_0.gpkg (World Mollweide, 1 km grid)

Standard library only: GeoPackage is SQLite holding WKB, and Mollweide inverts in closed form.
"""
import math, sqlite3, struct

R = 6378137.0  # ESRI:54009 uses the WGS84 semi-major axis as a sphere
SQRT2 = math.sqrt(2)


def mollweide_to_lnglat(x, y):
    theta = math.asin(max(-1.0, min(1.0, y / (R * SQRT2))))
    lat = math.asin(max(-1.0, min(1.0, (2 * theta + math.sin(2 * theta)) / math.pi)))
    c = math.cos(theta)
    lng = math.degrees(math.pi * x / (2 * R * SQRT2 * c)) if c > 1e-12 else 0.0
    return lng, math.degrees(lat)


def _wkb_polygons(b, o=0):
    """MultiPolygon / Polygon WKB → [[ring, …], …] of (x, y)."""
    end = '<' if b[o] == 1 else '>'
    (kind,) = struct.unpack_from(end + 'I', b, o + 1)
    o += 5
    if kind % 1000 == 6:
        (n,) = struct.unpack_from(end + 'I', b, o)
        o += 4
        out = []
        for _ in range(n):
            polys, o = _wkb_polygons(b, o)
            out += polys
        return out, o
    assert kind % 1000 == 3, kind
    (nrings,) = struct.unpack_from(end + 'I', b, o)
    o += 4
    rings = []
    for _ in range(nrings):
        (npts,) = struct.unpack_from(end + 'I', b, o)
        o += 4
        pts = struct.unpack_from(end + 'd' * (2 * npts), b, o)
        o += 16 * npts
        rings.append(list(zip(pts[::2], pts[1::2])))
    return [rings], o


def _gpkg_polygons(blob):
    flags = blob[3]
    env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(flags >> 1) & 7]
    return _wkb_polygons(blob, 8 + env)[0]


def ring_area(ring):
    """m² of a lng/lat ring (spherical excess approximation)."""
    a = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        a += math.radians(x2 - x1) * (2 + math.sin(math.radians(y1)) + math.sin(math.radians(y2)))
    return abs(a * R * R / 2)


def _simplify(ring, tol_m):
    """Douglas-Peucker on a closed ring, in local metres (smooths the 1 km grid's staircase)."""
    lat0 = math.radians(sum(p[1] for p in ring) / len(ring))
    k = R * math.pi / 180
    pts = [(x * k * math.cos(lat0), y * k) for x, y in ring]
    # Split at the point farthest from the first, so a closed ring can't collapse.
    far = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2)
    keep = {0, far, len(pts) - 1}
    stack = [(0, far), (far, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (ax, ay), (bx, by) = pts[i], pts[j]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy) or 1e-9
        best, at = 0.0, -1
        for m in range(i + 1, j):
            d = abs(dy * (pts[m][0] - ax) - dx * (pts[m][1] - ay)) / L
            if d > best:
                best, at = d, m
        if best > tol_m:
            keep.add(at)
            stack += [(i, at), (at, j)]
    return [ring[i] for i in sorted(keep)]


def point_in_ring(p, ring):
    x, y = p
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def read(path, min_pop=300_000, tol_m=900):
    """Every urban area of min_pop+ people: id, name, ISO country, people (2015), km², outline."""
    db = sqlite3.connect(path)
    (table,) = db.execute("select table_name from gpkg_contents where data_type = 'features'").fetchone()
    out = []
    q = f"select fid, eFUA_name, Cntry_ISO, Cntry_name, FUA_p_2015, FUA_area, geom from '{table}' where FUA_p_2015 >= ?"
    for fid, name, iso, country, pop, km2, blob in db.execute(q, (min_pop,)):
        polys = [[[mollweide_to_lnglat(x, y) for x, y in ring] for ring in p] for p in _gpkg_polygons(blob)]
        polys.sort(key=lambda p: -ring_area(p[0]))
        biggest = ring_area(polys[0][0])
        outline = []
        for p in polys:
            if ring_area(p[0]) < biggest * 0.03:  # specks: one stray 1 km cell
                continue
            rings = [_simplify(r, tol_m) for r in p if ring_area(r) >= 4e6 or r is p[0]]
            outline.append([[(round(x, 3), round(y, 3)) for x, y in r] for r in rings if len(r) >= 4])
        out.append({'id': f'U{fid}', 'name': name, 'iso': iso, 'country': country, 'pop': int(pop), 'km2': round(km2), 'outline': outline})
    return out
