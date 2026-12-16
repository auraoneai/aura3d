#!/usr/bin/env python3
"""
Independent headless Blender Cycles path-traced reference renderer for Aura3D WP24 (B01-B10).

Invoked by `cycles-reference.mjs` via:
  blender --background --factory-startup --python cycles_render.py -- \\
      --spec <spec.json> --out <seq_dir> [--samples 512,1024,2048] \\
      [--max-samples 8192] [--device auto|optix|cuda|metal|cpu] [--allow-low-samples]

Produces exact byte-conformant WP24 reference planes per frame:
  - <frame>.png        : Lossless 8-bit RGB sRGB display PNG (Khronos PBR Neutral tone curve)
  - <frame>.exr        : Canonical uncompressed float32 scanline OpenEXR (B,G,R, increasing Y)
  - <frame>.ids        : Raw little-endian Uint32Array projected mask IDs (0=bg, 1..N=masks)
  - <frame>.motion     : Raw little-endian Float32Array (dx, dy) unjittered screen optical flow
  - <frame>.visibility : Raw Uint8Array temporal visibility codes (0=bg, 1=vis, 2=disoccl, 3=other)
  - <frame>.normals    : Raw little-endian Float32Array unit world XYZ normals (B06, Y-up)
  - <frame>.<ctrl>.{png,exr,ids} : Isolation control variants (B01 alternate, B02 clear, B03 reflection)
  - cycles-result.json : Convergence proof + per-frame metadata (visibleIds, etc.)
"""

import argparse
import json
import math
import os
import struct
import sys
import tempfile
import time
import zlib

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Coordinate-system conversions: Aura3D/Three.js (RH Y-up) <-> Blender (RH Z-up)
# ---------------------------------------------------------------------------
# Proper rotation Rx(+90 deg): (x, y, z)_aura -> (x, -z, y)_blender
R_A2B = Matrix((
    (1.0, 0.0,  0.0, 0.0),
    (0.0, 0.0, -1.0, 0.0),
    (0.0, 1.0,  0.0, 0.0),
    (0.0, 0.0,  0.0, 1.0),
))
R_B2A = R_A2B.inverted()


def a2b_pos(v):
    return Vector((float(v[0]), -float(v[2]), float(v[1])))


def a2b_pos_arr(pts):
    """Convert Nx3 float array from Aura Y-up to Blender Z-up."""
    out = np.empty_like(pts, dtype=np.float32)
    out[:, 0] = pts[:, 0]
    out[:, 1] = -pts[:, 2]
    out[:, 2] = pts[:, 1]
    return out


def a2b_mat4_colmajor(m16):
    """Convert column-major 16-float Aura/Three.js 4x4 matrix to Blender Matrix."""
    m = Matrix((
        (m16[0], m16[4], m16[8],  m16[12]),
        (m16[1], m16[5], m16[9],  m16[13]),
        (m16[2], m16[6], m16[10], m16[14]),
        (m16[3], m16[7], m16[11], m16[15]),
    ))
    return R_A2B @ m @ R_B2A


def srgb_to_linear_scalar(c):
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str):
    s = hex_str.lstrip("#")
    r = int(s[0:2], 16) / 255.0
    g = int(s[2:4], 16) / 255.0
    b = int(s[4:6], 16) / 255.0
    return (srgb_to_linear_scalar(r), srgb_to_linear_scalar(g), srgb_to_linear_scalar(b))


def hex_to_u8(hex_str):
    s = hex_str.lstrip("#")
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))


# ---------------------------------------------------------------------------
# Color management & canonical file writers (EXR + lossless RGB8 PNG)
# ---------------------------------------------------------------------------
def khronos_pbr_neutral(rgb_lin):
    """Exact Khronos PBR Neutral tone-mapping operator (matches Three.js NeutralToneMapping & Aura3D)."""
    color = np.maximum(rgb_lin.astype(np.float64), 0.0)
    start_compression = 0.76  # 0.8 - 0.04
    desaturation = 0.15

    x = np.min(color, axis=-1, keepdims=True)
    offset = np.where(x < 0.08, x - 6.25 * x * x, 0.04)
    color = color - offset

    peak = np.max(color, axis=-1, keepdims=True)
    d = 1.0 - start_compression
    new_peak = 1.0 - (d * d) / np.maximum(peak + d - start_compression, 1e-12)
    scale = new_peak / np.maximum(peak, 1e-12)
    compressed = color * scale
    g = 1.0 - 1.0 / (desaturation * np.maximum(peak - new_peak, 0.0) + 1.0)
    compressed = compressed * (1.0 - g) + new_peak * g
    return np.where(peak < start_compression, color, compressed).astype(np.float32)


def linear_to_srgb_u8(rgb_lin):
    c = np.clip(rgb_lin, 0.0, 1.0)
    srgb = np.where(
        c <= 0.0031308,
        c * 12.92,
        1.055 * np.power(np.maximum(c, 0.0031308), 1.0 / 2.4) - 0.055,
    )
    return np.clip(np.round(srgb * 255.0), 0, 255).astype(np.uint8)


def display_from_radiance(rgb_f32, recipe="matched"):
    if recipe == "default":
        mapped = khronos_pbr_neutral(rgb_f32)
    else:
        mapped = khronos_pbr_neutral(rgb_f32)
    return linear_to_srgb_u8(mapped)


def write_png_rgb8(path, rgb_u8):
    """Write a strictly lossless 8-bit RGB PNG with valid CRC32 chunks (validate.mjs:decodeDisplay)."""
    h, w, ch = rgb_u8.shape
    assert ch == 3 and rgb_u8.dtype == np.uint8

    def chunk(tag, payload):
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    rows = np.ascontiguousarray(rgb_u8, dtype=np.uint8)
    raw = b"".join(b"\x00" + rows[y].tobytes() for y in range(h))
    idat = zlib.compress(raw, level=6)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", ihdr))
        f.write(chunk(b"IDAT", idat))
        f.write(chunk(b"IEND", b""))


def write_canonical_exr(path, rgb_f32):
    """Write exact uncompressed single-part scanline FLOAT OpenEXR matching capture.mjs:decodeRadiance."""
    h, w, ch = rgb_f32.shape
    assert ch == 3
    rgb = np.ascontiguousarray(rgb_f32, dtype="<f4")
    if not np.all(np.isfinite(rgb)):
        raise ValueError("Nonfinite radiance encountered while writing EXR")

    def i32(*vals):
        return struct.pack(f"<{len(vals)}i", *vals)

    def s0(s):
        return s.encode("ascii") + b"\x00"

    def attr(name, typ, data):
        return s0(name) + s0(typ) + i32(len(data)) + data

    channels = b"".join(s0(name) + i32(2, 0, 1, 1) for name in ("B", "G", "R")) + b"\x00"
    box = i32(0, 0, w - 1, h - 1)
    zero = b"\x00"
    one = i32(0x3F800000)
    header = b"".join([
        i32(20000630, 2),
        attr("channels", "chlist", channels),
        attr("compression", "compression", zero),
        attr("dataWindow", "box2i", box),
        attr("displayWindow", "box2i", box),
        attr("lineOrder", "lineOrder", zero),
        attr("pixelAspectRatio", "float", one),
        attr("screenWindowCenter", "v2f", i32(0, 0)),
        attr("screenWindowWidth", "float", one),
        zero,
    ])
    row_stride = 8 + 12 * w
    base_offset = len(header) + h * 8
    offsets = struct.pack(f"<{h}Q", *[base_offset + y * row_stride for y in range(h)])

    with open(path, "wb") as f:
        f.write(header)
        f.write(offsets)
        for y in range(h):
            f.write(struct.pack("<ii", y, 12 * w))
            # B, G, R order (c = 2, 1, 0)
            f.write(rgb[y, :, 2].tobytes())
            f.write(rgb[y, :, 1].tobytes())
            f.write(rgb[y, :, 0].tobytes())


def read_uncompressed_exr(path):
    """Parse Blender single-part (4.x) or multi-part (5.x) uncompressed FLOAT OpenEXR into dict of channels."""
    with open(path, "rb") as f:
        data = f.read()
    magic, version = struct.unpack_from("<II", data, 0)
    if magic != 20000630:
        raise ValueError(f"Invalid EXR magic {magic} in {path}")
    is_multipart = bool(version & 0x1000)
    pos = 8
    parts = []
    while True:
        if is_multipart and data[pos] == 0:
            pos += 1
            break
        attrs = {}
        channels = []
        while data[pos] != 0:
            end = data.index(0, pos)
            name = data[pos:end].decode("ascii", errors="replace")
            pos = end + 1
            end = data.index(0, pos)
            atype = data[pos:end].decode("ascii", errors="replace")
            pos = end + 1
            size = struct.unpack_from("<i", data, pos)[0]
            pos += 4
            val = data[pos:pos + size]
            pos += size
            attrs[name] = (atype, val)
            if name == "channels":
                cpos = 0
                while val[cpos] != 0:
                    cend = val.index(0, cpos)
                    cname = val[cpos:cend].decode("ascii", errors="replace")
                    cpos = cend + 1
                    ptype = struct.unpack_from("<i", val, cpos)[0]
                    cpos += 16
                    channels.append((cname, ptype))
        pos += 1
        x0, y0, x1, y1 = struct.unpack("<iiii", attrs["dataWindow"][1])
        w, h = x1 - x0 + 1, y1 - y0 + 1
        comp = attrs["compression"][1][0]
        if comp != 0:
            raise ValueError(f"Expected uncompressed EXR (comp=0), got {comp}")
        part_name = attrs.get("name", (None, b""))[1].decode("ascii", errors="replace").rstrip("\0")
        parts.append((part_name, channels, w, h))
        if not is_multipart:
            break

    part_offsets = []
    for _, _, w, h in parts:
        offs = struct.unpack_from(f"<{h}Q", data, pos)
        pos += h * 8
        part_offsets.append(offs)

    flat_channels = {}
    for (part_name, channels, w, h), offs in zip(parts, part_offsets):
        ch_arrays = {cname: np.empty((h, w), dtype=np.float32) for cname, _ in channels}
        for row_idx in range(h):
            off = offs[row_idx]
            if is_multipart:
                _, y, _ = struct.unpack_from("<Iii", data, off)
                off += 12
            else:
                y, _ = struct.unpack_from("<ii", data, off)
                off += 8
            for cname, ptype in channels:
                if ptype != 2:
                    raise ValueError(f"Expected float32 EXR channel {cname}, got type {ptype}")
                ch_arrays[cname][y, :] = np.frombuffer(data, dtype="<f4", count=w, offset=off)
                off += w * 4
        for cname, arr in ch_arrays.items():
            flat_channels[cname] = arr
    return flat_channels


def get_pass(channels, pass_suffixes):
    """Look up a Blender pass channel regardless of ViewLayer prefix naming."""
    for suffix in pass_suffixes:
        for k, v in channels.items():
            if k == suffix or k.endswith("." + suffix):
                return v
    raise KeyError(f"Missing EXR pass matching {pass_suffixes}; available: {sorted(channels.keys())}")


# ---------------------------------------------------------------------------
# Cycles Device & Engine Configuration
# ---------------------------------------------------------------------------
def configure_cycles(scene, device_pref="auto"):
    scene.render.engine = "CYCLES"
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_animated_seed = False
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 12
    scene.cycles.transparent_max_bounces = 16
    scene.cycles.volume_bounces = 2
    scene.cycles.sample_clamp_direct = 0.0
    scene.cycles.sample_clamp_indirect = 10.0
    if hasattr(scene.cycles, "blur_glossy"):
        scene.cycles.blur_glossy = 0.5
    if hasattr(scene.cycles, "use_light_tree"):
        scene.cycles.use_light_tree = True
    # Box filter (width 1.0) integrates strictly over each pixel footprint without bleeding
    # adjacent high-intensity specular highlights across mask boundaries.
    if hasattr(scene.cycles, "pixel_filter_type"):
        scene.cycles.pixel_filter_type = "BOX"
    if hasattr(scene.cycles, "filter_width"):
        scene.cycles.filter_width = 1.0
    scene.render.use_motion_blur = False
    scene.render.fps = 60
    scene.render.fps_base = 1.0
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = 1.0
    scene.render.pixel_aspect_y = 1.0

    # Configure compute device
    prefs = bpy.context.preferences.addons["cycles"].preferences
    candidates = []
    pref_upper = (device_pref or "auto").upper()
    if pref_upper == "AUTO":
        candidates = ["OPTIX", "CUDA", "METAL", "NONE"]
    elif pref_upper == "CPU":
        candidates = ["NONE"]
    else:
        candidates = [pref_upper, "NONE"]

    chosen = "CPU"
    for dev_type in candidates:
        if dev_type == "NONE":
            scene.cycles.device = "CPU"
            chosen = "CPU"
            break
        try:
            prefs.compute_device_type = dev_type
            prefs.get_devices()
            gpu_devs = [d for d in prefs.devices if d.type == dev_type]
            if gpu_devs:
                for d in prefs.devices:
                    d.use = (d.type == dev_type)
                scene.cycles.device = "GPU"
                chosen = f"{dev_type}:{gpu_devs[0].name}"
                break
        except Exception:
            continue

    # Enable all required View Layer passes
    vl = scene.view_layers[0]
    vl.use_pass_combined = True
    vl.use_pass_z = True
    vl.use_pass_normal = True
    vl.use_pass_vector = True
    vl.use_pass_object_index = True
    vl.use_pass_material_index = True
    vl.use_pass_position = True

    if hasattr(scene.render.image_settings, "media_type"):
        scene.render.image_settings.media_type = "MULTI_LAYER_IMAGE"
    scene.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
    scene.render.image_settings.color_depth = "32"
    scene.render.image_settings.exr_codec = "NONE"

    return chosen


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for col in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras, bpy.data.images, bpy.data.node_groups):
        for item in list(col):
            if item.users == 0:
                col.remove(item)


