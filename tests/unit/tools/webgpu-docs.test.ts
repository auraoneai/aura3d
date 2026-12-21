import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Both pages state the backend truth at HEAD (`resolveBackendOptions` and `selectProductionRenderer`):
 * WebGL2 is the default, `renderer.backend: "auto"` tries WebGPU and falls back to WebGL2, `"webgpu"` is strict
 * unless `allowFallback` is set, and nothing claims full or general visual-parity WebGPU support.
 */
describe("WebGPU public fallback docs", () => {
  for (const page of ["docs/rendering/webgpu-fallback.md", "docs/rendering/webgpu-hardware-matrix.md"]) {
    it(`${page} states the shipping backends and makes no full-support claim`, () => {
      const docs = readFileSync(page, "utf8");
      expect(docs).toContain("WebGL2 and WebGPU both ship");
      expect(docs).toContain("WebGL2 is the default backend");
      expect(docs).toContain("carries no general visual-parity claim");
      expect(docs).not.toContain("WebGL2 is the only shipping backend");
      expect(docs).not.toMatch(/full (real-hardware )?WebGPU support(?! is not)/i);
    });
  }

  it("webgpu-fallback.md documents the auto/webgpu selection and fallback rules", () => {
    const docs = readFileSync("docs/rendering/webgpu-fallback.md", "utf8");
    expect(docs).toMatch(/\| `"auto"` \| WebGPU first, WebGL2 on the same canvas[^|]*\| `true` \|/);
    expect(docs).toMatch(/\| `"webgpu"` \| WebGPU only[^|]*\| `false` \|/);
    for (const code of ["BACKEND_FALLBACK", "WEBGPU_RENDERING_UNAVAILABLE", "WEBGPU_FALLBACK_UNAVAILABLE", "WEBGPU_CANVAS_IN_USE", "backendSelection"]) {
      expect(docs).toContain(code);
    }
  });
});
