# Bunker Zero startup

If a required Idol GLB fails to load during startup, the route shows the model ID and the load error immediately. It logs a `BZ_STARTUP` error and does not wait for the rest of the renderer's model batch to settle before showing the failure.

Startup logs a `BZ_STARTUP progress` line as the first actor for each required model finishes loading. Its cumulative bytes sum the encoded GLB sizes, not GPU memory or bytes transferred for repeated requests. Chromium's JS heap size is included when exposed; it does not measure native image or GPU memory. The engine uploads resources on demand when drawing, so the route logs the first presented draw separately, not as proof that every model has uploaded. If the renderer crashes during startup, the spec reports the latest progress line.

Startup tracing records `ibl-start` before prefiltering and `ibl-ready` when each lighting pipeline installs its result. Either can run before the first presented draw. The next ten render attempts log `frame-start` before renderer work. The route and HDRI spec also mark setup, readiness checks, and capture before running them. Phases include device texture and buffer byte gauges when available; these are renderer accounting, not total process memory.

The HDRI spec logs `BZ_HDRI_WAIT` with the environment diagnostics every ten seconds while waiting for pixel-backed lighting. Before capture it submits a zero-delta frame and logs `ibl-settled` with the latest texture bytes, upload count, and largest live render targets. The route uses shadowed practical spotlights and ambient occlusion rather than the directional-light-only contact shadow effect.

`BZ_STARTUP progress` and `BZ_HDRI_WAIT` report `navMs` from the page's monotonic clock and `specWallMs` when the spec receives the line. `BZ_STEP` reports start, completion, or error for navigation, readiness, HDRI wait, diagnostics, and capture. Its `navMs` is estimated from the page's time origin and is null until the first page timing line; its `durationMs` comes from the spec clock. Capture separately times frame submission, the browser screenshot, and luma processing. Live target bytes by owner describe the target inventory, not a partition of the texture ledger; that ledger includes sampled textures and may still charge retired WebGPU allocations.

Idol GLBs are public and fetched without credentials. This allows repeated actors to share the same GLB parse and built-in decodes of embedded JPEG textures while retaining the catalog's integrity checks and independently cancellable loads.

### Embedded GLB texture footprint

These estimates come from the embedded JPEG dimensions in the 27 admitted GLBs (56,022,388 encoded bytes). Each image is charged four bytes per pixel at every mip level down to 1 × 1. This is one RGBA mip chain per image, not measured resident memory: it excludes repeated actor copies, decoded geometry, upload staging, HDRI, and render targets.

| Model | Embedded images | Source MiB | At 1024 max MiB |
| --- | ---: | ---: | ---: |
| bzArmor | 3 × 1024² | 16.00 | 16.00 |
| bzBlastDoor | 3 × 2048² | 64.00 | 16.00 |
| bzBullionGold | 3 × 1024² | 16.00 | 16.00 |
| bzBullionSilver | 3 × 1024² | 16.00 | 16.00 |
| bzConsole | 3 × 1024² | 16.00 | 16.00 |
| bzCrate | 3 × 1024² | 16.00 | 16.00 |
| bzCryo | 3 × 1024² | 16.00 | 16.00 |
| bzDrone | 3 × 1024² | 16.00 | 16.00 |
| bzDroneBody | 3 × 1024² | 16.00 | 16.00 |
| bzDrum | 3 × 1024² | 16.00 | 16.00 |
| bzGuard | 3 × 1024² | 16.00 | 16.00 |
| bzGuardRifle | 3 × 1024² | 16.00 | 16.00 |
| bzGunner | 3 × 1024² | 16.00 | 16.00 |
| bzGunnerMinigun | 3 × 1024² | 16.00 | 16.00 |
| bzHound | 2 × 1024² | 10.67 | 10.67 |
| bzKeycard | 3 × 1024² | 16.00 | 16.00 |
| bzMedkit | 3 × 1024² | 16.00 | 16.00 |
| bzMinigunBody | 3 × 1024² | 16.00 | 16.00 |
| bzMunition | 3 × 1024² | 16.00 | 16.00 |
| bzShutter | 3 × 1024² | 16.00 | 16.00 |
| bzVmCarbine | 3 × 2048² | 64.00 | 16.00 |
| bzVmMachete | 3 × 2048² | 64.00 | 16.00 |
| bzVmPistol | 3 × 2048² | 64.00 | 16.00 |
| bzVmRocket | 3 × 2048² | 64.00 | 16.00 |
| bzWarden | 3 × 1024² | 16.00 | 16.00 |
| bzWardenNoPack | 3 × 1024² | 16.00 | 16.00 |
| bzWardenPack | 3 × 1024² | 16.00 | 16.00 |
| **Total** | **80 images** | **666.67** | **426.67** |

Both engine mount paths now load at most two Bunker Zero model actors at a time. The browser bitmap decoder resizes model textures to at most 1024 pixels along the longest side before texture admission. It still decodes the original bitmap first to determine its dimensions and closes it after resizing. This limits retained bitmap dimensions, not the transient peak of decoding any one image.

### Remaining shared-engine follow-up

Per-model GPU milestones need a different hook from the loading manager: expose successful native uploads for a texture revision and a geometry resource from both device backends; in the renderer map the actor's deduplicated resources to their owners, emit completion only after all required resources for that actor have successful uploads, and keep unseen models pending. Do not close a bitmap on actor-load completion or the first frame: neither proves all resources uploaded, and the current textures retain their sources for re-upload. Early CPU reclamation would require a refetch/redecode or remount path for context restoration and residency changes. Authoritative animation, geometry query, and shared source data must not be cleared as part of a blind buffer release.

The HDRI and the Idol models are separate loads. A successful HDRI response does not prove that the route mounted or that pixel-backed IBL is ready. A slim ACR run must stage the 27 shared GLBs listed in `src/art/idol-assets.ts` via `PUBLIC_ASSETS`, in addition to `EXTRA_DIRS=apps/showcase-bunker-zero` for the route and its local assets. Stage the GLB bytes, not Git LFS pointers. Use `--grep=@f1-webgl2` for WebGL2 and `--grep=@f1-webgpu @headed-xvfb` for WebGPU in `SPECS`.
