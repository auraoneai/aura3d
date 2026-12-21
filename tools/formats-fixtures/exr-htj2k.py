#!/usr/bin/env python3
"""
HTJ2K EXR fixtures, written by the OpenEXR 3.4.6 reference library (Python module `OpenEXR`, BSD-3-Clause), whose
htj2k256 / htj2k32 compressors encode each chunk with OpenJPH. For every file the reference library also writes an
uncompressed copy of its own decode (`*.ref.exr`), so tests compare Aura3D's HT decode with the reference decode
bit for bit without needing OpenEXR installed.

    python3 -I tools/formats-fixtures/exr-htj2k.py fixtures/formats/exr-htj2k
"""
import hashlib, json, os, sys
import numpy as np
import OpenEXR

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

def pattern(w, h):
    x = np.arange(w)[None, :].repeat(h, 0).astype(np.float64)
    y = np.arange(h)[:, None].repeat(w, 1).astype(np.float64)
    top = y < h / 2
    wedge = 2.0 ** (np.floor(x * 8 / w) - 4)
    t = x / max(w - 1, 1)
    # Signed high-frequency detail so every wavelet subband carries data and negative values exercise the NLT.
    noise = np.sin(x * 1.7 + y * 0.9) * 0.5
    return (np.where(top, wedge, 16 * t) + noise, np.where(top, wedge, 0.25) - noise, np.where(top, wedge, 16 * (1 - t)) + noise * 0.25)

def write(name, comp, chans, tiled=False):
    header = {"compression": comp, "type": OpenEXR.tiledimage if tiled else OpenEXR.scanlineimage}
    if tiled:
        td = OpenEXR.TileDescription(); td.xSize = 16; td.ySize = 16; td.mode = OpenEXR.ONE_LEVEL
        header["tiles"] = td
    path = os.path.join(out, name)
    OpenEXR.File(header, chans).write(path)
    # Reference decode: read back with the library, write the same channels uncompressed.
    with OpenEXR.File(path, separate_channels=True) as f:
        decoded = {n: OpenEXR.Channel(n, c.pixels.copy(), c.xSampling, c.ySampling) for n, c in f.channels().items()}
    OpenEXR.File({"compression": OpenEXR.NO_COMPRESSION, "type": OpenEXR.scanlineimage}, decoded).write(path.replace(".exr", ".ref.exr"))

files = []
for comp, tag in [(OpenEXR.HTJ2K256_COMPRESSION, "ht256"), (OpenEXR.HTJ2K32_COMPRESSION, "ht32")]:
    r, g, b = pattern(64, 48)
    write(f"{tag}-rgb-half.exr", comp, {"R": r.astype(np.float16), "G": g.astype(np.float16), "B": b.astype(np.float16)})
    write(f"{tag}-rgba-float.exr", comp, {"R": r.astype(np.float32), "G": g.astype(np.float32), "B": b.astype(np.float32), "A": np.full((48, 64), 0.5, np.float32)})
    r2, g2, b2 = pattern(61, 37)
    ids = (np.arange(61)[None, :] * 1000 + np.arange(37)[:, None]).astype(np.uint32)
    write(f"{tag}-odd-mixed.exr", comp, {"R": r2.astype(np.float16), "G": g2.astype(np.float32), "B": b2.astype(np.float16), "id": ids})
    write(f"{tag}-luma.exr", comp, {"Y": r.astype(np.float16)})
    # Luminance / chroma with 2x2-subsampled chroma: a planar (non-RCT) codestream with downsampled components.
    y, _, _ = pattern(64, 48)
    # The module takes full-resolution arrays and stores every 2nd sample of a 2x2-subsampled channel.
    ry = (np.sin(np.arange(64)[None, :] * 0.2 + np.arange(48)[:, None] * 0.15) * 0.2).astype(np.float16)
    by = (np.cos(np.arange(64)[None, :] * 0.15 - np.arange(48)[:, None] * 0.25) * 0.2).astype(np.float16)
    write(f"{tag}-yc-subsampled.exr", comp, {"Y": OpenEXR.Channel("Y", y.astype(np.float16)), "RY": OpenEXR.Channel("RY", ry, 2, 2), "BY": OpenEXR.Channel("BY", by, 2, 2)})
# Several 256-line chunks (the last one partial) and a tiled file.
r, g, b = pattern(40, 600)
write("ht256-tall-half.exr", OpenEXR.HTJ2K256_COMPRESSION, {"R": r.astype(np.float16), "G": g.astype(np.float16), "B": b.astype(np.float16)})
r, g, b = pattern(64, 48)
write("ht256-rgb-half-tiled.exr", OpenEXR.HTJ2K256_COMPRESSION, {"R": r.astype(np.float16), "G": g.astype(np.float16), "B": b.astype(np.float16)}, tiled=True)

manifest = {}
for name in sorted(os.listdir(out)):
    if not name.endswith(".exr"): continue
    data = open(os.path.join(out, name), "rb").read()
    manifest[name] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                      "licence": "CC0-1.0 (pixels); written by OpenEXR " + OpenEXR.__version__ + " via tools/formats-fixtures/exr-htj2k.py"}
open(os.path.join(out, "manifest.json"), "w").write(json.dumps(manifest, indent=2) + "\n")
print(len(manifest), "files")
