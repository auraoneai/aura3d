# r187 candidate: public API migration

These notes describe source changes at `4372bd87d3c0e5aa3978afc0ab84f26dc3a9b41f`. The source comparison includes published Aura3D 5.8.1 (tag `4a08b0ee0347700f2825fb55002337441b9af8db`); the diagnostic packed run used 5.8.0 (tag `61acb5b51b0742c462254fc9adee10ecbd8442bd`) because the candidate was still versioned 5.8.1.

## Breaking changes

- **Preload physics before synchronous browser calls.** If you call `physics.world()` or `physics.worldFromScene(...)` from the standard browser entry, await the root `preloadPhysics()` first, or use the corresponding `worldAsync` / `worldFromSceneAsync` method. With the optional Rapier peer installed, the previous default entry initialized it during module evaluation; the browser entry now loads it on demand. This does not change the Node default or make Rapier a required peer. If you already await `ensurePhysics()` from `@aura3d/engine/physics` under the standard browser condition, that call also makes the root ready.
- **Handle new values in exhaustive consumers.** Geometry quantization can report `"tangents"` in `uncompressedFields`, and rendering program features can now report `fog: "exp"`. Update exhaustive switches, type-level maps keyed by these unions, and callbacks that assume the old set of values.
- **Do not rely on exact shader chunk text or negative decay behaving like zero.** The two GLSL exports still work as ordinary strings and retain their previous helper signatures. The declared string literals are different, so update any literal-typed wrappers or snapshots. The punctual chunk now evaluates negative decay as an inverse power rather than treating it as constant attenuation; use explicit zero for the old constant attenuation.

## Compatible additions

- **Feature-detect indirect dispatch.** The built-in `app.compute` implements `dispatchIndirect`, but custom `AuraComputeSurface` implementations and test doubles may omit it. Check `typeof app.compute.dispatchIndirect === "function"` before calling it. Existing direct calls to `dispatch` do not change.
- Resolved environment backgrounds still expose numeric `rotation` when `background !== false`. The default is `0`. When rendering, a background without an authored rotation can still follow the environment yaw; an explicit `rotation: 0` overrides that yaw.
- Existing `lines.segments` calls still accept the thin-line options; `width` and `worldUnits` opt into a wide stroke. Existing custom geometry specs still work without `tangents`.
- Existing `app.precompile(snapshot)` calls still work. Callers can also supply precompile options. `pendingProgramDraws` is optional in renderer diagnostics, and the runtime node `materials` handle is optional.
- `ShapePath.toShapes` still accepts the optional boolean and now also accepts a fill-rule object. `frameCorners` still accepts the optional boolean and now accepts an options object.
- Asset import preflight accepts optional routing metadata and header bytes. Its new fields report the selected parser and header findings when available; they do not guarantee that an asset loads. The browser `@aura3d/engine/assets` entry also exposes `AudioLoader`.

## Compatibility evidence

