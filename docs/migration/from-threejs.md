# Porting three.js code to Aura3D

Version: 5.6.0

The capability-by-capability comparison against three.js 0.187.0 (r187) is the [parity matrix](../comparisons/threejs-r187-parity/README.md): 301 of 798 capabilities equivalent, 364 weaker, 86 missing, 47 not applicable, all measured on software rendering.

Three.js is a rendering library; Aura3D is the complete engine around the renderer. Porting moves a project from hand-wired renderer code to a typed scene with assets, looks, effects, physics, a game kit and deploy checks built in. The [r187 migration evaluation](./r187-migration-evaluation.md) records table and corpus counts separately. The historical benchmark notes below were recorded on 2026-10-24.

## What you get with Aura3D

- **Typed, hashed, licensed assets.** `model(assets.robot)` is a generated typed key; each model records source, licence, author and sha256, and in production an unverified model does not draw.
- **Looks.** `looks.preset(id)` supplies HDRI lighting, a shadow-casting key light, grade and post effects in one call. A lit, framed, orbitable product is 10 lines ([evidence](../../evidence/vs-threejs/tagline-check/README.md)).
- **A game kit.** HUD, touch, audio cues, a fixed-step loop, seeded replay, a safety net and smooth motion on 120 and 144 Hz displays.
- **Agent docs.** `llms.txt`, 14 skills and compiled recipes are written into every new project.
- **AI generation.** `aura3d assets generate` makes lifelike, optionally rigged GLBs on fal.ai and admits them as typed assets; `animation generate` and `animation import` give your characters text-to-motion and retargeted BVH/FBX clips.
- **WebGPU and WebGL2 from the same code.** `renderer: { backend: "auto" }` picks WebGPU and falls back to WebGL2 on the same canvas.
- **Deploy checks.** `aura3d check-deploy` fails the build on a missing hashed asset, unreferenced files and asset-validation errors; `--release` adds licence and quality gates.

Aura3D is a standalone engine with its own renderer (`@aura3d/rendering`) and no `three` dependency. A port rewrites the scene against `@aura3d/engine`, and the result is usually much shorter (section 5). The `aura3d migrate three` codemod does the inventory: it reports what maps, what is approximate and what you write by hand. Import everything from `@aura3d/engine`; there is no `@aura3d/three-compat` shim to import.

See [why teams port](../aura3d-vs-threejs.md) for the evidence behind the list above.

## 1. The fast path (about 10 minutes for a small scene)

1. Inventory: list every `three`, `three/examples/jsm/*` and `three/addons/*` import, plus every `WebGLRenderer`, render loop, loader and `EffectComposer` use. That list is the scope.
2. Scaffold the closest template: `npx create-aura3d@latest my-port --template custom-scene` (other fits: `premium-product-viewer`, `character-viewer`, `postprocess-scene`, `large-scene`, `mini-game`). Templates import only `@aura3d/engine`.
3. Run the codemod as a report: `npx @aura3d/cli@latest migrate three "src/**/*.ts"`. It prints one row per construct (verdict plus note) and a summary on stderr. Add `--write` only if you want the annotated rewrite saved in place (see section 4: it does not compile as is).
4. Write the scene by hand using the mapping in section 3. `createAuraApp` owns the renderer, camera aspect, resize, loop and disposal: delete that code, do not port it.
5. Admit every GLB the old code loaded by URL as a typed asset (`aura3d assets add`, then `model(assets.x)`); raw string model URLs fail the public-example boundary test and the deploy check.
6. Build, then run `aura3d check-deploy --dist dist --source`. A `three` import anywhere in the shipped tree fails it.
7. Record every approximation in a short migration note (what three.js did, what Aura3D does, the delta).

## 2. How to run the codemod

```sh
npx @aura3d/cli@latest migrate three "<glob>" [--write] [--report]
```

