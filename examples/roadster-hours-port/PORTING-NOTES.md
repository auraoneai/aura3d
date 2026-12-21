# Roadster Hours on Aura3D: porting notes

> **5.6.0 (2026-11-19):** Live as *Saltwind Highway* at <https://aura3d.auraone.ai/apps/saltwind-highway/> (`?autoplay=1` lets the computer
> play; final screenshots in `evidence/roadster-hours-port/screens/final`). The Idol pass replaced the most-seen procedural models with fal Idol
> image-to-3D GLBs (spec `tools/idol/specs/saltwind-highway.json`, files and `*.idol.json` provenance in `apps/showcase-roadster-hours-port/assets/idol/`).

Port of the Crayon game *Roadster Hours* (release `20261021-halo-lighting-v11`, game 2.3.1) for the Phase B exit in
`docs/archive/workflows/threejs-parity-gaps.md` (R-20). Source provenance and hashes:
`tests/fixtures/crayon/roadster-hours/PROVENANCE.md`.

## What the original is

A three.js r184 WebGL2 game bundled as four Vite modules: `sim` (16 KB, the driving and flight simulation), `game`
(UI, career, loop), `fx` (effects) and `world` (three.js plus the route builder). The simulation is a **pure function**
`R(state, input, 1/120)` of its input: no clock, no randomness, no GL. The game steps it at a fixed 1/120 s and exposes a
per-step input hook, `window.skybreakDemo.input(state)`, which is what makes a deterministic reference possible.

## What is ported

| Original | Port | Status |
| --- | --- | --- |
| `sim` (`C`, `R`, `D`, `k`, `A`, `j`, `N`, `L`, ...) | `sim.ts`, statement-for-statement, same evaluation order | exact: the recorded original run replays on the same steps |
| `world` route data (`Xu`, `Zu`, `ed`, `td`) | `data.ts`, extracted mechanically from the bundle | exact numbers |
| `world` course functions (`Qu`, `$u`, `od`, `sd`, `cd`, `fd`, `pd`) | `course.ts` | exact |
| road, kickers, shortcut decks, gates, cells, hazards, water, sky | `world.ts` with `geometry.dynamic` + `material.custom`: lit asphalt with filtered markings and cyan edge neon, footprint-filtered ocean, procedural sky dome (clouds, sun, ridge), terrain, guardrails, street lamps, cliff-top town, lighthouse, night skyline, hazard-chevron ramps, GPU point-sprite dust and spark plumes, additive headlight cones (`shaders.ts`, `look.ts`) | procedural look, not pixel parity |
| 68 `BatchedMesh` + 121 `InstancedMesh` for traffic, lineups and scenery | seven `batched.mesh`es: baked CC0 cars (Quaternius sports car, car, taxi; Kenney race car; `tools/bake-cars.mjs`) in one mesh per material group (paint with per-instance colour, trim, glass, head, tail), box rigs detailed with windows, wheels and lamps; 451 instances | functional; scenery instancing is not ported |
| 29 `ShaderMaterial`s | four `material.custom` programs | simplified look |
| `roadster-rocket.glb`, `world-kit.glb`, HDR sky, post, audio, UI | engine bloom, colour grade, vignette, FXAA, IBL preset and fog; synthesised audio (`audio.ts`, engine, wind, music, event cues); title with route picker, HUD, pause and results (DIN Pro from the licensed font gallery); the Roadster is a baked graphite sports car | partial |
| touch controls, camera shake and FOV kicks, coach line, best times | touch buttons (`input.ts`, synthetic `touch:<action>` key codes through `bindGameTouchControls`), event trauma and FOV kicks (`camera.ts`, off under reduced motion), the original's priority coach line (`hud.ts`), best times in `localStorage` | ported (2026-10-29 audit fix) |
| career UI (upgrades, credits), slow motion | not ported | gaps |

## Determinism and the reference