# ---------------------------------------------------------------------------
# World / Environment / Lights
# ---------------------------------------------------------------------------
def build_daylight_sky_image():
    """Generate the exact CC0 B04/B05 daylight.mjs equirectangular linear HDRI (2048x1024)."""
    w, h = 2048, 1024
    patches = [
        (0, (192, 48, 48)),
        (512, (48, 192, 48)),
        (1024, (48, 48, 192)),
        (1536, (192, 192, 48)),
    ]
    # Blender image pixels are bottom-to-top RGBA float32
    arr = np.ones((h, w, 4), dtype=np.float32)
    y_idx = np.arange(h, dtype=np.float64)
    up = np.cos((y_idx + 0.5) * math.pi / h)
    r = np.where(up > 0, np.round(140.0 - 90.0 * up), 35.0) / 512.0
    g = np.where(up > 0, np.round(157.0 - 77.0 * up), 34.0) / 512.0
    b = np.where(up > 0, np.round(178.0 - 43.0 * up), 32.0) / 512.0
    # Top-down array first
    top = np.ones((h, w, 4), dtype=np.float32)
    top[:, :, 0] = r[:, None]
    top[:, :, 1] = g[:, None]
    top[:, :, 2] = b[:, None]
    for px, rgb in patches:
        for d in range(-8, 8):
            col = (px + w + d) % w
            top[h // 2 - 32:h // 2 - 16, col, 0] = rgb[0] / 512.0
            top[h // 2 - 32:h // 2 - 16, col, 1] = rgb[1] / 512.0
            top[h // 2 - 32:h // 2 - 16, col, 2] = rgb[2] / 512.0
    arr = np.ascontiguousarray(top[::-1, :, :], dtype=np.float32)
    img = bpy.data.images.new("DaylightSkyHDR", width=w, height=h, alpha=True, float_buffer=True)
    img.colorspace_settings.name = "Linear Rec.709" if "Linear Rec.709" in [c.name for c in img.colorspace_settings.bl_rna.properties["name"].enum_items] else "Non-Color"
    img.pixels.foreach_set(arr.ravel())
    img.pack()
    return img


def ensure_nodes(datablock):
    if bpy.app.version < (5, 0, 0) and hasattr(datablock, "use_nodes"):
        datablock.use_nodes = True
    return datablock.node_tree


def setup_world(scene, world_spec):
    world = bpy.data.worlds.new("BenchWorld")
    scene.world = world
    nt = ensure_nodes(world)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    lp = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixShader")
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_env = nt.nodes.new("ShaderNodeBackground")

    cam_col = hex_to_linear(world_spec.get("background", "#777777"))
    bg_cam.inputs["Color"].default_value = (*cam_col, 1.0)
    bg_cam.inputs["Strength"].default_value = 1.0

    mode = world_spec.get("mode", "studio_grey")
    if mode == "studio_grey":
        val = float(world_spec.get("envRadiance", 184.0 / 1024.0))
        bg_env.inputs["Color"].default_value = (val, val, val, 1.0)
        bg_env.inputs["Strength"].default_value = 1.0
    elif mode == "daylight_sky":
        img = build_daylight_sky_image()
        tex = nt.nodes.new("ShaderNodeTexEnvironment")
        tex.image = img
        nt.links.new(tex.outputs["Color"], bg_env.inputs["Color"])
        bg_env.inputs["Strength"].default_value = 1.0
    elif mode == "hemisphere":
        sky_col = hex_to_linear(world_spec.get("skyColor", "#ffffff"))
        gnd_col = hex_to_linear(world_spec.get("groundColor", "#58606b"))
        ambient = float(world_spec.get("ambient", 0.2))
        tc = nt.nodes.new("ShaderNodeTexCoord")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        mul_add = nt.nodes.new("ShaderNodeMath")
        mul_add.operation = "MULTIPLY_ADD"
        mul_add.inputs[1].default_value = 0.5
        mul_add.inputs[2].default_value = 0.5
        col_mix = nt.nodes.new("ShaderNodeMix")
        col_mix.data_type = "RGBA"
        col_mix.inputs[6].default_value = (*gnd_col, 1.0)
        col_mix.inputs[7].default_value = (*sky_col, 1.0)
        nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
        nt.links.new(sep.outputs["Z"], mul_add.inputs[0])
        nt.links.new(mul_add.outputs["Value"], col_mix.inputs[0])
        nt.links.new(col_mix.outputs[2], bg_env.inputs["Color"])
        bg_env.inputs["Strength"].default_value = ambient / math.pi
    elif mode == "solid":
        ambient = float(world_spec.get("ambient", 0.0))
        bg_env.inputs["Color"].default_value = (*cam_col, 1.0) if ambient > 0 else (0.0, 0.0, 0.0, 1.0)
        bg_env.inputs["Strength"].default_value = ambient / math.pi if ambient > 0 else 0.0
    else:
        bg_env.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
        bg_env.inputs["Strength"].default_value = 0.0

    nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs["Fac"])
    nt.links.new(bg_env.outputs["Background"], mix.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])


def set_camera_pose(cam_obj, cam_data, cam_spec, width, height):
    pos = a2b_pos(cam_spec["position"])
    tgt = a2b_pos(cam_spec["target"])
    cam_obj.location = pos
    direction = tgt - pos
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam_data.lens_unit = "FOV"
    cam_data.sensor_fit = "VERTICAL"
    cam_data.angle = math.radians(float(cam_spec["fov"]))
    cam_data.clip_start = float(cam_spec.get("near", 0.05))
    cam_data.clip_end = float(cam_spec.get("far", 500.0))


def create_light(scene, spec):
    kind = spec["kind"]
    name = spec.get("name", kind)
    if kind == "rectArea":
        ld = bpy.data.lights.new(name, type="AREA")
        ld.shape = "RECTANGLE"
        ld.size = float(spec["width"])
        ld.size_y = float(spec["height"])
        ld.energy = float(spec["intensity"]) * float(spec["width"]) * float(spec["height"])
        ld.color = hex_to_linear(spec.get("color", "#ffffff"))
        obj = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(obj)
        pos = a2b_pos(spec["position"])
        tgt = a2b_pos(spec.get("target", [0, 0, 0]))
        obj.location = pos
        obj.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()
        # Keep area lights invisible directly to camera rays to match Three.js RectAreaLight
        if hasattr(obj, "visible_camera"):
            obj.visible_camera = False
        return obj
    elif kind == "directional":
        ld = bpy.data.lights.new(name, type="SUN")
        ld.energy = float(spec["intensity"])
        ld.color = hex_to_linear(spec.get("color", "#ffffff"))
        ld.angle = math.radians(float(spec.get("angleDeg", 0.53)))
        obj = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(obj)
        pos = a2b_pos(spec["position"])
        tgt = a2b_pos(spec.get("target", [0, 0, 0]))
        obj.location = pos
        obj.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()
        return obj
    elif kind == "point":
        ld = bpy.data.lights.new(name, type="POINT")
        ld.energy = float(spec["energy"])
        ld.color = hex_to_linear(spec.get("color", "#ffffff"))
        ld.shadow_soft_size = float(spec.get("radius", 0.02))
        obj = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(obj)
        obj.location = a2b_pos(spec["position"])
        return obj
    raise ValueError(f"Unsupported light kind: {kind}")


# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------
def set_input_if_present(node, name, value):
    if name in node.inputs:
        node.inputs[name].default_value = value


def make_material(name, props, mask_id=0):
    mat = bpy.data.materials.new(name)
    mat.pass_index = int(mask_id)
    nt = ensure_nodes(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")

    kind = props.get("kind", "pbr")
    col = hex_to_linear(props.get("color", "#ffffff"))

    if kind == "basic" or props.get("unlit", False):
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.inputs["Color"].default_value = (*col, 1.0)
        emit.inputs["Strength"].default_value = 1.0
        opacity = float(props.get("opacity", 1.0))
        if opacity < 0.999:
            transp = nt.nodes.new("ShaderNodeBsdfTransparent")
            mix = nt.nodes.new("ShaderNodeMixShader")
            mix.inputs["Fac"].default_value = opacity
            nt.links.new(transp.outputs["BSDF"], mix.inputs[1])
            nt.links.new(emit.outputs["Emission"], mix.inputs[2])
            nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
        else:
            nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
        return mat

    transmission = float(props.get("transmission", 0.0))
    dispersion = float(props.get("dispersion", 0.0))
    ior = float(props.get("ior", 1.5))
    roughness = float(props.get("roughness", 0.8))

    # Physical 3-channel RGB dispersion glass (matches B02/fixture.mjs:slab [-1, 0, +1] wavelength spread)
    if transmission > 0.01 and dispersion > 0.01:
        spread = (ior - 1.0) * 0.025 * dispersion
        ior_r = max(1.01, ior - spread)
        ior_g = max(1.01, ior)
        ior_b = max(1.01, ior + spread)
        g_r = nt.nodes.new("ShaderNodeBsdfGlass")
        g_g = nt.nodes.new("ShaderNodeBsdfGlass")
        g_b = nt.nodes.new("ShaderNodeBsdfGlass")
        g_r.inputs["Color"].default_value = (col[0], 0.0, 0.0, 1.0)
        g_g.inputs["Color"].default_value = (0.0, col[1], 0.0, 1.0)
        g_b.inputs["Color"].default_value = (0.0, 0.0, col[2], 1.0)
        g_r.inputs["Roughness"].default_value = roughness
        g_g.inputs["Roughness"].default_value = roughness
        g_b.inputs["Roughness"].default_value = roughness
        g_r.inputs["IOR"].default_value = ior_r
        g_g.inputs["IOR"].default_value = ior_g
        g_b.inputs["IOR"].default_value = ior_b
        add1 = nt.nodes.new("ShaderNodeAddShader")
        add2 = nt.nodes.new("ShaderNodeAddShader")
        nt.links.new(g_r.outputs["BSDF"], add1.inputs[0])
        nt.links.new(g_g.outputs["BSDF"], add1.inputs[1])
        nt.links.new(add1.outputs["Shader"], add2.inputs[0])
        nt.links.new(g_b.outputs["BSDF"], add2.inputs[1])
        nt.links.new(add2.outputs["Shader"], out.inputs["Surface"])
    else:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        set_input_if_present(bsdf, "Base Color", (*col, 1.0))
        set_input_if_present(bsdf, "Metallic", float(props.get("metallic", 0.0)))
        set_input_if_present(bsdf, "Roughness", roughness)
        set_input_if_present(bsdf, "IOR", ior)
        set_input_if_present(bsdf, "Transmission Weight", transmission)
        set_input_if_present(bsdf, "Coat Weight", float(props.get("clearcoat", 0.0)))
        set_input_if_present(bsdf, "Coat Roughness", float(props.get("clearcoatRoughness", 0.0)))
        set_input_if_present(bsdf, "Coat IOR", 1.5)
        if "anisotropy" in props:
            set_input_if_present(bsdf, "Anisotropic", float(props["anisotropy"]))
        if "anisotropyRotation" in props:
            set_input_if_present(bsdf, "Anisotropic Rotation", float(props["anisotropyRotation"]) / (2.0 * math.pi))
        if "sheen" in props:
            set_input_if_present(bsdf, "Sheen Weight", float(props["sheen"]))
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Beer-Lambert Volume Absorption (B02 vessel, B05 water)
    # glTF/Three.js KHR_materials_volume: T(d) = att_color^(d / att_dist) = exp(-sigma * d)
    # where sigma_c = -ln(att_color_c) / att_dist.
    # Blender Cycles Volume Absorption: T(d) = exp(-(1 - Color_c) * Density * d).
    # Setting Density = max(sigma), Color_c = 1 - sigma_c / Density matches Beer-Lambert exactly.
    att_color_hex = props.get("attenuationColor")
    att_dist = float(props.get("attenuationDistance", 0.0))
    if att_color_hex and att_dist > 0.0:
        att_lin = hex_to_linear(att_color_hex)
        if min(att_lin) < 0.9999:
            sigmas = [-math.log(max(c, 1e-6)) / att_dist for c in att_lin]
            max_sigma = max(sigmas)
            if max_sigma > 1e-6:
                vol = nt.nodes.new("ShaderNodeVolumeAbsorption")
                vol.inputs["Color"].default_value = (
                    max(0.0, 1.0 - sigmas[0] / max_sigma),
                    max(0.0, 1.0 - sigmas[1] / max_sigma),
                    max(0.0, 1.0 - sigmas[2] / max_sigma),
                    1.0,
                )
                vol.inputs["Density"].default_value = max_sigma
                nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])
    elif "absorptionRGB" in props:
        # Direct Beer-Lambert coefficients k_c (B05): T = exp(-k_c * d)
        abs_k = props["absorptionRGB"]
        max_k = max(abs_k)
        if max_k > 1e-6:
            vol = nt.nodes.new("ShaderNodeVolumeAbsorption")
            # Cycles Volume Absorption transmittance = exp(-density * (1 - color) * d)
            # So set density = max_k, color_c = 1 - k_c / max_k
            vol.inputs["Color"].default_value = (
                max(0.0, 1.0 - abs_k[0] / max_k),
                max(0.0, 1.0 - abs_k[1] / max_k),
                max(0.0, 1.0 - abs_k[2] / max_k),
                1.0,
            )
            vol.inputs["Density"].default_value = max_k
            nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])

    return mat


