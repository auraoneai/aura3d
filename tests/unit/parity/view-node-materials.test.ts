import { describe, expect, it } from "vitest";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";
import {
  matcapNodeColor, matcapNodeMaterial, normalNodeMaterial, normalPreviewColor, type MatcapNodeOptions
} from "../../../packages/engine/src/agent-api/nodes/material.viewNodes.js";

const map = { kind: "aura-texture-ref", id: "matcap" } as MatcapNodeOptions["map"];
const normalNode = tsl.vec3(tsl.time.sin(), 0, tsl.time.cos()).mul(2);
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const view = { cameraViewMatrix: identity, cameraProjectionMatrix: identity, frontFacing: true, positionWorld: [0, 0, -2] };
const cameraProjectionMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];
const textures = (_: unknown, uv: readonly number[]) => [Math.floor(uv[0]! * 256), Math.floor(uv[1]! * 256), 0, 0.75];

describe("R187-149 procedural view materials", () => {
  it("recovers the rotated normal within one degree after RGB8 quantization and finds its texel", () => {
    const preview = normalPreviewColor(normalNode);
    const lookup = matcapNodeColor({ map, normalNode });
    for (const [time, texel] of [[0, 128], [Math.PI / 2, 254]] as const) {
      const context = { ...view, time, cameraProjectionMatrix, textures };
      const decoded = tsl.evaluate(preview, context).value.map(c => Math.round(c * 255) / 127.5 - 1);
      const cosine = (decoded[0]! * Math.sin(time) + decoded[2]! * Math.cos(time)) / Math.hypot(...decoded);
      expect(Math.acos(cosine) * 180 / Math.PI).toBeLessThan(1);
      expect(tsl.evaluate(lookup, context).value).toEqual([texel, 128, 0, 0.75]);
    }
  });

  it("accounts for perspective off-axis and preserves orthographic projection", () => {
    const lookup = matcapNodeColor({ map, normalNode: [0, 0, 1] });
    const context = { ...view, positionWorld: [1, 0, -1], textures };
    expect(tsl.evaluate(lookup, { ...context, cameraProjectionMatrix }).value[0]).toBe(217);
    expect(tsl.evaluate(lookup, context).value[0]).toBe(128);
    expect(tsl.evaluate(normalPreviewColor([0, 0, 1]), { ...view, frontFacing: false }).value).toEqual([0.5, 0.5, 0]);
  });

  it("rotates world normals into camera space without applying camera translation", () => {
    const cameraViewMatrix = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 7, 8, -5, 1];
    const context = { ...view, cameraViewMatrix, normalWorld: [0, 0, 1], textures };
    expect(tsl.evaluate(normalPreviewColor(), context).value).toEqual([1, 0.5, 0.5]);
    expect(tsl.evaluate(matcapNodeColor({ map }), context).value).toEqual([254, 128, 0, 0.75]);
  });

  it("decodes asset RGB before tint while preserving alpha", () => {
    const asset = { kind: "aura-asset-ref", type: "texture", id: "clay" } as MatcapNodeOptions["map"];
    const sample = matcapNodeColor({ map: asset, uvNode: [0.5, 0.5], colorNode: [0.5, 1, 1] });
    const value = tsl.evaluate(sample, { textures: () => [0.5, 0.02, 1, 0.33] }).value;
    expect(value[0]).toBeCloseTo(0.5 * (0.555 / 1.055) ** 2.4);
    expect(value[1]).toBeCloseTo(0.02 / 12.92);
    expect(value[3]).toBe(0.33);
  });

  it("supports custom UV graphs and projected UV transforms", () => {
    const context = { ...view, textures, uv: [0.25, 0.5] };
    const custom = matcapNodeColor({ map, uvNode: tsl.vec2(tsl.uv().y, tsl.uv().x), colorNode: [1, 0.5, 1] });
    expect(tsl.evaluate(custom, context).value).toEqual([128, 32, 0, 0.75]);
    const transformed = matcapNodeColor({ map, normalNode: [1, 0, 0], uvNode: uv => tsl.vec2(uv.y, uv.x) });
    expect(tsl.evaluate(transformed, context).value).toEqual([128, 254, 0, 0.75]);
  });

  it("emits both backend stages and validates the material specs", () => {
    for (const spec of [normalNodeMaterial({ normalNode }), matcapNodeMaterial({ map, normalNode })]) {
      expect(spec.kind).toBe("custom");
      expect(spec.custom!.glsl.fragment).toContain("viewMatrix");
      expect(spec.custom!.wgsl!.fragment).toContain("u_viewMatrix");
    }
    const result = tsl.compile({ colorNode: matcapNodeColor({ map, normalNode }) });
    expect(result.fragment).toContain("texture(");
    expect(result.wgsl!.fragment).toContain("textureSample(");
  });

  it("rejects wrong types and ignored slots", () => {
    expect(() => normalNodeMaterial({ normalNode: tsl.uv() })).toThrow(/vec3/);
    expect(() => matcapNodeMaterial({ map, uvNode: normalNode })).toThrow(/vec2/);
    expect(() => matcapNodeMaterial({ map, normalNode, uvNode: tsl.uv() })).toThrow(/callback/);
    expect(() => normalNodeMaterial({ roughnessNode: 1 } as never)).toThrow(/unsupported/);
  });
});
