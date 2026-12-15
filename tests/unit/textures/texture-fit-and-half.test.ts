import { describe, expect, it } from "vitest";
import { textureUtilBuilders as texture, type AuraFittableTexture } from "../../../packages/engine/src/agent-api/textureUtils";

describe("texture utility compatibility options", () => {
  it("round trips every finite binary16 value, including signed zero and subnormals", () => {
    for (let bits = 0; bits <= 0xffff; bits++) {
      if ((bits & 0x7c00) === 0x7c00) continue;
      const encoded = texture.toHalfFloat(texture.fromHalfFloat(bits));
      if (encoded !== bits) throw new Error(`0x${bits.toString(16)} encoded as 0x${encoded.toString(16)}`);
    }
    expect(texture.fromHalfFloat(0x8000)).toBe(-0);
    expect(texture.toHalfFloat(1)).toBe(0x3c00);
  });

  it("only saturates when explicitly requested and remains an Array.map callback", () => {
    expect([70000, -70000, Infinity, -Infinity].map(texture.toHalfFloat)).toEqual([0x7c00, 0xfc00, 0x7c00, 0xfc00]);
    const saturated = (value: number) => texture.toHalfFloat(value, { overflow: "saturate" });
    expect([70000, -70000, Infinity, -Infinity, -0].map(saturated)).toEqual([0x7bff, 0xfbff, 0x7bff, 0xfbff, 0x8000]);
    expect(texture.fromHalfFloat(saturated(NaN))).toBeNaN();
    expect(texture.toHalfFloat(70000, { overflow: "ieee" })).toBe(0x7c00);
  });

  it("preserves authored pivot and rotation on request while fitting and resets by default", () => {
    const authored = { center: [0.25, 0.75] as const, rotation: 0.4 };
    const handle: AuraFittableTexture = { texture: { width: 2, height: 1 }, repeat: [1, 1], offset: [0, 0], ...authored };
    const options = { preserveRotationAndCenter: true };
    expect(texture.cover(handle, 1, options)).toMatchObject({ ...authored, repeat: [0.5, 1], offset: [0.25, 0] });
    expect(texture.contain(handle, 1, options)).toMatchObject({ ...authored, repeat: [1, 2], offset: [0, -0.5] });
    expect(texture.fill(handle, options)).toMatchObject({ ...authored, repeat: [1, 1], offset: [0, 0] });
    expect(texture.fill(handle)).toMatchObject({ center: [0, 0], rotation: 0, repeat: [1, 1], offset: [0, 0] });
  });

  it("counts whole format-specific blocks per layer, including minimum footprints", () => {
    expect(texture.byteLength(10, 5, "astc-5x4-rgba-unorm", 3)).toBe(192);
    expect(texture.byteLength(1, 1, "pvrtc-2bpp-rgb-unorm")).toBe(32);
    expect(texture.byteLength(255, 255, "bc7-rgba-unorm")).toBe(65536);
  });
});
