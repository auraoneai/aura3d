import { describe, expect, it, vi } from "vitest";
import { AsciiOutput } from "../../../packages/addons/src/effects/AsciiOutput";
import { radialGradientMask, renderPixelScene, resolvePixelScene, retroSceneMaterial } from "../../../packages/addons/src/effects/PixelSceneOutput";
import { nativeScreenControls, validateNativePostEffect } from "../../../packages/rendering/src/post/NativeEffectShaders";
import { cellScale } from "../../../packages/rendering/src/post/ColorCells";
import { ShaderLibrary, TextureBinding, Texture, type Renderer } from "@aura3d/rendering";

describe("retro outputs", () => {
  it("keeps styled RGB in character order including transparent cells and Unicode inversion", () => {
    const output = new AsciiOutput({ width: 8, height: 1, styled: true, invert: true, characters: "0123456🟢" });
    const pixels = new Uint8Array([0, 40, 72, 104, 136, 168, 200, 232].flatMap((x, i) => i ? [x, x, x, 255] : [255, 12, 23, 0]));
    const result = output.renderPixels({ width: 8, height: 1, pixels });
    expect(result.text).toBe("🟢6543210");
    expect([...result.colors!]).toEqual([0, 40, 72, 104, 136, 168, 200, 232].flatMap(x => [x, x, x]));
    output.dispose();
  });

  it("reduces before async readback and releases both targets", async () => {
    const targets: { dispose: ReturnType<typeof vi.fn> }[] = [];
    const device = {
      kind: "webgpu", getRenderTarget: () => null, setRenderTarget: vi.fn(),
      createRenderTarget(options: object) {
        const target = { ...options, colorTexture: { format: "rgba8", dimension: "2d" }, dispose: vi.fn() };
        targets.push(target);
        return target;
      },
      reduceColorCells: vi.fn(async (a, b) => { expect(cellScale(a, b)).toBe(4); }),
      readRenderTarget: vi.fn(async ({ target }) => {
        expect(target).toMatchObject({ width: 2, height: 1 });
        return new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
      })
    };
    const renderer = { device, renderAsync: vi.fn() } as unknown as Renderer;
    const output = new AsciiOutput({ width: 2, height: 1, sampleScale: 4, styled: true });
    expect([...(await output.render(renderer, [])).colors!]).toEqual([255, 0, 0, 0, 255, 0]);
    expect(device.reduceColorCells).toHaveBeenCalledTimes(1);
    output.dispose();
    expect(targets).toHaveLength(2);
    for (const target of targets) expect(target.dispose).toHaveBeenCalledTimes(1);
    const frame = await renderPixelScene(renderer, [], { width: 5, height: 2, size: 3 });
    expect(frame).toMatchObject({ sourceWidth: 2, sourceHeight: 1 });
    expect(targets[2]!.dispose).toHaveBeenCalledTimes(1);
    expect(device.setRenderTarget).toHaveBeenLastCalledWith(null);
  });

  it("restores top-row order for bottom-up WebGPU render-target transfers", async () => {
    const device = {
      kind: "webgpu", getRenderTarget: () => null, setRenderTarget: vi.fn(),
      createRenderTarget: (options: object) => ({ ...options, dispose: vi.fn() }),
      readRenderTarget: async () => new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255])
    };
    const renderer = { device, renderAsync: vi.fn() } as unknown as Renderer;
    const output = new AsciiOutput({ width: 1, height: 2, characters: ".#", sampleScale: 1 });
    expect((await output.render(renderer, [])).text).toBe("#\n.");
    output.dispose();
    const frame = await renderPixelScene(renderer, [], { width: 1, height: 2, size: 1 });
    expect([...frame.pixels]).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
  });

  it("constructs portable snapped UV and guide materials and evaluates mask endpoints", async () => {
    expect([0, .25, .5, .75, 1].map(x => radialGradientMask(x, .25, .75))).toEqual([1,1,.5,0,0]);
    const library = new ShaderLibrary();
    const texture = new Texture({ width: 1, height: 1, data: new Uint8Array(4) });
    const options = { width: 8, height: 8, size: 2, shaderLibrary: library, retro: true, normalEdge: 1 };
    const material = retroSceneMaterial(library, new TextureBinding({ name: "u_image", texture }), options);
    expect(material.diagnostics).toEqual([]);
    const device = { kind: "webgl2", getRenderTarget: () => null, setRenderTarget: vi.fn(), createRenderTarget: () => ({ dispose: vi.fn() }), readRenderTarget: async () => new Uint8Array(64) };
    const render = vi.fn();
    await renderPixelScene({ device, render } as unknown as Renderer, [], options);
    expect(render).toHaveBeenCalledTimes(2);
    material.dispose();
    texture.dispose();
  });

  it("resolves exact nearest blocks and isolates normal and depth discontinuities", () => {
    const color = new Uint8Array(12).fill(255);
    const guide = new Uint8Array([128,128,255,100, 128,128,255,200, 128,255,128,200]);
    const sample = (depthEdge: number, normalEdge: number) => {
      const out = resolvePixelScene({ width: 6, height: 2, size: 2, depthEdge, normalEdge }, color, guide);
      return [...out.pixels.filter((_, i) => i % 4 === 0)];
    };
    expect(sample(1,0)).toEqual([255,255,0,0,255,255,255,255,0,0,255,255]);
    expect(sample(0,1)).toEqual([255,255,255,255,0,0,255,255,255,255,0,0]);
  });

  it("replays deterministic windows and keeps displacement and separation independent", () => {
    const effect = { kind: "glitch", intensity: 1, seed: 88, separation: 4, startFrame: 2, endFrame: 11, period: 4, duration: 2 } as const;
    const replay = () => Array.from({ length: 14 }, (_, i) => i).filter(i => nativeScreenControls(effect, i)[0]);
    validateNativePostEffect(effect);
    expect(replay()).toEqual([2,3,6,7,10]);
    expect(replay()).toEqual(replay());
    expect([...nativeScreenControls(effect, 2).slice(0,3)]).toEqual([1,0,4]);
    expect(() => validateNativePostEffect({ ...effect, duration: 5 })).toThrow(/window/);
  });

  it("packs authored phase, channel rotations, all shapes and blends into the shared shader layout", () => {
    const shapes = ["dot", "ellipse", "line", "square", "diamond"] as const;
    const blends = ["linear", "add", "multiply", "lighter", "darker"] as const;
    shapes.forEach((shape, index) => {
      const pattern = { kind: "halftone", size: 6, strength: 0, angle: 0, shape, blendMode: blends[index]!, channelAngles: [0, .25, .75], scatter: .5 } as const;
      validateNativePostEffect(pattern);
      expect([...nativeScreenControls(pattern, 0).slice(4,11)]).toEqual([0,.25,.75,0,index,.5,index]);
      expect([...nativeScreenControls({ ...pattern, kind: "dot-screen", center: [.25, .5], scale: 2, monochrome: true }, 0).slice(0,4)]).toEqual([.25,.5,2,1]);
    });
  });
});
