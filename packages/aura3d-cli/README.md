# @aura3d/cli

The command line for Aura3D projects. It brings real 3D assets into a browser
app as typed, hashed and licensed `assets.<name>` keys, checks scene source,
renders and inspects the app in headless Chrome, and checks the build before
you deploy. It also starts the [`@aura3d/mcp`](../aura3d-mcp/README.md) server
for coding agents.

```bash
npx @aura3d/cli@latest doctor
npx @aura3d/cli@latest help              # every command; help <command> for one
npx @aura3d/cli@latest help --json       # the full catalog, schema aura3d.cli-help/1
```

Bins: `aura3d`, `aura`, `cli`. Every flag of every command is in the generated
[CLI reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-reference.md)
(`aura3d help --json` is its source). Exit codes: 0 ok, 1 the command ran and
failed, 2 usage error (or a monorepo-only command run outside the Aura3D
repository).

## Add a model

```bash
npx @aura3d/cli@latest assets add ./assets/robot.glb --name robot
npx @aura3d/cli@latest assets typegen
```

`assets add` copies the file under `public/aura-assets/`, records source,
licence, author and sha256 hash in `aura.assets.json`, writes a thumbnail, and
generates `src/aura-assets.ts`. Scene code then uses the typed key:

```ts
import { createAuraApp, lights, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

createAuraApp("#app", {
  scene: scene().add(model(assets.robot)).add(lights.studio())
});
```