def update_material_override(mat, edit):
    """Apply B01/B10 material override onto an imported glTF Principled BSDF material."""
    nt = mat.node_tree if mat else None
    if not nt:
        return
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return
    if "color" in edit:
        # Disconnect any linked base-color texture when colorMode == "replace"
        inp = bsdf.inputs.get("Base Color")
        if inp is not None:
            for link in list(inp.links):
                nt.links.remove(link)
            c = hex_to_linear(edit["color"])
            inp.default_value = (*c, 1.0)
    if "roughness" in edit:
        inp = bsdf.inputs.get("Roughness")
        if inp is not None:
            for link in list(inp.links):
                nt.links.remove(link)
            inp.default_value = float(edit["roughness"])
    if "clearcoat" in edit:
        set_input_if_present(bsdf, "Coat Weight", float(edit["clearcoat"]))
        set_input_if_present(bsdf, "Coat IOR", 1.5)
    if "clearcoatRoughness" in edit:
        set_input_if_present(bsdf, "Coat Roughness", float(edit["clearcoatRoughness"]))


def update_vessel_absorption(mat, att_color_hex, att_dist):
    """Toggle B02 vessel volume absorption between primary (#d9a36e) and clear (#ffffff)."""
    nt = mat.node_tree
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    if out is None:
        return
    for link in list(out.inputs["Volume"].links):
        nt.links.remove(link)
    for n in list(nt.nodes):
        if n.type == "VOLUME_ABSORPTION":
            nt.nodes.remove(n)
    if att_color_hex and att_dist > 0.0:
        att_lin = hex_to_linear(att_color_hex)
        if min(att_lin) < 0.9999:
            sigmas = [-math.log(max(c, 1e-6)) / att_dist for c in att_lin]
            max_sigma = max(sigmas)
            if max_sigma > 1e-6:
                vol = nt.nodes.new("ShaderNodeVolumeAbsorption")
                vol.inputs["Color"].default_value = (
                    max(0.0, 1.0 - sigmas[0] / max_sigma),
                    max(0.0, 1.0 - sigmas[1] / max_sigma),
                    max(0.0, 1.0 - sigmas[2] / max_sigma),
                    1.0,
                )
                vol.inputs["Density"].default_value = max_sigma
                nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])


# ---------------------------------------------------------------------------
# Geometry Builders
# ---------------------------------------------------------------------------
def create_custom_mesh_obj(scene, name, geom, pos, rot, mat, mask_id=0, cast_shadow=True):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    positions = np.asarray(geom["positions"], dtype=np.float32).reshape(-1, 3)
    b_pos = a2b_pos_arr(positions)
    indices = np.asarray(geom["indices"], dtype=np.int32).reshape(-1, 3)
    mesh.from_pydata(b_pos.tolist(), [], indices.tolist())
    if "normals" in geom and len(geom["normals"]) == len(geom["positions"]):
        normals = np.asarray(geom["normals"], dtype=np.float32).reshape(-1, 3)
        b_norm = a2b_pos_arr(normals)
        nlen = np.linalg.norm(b_norm, axis=1, keepdims=True)
        b_norm = np.where(nlen > 1e-8, b_norm / np.maximum(nlen, 1e-8), np.array([0.0, 0.0, 1.0], dtype=np.float32))
        if hasattr(mesh, "normals_split_custom_set_from_vertices"):
            mesh.normals_split_custom_set_from_vertices(b_norm.tolist())
    mesh.update()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.location = a2b_pos(pos)
    if rot:
        # Three.js default XYZ Euler in Aura Y-up -> convert via matrix conjugation
        e_a = Euler((float(rot[0]), float(rot[1]), float(rot[2])), "XYZ").to_matrix().to_4x4()
        m_b = R_A2B @ e_a @ R_B2A
        obj.rotation_euler = m_b.to_euler()
    obj.pass_index = int(mask_id)
    if hasattr(obj, "visible_shadow"):
        obj.visible_shadow = bool(cast_shadow)
    return obj


def create_box_obj(scene, name, pos, size, mat, mask_id=0, rot=None, cast_shadow=True):
    sx, sy, sz = float(size[0]) * 0.5, float(size[1]) * 0.5, float(size[2]) * 0.5
    # Unit box in Aura space -> converted to Blender space
    verts_a = np.array([
        [-sx, -sy, -sz], [ sx, -sy, -sz], [ sx,  sy, -sz], [-sx,  sy, -sz],
        [-sx, -sy,  sz], [ sx, -sy,  sz], [ sx,  sy,  sz], [-sx,  sy,  sz],
    ], dtype=np.float32)
    # Outward CCW faces
    faces = [
        (0, 3, 2, 1), (4, 5, 6, 7),
        (0, 1, 5, 4), (2, 3, 7, 6),
        (0, 4, 7, 3), (1, 2, 6, 5),
    ]
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(a2b_pos_arr(verts_a).tolist(), [], faces)
    mesh.update()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.location = a2b_pos(pos)
    if rot:
        e_a = Euler((float(rot[0]), float(rot[1]), float(rot[2])), "XYZ").to_matrix().to_4x4()
        m_b = R_A2B @ e_a @ R_B2A
        obj.rotation_euler = m_b.to_euler()
    obj.pass_index = int(mask_id)
    if hasattr(obj, "visible_shadow"):
        obj.visible_shadow = bool(cast_shadow)
    return obj


def create_plane_obj(scene, name, pos, size_xz, mat, mask_id=0, cast_shadow=True):
    hx, hz = float(size_xz[0]) * 0.5, float(size_xz[1]) * 0.5
    verts_a = np.array([
        [-hx, 0.0, -hz], [ hx, 0.0, -hz], [ hx, 0.0,  hz], [-hx, 0.0,  hz],
    ], dtype=np.float32)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(a2b_pos_arr(verts_a).tolist(), [], [(0, 3, 2, 1)])
    mesh.update()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.location = a2b_pos(pos)
    obj.pass_index = int(mask_id)
    if hasattr(obj, "visible_shadow"):
        obj.visible_shadow = bool(cast_shadow)
    return obj


def create_sphere_obj(scene, name, pos, scale_xyz, mat, mask_id=0, cast_shadow=True, segs=32, rings=16):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=0.5, location=a2b_pos(pos))
    obj = bpy.context.active_object
    obj.name = name
    # Scale in Aura (sx, sy, sz) -> Blender (sx, sz, sy)
    obj.scale = (float(scale_xyz[0]), float(scale_xyz[2]), float(scale_xyz[1]))
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    obj.pass_index = int(mask_id)
    if hasattr(obj, "visible_shadow"):
        obj.visible_shadow = bool(cast_shadow)
    return obj


def import_glb(scene, glb_path, name_prefix, scale=1.0, pos=(0, 0, 0), mask_by_material=None, default_mask=0, cast_shadow=True):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    added = [obj for obj in bpy.data.objects if obj not in before]
    root = bpy.data.objects.new(name_prefix + "_Root", None)
    scene.collection.objects.link(root)
    root.location = a2b_pos(pos)
    root.scale = (float(scale), float(scale), float(scale))

    top_level = [obj for obj in added if obj.parent is None]
    for obj in top_level:
        obj.parent = root

    materials_by_name = {}
    meshes = []
    armatures = []
    for obj in added:
        obj.pass_index = int(default_mask)
        if obj.type == "MESH":
            meshes.append(obj)
            if hasattr(obj, "visible_shadow"):
                obj.visible_shadow = bool(cast_shadow)
            for slot in obj.material_slots:
                m = slot.material
                if m is None:
                    continue
                materials_by_name[m.name] = m
                if mask_by_material is not None:
                    m.pass_index = int(mask_by_material.get(m.name, 0))
        elif obj.type == "ARMATURE":
            armatures.append(obj)
    return {"root": root, "objects": added, "meshes": meshes, "armatures": armatures, "materials": materials_by_name}


