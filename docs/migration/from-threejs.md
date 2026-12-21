# Porting three.js code to Aura3D

This guide moves a three.js (or React Three Fiber) project onto `@aura3d/engine`. Aura3D is a standalone engine with its own renderer (`@aura3d/rendering`) and no `three` dependency, so a port rewrites the scene against the Aura3D API; there is no compatibility package to install. Two CLI tools do the mechanical part: the `aura3d migrate three` codemod rewrites source, and `aura3d import-three` converts a procedural three.js factory into a typed GLB asset.

The capability-by-capability comparison against three.js 0.187.0 (r187) is the [parity matrix](../comparisons/threejs-r187-parity/README.md): 717 of the 751 applicable capabilities equivalent, 34 weaker, 0 missing, and 47 of the 798 rows not applicable (counted from `matrix.csv`).

## What you get with Aura3D

- **Typed, hashed, licensed assets.** `model(assets.robot)` is a generated typed key; each model records source, licence, author and sha256, and in production an unverified model does not draw.
- **Looks.** `looks.preset(id)` supplies HDRI lighting, a shadow-casting key light, grade and post effects in one call. A lit, framed, orbitable product is 10 lines ([evidence](../../evidence/vs-threejs/tagline-check/README.md)).
- **A game kit.** `@aura3d/engine/game`: HUD, touch, audio cues, a fixed-step loop, seeded replay, a safety net and smooth motion on 120 and 144 Hz displays.
- **Agent docs.** `llms.txt`, agent skills and compiled recipes are written into every new project.
- **AI generation.** `aura3d assets generate` makes optionally rigged GLBs and admits them as typed assets; `aura3d animation generate` and `aura3d animation import` add text-to-motion and retargeted BVH/FBX clips.
- **WebGPU and WebGL2 from the same code.** `renderer: { backend: "auto" }` picks WebGPU and falls back to WebGL2 on the same canvas.
- **Deploy checks.** `aura3d check-deploy` fails the build on a missing hashed asset, unreferenced files and asset-validation errors; `--release` adds licence and quality gates.

See [why teams port](../aura3d-vs-threejs.md) for the evidence behind the list above.

## 1. The fast path (about 10 minutes for a small scene)

1. Inventory: list every `three`, `three/examples/jsm/*` and `three/addons/*` import, plus every `WebGLRenderer`, render loop, loader and `EffectComposer` use. That list is the scope.
2. Scaffold the closest migration template, for example `npx create-aura3d@latest my-port --template custom-scene`. Pick by what the source looks like:

   | Source code looks like | Template |
   | --- | --- |
   | Hand-rolled starter: renderer, ground, lit primitives | `custom-scene` |
   | Product on a studio stage | `premium-product-viewer` |
   | Room or interior built from boxes | `architecture-interior` |
   | Single asset on an inspection stage | `asset-inspector` |
   | Character on a pedestal | `character-viewer` |
   | Material swatch row | `material-authoring` |
   | Bloom or emissive post pass | `postprocess-scene` |
   | Many repeated meshes | `large-scene` |

   The retired `three-compat-*` template names still resolve to these as aliases; use the current names. Templates import only `@aura3d/engine`.
3. Run the codemod as a report: `npx @aura3d/cli@latest migrate three "src/**/*.ts"`. It prints one row per construct (verdict plus note) and a summary on stderr. Add `--write` on a clean working copy to save the rewrite in place (see section 4 for what is left to finish).
4. Finish the scene by hand using the mapping in section 3. `createAuraApp` owns the renderer, camera aspect, resize, loop and disposal: delete that code, do not port it.
5. Admit every GLB the old code loaded by URL as a typed asset (`aura3d assets add`, then `model(assets.x)`); raw string model URLs fail the public-example boundary test and the deploy check. Convert FBX, OBJ, USD, PLY, STL, 3MF, VOX or DAE once with `aura3d assets convert <file> --out out.glb`.
6. A procedural three.js factory (a module that builds a `THREE.Object3D` from code) can become a typed GLB asset directly: `aura3d import-three factory.mjs --name lighthouse`.
7. Build, then run `aura3d check-deploy --dist dist --source`. A `three` import anywhere in the shipped tree fails it.
8. Record every approximation in a short migration note (what three.js did, what Aura3D does, the delta).

