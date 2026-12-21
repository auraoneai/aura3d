# Guessable API: three.js names and what Aura3D does with them

Coding models trained on three.js reach for three.js names. Aura3D handles each guess in one of three ways:

- **accepted**: the three.js spelling is a real option or method with the three.js meaning;
- **alias**: the three.js spelling compiles to the same node as the Aura3D spelling;
- **reported**: the builder drops the key and records an `OPTION_IGNORED` note that names the Aura3D spelling.

The idiom-by-idiom port table is [`threejs-to-aura3d.md`](threejs-to-aura3d.md). Every Aura3D line in it is type-checked in [`recipes-src/translation-table.check.ts`](recipes-src/translation-table.check.ts).

## How unknown options are reported

Builders (primitives, `model`, `instances`, `effects`, `interactions`, `lights.*`, `material.pbr` and `material.metal`) check option keys. An unknown or three.js-only key becomes an `OPTION_IGNORED` note that ends with `Did you mean "x"?` when a known three.js name or a close spelling (edit distance with transpositions) matches a valid key. On a mounted app the note appears as an `option-ignored` degradation in `app.diagnostics()`. A strict mount (the `A3D_QR_STRICT` flag) throws on it. Nothing throws at build time.

Source: `packages/engine/src/agent-api/nodes/optionDiagnostics.ts` (`THREE_OPTION_HINTS`, `normalizeThreeMaterialAliases`).

## Option and builder names

| three.js guess | Aura3D | How |
|---|---|---|
| `PlaneGeometry(w, h)` as `primitives.plane({ size: [w, h] })` | `size: [w, 1, d]` | alias: `[w, d]` means the same |
| `mesh.rotation.set(x, y, z)` as builder `.rotation(x, y, z)` | `.rotate(x, y, z)` | alias |
| `castShadow` on a mesh | `castShadow` | accepted on primitives and `model()` |
| `receiveShadow` | `receiveShadow` | accepted |
| `light.castShadow = true` as `lights.directional/point/spot({ castShadow: true })` | `shadow: true` | alias |
| `HemisphereLight(sky, ground)` as `lights.hemisphere({ color })` | `skyColor` | alias; `setLight({ skyColor })` is also accepted |
| `side: DoubleSide` as `side: "double"` | `doubleSided: true` | alias; `side: "back"` draws back faces only |
| `metalness` | `metallic` | accepted; both names are read |
| `transparent`, `depthTest`, `depthWrite`, `flatShading`, `wireframe` on `material.pbr` | same names | accepted with the three.js meaning |
| `map`, `normalMap`, `aoMap` | `texture`, `normal`, `occlusionMap` | reported |
| `vertexColors: true` | geometry `colors`, `instances.*({ colors })`, or `vertexColors: "auto" \| "on" \| "off"` | reported (the boolean); the three-state value is accepted |
| `fogDensity`, `fieldOfView`, `colour`, `lookat` | `density`, `fov`, `color`, `lookAt` | reported with the suggestion |
| `MeshStandardMaterial` as `material.standard(...)` | `material.pbr(...)` | alias |
| `MeshBasicMaterial`, `MeshLambertMaterial`, `MeshPhongMaterial` | `material.basic`, `material.lambert`, `material.phong` | accepted |
| `new FogExp2(color, density)` | `effects.fog({ color, density })` | a scene node; a density-only fog is exponential-squared |
| `OrbitControls.autoRotate` | `camera.orbit({ autoRotate })` | accepted |
| `renderer.toneMapping = ACESFilmicToneMapping` | `createAuraApp(..., { output: { toneMapping: "aces" } })`, or the look preset's output | see below |

## Runtime handle methods

Handles come from `app.nodes.require(id)` on a node built with `.runtime({ id, mutable: true })`.

| three.js guess | Aura3D | How |
|---|---|---|
| `light.intensity = v` | `handle.setIntensity!(v)` | alias for `setLight({ intensity })` on lights; on other node kinds it throws a `RangeError` naming `setEmissive(color, intensity)` |
| `mesh.material.color.set(c)`, `light.color.set(c)` | `handle.setColor!(c)` | alias: `setLight({ color })` on lights, `setMaterial({ ...material, color })` on primitives and instances |
| `mesh.material.opacity = a`, `mesh.material.emissive.set(c)` | `handle.setOpacity!(a)`, `handle.setEmissive!(c, intensity?)` | alias through `setMaterial`; throws on lights |
| any of the above on a `model(...)` or a shader material | `model(asset, { material })` / `handle.materials`, or `handle.setUniform(name, value)` | throws `HANDLE_METHOD_UNSUPPORTED` naming the call to use; never a silent no-op |

The four setters are optional in the handle type and present on every handle the engine returns, hence the `!`. Source: `packages/engine/src/agent-api/app/handleAliases.ts`.

## Tone-mapping names

`createAuraApp({ output })`, `renderer.output` and `app.output.setOutput` accept three.js and same-meaning spellings (`"aces-filmic"`, `ACESFilmicToneMapping`, `AgX`, `NoToneMapping`, ...) and map them to an operator. The operators are `none`, `linear`, `reinhard`, `aces`, `agx`, `neutral`, `cineon` and `custom`. Any other name throws `TONE_MAPPING_UNKNOWN` and lists them; `filmic` and `uncharted2` also throw, because they are post-process curves, not output operators. The TypeScript type lists only the canonical names, so typed code still gets a compile error for `"aces-filmic"`. Source: `packages/engine/src/agent-api/app/toneMappingNames.ts`.

## Names that are not three.js classes

Aura3D keeps its declarative API and has no class aliases for `Mesh`, `Object3D`, `Group`, `Raycaster` or `AnimationMixer`. Use `primitives.*` or `model(assets.x)` for meshes, `group(name, children, options)` for hierarchy (children are readonly; add them with `.add()` or `.addMany()`), `raycast` / `raycastFirst` for picking, and `handle.play(clip, { crossFade })` for GLB clips. Orbit cameras are `camera.orbit` with `interactions.orbit({ target: "<node name>" })`; `createOrbitRig` and `bindOrbitPointer` exist at the root for a hand-driven orbit rig.

## Tests and evidence

- `tests/unit/agent-api/guessable-api-aliases.test.ts`: one equivalence test per alias (identical node JSON) plus the suggestion tests.
- `tests/unit/agent-api/guessed-names-n7.test.ts`: the runtime setters equal `setLight` / `setMaterial`, every refusal names the native call, `material.standard` equals `material.pbr`, and the tone-mapping aliases and errors.
- The transcript harvests that chose these names and the pixel comparisons of canonical against alias spellings: `evidence/guessable-api-515/` and `evidence/guessed-names-n7/`. The full earlier write-up, with counts per guess, is archived at [`../archive/agents/guessable-api.md`](../archive/agents/guessable-api.md).
