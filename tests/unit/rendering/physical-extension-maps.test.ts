import { describe, expect, it } from "vitest";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { SkinnedLitMaterial } from "../../../packages/rendering/src/SkinnedLitMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { webgpuExtensionAtlasUniforms } from "../../../packages/rendering/src/WebGPUExtensionAtlas";

const map = () => new Texture({ width: 1, height: 1, data: new Uint8Array([255, 0, 128, 255]), colorSpace: "linear" });

describe("physical extension maps", () => {
  it("plans simultaneous sparse coat, sheen, transmission and volume maps", () => {
    const texture = map();
    const material = new TexturedPBRMaterial({
      baseColorTexture: texture, clearcoatTexture: texture, clearcoatFactor: 1,
      sheenColorTexture: texture, sheenColorFactor: [1, 1, 1],
      transmissionTexture: texture, transmissionFactor: 1, dispersion: 8,
      volumeThicknessTexture: texture, volumeThicknessFactor: 1.2
    });
    expect(material.requiresGeneratedLobes).toBe(true);
    for (const slot of ["clearcoat", "sheenColor", "volumeThickness", "transmission"]) {
      expect(material.getParameter(`u_${slot}TextureEnabled`)).toBe(1);
    }
    material.dispose();
    texture.dispose();
  });

  it("scales the coat axes independently of the base normal", () => {
    const material = new TexturedPBRMaterial({ normalScale: 0.7, clearcoatNormalScale: [1, -1] });
    const packed = webgpuExtensionAtlasUniforms(material.getParameters());
    expect([packed[262], packed[262]! + packed[275]!]).toEqual([1, -1]);
    expect(material.getParameter("u_normalScale")).toBe(0.7);
    expect(() => new TexturedPBRMaterial({ clearcoatNormalScale: [1, NaN] })).toThrow(/clearcoatNormalScale/);
    material.dispose();
  });

  it("keeps signed bump transforms and UV selectors separate on a skinned surface", () => {
    const texture = map();
    const material = new SkinnedLitMaterial({
      bumpTexture: new TextureBinding({ name: "height", texture,
        transform: { scale: [2, 3], offset: [0.25, 0.5] } }),
      bumpTextureTransform: { scale: [-2, 3], rotation: Math.PI / 2 },
      normalTexture: new TextureBinding({ name: "normal", texture }),
      bumpTextureTexCoord: 1, bumpFactor: 1, clearcoatNormalScale: [-1, 1]
    });
    const binding = material.getParameter("u_bumpTexture") as TextureBinding;
    const [x, y] = binding.transformUV([0.5, 0.25]);
    expect(x).toBeCloseTo(-0.5);
    expect(y).toBeCloseTo(-0.5);
    expect(material.getParameter("u_bumpTextureScale")).toEqual([-2, 3]);
    expect(material.getParameter("u_bumpTextureTexCoord")).toBe(1);
    expect(material.getParameter("u_normalTextureTexCoord")).toBe(0);
    expect(material.getParameter("u_normalTextureScale")).toEqual([1, 1]);
    expect(material.getParameter("u_clearcoatNormalYDelta")).toBe(2);
    expect(() => new SkinnedLitMaterial({ bumpFactor: 101 })).toThrow(/bumpFactor/);
    material.dispose();
    texture.dispose();
  });
});
