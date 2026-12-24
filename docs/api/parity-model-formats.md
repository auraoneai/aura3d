# Model formats and exporters

This page covers loading model files other than glTF, and writing a scene to a file.
The examples use the current public names of `@aura3d/engine` and `@aura3d/assets`.

Rendered results quoted here come from software WebGL2 (SwiftShader). They are not
evidence for a real GPU, a phone, or WebGPU.

## Loading a model in any built-in format

`model(assets.x)` and `loadRenderableAsset(url)` load every format Aura3D parses itself.
No registration is needed.

```ts
import { createAuraApp, defineModelAssets, lights, model, scene } from "@aura3d/engine";

const assets = defineModelAssets({
  bracket: { url: "/models/bracket.stl", sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" },
  robot: { url: "/models/robot.fbx", sha256: "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae" }
});

createAuraApp("#app", {
  scene: scene().add(model(assets.refs.bracket)).add(model(assets.refs.robot)).add(lights.studio())
});
```

The format comes from the file extension. For a URL without one, name it:

```ts
import { defineModelAssets } from "@aura3d/engine";

const assets = defineModelAssets({
  scan: { url: "/signed/9f3a", format: "ply", sha256: "fcde2b2edba56bf408601fb721fe9b5c338d10ee429ea04fae5511b68fbf8fb9" }
});
```

### Built-in formats

| Format | Extensions | Adapter id | Notes |
|---|---|---|---|
| glTF 2.0 | `.gltf`, `.glb` | `gltf` | Always loaded with the engine |
| Wavefront OBJ | `.obj` | `obj` | Reads `mtllib` libraries; objects and groups become separate meshes |
| Autodesk FBX | `.fbx` | `fbx` | ASCII and binary 7000 to 7999; meshes, UVs, vertex colours, materials, skins, animation |
| USD | `.usd`, `.usda`, `.usdz` | `usd` | Text layers and stored-ZIP packages. Binary crate layers are rejected |
| COLLADA | `.dae` | `collada` | Versions 1.4.1 and 1.5.0 |
| 3MF | `.3mf` | `model3mf` | Core specification |
| AMF | `.amf` | `amf` | |
| 3D Studio | `.3ds` | `legacy3ds` | |
| VRML 97 | `.wrl`, `.vrml` | `vrml` | |
| LDraw | `.ldr`, `.mpd`, `.dat` | `ldraw` | |
| KMZ | `.kmz` | `kmz` | |
| Stanford PLY | `.ply` | `ply` | ASCII and both binary byte orders |
| STL | `.stl` | `stl` | ASCII and binary |
| MagicaVoxel | `.vox` | `vox` | One static frame |
| Point Cloud Data | `.pcd` | `pcd` | ASCII, binary and LZF compressed |
| Protein Data Bank | `.pdb` | `pdb` | |
| VTK legacy | `.vtk` | `vtk` | Polygonal data |
| XYZ points | `.xyz` | `xyz` | |
| G-code | `.gcode`, `.gco`, `.nc` | `gcode` | Toolpath as lines |
| Quake II MD2 | `.md2` | `md2` | |
| SVG | `.svg` | `svg` | Shapes and paths on the z = 0 plane |

Rhino 3DM is not in this list. Aura3D ships no 3DM decoder, so it still needs
`createNativeFormatRegistry({ codecs: { rhino } })` from `@aura3d/assets/importers`.

`BUILTIN_MODEL_FORMATS` holds the same table as data:

```ts
import { BUILTIN_MODEL_FORMATS, findBuiltinModelFormat, isBuiltinModelFormat } from "@aura3d/assets";

const accept = BUILTIN_MODEL_FORMATS.flatMap((entry) => entry.extensions.map((extension) => `.${extension}`)).join(",");
findBuiltinModelFormat("chair.STL")?.id; // "stl"
isBuiltinModelFormat("3dm"); // false
```

Node tools can call `createAssetImportPreflightReport(url, options)` from
`@aura3d/assets` to identify the route the application would select without
loading a parser. Pass the application's `formatRegistry`, `format`, or
`formatMetadata` when loading uses those options. Use `selectedAdapter` for
the registry's adapter id, `parserId` for the loader type, and
`adapterRegistered` to check for a render-resource builder. The older `format`
field retains its original set of suffix classifications.

If caller-supplied `headerBytes` contain a glTF document or GLB JSON chunk
within 64 KiB, preflight reports declared Draco, Meshopt and Basis decoder
requirements and unrecognized extensions. A USD crate signature points to
USDA conversion. Check `headerCheck`, `projectedLosses` and `suggestedAction`
before importing. The report does no I/O. File and rendering validation run
through the normal loading path.

### What an application downloads

Each format's parser is a separate module. It is imported by the first file of that
format, so an application that loads only glTF fetches no parser.

