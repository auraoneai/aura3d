import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { AuraAssetRef } from "../../../packages/engine/src/agent-api/nodes/types";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { DepthPass, ForwardPass, Geometry, VertexBuffer, VertexFormat, globalShaderSource, MockRenderDevice } from "../../../packages/rendering/src";
import { checkWgslTwin } from "../apps/wgslTwinChecks";

const map = { kind: "aura-asset-ref", type: "texture", id: "mask", url: "/mask.png" } as AuraAssetRef<"texture">;
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;
const validator = spawnSync("glslangValidator", ["--version"]).status === 0;

describe("classic portable surface programs", () => {
  it.each(["cube", "probe"])("draws 100 unlit %s reflections in a single call", source => {
    const cube = texture.cube({ faces: Array.from({ length: 6 }, () => new Uint8Array(4).fill(255)), colorSpace: "linear" });
    const probe = { kind: "environment-probe", specularCube: cube.texture, mipCount: 1, faceSize: 64,
      sh9: new Float32Array(27), shTexture: null, background: null, source: "hdri", dispose() {} } as const;
    const spec = material.basic({ envMap: source === "cube" ? cube : { probe }, envMapRotation: Math.PI / 2, envMapIntensity: 0.6 }).custom!;
    const shader = createCustomShaderMaterial(spec);
    const device = new MockRenderDevice();
    const geometry = Geometry.litCube(1);
    try {
      expect(shader.sources.glsl.fragment).toContain("samplerCube u_clEnvMap");
      expect(shader.sources.wgsl!.fragment).not.toContain("clEquirectUv");
      const instanceTransforms = new Float32Array(Array.from({ length: 100 }, () => identity).flat());
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ material: shader, geometry, modelMatrix: identity, instanceTransforms }] })
        .execute({ device, width: 8, height: 8 });
      device.endFrame();
      expect(device.drawCommands).toHaveLength(1);
      expect(device.drawCommands[0]!.instanceCount).toBe(100);
      expect(device.drawCommands[0]!.uniforms!.get("u_clEnvMap")).toMatchObject({ texture: cube.texture });
      expect(device.drawCommands[0]!.uniforms!.get("u_clEnvIntensity")).toBeCloseTo(0.6);
      expect(device.drawCommands[0]!.uniforms!.get("u_clEnvRotation")).toBeCloseTo(Math.PI / 2);
      expect(shader.sources.glsl.fragment).not.toContain("u_lightData");
    } finally {
      geometry.dispose(); shader.dispose(); cube.dispose(); device.dispose();
    }
  });

  it("submits a morphed, skinned toon mesh through forward and depth palette variants", () => {
    const shader = createCustomShaderMaterial(material.toon({ steps: 4 }).custom!);
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    for (let i = 0; i < 3; i++) {
      vertices.setAttribute(i, "position", [i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0]);
      vertices.setAttribute(i, "normal", [0, 0, 1]);
      vertices.setAttribute(i, "weights", [1, 0, 0, 0]);
    }
    const geometry = new Geometry(vertices);
    const device = new MockRenderDevice();
    const item = {
      geometry, material: shader, modelMatrix: identity,
      morphTargets: [{ positions: [[2, 0, 0], [0, 0, 0], [0, 0, 0]] as [number, number, number][] }], morphWeights: [0.5],
      skinning: { matrices: new Float32Array(identity), jointCount: 1 }
    };
    try {
      device.beginFrame(8, 8);
      new ForwardPass({ items: [item] }).execute({ device, width: 8, height: 8 });
      new DepthPass({ casters: [item] }).execute({ device, width: 8, height: 8 });
      device.endFrame();
      expect(device.drawCommands).toHaveLength(2);
      for (const draw of device.drawCommands) {
        expect(draw.uniforms!.get("u_jointCount")).toBe(1);
        expect(draw.uniforms!.has("u_jointMatrices")).toBe(true);
      }
      expect(vertices.getAttribute(0, "position")).toEqual([0, 0, 0]);
    } finally { geometry.dispose(); shader.dispose(); device.dispose(); }
  });

  it("supplies identity columns to non-instanced WebGPU shadow casters", () => {
    const shader = createCustomShaderMaterial(material.lambert().custom!);
    const device = new MockRenderDevice();
    Object.defineProperty(device, "kind", { value: "webgpu" });
    const geometry = Geometry.litCube(1);
    try {
      device.beginFrame(8, 8);
      new DepthPass({ casters: [{ geometry, material: shader }] }).execute({ device, width: 8, height: 8 });
      device.endFrame();
      expect(device.drawCommands[0]!.instanceAttributes?.map(column => column.shaderName))
        .toEqual(["a_instanceMatrix0", "a_instanceMatrix1", "a_instanceMatrix2", "a_instanceMatrix3"]);
    } finally { geometry.dispose(); shader.dispose(); device.dispose(); }
  });

  const cases = [
    ["basic", material.basic({ map })],
    ["lambert", material.lambert({ flatShading: true, normalMap: map })],
    ["phong", material.phong({ flatShading: true, specularMap: map })],
    ["toon", material.toon({ steps: 4 })],
    ["textured", material.toon({ map, steps: 4 })],
    ["normal", material.normal({ flatShading: true, bumpMap: map, normalMap: map })],
    ["matcap", material.matcap({ map, normalMap: map, alphaMap: map, alphaTest: 0.4 })]
  ] as const;
  it.each(cases)("%s has paired skin palettes, typed joints and depth deformation", (name, value) => {
    const spec = value.custom!;
    checkWgslTwin(name, spec, true);
    const shader = createCustomShaderMaterial(spec);
    try {
      for (const count of [4, 8] as const) {
        const forward = globalShaderSource(shader.graphSkinningVariant(count, "uint", "sint", "forward")!)!;
        const depth = globalShaderSource(shader.graphSkinningVariant(count, "uint", "sint", "depth")!)!;
        for (const pair of [forward, depth]) {
          expect(pair.vertex).toContain("in uvec4 a_joints;");
          expect(pair.webgpu!.vertex).toContain("joints: vec4<u32>");
          expect(pair.vertex.includes("in ivec4 a_joints1;")).toBe(count === 8);
          expect(pair.vertex.includes("a_instanceMatrix0")).toBe(count === 4);
          expect(pair.portableBindings).toContainEqual(expect.objectContaining({ name: "u_jointPaletteTexture" }));
          if (validator) {
            for (const [stage, input] of [["vert", pair.vertex], ["frag", pair.fragment]] as const) {
              const result = spawnSync("glslangValidator", ["--stdin", "-S", stage], { input, encoding: "utf8" });
              expect(result.status, result.stdout + result.stderr).toBe(0);
            }
          }
        }
        if (name === "matcap") {
          expect(depth.fragment).toContain("clAlphaTexel.g");
          expect(depth.webgpu!.fragment).toContain("discard");
          expect(forward.fragment).toContain("cross(clView, clRight)");
        }
        if (["lambert", "phong", "toon", "textured"].includes(name)) {
          expect(forward.fragment).toContain("spotPunctualVisibility(worldPosition, N)");
          expect(forward.webgpu!.fragment).toContain("auraGraphAtlasShadow(kind,");
          expect(depth.fragment).not.toContain("u_localShadowAtlas");
        }
        if (value.flatShading) {
          expect(forward.fragment).toContain("cross(dFdx(worldPosition), dFdy(worldPosition))");
          expect(forward.webgpu!.fragment).toContain("cross(dpdy(worldPosition), dpdx(worldPosition))");
        }
      }
    } finally { shader.dispose(); }
  });
});
