# Three.js r187: 100-program migration evaluation

This evaluates the first, unedited output of `aura3d migrate three` for
[WP17 and M1](../comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md).
It does not measure the difficulty or quality of a finished manual port, and it
is separate from WP17's held-out agent-authoring trial.

## Corpus and method

- [Corpus](./r187-corpus.csv): 100 distinct official runnable example pages
  from Three.js **0.187.0**, pinned at
  [`7e89746a687bb88271253698fa108b1dd59825d0`](https://github.com/mrdoob/three.js/tree/7e89746a687bb88271253698fa108b1dd59825d0)
  under the [MIT license](https://github.com/mrdoob/three.js/blob/7e89746a687bb88271253698fa108b1dd59825d0/LICENSE).
  Selection was fixed before the first run and spans rendering (24), assets (18),
  animation (9), controls (8), shaders/compute (13), postprocessing (14),
  audio (5), and XR (9). MIT describes program source; it does not assert the
  license of every model, media file or texture referenced by the applications.
- The runner extracts each page's inline module verbatim and invokes the
  registered CLI handler with that file alone and `--write --report`. It
  keeps page markup upstream and does not add shims, edit the output, or drop
  failed ports. The per-port receipt includes the exact source URL and license,
  source/output hashes, full mapping rows, imports and diagnostics. Add
  `htmlLineOffset` to a mapping row's line to get its upstream HTML line.
- **Build** means esbuild bundled the emitted browser entry against this
  checkout's public source aliases, with the Three.js runtime forbidden. It
  is not a packed-consumer check. A JavaScript bundle can still contain free
  identifiers, so a separate TypeScript check inspects each entry alone for
  syntax and missing bindings before it can enter the ACR browser queue.
- **Run** is a separate gate. A missing build or static prerequisite is
  reported as blocked, not as a browser test result. Visual and behavioral
  equivalence are not inferred from parsing or bundling.

To reproduce from the Aura3D candidate checkout:

```sh
git clone --depth 1 --branch r187 https://github.com/mrdoob/three.js.git ../three-r187
pnpm install --frozen-lockfile
pnpm exec tsx --tsconfig tsconfig.base.json docs/migration/r187-evaluate.mjs ../three-r187 ../r187-eval-replay
```

Use a new output directory. The runner verifies the pinned Three.js revision
and version, retains every emitted module and successful bundle, and writes
`summary.json` and `results.jsonl`. It does not run a browser.

## Results

Measured Aura3D commit: `16b5029c7fd2ab828b66e5c93befc0d30cc102c2` (batch 35).
[Summary](./r187-evaluation-summary.json) ·
[All 100 per-port receipts](./r187-evaluation-results.jsonl) (one JSON object per line).

| Counting scope | Exact | Approximate (max 100) | None (max 20) | Pending (max 0) |
| --- | ---: | ---: | ---: | ---: |
| Existing M1 counter | 37 | 177 (+77) | 40 (+20) | 0 |
| Expanded mapping table (including generated rows) | 37 | 181 (+81) | 40 (+20) | 0 |
| Occurrences in the 100 port reports | 149 | 2,245 (+2,145) | 234 (+214) | 0 |

M1 counts table rows, not occurrences. The corpus totals count repeat
occurrences in different call sites and programs; they are reported separately
and also exceed the approximate and none thresholds. Zero pending mappings
does not imply that each applicable capability has a verified route.

The M1 increase from **173 to 177 approximate** is four specific rows:
`MeshNormalMaterial` and `AfterimagePass` gained approximate routes and
moved from none to approximate (42 → 40 none); `FXAAPass` and
`VideoTexture` are newly counted approximate rows. None of the four
was marked exact or changed the gate.

| Gate | Passed | Failed or blocked |
| --- | ---: | --- |
| Browser bundle | 17 | 83 failed: 81 retained Three.js package imports and two could not resolve Node built-ins from the assets package's browser source graph |
| Entry syntax | 100 | 0 |
| Browser execution | Not measured | 6 pending ACR, 83 failed their bundle, 11 have unresolved JavaScript names |

11 bundled entries are still not runnable as emitted. The six ports
that cleared the static and bundle prerequisites are `webgl_geometry_cube`,
`webgl_materials_texture_canvas`, the HDR and EXR image viewers,
`webgl_shader`, and `webgl_buffergeometry_rawshader`. The receipts record
zero manual edits during measurement, not zero manual edits needed. Visual
or behavioral equivalence, installed-package behavior and coverage of every
audited capability remain unverified.

### Batch 1: native classic materials, hemisphere lights, boxes and WebGPU probes

At `c66513e166bb3861155fa045fb27763f2500da79`, compared with
`f5c6d709770f7a7131daf3f234f05fd045a3d818`, M1 remains
173 approximate / 42 none / 0 pending; bundles remain 11 pass / 89 fail;
no port is eligible for ACR. Phong now carries specular and shininess instead
of using PBR; Basic and Lambert use their native models; the hemisphere light
keeps both tints; box tessellation options survive. These improve the emitted
calls without closing all semantics, so they remain approximate. Both uses of
the WebGPU capability add-on migrated to the public adapter probe and fallback
message. Each retained other blockers, notably `three/tsl`.

| Scope | Highest-frequency sites in the current evaluation, in descending order |
| --- | --- |
| Approximate | renderer.setSize 198; Mesh 169; Scene 103; PerspectiveCamera 98; renderer.setPixelRatio 95; renderer.setAnimationLoop 89; WebGLRenderer 83; renderer.render 83; OrbitControls import 49 / constructor 49; PlaneGeometry 44; DirectionalLight 43; MeshBasicMaterial 41; MeshPhongMaterial 38 |
| None | stats.js add-on 38; lil-gui add-on 29; three/tsl 17; Inspector add-on 16; DRACOLoader add-on 9; RenderPipeline 7; FontLoader import 5 / constructor 5; TextGeometry import 5; InstancedBufferAttribute 5; UltraHDRLoader add-on 5; XRControllerModelFactory add-on 5 |
| Surviving Three.js package imports | stats.js add-on 38; lil-gui add-on 29; three/tsl 17; Inspector 16; DRACOLoader 9; FontLoader 5; TextGeometry 5; UltraHDRLoader 5; XRControllerModelFactory 5; VRButton 4 |

### Batch 2: typeface loading

Evaluated `a88c6b063ee586b2879e50b55c9ee84a11c1e6a5`.

Simple `FontLoader` parse and load sites now have an automatic route through
`parseTypeface`. All five corpus uses also retain Three.js `TextGeometry`;
substituting just the font would break those consumers, so their imports and
build failures remain. M1 is still 173 approximate / 42 none / 0 pending;
11 bundles pass, 89 fail, and none is eligible for ACR.

### Batch 3: explicit Timer updates

Evaluated `cd800f516ca2eba5371c5c4422b92fde043c36cf`.

Of 25 `Timer` constructors, 11 now emit a manually stepped Aura frame loop
with stable delta/elapsed reads, including the common document-visibility
reset pattern. The other 14 remain unresolved; the transform excludes
reassignable bindings. The reports now also count rewritten method sites
that the original constructor-only scanner did not count. M1 is still 173
approximate / 42 none / 0 pending; 11 bundles pass, 89 fail, and none is
eligible for ACR.

### Batch 4: FXAA pass

Evaluated `8237dbb7151791275ccd798c31137ff132bd0bd7`.

`webgl_postprocessing_fxaa` now bundles with the native
`effects.antiAlias({ mode: "fxaa" })` node. It still has free renderer
and composer bindings; moving the effect into a scene, and preserving the
source's side-by-side rendering, are manual steps. The new approximate
row raises M1 from 173 to 174 approximate; it is not an exact replacement.

### Batch 5: view-space normal material

Evaluated `ec2425a0b97e0ff081ef54b3fe678ff8422128e0`.

Both `MeshNormalMaterial` sites now emit the public `material.normal()`
preview. This moves one M1 row from none to approximate; the preview's
geometry and render-state constraints prevent treating it as exact.
Bundle and static-run totals did not change.

### Batch 6: afterimage

Evaluated `be08811d213fbfdd6776a4a76af2e0480343ea9c`.

`webgl_postprocessing_afterimage` now uses `effects.afterimage` and no
longer imports the Three.js pass. The remaining lil-gui import blocks its
bundle, and the composer and runtime pass controls still need a port. M1
moves one row from none to approximate; bundle and run totals are unchanged.

### Batch 7: live red-channel data textures

Evaluated `5bb6330e049f3cb52a39a6ebcc0e72af2fda3052`.

`webgl_materials_toon`, `webaudio_visualizer` and `webgpu_compute_audio`
now emit native R8 texture handles for unsigned-byte `DataTexture` calls with
`RedFormat`. The byte array stays live for `needsUpdate`. These are three
fewer unmatched occurrences; M1 table, bundle and run totals did not change.

### Batch 8: box-grid line geometry

Evaluated `88edb931f997c4cc6fb0526f59cda12cd5138c0c`.

Both `webxr_vr_teleport` and `webxr_xr_cubes` replace their box-grid import
and translated line geometry with native `boxLineGeometry` and
`geometry.custom`. They still import their respective XR button and the
controller model factory. M1 table, bundle and run totals did not change.

### Batch 9: solid scene backgrounds

Evaluated `acc9d4574980cb48c541d546a0d31326c82b6631`.

26 ports now call `scene.background(color, { toneMapped: false })` instead
of overwriting the Aura builder's method. These sites are reported as
approximate scene migrations rather than exact standalone color constructors.
M1 table, bundle and run totals did not change.

### Batch 10: inline EXR loading

Evaluated `731adec8a4dbf07eab0d69a2535938dc01828824`.

`webgl_loader_texture_exr` uses `texture.load` and reads the decoded
texture dimensions in its callback. Its lil-gui import still blocks the
bundle. M1 table, bundle and run totals did not change.

### Batch 11: numeric tuning panels

Evaluated `f0acd04192d29dabdbdb25734cd8c7091b5c2523`.

`webgl_loader_texture_exr` and `webgl_loader_texture_hdr` replace lil-gui
with Aura's tuning overlay and now bundle. Both still have unresolved
`THREE` references, and the HDR port also has an unresolved `HDRLoader`
reference. Neither qualifies for ACR. M1 table totals did not change.

### Batch 12: inline Radiance HDR loading

Evaluated `ccb35b3d1b29071321e7bb9cc99d25c35b92da8f`.

`webgl_loader_texture_hdr` no longer has an unresolved `HDRLoader`:
`texture.load` handles Radiance files and the callback still receives
dimensions. Three remaining `THREE` references block browser testing.
M1 table and bundle totals did not change.

### Batch 13: live canvas textures

Evaluated `eb5d3e57d1687b5afe794c653b69b75190f7eb3d`.

Six ports now use `texture.canvas` for default CanvasTexture construction.
`webgl_materials_texture_canvas` has two unresolved names instead of three:
the remaining `THREE.Mesh` and `THREE.WebGLRenderer` uses need scene-node and
app lifecycle migration. M1, bundle and run totals did not change.

### Batch 14: live video textures

Evaluated `0185eae8be2d6828b2326d8fef658253a51d1506`.

`webgl_materials_video` uses `texture.video` and retains the explicit
sRGB color-space assignment. Its unresolved names drop from seven to five;
the renderer, mesh, and composer still need a port. Recording the native
route adds one approximate row to M1. Bundle and run totals did not change.

### Batch 15: initially collapsed tuning panels

Evaluated `273850132e2295b05678b035b52fe8a649f4f44b`.

`webgl_postprocessing_dof` no longer imports lil-gui. The native sliders
start closed and reopen with the backtick key. The stats.js import still
blocks the bundle; M1, bundle and run totals did not change.

### Batch 16: timers initialized by assignment

Evaluated `f411e23cc92afdb096fa4b119bea6569ba1452ac`.

The other 14 corpus timers now use the manually stepped frame loop. The
loop is initialized at the original assignment, so loading the module does
not start the clock early. The corpus has no remaining unmatched Timer
constructors. M1, bundle and run totals did not change.

### Batch 17: boolean tuning controls

Evaluated `32adf335099f2425f328f549db9dee368028dd1c`.

`webgl_animation_multiple` and `misc_controls_trackball` use native
tuning switches instead of lil-gui. Labels and boolean callback values
are retained. Both still import stats.js; M1, bundle and run totals did
not change.

### Batch 18: plane defaults and chained colors

Evaluated `3fcaf0b002fc80ae0af9a6d2e18ecf2a180238b2`.

A one-argument `PlaneGeometry` keeps the source's independent default
height of 1. Chained color methods in `webgl_camera_logarithmicdepthbuffer`
and `webgl_lights_hemisphere` keep their mutable Color receiver instead
of being called on hex strings. The final assignment may still require
conversion to an Aura color option. M1, bundle and run totals did not
change.

### Batch 19: tuning controls declared after panel creation

`webgl_points_sprites` now emits a native texture toggle and no longer
imports lil-gui. Its stats.js import still blocks the bundle. Numeric
sliders with two literal bounds now carry lil-gui's implicit increment;
the corpus did not exercise that shape in an otherwise supported panel.
M1, bundle and run totals did not change.

### Batch 20: string choice controllers

`webgl_lights_physical` now emits a native tuning overlay for the two
`Object.keys` choices alongside its numeric and boolean controls. Literal
string arrays are also supported when the initial selection matches. The
lil-gui import is gone, but stats.js still blocks the bundle. M1, bundle,
and run totals did not change.

### Batch 21: one-time scene fog assignments

13 ports now attach `effects.fog(...)` through `scene.add(...)` instead of
writing an unused `fog` property on the scene builder. The conversion does
not apply to mutable fog sites or unrecognized scene assignments. Fog remains
approximate because of the runtime flag and renderer differences. M1,
bundle and run totals did not change.

### Batch 22: coordinated primitive and renderer lifecycle

The native lifecycle migration joins the scene, perspective camera, basic
material, box mesh, viewport resize and animation loop. It handles per-axis
rotation and late synchronous construction of a live canvas texture without
creating a Three renderer or compatibility shim. The canvas-texture port
bundles with zero unresolved names. The browser spec replays the unedited
upstream source and verifies its source and output hashes against the receipt
before testing rendering, rotation and painted texture updates. M1 and build
counts are unchanged; the run count changes from 0 to 1 pending ACR.

### Batch 23: chained bounds and labeled choices

The tuning overlay now accepts literal chained slider bounds and step and
literal label-to-value choices with distinct string or numeric values.
The remaining corpus panels combine controls with unsupported constructs
so the full rerun removed no imports. M1 remains 177 approximate / 40 none /
0 pending; 14 bundles pass, 86 fail and one port is eligible for ACR.

### Batch 24: renderer-owned Stats.js panels

For recognized native app lifecycle rewrites, the codemod replaces the
Stats.js import, initialization, body insertion and per-frame calls with
`diagnostics: { overlay: true }`. Tests cover both `update` and a
`begin`/`end` pair bracketing render. None of the 38 Stats.js examples
matches that lifecycle yet, so the 100 per-port receipts are unchanged:
M1 177 approximate / 40 none / 0 pending, 14 bundles pass and one is clean.

### Batch 25: image-textured boxes

The same native lifecycle recognizes a locally declared box and basic
material, and awaits an explicitly sRGB image before mounting. The full
rerun found a second emitter bug: when no Three bindings survive, the import
cleanup comments out the native imports and rotation state appended to that
line. The cube still bundles but has unresolved native names. Build and M1
tallies remain unchanged, and only the canvas port is eligible for ACR.

### Batch 26: static GUI folders, constructor options, and lifecycle import cleanup

Static open folders flatten into label paths; the public overlay element
receives literal widths and accessible titles. This removes four lil-gui
imports. `webgl_animation_walk` and `webgl_postprocessing_afterimage` now
bundle but still have unbound names. `webgl_postprocessing_smaa` and
`webgl_postprocessing_unreal_bloom` retain Stats.js imports. Emitting native
imports on their own line also fixes the batch 25 alias failure:
`webgl_geometry_cube` now bundles with zero unresolved bindings. The
original canvas request is pinned to its prior SHA; this batch did not run
or request another browser check.

### Batch 27: constant slider bounds

Static numeric `const` bindings can supply slider bounds or step.
`webgl_buffergeometry_instancing` no longer imports lil-gui; Stats.js
is now its only bundle blocker. M1, build, and clean-bundle tallies are
unchanged from batch 26.

### Batch 28: browser-native color inputs and action buttons

The overlay can host color inputs for statically recognized hex values
and action buttons bound to the author model. They use standard DOM
events and preserve numeric or string color values but are not part of
the overlay's reset schema. The lil-gui imports in
`webgl_lights_hemisphere` and `webgl_materials_physical_transmission`
are gone; both still fail to bundle due to other add-on imports.
M1, build, and clean-bundle tallies are unchanged.

### Batch 29: orthographic HDR and EXR viewers

The rewrite recognizes responsive image viewers with on-demand source
rendering and uses the native texture decoder, orthographic camera,
UV-mapped image plane, and output exposure controls. It is not tied to
example filenames. `webgl_loader_texture_hdr` and
`webgl_loader_texture_exr` now bundle without unresolved JavaScript names.
The new total is four eligible examples; the ten-port ACR trigger is not
met. No browser checks were run.

### Batch 30: assigned panels and standalone actions

The codemod recognizes a single panel assignment to an otherwise unused
module binding, a literal width assignment, and named static string choice
lists. An action-only panel no longer needs a numeric or choice control.
The lil-gui imports in `webgl_postprocessing_3dlut` and `webgl_geometry_text`
are gone; other add-ons still block both bundles. M1, bundle, and clean
bundle tallies are unchanged.

### Batch 31: viewport shader quad

The coordinated lifecycle ports a viewport-sized UV quad with a single
float time uniform and standalone GLSL1 shader scripts. It uses a native
custom material, retains the authored shader calculations, and updates
the uniform through a runtime node handle. `webgl_shader` now bundles
without unresolved JavaScript names, bringing the clean total to five.
The M1 counts and total bundle pass/fail counts did not change. The
shader has not been compiled or rendered in a browser.

### Batch 32: authored shader clock

The viewport shader rewrite now renames the float uniform before handing
it to the custom material validator. Without this change, `time` would
lower to the same symbol as Aura's built-in clock and the generated app
would throw before mounting. The unit regression checks the real
validator. Bundle, static and M1 counts are unchanged.

### Batch 33: raw shader mesh and diagnostics

The native lifecycle now carries normalized RGBA byte attributes,
updates the model rotation and float shader uniform per frame, and
moves the Stats.js panel to the app diagnostics overlay. Aura requires
depth writes to be off for transparent custom materials, so overlapping
triangles can blend differently. `webgl_buffergeometry_rawshader`
became the sixth clean bundle, lowering surviving Stats.js imports
from 38 to 37. M1 is unchanged. No browser checks were run.

### Batch 34: signed slider bounds and nested model properties

The tuning overlay now accepts spaced negative bounds and gives
sliders with the same property name on separate receivers independent
controls. This removes lil-gui from `webgl_shaders_ocean` and
`webgl_shaders_sky`; both still retain other Three.js dependencies.
Bundle, static and M1 counts are unchanged.

The full evaluation on merge commit `ed77430539fcea0c62d586e099dad0d7a0ab9706`
reproduced the pre-merge batch results from `c16fabbcc927fa08f42c6b9f2a88cbc024d0c6b7`.

### Batch 35: nested booleans and constructor-initialized color controls

The tuning overlay recognizes nested literal boolean properties and
static colors assigned by a parameterless model constructor. This removes
lil-gui from `webgl_clipping_stencil` and `webgl_postprocessing_outline`,
which still retain other Three.js dependencies. Bundle, static and M1 counts
are unchanged.

## Remaining gaps and public routes

The counts above are not all missing engine features. Some constructs have
a public manual route but no safe automatic rewrite for the corpus shape.
Others require a new capability or an application-supplied implementation.
Neither kind of gap is counted as resolved.

| Feature | Public route today, or capability needed |
| --- | --- |
| `WebGLRenderer`, `WebGPURenderer`, renderer sizing, frame loops, and render calls | Use `createAuraApp`, a sized mount host, and `app.onFrame` or `app.step`. A drop-in rewrite would need an imperative renderer API that accepts mutable scenes/cameras and preserves render-loop ownership. |
| `Mesh`, `Scene`, cameras, controls, and live materials | Use scene builders, primitive/model nodes, camera specs and runtime handles. Whole-scene automation must pair construction with downstream transforms, resize, material changes and control events; substituting only the constructors does not preserve behavior. |
| stats.js FPS/MS panels, click-to-cycle, and explicit `begin/end` spans (37 imports) | The coordinated lifecycle supports `diagnostics: { overlay: true }`. The 37 remaining panels still use unmigrated Three renderer setups. Exact click-to-cycle/manual span behavior would need caller-driven timing and UI controls. |
| lil-gui controllers still present (16 imports) | The overlay supports numeric sliders and string choices; its public element hosts static hex pickers and model action buttons via the DOM. Dynamic colors and reset parity need a typed color picker schema; collapsible folders need grouped controls and open/close state; live controller changes need observation, per-controller enable/disable, and schema updates. There is a public `host` option for custom hosts but no automated custom placement route yet. |
| Inspector (16 imports) | Aura diagnostics and tuning overlays cover individual roles. A direct replacement needs a renderer-attached inspector with renderer lifecycle, GPU timing and parameter-panel integration. |
| `three/tsl`, `RenderPipeline`, and display nodes | Use `tsl` with `material.node` for supported material graphs, or author a post pass with `app.addPostPass`. The remaining graphs need scene-pass and MRT attachment values, screen sampling and reflection, material references, compute/storage graphs, and composable temporal history, depth-aware filters and lighting passes. Rewriting an import cannot supply those semantics. |
| `GPUComputationRenderer`, compute nodes, `ReadbackBuffer` | Use WGSL with `compute.pipeline`, `compute.buffer`, dispatch and async buffer `read()`. Direct ports of the original graph/programs need GLSL texture ping-pong or TSL compute lowering and compatible storage bindings; a raw buffer read alone is not enough. |
| `DRACOLoader`, meshopt decoder, `KTX2Loader` | Public assets APIs expose Draco and meshopt decoders and KTX2 transcoding. Manual migration must move decoder setup and ownership into asset admission/loading; these are not equivalent loader instances or callback contracts. The browser source graph's Node built-ins are tracked separately. |
| UltraHDR and HDR cube textures | UltraHDR needs a gain-map decoder (the native format loader accepts an application-supplied codec). `texture.loadCube` is the six-face route; a direct HDR cube loader port must establish face formats, linear decode and the original callback/ownership behavior. |
| FontLoader + TextGeometry; RoundedBoxGeometry | Use `parseTypeface` and `createAuraTextGeometry`, or `primitives.roundedBox`. The remaining consumers need geometry/material integration, not a renamed import. Text needs matching material groups and bounding-box consumers; rounded boxes can differ in vertex order, seams and UVs. |
| `InstancedBufferAttribute` | Built-in transforms/colors use `setInstances` or `setInstanceMatrices`. General examples need arbitrary named per-instance attributes with divisor, typed buffer update and shader-binding semantics. Per-vertex `geometry.dynamic` attributes are not equivalent. |
| `AudioAnalyser` | `@aura3d/engine/audio` has an analyser route through a native `AudioNode` and `getFrequencyData()`. Three audio graph creation, source output selection and the stable spectrum buffer consumed by the visualizer must move together. |
| VR/AR/XR buttons and controller/hand model factories | Use `xr.button` on `app.xr`, then `xr.inputRig` for models. Remaining sites depend on Three renderer sessions and mutable controller/hand objects. Port session options, event routing and ownership before replacing the factories. |
| Plane and hemisphere helpers | `helpers.plane` builds from normal and constant; `helpers.hemisphereLight` builds a snapshot and `helpers.lightOf` follows an Aura app light. Moving planes and mutable helper visibility need an explicit runtime update route. The existing table's blanket “no public surface” notes are stale, not evidence of missing glyph builders. |
| MaskPass / ClearMaskPass, TexturePass, SavePass, CopyPass | A direct public route needs composer-level stencil state and mask lifetime, named texture inputs, and explicit render-target copies and history ownership. |
| DotScreenPass, HalftonePass, GlitchPass | Author equivalent shader passes with `app.addPostPass`, or add built-in effects with matching parameters and, for GlitchPass, the original time/randomness behavior. The custom pass hook is not the effect itself. |
| FBX, MMD, PLY, STL, USDZ, 3MF, VOX, Collada, 3DS, AMF, IFC and mapped exporters | For the table's excluded runtime routes, use offline conversion to supported assets. Drop-in loading would need equivalent browser decoders and scene/material/animation conversion per format. Drop-in GLTF, OBJ, PLY, STL, USDZ, Draco or Collada exporters need format-specific serialization; offline tools do not make these exact mappings. |

The [per-port receipts](./r187-evaluation-results.jsonl) enumerate the
other unmatched call sites and imports. This inventory covers the major
corpus blockers and the existing table's exclusions; it does not claim
an exhaustive audit of every low-frequency add-on.