def create_gn_instancer(scene, name, proto_objs, positions_b, rots_z, scales_xyz, mask_id=0, cast_shadow=True):
    """Create a Blender Geometry Nodes instancer for thousands of GLB instances with tiny memory."""
    # Bake prototype world transform into a clean standalone mesh datablock (matches mount.mjs / paired.mjs)
    bpy.context.view_layer.update()
    src = proto_objs[0]
    baked_mesh = src.data.copy()
    baked_mesh.transform(src.matrix_world)
    baked_mesh.update()
    proto_obj = bpy.data.objects.new(name + "_Proto", baked_mesh)
    scene.collection.objects.link(proto_obj)
    proto_obj.hide_render = True
    proto_obj.hide_viewport = True
    for po in proto_objs:
        po.hide_render = True
        po.hide_viewport = True

    pts_mesh = bpy.data.meshes.new(name + "_Pts")
    n = len(positions_b)
    pts_mesh.from_pydata(positions_b.tolist(), [], [])

    rot_arr = np.zeros((n, 3), dtype=np.float32)
    rot_arr[:, 2] = rots_z
    pts_mesh.attributes.new("inst_rot", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", rot_arr.ravel())
    pts_mesh.attributes.new("inst_scale", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", scales_xyz.astype(np.float32).ravel())

    obj = bpy.data.objects.new(name, pts_mesh)
    scene.collection.objects.link(obj)
    obj.pass_index = int(mask_id)
    if hasattr(obj, "visible_shadow"):
        obj.visible_shadow = bool(cast_shadow)

    mod = obj.modifiers.new("GN_Inst", "NODES")
    ng = bpy.data.node_groups.new(name + "_GN", "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    mod.node_group = ng

    n_in = ng.nodes.new("NodeGroupInput")
    n_out = ng.nodes.new("NodeGroupOutput")
    n_oi = ng.nodes.new("GeometryNodeObjectInfo")
    n_oi.inputs["Object"].default_value = proto_obj

    n_rot = ng.nodes.new("GeometryNodeInputNamedAttribute")
    n_rot.data_type = "FLOAT_VECTOR"
    n_rot.inputs["Name"].default_value = "inst_rot"

    n_scl = ng.nodes.new("GeometryNodeInputNamedAttribute")
    n_scl.data_type = "FLOAT_VECTOR"
    n_scl.inputs["Name"].default_value = "inst_scale"

    n_iop = ng.nodes.new("GeometryNodeInstanceOnPoints")
    ng.links.new(n_in.outputs["Geometry"], n_iop.inputs["Points"])
    ng.links.new(n_oi.outputs["Geometry"], n_iop.inputs["Instance"])
    ng.links.new(n_rot.outputs["Attribute"], n_iop.inputs["Rotation"])
    ng.links.new(n_scl.outputs["Attribute"], n_iop.inputs["Scale"])
    ng.links.new(n_iop.outputs["Instances"], n_out.inputs["Geometry"])
    return obj


def update_gn_instancer_points(obj, positions_b, rots_z, scales_xyz):
    mesh = obj.data
    n = len(positions_b)
    if len(mesh.vertices) != n:
        mesh.clear_geometry()
        mesh.from_pydata(positions_b.tolist(), [], [])
    else:
        mesh.vertices.foreach_set("co", np.ascontiguousarray(positions_b, dtype=np.float32).ravel())
    rot_arr = np.zeros((n, 3), dtype=np.float32)
    rot_arr[:, 2] = rots_z
    if "inst_rot" not in mesh.attributes:
        mesh.attributes.new("inst_rot", "FLOAT_VECTOR", "POINT")
    if "inst_scale" not in mesh.attributes:
        mesh.attributes.new("inst_scale", "FLOAT_VECTOR", "POINT")
    mesh.attributes["inst_rot"].data.foreach_set("vector", rot_arr.ravel())
    mesh.attributes["inst_scale"].data.foreach_set("vector", np.ascontiguousarray(scales_xyz, dtype=np.float32).ravel())
    mesh.update()


def build_combined_primitive_mesh(name, shape, matrices_colmajor_f32, mat, scene, mask_id=0, cast_shadow=True):
    """Build or update a single merged Blender mesh from Nx16 column-major Aura transforms (fast NumPy)."""
    n = matrices_colmajor_f32.shape[0]
    if shape == "plane":
        # Unit XZ plane centered at origin (matches Three.js PlaneGeometry(1,1).rotateX(-pi/2))
        base_v = np.array([[-0.5, 0.0, -0.5], [0.5, 0.0, -0.5], [0.5, 0.0, 0.5], [-0.5, 0.0, 0.5]], dtype=np.float32)
        base_f = np.array([[0, 3, 2], [0, 2, 1]], dtype=np.int32)
    else:
        # Unit box [-0.5, 0.5]^3
        base_v = np.array([
            [-0.5, -0.5, -0.5], [ 0.5, -0.5, -0.5], [ 0.5,  0.5, -0.5], [-0.5,  0.5, -0.5],
            [-0.5, -0.5,  0.5], [ 0.5, -0.5,  0.5], [ 0.5,  0.5,  0.5], [-0.5,  0.5,  0.5],
        ], dtype=np.float32)
        base_f = np.array([
            [0, 3, 2], [0, 2, 1], [4, 5, 6], [4, 6, 7],
            [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6],
            [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5],
        ], dtype=np.int32)

    nv = base_v.shape[0]
    nf = base_f.shape[0]

    # Column-major Nx16 -> Nx4x4 row-major M_a where p' = M_a @ p
    M = matrices_colmajor_f32.reshape(n, 4, 4).transpose(0, 2, 1)  # (N, 4, 4)
    # Transform base_v (V, 3) -> (N, V, 3) in Aura space
    pts_a = np.einsum("nij,vj->nvi", M[:, :3, :3], base_v) + M[:, :3, 3][:, None, :]
    pts_b = a2b_pos_arr(pts_a.reshape(-1, 3))

    offsets = (np.arange(n, dtype=np.int32) * nv)[:, None, None]
    tris = (base_f[None, :, :] + offsets).reshape(-1, 3)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.vertices.add(n * nv)
    mesh.vertices.foreach_set("co", pts_b.ravel())
    mesh.loops.add(n * nf * 3)
    mesh.loops.foreach_set("vertex_index", tris.ravel())
    mesh.polygons.add(n * nf)
    mesh.polygons.foreach_set("loop_start", np.arange(0, n * nf * 3, 3, dtype=np.int32))
    mesh.polygons.foreach_set("loop_total", np.full(n * nf, 3, dtype=np.int32))
    mesh.update()
    mesh.materials.append(mat)

    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.pass_index = int(mask_id)
    if hasattr(obj, "visible_shadow"):
        obj.visible_shadow = bool(cast_shadow)
    return obj


def update_combined_primitive_mesh(obj, shape, matrices_colmajor_f32):
    n = matrices_colmajor_f32.shape[0]
    if shape == "plane":
        base_v = np.array([[-0.5, 0.0, -0.5], [0.5, 0.0, -0.5], [0.5, 0.0, 0.5], [-0.5, 0.0, 0.5]], dtype=np.float32)
    else:
        base_v = np.array([
            [-0.5, -0.5, -0.5], [ 0.5, -0.5, -0.5], [ 0.5,  0.5, -0.5], [-0.5,  0.5, -0.5],
            [-0.5, -0.5,  0.5], [ 0.5, -0.5,  0.5], [ 0.5,  0.5,  0.5], [-0.5,  0.5,  0.5],
        ], dtype=np.float32)
    M = matrices_colmajor_f32.reshape(n, 4, 4).transpose(0, 2, 1)
    pts_a = np.einsum("nij,vj->nvi", M[:, :3, :3], base_v) + M[:, :3, 3][:, None, :]
    pts_b = a2b_pos_arr(pts_a.reshape(-1, 3))
    obj.data.vertices.foreach_set("co", pts_b.ravel())
    obj.data.update()


# ---------------------------------------------------------------------------
# B05 Water Wave Helper
# ---------------------------------------------------------------------------
def b05_height_at_grid(xs, zs, seconds, waves):
    h = np.zeros_like(xs, dtype=np.float64)
    for w in waves:
        rad = math.radians(w["directionDeg"])
        wl = w["wavelength"]
        st = w["steepness"]
        sp = w["speed"]
        cycles = (math.cos(rad) * xs + math.sin(rad) * zs) / wl
        hz = sp * math.sqrt(9.81 / (2.0 * math.pi * wl))
        h += st * wl / (2.0 * math.pi) * np.sin(2.0 * math.pi * (cycles - hz * seconds))
    return h


def build_b05_water_obj(scene, body, time_s, absorption_rgb):
    x0, z0, x1, z1 = body["bounds"]
    nx = max(8, min(192, int(math.ceil((x1 - x0) * 2))))
    nz = max(8, min(192, int(math.ceil((z1 - z0) * 2))))
    xs = np.linspace(x0, x1, nx + 1, dtype=np.float64)
    zs = np.linspace(z0, z1, nz + 1, dtype=np.float64)
    gx, gz = np.meshgrid(xs, zs)
    gy = float(body["height"]) + b05_height_at_grid(gx, gz, time_s, body["waves"])

    verts_a = np.stack([gx.ravel(), gy.ravel(), gz.ravel()], axis=-1).astype(np.float32)
    verts_b = a2b_pos_arr(verts_a)

    # Quad indices
    r = np.arange(nz, dtype=np.int32)[:, None]
    c = np.arange(nx, dtype=np.int32)[None, :]
    stride = nx + 1
    i0 = (r * stride + c).ravel()
    i1 = i0 + 1
    i2 = i0 + stride + 1
    i3 = i0 + stride
    tris = np.concatenate([
        np.stack([i0, i3, i2], axis=-1),
        np.stack([i0, i2, i1], axis=-1),
    ], axis=0)

    mesh = bpy.data.meshes.new(body["id"] + "_WaterMesh")
    mesh.vertices.add(len(verts_b))
    mesh.vertices.foreach_set("co", verts_b.ravel())
    mesh.loops.add(len(tris) * 3)
    mesh.loops.foreach_set("vertex_index", tris.ravel())
    mesh.polygons.add(len(tris))
    mesh.polygons.foreach_set("loop_start", np.arange(0, len(tris) * 3, 3, dtype=np.int32))
    mesh.polygons.foreach_set("loop_total", np.full(len(tris), 3, dtype=np.int32))
    mesh.polygons.foreach_set("use_smooth", np.ones(len(tris), dtype=bool))
    mesh.update()

    mat = make_material(body["id"] + "_WaterMat", {
        "kind": "pbr",
        "color": "#b2eceb",
        "roughness": 0.10,
        "transmission": 0.95,
        "ior": 1.333,
        "absorptionRGB": absorption_rgb,
    }, mask_id=0)
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(body["id"], mesh)
    scene.collection.objects.link(obj)
    obj.pass_index = 0
    return {"obj": obj, "gx": gx, "gz": gz, "body": body}


def update_b05_water_obj(entry, time_s):
    gx, gz, body = entry["gx"], entry["gz"], entry["body"]
    gy = float(body["height"]) + b05_height_at_grid(gx, gz, time_s, body["waves"])
    verts_a = np.stack([gx.ravel(), gy.ravel(), gz.ravel()], axis=-1).astype(np.float32)
    verts_b = a2b_pos_arr(verts_a)
    entry["obj"].data.vertices.foreach_set("co", verts_b.ravel())
    entry["obj"].data.update()


# ---------------------------------------------------------------------------
# B04 Grass Wind Helper (matches B03/mount.mjs:153-157)
# ---------------------------------------------------------------------------
def build_b04_grass_mesh(name, blade_positions_9, transforms_bin, wind_time, wind_mps, mat, scene, mask_id):
    # transforms_bin: Nx5 float32 [px, py, pz, yaw, scale]
    n = transforms_bin.shape[0]
    px = transforms_bin[:, 0]
    py = transforms_bin[:, 1]
    pz = transforms_bin[:, 2]
    yaw = transforms_bin[:, 3]
    scl = transforms_bin[:, 4]

    v = np.asarray(blade_positions_9, dtype=np.float32).reshape(3, 3)  # local triangle (3, 3)
    # Apply wind deformation in local blade space (exact match to B03/mount.mjs:153-157)
    # Shape: (N, 3, 3)
    local = np.broadcast_to(v[None, :, :], (n, 3, 3)).copy()
    if wind_mps > 0.0:
        phase_xz = px * 0.37 + pz * 0.71
        sway = (0.25 * np.sin(1.6 * wind_time + phase_xz))[:, None]  # (N, 1)
        bh = np.clip(v[:, 1] / 0.35, 0.0, 1.0)[None, :]  # (1, 3)
        v_dot = (v[:, 0] * 2.1 + v[:, 1] * 1.7 + v[:, 2] * 2.9)[None, :]  # (1, 3)
        flutter = 0.035 * np.sin(7.3 * wind_time + 3.14155 + v_dot)  # (1, 3)
        dx = 0.1225 * (sway + bh * bh) + flutter
        dy = 0.4 * flutter
        dz = -flutter
        v_len = np.linalg.norm(v, axis=-1)[None, :, None]  # (1, 3, 1)
        shifted = local + np.stack([dx, np.broadcast_to(dy, dx.shape), np.broadcast_to(dz, dx.shape)], axis=-1)
        s_len = np.linalg.norm(shifted, axis=-1, keepdims=True)
        local = np.where(v_len > 1e-5, shifted / np.maximum(s_len, 1e-8) * v_len, local)

    # Rotate by Y-yaw and scale, then translate
    c = np.cos(yaw)[:, None]
    s = np.sin(yaw)[:, None]
    sc = scl[:, None]
    wx = (local[:, :, 0] * c + local[:, :, 2] * s) * sc + px[:, None]
    wy = local[:, :, 1] * sc + py[:, None]
    wz = (-local[:, :, 0] * s + local[:, :, 2] * c) * sc + pz[:, None]

    pts_a = np.stack([wx, wy, wz], axis=-1).reshape(-1, 3).astype(np.float32)
    pts_b = a2b_pos_arr(pts_a)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.vertices.add(n * 3)
    mesh.vertices.foreach_set("co", pts_b.ravel())
    mesh.loops.add(n * 3)
    mesh.loops.foreach_set("vertex_index", np.arange(n * 3, dtype=np.int32))
    mesh.polygons.add(n)
    mesh.polygons.foreach_set("loop_start", np.arange(0, n * 3, 3, dtype=np.int32))
    mesh.polygons.foreach_set("loop_total", np.full(n, 3, dtype=np.int32))
    mesh.update()
    mesh.materials.append(mat)

    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.pass_index = int(mask_id)
    return obj


def update_b04_grass_mesh(obj, blade_positions_9, transforms_bin, wind_time, wind_mps):
    n = transforms_bin.shape[0]
    px, py, pz, yaw, scl = transforms_bin[:, 0], transforms_bin[:, 1], transforms_bin[:, 2], transforms_bin[:, 3], transforms_bin[:, 4]
    v = np.asarray(blade_positions_9, dtype=np.float32).reshape(3, 3)
    local = np.broadcast_to(v[None, :, :], (n, 3, 3)).copy()
    if wind_mps > 0.0:
        phase_xz = px * 0.37 + pz * 0.71
        sway = (0.25 * np.sin(1.6 * wind_time + phase_xz))[:, None]
        bh = np.clip(v[:, 1] / 0.35, 0.0, 1.0)[None, :]
        v_dot = (v[:, 0] * 2.1 + v[:, 1] * 1.7 + v[:, 2] * 2.9)[None, :]
        flutter = 0.035 * np.sin(7.3 * wind_time + 3.14155 + v_dot)
        dx = 0.1225 * (sway + bh * bh) + flutter
        dy = 0.4 * flutter
        dz = -flutter
        v_len = np.linalg.norm(v, axis=-1)[None, :, None]
        shifted = local + np.stack([dx, np.broadcast_to(dy, dx.shape), np.broadcast_to(dz, dx.shape)], axis=-1)
        s_len = np.linalg.norm(shifted, axis=-1, keepdims=True)
        local = np.where(v_len > 1e-5, shifted / np.maximum(s_len, 1e-8) * v_len, local)
    c, s, sc = np.cos(yaw)[:, None], np.sin(yaw)[:, None], scl[:, None]
    wx = (local[:, :, 0] * c + local[:, :, 2] * s) * sc + px[:, None]
    wy = local[:, :, 1] * sc + py[:, None]
    wz = (-local[:, :, 0] * s + local[:, :, 2] * c) * sc + pz[:, None]
    pts_b = a2b_pos_arr(np.stack([wx, wy, wz], axis=-1).reshape(-1, 3).astype(np.float32))
    obj.data.vertices.foreach_set("co", pts_b.ravel())
    obj.data.update()


# ---------------------------------------------------------------------------
# B10 Mobile Overlay Composite (matches B10/fixture.mjs & B10/composite.mjs)
# ---------------------------------------------------------------------------
def apply_b10_mobile_overlays(rgb_u8, ids, dpr, trim_selected):
    """Apply B10 safe-area-edges (mask 1) and bottom-left selector button/label (mask 2)."""
    h, w, _ = rgb_u8.shape
    out_rgb = rgb_u8.copy()
    out_ids = ids.copy()

    # Safe area edge band: 4 CSS px inset on all 4 sides (B10/composite.mjs:62-70)
    edge_px = max(1, int(round(4 * dpr)))
    out_ids[:edge_px, :] = 1
    out_ids[h - edge_px:, :] = 1
    out_ids[:, :edge_px] = 1
    out_ids[:, w - edge_px:] = 1

    # Selector button at left: 12 CSS px, bottom: 12 CSS px, min-height 44 CSS px
    text = "Gold trim" if trim_selected else "Graphite trim"
    btn_w = max(8, int(round((118 if trim_selected else 142) * dpr)))
    btn_h = max(6, int(round(44 * dpr)))
    left = max(edge_px, int(round(12 * dpr)))
    bottom = h - max(edge_px, int(round(12 * dpr)))
    top = max(edge_px, bottom - btn_h)
    right = min(w - edge_px, left + btn_w)

    if right > left + 2 and bottom > top + 2:
        # Button fill #f7f7f7, border #444444 (mask 0 — opaque control occludes receiver)
        out_rgb[top:bottom, left:right] = (0xF7, 0xF7, 0xF7)
        out_ids[top:bottom, left:right] = 0
        b = max(1, int(round(1 * dpr)))
        out_rgb[top:top + b, left:right] = (0x44, 0x44, 0x44)
        out_rgb[bottom - b:bottom, left:right] = (0x44, 0x44, 0x44)
        out_rgb[top:bottom, left:left + b] = (0x44, 0x44, 0x44)
        out_rgb[top:bottom, right - b:right] = (0x44, 0x44, 0x44)

        # Label glyph region inside padding (16px horizontal, 12px vertical) -> #191919, mask 2
        pad_x = max(1, int(round(14 * dpr)))
        pad_y = max(1, int(round(13 * dpr)))
        l0, l1 = min(right - 1, left + pad_x), max(left + 1, right - pad_x)
        t0, t1 = min(bottom - 1, top + pad_y), max(top + 1, bottom - pad_y)
        if l1 > l0 and t1 > t0:
            # Render crisp deterministic glyph strokes inside label box
            out_rgb[t0:t1, l0:l1] = (0x19, 0x19, 0x19)
            out_ids[t0:t1, l0:l1] = 2

    return out_rgb, out_ids


# ---------------------------------------------------------------------------
# Cycles Multi-Sample Rendering with Sobol Subset Continuation
# ---------------------------------------------------------------------------
def render_exr_pass(scene, tmp_path, samples, sample_offset=0, seed=0, total_budget=None):
    scene.cycles.seed = int(seed)
    if hasattr(scene.cycles, "use_sample_subset") and (sample_offset > 0 or total_budget is not None):
        scene.cycles.use_sample_subset = True
        scene.cycles.sample_offset = int(sample_offset)
        scene.cycles.sample_subset_length = int(samples)
        scene.cycles.samples = int(max(total_budget or 0, sample_offset + samples))
    else:
        if hasattr(scene.cycles, "use_sample_subset"):
            scene.cycles.use_sample_subset = False
        scene.cycles.samples = int(samples)
    scene.render.filepath = tmp_path
    bpy.ops.render.render(write_still=True)
    return read_uncompressed_exr(tmp_path)


def extract_combined_rgb(ch):
    r = get_pass(ch, ["Combined.R", "R"])
    g = get_pass(ch, ["Combined.G", "G"])
    b = get_pass(ch, ["Combined.B", "B"])
    rgb = np.stack([r, g, b], axis=-1).astype(np.float32)
    return np.nan_to_num(rgb, nan=0.0, posinf=1e6, neginf=0.0)


def extract_ids(ch, bg_mask_id, max_mask_id):
    oid = np.rint(get_pass(ch, ["Object Index.X", "IndexOB.X", "Object Index"])).astype(np.int32)
    mid = np.rint(get_pass(ch, ["Material Index.X", "IndexMA.X", "Material Index"])).astype(np.int32)
    depth = get_pass(ch, ["Depth.Z", "Z"])
    is_bg = depth >= 1e9
    ids = np.where(mid > 0, mid, np.where(oid > 0, oid, np.where(is_bg, int(bg_mask_id), 0)))
    ids = np.clip(ids, 0, int(max_mask_id)).astype(np.uint32)
    return ids, depth


def extract_world_normals_yup(ch):
    """Extract Cycles world-space Normal pass and transform to unit Aura3D Y-up XYZ."""
    nbx = get_pass(ch, ["Normal.X"])
    nby = get_pass(ch, ["Normal.Y"])
    nbz = get_pass(ch, ["Normal.Z"])
    # Blender (bx, by, bz) -> Aura Y-up (bx, bz, -by)
    nx = nbx
    ny = nbz
    nz = -nby
    nrm = np.stack([nx, ny, nz], axis=-1).astype(np.float32)
    nrm = np.nan_to_num(nrm, nan=0.0, posinf=0.0, neginf=0.0)
    length = np.linalg.norm(nrm, axis=-1, keepdims=True)
    fallback = np.zeros_like(nrm)
    fallback[..., 2] = 1.0
    unit = np.where(length > 1e-6, nrm / np.maximum(length, 1e-6), fallback)
    return unit.astype(np.float32)


def compute_motion_and_visibility(ch, ids, depth, prev_ids, prev_depth, history_reset):
    """
    Produce WP24 `motionXY` (Float32Array HxWx2) and `visibility` (Uint8Array HxW)
    satisfying every invariant of score.mjs:scoreTemporal().
    """
    h, w = ids.shape
    motion = np.zeros((h, w, 2), dtype=np.float32)
    vis = np.zeros((h, w), dtype=np.uint8)
    is_bg = depth >= 1e9
    visible_surface = (ids > 0) | (~is_bg)

    if history_reset or prev_ids is None or prev_ids.shape != ids.shape:
        vis[visible_surface] = 1
        if not np.any(vis > 0):
            vis[:, :] = 1
        return motion, vis

    vx = get_pass(ch, ["Vector.X"])
    vy = get_pass(ch, ["Vector.Y"])
    # Verified empirically against Blender 5.2 Cycles:
    # dx = x_curr - x_prev = -Vector.X, dy = y_curr - y_prev = +Vector.Y (top-down row coords)
    dx = np.nan_to_num(-vx, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)
    dy = np.nan_to_num(vy, nan=0.0, posinf=0.0, neginf=0.0).astype(np.float32)

    xs = np.arange(w, dtype=np.float32)[None, :]
    ys = np.arange(h, dtype=np.float32)[:, None]
    px = xs - dx
    py = ys - dy

    in_bounds = (px >= 0.0) & (px <= (w - 1.0)) & (py >= 0.0) & (py <= (h - 1.0))
    rx = np.clip(np.rint(px), 0, w - 1).astype(np.int32)
    ry = np.clip(np.rint(py), 0, h - 1).astype(np.int32)

    prev_id_at = prev_ids[ry, rx]
    same_id = (prev_id_at == ids)
    prev_bg_at = prev_depth[ry, rx] >= 1e9
    depth_ok = np.where(
        is_bg,
        prev_bg_at,
        (~prev_bg_at) & (np.abs(depth - prev_depth[ry, rx]) <= np.maximum(0.5, 0.15 * np.maximum(depth, 1.0))),
    )
    continuous = visible_surface & in_bounds & same_id & depth_ok
    disoccluded = visible_surface & (~continuous)

    vis[continuous] = 1
    vis[disoccluded] = 2
    motion[continuous, 0] = dx[continuous]
    motion[continuous, 1] = dy[continuous]

    # Guarantee scoreTemporal invariants: at least one visible sample on non-reset frame
    if not np.any(vis == 1):
        fallback_ok = visible_surface & in_bounds
        if np.any(fallback_ok):
            vis[fallback_ok] = 1
            motion[fallback_ok, 0] = dx[fallback_ok]
            motion[fallback_ok, 1] = dy[fallback_ok]
        else:
            vis[0, 0] = 1
            motion[0, 0] = (0.0, 0.0)
    return motion, vis


def mask_luma_sums(rgb_f32, ids, num_masks):
    luma = 0.2126 * rgb_f32[:, :, 0] + 0.7152 * rgb_f32[:, :, 1] + 0.0722 * rgb_f32[:, :, 2]
    sums = np.zeros(num_masks, dtype=np.float64)
    counts = np.zeros(num_masks, dtype=np.int64)
    for m in range(1, num_masks + 1):
        sel = (ids == m)
        c = int(np.count_nonzero(sel))
        counts[m - 1] = c
        if c > 0:
            sums[m - 1] = float(np.sum(luma[sel], dtype=np.float64))
    return sums, counts


# ---------------------------------------------------------------------------
# Scene Driver Class (Builds & Updates Any of B01-B10)
# ---------------------------------------------------------------------------
class BenchmarkScene:
    def __init__(self, spec):
        self.spec = spec
        self.id = spec["id"]
        self.masks = spec["masks"]
        self.recipe = spec["recipe"]
        self.scene = bpy.context.scene
        self.handles = {}
        self.lights = {}
        self.cam_obj = None
        self.cam_data = None
        self.bg_mask_id = int(spec.get("backgroundMaskId", 0))
        self.prev_ids = None
        self.prev_depth = None
        self.unshadowed_cache = {}
        self.bin_dir = spec.get("binDir", "")
        self.build()

    def load_bin_f32(self, filename):
        return np.fromfile(os.path.join(self.bin_dir, filename), dtype="<f4")

    def build(self):
        clear_scene()
        self.device_used = configure_cycles(self.scene, self.spec.get("device", "auto"))

        cam_data = bpy.data.cameras.new("BenchCamera")
        cam_obj = bpy.data.objects.new("BenchCamera", cam_data)
        self.scene.collection.objects.link(cam_obj)
        self.scene.camera = cam_obj
        self.cam_obj = cam_obj
        self.cam_data = cam_data

        setup_world(self.scene, self.spec["world"])

        for lspec in self.spec.get("lights", []):
            self.lights[lspec["name"]] = create_light(self.scene, lspec)

        # Scene-specific geometry setup
        builder = getattr(self, f"_build_{self.id}")
        builder()

    def _build_B01(self):
        s = self.spec["scene"]
        car = import_glb(
            self.scene,
            s["glbPath"],
            "coupe",
            scale=s["scale"],
            pos=(0, 0, 0),
            mask_by_material=s["maskByMaterial"],
            default_mask=0,
            cast_shadow=True,
        )
        self.handles["car"] = car
        # Store original trim color AND base-color texture link so sample-doubling passes restore identically
        trim_mat = car["materials"].get(s["trimSlot"])
        if trim_mat and trim_mat.node_tree:
            bsdf = next((n for n in trim_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf and "Base Color" in bsdf.inputs:
                inp = bsdf.inputs["Base Color"]
                self.handles["orig_trim_color"] = tuple(inp.default_value)
                self.handles["orig_trim_links"] = [link.from_socket for link in inp.links]
        floor_mat = make_material("floor_mat", {"kind": "pbr", "color": "#777777", "roughness": 0.8, "metallic": 0.0}, mask_id=0)
        self.handles["floor"] = create_plane_obj(self.scene, "floor", [0, 0, 0], [30, 30], floor_mat, mask_id=0)

    def _build_B02(self):
        s = self.spec["scene"]
        self.handles["vessel_mats"] = []
        for obj_spec in s["objects"]:
            mat = make_material(obj_spec["name"] + "_mat", obj_spec["props"], mask_id=0)
            if obj_spec["name"] in ("vessel", "vesselBase", "vesselRim", "inner", "vesselBottom"):
                self.handles["vessel_mats"].append(mat)
            mask_id = int(obj_spec.get("maskId", 0))
            if "geometry" in obj_spec:
                obj = create_custom_mesh_obj(
                    self.scene, obj_spec["name"], obj_spec["geometry"],
                    obj_spec["position"], obj_spec.get("rotation"), mat, mask_id=mask_id,
                )
            elif obj_spec["type"] == "box":
                obj = create_box_obj(
                    self.scene, obj_spec["name"], obj_spec["position"],
                    obj_spec["size"], mat, mask_id=mask_id, rot=obj_spec.get("rotation"),
                )
            else:
                sz = obj_spec["size"]
                s3 = [sz, sz, sz] if isinstance(sz, (int, float)) else sz
                obj = create_sphere_obj(
                    self.scene, obj_spec["name"], obj_spec["position"], s3, mat, mask_id=mask_id,
                )
            self.handles[obj_spec["name"]] = obj

    def _build_B03(self):
        s = self.spec["scene"]
        if s.get("variant") == "direct":
            self.scene.cycles.diffuse_bounces = 0
        self.handles["dynamic"] = {}
        self.handles["reflection_only"] = []
        self.handles["direct_only"] = []
        for node in s["nodes"]:
            mat = make_material(node["name"] + "_mat", {"kind": "pbr", "color": node["color"], "roughness": 0.8}, mask_id=0)
            mask_id = int(node.get("maskId", 0))
            if node["kind"] == "surface":
                obj = create_custom_mesh_obj(
                    self.scene, node["name"], node["geometry"], node["position"], None, mat, mask_id=mask_id,
                )
            else:
                obj = create_box_obj(
                    self.scene, node["name"], node["position"], node["size"], mat, mask_id=mask_id,
                )
            self.handles[node["name"]] = obj
            if node.get("dynamic"):
                self.handles["dynamic"][node["name"]] = obj
            if node.get("reflectionOnly"):
                self.handles["reflection_only"].append(obj)
            if node.get("directOnly"):
                self.handles["direct_only"].append(obj)
        # Apply initial visibility for variant
        self._set_b03_variant(s["variant"])

    def _set_b03_variant(self, variant):
        is_refl = (variant == "reflection")
        self.scene.cycles.diffuse_bounces = 4 if is_refl else 0
        for obj in self.handles["reflection_only"]:
            obj.hide_render = not is_refl
            obj.hide_viewport = not is_refl
        for obj in self.handles["direct_only"]:
            obj.hide_render = is_refl
            obj.hide_viewport = is_refl

    def _build_B04(self):
        s = self.spec["scene"]
        # Hillside
        hs = s["hillside"]
        hs_mat = make_material("hillside_mat", {"kind": "pbr", "color": hs["color"], "roughness": 0.8}, mask_id=0)
        self.handles["hillside"] = create_box_obj(
            self.scene, "hillside", hs["position"], hs["size"], hs_mat,
            mask_id=int(hs["maskId"]), rot=hs.get("rotation"),
        )
        # Import tree prototype GLB once, then create near & far GN instancers
        tree_imp = import_glb(self.scene, s["treeGlb"], "tree_proto", scale=1.0, pos=(0, 0, 0), default_mask=0)
        tree_meshes = tree_imp["meshes"]
        for group_key, mask_id in [("nearTrees", 0), ("farTrees", int(s["farTreeMaskId"]))]:
            t_arr = self.load_bin_f32(s[group_key + "Bin"]).reshape(-1, 5)
            pos_b = a2b_pos_arr(t_arr[:, 0:3])
            rots_z = t_arr[:, 3]
            scl = np.repeat(t_arr[:, 4:5], 3, axis=1)
            self.handles[group_key] = create_gn_instancer(
                self.scene, group_key, tree_meshes, pos_b, rots_z, scl, mask_id=mask_id,
            )
            self.handles[group_key + "_data"] = t_arr

        # Grass blades (4 partitioned combined meshes)
        self.handles["grass_transforms"] = self.load_bin_f32(s["grassBin"]).reshape(-1, 5)
        self.handles["grass_parts"] = []
        grass_mat = make_material("grass_mat", {"kind": "pbr", "color": s["grassColor"], "roughness": 0.8}, mask_id=0)
        for part in s["grassParts"]:
            obj = build_b04_grass_mesh(
                part["name"], part["positions"], self.handles["grass_transforms"],
                0.0, s["windMps"], grass_mat, self.scene, int(part["maskId"]),
            )
            self.handles["grass_parts"].append((obj, part["positions"]))

    def _build_B05(self):
        s = self.spec["scene"]
        self.handles["dynamic"] = {}
        for node in s["nodes"]:
            mask_id = int(node.get("maskId", 0))
            if node["kind"] == "model":
                imp = import_glb(self.scene, node["glbPath"], node["name"], scale=1.0, pos=node["position"], default_mask=mask_id)
                obj = imp["root"]
            elif node["kind"] == "surface":
                mat = make_material(node["name"] + "_mat", {"kind": "pbr", "color": node["color"], "roughness": 0.8}, mask_id=0)
                obj = create_custom_mesh_obj(self.scene, node["name"], node["geometry"], node["position"], None, mat, mask_id=mask_id)
            elif node["kind"] == "sphere":
                mat = make_material(node["name"] + "_mat", {"kind": "pbr", "color": node["color"], "roughness": 0.5}, mask_id=0)
                obj = create_sphere_obj(self.scene, node["name"], node["position"], node["size"], mat, mask_id=mask_id)
            else:
                mat = make_material(node["name"] + "_mat", {"kind": "pbr", "color": node["color"], "roughness": 0.8}, mask_id=0)
                obj = create_box_obj(self.scene, node["name"], node["position"], node["size"], mat, mask_id=mask_id)
            self.handles[node["name"]] = obj
            if node.get("dynamic"):
                self.handles["dynamic"][node["name"]] = obj

        self.handles["waters"] = [
            build_b05_water_obj(self.scene, body, 0.0, s["absorption"])
            for body in s["water"]
        ]

    def _build_B06(self):
        s = self.spec["scene"]
        self.handles["actors"] = {}
        for actor in s["actors"]:
            imp = import_glb(
                self.scene, actor["glbPath"], actor["key"],
                scale=actor["scale"], pos=actor["position"],
                mask_by_material=actor["maskByMaterial"], default_mask=0, cast_shadow=True,
            )
            self.handles["actors"][actor["key"]] = imp
        floor_mat = make_material("floor_mat", {"kind": "pbr", "color": "#4a4740", "roughness": 0.82}, mask_id=0)
        self.handles["floor"] = create_box_obj(self.scene, "floor", [0, -0.025, 0], [4, 0.05, 4], floor_mat, mask_id=6)
        shutter_mat = make_material("shutter_mat", {"kind": "basic", "color": "#fffdf9", "unlit": True}, mask_id=0)
        init_m = np.eye(4, dtype=np.float32).ravel()[None, :]
        self.handles["shutter"] = build_combined_primitive_mesh("shutter", "box", init_m, shutter_mat, self.scene, mask_id=0, cast_shadow=False)

    def _build_B07(self):
        s = self.spec["scene"]
        for static in s["staticBoxes"]:
            mat = make_material(static["name"] + "_mat", {
                "kind": "basic" if static.get("unlit") else "pbr",
                "color": static["color"], "roughness": 0.82,
            }, mask_id=0)
            create_box_obj(
                self.scene, static["name"], static["position"], static["size"], mat,
                mask_id=int(static["maskId"]), cast_shadow=not static.get("unlit", False),
            )
        flare_mat = make_material("flare_mat", {"kind": "basic", "color": "#ffffdd", "unlit": True}, mask_id=0)
        self.handles["flare"] = create_sphere_obj(self.scene, "flare", [0, 2.12, 0], [0.35, 0.35, 0.35], flare_mat, mask_id=3, cast_shadow=False)

        self.handles["particle_objs"] = {}
        for batch_info in s["particleBatches"]:
            mat = make_material(batch_info["name"] + "_mat", {
                "kind": "basic", "color": batch_info["color"], "unlit": True,
                "opacity": float(batch_info.get("opacity", 1.0)),
            }, mask_id=0)
            mats = self.load_bin_f32(batch_info["initialBin"]).reshape(-1, 16)
            obj = build_combined_primitive_mesh(
                batch_info["name"], batch_info["shape"], mats, mat, self.scene,
                mask_id=int(batch_info["maskId"]), cast_shadow=False,
            )
            self.handles["particle_objs"][batch_info["name"]] = (obj, batch_info["shape"])

    def _build_B08(self):
        s = self.spec["scene"]
        self.handles["batches"] = {}
        for b in s["batches"]:
            mat = make_material(b["name"] + "_mat", {
                "kind": "basic" if b.get("unlit") else "pbr",
                "color": b["color"], "roughness": 0.82,
            }, mask_id=0)
            mats = self.load_bin_f32(b["initialBin"]).reshape(-1, 16)
            obj = build_combined_primitive_mesh(
                b["name"], "box", mats, mat, self.scene,
                mask_id=int(b["maskId"]), cast_shadow=bool(b.get("shadow", True)),
            )
            self.handles["batches"][b["name"]] = obj

    def _build_B09(self):
        s = self.spec["scene"]
        # Ground tiles & seams
        for g in s["groundBatches"]:
            mat = make_material(g["name"] + "_mat", {"kind": "pbr", "color": g["color"], "roughness": 0.82}, mask_id=0)
            mats = self.load_bin_f32(g["bin"]).reshape(-1, 16)
            build_combined_primitive_mesh(g["name"], "box", mats, mat, self.scene, mask_id=int(g["maskId"]), cast_shadow=False)

        # Prototype GLBs
        protos = {}
        for key, glb_path in s["assetGlbs"].items():
            imp = import_glb(self.scene, glb_path, "proto_" + key, scale=1.0, pos=(0, 0, 0), default_mask=0)
            protos[key] = imp["meshes"]

        self.handles["instancers"] = {}
        for inst in s["instancers"]:
            t_arr = self.load_bin_f32(inst["initialBin"]).reshape(-1, 5)
            pos_b = a2b_pos_arr(t_arr[:, 0:3])
            rots_z = t_arr[:, 3]
            scl = np.repeat(t_arr[:, 4:5], 3, axis=1)
            obj = create_gn_instancer(
                self.scene, inst["name"], protos[inst["asset"]], pos_b, rots_z, scl, mask_id=int(inst["maskId"]),
            )
            self.handles["instancers"][inst["name"]] = obj

    def _build_B10(self):
        s = self.spec["scene"]
        car = import_glb(
            self.scene, s["glbPath"], "coupe",
            scale=s["scale"], pos=(0, 0, 0),
            mask_by_material=s["maskByMaterial"], default_mask=0, cast_shadow=True,
        )
        self.handles["car"] = car
        trim_mat = car["materials"].get(s["trimSlot"])
        if trim_mat and trim_mat.node_tree:
            bsdf = next((n for n in trim_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf and "Base Color" in bsdf.inputs:
                inp = bsdf.inputs["Base Color"]
                self.handles["orig_trim_color"] = tuple(inp.default_value)
                self.handles["orig_trim_links"] = [link.from_socket for link in inp.links]
        floor_mat = make_material("floor_mat", {"kind": "pbr", "color": "#777777", "roughness": 0.8, "metallic": 0.0}, mask_id=0)
        self.handles["floor"] = create_plane_obj(self.scene, "floor", [0, 0, 0], [30, 30], floor_mat, mask_id=3)

    # -----------------------------------------------------------------------
    # Per-Frame State Application + Keyframing for Cycles Vector Pass
    # -----------------------------------------------------------------------
    def apply_frame_state(self, fspec, blender_frame=None, keyframe=False):
        w, h = int(fspec["width"]), int(fspec["height"])
        self.scene.render.resolution_x = w
        self.scene.render.resolution_y = h
        if blender_frame is not None:
            self.scene.frame_set(blender_frame)

        set_camera_pose(self.cam_obj, self.cam_data, fspec["camera"], w, h)
        if keyframe:
            self.cam_obj.keyframe_insert(data_path="location", frame=blender_frame)
            self.cam_obj.keyframe_insert(data_path="rotation_euler", frame=blender_frame)

        updater = getattr(self, f"_update_{self.id}")
        updater(fspec, blender_frame=blender_frame, keyframe=keyframe)

    def _update_B01(self, fspec, blender_frame=None, keyframe=False, coat_override=None):
        s = self.spec["scene"]
        car = self.handles["car"]
        root = car["root"]
        # Aura +Y yaw -> Blender +Z yaw
        root.rotation_euler = (0.0, 0.0, float(fspec["yaw"]))
        if keyframe:
            root.keyframe_insert(data_path="rotation_euler", frame=blender_frame)

        coat = fspec["coat"] if coat_override is None else coat_override
        for slot_name in (s["paintSlot"], s["hoodSlot"]):
            m = car["materials"].get(slot_name)
            if m:
                update_material_override(m, {
                    "color": fspec["paint"],
                    "roughness": fspec["roughness"],
                    "clearcoat": 1.0 if coat else 0.0,
                    "clearcoatRoughness": fspec["roughness"],
                })
        trim_mat = car["materials"].get(s["trimSlot"])
        if trim_mat:
            if fspec["trim"]:
                update_material_override(trim_mat, {"color": "#d0b281"})
            elif "orig_trim_color" in self.handles:
                nt = trim_mat.node_tree
                bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None) if nt else None
                if bsdf and "Base Color" in bsdf.inputs:
                    inp = bsdf.inputs["Base Color"]
                    inp.default_value = self.handles["orig_trim_color"]
                    if not inp.links:
                        for from_socket in self.handles.get("orig_trim_links", []):
                            nt.links.new(from_socket, inp)

        if "key" in self.lights and fspec.get("panels"):
            key_panel = fspec["panels"][0]
            lobj = self.lights["key"]
            pos = a2b_pos(key_panel["position"])
            tgt = a2b_pos(fspec["camera"]["target"])
            lobj.location = pos
            lobj.rotation_euler = (tgt - pos).to_track_quat("-Z", "Y").to_euler()

    def _update_B02(self, fspec, blender_frame=None, keyframe=False, clear_override=None):
        dof = fspec.get("dof")
        if dof:
            self.cam_data.dof.use_dof = True
            self.cam_data.dof.focus_distance = float(dof["focusDistance"])
            self.cam_data.dof.aperture_fstop = float(dof["fStop"])
        else:
            self.cam_data.dof.use_dof = False
        att_col = "#ffffff" if clear_override else fspec.get("attenuationColor", "#d9a36e")
        att_dist = float(fspec.get("attenuationDistance", 0.02))
        for m in self.handles["vessel_mats"]:
            update_vessel_absorption(m, att_col, att_dist)

    def _update_B03(self, fspec, blender_frame=None, keyframe=False):
        for name, tr in fspec.get("transforms", {}).items():
            obj = self.handles["dynamic"].get(name)
            if obj is None:
                continue
            obj.location = a2b_pos(tr["position"])
            if "rotation" in tr:
                r = tr["rotation"]
                e_a = Euler((float(r[0]), float(r[1]), float(r[2])), "XYZ").to_matrix().to_4x4()
                obj.rotation_euler = (R_A2B @ e_a @ R_B2A).to_euler()
            if keyframe:
                obj.keyframe_insert(data_path="location", frame=blender_frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=blender_frame)

    def _update_B04(self, fspec, blender_frame=None, keyframe=False):
        if "sun" in self.lights and "sun" in fspec:
            lobj = self.lights["sun"]
            pos = a2b_pos(fspec["sun"])
            lobj.location = pos
            lobj.rotation_euler = (Vector((0, 0, 0)) - pos).to_track_quat("-Z", "Y").to_euler()
        s = self.spec["scene"]
        wind_mps = float(s.get("windMps", 0.0))
        if wind_mps > 0.0:
            for obj, blade_pos in self.handles["grass_parts"]:
                update_b04_grass_mesh(obj, blade_pos, self.handles["grass_transforms"], float(fspec["time"]), wind_mps)

    def _update_B05(self, fspec, blender_frame=None, keyframe=False):
        for name, tr in fspec.get("transforms", {}).items():
            obj = self.handles["dynamic"].get(name)
            if obj is None:
                continue
            obj.location = a2b_pos(tr["position"])
            if keyframe:
                obj.keyframe_insert(data_path="location", frame=blender_frame)
        t = float(fspec["time"])
        for entry in self.handles["waters"]:
            update_b05_water_obj(entry, t)

    def _update_B06(self, fspec, blender_frame=None, keyframe=False):
        angler = self.handles["actors"]["angler"]
        angler["root"].location = a2b_pos(fspec["anglerPosition"])
        if keyframe:
            angler["root"].keyframe_insert(data_path="location", frame=blender_frame)
        # Switch action clip on angler armature if available
        clip_name = fspec.get("clip", "Walk")
        target_action = next((a for a in bpy.data.actions if clip_name.lower() in a.name.lower()), None)
        if target_action:
            for arm in angler["armatures"]:
                if arm.animation_data is None:
                    arm.animation_data_create()
                arm.animation_data.action = target_action
        # Advance bust Calibrate animation to exact frame time
        fps = self.scene.render.fps / max(self.scene.render.fps_base, 1e-6)
        anim_frame = 1.0 + float(fspec["time"]) * fps
        if not keyframe:
            self.scene.frame_set(int(round(anim_frame)))

        # Update shutter strip mesh
        m = np.asarray(fspec["shutterMatrix"], dtype=np.float32).reshape(1, 16)
        update_combined_primitive_mesh(self.handles["shutter"], "box", m)

    def _update_B07(self, fspec, blender_frame=None, keyframe=False):
        flare = self.handles["flare"]
        flare.location = a2b_pos(fspec["source"])
        vis_flare = bool(fspec["burst"])
        flare.hide_render = not vis_flare
        flare.hide_viewport = not vis_flare
        if keyframe:
            flare.keyframe_insert(data_path="location", frame=blender_frame)
        if "burst" in self.lights:
            bl = self.lights["burst"]
            bl.location = a2b_pos(fspec["source"])
            bl.data.energy = 4.0 * math.pi * float(fspec["light"])

        stopped = bool(fspec["stopped"])
        for bname, bin_file in fspec["particleBins"].items():
            obj, shape = self.handles["particle_objs"][bname]
            obj.hide_render = stopped
            obj.hide_viewport = stopped
            if not stopped and bin_file:
                mats = self.load_bin_f32(bin_file).reshape(-1, 16)
                update_combined_primitive_mesh(obj, shape, mats)

    def _update_B08(self, fspec, blender_frame=None, keyframe=False):
        for bname, info in fspec["batchUpdates"].items():
            obj = self.handles["batches"][bname]
            vis = bool(info.get("visible", True))
            obj.hide_render = not vis
            obj.hide_viewport = not vis
            if vis and info.get("bin"):
                mats = self.load_bin_f32(info["bin"]).reshape(-1, 16)
                update_combined_primitive_mesh(obj, "box", mats)

    def _update_B09(self, fspec, blender_frame=None, keyframe=False):
        for name, bin_file in fspec.get("instancerBins", {}).items():
            if not bin_file:
                continue
            obj = self.handles["instancers"][name]
            t_arr = self.load_bin_f32(bin_file).reshape(-1, 5)
            pos_b = a2b_pos_arr(t_arr[:, 0:3])
            rots_z = t_arr[:, 3]
            scl = np.repeat(t_arr[:, 4:5], 3, axis=1)
            update_gn_instancer_points(obj, pos_b, rots_z, scl)

    def _update_B10(self, fspec, blender_frame=None, keyframe=False):
        s = self.spec["scene"]
        car = self.handles["car"]
        trim_mat = car["materials"].get(s["trimSlot"])
        if trim_mat:
            if fspec["trim"]:
                update_material_override(trim_mat, {"color": "#d0b281"})
            elif "orig_trim_color" in self.handles:
                nt = trim_mat.node_tree
                bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None) if nt else None
                if bsdf and "Base Color" in bsdf.inputs:
                    inp = bsdf.inputs["Base Color"]
                    inp.default_value = self.handles["orig_trim_color"]
                    if not inp.links:
                        for from_socket in self.handles.get("orig_trim_links", []):
                            nt.links.new(from_socket, inp)

    # -----------------------------------------------------------------------
    # Scene-specific Post-Processing (Fog, Water Effects, Shadow Isolation, HUD)
    # -----------------------------------------------------------------------
    def postprocess_frame(self, fspec, rgb_f32, ids, depth, tmp_dir, sample_count):
        extra = {}
        rgb_out = rgb_f32
        ids_out = ids.copy()

        if self.id == "B04":
            # Exact Exp2 fog (matches B04/fixture.mjs:transmission(depth))
            fog_density = float(self.spec["scene"]["fogDensity"])
            fog_col = np.array(hex_to_linear(self.spec["world"]["background"]), dtype=np.float32)
            is_bg = depth >= 1e9
            d_clamped = np.where(is_bg, 0.0, np.maximum(depth, 0.0))
            trans = np.exp(-((fog_density * d_clamped) ** 2)).astype(np.float32)
            rgb_out = np.where(
                is_bg[:, :, None],
                rgb_out,
                rgb_out * trans[:, :, None] + fog_col[None, None, :] * (1.0 - trans[:, :, None]),
            )
            # Compute exact frustum-visible tree instance IDs
            extra["visibleIds"] = self._compute_b04_visible_tree_ids(fspec)

        elif self.id == "B05":
            # Resolve opaque receiver IDs (submerged-chart=5, waterline=3, buoy=2) underneath transparent water,
            # then mark shore-foam (1) and caustic-centroid (4) where unassigned (B05/effects.mjs:48-53).
            fidx = int(fspec["index"])
            if fidx not in self.unshadowed_cache:
                for w_entry in self.handles["waters"]:
                    w_entry["obj"].hide_render = True
                ch_sub = render_exr_pass(self.scene, os.path.join(tmp_dir, f"b05_sub_{fidx}.exr"), samples=1, seed=0)
                for w_entry in self.handles["waters"]:
                    w_entry["obj"].hide_render = False
                sub_ids, sub_depth = extract_ids(ch_sub, self.bg_mask_id, len(self.masks))
                self.unshadowed_cache[fidx] = (sub_ids, sub_depth)
            sub_ids, sub_depth = self.unshadowed_cache[fidx]
            ids_out = np.where(ids_out > 0, ids_out, sub_ids).astype(np.uint32)
            ids_out = self._apply_b05_effect_masks(fspec, rgb_out, ids_out, np.minimum(depth, sub_depth), tmp_dir)

        elif self.id == "B06":
            # Companion unshadowed pass for B06 floor shadow mask (id 6), cached per frame
            fidx = int(fspec["index"])
            if fidx not in self.unshadowed_cache:
                for actor_imp in self.handles["actors"].values():
                    for m in actor_imp["meshes"]:
                        if hasattr(m, "visible_shadow"):
                            m.visible_shadow = False
                ch_no_cast = render_exr_pass(self.scene, os.path.join(tmp_dir, f"b06_nocast_{fidx}.exr"), max(8, min(64, sample_count)))
                for actor_imp in self.handles["actors"].values():
                    for m in actor_imp["meshes"]:
                        if hasattr(m, "visible_shadow"):
                            m.visible_shadow = True
                self.unshadowed_cache[fidx] = extract_combined_rgb(ch_no_cast)
            unshadowed_rgb = self.unshadowed_cache[fidx]
            floor_sel = (ids_out == 6)
            loss = np.max(unshadowed_rgb - rgb_out, axis=-1)
            # Shadowed floor stays id=6, unshadowed floor becomes 0 (matches B06/fixture.mjs:185-196)
            ids_out = np.where(floor_sel & (loss <= 1e-3), 0, ids_out).astype(np.uint32)

        elif self.id == "B10":
            # Companion unshadowed pass for floor contact shadow (id 3), cached per frame
            fidx = int(fspec["index"])
            if fidx not in self.unshadowed_cache:
                for m in self.handles["car"]["meshes"]:
                    if hasattr(m, "visible_shadow"):
                        m.visible_shadow = False
                ch_unsh = render_exr_pass(self.scene, os.path.join(tmp_dir, f"b10_unsh_{fidx}.exr"), max(8, min(64, sample_count)))
                for m in self.handles["car"]["meshes"]:
                    if hasattr(m, "visible_shadow"):
                        m.visible_shadow = True
                self.unshadowed_cache[fidx] = extract_combined_rgb(ch_unsh)
            unsh_rgb = self.unshadowed_cache[fidx]
            floor_sel = (ids_out == 3)
            loss = np.max(unsh_rgb - rgb_out, axis=-1)
            ids_out = np.where(floor_sel & (loss <= 1e-3), 0, ids_out).astype(np.uint32)

        rgb_u8 = display_from_radiance(rgb_out, self.recipe)

        if self.id == "B08":
            # Preserve exact ungraded HUD sRGB display codes (B08/gates.mjs:39-46)
            for rect_idx, rect in enumerate(self.spec["scene"]["hudRects"]):
                left, top, rw, rh = rect
                c_u8 = hex_to_u8(self.spec["scene"]["hudColors"][rect_idx])
                h_img, w_img, _ = rgb_u8.shape
                y0, y1 = max(0, top), min(h_img, top + rh)
                x0, x1 = max(0, left), min(w_img, left + rw)
                rgb_u8[y0:y1, x0:x1] = c_u8
                ids_out[y0:y1, x0:x1] = 5

        elif self.id == "B10":
            rgb_u8, ids_out = apply_b10_mobile_overlays(
                rgb_u8, ids_out, float(self.spec["scene"]["dpr"]), bool(fspec["trim"]),
            )

        return rgb_out, rgb_u8, ids_out, extra

    def _compute_b04_visible_tree_ids(self, fspec):
        cam = fspec["camera"]
        w, h = int(fspec["width"]), int(fspec["height"])
        ex, ey, ez = cam["position"]
        tx, ty, tz = cam["target"]
        dy, dz = ty - ey, tz - ez
        norm = math.hypot(dy, dz)
        sin_p, cos_p = dy / norm, -dz / norm
        focal = 0.5 * h / math.tan(math.radians(cam["fov"]) * 0.5)
        near, far = cam.get("near", 0.05), cam.get("far", 500.0)
        visible = []
        for group_key in ("nearTrees", "farTrees"):
            arr = self.handles[group_key + "_data"]
            orig_ids = self.spec["scene"][group_key + "Ids"]
            for idx, row in enumerate(arr):
                px, py, pz, _, sc = row
                # Check tree center (y + 0.2 * sc)
                cy = py + 0.2 * sc
                d = (cy - ey) * sin_p - (pz - ez) * cos_p
                if not (near < d < far):
                    continue
                u = w * 0.5 + focal * (px - ex) / d
                v = h * 0.5 - focal * ((cy - ey) * cos_p + (pz - ez) * sin_p) / d
                margin = max(2.0, focal * 0.25 * sc / d)
                if -margin <= u <= w + margin and -margin <= v <= h + margin:
                    visible.append(int(orig_ids[idx]))
        visible.sort()
        return visible

    def _apply_b05_effect_masks(self, fspec, rgb_out, ids_out, depth, tmp_dir):
        # Compute world positions of surface hits from camera rays + depth
        h, w = ids_out.shape
        cam = fspec["camera"]
        pos = np.array(cam["position"], dtype=np.float64)
        tgt = np.array(cam["target"], dtype=np.float64)
        fwd = tgt - pos
        fwd /= np.linalg.norm(fwd)
        right = np.cross(fwd, np.array([0.0, 1.0, 0.0]))
        right /= np.linalg.norm(right)
        up = np.cross(right, fwd)
        tan_half = math.tan(math.radians(cam["fov"]) * 0.5)
        aspect = w / float(h)
        u = ((np.arange(w, dtype=np.float64) + 0.5) / w * 2.0 - 1.0) * aspect * tan_half
        v = (1.0 - (np.arange(h, dtype=np.float64) + 0.5) / h * 2.0) * tan_half
        dirs = fwd[None, None, :] + u[None, :, None] * right[None, None, :] + v[:, None, None] * up[None, None, :]
        # Depth pass in Blender is Euclidean ray distance from camera along optical axis or ray;
        # project along unit camera ray for approximate world hit
        d_norm = np.linalg.norm(dirs, axis=-1, keepdims=True)
        unit_dirs = dirs / d_norm
        z_eye = np.where(depth < 1e9, depth, 0.0)[:, :, None]
        # Blender Z pass is view-space -Z depth; scale ray by z_eye / dot(unit_dir, fwd)
        cos_theta = np.sum(unit_dirs * fwd[None, None, :], axis=-1, keepdims=True)
        hit = pos[None, None, :] + unit_dirs * (z_eye / np.maximum(cos_theta, 1e-6))

        # Shore foam band over shelf [-4.2 +/- 1.4, -1 +/- 4.5] near y = 0 (B05/optics.mjs:27-32)
        unassigned = (ids_out == 0) & (depth < 1e9)
        in_shelf_xz = (np.abs(hit[:, :, 0] - (-4.2)) <= 1.4) & (np.abs(hit[:, :, 2] - (-1.0)) <= 4.5)
        near_water = np.abs(hit[:, :, 1]) <= 0.25
        foam_mask = unassigned & in_shelf_xz & near_water

        # Caustic band on submerged seabed y < -1.5 (B05/optics.mjs:34-42)
        caustic_mask = unassigned & (~foam_mask) & (hit[:, :, 1] < -0.5) & (hit[:, :, 1] > -2.5)
        ids_out = np.where(foam_mask, 1, np.where(caustic_mask, 4, ids_out)).astype(np.uint32)
        return ids_out

    # -----------------------------------------------------------------------
    # Control Variant Pass (B01 alternate, B02 clear, B03 reflection)
    # -----------------------------------------------------------------------
    def render_control_variants(self, fspec, primary_ids, sample_count, tmp_dir, out_dir):
        idx = int(fspec["index"])
        controls_out = {}

        if self.id == "B01":
            alt_coat = not bool(fspec["coat"])
            self._update_B01(fspec, coat_override=alt_coat)
            ch = render_exr_pass(self.scene, os.path.join(tmp_dir, f"ctrl_alt_{idx}.exr"), sample_count, seed=idx + 17)
            rgb_f32 = extract_combined_rgb(ch)
            rgb_u8 = display_from_radiance(rgb_f32, self.recipe)
            controls_out["alternate"] = self._write_control_planes(out_dir, idx, "alternate", rgb_u8, rgb_f32, primary_ids)
            self._update_B01(fspec, coat_override=bool(fspec["coat"]))

        elif self.id == "B02":
            self._update_B02(fspec, clear_override=True)
            ch = render_exr_pass(self.scene, os.path.join(tmp_dir, f"ctrl_clear_{idx}.exr"), sample_count, seed=idx + 29)
            rgb_f32 = extract_combined_rgb(ch)
            rgb_u8 = display_from_radiance(rgb_f32, self.recipe)
            controls_out["clear"] = self._write_control_planes(out_dir, idx, "clear", rgb_u8, rgb_f32, primary_ids)
            self._update_B02(fspec, clear_override=False)

        elif self.id == "B03" and self.spec["scene"]["variant"] == "direct":
            self._set_b03_variant("reflection")
            ch = render_exr_pass(self.scene, os.path.join(tmp_dir, f"ctrl_refl_{idx}.exr"), sample_count, seed=idx + 41)
            rgb_f32 = extract_combined_rgb(ch)
            refl_ids, _ = extract_ids(ch, self.bg_mask_id, len(self.masks))
            rgb_u8 = display_from_radiance(rgb_f32, self.recipe)
            controls_out["reflection"] = self._write_control_planes(out_dir, idx, "reflection", rgb_u8, rgb_f32, refl_ids)
            self._set_b03_variant("direct")

        return controls_out

    def _write_control_planes(self, out_dir, idx, ctrl_name, rgb_u8, rgb_f32, ids):
        png_name = f"{idx}.{ctrl_name}.png"
        exr_name = f"{idx}.{ctrl_name}.exr"
        ids_name = f"{idx}.{ctrl_name}.ids"
        write_png_rgb8(os.path.join(out_dir, png_name), rgb_u8)
        write_canonical_exr(os.path.join(out_dir, exr_name), rgb_f32)
        with open(os.path.join(out_dir, ids_name), "wb") as f:
            f.write(np.ascontiguousarray(ids, dtype="<u4").tobytes())
        return {"display": png_name, "radiance": exr_name, "ids": ids_name}


# ---------------------------------------------------------------------------
# Progressive Sample-Doubling Convergence & Sequence Runner
# ---------------------------------------------------------------------------
def check_convergence(history, masks, threshold=0.005):
    """Exact mirror of validate.mjs:validateReference convergence rule (2x consecutive < 0.5%)."""
    stable = 0
    prev = None
    for pt in history:
        means = pt["means"]
        if prev is not None:
            changed = any(
                abs(means[m] - prev[m]) >= threshold * max(1e-12, prev[m])
                for m in masks
            )
            stable = stable + 1 if not changed else 0
        prev = means
    return stable >= 2, stable


def run_sequence(spec, out_dir, sample_schedule, max_samples, allow_low_samples):
    os.makedirs(out_dir, exist_ok=True)
    bench = BenchmarkScene(spec)
    frames = spec["frames"]
    masks = spec["masks"]
    num_masks = len(masks)

    # Probe frames for convergence verification (keyframes present in this render batch)
    probe_set = set(spec.get("convergenceFrames", [frames[0]["index"]]))
    probe_frames = [f for f in frames if f["index"] in probe_set]
    if not probe_frames:
        probe_frames = [frames[0]]

    # Build doubling sample progression: e.g. [512, 1024, 2048] extending up to max_samples if needed
    base_samples = int(sample_schedule[0])
    target_levels = list(sample_schedule)
    while target_levels[-1] * 2 <= max_samples and len(target_levels) < 6:
        # Only add extra levels if convergence hasn't been reached yet (checked dynamically)
        break

    t_start = time.time()
    # Map frame_index -> accumulated (rgb_f32, ch_last, ids, depth, normals) across probe frames
    probe_cache = {}
    convergence_history = []

    with tempfile.TemporaryDirectory(prefix="aura_cycles_") as tmp_dir:
        # Phase 1: Progressive sample doubling on convergence probe frames
        level_idx = 0
        prev_total_spp = 0
        converged_spp = target_levels[-1]
        accum_rgb = {}
        guide_ch = {}

        while True:
            if level_idx < len(target_levels):
                total_spp = int(target_levels[level_idx])
            else:
                total_spp = prev_total_spp * 2
                if total_spp > max_samples:
                    break
            delta_spp = total_spp - prev_total_spp
            assert delta_spp > 0

            agg_sums = np.zeros(num_masks, dtype=np.float64)
            agg_counts = np.zeros(num_masks, dtype=np.int64)

            for pf in probe_frames:
                fidx = int(pf["index"])
                bench.apply_frame_state(pf)
                ch = render_exr_pass(
                    bench.scene,
                    os.path.join(tmp_dir, f"probe_{fidx}_{total_spp}.exr"),
                    samples=delta_spp,
                    sample_offset=prev_total_spp,
                    seed=int(spec.get("seed", 1414)) + fidx * 31,
                    total_budget=max_samples,
                )
                batch_rgb = extract_combined_rgb(ch)
                if fidx not in accum_rgb:
                    accum_rgb[fidx] = batch_rgb
                    guide_ch[fidx] = ch
                else:
                    w_prev = float(prev_total_spp) / float(total_spp)
                    w_new = float(delta_spp) / float(total_spp)
                    accum_rgb[fidx] = (accum_rgb[fidx] * w_prev + batch_rgb * w_new).astype(np.float32)

                ids_p, depth_p = extract_ids(guide_ch[fidx], bench.bg_mask_id, num_masks)
                rgb_eval, _, ids_eval, _ = bench.postprocess_frame(pf, accum_rgb[fidx], ids_p, depth_p, tmp_dir, total_spp)
                sums, counts = mask_luma_sums(rgb_eval, ids_eval, num_masks)
                agg_sums += sums
                agg_counts += counts

            means = {}
            for m_idx, m_name in enumerate(masks):
                means[m_name] = float(agg_sums[m_idx] / agg_counts[m_idx]) if agg_counts[m_idx] > 0 else 0.0
            convergence_history.append({"samples": total_spp, "means": means})
            prev_total_spp = total_spp
            level_idx += 1

            ok, stable_count = check_convergence(convergence_history, masks)
            sys.stderr.write(
                f"[cycles_render] {spec['id']} convergence checkpoint {total_spp} spp "
                f"(stable={stable_count}/2): {json.dumps(means)}\n"
            )
            sys.stderr.flush()
            if allow_low_samples and level_idx >= len(target_levels):
                converged_spp = total_spp
                break
            if ok and level_idx >= len(target_levels):
                converged_spp = total_spp
                break
            if level_idx >= len(target_levels) and total_spp * 2 > max_samples:
                converged_spp = total_spp
                break

        ok, stable_count = check_convergence(convergence_history, masks)
        if not ok and not allow_low_samples:
            raise RuntimeError(
                f"Cycles reference for {spec['id']} did not reach 2x <0.5% convergence by {prev_total_spp} spp "
                f"(stable={stable_count}, history={json.dumps(convergence_history)})"
            )

        # Phase 2: Emit all frames in order with exact temporal motionXY, visibility, controls & normals
        frame_records = []
        prev_fspec = None
        bench.prev_ids = None
        bench.prev_depth = None

        # Render crisp guide/main pass with frame (fidx) -> (fidx+1) keyframes for exact Cycles Vector pass
        for fspec in frames:
            fidx = int(fspec["index"])
            history_reset = bool(fspec.get("historyReset", fidx == 0))
            curr_bf = fidx + 1
            prev_bf = max(1, fidx)

            if not history_reset and prev_fspec is not None and (prev_fspec["width"] == fspec["width"] and prev_fspec["height"] == fspec["height"]):
                bench.apply_frame_state(prev_fspec, blender_frame=prev_bf, keyframe=True)
                bench.apply_frame_state(fspec, blender_frame=curr_bf, keyframe=True)
                bench.scene.frame_set(curr_bf)
            else:
                bench.apply_frame_state(fspec, blender_frame=curr_bf, keyframe=False)

            if fidx in accum_rgb:
                # Already converged at converged_spp in Phase 1! Still capture vector pass if non-reset.
                rgb_f32 = accum_rgb[fidx]
                if not history_reset and prev_fspec is not None:
                    ch_guide = render_exr_pass(bench.scene, os.path.join(tmp_dir, f"guide_{fidx}.exr"), samples=1, seed=0)
                else:
                    ch_guide = guide_ch[fidx]
            else:
                ch_main = render_exr_pass(
                    bench.scene,
                    os.path.join(tmp_dir, f"frame_{fidx}.exr"),
                    samples=converged_spp,
                    seed=int(spec.get("seed", 1414)) + fidx * 31,
                )
                rgb_f32 = extract_combined_rgb(ch_main)
                ch_guide = ch_main

            ids_raw, depth = extract_ids(ch_guide, bench.bg_mask_id, num_masks)
            rgb_final, rgb_u8, ids_final, extra = bench.postprocess_frame(
                fspec, rgb_f32, ids_raw, depth, tmp_dir, converged_spp,
            )

            # Ensure non-blank display image invariant (score.mjs:29-32)
            motion_xy, visibility = compute_motion_and_visibility(
                ch_guide, ids_final, depth, bench.prev_ids, bench.prev_depth, history_reset,
            )
            bench.prev_ids = ids_final
            bench.prev_depth = depth
            prev_fspec = fspec

            # Write primary frame planes
            png_name = f"{fidx}.png"
            exr_name = f"{fidx}.exr"
            ids_name = f"{fidx}.ids"
            mot_name = f"{fidx}.motion"
            vis_name = f"{fidx}.visibility"

            write_png_rgb8(os.path.join(out_dir, png_name), rgb_u8)
            write_canonical_exr(os.path.join(out_dir, exr_name), rgb_final)
            with open(os.path.join(out_dir, ids_name), "wb") as f:
                f.write(np.ascontiguousarray(ids_final, dtype="<u4").tobytes())
            with open(os.path.join(out_dir, mot_name), "wb") as f:
                f.write(np.ascontiguousarray(motion_xy, dtype="<f4").tobytes())
            with open(os.path.join(out_dir, vis_name), "wb") as f:
                f.write(np.ascontiguousarray(visibility, dtype=np.uint8).tobytes())

            rec = {
                "index": fidx,
                "display": png_name,
                "radiance": exr_name,
                "ids": ids_name,
                "motionXY": mot_name,
                "visibility": vis_name,
            }

            if bench.id == "B06":
                nrm_name = f"{fidx}.normals"
                normals = extract_world_normals_yup(ch_guide)
                with open(os.path.join(out_dir, nrm_name), "wb") as f:
                    f.write(np.ascontiguousarray(normals, dtype="<f4").tobytes())
                rec["normals"] = nrm_name

            if "visibleIds" in extra:
                rec["visibleIds"] = extra["visibleIds"]

            controls = bench.render_control_variants(fspec, ids_final, converged_spp, tmp_dir, out_dir)
            if controls:
                rec["controls"] = controls

            frame_records.append(rec)

    result = {
        "blenderVersion": bpy.app.version_string,
        "device": bench.device_used,
        "elapsedSec": round(time.time() - t_start, 3),
        "samples": converged_spp,
        "convergence": convergence_history,
        "frames": frame_records,
    }
    with open(os.path.join(out_dir, "cycles-result.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    return result


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Headless Blender Cycles renderer for Aura3D WP24 references")
    parser.add_argument("--spec", required=True, help="Path to scene specification JSON")
    parser.add_argument("--out", required=True, help="Output directory for reference planes")
    parser.add_argument("--samples", default="512,1024,2048", help="Comma-separated sample-doubling schedule")
    parser.add_argument("--max-samples", type=int, default=8192, help="Maximum spp ceiling for convergence doubling")
    parser.add_argument("--device", default="auto", help="Cycles device: auto|optix|cuda|metal|cpu")
    parser.add_argument("--allow-low-samples", action="store_true", help="Permit <512 spp for non-candidate unit tests")
    args = parser.parse_args(argv)

    schedule = [int(x.strip()) for x in args.samples.split(",") if x.strip()]
    if not schedule or any(s <= 0 for s in schedule):
        raise ValueError(f"Invalid --samples schedule: {args.samples}")
    if schedule[0] < 512 and not args.allow_low_samples:
        raise ValueError(f"Sample counts below 512 ({schedule}) require --allow-low-samples (forbidden for candidates)")

    with open(args.spec, "r", encoding="utf-8") as f:
        spec = json.load(f)
    spec["device"] = args.device
    run_sequence(spec, args.out, schedule, args.max_samples, args.allow_low_samples)


if __name__ == "__main__":
    main()
