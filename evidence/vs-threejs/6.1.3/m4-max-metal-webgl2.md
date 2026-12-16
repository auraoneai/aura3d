# Aura3D against three.js 0.187.0: m4-max-metal-webgl2

**Every number here is GPU WebGL2.**

- Renderer: `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max, Unspecified Version)`. Browser: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`. 16 logical CPUs, shared with other jobs while this ran.
- Aura3D: workspace 6.1.3 (sources, vite alias build), git `e9f857da143ff04276dc35dbe8debb0e59e10065`. three.js 0.187.0. Vite 7.3.2.
- 640x360, device pixel ratio 1. Frame time is the median of 60 frames after 10 warm-up frames (forest: 60); first frame is the median of 3 cold loads (forest: 3).
- Collected 2026-12-16T05:48:55.437Z; scene parts generated 2026-12-16T05:47:43.402Z to 2026-12-16T05:48:55.356Z. Method: `tools/bench-vs-threejs/METHODOLOGY.md`. Raw data: `m4-max-metal-webgl2.json`.
- All 24 apps produced a result. Console warnings or errors (other than Chrome's readPixels stall notice, which the harness causes): 0.

## Timing, draw work and memory

`three-msaa` is the equal-work arm for both Aura3D arms (Aura3D renders into 4x multisampled targets). Heap is the used JS heap after a forced collection. Garbage is the median heap growth per frame over the frames in which V8 did not collect. The window column is (heap after the frames minus heap before) / frames, the older method: V8 collects inside the window, so it under-reports heavy allocators and is shown only to compare with older results.

| Scene | Arm | Frame ms (median) | CPU ms | First frame ms | Draw calls | Triangles | Heap MB after GC | Garbage KB / frame | Window KB / frame |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | `three` | 0.5 | 0.0 | 58.3 | 1 | 12 | 2.68 | 7.8 | 9.9 |
| one cube | `three-msaa` | 0.5 | 0.0 | 59.4 | 1 | 12 | 2.68 | 7.8 | 9.9 |
| one cube | `aura-auto` | 0.7 | 0.1 | 115.2 | 1 | 12 | 10.16 | 55.2 | 35.8 |
| one cube | `aura-production` | 3.1 | 0.9 | 127.6 | 38 | 71 | 13.71 | 315.9 | 86.0 |
| PBR viewer | `three` | 1.0 | 0.1 | 180.4 | 20 | 3,640 | 4.14 | 14.5 | 17.8 |
| PBR viewer | `three-msaa` | 1.2 | 0.1 | 182.7 | 20 | 3,640 | 4.15 | 14.5 | 17.8 |
| PBR viewer | `aura-auto` | 6.0 | 0.7 | 294.2 | 22 | 3,642 | 18.41 | 206.5 | 37.2 |
| PBR viewer | `aura-production` | 2.4 | 0.7 | 286.9 | 30 | 3,650 | 18.36 | 206.2 | 36.1 |
| forest | `three` | 1.9 | 0.1 | 101.7 | 7 | 1,168,002 | 3.30 | 28.4 | 5.5 |
| forest | `three-msaa` | 1.9 | 0.1 | 95.1 | 7 | 1,168,002 | 3.30 | 28.4 | 5.5 |
| forest | `aura-auto` | 3.2 | 1.1 | 237.3 | 8 | 1,248,003 | 18.74 | 336.9 | 52.2 |
| forest | `aura-production` | 3.2 | 1.1 | 240.3 | 8 | 1,248,003 | 18.72 | 335.3 | 50.5 |
| skinned character | `three` | 0.7 | 0.1 | 135.1 | 5 | 22,754 | 4.73 | 19.9 | 17.3 |
| skinned character | `three-msaa` | 0.9 | 0.1 | 136.8 | 5 | 22,754 | 4.73 | 19.9 | 17.3 |
| skinned character | `aura-auto` | 2.9 | 1.7 | 325.6 | 10 | 45,507 | 32.08 | 714.4 | 92.2 |
| skinned character | `aura-production` | 2.8 | 1.5 | 336.8 | 10 | 45,507 | 32.09 | 714.4 | 74.8 |
| game loop | `three` | 0.6 | 0.0 | 72.3 | 19 | 1,050 | 3.13 | 16.2 | 16.8 |
| game loop | `three-msaa` | 0.7 | 0.0 | 72.2 | 19 | 1,050 | 3.13 | 16.2 | 16.8 |
| game loop | `aura-auto` | 1.4 | 0.7 | 174.6 | 20 | 3,099 | 15.29 | 483.9 | 71.3 |
| game loop | `aura-production` | 1.4 | 0.7 | 179.2 | 20 | 3,099 | 15.26 | 495.3 | 87.4 |
| shader water | `three` | 0.7 | 0.0 | 99.5 | 4 | 19,394 | 2.98 | 9.0 | 10.2 |
| shader water | `three-msaa` | 0.8 | 0.0 | 90.0 | 4 | 19,394 | 3.01 | 8.6 | 10.3 |
| shader water | `aura-auto` | 0.9 | 0.3 | 317.8 | 4 | 19,458 | 13.04 | 145.6 | 19.3 |
| shader water | `aura-production` | 0.9 | 0.4 | 304.6 | 4 | 19,458 | 13.01 | 145.6 | 20.2 |

## Image comparison against `three-msaa`

RMSE over the RGB bytes of the two frames on a 0 to 1 scale, at the same frame index (capture A / capture B: frames 25 and 85 after load; forest 10 and 21; skinned character 25 and 280). The `three` row is the noise floor: the same three.js scene without MSAA. Mean luma is on a 0 to 255 scale.

| Scene | Arm | RMSE A / B | Mean luma A / B | three-msaa mean luma A / B |
| --- | --- | --- | --- | --- |
| one cube | `three` (noise floor) | 0.0039 / 0.0040 | 2.9 / 3.3 | 2.9 / 3.3 |
| one cube | `aura-auto` | 0.0124 / 0.0134 | 2.5 / 2.9 | 2.9 / 3.3 |
| one cube | `aura-production` | 0.0158 / 0.0171 | 2.4 / 2.8 | 2.9 / 3.3 |
| PBR viewer | `three` (noise floor) | 0.0131 / 0.0131 | 60.5 / 60.5 | 60.5 / 60.5 |
| PBR viewer | `aura-auto` | 0.0783 / 0.0783 | 59.1 / 59.1 | 60.5 / 60.5 |
| PBR viewer | `aura-production` | 0.0783 / 0.0783 | 59.1 / 59.1 | 60.5 / 60.5 |
| forest | `three` (noise floor) | 0.0166 / 0.0166 | 147.0 / 147.1 | 147.0 / 147.1 |
| forest | `aura-auto` | 0.0494 / 0.0493 | 153.0 / 153.2 | 147.0 / 147.1 |
| forest | `aura-production` | 0.0494 / 0.0493 | 153.0 / 153.2 | 147.0 / 147.1 |
| skinned character | `three` (noise floor) | 0.0071 / 0.0071 | 141.9 / 143.5 | 141.9 / 143.5 |
| skinned character | `aura-auto` | 0.0348 / 0.0358 | 141.9 / 143.3 | 141.9 / 143.5 |
| skinned character | `aura-production` | 0.0348 / 0.0358 | 141.9 / 143.3 | 141.9 / 143.5 |
| game loop | `three` (noise floor) | 0.0073 / 0.0074 | 58.7 / 58.7 | 58.8 / 58.8 |
| game loop | `aura-auto` | 0.0364 / 0.0364 | 63.5 / 63.5 | 58.8 / 58.8 |
| game loop | `aura-production` | 0.0364 / 0.0364 | 63.5 / 63.5 | 58.8 / 58.8 |
| shader water | `three` (noise floor) | 0.0044 / 0.0043 | 175.1 / 174.8 | 175.1 / 174.8 |
| shader water | `aura-auto` | 0.0729 / 0.0735 | 160.0 / 159.4 | 175.1 / 174.8 |
| shader water | `aura-production` | 0.0729 / 0.0735 | 160.0 / 159.4 | 175.1 / 174.8 |

## JS fetched on first load

JS files the browser requested on the first cold load, gzip level 9 of each built file. "Whole load" counts everything the page requested through its last measurement and is reproducible. "Up to the first frame" stops when the first frame is ready: a chunk the library imports lazily around that moment falls on either side of it from run to run, so that column can move by one file. The Aura3D arms are source builds through a Vite alias (candidate mode), so these are not published-package sizes.

| Scene | Arm | Gzip bytes, whole load | Files, whole load | Gzip bytes up to the first frame | Files up to the first frame |
| --- | --- | --- | --- | --- | --- |
| one cube | `three` | 128,899 | 1 | 128,899 | 1 |
| one cube | `three-msaa` | 128,912 | 1 | 128,912 | 1 |
| one cube | `aura-auto` | 1,483,028 | 12 | 1,483,028 | 12 |
| one cube | `aura-production` | 1,555,035 | 14 | 1,555,035 | 14 |
| PBR viewer | `three` | 168,765 | 1 | 168,765 | 1 |
| PBR viewer | `three-msaa` | 168,786 | 1 | 168,786 | 1 |
| PBR viewer | `aura-auto` | 1,901,237 | 32 | 1,901,237 | 32 |
| PBR viewer | `aura-production` | 1,901,238 | 32 | 1,901,238 | 32 |
| forest | `three` | 132,048 | 1 | 132,048 | 1 |
| forest | `three-msaa` | 132,060 | 1 | 132,060 | 1 |
| forest | `aura-auto` | 1,839,713 | 20 | 1,839,713 | 20 |
| forest | `aura-production` | 1,839,715 | 20 | 1,839,715 | 20 |
| skinned character | `three` | 161,621 | 1 | 161,621 | 1 |
| skinned character | `three-msaa` | 161,638 | 1 | 161,638 | 1 |
| skinned character | `aura-auto` | 1,889,732 | 27 | 1,889,732 | 27 |
| skinned character | `aura-production` | 1,889,727 | 27 | 1,889,727 | 27 |
| game loop | `three` | 131,713 | 1 | 131,713 | 1 |
| game loop | `three-msaa` | 131,726 | 1 | 131,726 | 1 |
| game loop | `aura-auto` | 1,679,365 | 12 | 1,679,365 | 12 |
| game loop | `aura-production` | 1,679,344 | 12 | 1,679,344 | 12 |
| shader water | `three` | 132,714 | 1 | 132,714 | 1 |
| shader water | `three-msaa` | 132,733 | 1 | 132,733 | 1 |
| shader water | `aura-auto` | 1,777,343 | 14 | 1,603,655 | 13 |
| shader water | `aura-production` | 1,777,319 | 14 | 1,603,631 | 13 |

## Network through the first cold session

| Scene | Arm | Successful responses | JS body bytes | Total body bytes |
| --- | --- | --- | --- | --- |
| one cube | three | 2 | 520,385 | 520,687 |
| one cube | three-msaa | 2 | 520,403 | 520,710 |
| one cube | aura-auto | 13 | 4,966,280 | 4,966,581 |
| one cube | aura-production | 15 | 5,212,785 | 5,213,086 |
| PBR viewer | three | 4 | 674,299 | 2,553,455 |
| PBR viewer | three-msaa | 4 | 674,340 | 2,553,501 |
| PBR viewer | aura-auto | 35 | 6,304,419 | 8,183,574 |
| PBR viewer | aura-production | 35 | 6,304,440 | 8,183,595 |
| forest | three | 2 | 531,199 | 531,499 |
| forest | three-msaa | 2 | 531,217 | 531,522 |
| forest | aura-auto | 21 | 5,963,804 | 5,964,103 |
| forest | aura-production | 21 | 5,963,825 | 5,964,124 |
| skinned character | three | 3 | 642,117 | 2,802,896 |
| skinned character | three-msaa | 3 | 642,135 | 2,802,919 |
| skinned character | aura-auto | 29 | 6,080,053 | 8,240,831 |
| skinned character | aura-production | 29 | 6,080,074 | 8,240,852 |
| game loop | three | 2 | 528,136 | 528,439 |
| game loop | three-msaa | 2 | 528,154 | 528,462 |
| game loop | aura-auto | 13 | 5,429,200 | 5,429,502 |
| game loop | aura-production | 13 | 5,429,221 | 5,429,523 |
| shader water | three | 2 | 533,100 | 533,406 |
| shader water | three-msaa | 2 | 533,141 | 533,452 |
| shader water | aura-auto | 15 | 5,696,114 | 5,696,419 |
| shader water | aura-production | 15 | 5,696,135 | 5,696,440 |

## Ratios, `aura-auto` over `three-msaa`

| Scene | Frame ms | CPU ms | First frame ms | Draw calls | Triangles | Heap MB | Garbage KB / frame | JS gzip bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| one cube | 1.40x | 0.1 against 0.0 | 1.94x | 1 / 1 | 1.00x | 3.79x | 7.08x | 11.50x |
| PBR viewer | 5.00x | 7.00x | 1.61x | 22 / 20 | 1.00x | 4.44x | 14.24x | 11.26x |
| forest | 1.68x | 11.00x | 2.50x | 8 / 7 | 1.07x | 5.68x | 11.86x | 13.93x |
| skinned character | 3.22x | 17.00x | 2.38x | 10 / 5 | 2.00x | 6.78x | 35.90x | 11.69x |
| game loop | 2.00x | 0.7 against 0.0 | 2.42x | 20 / 19 | 2.95x | 4.88x | 29.87x | 12.75x |
| shader water | 1.13x | 0.3 against 0.0 | 3.53x | 4 / 4 | 1.00x | 4.33x | 16.93x | 13.39x |

## Paired frames

Left: `three-msaa`. Right: `aura-auto`. Capture A above capture B.

- `m4-max-metal-webgl2.baseline.png`
- `m4-max-metal-webgl2.pbr-viewer.png`
- `m4-max-metal-webgl2.forest.png`
- `m4-max-metal-webgl2.skinned-character.png`
- `m4-max-metal-webgl2.game-loop.png`
- `m4-max-metal-webgl2.shader-water.png`