| Disposition | API change | Source commit and location at the candidate SHA |
| --- | --- | --- |
| Breaking for browser callers | The root's synchronous physics path now uses a provider that throws before preload. The `./physics` conditions went from `["default"]` to `["types","browser","import","default"]`: the browser now selects the wrapper instead of the old eager adapter, while the Node import and fallback targets remain the old path. The condition-order finding is real; it is not a duplicate declaration finding. | `269c59214836c76dc8f129254ad92c01aeb8e087`, `packages/engine/src/public/browser-physics-access.ts:5`, `packages/engine/src/agent-api/physics/PhysicsWorldProvider.ts:81`; `6d3c7523bee8716eddef4989f51bc603e1ef2e84`, `package.json:64`, `packages/engine/src/public/browser-physics.ts:7` |
| Compatible for callers | `lines.segments` takes `AuraFatLineOptions`, which extends the old options with only optional fields. | `68db28310b08b8021fc52546377f050ae96ea40d`, `packages/engine/src/agent-api/nodes/lines.ts:35` and `:186` |
| Compatible addition | Optional `tangents` on custom and dynamic geometry. | `9bec3a4c7ebbf0488033a3d0817846159476065c`, `packages/engine/src/agent-api/RootGeometry.ts:112`, `packages/engine/src/agent-api/nodes/types.ts:3151` |
| Compatible for callers | `AuraApp.precompile` adds an options alternative; controller/renderer methods add an optional trailing parameter. | `b6bd19d4f08d1e5387f6f0ffec35b71ebcc9f1e8`, `packages/engine/src/agent-api/nodes/types/runtime.ts:790`, `:1042` and `:1188` |
| Compatible addition | Optional pending-program diagnostics on device and app output. | `f77090b7bb533f567a550dfe915e899891933058`, `packages/rendering/src/RenderDevice.ts:758`, `packages/engine/src/agent-api/nodes/types.ts:1503`; `3e15685c3f00bf65e5ab567d60b02caf4c9cadbe` adds the optional presentation-hold indicator. |
| Compatible addition | Optional model materials handle for runtime nodes. | `c8e36f95c8dfbf94897fc0e00c2c23e256224a70`, `packages/engine/src/agent-api/nodes/types/runtime.ts:225` |
| Compatible for callers | `ShapePath.toShapes` adds a fill-rule object and preserves the boolean parameter. | `e6e99b484363854e656afba9b029eab5b0065084`, `packages/math/src/curves/ShapePath.ts:189` |
| Compatible for callers | `frameCorners` adds an options object and preserves the boolean parameter. | `4431e3d47aaeba133ee72337526ee331629bbf12`, `packages/scene/src/CameraUtils.ts:39` and `:76` |
| Compatible addition | Asset import preflight adds optional inputs and optional report fields. | `cdd60f17558ea12a5677f1a8942abd6e41b62beb`, `packages/assets/src/AssetImportPreflight.ts:24` and `:51` |
| Compatible addition | The browser assets entry now exports `AudioLoader`, `AudioAsset` and `AudioDecodeContext`. | `60a4c9a6979ec90264f50aa3f750a17630ab765a`, `packages/assets/src/browser-index.ts:153` |
| Compatible for callers | `AudioMixer.copyToContext` is a new method. Existing constructor and method signatures remain callable. | `f2b8ac5330241a9c9d597b9d2178847f38fad7f9`, `packages/audio/src/AudioMixer.ts:45` |
| Compatible for callers | `PositionalEmitter.pose` adds a read-only pose getter. Its evidence also gains optional `spatializationError`; existing properties keep their types. | `f2b8ac5330241a9c9d597b9d2178847f38fad7f9`, `packages/audio/src/PositionalEmitter.ts:224` and `:519` |

## Reconciliation of the 43 changed packed rows

The table classifies each direct difference from the 5.8.0 baseline after the compute and environment fixes at `bee93181b4582b249cc04b23127fa59c7de0bc92`. Re-exports count as separate packed rows, not separate source changes. Each row points to the evidence below. Compatible changes can still have migration considerations through a dependent type listed separately.

| Package | Subpath | Symbol | Disposition | Evidence |
| --- | --- | --- | --- | --- |
| `@aura3d/engine` | `./physics` | `<condition-order>` | Breaking | P |
| `@aura3d/assets` | `.` | `AssetImportPreflightOptions` | Compatible | A |
| `@aura3d/audio` | `.` | `AudioMixer` | Compatible | B |
| `@aura3d/audio` | `.` | `PositionalEmitter` | Compatible | C |
| `@aura3d/engine` | `.` | `AuraApp` | Compatible | D |
| `@aura3d/engine` | `.` | `AuraComputeSurface` | Compatible | E |
| `@aura3d/engine` | `.` | `AuraEnvironmentSourceResolution` | Compatible | F |
| `@aura3d/engine` | `./assets` | `AssetImportPreflightOptions` | Compatible | A |
| `@aura3d/engine` | `./audio` | `AudioMixer` | Compatible | B |
| `@aura3d/engine` | `./audio` | `PositionalEmitter` | Compatible | C |
| `@aura3d/engine` | `./geometry-tools` | `AuraGeometryUncompressedField` | Breaking | G |
| `@aura3d/engine` | `./math` | `Interpolant` | Compatible | H |
| `@aura3d/engine` | `./renderer` | `PerspectiveCamera` | Compatible | I |
| `@aura3d/engine` | `./renderer` | `PointLight` | Compatible | J |
| `@aura3d/engine` | `./renderer` | `SpotLight` | Compatible | K |
| `@aura3d/engine` | `./renderer` | `TypedGLBActorOptions` | Compatible | L |
| `@aura3d/engine` | `./renderer` | `productionRendering` | Compatible | M |
| `@aura3d/engine` | `./scene` | `frameCorners` | Compatible | N |
| `@aura3d/engine` | `./scene` | `PerspectiveCamera` | Compatible | I |
| `@aura3d/engine` | `./scene` | `PointLight` | Compatible | J |
| `@aura3d/engine` | `./scene` | `SpotLight` | Compatible | K |
| `@aura3d/engine` | `./v5` | `AuraApp` | Compatible | D |
| `@aura3d/engine` | `./v5` | `AuraComputeSurface` | Compatible | E |
| `@aura3d/engine` | `./v5` | `AuraEnvironmentSourceResolution` | Compatible | F |
| `@aura3d/engine` | `./v5/internal` | `AuraApp` | Compatible | D |
| `@aura3d/math` | `.` | `Interpolant` | Compatible | H |
| `@aura3d/rendering` | `.` | `collectWarmupFeatures` | Compatible | O |
| `@aura3d/rendering` | `.` | `ForwardPassOptions` | Compatible | Q |
| `@aura3d/rendering` | `.` | `ComputeContext` | Compatible | R |
| `@aura3d/rendering` | `.` | `ProgramFeatures` | Breaking | S |
| `@aura3d/rendering` | `.` | `LIGHTING_PUNCTUAL_CHUNK_GLSL` | Breaking | T |
| `@aura3d/rendering` | `.` | `PRD07_FOG_CHUNK_GLSL` | Breaking | U |
| `@aura3d/rendering` | `./contracts` | `ProgramFeatures` | Breaking | S |
| `@aura3d/rendering` | `./contracts/index` | `ProgramFeatures` | Breaking | S |
| `@aura3d/rendering` | `./contracts/program` | `ProgramFeatures` | Breaking | S |
| `@aura3d/rendering` | `./lanes` | `LIGHTING_PUNCTUAL_CHUNK_GLSL` | Breaking | T |
| `@aura3d/rendering` | `./lanes` | `PRD07_FOG_CHUNK_GLSL` | Breaking | U |
| `@aura3d/rendering` | `./production-runtime` | `ProgramFeatures` | Breaking | S |
| `@aura3d/rendering` | `./webgpu` | `WebGPUDevice` | Compatible | V |
| `@aura3d/scene` | `.` | `frameCorners` | Compatible | N |
| `@aura3d/scene` | `.` | `PerspectiveCamera` | Compatible | I |
| `@aura3d/scene` | `.` | `PointLight` | Compatible | J |
| `@aura3d/scene` | `.` | `SpotLight` | Compatible | K |