## 2. How to run the codemod

```sh
npx @aura3d/cli@latest migrate three "<glob>" [--write] [--report]
```

- The glob is the first argument; `.ts`, `.tsx`, `.js` and `.jsx` files are read, `node_modules` is skipped.
- The command always prints the per-construct report on stdout and a one-line summary on stderr (`files, changed, approximate, unmapped`). `--report` is accepted and is the default behaviour.
- `--write` replaces each changed file with the rewrite.
- The mapping table is `packages/aura3d-cli/src/migrate-three/mappings.ts`: it has 259 rows: 149 exact, 96 approximate, 14 none, 0 pending. Every `exact` row has a fixture that runs the same source against three.js r187 and against Aura3D (`tests/unit/aura3d-cli/migrate-three-fidelity.test.ts`).

## 3. Mapping for the most common APIs

Verdicts come straight from `mappings.ts`. `exact` means the codemod emits a port with verified equivalent behaviour for the supported constructor form; several exact rows target three.js-shaped migration classes on subpaths (`MigrationPerspectiveCamera`, `MigrationGroup` and `MigrationLayers` from `@aura3d/engine/scene`, `importedGeometry` from `@aura3d/engine/geometry-tools`, `MigratedTextureLoader` from `@aura3d/engine/assets`) so imperative code keeps working. `approximate` names the Aura3D equivalent; options, shading, units or framing can differ, so read the note. Some rows emit a `// a3d:` guidance comment rather than a replacement. `none` means no automatic rewrite. For new code written by hand, prefer the declarative builders in the last column.

