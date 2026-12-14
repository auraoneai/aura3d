# Benchmark methodology v2

Applies to every results file from the 4.3.7 re-measure onward. The sections from "Baseline versions" down were added with the three.js 0.187.0 re-baseline and apply from `results/BASELINE-r187-software-gl.md` onward. The 4.1.2 run (`evidence/vs-threejs/RESULTS.md`, `results.json`) is history and is not edited; `gate.mjs` still reads it.

## What changed from v1

| Rule | v1 (4.1.2) | v2 |
| --- | --- | --- |
| Equal work | Aura3D rendered into 4x multisampled RGBA16F targets while the main three.js column had no antialiasing; an equalised table was added afterwards (section 7d/7e) | Every Aura3D arm is paired with the three.js arm that does the same antialiasing work (`shared/arms.mjs` `equalAaPair`): `aura-auto`, `aura-production` and the legacy `aura` all pair with `three-msaa`. A claim about speed or first frame is read from the equal-AA rows, never from the plain `three` column |
| Both sides tuned | Aura3D at its production profile, three.js at defaults | three.js gets what its docs recommend for the scene (`powerPreference: "high-performance"`, `preserveDrawingBuffer: false`, no composer pass the scene does not need); Aura3D is reported twice, at `quality: "auto"` (the default from 4.5.0) and `quality: "production"`, with nothing hand-disabled. The constants live in `EQUAL_WORK` in `shared/arms.mjs` and are copied into each results file |
| Authors | One author who knew three.js far better than Aura3D | Three independent fresh-agent authors per scene per library (`shared/authors/`), median reported. Each is a separate run with its own sandbox and Prism session, no shell and no network, the docs-only Aura3D arm of `tools/agent-eval` |
| Hardware | Software WebGL2 only | Software WebGL2 on the remote runner **and** a real-GPU column. The GPU column is filled only from a results file whose renderer string is not a software rasteriser (`classifyRenderer`); a software file passed as GPU is refused |
| Decision | A tally printed in prose | `gate.mjs` prints PASS / FAIL / NO-DATA for every target. The checked-in `required-targets.json` defines the mandatory set |

Unchanged: 640x360, device pixel ratio 1, ACES tone mapping, 10 warm-up frames, 60 measured frames, 3 cold loads (forest keeps its reduced plan), `window.__BENCH__` glue, the verdict rule (lower is better, within 5% is a tie, a missing side is unmeasurable) and the row set counted by the tally. Re-scoring the 4.1.2 file with `harness/tally.mjs` gives the published 18 / 76 / 10 / 20 over 124 rows, so a 4.3.7 tally is comparable.

## Arm keys in a results file

`scenes.<scene>.results.<arm>` where arm is `three`, `three-msaa`, `aura-auto`, `aura-production`, or the 4.1.2 key `aura`. The gate's "Aura3D number" is `aura-auto` when present, else `aura`, else `aura-production` (`pickAuraArm`). Whichever arm a release claims must be the one the default path produces.

## Claim rules the gate enforces

- The exit code is 1 when any mandatory target fails or lacks data. Use `--claim` to mark the targets cited in release copy.
- T1 requires all scored numeric rows and limits three.js wins to 30. The historical descriptive correctness rows are reported separately from mandatory numeric coverage.
- P1 to P6 are labelled with the renderer they were taken on (`software WebGL2` for the remote runner). P7 is the only target that reads GPU numbers and it is NO-DATA until a real-GPU results file exists. Until then every speed statement keeps the software-GL qualifier.
- Q2 requires completed Aura3D runs and console records for all five scenes. It counts warnings, errors and page exceptions. The exact Chromium performance warning for the harness's `gl.readPixels` is exempt when the browser is the recorded source.
- D3 reads the option-coverage count from the JSON file passed with `--extra`. C1 counts every partial or experimental entry in the capability audit, including entries removed from public copy. M1 reads the `mapping:` / `fidelity:` fields in the codemod table.
- E1 checks `--candidate` against the build identity in both result files and each required scene. It also checks the commit of the static and option-coverage inputs and requires Three.js 0.187.0. Record `gitSha` alongside `silentNoOps` in the option-coverage input. A checkout used to exercise registry packages identifies the fixtures and cannot attest to the package commit.

## Commands

