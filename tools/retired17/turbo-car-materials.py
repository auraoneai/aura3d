"""Material partition for the Turbo Drift Circuit generated open-wheel cars (PRD 7.11, lessons A11-A13).

    /opt/homebrew/bin/python3.11 tools/retired17/turbo-car-materials.py <key> [--out-dir DIR]

<key> is turboHeroCarC or turboRivalCarA. Reads apps/showcase-turbo-drift-circuit/assets/idol/<key>.glb
(the manifest `source`), writes <key>.materials.glb, <key>.materials.json and debug label renders
next to it. The source GLB and its .idol.json are never written.

Modelled on tools/vesper-gt/surfaces.py: every face is labelled by voting the albedo atlas across its
interior, combined with measured geometric regions, and the GLB is rewritten with one primitive per
label. All primitives share the source vertex buffer byte for byte and the source albedo atlas; a
geometry proof (attribute digests, oriented triangle multiset, node transforms) must survive the
rewrite.

Regions, measured on these meshes rather than copied from Vesper:
  wheels  Four hubs per car. Cylinder mean-shift over face area starts from every hub in
          tests/reports/retired-17-rebuild/reopt-shepherd/wheel-hub-refit.json and from a seed grid
          (the mirrored hubs in lanes/l1.json miss the tyres: the generated cars are not symmetric).
          Each candidate gets its own spin axis (least-variance direction of outward tread normals)
          and hub (soft-L1 circle fit of the tread); candidates whose tread is not circular are
          dropped and the four strongest non-overlapping ones are the wheels. The rim/tyre boundary
          is where the generator's metalness drops along the radius.
  paint   Faces whose voted albedo is the car's body pigment (hue, saturation and value ranges
          measured per car) or its livery accents, outside the wheels.
  glass   None: both are open-wheel single seaters with no canopy, windscreen or lamp lens in the
          mesh. The halo / roll hoop is structural trim, so no glass material is written.

Run with python3.11 (NumPy 1.26). On python3.14 with NumPy 2.2.6 a temporary `scalar * array`
can be elided into an in-place multiply of a live array (also noted in tools/vesper-gt/surfaces.py);
the script refuses to run when it detects that.
"""

import colorsys
import hashlib
import io
import json
import struct
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.optimize import least_squares
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "apps/showcase-turbo-drift-circuit"
HUB_REFIT = ROOT / "tests/reports/retired-17-rebuild/reopt-shepherd/wheel-hub-refit.json"
LANE_HUBS = ROOT / "tests/reports/retired-17-rebuild/lanes/l1.json"

# Per-car albedo measurements (voted hue in degrees, HSV saturation and value in 0-1).
CARS = {
    "turboHeroCarC": {
        # Vermilion body: voted hue 0-30 deg or above 340 deg, saturation > 0.45, value > 0.22.
        "paint": [{"hue": [[0, 30], [340, 360]], "sat": 0.45, "val": 0.22}],
        "accents": [],
        "names": ("Vermilion | clearcoated gloss paint", [1, 1, 1, 1]),
    },
    "turboRivalCarA": {
        # Cobalt body: hue 200-260 deg, saturation > 0.40, value > 0.12.
        "paint": [{"hue": [[200, 260]], "sat": 0.40, "val": 0.12}],
        # Livery: amber flashes (hue 25-55, sat > 0.55, value > 0.45) and white flashes (sat < 0.18,
        # value > 0.62), accepted only where most bodywork faces within 6 cm are already paint.
        "accents": [
            {"hue": [[25, 55]], "sat": 0.55, "val": 0.45},
            {"hue": [[0, 360]], "sat": -1, "satMax": 0.18, "val": 0.62},
        ],
        "names": ("Cobalt | clearcoated gloss paint", [1, 1, 1, 1]),
    },
}
ACCENT_RADIUS = 0.06
# Livery islands: a connected non-pigment patch wholly bordered by body pigment, smaller than this,
# and light (median HSV value) or accent-coloured is painted livery, not a separate part. The
# smallest real trim component on either car (floor, tub, sidepod inlets) is 1.09 m2; dark vents and
# cockpit edges stay trim through the value test.
LIVERY_ISLAND_MAX_M2 = 0.35
LIVERY_ISLAND_MIN_VALUE = 0.35
# Tyre sidewalls bulge past the tread width: grow rubber from the wheel cylinder over adjacent faces
# that face along the axle, up to this many metres further out, between 0.6 and 1.08 tread radii.
SIDEWALL_REACH_M = 0.06
# Atlas luminance under the rims (p5 15-17, p50 45-47, p95 95-97 of 255 on both cars) mapped to an
# aluminium reflectance band: recess shadows stay darker, spoke faces sit near polished aluminium.
ALLOY_LUMINANCE_IN = [0, 15, 45, 95, 160, 255]
ALLOY_SILVER_OUT = [60, 110, 168, 200, 214, 222]
# Generated tread crowns bulge up to 1.25-1.32 tread radii at p99 (measured); grown, never cut.
TREAD_CROWN_REACH = 1.25
ACCENT_NEIGHBOUR_PAINT = 0.5
# Wheel cylinder margins over the fitted tread radius and half width.
WHEEL_RADIUS_MARGIN = 1.08
WHEEL_WIDTH_MARGIN = 1.15
# Metalness contrast (inner rim vs tread) below which a wheel's own boundary is not trusted and the
# car's median boundary from the other wheels is used.
MIN_RIM_CONTRAST = 0.15