| three.js | Codemod target | Verdict | Declarative Aura3D for hand-written code |
|---|---|---|---|
| `Scene` | `scene()` | approximate | `scene().add(...)`; children become nodes |
| `PerspectiveCamera` | `MigrationPerspectiveCamera` (`@aura3d/engine/scene`) | exact | `camera.perspective(...)` / `camera.orbit(...)`; aspect derives from the viewport |
| `OrthographicCamera` | `MigrationOrthographicCamera` (`@aura3d/engine/scene`) | exact | `camera.orthographic(...)` |
| `WebGLRenderer` + loop | `createAuraApp(canvas, { scene })` | approximate | App owns loop, resize, context and disposal |
| `Mesh` | `primitives.*` or `model()` node | approximate | Not a standalone object; carry the material across |
| `Group` / `Object3D` | `MigrationGroup` / `MigrationObject3D` (`@aura3d/engine/scene`) | exact | `group(...)` |
| `BoxGeometry`, `SphereGeometry`, `PlaneGeometry`, `CylinderGeometry` (and capsule, torus, torusKnot, lathe, polyhedra) | `importedGeometry.*` (`@aura3d/engine/geometry-tools`) | exact | `primitives.box`, `primitives.sphere`, ... (unit-sized; three's plane faces +Z, Aura's primitive plane lies in XZ) |
| `BufferGeometry` / attributes | `geometry.dynamic(spec)` | approximate | Typed-array attributes and indices |
| `Line2` / `LineSegments2` | `lines.fat` / `lines.segments` | exact | Rename `linewidth` to `width` |
| `MeshStandardMaterial` / `MeshPhysicalMaterial` | `material.pbr` / `material.physical` | exact | |
| `MeshBasicMaterial`, `MeshLambertMaterial`, `MeshPhongMaterial` | `material.basic`, `material.lambert`, `material.phong` | exact | |
| `MeshToonMaterial` | `material.toon` | exact | Distinct from the screen pass `effects.toon` |
| `MeshMatcapMaterial`, `MeshDepthMaterial`, `MeshDistanceMaterial`, `ShadowMaterial` | `material.matcap`, `material.depth`, `material.distance`, `material.shadow` | approximate | See "Specialized materials" below |
| `ShaderMaterial` / `RawShaderMaterial` | `material.custom({ glsl, uniforms })` | approximate | Uniforms auto-declared |
| `DirectionalLight`, `PointLight`, `SpotLight`, `AmbientLight`, `HemisphereLight` | `lights.directional`, `lights.point`, `lights.spot`, `lights.ambient`, `lights.hemisphere` | exact | `lights.studio()` or a `looks.preset` for a full rig |
| `GLTFLoader.load` | `model(assets.x, { targetHeight })` | approximate | Needs a typed asset with sha256; raw URLs are rejected |
| `HDRLoader` / `RGBELoader` and `PMREMGenerator` | `environments.hdri({ texture })` or `environments.hdri({ url })` | approximate | Use `await texture.load(url)` for standalone texture sampling |
| `TextureLoader.load` | `MigratedTextureLoader.load` (`@aura3d/engine/assets`) | exact | Typed texture asset |
| `OrbitControls` | `OrbitControls` (`@aura3d/engine/controls`) | exact | `camera.orbit(...)` / `interactions.orbit({ target })` (`target` is a node name) |
| `EffectComposer` | `effects.*` scene nodes | approximate | No composer object; passes become nodes |
| `UnrealBloomPass` | `effects.bloom({ intensity, threshold, radius })` | approximate | See "Porting UnrealBloomPass settings" |
| `SMAAPass` | `effects.antiAlias({ mode: "smaa" })` | approximate | |
| `OutputPass` | `createAuraApp({ output })` | approximate | Output stage is built in |
| `ShaderPass` | `effects.shaderPass({ glsl })` | exact | |
| `SSAOPass` / `GTAOPass` | `effects.ambientOcclusion` | approximate | Depth and quality differ |
| `Fog` / `FogExp2` | `effects.fog({ mode: "linear", ... })` / `effects.fog({ mode: "exp2", ... })` | exact | Set `fog: false` on materials that opt out |
| `InstancedMesh` | `instances.mesh` | exact | `instances.box` and other shapes |
| `SkinnedMesh`, `Bone`, `Skeleton` | `model(assets.x)` + `AnimationController` | approximate | Skeleton rides inside the GLB |
| `AnimationMixer` | `AnimationMixer` (`@aura3d/engine/animation`) | exact | `AnimationController` plays clips by name with crossfades |
| `LOD` | `groups.lod` | approximate | |
| `Points` / `Sprite` / `Line` | `points` / `sprites.sprite` / `lines.line` | exact | |
| `Vector2`, `Vector3`, `Vector4`, `Matrix3`, `Matrix4`, `Quaternion`, `Euler`, `Box3`, `Sphere`, `Plane`, `Ray`, `Frustum`, `Triangle`, `Color` | same names, from `@aura3d/math/three` | exact | Mutable and three.js-shaped; at option sites use tuples and `"#rrggbb"` strings |
| `Clock` | `Clock` from `@aura3d/engine` | exact | For game loops prefer `createFixedStepLoop` |
| `MathUtils` | `MathUtils` from `@aura3d/engine/math` | exact | |
| `Raycaster` | `raycast` | approximate | |
| `Layers` | `MigrationLayers` (`@aura3d/engine/scene`) | exact | Node specs take `layers` bitmasks |
| `FBXLoader`, `STLLoader`, `PLYLoader`, `ColladaLoader`, `USDZLoader`, `ThreeMFLoader`, `VOXLoader` | `model(assets.x)` after `aura3d assets convert` | approximate | `MMDLoader`, `TDSLoader`, `AMFLoader` and `IFCLoader` stay `none` |
| `FontLoader` | `TypefaceLoader` / `parseTypeface` (`@aura3d/engine/geometry-tools`) | approximate | |
| `GPUComputationRenderer` | — | none | Port each ping-pong variable to `compute.pipeline` storage buffers or textures (WebGPU) |

`GlitchPass`, `HalftonePass`, `DotScreenPass`, `AfterimagePass`, `MaskPass` and `ClearMaskPass` map to `effects.glitch`, `effects.halftone`, `effects.dotScreen`, `effects.afterimage`, `effects.mask` and `effects.clearMask`. `TexturePass`, `SavePass` and `CopyPass` become `effects.shaderPass` (`textures`, `saveAs`). `HemisphereLightHelper` and `PlaneHelper` map to `helpers.hemisphereLight` and `helpers.plane`. The exporters stay `none`. React Three Fiber components are covered by the same command (`R3fMigration.ts`).

### Off-center orthographic cameras

For a manual port with explicit bounds, import `OrthographicCamera` from `@aura3d/engine/renderer` and pass
`left`, `right`, `bottom`, `top` and `zoom` as constructor options. Zoom preserves the midpoint of the authored
bounds. A `viewOffset` crops the zoomed window. A camera with horizontal bounds 2 to 6 and zoom 2 displays
3 to 5 before cropping. For a native scene that used zoom to move the center, adjust the authored bounds
to the intended center and keep their width and height.