```sh
# replay historical data and annotate two targets (incomplete release evidence exits 1)
node tools/bench-vs-threejs/gate.mjs --results evidence/vs-threejs/results.json \
  --static evidence/vs-threejs/static-metrics.json --extra extra.json --claim P1,T1

# evaluate a candidate with matching software and real-GPU inputs
node tools/bench-vs-threejs/gate.mjs --candidate "$(git rev-parse HEAD)" \
  --results software-results.json --gpu-results gpu-results.json \
  --static static-metrics.json --extra option-coverage.json --claim P7

# three authors per scene per library (offline plan, then paid run)
node tools/bench-vs-threejs/shared/authors/run-authors.mjs --dry-run
node tools/bench-vs-threejs/shared/authors/run-authors.mjs --confirm-spend --batch authors-4.3.7
tools/agent-eval/score-remote.sh authors-4.3.7        # build + render probes on serverless ACR
node tools/bench-vs-threejs/shared/authors/run-authors.mjs --summarize evidence/vs-threejs/authors/authors-4.3.7

# tests
pnpm exec vitest run tests/unit/bench-vs-threejs
```

## r187 capability closure

The benchmark gate evaluates the comparison thresholds. The separate closure validator checks the 798 original capability rows against independently registered child requirements and backend/platform cells. It also checks the candidate, artifact hashes and evidence metadata. The seed starts every capability as `unresolved`.

```sh
sha=$(git rev-parse HEAD)
mkdir -p "evidence/vs-threejs/$sha"
node tools/bench-vs-threejs/visual/coverage.mjs --seed --candidate "$sha" \
  --ledger "evidence/vs-threejs/$sha/closure.json"
node tools/bench-vs-threejs/visual/coverage.mjs \
  --ledger "evidence/vs-threejs/$sha/closure.json" \
  --requirements "evidence/vs-threejs/$sha/requirements.json" \
  --candidate-plan release-artifacts/release-plan.json
```

The requirements file is an array keyed by the frozen row IDs. Each record has `children` and `requiredCells`. List every required child by `id`, `requirement` and `requiredCells`. Prefix each child ID with its parent ID and a slash, such as `R187-002/positionLocal`. A cell has a `backend` and `platform`. Independent scope review must register all applicable children and cells before closing a row.

Use the plan and archives from the exact pack-only release run. Store generated closure evidence under `evidence/vs-threejs/$sha/`. This directory is excluded from the release source fingerprint so receipts can be written after packing. The validator checks the plan against the current Git commit and pnpm lockfile and verifies every planned archive. The `tarballSetSha256` is the SHA-256 of the compact JSON array of `[name, version, sha256]` tuples sorted by package name. A closed row records its public API, implementation commit, test IDs, documentation, migration links and disposition. The closing dispositions are `existing-verified`, `implemented-verified` and `audit-corrected`. An audit correction needs an explanation and evidence for the pinned behavior.

Each evidence entry includes its cell, candidate identity, comparator, test ID, status, command, fixture SHA-256, browser, OS, GPU, driver, viewport and DPR, quality, timestamp, and a repository-relative artifact path and SHA-256. The artifact is a JSON test receipt emitted by the run with those same fields and a `requirementId` for the row or child it covers. Every required cell needs a passing entry backed by a matching receipt. An out-of-scope unsupported cell can include an explicit reason.

The browser benchmark records ordered CPU and total frame samples alongside median, p95 and p99. Local and ACR runs use the same lossless PNG bytes; each scene part binds the captures by name and SHA-256. `harness/extract.mjs` checks the bytes from each ACR log against that log's scene parts before merging and writing results. Older ACR logs can still be extracted as JPEG previews, but have no lossless capture evidence. This transport check does not qualify an image against a reference or verify hardware coverage.

## Baseline versions (from the r187 re-baseline)

The comparison baseline is **three.js 0.187.0** (`BENCH_THREE_VERSION` in `harness/build-all.mjs`, and the constant in `full-game/build.mjs` and `tagline/build.mjs`). The default Aura3D version for a published-mode run is 5.7.2 (`BENCH_AURA_VERSION`). `build-all.mjs` reinstalls when a reused work directory holds another version, so a stale three.js is never measured under the new name. The three.js PBR scenes import `HDRLoader`: `RGBELoader` still exists in r187 but is a deprecated subclass of `HDRLoader` (since r180) that logs a warning on every construction, which would count against three.js in the console-warning row.