def guard_numpy():
    probe = np.ones(100000)
    for factor in (2.0, 3.0):
        _ = 1.0 - factor * probe
    if probe[0] != 1.0:
        raise SystemExit("This NumPy build elides temporaries in place; run with /opt/homebrew/bin/python3.11")


def read_glb(path):
    data = Path(path).read_bytes()
    length = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20 : 20 + length]), data[28 + length :]


def accessor(document, data, index):
    acc = document["accessors"][index]
    view = document["bufferViews"][acc["bufferView"]]
    count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[acc["type"]]
    dtype = np.dtype({5126: "<f4", 5123: "<u2", 5125: "<u4"}[acc["componentType"]])
    return np.ndarray(
        (acc["count"], count),
        dtype,
        buffer=data,
        offset=view.get("byteOffset", 0) + acc.get("byteOffset", 0),
        strides=(view.get("byteStride", count * dtype.itemsize), dtype.itemsize),
    )


def image_bytes(document, data, texture):
    image = document["images"][document["textures"][texture]["source"]]
    view = document["bufferViews"][image["bufferView"]]
    start = view.get("byteOffset", 0)
    return image, data[start : start + view["byteLength"]]


def image_for(document, data, texture):
    _, blob = image_bytes(document, data, texture)
    return np.asarray(Image.open(io.BytesIO(blob)).convert("RGB"))


def face_votes(uv, faces, image):
    """Median of four interior samples per face (centroid and three vertex-weighted points)."""
    uv_faces = uv[faces]
    samples = []
    for weights in [(1 / 3, 1 / 3, 1 / 3), (0.75, 0.125, 0.125), (0.125, 0.75, 0.125), (0.125, 0.125, 0.75)]:
        sample = sum(uv_faces[:, i] * weight for i, weight in enumerate(weights))
        ij = np.clip(sample * [image.shape[1], image.shape[0]], 0, [image.shape[1] - 1, image.shape[0] - 1]).astype(int)
        samples.append(image[ij[:, 1], ij[:, 0]])
    return np.median(np.asarray(samples, dtype=float), axis=0)


def cylinder(centres, centre, axis, radius, half_width):
    d = centres - centre
    along = d @ axis
    radial = np.linalg.norm(d - np.outer(along, axis), axis=1)
    return along, radial, (np.abs(along) <= half_width) & (radial <= radius)


def mean_shift(centres, area, axis, seed, radius, width, iterations=40):
    centre = np.asarray(seed, float)
    for _ in range(iterations):
        _, _, inside = cylinder(centres, centre, axis, radius, width / 2)
        if not inside.any():
            raise ValueError(f"Empty wheel cylinder at seed {seed}")
        moved = np.average(centres[inside], axis=0, weights=area[inside])
        done = np.linalg.norm(moved - centre) < 1e-4
        centre = moved
        if done:
            break
    return centre


