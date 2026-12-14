# r187 candidate: public API migration

These notes describe source changes at `4372bd87d3c0e5aa3978afc0ab84f26dc3a9b41f`. The source comparison includes published Aura3D 5.8.1 (tag `4a08b0ee0347700f2825fb55002337441b9af8db`); the diagnostic packed run used 5.8.0 (tag `61acb5b51b0742c462254fc9adee10ecbd8442bd`) because the candidate was still versioned 5.8.1.

## Breaking changes

- **Preload physics before synchronous browser calls.** If you call `physics.world()` or `physics.worldFromScene(...)` from the standard browser entry, await the root `preloadPhysics()` first, or use the corresponding `worldAsync` / `worldFromSceneAsync` method. With the optional Rapier peer installed, the previous default entry initialized it during module evaluation; the browser entry now loads it on demand. This does not change the Node default or make Rapier a required peer. If you already await `ensurePhysics()` from `@aura3d/engine/physics` under the standard browser condition, that call also makes the root ready.
- **Update custom compute implementations.** TypeScript objects, classes and test doubles implementing `AuraComputeSurface` now need a `dispatchIndirect` method. The built-in `app.compute` supplies it. Existing direct calls to `dispatch` do not need to change. If your custom implementation cannot dispatch indirectly, reject that call explicitly; do not silently do nothing.
- **Handle absent environment background rotation.** After guarding against `background === false`, check for `undefined` before using `background.rotation`. Use `background.rotation ?? 0` if your consumer needs to retain the previous numeric fallback. When authoring an explicit zero rotation, pass it as `rotation: 0` rather than relying on inference.

## Compatible additions

- Existing `lines.segments` calls still accept the thin-line options; `width` and `worldUnits` opt into a wide stroke. Existing custom geometry specs still work without `tangents`.
- Existing `app.precompile(snapshot)` calls still work. Callers can also supply precompile options. `pendingProgramDraws` is optional in renderer diagnostics, and the runtime node `materials` handle is optional.
- `ShapePath.toShapes` still accepts the optional boolean and now also accepts a fill-rule object. `frameCorners` still accepts the optional boolean and now accepts an options object.
- Asset import preflight accepts optional routing metadata and header bytes. Its new fields report the selected parser and header findings when available; they do not guarantee that an asset loads. The browser `@aura3d/engine/assets` entry also exposes `AudioLoader`.

## Compatibility evidence

| Disposition | API change | Source commit and location at the candidate SHA |
| --- | --- | --- |
| Breaking for browser callers | The root's synchronous physics path now uses a provider that throws before preload. The `./physics` conditions went from `["default"]` to `["types","browser","import","default"]`: the browser now selects the wrapper instead of the old eager adapter, while the Node import and fallback targets remain the old path. The condition-order finding is real; it is not a duplicate declaration finding. | `269c59214836c76dc8f129254ad92c01aeb8e087`, `packages/engine/src/public/browser-physics-access.ts:5`, `packages/engine/src/agent-api/physics/PhysicsWorldProvider.ts:81`; `6d3c7523bee8716eddef4989f51bc603e1ef2e84`, `package.json:64`, `packages/engine/src/public/browser-physics.ts:7` |
| Breaking for implementers | `AuraComputeSurface.dispatchIndirect` is required. An object satisfying the 5.8.1 interface without that member cannot satisfy the new interface; that also affects manually implemented `AuraApp.compute`. | `f338078fb3cddce815df8772e31c46ecadcf02cd`, `packages/engine/src/agent-api/nodes/compute.ts:70`, `packages/engine/src/agent-api/nodes/types/runtime.ts:552` |
| Breaking for output readers | The non-false branch of `AuraEnvironmentSourceResolution.background` no longer guarantees a number at `rotation`. The explicit-environment compiler now omits the property if not authored. | `947c352354b2a94b3cf97bf0f3ab64573919f932`, `packages/engine/src/contracts/environment.ts:15`, `packages/engine/src/agent-api/compiler/environment.ts:438` |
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

Recommend 6.0.0 if the browser physics change is retained. If preserving compatibility is the priority, restore eager behavior for the existing browser contract and offer lazy physics through an opt-in entry; also review preserving the old compute interface for implementers and retaining numeric resolved background rotation for output readers. These are product decisions, not changes to make in the diff tool. The release decision is pending; no package version was changed.

## Packed verification

The lead reported that packed run `r187-f973a973-packed-a-r2` at `f973a97352dd035cb2ab63bd8a382c45c6f06086` passed the public API contract but failed the patch diff: 678 breaking findings, 0 declaration diagnostics, 0 runtime diagnostics, runtime exports verified. Of those findings, 635 had identical printed declarations, and 43 did not. The table above records source-confirmed changes, not all 43 packed rows. The full JSON and packed archives were unavailable in this checkout. A rerun is required to measure the effect of declaration attribution and complete the inventory. Release qualification against published 5.8.1 also requires the integrated candidate to carry the chosen new release version.
