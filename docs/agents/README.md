# Aura3D agent map

Aura3D is a complete engine for browser games and interactive 3D apps, built for coding agents: one `@aura3d/engine` import for rendering (WebGPU and WebGL2 from the same code), physics, animation and game kits, plus an asset CLI that finds, converts, generates and admits typed models, templates, diagnostics and a deploy checker. Describe the scene, bring or generate the model, own the TypeScript. The 36 live games on aura3d.auraone.ai are built on it. This page tells an agent what to read and in what order; read only the tier you need.

## Tier 0: five minutes (read all four)

0. [`threejs-to-aura3d.md`](threejs-to-aura3d.md): first stop. If you would write X in three.js, write Y in Aura3D (every Aura3D line is type-checked), plus where to look when there is no admitted model: [`recipes.md`](recipes.md) recipes 8 to 15.
1. [`agent-quickstart.md`](agent-quickstart.md): scaffold, smallest scene, typed model, verify, three.js habit table, the mistakes agents actually make.
2. [`claims-and-boundaries.md`](claims-and-boundaries.md): forbidden patterns and claim labels (root safe API, production-runtime, rendering internals, CLI pipeline, template scaffold, prototype, roadmap).
3. [`../../llms.txt`](../../llms.txt): index of everything else.

Rendering defaults (details in [`docs/migration/5-to-6.md`](../migration/5-to-6.md) and [`6.1.md`](../migration/6.1.md)): ambient occlusion, screen-space reflections, contact-hardening sun shadows, bloom and a filmic grade are on by default per quality tier, and transmission glass works on any material. Do not add them by hand to get them; author one only to tune it (it replaces the default), and turn one off with `effects: { ambientOcclusion: false }` (or `screenSpaceReflections`, `contactHardeningShadows`, `bloom`, `grade`), or all with `effects: false`. `app.diagnostics().visualDefaults` says what is on.

Hard rules (details in claims-and-boundaries): hero subjects are typed GLBs (`model(assets.x)` from the generated `src/aura-assets.ts`, never a string id or URL); no `three`, `GLTFLoader` or CSS fake effects; every scene starts from `looks.preset(id)`; a compiling app is not done until you have looked at the first frame; never name an export you have not seen in the installed type declarations.

## Tier 1: build one thing

Building or reworking a game? Read [`new-game-checklist.md`](new-game-checklist.md) (one page, with the check command) and skim [`lessons-learned.md`](lessons-learned.md) (every mistake the shipped games taught us, with the API or check that prevents it) before you start. The 36 live games, their routes and final screenshots are listed in `docs/workflows/game-names.md`; each supports `?autoplay=1`, and a game is accepted on a real GPU with a full autoplay run.

| You are building | Read |
| --- | --- |
| A scene, viewer or prompt-driven scene route | [`prompt-to-3d-workflow.md`](prompt-to-3d-workflow.md), [`art-direction.md`](art-direction.md) |
| A browser game or port (HUD, touch, audio, replay) | [`build-playbook.md`](build-playbook.md), `docs/api/game-kit.md`, `docs/api/qa-kit.md` (replay, telemetry, virtual gamepads, offline audio, `createAuraTuneOverlay`) |
| Procedural characters, creatures, hulls; follow-camera clearance | `docs/api/sculpt.md` (`@aura3d/engine/sculpt`), `docs/api/motion-camera-clear.md` (`computeCameraClearance`) |
| Frame-rate drops, quality stepping, black frames on real GPUs | `docs/api/quality-governor.md` (`RuntimeQualityGovernor`), `docs/api/safety-net.md` (`installSafetyNet`, `createBlackFrameWatch`) |
| Retargeting mocap or HY-Motion clips onto a rig | `docs/api/humanoid-motion.md`, `aura3d animation import` |
| Game kits to use instead of hand-rolling: autoplay, render interpolation, humanoid clip player, hit feel, VFX sheets, painted sky, soft or boxed sun shadows, transparent canvas | [`recipes.md`](recipes.md) recipe 18, [`new-game-checklist.md`](new-game-checklist.md) section 1, `docs/api/game-autoplay.md`, `motion-snapshot-interpolator.md`, `humanoid-motion.md`, `game-feel.md`, `game-vfx-sheets.md`, `sky-gradient.md`, `shadow-softness.md`, `transparent-canvas.md` |
| A lifelike model or motion clip nothing in the catalog covers (paid fal.ai) | [`asset-workflow.md`](asset-workflow.md) section 4: `aura3d assets generate` (Idol), `aura3d animation generate` (HY-Motion) |
| Upgrading an existing project (5.x to 6.x defaults, opt-out keys, readiness on the first complete frame) | [`docs/migration/README.md`](../migration/README.md), [`CHANGELOG.md`](../../CHANGELOG.md), [`api-surface.md`](api-surface.md) |
| An FBX, OBJ, USD, PLY, STL or BVH file to bring in | `aura3d assets convert`, then `assets normalize` and `assets add` ([`asset-workflow.md`](asset-workflow.md) section 3) |
| Which template to start from (26 shipped) | [`templates.md`](templates.md) |
| Models (catalog, your GLB, fal.ai generation) | [`asset-workflow.md`](asset-workflow.md), [`asset-selection.md`](asset-selection.md) |
| Shipping it | [`verification.md`](verification.md), [`deployment.md`](deployment.md), [`rendering-proof-required.md`](rendering-proof-required.md); in this monorepo [`shipping-and-deploy.md`](shipping-and-deploy.md) (site-only lane, batched npm releases) |
| One-command check of a project (typecheck, assets, lint, build, render in Chrome, inspect; one JSON report) | [`verify-loop.md`](verify-loop.md) (`aura3d verify --json`, `--explain <code>`) |
| Procedural three.js content (a scene factory, animated rig, simple shaders) carried as a typed asset plus editable source | [`three-bridge.md`](three-bridge.md) (`aura3d import-three`) |
| Installed API surface, a working example to copy, static checks, a render summary (framing, exposure, errors, done) | [`agent-tools.md`](agent-tools.md) (`aura3d info`, `examples`, `validate`, `render`) |
| Checks from inside your agent (API lookup, docs search, scene critic, material preview, playtest, profiler, deploy check) | [`@aura3d/mcp`](../../packages/aura3d-mcp/README.md) (`claude mcp add aura3d -- npx -y @aura3d/mcp`; new projects get `.mcp.json`) |
| An animated episode, YouTube video or Short | [`docs/animation-studio/README.md`](../animation-studio/README.md), skill `aura3d-animation-studio` |
| Which CLI commands and flags exist | `aura3d help --json` (the catalog `docs/api/cli-reference.md` is generated from), `aura3d help <command>`, `aura3d --version`; exit 0 ok, 1 failed run, 2 usage error |