| Evidence | Reason | Source commits and candidate locations |
| --- | --- | --- |
| A | Adds only optional input fields; the report can give different routing results because it now looks up the selected adapter. | `cdd60f17558ea12a5677f1a8942abd6e41b62beb`, `packages/assets/src/AssetImportPreflight.ts:29` |
| B | Adds an internal method to an existing concrete class without removing or narrowing its public methods. | `f2b8ac5330241a9c9d597b9d2178847f38fad7f9`, `packages/audio/src/AudioMixer.ts:45` |
| C | Adds a pose getter to an existing concrete class without changing the old signatures. | `f2b8ac5330241a9c9d597b9d2178847f38fad7f9`, `packages/audio/src/PositionalEmitter.ts:519` |
| D | `precompile` accepts options as an alternative to a snapshot; existing calls remain valid. | `b6bd19d4f08d1e5387f6f0ffec35b71ebcc9f1e8`, `packages/engine/src/agent-api/nodes/types/runtime.ts:790` |
| E | Adds indirect dispatch; the follow-up makes it optional for custom implementations, and the built-in still implements it. | `f338078fb3cddce815df8772e31c46ecadcf02cd` and `bee93181b4582b249cc04b23127fa59c7de0bc92`, `packages/engine/src/agent-api/nodes/compute.ts:70` and `:289` |
| F | The follow-up restores the previously required numeric output, defaulting to zero. | `947c352354b2a94b3cf97bf0f3ab64573919f932` and `bee93181b4582b249cc04b23127fa59c7de0bc92`, `packages/engine/src/contracts/environment.ts:15` and `packages/engine/src/agent-api/compiler/environment.ts:457` |
| G | The output union can actually grow: authored tangents appear in `quantizeAuraGeometry(...).uncompressedFields`. Old exhaustive readers no longer cover every result. | `9bec3a4c7ebbf0488033a3d0817846159476065c`, `packages/engine/src/agent-api/geometry/MeshCompression.ts:64`, `:92` and `:163` |
| H | Adds an optional protected member without requiring new arguments or overrides; cubic interpolation deliberately chooses the last duplicate key. | `29c384f24606968e9511266ac4f1387bfe9c172d`, `packages/math/src/Interpolant.ts:71` |
| I | Adds an optional construction mode to the concrete camera; default `"frustum"` retains the existing lens-shift mode. | `100c620b5158572dfddc6617b0bfa93d8ae22c8f`, `packages/scene/src/PerspectiveCamera.ts:20` and `:112` |
| J | Adds accessors to the concrete point light; existing constructor and methods remain callable, and decay defaults to 2. | `45a0cee410cd657fd6732fdac2a20853142c18ff`, `packages/scene/src/PointLight.ts:42` |
| K | Adds accessors to the concrete spot light; existing constructor and methods remain callable, and decay defaults to 2. | `45a0cee410cd657fd6732fdac2a20853142c18ff`, `packages/scene/src/SpotLight.ts:61` |
| L | Adds optional `bindRuntimeNode`; only explicit `false` opts out of binding. | `4cda34f6dce774a3f3bfde68a23d914307b71502`, `packages/engine/src/production-runtime/TypedGLBActor.ts:95` |
| M | The rendering namespace gains two type exports; neither replaces an existing type or runtime export. | `b6bd19d4f08d1e5387f6f0ffec35b71ebcc9f1e8` and `f338078fb3cddce815df8772e31c46ecadcf02cd`, `packages/rendering/src/index.ts:1205` and `:1465` |
| N | Accepts an options object while preserving omitted and boolean forms, including legacy clipping for `true`. | `4431e3d47aaeba133ee72337526ee331629bbf12`, `packages/scene/src/CameraUtils.ts:76` and `:105` |
| O | Adds a trailing optional budget; omitting it does not impose a new limit. The separate result type change is S. | `b6bd19d4f08d1e5387f6f0ffec35b71ebcc9f1e8`, `packages/rendering/src/program/ProgramWarmup.ts:39` |
| P | Browser condition resolves to an on-demand wrapper rather than the eager adapter; Node keeps its old target. | `6d3c7523bee8716eddef4989f51bc603e1ef2e84`, `package.json:64` and `packages/engine/src/public/browser-physics.ts:7`; `269c59214836c76dc8f129254ad92c01aeb8e087`, `packages/engine/src/public/browser-physics-access.ts:5` |
| Q | Adds an optional internal pending-draw callback; existing option objects remain assignable. | `f77090b7bb533f567a550dfe915e899891933058`, `packages/rendering/src/ForwardPass.ts:942` |
| R | Adds a method to a concrete class; existing direct dispatch remains callable. | `f338078fb3cddce815df8772e31c46ecadcf02cd`, `packages/rendering/src/compute/ComputeContext.ts:1007` |
| S | New `"exp"` fog is emitted by forward feature selection and can reach consumers of the public type; old exhaustive readers or generators assuming only the old modes must handle it. Existing inputs remain valid. | `48644c19592faa43a30065fe97e0874c741b376b`, `packages/rendering/src/contracts/program.ts:32` and `packages/rendering/src/ForwardPass.ts:3609` |
| T | Changes the inferred exported string-literal type and negative-decay falloff. GLSL entry points are retained, but code typed against the old literal or relying on its negative-decay clamp is affected. | `45a0cee410cd657fd6732fdac2a20853142c18ff`, `packages/rendering/src/shaders/chunks/lighting_punctual.glsl.ts:16` and `:34` |
| U | Changes the inferred exported string-literal type. The old GLSL functions still accept their former arguments and fall back to distance-based fog; exact-literal consumers are not compatible. | `48644c19592faa43a30065fe97e0874c741b376b`, `packages/rendering/src/atmosphere/shaders/fog.glsl.ts:14`, `:130` and `:155` |
| V | Adds an indirect-storage buffer method to a concrete device; ordinary buffer calls are unchanged. | `f338078fb3cddce815df8772e31c46ecadcf02cd`, `packages/rendering/src/WebGPUDevice.ts:3286` |

**32 compatible, 11 breaking rows**, covering five distinct breaks: browser physics, two output unions and two exact shader literals. Recommend **6.0.0** if these changes ship as audited. Restoring eager browser physics would remove one break; a minor recommendation would also require addressing or explicitly excluding the low-level output/literal breaks, then rerunning the packed audit. No package version was changed.

## Packed verification

The lead reported that packed run `r187-f973a973-packed-a-r2` at `f973a97352dd035cb2ab63bd8a382c45c6f06086` passed the public API contract but failed the patch diff: 678 breaking findings, 0 declaration diagnostics, 0 runtime diagnostics, runtime exports verified. The attached `api-diff.json` has 635 breaking rows with identical whitespace-normalized declaration text and 43 with nonidentical text. The report does not carry the resolved declaration graph and the packed archives are not available here; only a packed rerun can measure which identical rows the attribution fix drops. Release qualification against published 5.8.1 also requires the integrated candidate to carry the chosen new release version.
