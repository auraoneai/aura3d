import { describe, expect, it } from "vitest";
import { bakeColorLutTexture, parse3DLCube, type BakedColorLut } from "../../packages/assets/src/loaders/ColorLutLoaders";
import { parseImageFormat } from "../../packages/assets/src/loaders/ImageFormatLoaders";
import { createRootPostPipeline } from "../../packages/engine/src/agent-api/postBridge";
import { postEffectBuilders } from "../../packages/engine/src/agent-api/nodes/effects.post";
import { texture } from "../../packages/engine/src/agent-api/nodes/texture";
import { QUALITY_TIERS } from "../../packages/rendering/src/contracts/quality";

describe("R187-599/601 texture and display bridges", () => {
  it("carries the baked table into the shared post pipeline and preserves upload identity", () => {
    const source = parse3DLCube("0 1\n" + "0 0 0\n1 0 0\n".repeat(4));
    const lut = bakeColorLutTexture(source);
    const grade = (table: BakedColorLut, intensity: number) => {
      const node = postEffectBuilders.colorGrade({ lut: table, lutIntensity: intensity }).toJSON();
      return createRootPostPipeline({ nodes: [node] } as never, undefined, undefined, QUALITY_TIERS.high);
    };
    const first = grade(lut, 0.6).options.lut;
    expect(first).toMatchObject({ data: lut, intensity: 0.6 });
    const second = grade(lut, 0.3).options.lut;
    expect(second).toEqual({ ...first as object, intensity: 0.3 });
    expect(grade(bakeColorLutTexture(source), 0.6).options.lut).not.toEqual(first);
    const invalid = grade({ ...lut, data: new Float32Array(1) }, 1);
    expect(invalid.options.lut).toBeUndefined();
    expect(invalid.diagnostics.map(d => d.code)).toContain("POST_LUT_UNAVAILABLE");
  });

  it("keeps JPEG XL half floats in texture.fromNativeImage", async () => {
    const image = await parseImageFormat(Uint8Array.of(255, 10, 3), "jxl", {
      codecs: { jxl: () => ({ width: 1, height: 1, data: Float32Array.of(4, 2, 0, 1), colorSpace: "linear" }) }
    });
    const handle = texture.fromNativeImage(image);
    try {
      expect(handle.texture.format).toBe("rgba16f");
      expect(handle.texture.mipLevels[0]!.data).toEqual(Uint16Array.of(0x4400, 0x4000, 0, 0x3c00));
    } finally {
      handle.dispose();
    }
  });
});