- The glob is the first argument; `.ts`, `.tsx`, `.js` and `.jsx` files are read, `node_modules` is skipped.
- The command always prints the per-construct report on stdout and a one-line summary on stderr (`files, changed, approximate, unmapped`). `--report` is accepted and is the default behaviour.
- `--write` replaces each changed file with the annotated rewrite.
- Factories use aliases when their names collide with local declarations (for example, `scene as a3d_scene`). Renderer and `Mesh` constructors remain annotated manual steps: choose an app mount target and scene, and combine the geometry and material into a primitive or model. Three.js renderer lifecycle calls are preserved with guidance rather than removed or renamed.
- Simple `FontLoader` calls can emit `fetch` and the public `parseTypeface` function. If the source still imports Three.js `TextGeometry`, the codemod preserves the font loader: the old geometry expects Three.js font shapes, not an Aura typeface. Move both to `@aura3d/engine/geometry-tools` and feed the extrusion to `geometry.custom` or `geometry.multiMaterial`.
- Local `const` timers and module-level `let` timers with a single assignment site can use a manually stepped Aura frame loop. Supported sites are parameterless `update()`, stable `getDelta()` and `getElapsed()` reads, and an optional `connect(document)` in the initialization block. For renderer-wide or custom timer lifecycles, port the simulation to `app.onFrame` and use its frame timing data.
- Programmatic use: `migrateThreeToA3D(source)` (import-level rewrite; returns `code`, `rewrittenImports`, `warnings`) and `emitMigratedSource(source)` (construct-level; returns `code`, `rows`).

## 3. Mapping for the 40 most common APIs

Verdicts come straight from `mappings.ts`. `exact` means the target behaves the same. `approximate` names the Aura3D equivalent; options, shading, units or framing can differ, so read the note. Some approximate rows emit guidance rather than a replacement. `none` means the codemod emits no rewrite for that construct.