Measured with a Vite 7 production build of a one-cube application
(`createAuraApp` with `primitives.box()`):

| | Entry chunk | Entry chunk, gzip |
|---|---|---|
| Before | 5,853,498 bytes | 1,676,335 bytes |
| After | 5,858,290 bytes | 1,678,169 bytes |

The 1,834 gzip bytes are the format table and the hook in the model loader. All 11
parser modules are separate chunks.

A browser test loads a GLB, an OBJ, an STL and an FBX in turn and records the parser
modules the page requests: none for the GLB, then exactly one for each of the others
(`tests/browser/builtin-model-formats.spec.ts`).

**Known cost under esbuild.** With esbuild's code splitting, the OBJ, PLY/STL and 3MF
parsers (65.6 KB before compression) join the first download. The `@aura3d/assets`
browser entry already re-exports `OBJLoader`, `PLYLoader`, `STLLoader` and
`Model3MFLoader`, and esbuild places a module that is reachable both statically and
dynamically in a chunk the entry imports. Rollup does not. The other eight parser
modules are loaded on first use under both bundlers.

### Limiting the formats an application accepts

Pass a registry. An explicit registry is authoritative: a format that is not in it is
rejected, as before.

```ts
import { createAuraApp, scene } from "@aura3d/engine";
import { createBuiltinFormatRegistry } from "@aura3d/engine/assets";

// Accept only STL and OBJ, each capped at 8 MiB.
const formatRegistry = createBuiltinFormatRegistry({ formats: ["stl", "obj"], limits: { maxFileBytes: 8 * 1024 * 1024 } });
createAuraApp("#app", { scene: scene(), formatRegistry });
```

`limits.maxFileBytes` applies to every format. `maxExpandedBytes`, `maxPixels`,
`maxDecodedBytes` and `maxElements` are passed to the parsers that have a matching
limit; OBJ has only the file limit and its own fixed vertex ceiling.

`createDefaultFormatRegistry()` still returns a registry with glTF only.

### Loading without the scene API

```ts
import { loadRenderableAsset, type GLTFAsset } from "@aura3d/assets";

const loaded = await loadRenderableAsset("/models/part.obj");
loaded.selectedFormat; // "obj"
const asset = loaded.format!.asset as GLTFAsset;
asset.meshes.length;
await loaded.dispose?.();
```

## Format notes

### OBJ and MTL

`OBJLoader` reads the libraries an OBJ names with `mtllib`. Each `o` object and `g`
group becomes its own mesh named `object/group`, bound to its `usemtl` material.
Negative indices count back from the last vertex declared so far.

To read a material library on its own, in the browser or in Node:

```ts
import { LoadContext } from "@aura3d/assets";
import { MTLLoader, parseMTL } from "@aura3d/assets/importers";

const library = await new MTLLoader().load({ url: "/models/car.mtl" }, new LoadContext());
const paint = library.get("paint");
paint?.baseColor; // Kd with d as alpha, for example [0.8, 0.1, 0.1, 1]
paint?.roughness; // from Ns: sqrt(2 / (Ns + 2))
library.textures; // resolved map_Kd, map_Ke and norm URLs; the loader does not fetch them

const inline = parseMTL("newmtl glass\nKd 0.2 0.4 0.6\nTr 0.75\n");
inline.get("glass")?.alphaMode; // "BLEND"
```

Mapped statements: `newmtl`, `Kd`, `d`, `Tr`, `Ns`, `Ke`, `map_Kd`, `map_Ke`, `norm`,
and the texture options `-o`, `-s` and `-clamp`. Other statements, including `Ks`,
`illum` and `map_Bump`, are listed in each material's `unsupported` array.

### FBX

Read, from ASCII and binary files of version 7000 to 7999:

- polygon meshes of any face size, NURBS surfaces, patches and lines, with normals, colour sets and up to eight UV sets per
  material;
- skinning, blend shapes with in-between shapes, animation stacks and animated pivots;
- aim, parent, position, rotation and scale constraints, single-chain IK and HumanIK characters, baked into the animation;
- cameras and lights (lights need `model(asset, { embeddedLights: true })`);
- every texture slot, layered textures and vector displacement, from embedded or external PNG, JPEG, TGA, TIFF, BMP and PSD
  files;
- Phong reflection maps, added over the PBR shading. A reflection colour with no map reflects the scene's environment.

Reported as diagnostics: custom plug-in constraints (the file holds no solver for them), a HumanIK character with no source
rig, and UV layers beyond eight on one material.

Two import fixes in 6.5 can change models you imported before: rotations on more than one axis are now combined in the right
order, and the default axis conversion no longer mirrors the scene. Re-run `assets convert` or re-check any FBX you had
corrected by hand.

Two models with the same name keep their own geometry; the second mesh is named
`Name_1`.