For a manual port of a Three.js r187 `PerspectiveCamera` with lens shift, use
`PerspectiveCamera` from the same subpath with `filmOffsetMode: "film"`. Carry across the
film gauge and offset in millimetres and convert an explicit vertical FOV to radians.
The native default is `filmOffsetMode: "frustum"`, where the shift scales with the visible width.

### Specialized materials: manual alternatives

The approximate specialized-material mappings emit an `// a3d:` comment and an approximate report row; they **leave the original constructor itself in place** rather than translating its arguments (`MeshToonMaterial` is now an exact row for its untextured form). Independently recognized constructs nested in those arguments may still be rewritten. The scanner recognizes `new THREE.MeshToonMaterial(...)` and `new MeshToonMaterial(...)`, for example, but does not resolve renamed imports such as `MeshToonMaterial as Toon`. The three import may also be replaced, so inventory aliases and finish the port by hand. The alternatives below are not three.js materials, and the source-level tests do not establish pixel equivalence.

| three.js | Manual Aura3D alternative | Boundary |
|---|---|---|
| `MeshMatcapMaterial` | `material.matcap({ map, color?, opacity?, transparent?, side? })` | `map` is required and must be an Aura texture handle or typed texture asset. Port three's `matcap` texture, not its separate base-colour `map`. A primitive needs normals; the shader samples view-normal xy and does not use scene lights. No direct normal/bump-map port. |
| `MeshDepthMaterial` | `material.depth({ near?, far?, side? })` | Opaque, linear camera-view-distance grayscale (near white, far black); the range is independent of the camera's clip planes. Standard-depth rigid triangle primitives have WebGL2 and WebGPU forward paths. It rejects GLB/model, batched and non-mesh targets, scene overrides, clipping, deformation and instance colours; it is not a packed shadow-depth pass. WebGPU device and pixel acceptance remain unverified. |
| `MeshDistanceMaterial` | `material.distance({ referencePosition?, near?, far?, side? })` | A primitive's world-space radial-distance grayscale, near black and far white. `referencePosition` is a snapshotted `[x, y, z]` tuple (default `[0, 0, 0]`), not a live light binding; defaults are near `0`, far `100`. This is not the packed point-light shadow-depth pass. |
| `ShadowMaterial` | `material.shadow({ color?, opacity?, side?, light? })` | Transparent receiver with depth writes off; use a primitive with normals, a matching shadow-casting light and a shadow packet. `light` selects one `directional` (default), `point` or `spot` packet, not a light ID or a combination of all lights. Point/spot variants need standalone `pointLight`/`spotLight` packets; the PRD-02 `localShadows` atlas does not supply those packets, so a root route cannot be assumed to supply them. Without the selected packet the receiver is transparent. |
| `MeshToonMaterial` | `material.toon({ color?, steps?, ramp?, shadowColor?, rim? })` | A surface material, distinct from the screen pass `effects.toon`. `steps` is 1–8 (default 3); `ramp` is a typed texture asset, not an automatic `gradientMap` conversion. The GLSL shader bands summed direct-light luminance and adds hemisphere fill; rect-area lights are skipped and only directional sun shadow is sampled. No WGSL/WebGPU program. |

Matcap, distance and shadow provide paired GLSL/WGSL sources, but that alone does not establish a root WebGPU route or pixels; depth has a source-tested WebGPU forward path. For all four custom-shader alternatives (matcap, distance, shadow and toon), a model material is a whole-model replacement rather than a glTF PBR slot override; skinned models are rejected and PBR `materialOverrides` cannot be combined with it. Do not assume arbitrary GLB features or three.js options survive. Depth is more restrictive and rejects model materials outright. Verify the particular target, lighting and backend when completing the port.

### Porting UnrealBloomPass settings

Matching halo energy gives a starting point for `effects.bloom` (derived from the two formulas, not measured on frames; `benchmarks/quality-rebuild/aura3d/scenes/prd03/bloomMapping.ts`):