def refine_wheel(centres, normals, area, seed, axis0, radius, width, iterations=8):
    """Own spin axis from tread normals, hub from a soft-L1 circle fit of the tread faces."""
    centre, axis = np.asarray(seed, float), np.asarray(axis0, float)
    fit = None
    def tread_faces(centre, axis, reach):
        # Tread faces sit on the outer band and face radially outward. Suspension arms also have
        # normals perpendicular to the axle but not along the radius, so the radial test drops them.
        offsets = centres - centre
        along = offsets @ axis
        perpendicular = offsets - np.outer(along, axis)
        radial = np.linalg.norm(perpendicular, axis=1)
        outward = np.einsum("ij,ij->i", normals, np.divide(perpendicular, radial[:, None] + 1e-12))
        tread = (np.abs(along) <= reach) & (radial >= 0.75 * radius) & (radial <= 1.15 * radius)
        return along, tread & (np.abs(normals @ axis) < 0.5) & (np.abs(outward) > 0.8)

    for _ in range(iterations):
        along, tread = tread_faces(centre, axis, width * 0.6)
        if tread.sum() < 40:
            raise ValueError(f"Too few tread faces near {seed}")
        moment = (normals[tread] * area[tread, None]).T @ normals[tread]
        candidate = np.linalg.eigh(moment)[1][:, 0]
        candidate = candidate if candidate @ axis >= 0 else np.negative(candidate)
        if np.degrees(np.arccos(min(1.0, float(candidate @ axis0)))) < 25:
            axis = candidate
        e1 = np.cross([0.0, 1.0, 0.0], axis)
        e1 = np.divide(e1, np.linalg.norm(e1))
        e2 = np.cross(axis, e1)
        offsets = centres[tread] - centre
        u, v = offsets @ e1, offsets @ e2
        fit = least_squares(lambda p: np.hypot(u - p[0], v - p[1]) - p[2], [0, 0, radius], loss="soft_l1", f_scale=0.02)
        du, dv, _ = fit.x
        middle = (np.percentile(along[tread], 3) + np.percentile(along[tread], 97)) / 2
        centre = centre + du * e1 + dv * e2 + middle * axis
    along, tread = tread_faces(centre, axis, width * 0.6)
    half = (np.percentile(along[tread], 99) - np.percentile(along[tread], 1)) / 2
    return {
        "center": centre.tolist(),
        "axis": axis.tolist(),
        "treadRadius": float(abs(fit.x[2])),
        "halfWidth": float(half),
        "treadFaces": int(tread.sum()),
        "circleResidualM": float(np.median(np.abs(fit.fun))),
    }


# A real tyre's tread fits a circle to under 3 cm median residual on both cars (measured 0.5-2.7 cm);
# sidepods and engine covers that also attract the cylinder search fit at 3.3-3.5 cm.
MAX_TREAD_RESIDUAL = 0.03
SEED_STEP = 0.4


def detect_wheels(centres, normals, area, positions, axis0, refit):
    """Four wheels: cylinder mean-shift from the refit hubs and a seed grid, refined per wheel, gated on
    tread circularity, strongest first, no overlaps. IDs come from the nearest recorded hub."""
    radius = float(np.mean([h["radius"] for h in refit["hubs"]]))
    width = float(np.mean([h["width"] for h in refit["hubs"]]))
    low, high = positions.min(0), positions.max(0)
    seeds = [(h["centerFitted"], f"wheel-hub-refit {h['id']} ({'usable' if h['usable'] else 'unusable'})") for h in refit["hubs"]]
    seeds += [
        ([x, y, z], "seed grid")
        for x in np.arange(low[0] + 0.3, high[0], SEED_STEP)
        for y in (0.5, 0.8, 1.1)
        for z in np.arange(low[2] + 0.3, high[2], SEED_STEP)
    ]
    found = []
    for seed, origin in seeds:
        try:
            wheel = refine_wheel(centres, normals, area, mean_shift(centres, area, axis0, seed, radius, width), axis0, radius, width)
        except ValueError:
            continue
        if wheel["circleResidualM"] >= MAX_TREAD_RESIDUAL:
            continue
        if any(np.linalg.norm(np.subtract(wheel["center"], f["center"])) < 0.1 for f in found):
            continue
        wheel["seedSource"] = origin
        found.append(wheel)
    found.sort(key=lambda w: -w["treadFaces"])
    wheels = []
    for wheel in found:
        if all(np.linalg.norm(np.subtract(wheel["center"], w["center"])) > wheel["treadRadius"] + w["treadRadius"] for w in wheels):
            wheels.append(wheel)
    if len(wheels) < 4:
        raise ValueError(f"Expected four wheels, found {len(wheels)}")
    rejected = [{"center": w["center"], "treadFaces": w["treadFaces"], "circleResidualM": w["circleResidualM"]} for w in wheels[4:]]
    wheels = wheels[:4]
    for wheel in wheels:
        wheel["weakerCandidatesRejected"] = rejected
    remaining = list(refit["hubs"])
    for wheel in sorted(wheels, key=lambda w: min(np.linalg.norm(np.subtract(w["center"], h["centerFitted"])) for h in remaining)):
        hub = min(remaining, key=lambda h: np.linalg.norm(np.subtract(wheel["center"], h["centerFitted"])))
        remaining.remove(hub)
        wheel.update(
            id=hub["id"],
            recordedCenter=hub["centerFitted"],
            recordedUsable=hub["usable"],
            shiftFromRecordedM=float(np.linalg.norm(np.subtract(wheel["center"], hub["centerFitted"]))),
            axisDeviationDeg=float(np.degrees(np.arccos(min(1.0, float(np.dot(wheel["axis"], axis0)))))),
        )
    return sorted(wheels, key=lambda w: w["id"])