Apps are built with `--base /`. Each app is served from the root of its own `dist` directory, and the `@aura3d/assets/vite` decoder plugin rejects a relative base.

## Equal scenes

Three scene pairs were not the same scene. From the r187 baseline they are, and each Aura3D scene carries a comment at the line that makes it equal. Every option used exists in the published `@aura3d/engine` 5.7.2 (`shadow.fit` with `center` / `extent` / `depth`, `shadow.mapSize`, `shadow.filter`, and `params` segment counts on `instances.<primitive>`), so the equal scenes build in published mode and in candidate mode alike. The r187 baseline is taken in candidate mode because it is the "before" for changes to the workspace sources, not because an option is missing.

| Scene | What differed | How it is equal now |
| --- | --- | --- |
| forest | Canopy width: `instances.cone` uses a unit cone of radius 1, the cylinder and sphere use 0.5, so `size: [1.8, 2.2, 1.8]` gave radius 1.8 where three.js has 0.9 | The r187 baseline was recorded with `params: { radius: 0.5 }` on the cone, a compensation for the library's unit cone of radius 1. The library's unit cone is now radius 0.5 (parity step 7), so the scene no longer passes a radius. The canopies are the same size in both versions of the scene |
| forest | Tessellation: Aura3D chose its own segment counts for dense instanced nodes (32 / 48 / 256 triangles per canopy / trunk / rock in the camera pass, and coarser shadow proxies of 16, 24 and 64 triangles) against three.js's 14 / 24 / 140 in both passes | `params` with the three.js counts: cone 7 radial segments, cylinder 6, sphere 10 x 8 |
| forest | Shadows: `shadow: true` fitted two cascades to the camera, so every caster was drawn twice into a shadow map | One 2048 map over a fixed box: `shadow: { mapSize: 2048, filter: "pcf", fit: { center: [0, 0, 0], extent: 45, depth: 140 } }`, the counterpart of three.js's `mapSize` 2048, `left/right/top/bottom` of 45, `near` 1, `far` 140, `PCFShadowMap` |
| forest | Instance colours: three.js `Color.setHSL(h, s, l)` reads its numbers in the working colour space (linear sRGB); the Aura3D scene passed the same numbers as a CSS `hsl()` string, which is sRGB. Same numbers, two colours | The Aura3D scene computes the same HSL to RGB conversion and passes it as `color(srgb-linear r g b)`. It also drops the rounding to whole degrees and percents the CSS string needed |
| PBR viewer | Light values tuned by eye: environment 1 and sun 2.5 against three.js's 0.7 and 1.1; bloom threshold 0.85 against 1; `shadow: true` against a 1024 map over a box of half side 6 | Environment 0.7, sun 1.1, bloom threshold 1, `shadow: { mapSize: 1024, filter: "pcf", fit: { center: [0, 0, 0], extent: 6, depth: 30 } }` |
| PBR viewer | The environment map was never loaded. The scene passed `texture: { type, format, url } as never`, which is not an asset ref, so Aura3D did not request `env.hdr` and lit the truck with its procedural studio fallback | `defineAuraAssets({ studio: { type: "texture", format: "hdr", url: "/env.hdr" } })` and `texture: env.studio`. The server log now shows `env.hdr` requested |
| one cube | three.js clears to black, Aura3D to its default dark blue | `scene.background = new THREE.Color("#000000")` and `.background("#000000")`. Tone mapping stays at each library's default, so the cube's colour still differs |

**Shadow map size and shadow box are equal on both sides** in the two scenes that set them: forest 2048 with half side 45, PBR viewer 1024 with half side 6. Both use a PCF filter. The skinned-character and game-loop scenes still use `shadow: true` in Aura3D against a fixed box in three.js; they were not part of this pass.

### Forest shadow depth