- `intensity = 9 x strength`, capped at 4. three.js r185 adds `strength x 9 x E` of halo across its five mips for a uniform input E; Aura3D adds `intensity x E`. Strengths above about 0.44 saturate the cap.
- Keep the same `threshold`, with `knee = 0.01 / threshold` to approximate three.js's 1%-wide smoothstep.
- Start with `scatter = radius`. The halo shapes differ, so compare frames.

Aura3D's threshold is linear HDR ([postprocess.md](../rendering/postprocess.md#bloom-options-and-units)), so a three.js threshold below 1 reports `BLOOM_THRESHOLD_BELOW_HDR_WHITE`.

## 4. What you finish by hand

Treat the codemod output as an annotated worklist that drives the rewrite. `approximate` and `none` rows leave `// a3d:` markers, renderer configuration such as `renderer.shadowMap.*` and `renderer.toneMapping` assignments stays in place for you to move into `createAuraApp` options or a look, and imperative scene code needs restructuring before it reads as an Aura3D scene.

Finish these by hand:
- translate imperative mutation (`mesh.position.set`, `scene.add(...)` in loops) into declarative nodes;
- port custom render-target pipelines, multi-pass `EffectComposer` chains, or GLSL that assumes three's built-in uniforms and chunks;
- turn URL string loads into typed, hashed assets (`aura3d assets add` does it per file);
- match exposure: Aura3D renders identical nominal light intensities brighter than three.js in the benchmark.

## 5. Before and after (measured)

Same scene, both versions in `tools/bench-vs-threejs/pbr-viewer/`: a PBR model on a ground plane with HDRI, a shadowed sun, bloom and orbit control.

| | three.js | Aura3D |
|---|---|---|
| Scene source, non-blank lines | 49 | 24 |
| Import modules | 8 | 1 |
| Extra build files | none | `assets.generated.ts` (sha256 of the model), `vite.config.ts` |

Aura3D version (the scene itself, trimmed to the node list):

```ts
const assets = defineModelAssets({ truck: { url: "/model.glb", sha256: SHA256.truck } }, { license: "CC-BY 4.0, Cesium" });
const app = createAuraApp(canvas, {
  output: { toneMapping: "aces" },
  scene: scene()
    .background("#1a1d24")
    .camera(camera.orbit({ fov: 40, near: 0.1, far: 100, position: [4.5, 2.2, 5.5], target: [0, 0.8, 0] }))
    .add(environments.hdri({ name: "env", intensity: 1, background: false, texture: hdrAsset }))
    .add(lights.directional({ color: "#fff4e0", intensity: 2.5, position: [5, 8, 4], shadow: true }))
    .add(primitives.plane({ name: "ground", size: [30, 1, 30], material: material.pbr({ color: "#2b2f38", roughness: 0.9 }) }))
    .add(model(assets.refs.truck, { name: "truck", targetHeight: 2, castShadow: true }))
    .add(effects.bloom({ intensity: 0.35, threshold: 0.85, radius: 0.6 }))
    .add(interactions.orbit({ target: "truck" }))
});
```

Source: `evidence/vs-threejs/RESULTS.md`, Aura3D benchmark, five scenes, one author for both sides. Aura3D renders the same nominal light values brighter (mean luma 89.3 against 55.0 at frame 25), so match exposure when you port. Quote the line counts with "Aura3D benchmark, five scenes".

## 6. Quality standard

Every port renders through the engine. When the source depends on custom render targets, `EffectComposer` chains or `ShaderMaterial` passes with no engine equivalent, rebuild them with `effects.*`, `material.custom` or `effects.shaderPass` and report the change, rather than faking it with CSS, DOM overlays or CPU pixel passes. Convert non-glTF formats with `assets convert` and admit every GLB as a typed asset. Describe the finished port by the APIs it uses and the tests that cover them.

## 7. Related

- Skill (agents): `packages/aura3d-cli/skills/aura3d-threejs-migration/SKILL.md`
- Codemod source: `packages/aura3d-cli/src/migrate-three/` (`mappings.ts`, `emit.ts`, `report.ts`)
- Procedural factories to typed GLBs: `aura3d import-three` ([CLI reference](../api/cli-reference.md))
- Agent-facing idiom table: [threejs-to-aura3d.md](../agents/threejs-to-aura3d.md)
- Claims boundary: `docs/agents/claims-and-boundaries.md`
