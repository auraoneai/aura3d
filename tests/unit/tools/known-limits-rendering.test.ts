import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("renderer known limits", () => {
  it("keeps large-scene culling, PBR environment, material, and shadow caveats explicit", () => {
    const knownLimits = readFileSync("docs/project/status/known-limits.md", "utf8");

    // invariant: source must keep `Renderer scene frustum culling is implemented` — keeps large-scene culling, PBR environment, material, and shadow caveats explicit
    expect(knownLimits).toContain("Renderer scene frustum culling is implemented");
    expect(knownLimits).toContain("not a broad large-scene performance claim");
    expect(knownLimits).toContain("GGX PMREM, RGBE HDR file loading");
    expect(knownLimits).toContain("TEXCOORD_0 through TEXCOORD_7");
    // These draw since 6.5.0; the page must not list them as unsupported again.
    expect(knownLimits).not.toMatch(/OpenEXR decoding[^.]*unsupported/);
    expect(knownLimits).not.toMatch(/Rayleigh\/Mie atmosphere[^.]*unsupported/);
    expect(knownLimits).toContain("base normal, clearcoat normal, anisotropy");
    expect(knownLimits).toContain("generated-tangent-uv-mismatch");
    // Protect the actual restriction instead of restoring the obsolete UV0-only claim.
    const resourceSource = readFileSync("packages/assets/src/GLTFRenderResources.ts", "utf8");
    expect(resourceSource).toContain("renderedTexCoord !== info.texCoord");
    expect(resourceSource).toContain("unsupported-texcoord-set");
    expect(resourceSource).toContain("info.texCoord <= 7 ? info.texCoord : 0");
    expect(resourceSource).toContain("generated-tangent-uv-mismatch");
    expect(knownLimits).toContain("bounded KTX2/Basis transcoding coverage");
    expect(knownLimits).toContain("GPU capability-driven format selection");
    expect(knownLimits).toContain("no product-studio material-matrix visual coverage");
    expect(knownLimits).toContain("unit-level moving-camera cascade split stress");
    expect(knownLimits).toContain("At most 6 local lights cast shadows at once");
    expect(knownLimits).toContain("browser visual stress for long moving-camera paths");
  });
});