| # | three.js | Aura3D target | Verdict | What to know |
|---|---|---|---|---|
| 1 | `Scene` | `scene()` | approximate | Children become `.add(...)` or `nodes[]` entries. Simple solid-color assignments become `.background(color, { toneMapped: false })`. |
| 2 | `PerspectiveCamera` | `camera.perspective(...)` / `camera.orbit(...)` | approximate | `fov/near/far` map 1:1; aspect derives from the viewport |
| 3 | `OrthographicCamera` | `camera.orthographic(...)` | approximate | `left/right/top/bottom` collapse to `orthographicSize = (top - bottom) / 2` |
| 4 | `WebGLRenderer` + loop | `createAuraApp(canvas, { scene })` | approximate | App owns loop, resize, context and disposal |
| 5 | `Mesh` | `primitives.*` or `model()` node | approximate | Not a standalone object; carry the material across |
| 6 | `Group` / `Object3D` | `group(...)` | approximate | Children move into the group |
| 7 | `BoxGeometry` | `primitives.box({ size: [w, h, d] })` | approximate | Segment counts live in `params` |
| 8 | `SphereGeometry` | `primitives.sphere` | approximate | Aura spheres are unit diameter: radius maps to `size: r * 2` |
| 9 | `PlaneGeometry` | `primitives.plane` | approximate | Omitted height defaults to 1, independently of width. Three's plane faces +Z; Aura's lies in XZ. For vertex displacement, build the grid with `geometry.dynamic` |
| 10 | `CylinderGeometry` | `primitives.cylinder` | approximate | Unit cylinder; radii and height map through `size` |
| 11 | `BufferGeometry` / attributes | `geometry.dynamic(spec)` | approximate | Typed-array attributes and indices |
| — | `Line2` / `LineSegments2` | `lines.fat` / `lines.segments` | manual | Use an ordered polyline for `Line2` and independent endpoint pairs for `LineSegments2`. Rename `linewidth` to `width` and carry over `worldUnits`, colors and dash settings. |
| 12 | `MeshStandardMaterial` | `material.pbr(...)` | approximate | |
| 13 | `MeshPhysicalMaterial` | `material.physical(...)` | approximate | |
| 14 | `MeshBasicMaterial`, `MeshLambertMaterial`, `MeshPhongMaterial` | `material.basic/lambert/phong(...)` | approximate | Preserves the shading model and supported literal options; port texture sources, live material edits and unsupported options separately |
| 15 | `MeshToonMaterial`, `MeshMatcapMaterial`, `MeshDepthMaterial` | `material.toon`, `material.matcap`, `material.depth` | approximate | Manual alternatives with backend and target limits; see below |
| — | `MeshNormalMaterial` | `material.normal(...)` | approximate | Preserves the view-space preview on triangle primitives and supported render options; migrate normal maps and deformation separately |
| 16 | `ShaderMaterial` / `RawShaderMaterial` | `material.custom({ glsl, uniforms })` | approximate | Uniforms auto-declared; prelude names are documented in examples |
| 17 | `DirectionalLight` | `lights.directional({ shadow: true })` | approximate | Shadow camera extents are derived |
| 18 | `PointLight` / `SpotLight` | `lights.point` / `lights.spot` | approximate | |
| 19 | `AmbientLight` / `HemisphereLight` | `lights.ambient` / `lights.hemisphere` | approximate | Hemisphere preserves both tints and intensity; author its direction through position |
| 20 | `GLTFLoader.load` | `model(assets.x, { targetHeight })` | approximate | Needs a typed asset with sha256; raw URLs are rejected |
| 21 | `HDRLoader` / `RGBELoader` and `PMREMGenerator` | `environments.hdri({ texture })` or `environments.hdri({ url })` | approximate | Add an environment node for lighting. Use `await texture.load(url)` for standalone texture sampling. |
| 22 | `TextureLoader.load` | typed texture asset | approximate | |
| 23 | `OrbitControls` | `camera.orbit(...)` / `interactions.orbit({ target })` | approximate | `target` is a node name, not a point |
| 24 | `EffectComposer` | `effects.*` scene nodes | approximate | No composer object; passes become nodes |
| 25 | `UnrealBloomPass` | `effects.bloom({ intensity, threshold, radius })` | approximate | |
| — | `SMAAPass` | `effects.antiAlias({ mode: "smaa" })` | approximate | Add the emitted node to the scene and compare rendered edges. |
| — | `FXAAPass` | `effects.antiAlias({ mode: "fxaa" })` | approximate | Add the emitted node to the scene instead of the composer and compare rendered edges. |
| 26 | `OutputPass` | `createAuraApp({ output })` | approximate | Output stage is built in |
| 27 | `ShaderPass` | `app.addPostPass` / `effects.shaderPass({ glsl })` | approximate | |
| 28 | `SSAOPass` / `GTAOPass` | `effects.ambientOcclusion` | approximate | Depth and quality differ |
| 29 | `Fog` / `FogExp2` | `effects.fog({ mode: "linear", color, near, far })` / `effects.fog({ mode: "exp2", color, density })` | approximate | A one-time assignment on a recognized scene builder becomes `scene.add(...)`. Fog reads, mutations, and replacement need manual migration. Enable `A3D_QR_VFX_FOG` if disabled, and set `fog: false` on materials that opt out. |
| 30 | `InstancedMesh` | `instances.box` / `instances.mesh` | approximate | Transforms and colours are declarative |
| 31 | `SkinnedMesh`, `Bone`, `Skeleton` | `model(assets.x)` + `AnimationController` | approximate | Skeleton rides inside the GLB |
| 32 | `AnimationMixer` | `AnimationController` | approximate | Play clips by name with a crossfade option |
| 33 | `LOD` | `groups.lod` | approximate | |
| 34 | `Points` / `Sprite` / `Line` | `points` / `sprites` / `lines.*` | approximate | |
| 35 | `Vector2`, `Vector3`, `Vector4`, `Matrix3`, `Matrix4`, `Quaternion`, `Euler`, `Box3`, `Sphere`, `Plane`, `Ray`, `Frustum`, `Triangle` | same names, from `@aura3d/math/three` | exact | Mutable and three.js-shaped (mutate in place, return `this`, target out-parameters, `null` on a miss); checked against three@0.185.1 goldens. At option sites the codemod still emits tuples |
| 36 | `Color` | `Color` from `@aura3d/math/three`, or `"#rrggbb"` strings at option sites | exact | Linear-sRGB working space, as three.js |
| 37 | `Clock` | `Clock` from `@aura3d/engine` | exact | For game loops prefer `createFixedStepLoop` |
| 38 | `MathUtils`, `CatmullRomCurve3`, `Shape`, `Path` | same names, from `@aura3d/engine/math` | exact | |
| 39 | `Raycaster` | `raycast` | approximate | |
| 40 | `FBXLoader`, `STLLoader`, `PLYLoader`, `ColladaLoader` and other non-glTF loaders | none | none | glTF is the interchange format: `aura3d assets convert` brings FBX, OBJ, DAE, USD, PLY, STL, 3MF, VOX and BVH files to GLB |

