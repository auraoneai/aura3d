# Aura3D Current State

Date: 2026-10-15
Status: Aura3D 6.0.0 is the current release across the unified `@aura3d/engine` public surface and workspace packages.

Aura3D is a developer SDK, asset workflow, template system, diagnostics surface,
and agent-readable documentation set for browser 3D apps. AI coding agents write
normal TypeScript or JavaScript against public `@aura3d/engine` APIs and use the
Aura3D CLI to register typed assets.

Published releases are available at
https://github.com/auraoneai/aura3d/releases. Claims remain scoped to
the public API and evidence described in this document.

## Current Public Root API Strengths

The public agent-facing path currently supports these claims when examples use
only `@aura3d/engine`, import generated typed assets, and pass browser evidence:

- typed asset manifests through `aura.assets.json` and generated
  `src/aura-assets.ts`;
- safe asset usage through `model(assets.assetName)`;
- basic route mounting through `createAuraApp`;
- production-runtime rendering by default for safe authored primitives and
  generated typed GLB assets, with backend identity published in diagnostics and
  route-health markers;
- static GLB/glTF mesh loading in the root WebGL2 path;
- base-color material and texture rendering in the root path;
- non-skinned glTF node animation in root screenshots;
- scene composition with `scene()`, `model()`, `camera`, `lights`, `material`,
  `primitives`, `effects`, `labels`, `timeline`, `interactions`, and runtime
  nodes;
- frame updates, app pause/resume/step, and deterministic runtime tests;
- basic game input helpers and fighting-game helper surfaces where the APIs are
  exported from root `@aura3d/engine`;
- unified `@aura3d/engine` root and subpath entries (`.`, `./game`,
  `./renderer`, `./devtools`, `./physics`, `./animation`, `./assets`) replacing
  the former `@aura3d/lean` package;
- screenshots, diagnostics, deployment checks, and route-health style evidence
  when generated from current tests.
- the three.js 0.187.0 (r187) parity work: per-material render state, classic
  `material.basic`/`lambert`/`phong`, built-in loading of non-glTF formats,
  several shadow-casting point lights, a composable post-processing pass chain,
  a larger animation and controls surface, and WebGPU node materials. The
  matrix in `docs/comparisons/threejs-r187-parity/` lists 798 three.js
  capabilities: 717 equivalent, 34 weaker, 0 missing, 47 not applicable.
- features that earlier releases listed as missing: volumetric clouds, world
  builders as scene nodes, area-light, virtual and ray-traced shadows, ray-traced
  global illumination, self-stepping physics FX, instance LOD, a path tracer and
  wider FBX, EXR, USD, 3DM and NRRD import. `evidence/gpu-verify/6.5.0/summary.json`
  lists the real-GPU cases (711 of 726 passed on one Apple M6 Mac) and what is open.

## 6.0 visual defaults (opt-out)

6.0 turns the 5.8 and 5.9 visual capabilities on by default for `createAuraApp`,
`createGame`, `looks.preset(...)` scenes and plain scenes (root `createAuraApp`
safe API):

- GTAO ambient occlusion, HDR bloom and a filmic grade with vignette from the
  `medium` quality tier; contact-hardening sun shadows and screen-space
  reflections (only in scenes with a glossy surface) from `high`. Off on `low`
  and `quality: "safe-basic"`. The tier is `renderer.quality` when the app sets it,
  otherwise `medium` on a coarse pointer and `high` elsewhere.
- Transmission, volume and dispersion on any material with `transmission > 0`
  (glTF included), runtime decals, and glTF `MSFT_lod` distance LOD, whenever the
  content carries them.
- Opt-outs: `effects: { ambientOcclusion | screenSpaceReflections |
  contactHardeningShadows | bloom | grade: false }`, `effects: false` for all
  five, `qualityRebuild` flags `A3D_QR_MATERIALS_TRANSMISSION`,
  `A3D_QR_VFX_DECALS`, `A3D_QR_ASSETS_LOD`, and `?aura3d-defaults=off` for one
  page load. An authored or look-supplied effect always replaces the default.
- The runtime quality governor (`quality: "auto"`) steps defaults down, most
  expensive first, only after the frame time stays above the target x 1.15 for
  3 s, and steps back up after 10 s at the target. `app.diagnostics().visualDefaults`
  reports the state.
- Readiness (`first-frame`, `game.ready()`, `data-aura3d-ready`) settles on the
  first frame with no draws pending on shader compilation, capped at 15 s.

