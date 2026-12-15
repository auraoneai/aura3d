import { expect, it } from "vitest";
import { isTextureInstance } from "../../../packages/rendering/src/textures/TextureIdentity";
import { uvTransformMatrix } from "../../../packages/rendering/src/materials/uvTransformMatrix";

it("recognizes raw textures and bindings after the texture module loads", async () => {
  const pixels = { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) };
  expect(isTextureInstance(pixels)).toBe(false);
  const { Texture } = await import("../../../packages/rendering/src/Texture");
  const { TextureBinding } = await import("../../../packages/rendering/src/TextureBinding");
  const { legacyPhysicalDescriptor } = await import("../../../packages/rendering/src/materials/PhysicalFeatures");
  const resolve = (baseColorTexture: unknown) => {
    const options = { metallic: 0.5, baseColorTexture };
    return legacyPhysicalDescriptor(options).textures.baseColor?.texture;
  };
  class DerivedTexture extends Texture {}
  const texture = new DerivedTexture(pixels);
  try {
    expect(resolve(texture)).toBe(texture);
    expect(resolve(new TextureBinding({ name: "base", texture }))).toBe(texture);
    expect(resolve({ ...texture })).toBeUndefined();
  } finally {
    texture.dispose();
  }
});

it("uses the same column-major UV transform for legacy materials and registered shader features", async () => {
  const features = await import("../../../packages/rendering/src/materials/features");
  expect(features.uvTransformMatrix).toBe(uvTransformMatrix);
  const m = uvTransformMatrix([0.25, 0.5], Math.PI / 2, [2, 3]);
  expect(m[0]).toBeCloseTo(0);
  expect(m[1]).toBe(2);
  expect(m[3]).toBe(-3);
  expect(m[4]).toBeCloseTo(0);
  expect(Array.from(m.slice(6))).toEqual([0.25, 0.5, 1]);
});