Also `none`: `GlitchPass`, `HalftonePass`, `MaskPass`, `GPUComputationRenderer` and the exporters. `AfterimagePass` maps approximately to `effects.afterimage({ decay })`; attach the node to the scene and port runtime controls separately. `Layers` is `approximate`: node specs take `layers` bitmasks.

The four-argument `new THREE.DataTexture(bytes, width, height, THREE.RedFormat)` form maps approximately to `texture.data({ data: bytes, width, height, format: "r8", expand: false, colorSpace: "linear" })` with nearest filtering. The native handle retains the byte array; set `handle.needsUpdate = true` after changing it. Port the shader or material that consumes the handle separately.

The single-argument `new THREE.CanvasTexture(canvas)` maps to `texture.canvas({ canvas, colorSpace: "linear" })`, preserving Three.js's default of no sRGB decoding. Set `handle.needsUpdate = true` after repainting, and migrate sampler settings and material assignments separately.

The single-argument `new THREE.VideoTexture(video)` maps to `texture.video({ video, colorSpace: "linear" })`. An immediately following color-space assignment on the same binding is converted to the native string value. Port custom sampler settings separately.

`BoxLineGeometry` nested in `THREE.LineSegments` with a default or hex-color-only `LineBasicMaterial` maps to `geometry.custom(boxLineGeometry(...), ...)` for supported numeric dimensions and segment counts. Literal vertex translations use `geometry.translate`; rework any operations on the resulting scene node separately.

Inline `new EXRLoader().loadAsync("image.exr")` and `new HDRLoader().loadAsync("image.hdr")` (or `RGBELoader`) map to `texture.load`. Callback loads can also migrate when they do not use the immediate return value and read only dimensions from the callback metadata. Loader configuration, progress hooks, and other metadata still require a manual port.

A lil-gui panel with consecutive numeric sliders (literal min/max and optional literal step), boolean properties of constant object literals, or supported string choices maps to `createAuraTuneOverlay` from `@aura3d/engine/devtools`. Numeric slider bounds can be spaced negative literals, and sliders may target separate nested objects even when those objects share the same property name. String choices can come from literal arrays, unused elsewhere `const` arrays of string literals, or `Object.keys` of constant object literals with a matching initial selection. When step is omitted, the increment is one thousandth of the range. Local `const` declarations may precede the first controller. The overlay retains literal labels, writes values to the source object and notifies callbacks. Booleans appear as Off/On switches; layout, snapping, and reset behavior follow Aura. A panel that starts collapsed reopens with the backtick key. Use `.dispose()` when the panel's owning scene is torn down. A single panel assignment to an otherwise unused module binding is supported. An initially open panel can carry a literal constructor width and title as inline width and an accessible tooltip on the public overlay element, or a literal width assignment before the controls. Other constructor options and additional controller types require a manual port.