def rim_boundary(centres, metal, wheel):
    """Radius fraction where median metalness falls from the rim level to the tread level."""
    along, radial, _ = cylinder(centres, np.array(wheel["center"]), np.array(wheel["axis"]), 9e9, 9e9)
    fraction = radial / wheel["treadRadius"]
    near = np.abs(along) <= wheel["halfWidth"] * WHEEL_WIDTH_MARGIN
    inner = np.median(metal[near & (fraction >= 0.1) & (fraction < 0.6)])
    outer = np.median(metal[near & (fraction >= 0.9) & (fraction < 1.05)])
    contrast = float(inner - outer)
    boundary = None
    if contrast >= MIN_RIM_CONTRAST:
        for start in np.arange(0.6, 0.96, 0.025):
            ring = near & (fraction >= start) & (fraction < start + 0.05)
            if ring.sum() >= 5 and np.median(metal[ring]) < (inner + outer) / 2:
                boundary = float(start)
                break
    return boundary, float(inner), float(outer), contrast


def face_adjacency(positions, faces):
    """Edge-sharing face pairs after welding coincident vertices (UV seams split them in the GLB)."""
    _, inverse = np.unique(np.round(positions, 5), axis=0, return_inverse=True)
    welded = inverse.ravel()[faces]
    edges = np.sort(np.concatenate([welded[:, [0, 1]], welded[:, [1, 2]], welded[:, [2, 0]]]), axis=1)
    owner = np.tile(np.arange(len(faces)), 3)
    key = edges[:, 0] * (welded.max() + 1) + edges[:, 1]
    order = np.argsort(key, kind="stable")
    same = key[order][1:] == key[order][:-1]
    return owner[order][:-1][same], owner[order][1:][same]


def colour_match(hsv, rules):
    hue, sat, val = hsv.T
    hit = np.zeros(len(hsv), bool)
    for rule in rules:
        band = np.zeros(len(hsv), bool)
        for low, high in rule["hue"]:
            band |= (hue * 360 >= low) & (hue * 360 <= high)
        band &= (sat > rule["sat"]) & (val > rule["val"]) & (sat < rule.get("satMax", 2))
        hit |= band
    return hit


