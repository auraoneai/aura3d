# Real-GPU capture

Why: every earlier check ran on SwiftShader (software GL). Real GPUs (ANGLE/Metal on a Mac, NVIDIA on a VM) expose shader, depth-precision, half-float and frame-rate bugs that software GL hides. `capture.mjs` probes `UNMASKED_RENDERER_WEBGL` and **refuses to run on a software renderer** (use `--allow-software` only for smoke tests).

## Run it on a Mac (the owner's view: real GPU, retina)

```sh
cd platforms/aura3d
REAL_GPU_HEADLESS=false tools/real-gpu/run.sh all          # every scenario: the 35 live games plus variants, production, DPR 2, 1440x900
REAL_GPU_HEADLESS=false tools/real-gpu/run.sh links,hoops  # a subset
```

Screenshots and `report.json` (renderer string, console errors, page errors, failed or 4xx requests per game) land in `evidence/real-gpu/<date>/`. Run it yourself: it opens a real Chrome window, so agents must not run it on the Mac (policy: no local Playwright).

## Run it on a GPU VM

Needs the NVIDIA driver (`nvidia-smi`), `google-chrome-stable` and `node` + the repo's `playwright`:

```sh
CHROME_PATH=/usr/bin/google-chrome-stable tools/real-gpu/run.sh all
```

Check `report.json` -> `renderer` shows NVIDIA/ANGLE (Vulkan), not SwiftShader. Delete the VM and its disks when done.

## Flash check

`flash-check.mjs` records each live game with `?autoplay=1`, draws the page's full-screen HTML layers (screen flash, vignette, reveal) back over
the canvas frames, and runs `aura3d film qa` (WCAG 2.3.1) on the result. It needs FFmpeg and the published CLI, and uses one browser at a time:

```sh
node tools/real-gpu/flash-check.mjs --base https://auraone.ai/aura3d --out /tmp/flash --games beat-hopper --clips 3
```

A software renderer, or a clip under 25 fps, is reported as "not measured", never as passed. A run with
WebGPU validation errors is reported as "GPU errors": a rejected draw leaves a wrong picture, and the engine does not log it. HTML text, buttons and layers smaller than a fifth of
the screen are not part of the check. A pass is evidence, not a safety certification.

## Scenarios

`scenarios.json` holds the per-game steps (click text, hold keys, screenshot bursts, and `evaluate`: a page expression such as `__AURA_VFX_DEBUG__()` whose JSON result lands in `report.json` under the game's `evaluations`, after the step's shot). Add a game by adding an entry. `REAL_GPU_BASE=https://<preview>.aura3d.pages.dev` targets a Cloudflare Pages preview deployment instead of production.