No file yet? `assets resolve "<need>"` checks the project's admitted assets,
then open licence-clear sources (curated library, starter pack, Khronos samples,
Poly Haven, ambientCG, a jsDelivr CC0 mirror), then prints a procedural
`primitives` recipe. There is no hosted catalog. The full workflow is in
[asset-workflow.md](https://github.com/auraoneai/aura3d/blob/main/docs/agents/asset-workflow.md).

## Paid generation

`assets generate` and `animation generate` are the only commands that spend
money. They call [fal.ai](https://fal.ai) with your own key:

- `assets generate`: a reference still on `openai/gpt-image-2.6` (skipped with
  `--image`), then a mesh on `speridlabs/idol/max` (optionally rigged with
  clips), then local post-processing (skin refit, role-budget optimise,
  normalise, slim, preview). The GLB is admitted as quality `candidate` with the
  fal licence.
- `animation generate`: text-to-motion clips on `fal-ai/hunyuan-motion`,
  retargeted onto a rigged GLB by the `animation import` engine.

The key comes from `FAL_KEY`, `--key-file`, `~/.config/aura3d/fal.env` or
`~/.config/auraone/fal.env`, in that order, and is never printed. `--dry-run`
prints the cost estimate (the per-call prices are in `aura3d help assets
generate`) and makes no paid call. Every submit is appended to
`.aura3d/fal/ledger.jsonl` in your project; a rerun resumes pending requests
instead of paying twice, and only `--force` regenerates.

`evidence judge` calls a vision model through Kiro Prism and needs
`PRISM_KEY_FILE` or `PRISM_API_KEY` (`--no-judge` computes pixel metrics only).
`assets terrain --source usgs-3dep` downloads public USGS elevation data. Every
other command works on local files.

## Commands

Commands marked *monorepo* only run inside the Aura3D repository (exit 2
elsewhere).

### Project setup and agent tooling

| Command | Purpose |
| --- | --- |
| `init` | Write agent instruction files, Aura3D agent skills and `llms.txt`; never overwrites user-edited files. |
| `doctor` | Check the project's Aura3D setup and asset manifest; `--look` adds the look lint. |
| `info` | Installed Aura3D versions and the `@aura3d/engine` API surface read from the installed types; `--name <export>` for one signature. |
| `examples` | Find a working recipe or template for a task (offline) and print its source. |
| `help` | Help for every command, one command, or the full catalog as JSON. |
| `mcp` | Start the `@aura3d/mcp` stdio MCP server for coding agents. |
| `studio` | Launch or dry-run the Viewport Studio bridge server, AST source provenance stamper and ScenePatch TypeScript write-back. |

### Assets: find and admit

| Command | Purpose |
| --- | --- |
| `assets search` | Search open-source asset catalogs for a model (read-only). |
| `assets resolve` | Resolve a need through the ladder (project asset, open source, procedural recipe) or pull a known candidate. |
| `assets add` | Register a local GLB/glTF, texture, environment, audio, navigation, LUT or scalar-volume file as a typed asset with licence and provenance. |
| `assets admit` | Move an asset to a quality tier (`prototype`, `candidate`, `release`) through the admission gates. |
| `assets library` | List, add or sync the curated asset library (`aura.library.json`). |
| `assets list` | Print the manifest's assets as JSON (read-only). |
| `assets scan` | List the asset files under a directory (read-only). |
| `assets serve` | Print where the manifest's output directory is served from (read-only). |
| `assets typegen` | Regenerate `src/aura-assets.ts` (or a route's typed module with `--route`) from `aura.assets.json`. |
| `assets prune` | Remove files under the manifest output directory that no entry references. |
| `assets review` | Append a look-dev review (judge identity) to an asset. |

### Assets: convert, generate and prepare

| Command | Purpose |
| --- | --- |
| `assets convert` | Convert FBX/OBJ/DAE/USD/PLY/STL/3MF/VOX/BVH to a verified GLB through bounded importers (partial parity; losses reported as diagnostics). |
| `assets generate` | Generate a game-ready GLB on fal.ai (paid, see above) and admit it as a candidate. |
| `assets optimize` | Optimize a GLB or HDRI file (`--file`); the manifest id pipeline is *monorepo*. |
| `assets normalize` | Turn a GLB to face +Z, scale it to a size target and ground it at y = 0. |
| `assets slim` | Re-encode PNG normal maps (or other slots) as JPEG q92; glossy materials keep PNG normals unless `--allow-glossy`. |
| `assets merge-clips` | Merge per-clip animation GLBs into one rigged GLB, by node name. |
| `assets repair-skin` | Opt-in repairs for skin weights, stretched triangles, limbs or the skeleton of a rigged GLB. |
| `assets assemble-character` | Plan a character assembled from a body asset and attached part assets. |
| `assets compress` | Compress a PBR texture set into an AF-NTC neural texture bundle (`.afntc`), with optional PSNR check and admission. |
| `assets export` | Export an Aura interchange scene to glTF, GLB, OBJ, PLY, STL, USDZ, Draco, EXR or KTX2 with a loss report. |
| `assets terrain` | Fetch or ingest USGS 3DEP / GeoTIFF elevation data and pack a deterministic `.dem.bin` terrain tile. |
| `assets bake-impostor` | Bake octahedral impostor atlases for a model asset (*monorepo*). |
| `assets preview` | CPU base-colour preview PNG of a GLB (front, side, back, three-quarter); not a render. |
| `assets thumbnail` | Write CPU base-colour PNG thumbnails for admitted models and point the manifest at them. |
| `import-three` | Bridge a three.js scene factory into a typed GLB asset, Aura3D scene source and a compatibility report. |

### Assets: inspect, validate and certify

| Command | Purpose |
| --- | --- |
| `assets inspect` | Print a GLB/glTF's bounds, meshes, materials, textures and optionally clips, skeleton, morphs, licence and PBR statistics (read-only). |
| `assets validate` | Validate the manifest and typed assets; `--release` adds licence and quality gates, `--route` runs the per-asset admission table, `--skin` checks skinned meshes, `--pbr` adds PBR warnings. |
| `assets validate-animation` | Check that clip names cover the required actions; with `--file`/`--asset` also runs the skin check. |
| `assets validate-game` | Validate game assets (optionally the `fighting-character` profile) and write evidence. |
| `assets validate-animation-studio` | Validate animation-studio cast and set assets and write evidence. |
| `assets certify-game-geometry` | Certify asset geometry for a game category (`racing`, `platformer`, `sports`, `fighting`, `arena`, `puzzle`) with hash-bound probes. |
| `assets bind-game-route-evidence` | Bind route screenshots, geometry, composition and visual-review evidence to game assets. |
| `assets lookdev` | Dispatch the look-dev capture workflow for assets (*monorepo*). |

### Animation

| Command | Purpose |
| --- | --- |
| `animation import` | Retarget `.bvh`/`.fbx`/`.glb` clips or HY-Motion `motion.json` onto a rigged GLB as real glTF clips; fails on limb flips, frozen T-poses and skin damage. |
| `animation generate` | Generate clips from text on fal.ai (paid, see above) and retarget them onto a rigged GLB. |
| `animation inspect-clips` | Print a GLB's clips (duration, channels, root motion) as JSON. |
| `animation validate-hero` | Validate a character GLB against the hero-character bar. |
| `animation scene` | Scene-Tool CLI of `animation-studio` projects (runs the project's `scene` script). |
| `animation render` | Runs `scene render` in an `animation-studio` project. |
| `animation plan`, `preview`, `review`, `verify`, `package` | Retired shorthands: exit 2 and name the `animation scene` verb to use (`new`, `render --range 0-6`, `qc`, `validate`, `compose` + `mix`). |

### Look, materials and environments

| Command | Purpose |
| --- | --- |
| `look rubric` | Print the agent look rubric and, with `--genre`, the genre recipe row. |
| `look lint` | Static look lint over `src/**` plus every registered doctor rule. |
| `look capture` | Capture look-dev screenshots on a remote runner (default), or locally with Playwright. |
| `look judge` | Validate a look judgement and print scores, the weakest category and a next-change hint (*monorepo*). |
| `materials preview` | Render a material preset, custom PBR JSON or live route under three lighting rigs (afternoon sun, backlight, dusk) with luminance and clipping metrics. |
| `environments bake` | Bake an environment probe asset (specular KTX2, SH9 strip, manifest). |
| `vfx validate-atlas` | Check a flipbook atlas JSON against the frame-grid contract. |
| `sfx admit` | Admit source audio into an sfx pack (licence, loudness, transcode). |

### Check, render and deploy

| Command | Purpose |
| --- | --- |
| `validate` | Static checks of scene source: colours, unknown options, members and exports, invented assets, framing, lighting. |
| `render` | Build, serve and screenshot the app in headless Chrome; JSON diagnostics with errors, codes, luma, saturation and subject fill. |
| `render take` | Render a deterministic offline camera take with shutter accumulation, optional soundscape WAV, and FFmpeg MP4/ProRes encoding, then check the film for unsafe flashing (`--no-qa` skips the check). |
| `film qa` | Check any finished video or PNG frame folder for unsafe flashing, black, dark or frozen spans, one-frame pops and bad loop seams. |
| `verify` | Typecheck, asset check, lint, build, serve, render in Chrome and inspect a project; one JSON report. |
| `check-deploy` | Check the build output against `aura.assets.json`; `--release` adds licence and quality gates, `--browser` loads routes in headless Chromium. |
| `build` | Bundle a built app into one self-contained offline HTML file (`--standalone`). |

### Checking a film

```bash
npx @aura3d/cli@latest film qa out.mp4
npx @aura3d/cli@latest film qa loop.mp4 --loop --strict --hold 2..3.5
npx @aura3d/cli@latest film qa ./frames --fps 60 --json
```

- **Unsafe flashing fails the check.** The limit is WCAG 2.3.1: more than three
  flashes in any second, general or saturated red, over a quarter of the frame
  or a quarter of a 341x256 window on a 1024x768 display. `--max-flashes`
  changes the limit of three. Flashing in a smaller patch is only a warning.
- **Picture findings warn.** Black starts and ends, nearly black spans, frozen
  spans and one-frame pops can be deliberate, so they fail only with
  `--strict`. `--hold 2..3.5` marks a still range in seconds as intended.
  `--loop` also compares the last frame with the first. A pop is a single frame
  where part of the picture matches neither the frame before nor the one after;
  a cut is not a pop.
- **Input.** Video needs `ffmpeg` and `ffprobe` in `PATH`. A folder of `.png`
  frames needs `--fps`, which a video does not accept.
- **Exit codes:** 0 passed (warnings are possible), 1 unsafe flashing or a
  finding with `--strict`, 2 bad arguments, a missing tool or a decode error.

`render take` runs the same check on the film it encodes. It exits 1 when the film
flashes unsafely, and also when the check cannot run, for example without
`ffprobe`. The film is kept either way, and `--json` reports `qa` or
`qaSkippedReason`. `--qa-loop` checks the loop point and `--no-qa` turns the check
off. A pass is evidence, not a safety certification.

### Migration

| Command | Purpose |
| --- | --- |
| `migrate three` | Rewrite three.js source to `@aura3d/engine` constructs through the mapping table (report by default, `--write` to apply). |
| `migrate lighting` | Physical-light-units codemod sweep (report mode by default). |
| `codemod` | Run a registered codemod over a file glob (*monorepo*; list in the CLI reference). |

### Performance and evidence

| Command | Purpose |
| --- | --- |
| `perf-report` | Build a route performance report from a telemetry JSON (rAF intervals). |
| `perf gate` | Evaluate a capture report against the repository perf budgets (*monorepo*). |
| `core inspect-programs` | Inspect the compiled-program cache reported in a saved diagnostics JSON. |
| `evidence judge` | Blind A/B model judge over two folders of matched frames (Kiro Prism; a model, not a human). |
| `prd08 motion-report` | Render the motion-scene capture report (strips and trajectory metrics) as markdown; fails on incomplete evidence. |

## Migrating three.js source

Pass a quoted file glob. The default run reports proposed changes without
modifying the source; `--write` applies them and leaves an adjacent
`<filename>.<sha256>.three.bak` with the original source.

```sh
aura3d migrate three "src/**/*.{ts,tsx,js,jsx}"
aura3d migrate three "src/**/*.{ts,tsx,js,jsx}" --write
```

Review approximate and unmapped constructs even when the command succeeds,
type-check the result, and test the affected scenes before removing the backups.

## What it writes

- `aura.assets.json`: asset manifest with source, licence, quality, role,
  provenance, hash, retained probes and optional hash-bound game-geometry
  certification.
- `src/aura-assets.ts`: generated TypeScript asset references.
- Hashed asset files under `public/aura-assets/` (or the configured output directory).
- `.aura3d/`: render screenshots, the fal ledger and other run artefacts.

## Related

- [`create-aura3d`](https://www.npmjs.com/package/create-aura3d): scaffold a Vite app from a template.
- [`@aura3d/engine`](https://www.npmjs.com/package/@aura3d/engine): the runtime that renders typed assets.
- [`@aura3d/mcp`](../aura3d-mcp/README.md): the MCP server for coding agents.
- [`@aura3d/asset-index`](../asset-index/README.md): the search and resolver layer behind `assets search` and `assets resolve`.
- Website: https://auraone.ai/aura3d · Repository: https://github.com/auraoneai/aura3d