def material_regions(key, positions, faces, rgb, metal, axis0, refit):
    car = CARS[key]
    triangles = positions[faces]
    centres = triangles.mean(axis=1)
    cross = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    area = np.linalg.norm(cross, axis=1) / 2
    normals = np.divide(cross, np.linalg.norm(cross, axis=1, keepdims=True) + 1e-12)

    wheels = detect_wheels(centres, normals, area, positions, axis0, refit)
    for wheel in wheels:
        wheel["rimBoundary"], wheel["rimMetal"], wheel["treadMetal"], wheel["metalContrast"] = rim_boundary(centres, metal, wheel)
    measured = [w["rimBoundary"] for w in wheels if w["rimBoundary"] is not None]
    if not measured:
        raise ValueError("No wheel shows a measurable rim/tyre metalness boundary")
    fallback = float(np.median(measured))
    for wheel in wheels:
        wheel["rimBoundaryUsed"] = wheel["rimBoundary"] if wheel["rimBoundary"] is not None else fallback
        wheel["rimBoundarySource"] = "own metalness drop" if wheel["rimBoundary"] is not None else "median of the car's other wheels"

    hsv = np.array([colorsys.rgb_to_hsv(*p) for p in rgb / 255.0])
    pigment = colour_match(hsv, car["paint"])
    labels = np.full(len(faces), "trim", dtype="<U8")
    first, second = face_adjacency(positions, faces)
    in_any_wheel = np.zeros(len(faces), bool)
    for wheel in wheels:
        axis = np.array(wheel["axis"])
        along, radial, inside = cylinder(
            centres, np.array(wheel["center"]), axis,
            wheel["treadRadius"] * WHEEL_RADIUS_MARGIN, wheel["halfWidth"] * WHEEL_WIDTH_MARGIN,
        )
        sidewall_zone = (np.abs(along) <= wheel["halfWidth"] * WHEEL_WIDTH_MARGIN + SIDEWALL_REACH_M)
        sidewall_zone &= (radial >= 0.6 * wheel["treadRadius"]) & (radial <= wheel["treadRadius"] * WHEEL_RADIUS_MARGIN)
        sidewall_zone &= np.abs(normals @ axis) > 0.5
        # Tread crown bulging past the fitted circle: outward-facing faces up to 1.25 tread radii.
        offsets = centres - np.array(wheel["center"])
        perpendicular = offsets - np.outer(along, axis)
        outward = np.abs(np.einsum("ij,ij->i", normals, np.divide(perpendicular, radial[:, None] + 1e-12)))
        crown_zone = (np.abs(along) <= wheel["halfWidth"] * WHEEL_WIDTH_MARGIN) & (radial <= TREAD_CROWN_REACH * wheel["treadRadius"]) & (outward > 0.8)
        sidewall_zone |= crown_zone & ~pigment
        grown = inside.copy()
        while True:
            added = np.zeros(len(faces), bool)
            for x, y in ((first, second), (second, first)):
                step = grown[x] & ~grown[y] & sidewall_zone[y]
                added[y[step]] = True
            if not added.any():
                break
            grown |= added
        wheel["sidewallFacesGrown"] = int((grown & ~inside).sum())
        tyre = grown & (radial >= wheel["rimBoundaryUsed"] * wheel["treadRadius"])
        # Body pigment never belongs to a wheel: a wing endplate or bargeboard grazing the cylinder stays paint.
        labels[grown & ~tyre & ~pigment] = "alloy"
        labels[tyre & ~pigment] = "rubber"
        in_any_wheel |= grown
    labels[pigment] = "paint"
    accents = colour_match(hsv, car["accents"]) if car["accents"] else np.zeros(len(faces), bool)
    accents &= ~in_any_wheel
    if accents.any():
        tree = cKDTree(centres)
        body = ~in_any_wheel
        for index in np.where(accents)[0]:
            near = [j for j in tree.query_ball_point(centres[index], ACCENT_RADIUS) if body[j] and j != index]
            if near and np.mean(pigment[near]) >= ACCENT_NEIGHBOUR_PAINT:
                labels[index] = "paint"
    # Livery islands enclosed by pigment.
    free = ~pigment & ~in_any_wheel
    keep = free[first] & free[second]
    graph = coo_matrix((np.ones(int(keep.sum())), (first[keep], second[keep])), shape=(len(faces), len(faces)))
    _, component = connected_components(graph, directed=False)
    enclosed = np.ones(component.max() + 1, bool)
    for x, y in ((first, second), (second, first)):
        leak = free[x] & ~free[y] & ~pigment[y]
        enclosed[component[x[leak]]] = False
    island_area = np.bincount(component[free], weights=area[free], minlength=len(enclosed))
    island_faces = np.bincount(component[free], minlength=len(enclosed))
    island_value = np.zeros(len(enclosed))
    island_accent = np.zeros(len(enclosed))
    for index in np.unique(component[free]):
        members = free & (component == index)
        island_value[index] = np.median(hsv[members, 2])
        island_accent[index] = accents[members].mean()
    livery = enclosed & (island_faces > 0) & (island_area < LIVERY_ISLAND_MAX_M2)
    livery &= (island_value >= LIVERY_ISLAND_MIN_VALUE) | (island_accent >= 0.5)
    labels[free & livery[component]] = "paint"
    return labels, wheels, hsv


def material(name, metallic, roughness, *, normal=None, coat=None, color=None):
    out = {
        "name": name,
        "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": metallic, "roughnessFactor": roughness},
    }
    if color is not None:
        out["pbrMetallicRoughness"]["baseColorFactor"] = color
    if normal is not None:
        out["normalTexture"] = {"index": 1, "scale": normal}
    if coat is not None:
        out["extensions"] = {"KHR_materials_clearcoat": {"clearcoatFactor": coat[0], "clearcoatRoughnessFactor": coat[1]}}
    return out


def geometry_proof(document, data):
    primitives = document["meshes"][0]["primitives"]
    attributes = primitives[0]["attributes"]
    assert all(p["attributes"] == attributes for p in primitives)
    triangles = np.concatenate([accessor(document, data, p["indices"]).reshape(-1, 3).astype("<u4") for p in primitives])
    order = np.lexsort((triangles[:, 2], triangles[:, 1], triangles[:, 0]))
    digest = lambda blob: hashlib.sha256(blob).hexdigest()
    return {
        "attributes": {k: digest(np.ascontiguousarray(accessor(document, data, i)).tobytes()) for k, i in sorted(attributes.items())},
        "orientedTriangleMultiset": digest(np.ascontiguousarray(triangles[order]).tobytes()),
        "sceneTransforms": digest(json.dumps([document["scenes"], document["nodes"]], sort_keys=True, separators=(",", ":")).encode()),
    }