Evidence status: focused unit tests on the decision and governor logic. The
real-GPU before/after gate on the 37 showcase routes runs before 6.0.0 is
published. Limits: [known-limits.md](known-limits.md#60-visual-defaults-limits).
Upgrade guide: [`docs/migration/5-to-6.md`](../../migration/5-to-6.md).

## Current Public Root API Gaps

These must not be presented as broadly shipped root `createAuraApp` capability
until library work and browser evidence close the gap:

- full production renderer parity through the public root safe API;
- full PBR material parity, HDR/IBL lighting, PMREM-style filtering, production
  tone mapping, high-quality shadows, and broad postprocess support;
- how an effect looks on a particular route without a capture of that route;
- broad skinned GLB animation support inferred from one fixture; the named
  `createAuraApp` animation-bridge route proves only its tested asset and pose
  deltas;
- broad morph-target support inferred from one fixture; the named root morph
  route proves only its tested asset, influence changes, and pixels;
- production-quality platformer or racing game-engine parity; the public genre kits are bounded deterministic presentation/runtime helpers;
- arbitrary-mesh collision or automatic GLB-to-game conversion; certified racing/platformer geometry applies only to validated assets and retained route evidence;
- generic rigid-body gameplay collision/sensor world for browser games;
- AI opponents, netcode, or production vehicle/character physics;

## Release Track Reality

Package publication and showcase readiness are separate release tracks.

The package track can be considered for release when package tests, API docs,
packaging, and install smoke checks pass. That does not automatically make any
showcase route public-ready.

The August 9, 2026 public `examples/` audit recorded 13 retained routes after
duplicate, contract-only, misleading, or visually rejected hosts were archived
or moved to internal fixtures. Each retained route has been inspected at source,
canvas, and full-page level and assigned a bounded disposition. The final clean
unfiltered audit after the last presentation fixes passed in 1.3 minutes on
2026-08-09 with exactly 13 routes, zero failures, and fresh canvas/full-page
captures. The material, postprocess, and large-scene pairs were personally
reopened from that run before the audit disposition was closed.

Historical retained result (not final 4.0.0 acceptance):

- public `examples/` routes: 13 retained, with real-asset workflows and bounded
  diagnostics distinguished explicitly;
- internalized hosts: still executable where useful for browser contracts, but
  excluded from the public route inventory and visual-parity claims;
- removed public game/racing hosts: not counted as release games or parity
  evidence;
- previously recorded same-workload Three.js comparison: all 15 bounded workloads pass from
  freshly packed and installed 4.0.0 tarballs, while visual differences remain
  disclosed and the result does not support a universal ecosystem-parity claim.

Prior route-library evidence status: per-route repairs, human dispositions,
and the clean unfiltered audit are recorded in retained release evidence. The exact
installed-package same-workload run and internal per-file visual ledger are
historical for this remediation candidate; clean-machine reproduction is retained with an explicit container
WebGPU hardware boundary, broad performance superiority is not claimed, and
independent human review plus the remaining release tracks are still open.
The former comparison suite is frozen
against `three@0.165.0` and is historical only. The current target is
`three@0.185.1`; no current broad parity, performance, head-to-head, replacement,
or ecosystem claim is permitted without current, workload-specific evidence.

## Showcase Reality

The public site lists 30 live games (`tools/site/games.catalog.json`); every game supports
`?autoplay=1` (the computer plays, shows results and loops), and its final screenshots are under
`evidence/<evidenceFolder>/screens/final`. In 5.6.0 the game models are fal Idol GLBs with
HY-Motion clips, checked on a real GPU. These are development showcases, not release-gated
routes (`docs/project/showcase/apps-classification.md`).

The non-game candidate slate includes Product Configurator, Smart City Control,
Cinematic Architecture, and Digital Twin Operations as retained legacy gate candidates. Turbo
Drift Circuit and Skyline Runner were retired (source removed; marketing redirects their URLs).
5.6.0 removed the unused showcase apps Aura Clash, Aurora Lander, Bank Shot, Bean Brawl Race,
Blockfall Reactor, Kart Havoc, Turbo Ball and Vault Breakers; their URLs redirect to the showcase
index. Superseded and duplicate public routes are excluded from the website build.
Data Galaxy and WebGPU Particle Lab remain internal diagnostics.

Historical: Turbo Drift and Skyline retained bounded certified asset-geometry, pair,
mounted gameplay, route-local AI/challenge, route-primary, full-level or race
progression, and deploy evidence. That evidence does not establish independent
visual approval, arbitrary GLB-to-game conversion, physical vehicle simulation,
or production game-engine parity.

No route may move to public-ready based only on boot success, nonblank screenshots, route-local claims, deploy metadata, or gameplay state changes. Public game routes require current certified geometry, pair composition, route-primary, gameplay, automated visual QA, manual downward-only review, and deploy evidence.

## Canonical Rules

- Read `llms.txt` before authoring apps or docs.
- Use public `@aura3d/engine` APIs for agent-authored examples.
- Do not import `three`, `GLTFLoader`, or renderer internals in public examples.
- Do not invent assets, raw GLB URLs, or string asset IDs.
- Acquire assets with the Aura3D CLI and use generated typed imports.
- Do not use primitives as the main character, vehicle, world, hero product,
  creature, weapon, or primary environment when the example claims a real-world
  or game experience.
- CSS and DOM overlays can be UI, not fake scene content or fake rendering
  evidence.
- Public claims must name the path they apply to: root `createAuraApp`,
  `production-runtime`, rendering internals, CLI asset pipeline, template-only
  scaffold, prototype, or roadmap.

## Durable References

- Claim policy: `docs/project/claim-guidelines.md`
- Known limitations: `docs/project/status/known-limits.md`
- Showcase gates: `docs/project/showcase/quality-gates.md`
- Release process: `docs/project/release-process.md`
- Engine follow-ups after 5.6.0: `docs/project/future-engine-work.md`
