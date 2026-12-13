# Bunker Zero startup

If a required Idol GLB fails to load during startup, the route shows the model ID and the load error immediately. It logs a `BZ_STARTUP` error and does not wait for the rest of the renderer's model batch to settle before showing the failure.

The HDRI and the Idol models are separate loads. A successful HDRI response does not prove that the route mounted or that pixel-backed IBL is ready. A slim ACR run must stage the 27 shared GLBs listed in `src/art/idol-assets.ts` via `PUBLIC_ASSETS`, in addition to `EXTRA_DIRS=apps/showcase-bunker-zero` for the route and its local assets. Stage the GLB bytes, not Git LFS pointers. Use `--grep=@f1-webgl2` for WebGL2 and `--grep=@f1-webgpu @headed-xvfb` for WebGPU in `SPECS`.