Skills hold the procedures; load one when its signal matches (canonical sources `packages/aura3d-cli/skills/`; `pnpm skills:sync` mirrors them to `.cursor/skills`, `.claude/skills`, `.agents/skills` and the `create-aura3d` bundle; `pnpm check:skills` gates them; downstream projects get them from `npx @aura3d/cli@latest init --agent all --skills core|all|none`):

| Task | Skill |
| --- | --- |
| Any Aura3D task, public examples, claims | `aura3d-core` |
| Prompt to scene or route | `aura3d-scene-authoring` |
| Look, lighting, flat or dark screenshots | `aura3d-art-direction` |
| Named real object or user GLB | `aura3d-assets` |
| Before calling work done or shippable | `aura3d-evidence-review` |
| Game templates, HUD, touch, QA replay hooks, converting a game | `aura3d-browser-game` |
| Rigged humanoids, clips, morphs, visemes | `aura3d-character-animation` |
| `animation-studio` episodes | `aura3d-animation-studio` |
| three.js ports | `aura3d-threejs-migration` |
| Materials, textures, HDRI, sky, weather, water, `material.custom` | `aura3d-materials-environments` |
| Flipbook VFX sheets, HUD icons | `aura3d-game-art` |
| Restyling a finished mesh | `aura3d-retexture` |
| Slow or heavy routes, bundle size | `aura3d-performance` |

A listed skill that is not installed is a gap to report, not permission to improvise its procedure.

## Tier 2: reference (open when a question needs it)

[`api-signatures.md`](api-signatures.md) (generated signature tables for `createAuraApp`, `scene`, `looks`, `material`, `lights`, `environments`, `sky`, `primitives`, `effects`, `instances`, `geometry`, `interactions`, `physics`; read it instead of opening `node_modules` type files), [`api-surface.md`](api-surface.md) (what the root exports), [`claims-and-boundaries.md`](claims-and-boundaries.md) (the quality standard: claim labels, evidence and the claims to lead with; the old anti-hallucination and no-hackjob lists are merged into it), [`troubleshooting.md`](troubleshooting.md), [`game-example-standards.md`](game-example-standards.md), [`genre-kits.md`](genre-kits.md) (what each `game.*` genre kit provides versus what is per game, one runnable example each), [`benchmark-recipes.md`](benchmark-recipes.md) (smallest recipe per benchmark prompt), [`streaming-buffers.md`](streaming-buffers.md) (typed live point clouds, `points.stream`, dense instance writes for 10-20 Hz data), [`codebase-map.md`](codebase-map.md), and the kit pages in `docs/api/`: `game-kit`, `qa-kit`, `safety-net`, `audio-synth`, `model-loader`, `glsl-chunks`, `scatter-merge`, `ball-flight`, `racket-athlete-rig`, `cli-asset-tools`, `toon`. Worked example logs: `skills-examples/`.

Before shipping read `packages/aura3d-cli/skills/aura3d-core/references/pitfalls.md`: the bugs that passed CI and failed on real GPUs.

## Where code lives

`packages/engine/src/agent-api/` (public scene helpers and scene kits), `packages/aura3d-cli/src/` (assets, init, doctor, check-deploy), `packages/create-aura3d/templates/` (starters), `packages/game/` (game kit), `packages/react/src/` (React adapter). Superseded runtime docs are removed; use git history for archaeology, never restore historical APIs without a current ADR.

## Benchmark mode

If a prompt matches [`benchmark-recipes.md`](benchmark-recipes.md): copy the smallest recipe, run `npm install && npm run build`, and stop. A runner owns the browser; do not start a dev server, Playwright or screenshots inside the agent process.
