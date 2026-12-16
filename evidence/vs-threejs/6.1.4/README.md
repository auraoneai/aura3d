# Aura3D 6.1.4 Verification Evidence vs Three.js 0.187.0

This directory archives the consolidated verification receipts for **Aura3D 6.1.4** compared against **Three.js 0.187.0** (`three@0.187.0`).

## Summary of `6.1.4` Verified Outcomes

| Dimension | `6.1.3` Baseline | **`6.1.4` Verified Result** | Receipt |
| --- | --- | --- | --- |
| **Three.js `r187` Feature Parity (`matrix.csv`)** | `694 / 751` (`92.41%`) `equivalent`, `57` `weaker`, `0` `missing` | **`717 / 751` (`95.47%`) `equivalent` (`+23`), `34` `weaker`, `47` `na`, `0` `missing`** | `docs/comparisons/threejs-r187-parity/matrix.csv` |
| **Minimal WebGL2 Cube Startup (Packed Tarball)** | `34.87 KB gz` (`35,705 B`), `6` reqs, `0 B` WASM | **`34.84 KB gz` (`35,674 B`), `5` chunks / `6` reqs, `0 B` WASM (`3.70×` smaller than Three.js `129.08 KB gz`)** | Packed `npm pack` -> `esbuild --splitting` (`r187-cube.mjs`) |
| **Apple M4 Max Metal 36-Cell Suite** | `24/24` WebGL2 + `12/12` WebGPU PASS | **`24/24` WebGL2 + `12/12` WebGPU PASS** (`strictCellSignatures=true` PASS, `0` errors / `0` warnings; WebGPU `-14%` to `-50%` faster, `game-loop` GC `-93%`) | [`apple-silicon.json`](./apple-silicon.json), [`apple-silicon-validation.json`](./apple-silicon-validation.json) |
| **Apple Metal-3 WebGPU Playwright Specs** | `5/5` core specs PASS | **`35/35` PASS (100%)** (`parity-post-webgpu` `4/4`, `parity-lights-shadows-webgpu` `12/12`, `frame-cost` `16/16`, `xr-stereo-presentation` `3/3`) + WebGPU instanced TAA `@location(7)` fix | Local Apple M4 Max `--project=chromium-gpu-headless` |
| **Remote Azure ACR Software-GL (24 apps)** | `P1/P3/P4/P6/Q1/Q2` PASS; `P2=0.7 ms`, `T1=80/125` | **`24/24` PASS, `0` warnings**; complex scenes vs `6.1.0` ACR: `forest` CPU `-71.7%` (`P6` `2.05× -> 1.73×`), `skinned-character` CPU `-45.9%`, `pbr-viewer` CPU `-34.2%`, `game-loop` CPU `-27.5%`, `shader-water` total `-53.1%` (**`2.35×` faster than `three-msaa`**), `P3` TTFF `-10.0%` (`406 ms`). Open: ACR vCPU `P2 = 0.70 ms` (Apple M4 Max SwiftShader: `0.10–0.20 ms`), workspace-build `T1 = 81/125`. | [`software-gl.json`](./software-gl.json) |
| **Homepage & Flagship Load Speed (`marketing/dist/`)** | `1.26–2.04 MB gz` preloaded JS; `1.44 MiB` HDRI; `6–9.7 MiB` GLBs; `12.5–17.6 s` cold example TTFF | **`-80%` to `-87%` cold startup JS** (`vesper-gt` `211 KB gz`, `relay-workcell` `160 KB gz`, `ember-courier` `351 KB gz`, `showcase-ramayan` `379 KB gz`), **`817.45 MiB` (`-77.72%`)** binary asset reduction (`198.2 KiB` HDRI + `316/316` GLBs `<= 1.35 MiB`), `82` hero `<link rel="preload">` tags, **`929.5 ms` median cold example TTFF (`13–19×` faster)**, **`100%` warm cache hit (`0` warm server hits)**, **`16/16` flagship routes `0` errors / `0` 404s** (after `mountDeferredCanvas` + `staticInstanceBatchKeyFor` fixes) | [`flagship-routes.json`](./flagship-routes.json), [`load-speed.json`](./load-speed.json) |
| **Visual "WOW" & Hero Split-Screen** | Static hero poster | Matched **Three.js `r187` bare default vs Aura3D `6.1.4` WebGPU default** draggable 50/50 split-screen (`547 B` slider JS gz, `3,330 B` homepage JS gz, `0` Three.js bytes shipped) + flagship upgrades on Ramayan, Ember Courier, Vesper GT | `tools/bench-vs-threejs/capture-hero-split.mjs`, `marketing/public/previews/hero-split-50-50.webp` |

## Archived Receipt Index

| File | Summary |
| --- | --- |
| [`apple-silicon.json`](./apple-silicon.json) | Physical Apple M4 Max Metal-4 (`24/24` WebGL2 + `12/12` WebGPU PASS, `0` console/GL/HTTP errors) |
| [`apple-silicon-validation.json`](./apple-silicon-validation.json) | `validateHardwareCellCapture(strictCellSignatures=true)` PASS (`errors: []`, `warnings: []`) |
| [`m4-max-metal-webgl2.json`](./m4-max-metal-webgl2.json) & [`m4-max-metal-webgl2.md`](./m4-max-metal-webgl2.md) | Full Apple M4 Max Metal WebGL2 24-app suite raw & markdown receipts |
| [`m4-max-metal-webgpu.json`](./m4-max-metal-webgpu.json) | Full Apple M4 Max Metal WebGPU 12-app suite receipt (`pbr-viewer 0.90 ms`, `forest 1.20 ms`, `skinned-character 1.50 ms`, `game-loop 1.30–1.40 ms` / GC `-93%`, `shader-water 0.30–0.40 ms`) |
| [`software-gl.json`](./software-gl.json) | Remote Azure ACR SwiftShader software-GL 24-app suite + `gate.mjs` + 125-row tally (`0` leftover ACR tags) |
| [`nvidia-daytona-gpu.json`](./nvidia-daytona-gpu.json) | Ephemeral Daytona `earth` GPU check — honestly recorded as `BLOCKED_DAYTONA_NO_GPU_CREDITS` (`0` sandboxes created, `0` remnants) |
| [`flagship-routes.json`](./flagship-routes.json) & [`load-speed.json`](./load-speed.json) | Cold & warm TTFF, preloaded JS gzip, and `_headers` cache hit audit across homepage examples & flagship showcase routes (note: `showcase-bunker-zero` and `showcase-silt-and-signal-port` regressions caught during this run were fixed in `createAuraApp.ts` + `renderInput.ts` and re-verified `0` errors / `0` 404s prior to `6.1.4` publish) |

## Honest Open Cells (Not Claimed Passed)
- **Software-GL ACR `P2` / `T1`:** Remote ACR Linux vCPU `P2` median is `0.70 ms` vs `<= 0.5 ms` target (local Apple M4 Max SwiftShader `P2` is `0.10–0.20 ms`), and workspace un-packed `T1` is `81/125`.
- **Daytona `earth` GPU:** Blocked by Daytona Wallet GPU credits (`nvidia-daytona-gpu.json`); `0` hardware GPU numbers fabricated.
- **Physical External Hardware & External Studies:** Physical XR headset, physical Windows / Android Adreno & Mali / iPhone & iPad Safari cells, external `>= 100`-participant `W9` human preference survey, and full `W10` B01–B10 Cycles converged scoring remain open and honestly disclosed.