Slider bounds and step can also be supplied with `.min()`, `.max()`, and `.step()` calls. Bounds can use local or module-level `const` bindings with numeric literal initializers. Literal label-to-value objects with unique string or numeric values and a matching initial selection become switches whose callbacks still receive the original values. Static open folders can be flattened into label paths such as `Shapes / Circle / Radius`; collapsible groups and dynamic folder lifecycle operations have no equivalent in the overlay.

Panels can mount browser-native color inputs and action buttons in the public overlay element, without requiring a slider or choice. Literal six-digit hexadecimal colors retain their string or numeric model type, and action buttons invoke functions on the original model. These DOM controls are not part of the overlay's saved or reset tuning schema.

Nested object literals can supply boolean controls. A parameterless function constructor that only assigns literal values to its own properties can also supply initial control types, including hex colors.

For a single viewport-sized, antialiased WebGL renderer with a simple perspective camera and one basic-material box, the codemod can move scene construction, resize and the animation loop together to `createAuraApp`. Per-frame rotation increments use a runtime node handle; a canvas map assigned by a synchronous setup function becomes a live texture before the app mounts. Apps with additional renderer calls, unsupported material mutations or a custom resize handler still need a manual port.

When this lifecycle rewrite recognizes a Stats.js panel appended to the body and updated once per frame (or bracketing the render call), it drops the Stats.js import and uses `diagnostics: { overlay: true }`. Aura reports its own frame metrics; the old panel selection and manually timed spans are not reproduced.

The same box lifecycle can consume local geometry and material variables. A literal image URL loaded with `TextureLoader.load` and explicitly marked sRGB becomes `texture.load(url, { colorSpace: "srgb" })`. The app mounts after decode rather than showing a placeholder; this rewrite is limited to initializers without subsequent top-level work.

Simple orthographic HDR/EXR image viewers can move together to the native app, including the decoded image's aspect-ratio plane, viewport resize, Reinhard tone mapping, and a live exposure callback. The native app replaces the source's manually requested redraws.

A viewport-filling shader quad with one float time uniform can move to a native custom material and frame callback. Standalone GLSL1 shader scripts remain in the HTML; the generated module updates legacy varyings and the fragment output for WebGL2 and renames the authored time uniform to avoid the engine's built-in clock. Shader scripts depending on Three-specific chunks or renderer state still require a manual port.

An unindexed raw-shader triangle mesh using normalized four-channel byte colors, the standard position and matrix inputs, and a frame-updated float uniform can move to native custom geometry and material. Aura's transparent custom materials disable depth writes, so overlapping triangles can blend differently. The viewport app owns resizing and frame updates; a recognized Stats.js panel is replaced by the app diagnostics overlay.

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

These five mappings emit an `// a3d:` comment and an approximate report row; they **leave the original constructor itself in place** rather than translating its arguments. Independently recognized constructs nested in those arguments may still be rewritten. The scanner recognizes `new THREE.MeshToonMaterial(...)` and `new MeshToonMaterial(...)`, for example, but does not resolve renamed imports such as `MeshToonMaterial as Toon`. The three import may also be replaced, so inventory aliases and finish the port by hand. The alternatives below are not three.js materials, and the source-level tests do not establish pixel equivalence.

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

## 4. What you finish by hand (measured)

The 2026-10-24 run on `tools/bench-vs-threejs/pbr-viewer/three/scene.ts` (49 non-blank lines) reported 23 approximate rows and 2 unmapped rows. Its self-shadowing factory calls were fixed during the r187 evaluation, but the output is still an annotated worklist, not a standalone port: renderer lifecycle, shadow maps and tone mapping need an explicit migration.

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
- Gap register: `docs/workflows/threejs-parity-gaps.md`
- Claims boundary: `docs/agents/claims-and-boundaries.md`