`fit.depth` (the box's length along the light) was chosen by measurement between 140, unset, and the exact three.js slab (`center` 8.86 units past the origin along the light, `depth` 139, which is `near` 1 to `far` 140 from a light 61.64 units away). Software WebGL2, capture A, `aura-auto` against `three-msaa`:

| `fit` | RMSE to three-msaa | Triangles / frame | Draw calls | Bytes that differ from the exact slab's frame |
| --- | --- | --- | --- | --- |
| `depth: 140`, centre at the origin | 0.0553 | 894,121 | 287 | 1,499 of 691,200 (RMSE 0.0008) |
| depth unset | 0.0555 | 894,121 | 287 | 20,898 of 691,200 (RMSE 0.0023) |
| exact three.js slab | 0.0553 | 894,121 | 287 | 0 |

Triangle and draw counts do not depend on the depth, and the distance to three.js is the same to three decimals. `depth: 140` is kept because its frame is 14 times closer to the exact slab's than the unset one's, and it needs no off-origin centre derived from the light position. With the depth unset the fitter stretches the range to every caster over the box plus 5%, which changes depth precision and so the shadow edges.

### What stays different after equalisation (library differences, not tuned away)

All software WebGL2, capture A, `aura-auto` against `three-msaa`. The values come from pairs of builds in which both sides were changed the same way.

- **Forest triangles are not equal and should not be forced equal.** Per instance the geometry now matches (trunk 24 triangles, canopy 14) except that Aura3D's UV sphere keeps the 20 degenerate pole triangles three.js drops (160 against 140). Aura3D culls instances against the camera frustum, so at the counted frame its camera pass draws 3,417 of 8,000 trunks, 3,505 of 8,000 canopies and 869 of 2,000 rocks (270,121 triangles) where three.js submits all 10,000 (584,002). Its shadow pass draws 624,000 against 584,000. Total 894,121 against 1,168,002. Culling is a library feature and is left on.
- **Forest draw calls rose from 11 to 287.** With authored segment `params` the engine assigns no instanced shadow proxy, and without one the depth pass draws batches of 64 instances (125 + 125 + 32 draws). three.js uses 7. Opening the same build with `?shadowfit=current`, which puts every large instanced caster on the per-instance attribute path, gives 8 draws, the same picture, and a frame time within run-to-run noise (729 ms against 787 ms, 6 frames each), so on software WebGL2 the 287 draws are not what the frame time is made of.
- **Forest picture:** RMSE 0.055 against a noise floor of 0.017, mean luma 154.5 against 147.0. With the fog removed on both sides the RMSE is 0.033 and the lumas 144.1 against 142.0, so fog is the largest single part of what remains. Read from the shader sources and not isolated further: three.js mixes fog in after tone mapping and colour conversion, Aura3D mixes it into the linear colour before tone mapping. The clear colour also differs: `#aab8c4` is rgb(170,184,196), three.js draws exactly that, Aura3D draws rgb(176,190,201). For reference, with fog still on: hemisphere light alone 126.0 against 111.7, sun alone 140.0 against 130.1.
- **PBR viewer picture:** RMSE 0.075 against a noise floor of 0.013. Mean luma 59.7 against 60.8 looks equal but is two opposite differences cancelling. With bloom removed on both sides Aura3D is brighter: 59.6 against 45.1 over the whole frame. The lit surfaces (the 65.5% of the frame that is not clear colour) read 75.8 against 63.1, and the clear colour `#1a1d24` is drawn as authored, rgb(26,29,36), where three.js's `OutputPass` tone-maps it to rgb(9,11,17) (luma 28.9 against 11.0). three.js's `UnrealBloomPass` at threshold 1 then adds 15.7 luma to the frame as a halo around the truck; Aura3D's bloom at threshold 1 adds 0.1 (0.5 at 0.85, 19.1 at 0), so the halo is absent. With bloom on and one light source at a time, the lit surfaces read 64.1 against 52.3 under the environment alone and 25.3 against 22.5 under the sun alone.
- **One cube:** RMSE 0.013 against a noise floor of 0.004. The background is black on both sides; what remains is the cube's own colour, with tone mapping left at each library's default as decided.

## Measurements added for local runs

Each app result (`scenes.<scene>.results.<arm>`) carries two more keys, and each scene part one more:

- `memory`: JS heap through CDP (Chromium only), taken after the timing run. `heapMbAfterGc` is `Runtime.getHeapUsage().usedSize` after `HeapProfiler.collectGarbage`. `garbageKbPerFrame` is the median heap growth per frame over the measured frames in which V8 did not collect, minus the growth an empty `page.evaluate` causes (`harnessKbPerCall`, about 1.5 KB). `collectionsDuringRun` counts the frames left out. `heapMbAfterFramesAndGc` is the heap after a second forced collection. `windowKbPerFrame` is (heap after the frames minus heap before) / frames and is kept only for reference: V8 scavenges inside the window once a scene allocates a few hundred KB per frame, so that figure under-reports the heavy cases several times over (one cube, Aura3D: 264 to 267 KB per frame by the median method, and 246 to 278 by the sampling heap profiler once it settles after reading higher in its first one or two windows, against 33 to 48 by the window method). Garbage figures from before this change used a window and are not comparable. A CDP failure is recorded under `memory.failed` and does not fail the app.
- `firstLoadJs` and `sessionJs`: `files`, `rawBytes` and `gzipBytes` (level 9) of the JS files the browser requested on the first cold load, up to the first frame and through the app's last measurement. Use `sessionJs` for comparisons. Aura3D imports one chunk lazily around its first frame (an embedded environment, 92 to 173 KB gzip), and its request lands before the first frame in some runs and after it in others, so `firstLoadJs` moved by one file in 3 of 24 apps between two runs of the same build.
- `imageVsThreeMsaa.<arm>`: RMSE over the RGB bytes of the arm's frame and the `three-msaa` frame at the same frame index, on a 0 to 1 scale (`rmseA`, `rmseB`), with both mean lumas. The `three` entry is the noise floor (the same three.js scene without MSAA). It is present when a group measures `three-msaa` next to other arms: group F and the local group L.

The captured frames are also written as PNG, one per scene, arm and capture, to `<reports>/frames/<scene>-<arm>-<a|b>.png` (`shared/glue.ts` returns the PNG and the raw RGB next to the JPEG).

## Running locally

```sh
# all six scenes, four arms, candidate mode (the workspace sources of this checkout); about 10 minutes on a quiet 64-core machine
BENCH_WORK=/tmp/bench-parity/work BENCH_REPORTS=/tmp/bench-parity/reports tools/bench-vs-threejs/harness/run-local.sh

# the same thing spelled out
printf '{ "candidate": true, "gitSha": "%s" }\n' "$(git rev-parse HEAD)" > tools/bench-vs-threejs/candidate.json
AURA3D_FORCE_SWIFTSHADER=true AURA3D_BROWSER_PROJECT=legacy-chromium BENCH_REPO=$PWD BENCH_WORK=/tmp/bench-parity/work \
  BENCH_REPORTS=/tmp/bench-parity/reports npx playwright test tests/browser/bench-vs-threejs.spec.ts --project legacy-chromium -g "group L:"
rm tools/bench-vs-threejs/candidate.json

# merge the parts: results JSON, table, paired-frame contact sheets
node tools/bench-vs-threejs/harness/collect-local.mjs /tmp/bench-parity/reports tools/bench-vs-threejs/results <label>
```

| Variable | Meaning | Default |
| --- | --- | --- |
| `BENCH_REPO` | Repository root: where `tools/bench-vs-threejs`, `fixtures` and the `candidate.json` marker are read | `/repo` if that directory exists (the container), else the directory Playwright was started in |
| `BENCH_WORK` | Scratch directory for the npm install and the Vite builds | `/tmp/bench` |
| `BENCH_REPORTS` | Where scene parts and PNG frames are written | `<BENCH_REPO>/tests/reports/bench-vs-threejs` |
| `BENCH_SCENES`, `BENCH_LIBS` | Comma lists for group L | all six scenes; `three,three-msaa,aura-auto,aura-production` |
| `BENCH_AURA_VERSION` | With `run-local.sh`: measure the registry install of that version (published mode) | unset: candidate mode |

With none of these set the spec behaves as before inside the container (`/repo`, `/tmp/bench`). Group L is the only new test; groups A to H keep their line-per-group layout for `tools/remote-acr/run.sh`.

**A local run is software WebGL2 (SwiftShader), exactly like the remote runner. None of its numbers is real-GPU evidence.** On a CPU rasteriser fill cost dominates, so frame-time ratios can be very different on a GPU; CPU time, heap and bundle numbers depend on it less. Two runs of the same build on a quiet machine differed by up to 11% in one app's frame-time median, and a run under heavy load from another job was up to 2.35 times slower, so check the load average and repeat a run before reading a timing difference under about 10%. `results/BASELINE-r187-software-gl.md` is the baseline taken this way.

## What this does not cover

The author trial measures authoring cost (turns, tokens, first-try typecheck, source size). It says nothing about runtime speed. Real-GPU capture stays an owner step (`REAL_GPU_HEADLESS=false tools/real-gpu/run.sh all`); the harness never produces a GPU number on the software runner.
