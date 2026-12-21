#!/usr/bin/env node
/**
 * Writes the AUDIT row 40 model fixtures to fixtures/formats/{vox,obj,usd,3dm}/ with SHA-256 manifests.
 * All content is authored here (CC0); no third-party assets are copied.
 *
 *   vox/  MagicaVoxel 200 scene written by the chunk writer below: three models, a palette, nTRN/nGRP/nSHP
 *         transforms (one rotated instance, one shared model instanced twice) and MATL metal/emit/glass entries.
 *   obj/  OBJ with the `v x y z r g b` vertex-colour extension: a quad split into four coloured corners.
 *   usd/  colour-cube.usda (cube with uniform displayColor, inherits, variant set, animated rotateY) and
 *         crate-values.usda (dictionaries, int64/double/half arrays, references, payloads), each converted to
 *         .usdc by OpenUSD's `usdcat` when it is on PATH. The binary crate comes from Pixar's own writer,
 *         independent of Aura3D's reader; the committed .usdc files are kept otherwise.
 *   3dm/  scene-v{5,6,7,8}.3dm are written by the MIT-licensed rhino3dm (openNURBS) writer; pass
 *         `--rhino3dm <path to rhino3dm package>` to regenerate them. Otherwise the committed files are kept.
 *
 * Run: `node tools/formats-fixtures/models-row40.mjs [--rhino3dm /path/to/node_modules/rhino3dm]`.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../fixtures/formats/", import.meta.url));
const dir = (name) => { const path = `${root}${name}/`; mkdirSync(path, { recursive: true }); return path; };

// ---------------------------------------------------------------- VOX (MagicaVoxel 200)
const le32 = (value) => { const b = Buffer.alloc(4); b.writeInt32LE(value); return b; };
const str = (value) => { const data = Buffer.from(value, "utf8"); return Buffer.concat([le32(data.length), data]); };
const dict = (values = {}) => Buffer.concat([le32(Object.keys(values).length), ...Object.entries(values).flatMap(([k, v]) => [str(k), str(v)])]);
const chunk = (id, content = Buffer.alloc(0), children = Buffer.alloc(0)) => Buffer.concat([Buffer.from(id, "ascii"), le32(content.length), le32(children.length), content, children]);
const model = (size, voxels) => [chunk("SIZE", Buffer.concat(size.map(le32))), chunk("XYZI", Buffer.concat([le32(voxels.length), Buffer.from(voxels.flat())]))];
const nTRN = (id, child, frame = {}, attrs = {}) => chunk("nTRN", Buffer.concat([le32(id), dict(attrs), le32(child), le32(-1), le32(-1), le32(1), dict(frame)]));
const nGRP = (id, children) => chunk("nGRP", Buffer.concat([le32(id), dict(), le32(children.length), ...children.map(le32)]));
const nSHP = (id, modelId) => chunk("nSHP", Buffer.concat([le32(id), dict(), le32(1), le32(modelId), dict()]));
const MATL = (id, values) => chunk("MATL", Buffer.concat([le32(id), dict(values)]));

// Palette: index 1 red, 2 green, 3 blue, 4 yellow, 5 white, 6 steel (metal), 7 orange (emit), 8 cyan (glass).
const PALETTE = [[230, 40, 40], [40, 200, 60], [40, 80, 230], [240, 210, 40], [245, 245, 245], [150, 160, 175], [255, 140, 20], [80, 220, 230]];
const rgba = Buffer.alloc(1024);
PALETTE.forEach(([r, g, b], i) => rgba.set([r, g, b, 255], i * 4)); // RGBA entry i is palette index i + 1.

// Model 0: a 4x4x1 floor tile checkered red/green (palette 1/2).
const floor = [];
for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) floor.push([x, y, 0, (x + y) % 2 ? 2 : 1]);
// Model 1: a 1x1x3 pillar, blue base, yellow middle, white top.
const pillar = [[0, 0, 0, 3], [0, 0, 1, 4], [0, 0, 2, 5]];
// Model 2: a 3x1x1 bar: metal, emissive, glass.
const bar = [[0, 0, 0, 6], [1, 0, 0, 7], [2, 0, 0, 8]];

const scene = [
  ...model([4, 4, 1], floor), ...model([1, 1, 3], pillar), ...model([3, 1, 1], bar),
  chunk("RGBA", rgba),
  // Root transform 0 -> group 1 -> [2 floor, 4 pillar A, 6 pillar B (shared model), 8 rotated bar].
  nTRN(0, 1), nGRP(1, [2, 4, 6, 8]),
  nTRN(2, 3, { _t: "0 0 0" }), nSHP(3, 0),
  nTRN(4, 5, { _t: "-1 -1 2" }), nSHP(5, 1),
  nTRN(6, 7, { _t: "1 1 2" }), nSHP(7, 1),
  // _r 17 = rows (0,-1,0), (1,0,0), (0,0,1): a 90 degree turn about Z, so the bar runs along Y.
  nTRN(8, 9, { _t: "0 2 3", _r: "17" }), nSHP(9, 2),
  MATL(6, { _type: "_metal", _metal: "1", _rough: "0.25" }),
  MATL(7, { _type: "_emit", _emit: "1", _flux: "1" }),
  MATL(8, { _type: "_glass", _trans: "0.8", _ior: "0.45", _rough: "0.05" })
];
const voxFile = Buffer.concat([Buffer.from("VOX ", "ascii"), le32(200), chunk("MAIN", Buffer.alloc(0), Buffer.concat(scene))]);

// ---------------------------------------------------------------- OBJ vertex colours
const objText = [
  "# Aura3D formats-verify fixture (CC0): a 2 m quad of four triangles meeting at a white centre.",
  "# Corners use the nonstandard `v x y z r g b` vertex-colour extension.",
  "o colour_quad",
  "v -1 -1 0 1 0 0",
  "v 1 -1 0 0 1 0",
  "v 1 1 0 0 0 1",
  "v -1 1 0 1 1 0",
  "v 0 0 0 1 1 1",
  "vn 0 0 1",
  "f 1//1 2//1 5//1",
  "f 2//1 3//1 5//1",
  "f 3//1 4//1 5//1",
  "f 4//1 1//1 5//1",
  ""
].join("\n");

function writeManifest(name, files) {
  const out = dir(name);
  const manifest = {};
  for (const [file, bytes] of Object.entries(files)) {
    if (bytes) writeFileSync(out + file, bytes);
    const data = readFileSync(out + file);
    manifest[file] = { sha256: createHash("sha256").update(data).digest("hex"), bytes: data.byteLength };
  }
  writeFileSync(out + "manifest.json", JSON.stringify(manifest, null, 2) + "\n");
  console.log(name, manifest);
}

// Animated: a red 2x2x2 cube hops along X over frames 0/5/10/15 (nTRN keys) and a green bar is hidden at frame 10.
const nTRNk = (id, child, frames) => chunk("nTRN", Buffer.concat([le32(id), dict(), le32(child), le32(-1), le32(-1), le32(frames.length), ...frames.map((f) => dict(f))]));
const cube = []; for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) cube.push([x, y, z, 1]);
const animated = [
  ...model([2, 2, 2], cube), ...model([4, 1, 1], [[0, 0, 0, 2], [1, 0, 0, 2], [2, 0, 0, 2], [3, 0, 0, 2]]),
  chunk("RGBA", rgba),
  nTRN(0, 1), nGRP(1, [2, 4]),
  nTRNk(2, 3, [{ _f: "0", _t: "-4 0 1" }, { _f: "5", _t: "0 0 4" }, { _f: "10", _t: "4 0 1" }, { _f: "15", _t: "0 0 1", _r: "17" }]), nSHP(3, 0),
  nTRNk(4, 5, [{ _f: "0", _t: "0 4 0" }, { _f: "10", _t: "0 4 0", _hidden: "1" }]), nSHP(5, 1)
];
const animatedFile = Buffer.concat([Buffer.from("VOX ", "ascii"), le32(200), chunk("MAIN", Buffer.alloc(0), Buffer.concat(animated))]);
writeManifest("vox", { "scene-v200.vox": voxFile, "hop-animated.vox": animatedFile });
// A smoothing-grouped, MTL-textured, RGBA-vertex-coloured OBJ: a 2 x 1 m strip folded 60 degrees along x = 0
// (`s 1` so the fold normal is averaged), checker map_Kd from a PNG and per-vertex alpha fading to 0.25.
const alphaObj = [
  "# Aura3D formats-verify fixture (CC0): smoothing group, MTL map_Kd and RGBA vertex colours.",
  "mtllib checker.mtl",
  "v -1 0 0.866 1 1 1 1", "v 0 0 0 1 1 1 1", "v 1 0 0.866 1 1 1 0.25",
  "v -1 1 0.866 1 1 1 1", "v 0 1 0 1 1 1 1", "v 1 1 0.866 1 1 1 0.25",
  "vt 0 0", "vt 1 0", "vt 2 0", "vt 0 1", "vt 1 1", "vt 2 1",
  "usemtl checker",
  "s 1",
  "f 1/1 2/2 5/5 4/4",
  "f 2/2 3/3 6/6 5/5",
  ""
].join("\n");
const checkerMtl = ["newmtl checker", "Kd 1 1 1", "Ns 50", "map_Kd checker.png", ""].join("\n");
writeManifest("obj", { "colour-quad.obj": Buffer.from(objText, "utf8"), "folded-alpha.obj": Buffer.from(alphaObj, "utf8"), "checker.mtl": Buffer.from(checkerMtl, "utf8"), "checker.png": checkerPng() });

/** A 4x1 greyscale-in-RGBA PNG ramp 255 -> 0 (opacity map, left opaque to right clear). */
function alphaRampPng() { return png(4, 1, (x) => { const v = Math.round(255 * (1 - x / 3)); return [v, v, v, 255]; }); }
/** A 4x4 RGBA PNG: magenta/white checker, written with zlib from node. */
function checkerPng() { return png(4, 4, (x, y) => (x + y) % 2 ? [255, 255, 255, 255] : [220, 30, 200, 255]); }
function png(width, height, pixel) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const pngChunk = (type, data) => { const t = Buffer.concat([Buffer.from(type, "ascii"), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(t)); return Buffer.concat([len, t, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  const rows = [];
  for (let y = 0; y < height; y++) { rows.push(0); for (let x = 0; x < width; x++) rows.push(...pixel(x, y)); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(Buffer.from(rows))), pngChunk("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- USD
const usd = dir("usd");
const USD_LAYERS = ["colour-cube", "crate-values"];
for (const layer of USD_LAYERS) {
  try {
    execFileSync("usdcat", [`${usd}${layer}.usda`, "-o", `${usd}${layer}.usdc`], { stdio: "inherit" });
  } catch {
    if (!existsSync(`${usd}${layer}.usdc`)) throw new Error(`usdcat is required to write ${layer}.usdc the first time`);
    console.warn(`usdcat unavailable: keeping the committed ${layer}.usdc`);
  }
}
writeManifest("usd", Object.fromEntries(USD_LAYERS.flatMap((layer) => [[`${layer}.usda`, undefined], [`${layer}.usdc`, undefined]])));

// ---------------------------------------------------------------- 3DM
const rhinoFlag = process.argv.indexOf("--rhino3dm");
if (rhinoFlag > 0) {
  const rhino = await createRequire(import.meta.url)(process.argv[rhinoFlag + 1])();
  await write3dm(rhino, dir("3dm"));
}
// Archives rhino3dm cannot author (embedded bitmaps with typed texture slots, text, dimensions) come from the
// independent chunk writer; the referenced PNGs sit next to them for the relative-texture fixture.
{
  const out = dir("3dm");
  const { embeddedTextureArchive, annotationArchive } = await import("./rhino-archive-writer.mjs");
  writeFileSync(`${out}checker.png`, checkerPng());
  writeFileSync(`${out}embedded-texture-v8.3dm`, embeddedTextureArchive(checkerPng(), alphaRampPng()));
  writeFileSync(`${out}annotations-v8.3dm`, annotationArchive());
}
writeManifest("3dm", Object.fromEntries(readdirSync(dir("3dm")).filter((f) => f.endsWith(".3dm") || f.endsWith(".png")).sort().map((f) => [f, undefined])));

async function write3dm(rh, out) {
  for (const version of [5, 6, 7, 8]) {
    const doc = new rh.File3dm();
    doc.settings().modelUnitSystem = rh.UnitSystem.Millimeters;
    // 1. Vertex-coloured 8x8 grid (64 vertices, large enough for zlib-compressed mesh buffers).
    const grid = new rh.Mesh(), N = 8;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      grid.vertices().add(i * 1000 / (N - 1) - 500, j * 1000 / (N - 1) - 500, 0);
      grid.vertexColors().add(Math.round(255 * i / (N - 1)), Math.round(255 * j / (N - 1)), 64);
      grid.textureCoordinates().add(i / (N - 1), j / (N - 1));
    }
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) grid.faces().addQuadFace(j * N + i, j * N + i + 1, (j + 1) * N + i + 1, (j + 1) * N + i);
    grid.normals().computeNormals();
    const a1 = new rh.ObjectAttributes(); a1.name = "ColorGrid";
    doc.objects().add(grid, a1);
    // 2. Orange-material pyramid (5 vertices: buffers stored uncompressed).
    const pyr = new rh.Mesh();
    for (const p of [[-250, -250, 0], [250, -250, 0], [250, 250, 0], [-250, 250, 0], [0, 0, 400]]) pyr.vertices().add(...p);
    pyr.faces().addQuadFace(3, 2, 1, 0);
    for (const f of [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]) pyr.faces().addTriFace(...f);
    pyr.normals().computeNormals();
    pyr.translate([1200, 0, 0]);
    const orange = new rh.Material(); orange.name = "Orange"; orange.diffuseColor = { r: 255, g: 128, b: 0, a: 255 };
    const a2 = new rh.ObjectAttributes(); a2.name = "Pyramid"; a2.materialIndex = doc.materials().add(orange); a2.materialSource = rh.ObjectMaterialSource.MaterialFromObject;
    doc.objects().add(pyr, a2);
    // 3. Blue Brep box whose faces carry cached render meshes (2x2 quads from each face's surface).
    const brep = rh.Brep.createFromBoundingBox(new rh.BoundingBox([-1500, -200, 0], [-1100, 200, 400]));
    const faces = brep.faces();
    for (let f = 0; f < faces.count; f++) {
      const face = faces.get(f), [u0, u1] = face.domain(0), [v0, v1] = face.domain(1), m = new rh.Mesh();
      for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) m.vertices().add(...face.pointAt(u0 + (u1 - u0) * i / 2, v0 + (v1 - v0) * j / 2));
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const q = [j * 3 + i, j * 3 + i + 1, (j + 1) * 3 + i + 1, (j + 1) * 3 + i];
        if (face.orientationIsReversed) m.faces().addQuadFace(q[3], q[2], q[1], q[0]); else m.faces().addQuadFace(...q);
      }
      m.normals().computeNormals();
      if (!face.setMesh(m, rh.MeshType.Render)) throw new Error("setMesh failed");
    }
    const blue = new rh.Material(); blue.name = "Blue"; blue.diffuseColor = { r: 40, g: 90, b: 255, a: 255 };
    const a3 = new rh.ObjectAttributes(); a3.name = "BrepBox"; a3.materialIndex = doc.materials().add(blue); a3.materialSource = rh.ObjectMaterialSource.MaterialFromObject;
    doc.objects().add(brep, a3);
    // 4. A curve: has no render mesh and must be diagnosed.
    const a4 = new rh.ObjectAttributes(); a4.name = "Rail";
    doc.objects().add(new rh.LineCurve([0, -900, 0], [1000, -900, 0]), a4);
    const opts = new rh.File3dmWriteOptions(); opts.version = version; opts.saveRenderMeshes = true;
    writeFileSync(`${out}scene-v${version}.3dm`, Buffer.from(doc.toByteArrayOptions(opts)));
  }
  // An ON_Extrusion (1 x 2 x 3 m capped box) whose mesh cache holds an explicit render mesh.
  const doc = new rh.File3dm();
  doc.settings().modelUnitSystem = rh.UnitSystem.Meters;
  const box = rh.Extrusion.createBoxExtrusion(new rh.Box(new rh.BoundingBox([0, 0, 0], [1, 2, 3])), true);
  const m = new rh.Mesh();
  for (const p of [[0, 0, 0], [1, 0, 0], [1, 2, 0], [0, 2, 0], [0, 0, 3], [1, 0, 3], [1, 2, 3], [0, 2, 3]]) m.vertices().add(...p);
  for (const f of [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) m.faces().addQuadFace(...f);
  m.normals().computeNormals();
  if (!box.setMesh(m, rh.MeshType.Render)) throw new Error("setMesh failed");
  const attributes = new rh.ObjectAttributes(); attributes.name = "ExtrudedBox";
  doc.objects().add(box, attributes);
  const opts = new rh.File3dmWriteOptions(); opts.version = 8; opts.saveRenderMeshes = true;
  writeFileSync(`${out}extrusion-v8.3dm`, Buffer.from(doc.toByteArrayOptions(opts)));
  // Analytic geometry saved WITHOUT render meshes, so the reader must tessellate it: a unit sphere at z 1,
  // a capped r 0.5 x 2 m cylinder at x 3, a 2 x 2 m trimmed planar square at x -3, a line and a half-circle
  // arc (drawn as lines) and a capped r 0.4 x 1 m cylinder extrusion at y -3.
  const nurbs = new rh.File3dm();
  nurbs.settings().modelUnitSystem = rh.UnitSystem.Meters;
  const add = (geometry, name) => { const a = new rh.ObjectAttributes(); a.name = name; nurbs.objects().add(geometry, a); };
  add(rh.Brep.createFromSphere(new rh.Sphere([0, 0, 1], 1)), "Sphere");
  const circle = new rh.Circle(0.5); circle.center = [3, 0, 0];
  add(rh.Brep.createFromCylinder(new rh.Cylinder(circle, 2), true, true), "Cylinder");
  const square = new rh.Polyline(5);
  for (const p of [[-4, -1, 0], [-2, -1, 0], [-2, 1, 0], [-4, 1, 0], [-4, -1, 0]]) square.add(...p);
  add(rh.Brep.createTrimmedPlane(rh.Plane.worldXY(), square.toPolylineCurve()), "TrimmedSquare");
  add(new rh.LineCurve([-4, 3, 0], [4, 3, 0]), "RailLine");
  add(rh.ArcCurve.createFromArc(new rh.Arc([0, 3, 0], 1, Math.PI)), "RailArc");
  add(rh.Extrusion.createCylinderExtrusion(new rh.Cylinder(new rh.Circle([0, -3, 0], 0.4), 1), true, true), "ExtrudedRod");
  const nurbsOpts = new rh.File3dmWriteOptions(); nurbsOpts.version = 8; nurbsOpts.saveRenderMeshes = false;
  writeFileSync(`${out}nurbs-v8.3dm`, Buffer.from(nurbs.toByteArrayOptions(nurbsOpts)));

  // Lights over a 6 x 6 m floor: warm point bulb at z 3, 30 degree spot at (2, 0, 4) aiming down, a directional
  // sun and a 2 x 1 m rectangular panel at z 3.
  const lit = new rh.File3dm();
  lit.settings().modelUnitSystem = rh.UnitSystem.Meters;
  const light = (style, set, name) => { const l = new rh.Light(); l.lightStyle = style; set(l); const a = new rh.ObjectAttributes(); a.name = name; lit.objects().add(l, a); };
  light(rh.LightStyle.WorldPoint, (l) => { l.location = [-1.5, 1.5, 1.5]; l.diffuse = { r: 255, g: 200, b: 150, a: 0 }; l.intensity = 0.2; }, "Bulb");
  light(rh.LightStyle.WorldSpot, (l) => { l.location = [1.5, -1, 4]; l.direction = [0, 0, -1]; l.spotAngleRadians = Math.PI / 6; l.hotSpot = 0.5; l.intensity = 1; l.diffuse = { r: 120, g: 180, b: 255, a: 0 }; }, "Spot");
  light(rh.LightStyle.WorldDirectional, (l) => { l.direction = [-1, -1, -2]; l.intensity = 0.1; }, "Sun");
  light(rh.LightStyle.WorldRectangular, (l) => { l.location = [-2.5, -2.5, 2]; l.length = [2, 0, 0]; l.width = [0, 1, 0]; l.direction = [0, 0, -1]; l.intensity = 0.5; }, "Panel");
  const floor = new rh.Mesh();
  const N = 24;
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) floor.vertices().add(-3 + 6 * i / N, -3 + 6 * j / N, 0);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) floor.faces().addQuadFace(j * (N + 1) + i, j * (N + 1) + i + 1, (j + 1) * (N + 1) + i + 1, (j + 1) * (N + 1) + i);
  floor.normals().computeNormals();
  const fa = new rh.ObjectAttributes(); fa.name = "Floor"; lit.objects().add(floor, fa);
  const litOpts = new rh.File3dmWriteOptions(); litOpts.version = 8;
  writeFileSync(`${out}lights-v8.3dm`, Buffer.from(lit.toByteArrayOptions(litOpts)));

  // A 2 x 2 m tile whose material references the relative file "checker.png" (fetched next to the archive).
  const tex = new rh.File3dm();
  tex.settings().modelUnitSystem = rh.UnitSystem.Meters;
  const checkerMaterial = new rh.Material(); checkerMaterial.name = "RelativeChecker";
  const checkerTexture = new rh.Texture(); checkerTexture.fileName = "checker.png"; checkerMaterial.setBitmapTexture(checkerTexture);
  const mi = tex.materials().add(checkerMaterial);
  const tile = new rh.Mesh();
  for (const p of [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]) tile.vertices().add(...p);
  tile.faces().addQuadFace(0, 1, 2, 3);
  for (const q of [[0, 0], [1, 0], [1, 1], [0, 1]]) tile.textureCoordinates().add(...q);
  tile.normals().computeNormals();
  const ta = new rh.ObjectAttributes(); ta.name = "Tile"; ta.materialIndex = mi; ta.materialSource = rh.ObjectMaterialSource.MaterialFromObject;
  tex.objects().add(tile, ta);
  const texOpts = new rh.File3dmWriteOptions(); texOpts.version = 8;
  writeFileSync(`${out}relative-texture-v8.3dm`, Buffer.from(tex.toByteArrayOptions(texOpts)));
}
