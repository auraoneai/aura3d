import math
import os
import sys
import bpy

out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'corridorAlarmBeacon.clean.glb'
bpy.ops.wm.read_factory_settings(use_empty=True)

import numpy as np

def make_texture(name, size, pixel_fn):
    """Procedurally generate a packed image texture. pixel_fn(yy, xx) -> rgb float array."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size
    rgb = pixel_fn(yy, xx).astype(np.float32)
    alpha = np.ones((*rgb.shape[:2], 1), dtype=np.float32)
    rgba = np.concatenate([rgb, alpha], axis=2)
    img = bpy.data.images.new(name, width=size, height=size, alpha=False)
    img.pixels = rgba.reshape(-1).tolist()
    img.pack()
    return img

def height_to_normal(height, strength=1.0):
    """Derive a tangent-space normal map from a height field."""
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nz = np.ones_like(height)
    length = np.sqrt(dx * dx + dy * dy + nz * nz)
    nx = -dx / length
    ny = dy / length
    nz = nz / length
    return np.stack([(nx + 1) * 0.5, (ny + 1) * 0.5, (nz + 1) * 0.5], axis=2).astype(np.float32)

def mr_texture(size, roughness, metallic, variation=0.0, seed=3):
    """glTF metallic-roughness texture: G channel = roughness, B = metallic."""
    rng = np.random.default_rng(seed)
    noise = rng.normal(0.0, variation, (size, size)).astype(np.float32) if variation > 0 else np.zeros((size, size), dtype=np.float32)
    g = np.clip(roughness + noise, 0, 1)
    b = np.clip(metallic + noise * 0.5, 0, 1)
    r = np.zeros_like(g)
    return np.stack([r, g, b], axis=2)

def brushed_metal_height(xx, size):
    streak = 0.5 * np.sin(xx * 210.0) + 0.3 * np.sin(xx * 59.0)
    rng = np.random.default_rng(7)
    grain = rng.normal(0.0, 0.25, (size, size)).astype(np.float32)
    return streak + grain

def brushed_metal_px(yy, xx):
    # Powder-coated dark blue-grey metal: vertical machining streaks + fine grain.
    streak = 0.018 * np.sin(xx * 210.0 + np.sin(yy * 13.0) * 1.7) + 0.012 * np.sin(xx * 59.0)
    rng = np.random.default_rng(7)
    grain = rng.normal(0.0, 0.011, yy.shape).astype(np.float32)
    wear = 0.02 * np.clip(np.sin(yy * 5.0 + 1.0), 0, 1)  # faint horizontal wear bands
    v = 0.5 + streak + grain + wear
    r = 0.115 * v
    g = 0.135 * v
    b = 0.155 * v
    return np.stack([np.clip(r, 0, 1), np.clip(g, 0, 1), np.clip(b, 0, 1)], axis=2)

def fluted_lens_px(yy, xx):
    # Rotating-beacon lens: vertical fluting ribs modulate brightness like real molded glass.
    flute = 0.55 + 0.45 * np.abs(np.sin(xx * math.pi * 24.0))
    rng = np.random.default_rng(11)
    grain = rng.normal(0.0, 0.02, yy.shape).astype(np.float32)
    depth = np.clip(flute + grain, 0.05, 1.0)
    r = np.clip(0.85 * depth + 0.15, 0, 1)
    g = np.clip(0.03 * depth, 0, 1)
    b = np.clip(0.015 * depth, 0, 1)
    return np.stack([r, g, b], axis=2)

def material(name, color, metallic=0.0, roughness=0.5, emission=None, strength=0.0, texture=None, emission_texture=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if emission:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1)
        bsdf.inputs['Emission Strength'].default_value = strength
    if texture is not None:
        tex = m.node_tree.nodes.new('ShaderNodeTexImage')
        tex.image = texture
        m.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        # Texture carries the real colour; the factor must not darken it twice.
        bsdf.inputs['Base Color'].default_value = (1, 1, 1, 1)
        if emission_texture:
            m.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Emission Color'])
    return m

TEX_SIZE = 256
metal_tex = make_texture('powder-coated brushed metal 256', TEX_SIZE, brushed_metal_px)
_yy0, _xx0 = np.mgrid[0:TEX_SIZE, 0:TEX_SIZE].astype(np.float32) / TEX_SIZE
metal_nrm = make_texture('brushed metal normal 256', TEX_SIZE, lambda yy, xx: height_to_normal(brushed_metal_height(xx, TEX_SIZE), strength=6.0))
metal_mr = make_texture('brushed metal mr 256', TEX_SIZE, lambda yy, xx: mr_texture(TEX_SIZE, 0.28, 0.72, variation=0.05, seed=5))
lens_tex = make_texture('fluted red warning lens 256', TEX_SIZE, fluted_lens_px)
lens_nrm = make_texture('fluted lens normal 256', TEX_SIZE, lambda yy, xx: height_to_normal(0.5 + 0.5 * np.sin(xx * math.pi * 24.0), strength=10.0))
lens_mr = make_texture('lens mr 256', TEX_SIZE, lambda yy, xx: mr_texture(TEX_SIZE, 0.22, 0.05, variation=0.02, seed=9))
rubber_tex = make_texture('rubber grain 256', TEX_SIZE, lambda yy, xx: (lambda n: np.stack([np.clip(0.028+n,0,1), np.clip(0.032+n,0,1), np.clip(0.036+n,0,1)], axis=2))(np.random.default_rng(21).normal(0.0, 0.01, yy.shape).astype(np.float32)))
rubber_nrm = make_texture('rubber normal 256', TEX_SIZE, lambda yy, xx: height_to_normal(np.random.default_rng(23).normal(0.0, 1.0, yy.shape).astype(np.float32), strength=2.0))
rubber_mr = make_texture('rubber mr 256', TEX_SIZE, lambda yy, xx: mr_texture(TEX_SIZE, 0.72, 0.0, variation=0.04, seed=17))

def wire_pbr(m, base=None, normal=None, mr=None):
    """Attach normal/metallic-roughness textures to a material created by material()."""
    tree = m.node_tree
    bsdf = tree.nodes.get('Principled BSDF')
    if normal is not None:
        ntex = tree.nodes.new('ShaderNodeTexImage')
        ntex.image = normal
        nmap = tree.nodes.new('ShaderNodeNormalMap')
        tree.links.new(ntex.outputs['Color'], nmap.inputs['Color'])
        tree.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    if mr is not None:
        mtex = tree.nodes.new('ShaderNodeTexImage')
        mtex.image = mr
        sep = tree.nodes.new('ShaderNodeSeparateColor')
        tree.links.new(mtex.outputs['Color'], sep.inputs['Color'])
        tree.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        tree.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])
    return m

metal = wire_pbr(material('powder-coated dark metal', (0.055, 0.065, 0.075), 0.72, 0.28, texture=metal_tex), normal=metal_nrm, mr=metal_mr)
rubber = wire_pbr(material('black rubber gasket', (0.012, 0.014, 0.016), 0.0, 0.72, texture=rubber_tex), normal=rubber_nrm, mr=rubber_mr)
lens = wire_pbr(material('red alarm lens', (1, 1, 1), 0.05, 0.22, (1.0, 0.018, 0.006), 3.2, texture=lens_tex, emission_texture=True), normal=lens_nrm, mr=lens_mr)

def finish(obj, mat):
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    bevel = obj.modifiers.new('small manufactured edge bevel', 'BEVEL')
    bevel.width = 0.008
    bevel.segments = 2
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    try:
        bpy.ops.object.modifier_apply(modifier=bevel.name)
    except RuntimeError:
        pass
    obj.select_set(False)
    return obj

def cube(name, loc, scale, mat):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(o, mat)

def cyl(name, loc, radius, depth, mat, vertices=24, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    return finish(o, mat)

def torus(name, loc, major, minor, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor, major_segments=24, minor_segments=6, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    return finish(o, mat)

# Grounded wall-mounted beacon, exported +Y up by glTF exporter. Local Blender z is vertical.
cube('wall mounting plate', (0, 0.035, 0.22), (0.14, 0.025, 0.21), metal)
cube('plate top lip', (0, 0.015, 0.405), (0.15, 0.04, 0.025), rubber)
cube('plate bottom lip', (0, 0.015, 0.035), (0.15, 0.04, 0.025), rubber)
cyl('beacon base collar', (0, -0.045, 0.22), 0.135, 0.10, metal, 24, (math.pi / 2, 0, 0))
cyl('rubber base seal', (0, -0.102, 0.22), 0.122, 0.018, rubber, 24, (math.pi / 2, 0, 0))
bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, location=(0, -0.132, 0.22), scale=(0.105, 0.075, 0.145))
dome = bpy.context.object
dome.name = 'red faceted warning lens'
dome.scale = (0.105, 0.075, 0.145)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
dome.data.materials.append(lens)
for p in dome.data.polygons:
    p.use_smooth = True
# Protective cage: three vertical ribs and two horizontal hoops.
for angle in (0, 2 * math.pi / 3, 4 * math.pi / 3):
    x = math.sin(angle) * 0.096
    zoff = math.cos(angle) * 0.096
    rib = cube('cage vertical rib', (x, -0.178, 0.22 + zoff * 0.25), (0.008, 0.008, 0.15), metal)
    rib.rotation_euler[1] = angle
torus('cage lower hoop', (0, -0.132, 0.17), 0.102, 0.007, metal, (math.pi / 2, 0, 0))
torus('cage upper hoop', (0, -0.132, 0.27), 0.102, 0.007, metal, (math.pi / 2, 0, 0))
cyl('top cap', (0, -0.132, 0.355), 0.055, 0.025, metal, 24, (math.pi / 2, 0, 0))

os.makedirs(os.path.dirname(out) or '.', exist_ok=True)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True, export_apply=True, export_image_format='AUTO')
