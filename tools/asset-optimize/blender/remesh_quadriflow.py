"""PRD-05 §6.5 — QuadriFlow remesh for generated assets (Blender LTS headless).

Runs inside Blender:

    blender --background --python remesh_quadriflow.py -- <in.glb> <out.glb> [--target-faces N]

Steps (§6.5 items 1, 2, 4):
  1. Import the generated GLB, join its meshes.
  2. `object.quadriflow_remesh(target_faces=...)` to the profile target.
  3. UVs: try transferring the provider UVs onto the remeshed topology via a
     data-transfer modifier against a hidden copy of the source; fall back to
     Smart UV project (4 px margin per 1024 = 0.00390625 island_margin) when
     the source has no UVs or the transfer leaves them empty.
  4. Export the remeshed mesh as GLB (normals: export smooth shading;
     QuadriFlow output is manifold so doubleSided is cleared by the TS side).
"""

import json
import sys

import bpy


def parse_args():
    argv = sys.argv
    idx = argv.index("--") if "--" in argv else len(argv)
    args = argv[idx + 1:]
    in_path, out_path = args[0], args[1]
    target = 25000
    if "--target-faces" in args:
        target = int(args[args.index("--target-faces") + 1])
    return in_path, out_path, target


def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def join_meshes(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def has_uv_layer(obj):
    return len(obj.data.uv_layers) > 0


def transfer_uvs(source_obj, target_obj):
    """Data-transfer UV loops from source onto the remeshed target."""
    mod = target_obj.modifiers.new(name="uv_xfer", type="DATA_TRANSFER")
    mod.object = source_obj
    mod.use_loop_data = True
    mod.data_types_loops = {"UV"}
    mod.loop_mapping = "POLYINTERP_NEAREST"
    bpy.context.view_layer.objects.active = target_obj
    bpy.ops.object.datalayout_transfer(modifier="uv_xfer")
    bpy.ops.object.modifier_apply(modifier="uv_xfer")


def smart_uv(obj):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    # 4 px margin per 1024 (§6.5 item 2): island_margin is normalized → 4/1024.
    bpy.ops.uv.smart_project(angle_limit=1.1519, island_margin=4.0 / 1024.0, area_weight=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def main():
    in_path, out_path, target = parse_args()
    clean_scene()
    objs = import_glb(in_path)
    if not objs:
        raise RuntimeError(f"no meshes in {in_path}")
    src = join_meshes(objs)

    # Keep a hidden duplicate for UV transfer.
    bpy.ops.object.select_all(action="DESELECT")
    src.select_set(True)
    bpy.context.view_layer.objects.active = src
    bpy.ops.object.duplicate()
    source_copy = bpy.context.view_layer.objects.active
    source_copy.hide_render = True
    source_copy.hide_viewport = True

    bpy.context.view_layer.objects.active = src
    src.select_set(True)
    kwargs = quadriflow_kwargs(target)
    # Blender 5.2.1 QuadriFlow returns {'CANCELLED'} ("mesh needs to be manifold")
    # on dense multi-million-face generator meshes even when they are manifold,
    # and the earlier script ignored that result and exported the unremeshed
    # input. Check the result; when QuadriFlow refuses the raw mesh, retry from a
    # pristine copy reduced to a density it accepts. QuadriFlow then rebuilds
    # the whole topology, so the pre-reduction's triangles never ship, and the
    # TS side re-measures the sliver ratio on the output (§6.5).
    method = "direct"
    if not run_quadriflow(src, kwargs):
        src_faces = len(source_copy.data.polygons)
        attempts = [("collapse", min(1.0, target * m / max(1, src_faces))) for m in (16, 8, 4)]
        attempts += [("voxel", n) for n in (64, 48, 32)]
        method = None
        for kind, param in attempts:
            bpy.data.objects.remove(src, do_unlink=True)
            src = duplicate_visible(source_copy)
            if kind == "collapse":
                mod = src.modifiers.new(name="prereduce", type="DECIMATE")
                mod.ratio = param
                bpy.ops.object.modifier_apply(modifier="prereduce")
            else:
                src.data.remesh_voxel_size = max(src.dimensions) / param
                bpy.ops.object.voxel_remesh()
            if run_quadriflow(src, kwargs):
                method = f"prereduce-{kind}-{param:.4g}"
                break
        if method is None:
            print(f"remesh_quadriflow: QuadriFlow refused {in_path} after all pre-reduction attempts", file=sys.stderr)
            sys.exit(3)
    print(f"remesh_quadriflow: method={method} faces={len(src.data.polygons)}")
    with open(out_path + ".remesh.json", "w") as fh:
        json.dump({"method": method, "faces": len(src.data.polygons), "targetFaces": target}, fh)

    # §6.5 item 2 — provider UVs via transfer when the source had them.
    if has_uv_layer(source_copy):
        try:
            transfer_uvs(source_copy, src)
        except RuntimeError:
            pass
    if not has_uv_layer(src):
        smart_uv(src)

    # Delete the transfer copy + anything hidden before export.
    for o in list(bpy.context.scene.objects):
        if o.hide_viewport or o.hide_render:
            bpy.data.objects.remove(o, do_unlink=True)

    # Step 4 (docstring): export SMOOTH shading. QuadriFlow output is flat by
    # default, so without this every quad exported with per-face normals and
    # the derivative rendered as faceted shards (65% flat-shaded tris on
    # bankChalkSet vs 1.4% in the source). Shade smooth with an angle limit so
    # genuinely hard edges (> 40°) stay crisp.
    bpy.ops.object.select_all(action="DESELECT")
    src.select_set(True)
    bpy.context.view_layer.objects.active = src
    if hasattr(bpy.ops.object, "shade_smooth_by_angle"):
        bpy.ops.object.shade_smooth_by_angle(angle=0.6981, keep_sharp_edges=True)
    else:
        bpy.ops.object.shade_smooth()
        if hasattr(src.data, "use_auto_smooth"):
            src.data.use_auto_smooth = True
            src.data.auto_smooth_angle = 0.6981

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_animations=True,
        export_skins=True,
        export_morph=True,
    )


def duplicate_visible(source_copy):
    """Visible working duplicate of the hidden pristine source."""
    work = source_copy.copy()
    work.data = source_copy.data.copy()
    bpy.context.scene.collection.objects.link(work)
    work.hide_render = False
    work.hide_viewport = False
    bpy.ops.object.select_all(action="DESELECT")
    work.select_set(True)
    bpy.context.view_layer.objects.active = work
    return work


def run_quadriflow(obj, kwargs):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    result = bpy.ops.object.quadriflow_remesh(**kwargs)
    return "FINISHED" in result


def quadriflow_kwargs(target):
    # Blender version-adaptive call: 3.x/4.x used use_target_faces/preserve_sharp/
    # preserve_boundary/adaptive_scale; 5.x renamed to use_preserve_sharp/
    # use_preserve_boundary and added a mode enum (FACES/RATIO/EDGE).
    available = {p.identifier for p in bpy.ops.object.quadriflow_remesh.get_rna_type().properties}
    kwargs = {}
    if "mode" in available:
        kwargs["mode"] = "FACES"
    elif "use_target_faces" in available:
        kwargs["use_target_faces"] = True
    kwargs["target_faces"] = target
    if "use_preserve_sharp" in available:
        kwargs["use_preserve_sharp"] = True
    elif "preserve_sharp" in available:
        kwargs["preserve_sharp"] = True
    if "use_preserve_boundary" in available:
        kwargs["use_preserve_boundary"] = True
    elif "preserve_boundary" in available:
        kwargs["preserve_boundary"] = True
    if "adaptive_scale" in available:
        kwargs["adaptive_scale"] = 0.0
    if "use_mesh_symmetry" in available:
        kwargs["use_mesh_symmetry"] = False
    return kwargs


main()