VIEWS = {"three_quarter_front": (35, 25), "side_left": (90, 8), "side_right": (-90, 8), "rear_three_quarter": (215, 25), "top": (0, 88)}
LABEL_COLOURS = {"paint": (225, 40, 40), "rubber": (40, 40, 40), "alloy": (80, 200, 255), "trim": (150, 150, 150)}


def debug_render(positions, faces, labels, up_axis, path, title):
    """Faces coloured by label, flat Lambert shading, painter's order, in the car's own frame."""
    centre = (positions.min(0) + positions.max(0)) / 2
    scale = np.abs(positions - centre).max() * 1.1
    size, tiles = 480, []
    colours = np.array([LABEL_COLOURS[label] for label in labels], float)
    for name, (yaw, pitch) in VIEWS.items():
        y, p = np.radians(yaw), np.radians(pitch)
        ry = np.array([[np.cos(y), 0, -np.sin(y)], [0, 1, 0], [np.sin(y), 0, np.cos(y)]])
        rx = np.array([[1, 0, 0], [0, np.cos(p), -np.sin(p)], [0, np.sin(p), np.cos(p)]])
        q = (positions - centre) @ up_axis.T @ (rx @ ry).T
        xy = np.stack([q[:, 0], -q[:, 1]], 1) / scale * size / 2 + size / 2
        tri = q[faces]
        n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        n = np.divide(n, np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)
        shade = 0.45 + 0.55 * np.abs(n @ np.array([0.3, 0.5, 0.81]))
        image = np.full((size, size, 3), 232, np.uint8)
        points = np.rint(xy[faces] * 4).astype(np.int32)
        for f in np.argsort(tri[:, :, 2].mean(1)):
            cv2.fillConvexPoly(image, points[f], tuple(int(c) for c in colours[f] * shade[f]), lineType=cv2.LINE_AA, shift=2)
        cv2.putText(image, name, (8, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 1)
        tiles.append(image)
    strip = np.concatenate(tiles, 1)
    legend = np.full((34, strip.shape[1], 3), 255, np.uint8)
    x = 8
    for label, colour in LABEL_COLOURS.items():
        cv2.rectangle(legend, (x, 8), (x + 18, 26), colour, -1)
        cv2.putText(legend, label, (x + 24, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 1)
        x += 130
    cv2.putText(legend, title, (x + 20, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 1)
    cv2.imwrite(str(path), cv2.cvtColor(np.concatenate([legend, strip], 0), cv2.COLOR_RGB2BGR))


def shown(path):
    try:
        return str(path.resolve().relative_to(ROOT))
    except ValueError:
        return str(path)


def build(key, out_dir):
    source = APP / "assets/idol" / f"{key}.glb"
    destination = out_dir / f"{key}.materials.glb"
    if destination.resolve() == source.resolve():
        raise ValueError("Refusing to overwrite the source GLB")
    blob = source.read_bytes()
    doc, data = read_glb(source)
    if len(doc["meshes"]) != 1 or len(doc["meshes"][0]["primitives"]) != 1 or len(doc["materials"]) != 1:
        raise ValueError("Expected the generator's single-mesh, single-material source")
    prim = doc["meshes"][0]["primitives"][0]
    positions = accessor(doc, data, prim["attributes"]["POSITION"]).astype(float)
    uv = accessor(doc, data, prim["attributes"]["TEXCOORD_0"]).astype(float)
    faces = accessor(doc, data, prim["indices"]).reshape(-1, 3).astype(np.int64)
    before = geometry_proof(doc, data)
    source_material = doc["materials"][0]
    rgb = face_votes(uv, faces, image_for(doc, data, source_material["pbrMetallicRoughness"]["baseColorTexture"]["index"]))
    metal = face_votes(uv, faces, image_for(doc, data, source_material["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"]))[:, 2] / 255
    lane = json.loads(LANE_HUBS.read_text())["wheelHubs"]["cars"][key]
    refit = json.loads(HUB_REFIT.read_text())[key]
    axis0 = np.asarray(lane["axleAxisSource"], float)
    axis0 = np.divide(axis0, np.linalg.norm(axis0))
    labels, wheels, _ = material_regions(key, positions, faces, rgb, metal, axis0, refit)

    paint_name, paint_tint = CARS[key]["names"]
    surfaces = {
        # Gloss from a full, smooth clearcoat over a dielectric pigment; never metal, never a lowered
        # specular (A13). The reconstructed normal map tilts 12 deg median, so paint carries none.
        "paint": material(paint_name, 0.0, 0.36, coat=(1.0, 0.05), color=paint_tint),
        # Machined rims and hub hardware: metal with moderate polish; normal map kept, softened.
        "alloy": material("Wheel | machined alloy", 1.0, 0.28, normal=0.3),
        "rubber": material("Tyre | slick racing rubber", 0.0, 0.86, normal=0.5),
        # Carbon tub, halo or roll hoop, suspension and floor: dielectric composite.
        "trim": material("Trim | carbon composite and suspension", 0.0, 0.5, normal=0.3),
    }
    counts = {label: int(np.sum(labels == label)) for label in surfaces}
    if any(count == 0 for count in counts.values()):
        raise ValueError(f"Empty surface region: {counts}")

    normal_texture = source_material["normalTexture"]["index"]
    normal_image, normal_blob = image_bytes(doc, data, normal_texture)
    if normal_image["mimeType"] != "image/png":
        raise ValueError("Expected a lossless PNG normal map (A12)")
    _, albedo_blob = image_bytes(doc, data, source_material["pbrMetallicRoughness"]["baseColorTexture"]["index"])
    albedo_mime = doc["images"][doc["textures"][source_material["pbrMetallicRoughness"]["baseColorTexture"]["index"]]["source"]]["mimeType"]

    views, packed = [], bytearray()

    def add(chunk, **fields):
        packed.extend(b"\0" * (-len(packed) % 4))
        views.append(dict(buffer=0, byteOffset=len(packed), byteLength=len(chunk), **fields))
        packed.extend(chunk)
        return len(views) - 1

    for old in sorted({doc["accessors"][a]["bufferView"] for a in prim["attributes"].values()}):
        view = doc["bufferViews"][old]
        start = view.get("byteOffset", 0)
        number = add(data[start : start + view["byteLength"]], **{k: view[k] for k in ["byteStride", "target"] if k in view})
        for index in prim["attributes"].values():
            if doc["accessors"][index]["bufferView"] == old:
                doc["accessors"][index]["bufferView"] = number
    # Machined rims get their own reflectance texture, as in tools/vesper-gt/surfaces.py. The atlas
    # under the rims is a dark warm grey (luminance median 45-47/255 on both cars), which as a metal
    # base colour reads as bronze-black rather than aluminium. Map atlas luminance into a neutral
    # aluminium band so the spoke detail survives, pad the UV islands, and fill the rest with the
    # median for clean mips.
    albedo = image_for(doc, data, source_material["pbrMetallicRoughness"]["baseColorTexture"]["index"]).astype(np.float32)
    shape = np.asarray([albedo.shape[1], albedo.shape[0]])
    alloy_mask = np.zeros(albedo.shape[:2], np.uint8)
    for triangle in faces[labels == "alloy"]:
        cv2.fillConvexPoly(alloy_mask, np.rint(uv[triangle] * shape).astype(np.int32), 255)
    alloy_mask = cv2.dilate(alloy_mask, np.ones((9, 9), np.uint8)) > 0
    luminance = np.add(np.add(np.multiply(albedo[..., 0], 0.2126), np.multiply(albedo[..., 1], 0.7152)), np.multiply(albedo[..., 2], 0.0722))
    silver = np.interp(luminance, ALLOY_LUMINANCE_IN, ALLOY_SILVER_OUT)
    silver = np.where(alloy_mask, silver, float(np.median(silver[alloy_mask])))
    machined = np.rint(np.stack([np.multiply(silver, 0.975), np.multiply(silver, 0.988), silver], axis=2)).clip(0, 255).astype(np.uint8)
    stream = io.BytesIO()
    Image.fromarray(machined).save(stream, "PNG", compress_level=6)
    surfaces["alloy"]["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 2}
    # Albedo and normal bytes are copied unchanged (no re-encode); the metallicRoughness map is dropped
    # because every material now states its metalness and roughness as factors.
    doc["images"] = [
        {"name": f"{key} albedo atlas (source bytes)", "mimeType": albedo_mime, "bufferView": add(albedo_blob)},
        {"name": f"{key} normal map (source PNG bytes)", "mimeType": "image/png", "bufferView": add(normal_blob)},
        {"name": f"{key} machined alloy reflectance", "mimeType": "image/png", "bufferView": add(stream.getvalue())},
    ]
    doc["textures"] = [{"source": i, "sampler": 0} for i in range(3)]
    doc["materials"] = list(surfaces.values())
    doc["extensionsUsed"] = sorted(set(doc.get("extensionsUsed", [])) | {"KHR_materials_clearcoat"})
    index_type, component = (np.dtype("<u2"), 5123) if len(positions) < 65536 else (np.dtype("<u4"), 5125)
    groups = []
    for i, label in enumerate(surfaces):
        indices = faces[labels == label].astype(index_type).ravel()
        info = {"bufferView": add(indices.tobytes(), target=34963), "componentType": component, "count": len(indices), "type": "SCALAR"}
        if i == 0:
            accessor_index = prim["indices"]
            doc["accessors"][accessor_index] = info
        else:
            accessor_index = len(doc["accessors"])
            doc["accessors"].append(info)
        groups.append({**prim, "indices": accessor_index, "material": i})
    doc["meshes"][0]["primitives"] = groups
    doc["bufferViews"] = views
    packed.extend(b"\0" * (-len(packed) % 4))
    doc["buffers"] = [{"byteLength": len(packed)}]
    after = geometry_proof(doc, bytes(packed))
    if before != after:
        raise ValueError("Vertex attributes, oriented topology or node transforms changed")
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    glb = b"glTF" + struct.pack("<II", 2, 28 + len(header) + len(packed)) + struct.pack("<I", len(header)) + b"JSON" + header
    glb += struct.pack("<I", len(packed)) + b"BIN\0" + bytes(packed)
    destination.write_bytes(glb)

    # Debug renders in the levelled frame src/scene.ts applies (YXZ correction Euler), car upright.
    ex, ey, ez = lane["correctionEuler"]
    cx, sx, cy, sy, cz, sz = np.cos(ex), np.sin(ex), np.cos(ey), np.sin(ey), np.cos(ez), np.sin(ez)
    rot = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    debug = out_dir / f"{key}.materials-labels.png"
    debug_render(positions, faces, labels, rot, debug, key)

    provenance = {
        "schema": "aura3d.material-partition/1",
        "key": key,
        "parent": {"path": shown(source), "sha256": hashlib.sha256(blob).hexdigest(), "bytes": len(blob)},
        "output": {"path": shown(destination), "sha256": hashlib.sha256(glb).hexdigest(), "bytes": len(glb)},
        "script": "tools/retired17/turbo-car-materials.py",
        "precedent": "tools/vesper-gt/surfaces.py (commit 257c88f58); lessons A11-A13",
        "method": "Face labels from a 4-sample interior vote of the albedo atlas and metalness map, combined with fitted wheel cylinders; vertex buffer, albedo and normal bytes copied unchanged.",
        "geometryProof": before,
        "triangles": int(len(faces)),
        "labelTriangles": counts,
        "materials": {label: surfaces[label] for label in surfaces},
        "thresholds": {
            "paint": CARS[key]["paint"],
            "accents": CARS[key]["accents"],
            "accentNeighbourhood": {"radiusM": ACCENT_RADIUS, "minPaintFraction": ACCENT_NEIGHBOUR_PAINT},
            "wheelCylinderMargins": {"radius": WHEEL_RADIUS_MARGIN, "halfWidth": WHEEL_WIDTH_MARGIN},
            "minRimMetalContrast": MIN_RIM_CONTRAST,
            "maxTreadCircleResidualM": MAX_TREAD_RESIDUAL,
            "sidewallReachM": SIDEWALL_REACH_M,
            "treadCrownReachRadii": TREAD_CROWN_REACH,
            "alloyReflectance": {"luminanceIn": ALLOY_LUMINANCE_IN, "silverOut": ALLOY_SILVER_OUT},
            "liveryIsland": {"maxAreaM2": LIVERY_ISLAND_MAX_M2, "minValue": LIVERY_ISLAND_MIN_VALUE},
        },
        "wheels": wheels,
        "notLabelled": {
            "glass": "None in the mesh: open-wheel single seater with no canopy or windscreen; the halo / roll hoop is trim.",
            "lamps": "None in the mesh: no lamp lens found in the albedo or geometry.",
        },
        "dropped": ["metallicRoughnessTexture (generator metalness median 0.62-0.69 painted the body as metal; replaced by per-material factors)"],
        "debugImage": shown(debug),
    }
    (out_dir / f"{key}.materials.json").write_text(json.dumps(provenance, indent=1) + "\n")
    print(json.dumps({"key": key, "output": provenance["output"], "labelTriangles": counts}))


if __name__ == "__main__":
    guard_numpy()
    args = sys.argv[1:]
    out = APP / "assets/idol"
    if "--out-dir" in args:
        position = args.index("--out-dir")
        out = Path(args[position + 1]).resolve()
        del args[position : position + 2]
    if len(args) != 1 or args[0] not in CARS:
        raise SystemExit(f"usage: turbo-car-materials.py <{'|'.join(CARS)}> [--out-dir DIR]")
    out.mkdir(parents=True, exist_ok=True)
    build(args[0], out)
