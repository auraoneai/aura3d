"""Wheel cut for generated cars (PRD §2.5.4 / M20) — Blender headless.

    blender --background --python cut_wheels.py -- <in.glb> <out.glb> <hubs.json>

hubs.json: {"hubs": [{"center": [x, y, z], "radius": r, "width": w, "axis": "x"}, ...]}
(model space of <in.glb>, metres; axis = wheel spin axis, default "x").

For each hub, deletes every face whose centroid lies inside the wheel
cylinder (radius * 1.04, width * 1.1), then fills each resulting boundary
loop with a grid/ngon cap so the arch is closed (no see-through holes).
Writes <out.glb>.cut.json: faces removed per hub, open-boundary edge count
after capping (must be 0 for a clean result), and the face count.
Exits 3 when no faces were inside any hub (wrong coordinates) or when
boundary edges remain after capping.
"""

import json
import sys

import bmesh
import bpy
from mathutils import Vector


def parse_args():
    argv = sys.argv
    args = argv[argv.index("--") + 1:] if "--" in argv else []
    return args[0], args[1], args[2]


def main():
    in_path, out_path, hubs_path = parse_args()
    hubs = json.load(open(hubs_path))["hubs"]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=in_path)
    objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    # glTF importer converts +Y-up to Blender +Z-up: (x, y, z)_gltf -> (x, -z, y)_blender.
    to_blender = lambda v: Vector((v[0], -v[2], v[1]))
    axis_map = {"x": Vector((1, 0, 0)), "y": Vector((0, 0, 1)), "z": Vector((0, -1, 0))}
    mw = obj.matrix_world
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    report = {"hubs": [], "facesBefore": len(bm.faces)}
    total_removed = 0
    for hub in hubs:
        c = to_blender(hub["center"])
        a = axis_map[hub.get("axis", "x")]
        r = hub["radius"] * 1.04
        half_w = hub["width"] * 1.1 / 2
        doomed = []
        for f in bm.faces:
            p = mw @ f.calc_center_median()
            d = p - c
            along = d.dot(a)
            radial = (d - a * along).length
            if abs(along) <= half_w and radial <= r:
                doomed.append(f)
        bmesh.ops.delete(bm, geom=doomed, context="FACES")
        report["hubs"].append({"center": hub["center"], "facesRemoved": len(doomed)})
        total_removed += len(doomed)
    # Cap the holes: fill boundary loops.
    boundary = [e for e in bm.edges if e.is_boundary]
    if boundary:
        bmesh.ops.holes_fill(bm, edges=boundary, sides=0)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    remaining = sum(1 for e in bm.edges if e.is_boundary)
    report.update({"facesRemovedTotal": total_removed, "boundaryEdgesBeforeCap": len(boundary), "boundaryEdgesAfterCap": remaining, "facesAfter": len(bm.faces)})
    bm.to_mesh(obj.data)
    bm.free()
    with open(out_path + ".cut.json", "w") as fh:
        json.dump(report, fh, indent=1)
    if total_removed == 0:
        print("cut_wheels: no faces inside any hub — check hub coordinates", file=sys.stderr)
        sys.exit(3)
    if remaining > 0:
        print(f"cut_wheels: {remaining} boundary edges remain after capping — visible holes", file=sys.stderr)
        sys.exit(3)
    bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_yup=True, export_apply=True)
    print(f"cut_wheels: removed {total_removed} faces, capped {len(boundary)} boundary edges")


main()