`tools/crayon-capture/roadster-hours.ts` (remote only) clicks the real "Drive" control in the original, then drives it with
the closed-loop `autopilot.ts` through `skybreakDemo.input`, with switchable virtual time so each frame covers a known
amount of game time, and records every step's input (run-length encoded), counter transitions and a 0.5 s state trace.
Two independent sessions must agree. `tests/unit/roadster-hours-port/reference-replay.test.ts` replays that script through
`sim.ts` and requires the same finish step, the same final state, the same transition steps and a trace within the
capture's own measured tolerance.

## Engine surface used

`material.custom` (GLSL 300 es, uniforms, no `time`/`pulse` names), `geometry.dynamic`, `geometry.custom`, `batched.mesh`
(`addGeometry`, `addInstance`, `setMatrixAt`, `setColorAt`), `primitives.*`, `lights.studio`, runtime node handles
(`setPosition`, `setRotation`, `setVisible`), the camera controller (`setPose`), `createAuraRouteHealthSnapshot`.
No `@aura3d/rendering` internals, no `TODO(a3d-migrate)`.

## Gaps and divergences

- Look: the blind judge still tells the port from the original 81% of the time (was 100%): the original's cars are heavier, its scenery denser (trees, buildings, bridge), it has shadows and motion blur; rigs are still boxes with detail parts. Debug switches: `?post=0`, `?env=0`, `?fog=0`.
- `effects.particles` `attachTo` is typed but not implemented in the engine; the plumes are shader-driven point sprites instead.
- The original replaces its built-in vehicle collision table with metadata from `world-kit.glb` at runtime; the port uses
  the built-in table (`ed`). The capture records the original's traffic dimensions and a test compares them.
- Slow motion and the career UI are not ported. Touch controls, camera shake and the coach line were added by the 2026-10-29 audit fix; sun shadows are on (one cascade).
- Verification of rendering is on a software WebGL2 runner (SwiftShader), not a hardware GPU.

## Engine fixes found while verifying the batched path

Running the port on a real WebGL2 context exposed four defects in the multi-draw route; all are fixed and covered by the remote spec:

1. `u_a3dDrawData` was bound as a raw `Texture`, which the uniform binder rejects (`Unsupported uniform value`); it is now one shared `TextureBinding` per draw-data texture (`drawDataBindingFor`).
2. Integer scalar uniforms (`u_drawId`) were uploaded with `uniform1f` (GL_INVALID_OPERATION); the binder now uses `uniform1i`/`uniform1ui` by reflected type.
3. The shader extension was spelled `WEBGL_multi_draw` (unknown to GLSL); it is `GL_ANGLE_multi_draw`, and `WEBGL_multi_draw` is now requested at device creation so it is enabled before programs link.
4. `canMultiDraw` compared per-item `TextureBinding`s by identity, so no real scene ever merged; equal bindings (same texture and sampler state) now compare equal.

## Verification record

- Reference: two independent in-browser sessions of the original's simulation under the same closed-loop policy, 6124 steps, bit-identical (tolerance 0). The unit replay matches the trace to 2e-14.
- Remote browser spec: passes (`evidence/roadster-hours-port/`). One frame's batched vehicles go out as 3 multi-draw calls (several passes) instead of 92 draws.
- Not done: the original's own rendering loop could not be driven to completion under software GL (2.5 to 5 s per frame), so the reference comes from the original's `sim` module driven directly, plus an in-game cross-check (run `cc1f3`: the real Drive button, the game's own loop under virtual time, 1550 steps) that matches the reference prefix exactly and is recorded as `ingameCrossCheck` in the report.

## Sculpted procedural models & `batched.mesh` vehicles

All hero, traffic, and coastal landmark models are authored procedurally in TypeScript (`roadsterRig.ts` and `art/proceduralModels.ts`) on `@aura3d/engine` with multi-material groups (clearcoat carPaint, chrome trim, tire rubber, cabin glass, headlamps, taillamps) and lightweight `-far` LODs beyond `LOD_NEAR_M`. Every traffic and lineup vehicle renders through `batched.mesh` instances; coastal props and landmarks render through `instances.custom` and multi-material procedural assemblies. Replay, colliders, and QA hooks are untouched (the simulation never reads the visual vehicle or landmark meshes).
