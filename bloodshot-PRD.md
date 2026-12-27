# Bloodshot Ports: Film QA, MPM Colliders and Materials, Sobol Path Tracing, Fluid Surfacing and Mesh Bevel — AI-Agent Handoff PRD

> **Execution Policy:** Authorized for immediate autonomous product code implementation (`CODE_COMPLETE_GO`).
> **Blueprint Discipline:** Treat this PRD as a read-only engineering blueprint during execution. Do not commit status-table churn or add new checkboxes/work packages mid-run (frozen denominator: `WP-1` to `WP-6`).

**Source:** [`anomalyco/bloodshot`](https://github.com/anomalyco/bloodshot) @ `baa2af82c298f7a27392a685859ac8e31ad136bf` (MIT, Copyright (c) 2026 Anomaly). It is an offline film renderer written in its own language, Blood, with Metal and C backends. The source was read, not run.
**Target:** Aura3D 6.6.2 at `0df03a4d3a`: `@aura3d/cli`, `@aura3d/physics`, `@aura3d/rendering`, `@aura3d/engine` and the `animation-studio` template.

---

## 1. Executive Summary & Autonomous Decisions

**Objective.** Re-implement five techniques from Bloodshot, plus one small mesh tool, in Aura3D's own TypeScript, WGSL and GLSL. Nothing is vendored.

| # | Feature | What a user gets | Work package |
| :--- | :--- | :--- | :--- |
| 1 | Film QA | `aura3d film qa out.mp4` finds unsafe flashing, black or frozen spans, one-frame pops and bad loop seams. `aura3d render take` runs it on every film it encodes. | `WP-1` |
| 2 | MPM colliders | Wheels, feet and shovels push sand, snow and mud inside the solver, with friction, on WebGPU and CPU. | `WP-2` |
| 3 | MPM materials | Wet sand that holds a shape, several materials in one simulation, and automatic substeps. | `WP-2` |
| 4 | Sobol sampling | An opt-in path-tracing sampler intended to reach a clean image in fewer samples. | `WP-3` |
| 5 | Fluid surface and whitewater | `physics.fluidSurface` draws a fluid as a liquid mesh; `physics.whitewater` adds spray, foam and bubbles. | `WP-4` |
| 6 | Mesh bevel | `bevelAuraMesh` rounds the sharp edges of any closed mesh. | `WP-5` |

### Decisions

1. **Port techniques, not code.** Blood, Metal and C sources are not copied into the repo. Each new file names the paper it follows, and `WP-6` adds Bloodshot to the third-party notices.
2. **Existing behaviour does not change by default.** Fixed substeps (4), `"sand"`, the `"random"` path-trace sampler and `physics.particleFluids` keep their current results. There are three intended exceptions: `render take` now checks its output, the studio flash gate gets stricter, and MPM particles meet simple colliders inside the solver.
3. **The studio already has a flash gate; extend it.** `scripts/qc-broadcast.ts` in the template has `WcagFlashTracker` (gate 6) and a sampled dHash motion check (gate 3). The tracker only counts flashes covering 25% of the **whole frame**. WCAG 2.3.1 also covers 25% of a 341×256 window on a 1024×768 display, which is about 2.8% of the frame. The new scanner checks both.
4. **Flash violations fail; picture-health findings warn.** Black, dark, frozen, pop and seam findings can be deliberate, so they fail only with `--strict`. A passing scan is evidence, not a safety certification, and no copy may claim otherwise.
5. **The scanner exists twice, byte for byte.** The template is a standalone project pinned to published packages and cannot import unpublished CLI code. A unit test fails if the two copies differ.
6. **Colliders are resolved on the grid.** Today `collidePointSet` corrects particles after the step, and on WebGPU only when a readback has landed. The solver will take up to 16 spheres, boxes and capsules. Mesh, hull and other shapes keep the existing particle pass.
7. **Two-way coupling keeps its current path.** With `coupling.twoWay` the solver receives no colliders and `collidePointSet` still applies the impulses, as `DeformableSimDriver` does.
8. **Keep Aura3D's stiffness scale.** Bloodshot uses SI values (sand at 3.0e5 Pa) with up to 256 substeps in f64. Ours is a real-time f32 solver (sand at 240) with a stress cap. Port the rules, not the constants.
9. **The Sobol sampler ships opt-in.** `sampler: "sobol"` is new and `"random"` stays the default. Phase B flips the default only if real-GPU measurements meet the threshold there.
10. **No blue-noise mask in this PRD.** Bloodshot's 128×128×64 mask suits a few samples per pixel with a temporal filter. Our tracer accumulates a running mean, and a 1 MB table is a poor trade for a web engine.
11. **Fluid surfacing gets its own builder.** `physics.particleFluids` is in `physics-core.ts`, which every app loads. New solvers go through `physicsExtensions.ts`, the file that exists to keep them out of the core bundle.
12. **Fluid surfacing is CPU-only and for small scenes.** The PBF solver is already CPU-only with 1,024 particles by default. MPM surfacing would need GPU meshing and is separate work.

---

## 2. Current Codebase State & Architecture

| Area | Path : symbol | State today |
| :--- | :--- | :--- |
| Take export | `packages/aura3d-cli/src/commands/renderTake.ts:runRenderTakeCommand` | Encodes a captured frame directory; `ok` is ffmpeg's exit code. The film is never inspected. |
| CLI registration | `packages/aura3d-cli/src/commands/registry.ts`, `packages/aura3d-cli/src/contracts/commands.ts:registerCliCommand` | Commands self-register; a duplicate name throws. |
| Studio QC | `packages/create-aura3d/templates/animation-studio/scripts/qc-broadcast.ts:WcagFlashTracker`, `analyzeVideoFlashSafety` | 160×90 decode, whole-frame area only. |
| MPM solver | `packages/physics/src/gpu/MlsMpmContinuum.ts:MlsMpmSolver`, `MLS_MPM_WGSL` | Domain walls only, one material per solver, fixed `substeps`. Uniform block is 144 bytes; `flags.zw` are unused. |
| MPM builder | `packages/engine/src/agent-api/nodes/gpuPhysicsPack.ts:physicsMpm` | Uses the generic `ParticleSimDriver`. |
| Sim collision | `packages/engine/src/agent-api/physics/simDrivers.ts:analyticColliders`, `collidePointSet`, `gpuCollides` | `analyticColliders` returns `undefined` if any solid collider in the world is not a sphere, box or capsule, or if there are more than the limit. It carries no velocity or friction. |
| Precedent | `packages/physics/src/gpu/NeuralDeformables.ts:setWorldColliders`, `world_collider_distance` | Deformables already collide with up to 16 analytic shapes in WGSL. Follow this pattern. |
| Path tracer | `packages/engine/src/agent-api/pathtrace/shaders.ts` (WGSL), `packages/rendering/src/shaders/engine/PathTrace.glsl.ts` (GLSL) | All draws come from `ptRand(seed)`. `counts.zw` are unused. |
| Tracer options | `packages/rendering/src/pathtracing/WebGpuPathTracer.ts:createPathTracerConfig`, `packages/engine/src/agent-api/pathtrace/state.ts:AuraPathTraceNodeSpec`, `packages/engine/src/agent-api/compiler/pathTrace.ts:resolvePathTraceSettings` | Options flow through these three to the runtime. |
| Particle fluid | `packages/physics/src/fluids/PbfParticleFluids.ts:PbfFluidSolver` | Exposes `positions`, `velocities`, `count` and `smoothingRadius`. Drawn as round points. |
| Isosurface | `packages/rendering/src/world/sdf/WebGpuMarchingCubes.ts:extractMarchingCubesMesh` | Takes any sampler function; interior is `f < isoLevel`; dense cubic grid. |
| Mesh drivers | `packages/engine/src/agent-api/physics/simDrivers.ts:MeshSimDriver` | Calls `setGeometry` when topology changes. |
| Mesh tools | `packages/engine/src/agent-api/geometry/MeshModifiers.ts`, public entry `packages/engine/src/public/geometry-tools.ts` | Simplify, split, tessellate and deform. Bevels exist only for specific shapes (boxes, extrusions, prefabs). |

**Runtime constraints**
- `@aura3d/physics` depends only on `@aura3d/math` and `@aura3d/physics-rapier`. It must not import rendering, so meshing is joined in the engine.
- The CPU step and `MLS_MPM_WGSL` are line-by-line ports of each other. Every solver change lands in both.
- The WebGL2 and WebGPU trace kernels must stay the same algorithm.
- WebGL2 GLSL has no `bitfieldReverse`. WGSL has `reverseBits`.
- Playwright, GPU captures and heavy builds run remotely, never on this Mac.

---

## 3. Interface Contracts

### 3.1 Film QA (`WP-1`)

```ts
export interface FilmQaOptions {
  readonly maxFlashesPerSecond?: number;   // default 3 (integer >= 0)
  readonly loop?: boolean;                 // default false: compare last frame to first
  readonly strict?: boolean;               // default false: health findings also fail
  readonly holds?: readonly { readonly startSeconds: number; readonly endSeconds: number }[];
}
export interface FilmQaBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number } // source pixels
export interface FilmFlashSpan {
  readonly kind: "general" | "saturated-red";
  readonly scope: "full-frame" | "local-window" | "small-patch";
  readonly startFrame: number;
  readonly endFrame: number;
  readonly peakFlashesPerSecond: number;
  readonly peakAreaFraction: number;
  readonly box: FilmQaBox;
  readonly violation: boolean;             // small-patch is always a warning
}
export interface FilmFrameSpan { readonly startFrame: number; readonly endFrame: number; readonly frames: number }
export interface FilmQaReport {
  readonly schema: "aura3d.film-qa/1";
  readonly source: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frames: number;
  readonly passed: boolean;
  readonly flash: { readonly peakGeneral: number; readonly peakRed: number; readonly spans: readonly FilmFlashSpan[] };
  readonly blackHeadFrames: number;
  readonly blackTailFrames: number;
  readonly darkSpans: readonly FilmFrameSpan[];
  readonly frozenSpans: readonly FilmFrameSpan[];
  readonly pops: readonly { readonly frame: number; readonly ratio: number; readonly box: FilmQaBox }[]; // first 64
  readonly popCount: number;
  readonly seam?: { readonly stepRatio: number | null; readonly ok: boolean }; // null = jump between still neighbours
  readonly warnings: readonly string[];
}
export class FilmScanner {
  constructor(width: number, height: number, fps: number, options?: FilmQaOptions,
    sourceSize?: { readonly width: number; readonly height: number });
  push(rgb: Uint8Array): void;             // tightly packed sRGB RGB8; throws RangeError on a wrong length
  finish(source: string): FilmQaReport;
}
```

**Commands**

```text
aura3d film qa <video|frames-dir> [--fps 60] [--max-flashes 3] [--loop] [--strict] [--hold 2..3.5]... [--json]
aura3d render take ... [--no-qa] [--qa-loop]
```

| Exit code (`film qa`) | Meaning |
| :--- | :--- |
| `0` | Passed (warnings may be present) |
| `1` | Flash violation, or any health finding with `--strict` |
| `2` | Bad arguments, missing input, missing `ffmpeg`/`ffprobe`, or a decode error |

`--fps` is required for a frame directory and rejected for a video. `RenderTakeReport` gains `qa?: FilmQaReport` and `qaSkippedReason?: string`.

### 3.2 MPM (`WP-2`)

```ts
export type MlsMpmMaterialPreset = "snow" | "sand" | "jelly" | "ink" | "mud" | "wet-sand"; // wet-sand = id 5, appended last
export const MLS_MPM_MAX_COLLIDERS = 16;
export interface MlsMpmCollider {
  readonly shape: "sphere" | "box" | "capsule";
  readonly position: MpmVec3;
  readonly rotation: readonly [number, number, number, number]; // xyzw
  readonly dimensions: MpmVec3;             // sphere: r; box: half extents; capsule (local Y): r, half height
  readonly linearVelocity?: MpmVec3;        // default 0
  readonly angularVelocity?: MpmVec3;       // rad/s, default 0
  readonly friction?: number;               // Coulomb, >= 0, default 0.5
}
// MlsMpmMaterialProperties gains: readonly cohesion: number  (0 for the five existing presets)
// MlsMpmOptions.substeps becomes: number | "auto"             (default stays 4)
// MlsMpmStepMetrics gains:        readonly substeps: number
// MlsMpmSolver gains:
//   setColliders(colliders: readonly MlsMpmCollider[]): void
//   readonly materialIds: Uint8Array
//   addParticle / emitBlock / emitSphere: optional trailing material?: MlsMpmMaterialPreset
// PhysicsMpmOptions.substeps and AuraMpmNodeBuilder.emitBlock / emitSphere expose the same additions.
```

**Uniform layout.** Bytes 0–143 keep today's order, so existing readers stay valid.

| Bytes | Content |
| :--- | :--- |
| 0–143 | Unchanged, except `flags.z` = collider count |
| 144–431 | `materials: array<vec4<f32>, 18>`: 6 materials × 3 (`mu, lambda, hardening, bulk` / `critCompression, critStretch, yieldStress, consistency` / `flowIndex, alphaDp, cohesionStrain, viscosityCap`) |
| 432–1711 | `colliders: array<vec4<f32>, 80>`: 16 colliders × 5 (`position, shape` / `rotation` / `dimensions, friction` / `linearVelocity, 0` / `angularVelocity, 0`) |

`MLS_MPM_UNIFORM_BYTES` becomes `1712`. The per-particle material id goes in the free `w` of `deformRows[i * 3]`, so there are no new storage bindings.

### 3.3 Path-trace sampler (`WP-3`)

```ts
export type PathTraceSampler = "random" | "sobol";
// PathTracerOptions.sampler?: PathTraceSampler   (default "random"; anything else throws RangeError)
// PathTracerDescriptor, AuraPathTraceNodeSpec and ScenePathTracerSettings: readonly sampler: PathTraceSampler
```

`counts.z` is `1` for Sobol and `0` for random on both backends.

### 3.4 Fluid surface and whitewater (`WP-4`)

```ts
// @aura3d/physics
export interface ParticleSurfaceOptions {
  readonly resolution?: number;             // cells on the longest axis, integer [16, 96], default 48
  readonly smoothingRadius?: number;        // default 2 x particle spacing hint, supplied by the builder
  readonly isoLevel?: number;               // (0, 1], default 0.5
  readonly centerSmoothing?: number;        // [0, 1], default 0.9
  readonly maxStretch?: number;             // >= 1, default 4
}
export class ParticleSurfaceField {
  constructor(bounds: PbfBounds, options: ParticleSurfaceOptions & { readonly smoothingRadius: number });
  readonly bounds: PbfBounds;               // cube containing the padded solver bounds
  readonly resolution: number;
  update(positions: Float32Array, count: number): void;
  readonly sample: (x: number, y: number, z: number) => number; // < 0 inside
}
export interface WhitewaterOptions {
  readonly maxParticles?: number;           // [1, 65536], default 4096
  readonly smoothingRadius?: number;        // default: the source solver's
  readonly trappedAir?: readonly [number, number];   // default [5, 20]
  readonly waveCrest?: readonly [number, number];    // default [2, 8]
  readonly kineticEnergy?: readonly [number, number]; // default [0.5, 12.5], J/kg
  readonly emission?: number;               // rate multiplier, default 1
  readonly lifetimeSeconds?: number;        // foam, default 3; spray x 2/3, bubbles x 5/6
  readonly gravity?: number;                // default 9.81
  readonly seed?: number;                   // default 1
}

// @aura3d/engine
physics.fluidSurface(options?: PhysicsFluidSurfaceOptions): AuraFluidSurfaceNodeBuilder;
physics.whitewater(options: PhysicsWhitewaterOptions): AuraWhitewaterNodeBuilder; // options.source: { readonly solver: PbfFluidSolver }
```

`PhysicsFluidSurfaceOptions` is the PBF options (`maxParticles`, `bounds`, `viscosity`, `smoothingRadius`, `restDensity`, `gravity`), `AuraSimDriveOptions`, `surface?: ParticleSurfaceOptions`, `maxUpdatesPerSecond?` (default 30), `material?`, `name?` and `position?`. The builder exposes `solver`, `step(dt)` and `emitBlock(...)`, like `AuraParticleFluidsNodeBuilder`.

### 3.5 Mesh bevel (`WP-5`)

```ts
export interface AuraMeshBevelOptions {
  readonly width: number;                   // > 0, clamped to 45% of the shortest sharp edge
  readonly segments?: number;               // integer [1, 16], default 1
  readonly creaseAngle?: number;            // radians in (0, PI), default PI / 6
}
export function bevelAuraMesh(source: AuraCustomGeometrySpec, options: AuraMeshBevelOptions): AuraMeshModifierResult;
```

`AuraMeshModifierDiagnostic.code` gains `"edges-beveled"`.

---

## 4. File-by-File Breakdown

`STUDIO` stands for `packages/create-aura3d/templates/animation-studio`.

| File | Action | Owner | Change |
| :--- | :--- | :--- | :--- |
| `packages/aura3d-cli/src/film-qa/scanner.ts` | CREATE | `WP-1` | `FilmScanner` and report types. No imports, so it can be copied. |
| `packages/aura3d-cli/src/film-qa/decode.ts` | CREATE | `WP-1` | `ffprobe` probe, streaming `ffmpeg` decode, frame-directory input, `scanFilm` |
| `packages/aura3d-cli/src/film-qa/command.ts` | CREATE | `WP-1` | Argument parsing, text and JSON output, exit codes |
| `packages/aura3d-cli/src/commands/film/index.ts` | CREATE | `WP-1` | Registers `film qa` |
| `packages/aura3d-cli/src/commands/registry.ts` | MODIFY | `WP-1` | Import `./film/index.js` |
| `packages/aura3d-cli/src/commands/renderTake.ts` | MODIFY | `WP-1` | Scan the encoded film; `--no-qa`, `--qa-loop`; report fields |
| `packages/aura3d-cli/src/commands/v64.ts` | MODIFY | `WP-1` | Print the QA result for `render take` |
| `STUDIO/src/qc/film-scanner.ts` | CREATE | `WP-1` | Byte-identical copy of `scanner.ts` |
| `STUDIO/scripts/qc-broadcast.ts` | MODIFY | `WP-1` | Gate 6 also runs `FilmScanner` |
| `tests/unit/aura3d-cli/film-qa.test.ts` | CREATE | `WP-1` | Scanner, command and copy-identity tests |
| `STUDIO/tests/film-scanner.test.ts` | CREATE | `WP-1` | Gate 6 local-window test |
| `packages/physics/src/gpu/MlsMpmContinuum.ts` | MODIFY | `WP-2` | Colliders, cohesion, per-particle material, auto substeps (CPU and WGSL) |
| `packages/engine/src/agent-api/physics/simDrivers.ts` | MODIFY | `WP-2` | `splitAnalyticColliders` with domain filter, velocity and friction |
| `packages/engine/src/agent-api/nodes/gpuPhysicsPack.ts` | MODIFY | `WP-2` | `MpmSimDriver`; builder options and emit arguments |
| `tests/unit/physics/mls-mpm-colliders.test.ts` | CREATE | `WP-2` | Collider and driver tests |
| `tests/unit/physics/mls-mpm-materials.test.ts` | CREATE | `WP-2` | Cohesion, mixed materials, auto substeps |
| `tests/unit/physics/gpu-neural-mpm-avbd.test.ts` | MODIFY | `WP-2` | The preset-list assertion gains `"wet-sand"` (intended API change) |
| `packages/rendering/src/pathtracing/sobolSampler.ts` | CREATE | `WP-3` | TypeScript reference, `PT_SOBOL_WGSL`, `PT_SOBOL_GLSL` |
| `packages/rendering/src/shaders/engine/PathTrace.glsl.ts` | MODIFY | `WP-3` | Sampler functions and dimension mapping |
| `packages/rendering/src/shaders/engine/index.ts` | MODIFY | `WP-3` | Export the WGSL sampler for the engine kernel |
| `packages/rendering/src/pathtracing/WebGpuPathTracer.ts` | MODIFY | `WP-3` | `sampler` option and validation |
| `packages/engine/src/agent-api/pathtrace/shaders.ts` | MODIFY | `WP-3` | Same mapping in WGSL |
| `packages/engine/src/agent-api/pathtrace/runtime.ts` | MODIFY | `WP-3` | Write `counts.z` on both backends |
| `packages/engine/src/agent-api/pathtrace/state.ts` | MODIFY | `WP-3` | `sampler` on the node spec |
| `packages/engine/src/agent-api/compiler/pathTrace.ts` | MODIFY | `WP-3` | `sampler` in resolved settings |
| `packages/engine/src/agent-api/packs/frontierSystems.ts` | MODIFY | `WP-3` | Pass `sampler` into the spec; doc comment |
| `tests/unit/rendering/path-trace-sampler.test.ts` | CREATE | `WP-3` | Stratification, error and shader compile tests |
| `packages/physics/src/fluids/ParticleSurface.ts` | CREATE | `WP-4` | `ParticleSurfaceField` |
| `packages/physics/src/fluids/Whitewater.ts` | CREATE | `WP-4` | `WhitewaterSolver` |
| `packages/physics/src/index.ts` | MODIFY | `WP-4` | Export both |
| `packages/physics/src/solverless.ts` | MODIFY | `WP-4` | Export both |
| `packages/engine/src/agent-api/packs/fluidSurfacing.ts` | CREATE | `WP-4` | The two builders and their drivers |
| `packages/engine/src/agent-api/nodes/physicsExtensions.ts` | MODIFY | `WP-4` | Add `fluidSurface` and `whitewater` |
| `tests/unit/physics/fluid-surface.test.ts` | CREATE | `WP-4` | Field, mesh and driver tests |
| `tests/unit/physics/whitewater.test.ts` | CREATE | `WP-4` | Emission and advection tests |
| `packages/engine/src/agent-api/geometry/MeshBevel.ts` | CREATE | `WP-5` | `bevelAuraMesh` |
| `packages/engine/src/agent-api/geometry/MeshModifiers.ts` | MODIFY | `WP-5` | New diagnostic code |
| `packages/engine/src/public/geometry-tools.ts` | MODIFY | `WP-5` | Export function and options |
| `tests/unit/geometry/mesh-bevel.test.ts` | CREATE | `WP-5` | Bevel tests |
| `tools/third-party-notices/sources.json` | MODIFY | `WP-6` | Bloodshot project and file group |
| `STUDIO/asset-licenses.md` | MODIFY | `WP-6` | Credit the scanner |
| `docs/agents/effects-and-scene-kits.md` | MODIFY | `WP-6` | MPM colliders and materials, fluid surface, whitewater |
| `docs/animation-studio/quality-and-limitations.md` | MODIFY | `WP-6` | Flash gate scope and limits |
| `CHANGELOG.md` | MODIFY | `WP-6` | Unreleased entry; no version bump |

Generated files (`THIRD_PARTY_NOTICES.md` copies, `docs/api/cli-reference.md`, `docs/agents/api-signatures.md`, skill copies) change only through their scripts in `WP-6`.

---

## 5. Implementation Tasklist

**Wave 1 (parallel, disjoint files):** `WP-1`, `WP-2`, `WP-3`, `WP-4`, `WP-5`.
**Wave 2:** `WP-6`.
If capacity is limited, work in number order: `WP-1` has the best value for the least risk, and `WP-4` is the largest.

### `WP-1`: Film QA

**Scanner.** Reference: `src/verify/picture/picture_qa.blood`, `flicker_qa.blood` and `seam_qa.blood`.

1. Average each frame in linear RGB onto a grid of at most 64×48 cells. Relative luminance is `0.2126 R + 0.7152 G + 0.0722 B`.
2. **General flash.** Track each cell's running minimum and maximum luminance. A transition is a change of at least 0.10 from the last extreme where the darker state is below 0.80. After a transition the opposite direction must follow before the next one counts.
3. **Saturated red.** Use `max(0, (R − G − B) × 320)`. A transition is a change of at least 20 where either state has `R / (R + G + B) >= 0.8`.
4. Keep a one-second ring of transitions per cell. A cell's rate is `min(up, down)` in that window. A cell violates when its rate is **greater than** `maxFlashesPerSecond`.
5. **Area.** Report `full-frame` when violating cells reach 25% of the grid. Otherwise slide a window of 341/1024 × 256/768 of the grid, using a summed-area table, and report `local-window` at 25% of it or `small-patch` (warning) at 2%. Merge consecutive frames of the same kind and scope into one span.
6. **Health.** Black: mean luminance ≤ 0.002 and peak ≤ 0.02, warned at 15 or more frames at the head or tail. Dark: mean ≤ 0.015 and peak ≤ 0.10 for 10 or more frames. Frozen: mean linear RGB difference ≤ 0.0005 for 30 or more frames, excluding `holds`.
7. **Pops.** On a 32×18 grid in sRGB 0–1, compare each frame with the mean of its neighbours. Flag a patch when the difference is at least 0.04 and at least 3 times `0.5 × |next − previous| + 0.01`. A clean cut does not trigger this.
8. **Seam** (`loop`). Compare the last→first step with the mean of the steps on either side of it; `ok` when the ratio is at most 2. Below 4 frames, omit `seam` and add a warning.

**Decode.**

9. Probe size and frame rate with `ffprobe`. Stream `rgb24` frames from `ffmpeg` through a pipe, scaled down to at most 512 pixels wide with aspect kept. Never buffer the whole film. Boxes are reported in source pixels.
10. Use `-fps_mode passthrough`. If `r_frame_rate` and `avg_frame_rate` differ by more than 1%, warn that a variable frame rate makes flash rates approximate.
11. For a directory, take `.png` files in natural numeric order and decode them with the existing `decodePng`. Reject mixed sizes and an empty directory.

**Integration.**

12. `render take`: after a successful encode, scan `mp4Out` unless `--no-qa`. `ok` becomes "encoded and QA passed". On a flash violation set `error` to the first span's time and scope and keep the MP4 for inspection. `exitCode` stays ffmpeg's. If the scan cannot run, set `qaSkippedReason` and print it; do not report a pass. Dry runs are unchanged.
13. Studio gate 6: run `FilmScanner` beside `WcagFlashTracker` on the same decode. The gate passes only if both pass. Add an optional `spans` field to `WcagFlashResult` and leave the `aura3d.broadcast-qc/1.2` schema name alone.

**Tests** (synthetic frames, no video files): 3 flashes per second pass and 4 fail; a full-frame flash; a flash in one patch covering 5% of the frame that `WcagFlashTracker` passes and `FilmScanner` fails; saturated red; a cut is not a pop; a one-frame flash is a pop; frozen span with and without a hold; loop seam good and bad; wrong buffer length throws; the two scanner copies are identical.

### `WP-2`: MPM colliders, materials and substeps

**Colliders.** Reference: `src/sim/mpm/solver.blood` and `world.blood`; Stomakhin et al. 2013.

1. Add `setColliders`. Validate count, finite values, positive dimensions and `friction >= 0`; normalise rotations. Throw `RangeError` on bad input. Colliders persist until replaced.
2. In the grid update, after gravity and before the wall rules, for each collider containing the node:
   - `vc = linearVelocity + angularVelocity × (node − position)`, `vr = v − vc`, `vn = dot(vr, n)`.
   - If `vn >= 0`, leave the node alone.
   - Otherwise take `vt = vr − vn n`. If `|vt| <= friction × −vn` set `v = vc`; else set `v = vc + vt × (1 − friction × −vn / |vt|)`.
3. In the gather step, after advection and before domain containment, push particles inside a collider to its surface and apply the same velocity rule.
4. Reuse the sphere, box and capsule distance maths of `world_collider_distance`. Keep the CPU and WGSL versions equivalent.
5. `splitAnalyticColliders(world, transform, limit, domain)` returns `{ analytic, complete }`. Skip sensors and colliders whose bounds miss the solver's domain; add velocity and friction in the solver's space; set `complete: false` for an unsupported shape or when the limit is exceeded. Leave `analyticColliders` and its deformable caller unchanged.
6. Add `MpmSimDriver extends ParticleSimDriver`. Before each step it calls `setColliders`. If the split is complete, the particle pass is skipped on both backends; if not, it still runs as today. With `collide: false` or `twoWay: true`, set no colliders.
7. Velocity source: `body.velocity` and `body.angularVelocity` for dynamic bodies, zero for static ones, and the pose change since the last frame for kinematic ones. Treat the first frame, and any move larger than the domain, as zero velocity so a teleport does not launch material.

**Materials.**

8. Store a material id per particle, written on emit. The default is the solver's `material`. In WGSL, read it from `deformRows[i * 3].w` and **preserve it** when the scatter step rewrites that row; today it writes `0.0`.
9. Read constitutive parameters from the material table instead of the solver-wide scalars. Default particle mass uses the particle's own density. Floor friction stays based on the solver's primary `material`.
10. Cohesion for sand-type materials (Klar et al. 2016): `shift = clamp(3 c cos φ / ((3λ + 2μ) sin φ), 0, 0.2)`. Use `tr − shift` in place of `tr` in both the tension test and the yield test. With `c = 0` the result must equal today's.
11. `"wet-sand"`: start from `sand` with density 1.9, friction angle 37° and cohesion 2.0, then tune cohesion until the slump test passes. Expose it through `physics.mpm({ material: "wet-sand" })`.

**Automatic substeps.**

12. With `substeps: "auto"`, use `ceil(dt / (0.35 × dx / (c + vmax + |g| dt)))`, clamped to 1–32. `c = sqrt(max over live materials of (λ + 2μ) / density)`; `vmax` is the larger of particle and collider surface speed. Keep the existing stress cap.
13. On WebGPU, particle speed comes from the last landed readback, so multiply the count by 1.25 before clamping. Collider speed is always current.
14. In auto mode `setSolverBudget({ substeps })` sets the ceiling, so the CPU fallback budget still holds. Report the count used in `MlsMpmStepMetrics.substeps`.

**Tests:** a static box keeps all particles out; a sphere moving at speed `v` drags sand and a frictionless one drags less; a spinning capsule throws sand along its surface direction; no colliders reproduces the previous positions exactly for all five presets; a teleported kinematic body adds no velocity; `splitAnalyticColliders` ignores a far mesh collider and reports a near one as incomplete; a wet-sand column keeps more height than dry sand; mixed snow and mud keep their ids across emit, upload and detach; auto substeps rise with speed and respect the ceiling; `MLS_MPM_WGSL` passes `naga`.

### `WP-3`: Sobol sampler

Reference: Burley 2020, *Practical Hash-based Owen Scrambling*, and `src/mac/shaders/pathtrace_sampling.metal.inc`. No table or texture is needed.

1. Implement a 2D scrambled point for `(sampleIndex, pair, pixelSeed)`. All arithmetic is wrapping u32:

```text
hash(x)     = the existing ptHash
scramble(x, s): x ^= x * 0x3d20adea; x += s; x *= (s >> 16) | 1; x ^= x * 0x05526c56; x ^= x * 0x53a22864
sobol1(i):  x = i; x ^= x >> 16; x ^= (x & 0xff00ff00) >> 8; x ^= (x & 0xf0f0f0f0) >> 4;
            x ^= (x & 0xcccccccc) >> 2; x ^= (x & 0xaaaaaaaa) >> 1        // digits already reversed

k   = hash(pixelSeed + pair * 0x9e3779b9)
idx = reverse(scramble(reverse(sampleIndex), k))
u.x = reverse(scramble(idx,         hash(k + 1)))
u.y = reverse(scramble(sobol1(idx), hash(k + 2)))
float = f32(bits >> 8) * 2^-24                                           // never reaches 1.0
```

   This was checked in JavaScript while writing the PRD. For 40 pixel seeds and block sizes of 4, 16, 64 and 256, every power-of-two box partition held exactly one point per box (960 checks, 0 failures). Against the current hash generator at 64 samples, RMS error was 2.5× lower for a hard-edged disk and 16–20× lower for two smooth functions. Those are test integrals, not rendered images.
2. `sampleIndex = frame.x × samplesPerFrame + sIndex`. `pixelSeed` is today's hash of pixel and seed **without** the frame number.
3. Map dimensions explicitly. Pair 0 is pixel jitter. Bounce `b` starts at pair `1 + 12 b`:

| Offset | `x` | `y` |
| :--- | :--- | :--- |
| 0 | Specular or diffuse lobe | Russian roulette |
| 1 | BSDF or rough-glass direction | same |
| 2 | Transmission choice | Fresnel choice |
| 3 | Light choice (more than 8 lights) | unused |
| 4–11 | Position on light 0–7 | same |

4. Stochastic alpha keeps `ptRand`, because the number of draws depends on traversal. In `"random"` mode every draw keeps its current order, so output is unchanged.
5. `ptLight` takes its two light coordinates as an argument in place of drawing them. In random mode the caller must draw them only for area lights, to preserve the order.
6. Thread `sampler` through options, descriptor, node spec and settings. It is already part of the settings key once added, so changing it resets accumulation.

**Tests:** the stratification check above; error no worse than random at 16, 64 and 256 samples on the three integrals; all values in `[0, 1)`; GLSL and WGSL compile through the `glslangValidator` and `naga` helpers used in `tests/unit/rendering/scene-path-trace.test.ts`; an invalid `sampler` throws; `counts.z` is set on both backends.

### `WP-4`: Fluid surface and whitewater

**Surface field.** Reference: Yu & Turk 2013; `src/sim/fluid/surface_kernel.blood` and `surface_aniso.blood`.

1. Build a spatial hash with cell size `h` (the smoothing radius). For each particle compute the weighted mean of its neighbours (`w = 1 − (d/h)³`) and move the centre 90% of the way to it.
2. With 12 or more neighbours, take the weighted covariance and its eigenvectors (symmetric Jacobi). Clamp each axis to at least 1/4 of the longest, and normalise so the ellipsoid keeps its volume. With fewer neighbours use a sphere of radius `0.5 h`.
3. **Splat** each ellipsoid into a `(resolution + 1)³` `Float32Array` with weight `(1 − q²)³` divided by the particle's density ratio. Looping over particles avoids a neighbour search at every voxel. The stored value is `isoLevel − sum`.
4. `sample` reads the grid with trilinear interpolation. Grid order and bounds match `extractMarchingCubesMesh`, so its samples land on grid points.
5. The grid cube is fixed from the solver bounds. Refitting it every frame would make the surface shimmer.

**Builder.**

6. `physics.fluidSurface` owns a `"liquid"` `PbfFluidSolver` and a `MeshSimDriver` subclass. It steps every frame, collides through `collidePointSet`, and remeshes at most `maxUpdatesPerSecond` times a second.
7. When the surface is empty, publish one degenerate triangle, because an empty geometry is not a valid update. Reuse buffers where topology allows.
8. Default material: a clear, low-roughness transmissive PBR material built from existing options.

**Whitewater.** Reference: Ihmsen et al. 2012; `src/sim/fluid/whitewater.blood`.

9. For each fluid particle compute trapped air, wave crest and kinetic energy, each mapped to 0–1 by its `[min, max]`. Skip particles with no kinetic term. Emission per second is `kinetic × (40 × trappedAir + 60 × waveCrest) × emission`.
10. Classify by neighbour count: fewer than 6 is spray, more than 20 is a bubble, otherwise foam. Spray falls with drag, foam follows the fluid, bubbles rise and become foam at the surface.
11. Use a seeded integer hash for all randomness and a fixed-capacity pool. Never allocate per step.
12. `physics.whitewater({ source })` draws a `pointStream`. It reads the source solver and never steps it. Skip Bloodshot's foam webbing; it is a look detail for later.

**Tests:** a single particle gives a closed sphere; a flat sheet is flatter than with spherical kernels; mesh vertices lie within the grid; the same input gives the same mesh; an empty solver publishes safely; still water emits nothing; a fast splash emits; the pool never exceeds its cap; the same seed gives the same particles.

### `WP-5`: Mesh bevel

Reference: `src/geometry/mesh/mesh3d_bevel.blood`.

1. Weld positions for topology only, using a tolerance of 1e-6 of the bounding diagonal. Keep each face corner's UVs.
2. Build the edge table and require exactly two oppositely wound faces per edge. Mark an edge sharp when its face normals differ by more than `creaseAngle`.
3. Clamp `width` to 45% of the shortest sharp edge. At each vertex order the surrounding faces, split them into sectors between sharp edges, and inset each sector's corner.
4. Emit the inset faces, a strip of `segments` quads along each sharp edge, and a cap at corners where three or more sharp edges meet. Drop zero-area triangles.
5. Return the source geometry unchanged, with a `"target-unreachable"` diagnostic, when the mesh is open or non-manifold. When no edge is sharp, return it unchanged with a diagnostic that says so.
6. Throw `RangeError` for invalid options, morph targets, or more than one material group. Do not silently drop data.

**Tests:** a beveled cube is closed, with outward normals and a volume slightly below the original; 1 and 4 segments; an L-shaped solid with a concave edge; a smooth sphere is unchanged; an open mesh returns unchanged with the diagnostic; an oversized width is clamped.

### `WP-6`: Attribution, docs and integration

1. Add `anomalyco/bloodshot` to `tools/third-party-notices/sources.json` (MIT, `Copyright (c) 2026 Anomaly`, `licenseReadAt` = the pinned commit) and a group listing every new file adapted from it. Do not list the Apache-2.0 sheen table or the Mie phase function; neither is used.
2. Run `node tools/third-party-notices/sync.mjs`.
3. Update the docs in Section 4. Label new features per `docs/agents/claims-and-boundaries.md`. Until Phase B passes, describe the sampler, fluid surface and whitewater as `prototype`.
4. Regenerate: `node tools/docs/gen-cli-reference.mjs`, `node tools/docs/gen-api-signatures.mjs --write`, then `pnpm skills:sync`.
5. Run the Phase A checks.

---

## 6. Behaviour & Edge Cases

| Case | Required behaviour |
| :--- | :--- |
| `ffmpeg` or `ffprobe` missing | `film qa` exits 2 and names the binary. `render take` keeps its existing error. |
| Film shorter than one second | Scanned normally; rates are counts within the frames present. |
| Collider thinner than about 1.5 grid cells | Can leak on the grid; the particle push-out catches most. Document it and suggest a higher `gridResolution`. |
| More than 16 colliders in the domain | The first 16 go to the solver and the particle pass handles all of them. |
| WebGPU device lost | The CPU fallback keeps colliders, material ids and the substep mode. |
| Whole fluid at rest | The surface keeps its last mesh; whitewater fades out. |
| WebGL2 | Colliders, materials, surface and whitewater work on the CPU path. Sobol works in GLSL. |

**Performance limits**
- No new cost for apps that do not import these features. `physics-core.ts` gains no imports.
- MPM with zero colliders adds one branch per grid node.
- Default `fluidSurface` (1,024 particles, resolution 48) must average under 8 ms per remesh in Node on the test machine. Record the number. If it misses, lower the default resolution and say so.

---

## 7. Verification & Acceptance Checklist

### Phase A: `CODE_COMPLETE_GO` Gate (required)

- [ ] **Completeness:** every file in Section 4 exists or is changed, with no `TODO`s, stubs or mocked production paths.
- [ ] **Film QA tests:** `pnpm exec vitest run tests/unit/aura3d-cli/film-qa.test.ts tests/unit/rendering/persistent-world-directing.test.ts packages/create-aura3d/templates/animation-studio/tests/film-scanner.test.ts packages/create-aura3d/templates/animation-studio/tests/broadcast-pipeline.test.ts`
- [ ] **MPM tests:** `pnpm exec vitest run tests/unit/physics/mls-mpm-colliders.test.ts tests/unit/physics/mls-mpm-materials.test.ts tests/unit/physics/mls-mpm-webgpu-path.test.ts tests/unit/physics/gpu-neural-mpm-avbd.test.ts tests/unit/physics/gpu-same-frame-display.test.ts tests/unit/physics/physics-fx-sim-drivers.test.ts`
- [ ] **Sampler tests:** `pnpm exec vitest run tests/unit/rendering/path-trace-sampler.test.ts tests/unit/rendering/scene-path-trace.test.ts`
- [ ] **Fluid tests:** `pnpm exec vitest run tests/unit/physics/fluid-surface.test.ts tests/unit/physics/whitewater.test.ts tests/unit/rendering/cloth-destruction-fx.test.ts`
- [ ] **Bevel tests:** `pnpm exec vitest run tests/unit/geometry/mesh-bevel.test.ts tests/unit/geometry/native-mesh-tools.test.ts tests/unit/geometry/native-mesh-tools-public.test.ts`
- [ ] **Notices:** `node tools/third-party-notices/sync.mjs --check` and `pnpm exec vitest run tests/unit/tools/third-party-notices.test.ts`
- [ ] **Types, lint, skills:** `pnpm typecheck`, `pnpm lint`, `pnpm check:skills`
- [ ] **Real film check:** encode one short clean clip and one clip with a flashing patch using local `ffmpeg`; `film qa` exits 0 and 1 respectively.

Allow at most two fix attempts per in-scope failure, then report it. Report existing and flaky failures separately.

### Phase B: Real-GPU Acceptance (remote; when a deploy or release is requested)

- [ ] **MPM on WebGPU:** a kinematic wheel drives through 50,000 sand particles for 10 seconds with no particles left inside it, no `PHYSICS_FX_CPU_FALLBACK` and no validation errors. Compare the frame time with colliders off.
- [ ] **Sobol:** on a diffuse room, a glossy product and an area-lit scene, measure RMS error against a 16,384-sample reference with `denoise: "none"`. Make `"sobol"` the default only if its error is no higher than random's at 16, 64 and 256 samples on **all three** scenes on **both** backends, and its frame time is within 5%. Otherwise leave it opt-in and record the numbers.
- [ ] **Fluid surface:** capture a dam break and a splash on WebGPU and WebGL2 and review them for holes, shimmer and popping.
- [ ] **Bundle size:** `pnpm check:bundle-size` after a remote build.
- [ ] **Ship:** follow `docs/agents/shipping-and-deploy.md`. Site use can go out through the site-only lane; npm changes wait for the next batched release.

---

## 8. Out of Scope & Guardrails

**Separate work**
- Blue-noise sampling masks, ReSTIR and SVGF.
- GPU marching cubes for fluids, and surfacing MPM materials.
- Two-way MPM coupling inside the solver, and mesh or SDF colliders on the grid.
- Foam webbing, wet maps and thin-film water.
- Bloodshot's Metal renderer, video editor, footage tracking, character solver and Blood toolchain.
- Offline beat detection.

**Already in Aura3D; do not rebuild:** the MPM core, path tracer and denoisers, AgX, film grain and halation, shutter accumulation, LUFS and true-peak metering, live beat detection, retargeting and foot planting.

**Invariants**
- Never weaken an existing test. The only existing assertion this PRD changes is the MPM preset list.
- No Three.js or other 3D engine, no local Docker, no local Playwright.
- No version bump and no edits to `release/*` or locked worktrees.
- Bloodshot was days old and its MPM solver had just landed at the pinned commit. Check each port against its paper and the tests above, not against Bloodshot's output.