### USD

`USDLoader` reads USDA text, USDC binary crates and USDZ packages. A USDZ written by `exportUSDZ` reads
back with every mesh in place.

## Exporting

Every exporter takes an `AuraExportScene`. There are two ways to build one.

### From a draw list

`sceneFromRenderItems` accepts render items: the draw list of any scene, whether it was
built from primitives, custom geometry or loaded models.

```ts
import { Geometry, PBRMaterial, type RenderItem } from "@aura3d/rendering";
import { exportGLTF, exportOBJ, exportPLY, exportSTL, exportUSDZ, sceneFromRenderItems } from "@aura3d/assets/exporters";

const items: RenderItem[] = [
  { geometry: Geometry.box(), material: new PBRMaterial({ name: "red", baseColor: [0.8, 0.1, 0.1, 1] }), label: "crate" }
];

const glb = exportGLTF(sceneFromRenderItems(items), { binary: true }); // model/gltf-binary
const gltf = exportGLTF(sceneFromRenderItems(items), { binary: false }); // model/gltf+json

// OBJ, STL, PLY and USDZ have no instancing: expand instanced items into one node each.
const flat = sceneFromRenderItems(items, { instances: "expand" });
const obj = exportOBJ(flat); // obj.dependencies holds the .mtl library
const stl = exportSTL(flat, { binary: true });
const ply = exportPLY(flat, { format: "binary_little_endian" });
const usdz = exportUSDZ(flat);

for (const warning of glb.warnings) console.warn(warning.code, warning.message);
```

Each item becomes one node carrying its world matrix. Items that share a geometry and
material share one mesh. Geometry is copied, so the result stays valid after the scene
is disposed.

Options:

| Option | Effect |
|---|---|
| `instances: "keep"` (default) | An instanced item is one node with per-instance transforms. glTF stores them as `EXT_mesh_gpu_instancing` |
| `instances: "expand"` | One node per instance. Use for OBJ, STL, PLY and USDZ |
| `filter(item, index)` | Return `false` to skip an item, for example a helper |
| `name(item, index)` | Node name. Defaults to the item's `label` |
| `metersPerUnit` | Defaults to 1 |

What a draw list cannot carry is reported in `sourceWarnings` and repeated in each
exporter's `warnings`:

| Code | Meaning |
|---|---|
| `MATERIAL_TEXTURES_LOST` | The material samples a texture. A render item holds a GPU texture, not an encoded image, so only scalar factors are written |
| `SKINNING_POSE_LOST` | The item is skinned. The bind-pose geometry is written, without a skeleton |
| `CAMERA_FACING_GEOMETRY_SKIPPED` | Screen-space line geometry has no fixed shape and is skipped |
| `VERTEX_ATTRIBUTE_LOST` | A custom or per-instance vertex attribute has no interchange name |
| `MATERIAL_FACTORS_MISSING` | The material exposes no base colour uniform |

The node hierarchy, cameras, lights and animation clips are not part of a draw list.

### From a loaded model

`sceneFromGLTFAsset` keeps what a draw list cannot: textures as encoded images, the
node hierarchy, skins, morph targets, cameras, lights and animations.

```ts
import { GLTFLoader, LoadContext } from "@aura3d/assets";
import { exportGLTF, sceneFromGLTFAsset } from "@aura3d/assets/exporters";

const loader = new GLTFLoader();
const asset = await loader.load({ url: "/models/robot.glb" }, new LoadContext());
const glb = exportGLTF(sceneFromGLTFAsset(asset), { binary: true });
loader.dispose(asset);
```

### What each exporter writes

| Exporter | Output | Geometry | Materials | Other |
|---|---|---|---|---|
| `exportGLTF` | `.glb` or `.gltf` | Triangles, lines, points | Core PBR and material extensions, textures | Hierarchy, cameras, punctual lights, skins, morph targets, animation, instancing |
| `exportOBJ` | `.obj` and `.mtl` | Triangles, lines, points, vertex colours | MTL `Kd`, `d`, `Ke`, `map_Kd`, `map_Ke`, `norm` | Hierarchy is baked into world space |
| `exportSTL` | ASCII or binary `.stl` | Triangles | None | Hierarchy is baked |
| `exportPLY` | ASCII or binary `.ply`, either byte order | Triangles, lines, points with normals, UVs and colours | None | Hierarchy is baked |
| `exportUSDZ` | `.usdz` | Triangles, lines, points | UsdPreviewSurface with textures | Hierarchy, cameras, lights, skins, blend shapes |
| `exportDRACO` | Draco buffer | Triangles, points | None | Needs an encoder supplied by the caller |

The exporters are tested by writing a scene and reading the file back with the matching
loader (`tests/unit/assets/render-item-export.test.ts`). USDZ output has not been opened
in Apple Quick Look.
