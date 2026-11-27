"""Bake ambient occlusion for a static GLB into a PNG using Blender/Cycles.

Usage:
  blender --background --python tools/retired17/blender_bake_ao.py -- in.glb out.png [size]

This is deliberately bake-only: the GLB is not re-exported, so geometry,
materials, hierarchy, and provenance-bearing bytes are not mutated by Blender.
The returned PNG is later bound into the existing glTF occlusion slot.
"""
import sys
import bpy


def parse_args():
    argv = sys.argv
    idx = argv.index("--") if "--" in argv else len(argv)
    args = argv[idx + 1:]
    return args[0], args[1], int(args[2]) if len(args) > 2 else 512


def main():
    in_path, out_path, size = parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=in_path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"no mesh objects in {in_path}")

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.render.bake.use_pass_direct = False
    scene.render.bake.use_pass_indirect = False
    scene.render.bake.use_pass_color = True

    image = bpy.data.images.new("baked_ao", width=size, height=size, alpha=False, float_buffer=False)
    image.colorspace_settings.name = "Non-Color"

    materials = set()
    for obj in meshes:
        if not obj.data.uv_layers:
            raise RuntimeError(f"mesh {obj.name} has no UV layer for AO bake")
        for mat in obj.data.materials:
            if mat:
                materials.add(mat)
    if not materials:
        raise RuntimeError("mesh objects have no materials")

    for mat in materials:
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        node = nodes.get("__ao_bake_target__")
        if node is None:
            node = nodes.new("ShaderNodeTexImage")
            node.name = "__ao_bake_target__"
        node.image = image
        nodes.active = node

    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]

    # For these generated static props all mesh islands share one UV atlas.
    # use_selected_to_active is false: Blender bakes every selected mesh into
    # the shared active image target rather than transferring between copies.
    bpy.ops.object.bake(type="AO", margin=8, use_clear=True, use_selected_to_active=False)

    image.filepath_raw = out_path
    image.file_format = "PNG"
    image.save()


main()
