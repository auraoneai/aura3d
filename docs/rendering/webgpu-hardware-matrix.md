# WebGPU Hardware Matrix

> **Status: WebGL2 and WebGPU both ship.** WebGL2 is the default backend; `renderer.backend: "auto"` uses WebGPU where the browser and scene support it and falls back to WebGL2 otherwise, and `"webgpu"` requires it. WebGPU output carries no general visual-parity claim with WebGL2: a route may claim WebGPU rendering only after its own real-GPU check.

Backend selection and fallback rules: [webgpu-fallback.md](webgpu-fallback.md).

## What counts as evidence

- A WebGPU claim names the route, browser, GPU and the report that recorded it. Native WebGPU rendering claims are
  limited to the workloads and routes in `tests/reports/webgpu-current-architecture/report.json`
  (see `docs/project/claim-guidelines.md`).
- A route switched to `backend: "auto"` needs a real-GPU check showing the WebGPU frame matches WebGL2 with no
  errors (routes that read a `?backend=` query parameter, such as `examples/aura-slam`, can force `webgl2` for the comparison).
- A run where `app.diagnostics().renderer.backendSelection.active` is `"webgl2"` is WebGL2 evidence, even when
  `requested` was `"auto"` or `"webgpu"`.
- Headless or software-adapter runs prove selection and fallback logic, not hardware rendering.
