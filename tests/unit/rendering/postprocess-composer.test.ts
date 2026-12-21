import { describe, expect, it } from "vitest";
import {
  MockRenderDevice,
  PostProcessComposer,
  createPostProcessCapabilityReport,
  createDepthTextureBinding,
  type RenderTarget
} from "../../../packages/rendering/src";

describe("PostProcessComposer", () => {
  it("runs public postprocess passes through reusable ping-pong render targets", () => {
    const device = new MockRenderDevice();
    const source = device.createRenderTarget({ width: 3, height: 1, label: "composer-source" }) as RenderTarget & { colorPixels: Uint8Array };
    const output = device.createRenderTarget({ width: 3, height: 1, label: "composer-output" });
    source.colorPixels.set([
      0, 0, 0, 255,
      255, 255, 255, 255,
      0, 0, 0, 255
    ]);

    const composer = new PostProcessComposer({ device, width: 3, height: 1, label: "unit-composer" });
    const before = device.getDiagnostics();

    const diagnostics = composer.render({
      source,
      target: output,
      passes: [
        { name: "bloom", options: { threshold: 0.9, intensity: 1, radius: 1 } },
        { name: "fxaa", options: { edgeThreshold: 0.1, subpixelBlend: 0 } }
      ]
    });

    device.setRenderTarget(output);
    // Separable Gaussian bloom (radius 1 -> sigma 0.5, taps [0.79788, 0.10798],
    // weightSum 1.01384), mirroring the native `webgl2-bloom-blur` program. The
    // previous 85 came from a uniform box average the native path no longer uses.
    expect(Array.from(device.readPixels(0, 0, 3, 1))).toEqual([
      27, 27, 27, 255,
      255, 255, 255, 255,
      27, 27, 27, 255
    ]);
    expect(diagnostics).toMatchObject({
      width: 3,
      height: 1,
      passCount: 2,
      pingPongTargets: 2,
      textureCount: 2,
      lastPasses: ["bloom", "fxaa"],
      presentedToBackbuffer: false,
      outputTargetLabel: "composer-output"
    });
    expect(device.getDiagnostics().renderTargets).toBe(before.renderTargets);

    composer.dispose();
    source.dispose();
    output.dispose();
    expect(device.getDiagnostics()).toMatchObject({
      renderTargets: 0,
      textures: 0
    });
  });

  it("presents to the backbuffer when no output target is supplied", () => {
    const device = new MockRenderDevice();
    const source = device.createRenderTarget({ width: 1, height: 1, label: "present-source" }) as RenderTarget & { colorPixels: Uint8Array };
    source.colorPixels.set([128, 64, 0, 255]);
    const composer = new PostProcessComposer({ device, width: 1, height: 1 });

    const diagnostics = composer.render({
      source,
      passes: [{ name: "tone-mapping", options: { exposure: 2, gamma: 1, operator: "reinhard", outputColorSpace: "linear" } }]
    });

    expect(diagnostics.presentedToBackbuffer).toBe(true);
    expect(Array.from(device.readPixels(0, 0, 1, 1))).toEqual([128, 85, 0, 255]);
    composer.dispose();
    source.dispose();
  });

  it("resizes ping-pong targets and validates source dimensions", () => {
    const device = new MockRenderDevice();
    const composer = new PostProcessComposer({ device, width: 2, height: 2 });
    expect(device.getDiagnostics()).toMatchObject({ renderTargets: 2, textures: 2 });

    composer.resize(4, 1);
    expect(composer.getDiagnostics()).toMatchObject({ width: 4, height: 1, pingPongTargets: 2 });
    expect(device.getDiagnostics()).toMatchObject({
      renderTargets: 2,
      textures: 2,
      disposedRenderTargets: 2,
      disposedTextures: 2
    });

    const wrongSize = device.createRenderTarget({ width: 2, height: 2, label: "wrong-size" });
    expect(() => composer.render({ source: wrongSize })).toThrow(/dimensions/);
    wrongSize.dispose();
    composer.dispose();
  });

  it("supports depth-aware public composer passes when the caller provides depth data", () => {
    const device = new MockRenderDevice();
    const source = device.createRenderTarget({ width: 3, height: 3, label: "depth-source" }) as RenderTarget & { colorPixels: Uint8Array };
    source.colorPixels.fill(180);
    for (let index = 3; index < source.colorPixels.length; index += 4) source.colorPixels[index] = 255;
    const output = device.createRenderTarget({ width: 3, height: 3, label: "depth-output" });
    const depth = createDepthTextureBinding({
      label: "composer-depth",
      width: 3,
      height: 3,
      data: new Float32Array([
        0.9, 0.9, 0.9,
        0.9, 0.2, 0.9,
        0.9, 0.9, 0.9
      ])
    });
    const composer = new PostProcessComposer({ device, width: 3, height: 3 });

    composer.render({
      source,
      target: output,
      passes: [
        { name: "ssao", options: { depth, radius: 1, intensity: 0.4 } },
        { name: "outline", options: { width: 1, threshold: 0.01, opacity: 0.8 } }
      ]
    });

    device.setRenderTarget(output);
    expect(Array.from(device.readPixels(0, 0, 3, 3))).not.toEqual(Array.from(source.colorPixels));
    composer.dispose();
    source.dispose();
    output.dispose();
  });

  it("reports supported and unsupported postprocess effects per backend capability", () => {
    const device = new MockRenderDevice();
    const report = createPostProcessCapabilityReport(device);

    expect(report.backend).toBe("mock");
    expect(report.supportedEffects).toEqual(expect.arrayContaining([
      "bloom",
      "tone-mapping",
      "depth-of-field-with-depth-binding",
      "ssao-with-depth-binding",
      "fxaa",
      "taa",
      // options-truth lane (533e853796): SMAA runs on the legacy post chain, so it moved from unsupported to supported.
      "smaa"
    ]));
    expect(report.unsupportedEffects.map(({ name }) => name)).not.toContain("smaa");
    expect(report.supportsRenderTargets).toBe(true);
    expect(report.supportsPresentation).toBe(true);
    expect(report.supportsPixelReadback).toBe(true);
    expect(report.supportsRendererOwnedDepthEffects).toBe(true);
    expect(report.unsupportedEffects).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "hdr-render-target-postprocess", requiredCapability: "hdr-render-targets" }),
      expect.objectContaining({ name: "hdr-float-readback-postprocess", requiredCapability: "float-readback" })
    ]));
  });

  it("composes the complete advertised pass catalog through one typed public path", () => {
    const device = new MockRenderDevice();
    const width = 5;
    const height = 5;
    const source = device.createRenderTarget({ width, height, label: "catalog-source" }) as RenderTarget & { colorPixels: Uint8Array };
    const output = device.createRenderTarget({ width, height, label: "catalog-output" });
    for (let index = 0; index < width * height; index += 1) {
      source.colorPixels[index * 4] = index % 2 === 0 ? 245 : 25;
      source.colorPixels[index * 4 + 1] = index % 3 === 0 ? 180 : 42;
      source.colorPixels[index * 4 + 2] = index % 5 === 0 ? 220 : 18;
      source.colorPixels[index * 4 + 3] = 255;
    }
    const depth = createDepthTextureBinding({ label: "catalog-depth", width, height, data: new Float32Array(width * height).map((_, index) => index % 2 === 0 ? 0.25 : 0.75) });
    const velocity = new Float32Array(width * height * 2).fill(1.5);
    const history = new Uint8Array(source.colorPixels).reverse();
    const composer = new PostProcessComposer({ device, width, height, label: "catalog-composer" });
    const diagnostics = composer.render({
      source,
      target: output,
      passes: [
        { name: "bloom" },
        { name: "tone-mapping", options: { operator: "aces" } },
        { name: "tone-mapping-preset", preset: "cinematic" },
        { name: "color-grade", options: { contrast: 1.1 } },
        { name: "chromatic-aberration", options: { strength: 1 } },
        { name: "film-grain", options: { seed: 16 } },
        { name: "depth-of-field", options: { depth, maxRadius: 1 } },
        { name: "motion-blur", options: { velocity, samples: 3 } },
        { name: "ssao", options: { depth, radius: 1 } },
        { name: "ssr", options: { depth, maxDistance: 2 } },
        { name: "taa", options: { history, blend: 0.2 } },
        { name: "outline" },
        { name: "fxaa" }
      ]
    });

    expect(diagnostics.passCount).toBe(13);
    expect(diagnostics.lastPasses).toEqual([
      "bloom", "tone-mapping", "tone-mapping-preset", "color-grade", "chromatic-aberration", "film-grain", "depth-of-field", "motion-blur", "ssao", "ssr", "taa", "outline", "fxaa"
    ]);
    expect(diagnostics.pingPongTargets).toBe(2);
    composer.dispose();
    source.dispose();
    output.dispose();
    expect(device.getDiagnostics()).toMatchObject({ renderTargets: 0, textures: 0 });
  });
});
