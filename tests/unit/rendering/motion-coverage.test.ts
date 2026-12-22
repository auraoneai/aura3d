import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identityMat4 } from "@aura3d/scene";
import "../../../packages/rendering/src/lanes/prd03";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Material } from "../../../packages/rendering/src/Material";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { motionCoverage } from "../../../packages/rendering/src/renderer/MotionCoverage";
import { deformObjectMotionGeometry, objectMotionShader } from "../../../packages/rendering/src/renderer/ObjectMotionPass";
import { MockRenderDevice, type UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";

describe("renderer-owned motion coverage", () => {
  it.each([true, false])("binds mapped, vertex and instanced opacity for velocity and reactive (hash=%s)", hash => {
    const vertices = new VertexBuffer(new VertexFormat([
      { semantic: "position", components: 3, offset: 0 },
      { semantic: "uv", components: 2, offset: 12 },
      { semantic: "uv1", components: 2, offset: 20 },
      { semantic: "color", components: 4, offset: 28 }
    ], 44), 3);
    vertices.setAttribute(0, "uv1", [0.25, 0.75]);
    vertices.setAttribute(0, "color", [1, 1, 1, 0.5]);
    const geometry = new Geometry(vertices, null, "triangles");
    const texture = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 192, 0, 128]) });
    const material = new Material({ shaderKey: "pbr", renderState: { alphaHash: hash }, parameters: {
      u_baseColor: [1, 1, 1, 0.75], u_alphaCutoff: 0.25,
      u_baseColorTexture: new TextureBinding({ name: "u_baseColorTexture", texture }),
      u_alphaMapTexture: new TextureBinding({ name: "u_alphaMapTexture", texture, transform: { scale: [2, 3], offset: [0.25, 0.5] } }),
      u_alphaMapTextureTexCoord: 1
    } });
    const id = Float32Array.from(identityMat4());
    const item = { material, geometry, temporalObjectKey: {}, instanceTransforms: new Float32Array([...id, ...id]),
      instanceColors: new Float32Array([1, 1, 1, 0.25, 1, 1, 1, 0.75]) };
    const device = new MockRenderDevice();
    setRendererQrFlags({ values: {}, on: flag => flag === "A3D_QR_POST" }, device);
    const owner = new TemporalHistory();
    try {
      const parameters: Record<string, UniformValue> = {};
      const coverage = motionCoverage(item, parameters)!;
      expect(coverage.instance?.data).toEqual(item.instanceColors);
      expect(coverage.maps.map(map => map.uv)).toEqual(["uv", "uv1"]);
      const shader = objectMotionShader("motion-probe", true, true, coverage);
      expect(shader.webgpu!.fragment).toContain("textureSample(u_alphaMapTextureTexture, u_alphaMapTextureSampler");
      expect(shader.webgpu!.fragment).toContain("motionAlpha <= a3dAlphaHash(world)");
      expect(shader.webgpu!.vertex).toContain("a_color.a * a_motionInstance.a");
      expect(shader.fragment).toContain("motionAlpha < u_a3dMotionCutoff");
      if (!spawnSync("glslangValidator", ["--version"]).error) {
        const dir = mkdtempSync(join(tmpdir(), "a3d-motion-alpha-"));
        try {
          writeFileSync(join(dir, "test.vert"), shader.vertex);
          writeFileSync(join(dir, "test.frag"), shader.fragment);
          const result = spawnSync("glslangValidator", ["-l", "test.vert", "test.frag"], { cwd: dir, encoding: "utf8" });
          expect(result.status, result.stdout + result.stderr).toBe(0);
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
      const deformed = deformObjectMotionGeometry(item, {})!;
      expect(deformed.vertexBuffer.getDecodedAttribute(0, "color")[3]).toBe(0.5);
      expect(deformed.vertexBuffer.getDecodedAttribute(0, "uv1")).toEqual([0.25, 0.75]);
      deformed.dispose();
      device.beginFrame(8, 8);
      const prepared = owner.prepare(device, 8, 8, [item], id, { viewId: "alpha", frameId: 1,
        projection: id, motion: "renderer", reconstruction: "temporal", outputWidth: 8, outputHeight: 8, depthNear: 0.1 });
      expect(prepared.v2!.unsupportedMotion).toEqual([]);
      const modulated = device.drawCommands.filter(draw =>
        draw.instanceAttributes?.some(attribute => attribute.shaderName === "a_motionInstance"));
      // Opaque cut-outs mark no pixel reactive, so they draw into the velocity target only.
      expect(modulated.map(draw => draw.instanceCount)).toEqual([2]);
      const draws = (owner as unknown as { views: Map<string, { materials: Material[] }> }).views.get("alpha")!.materials
        .filter(m => m.getParameter("u_a3dMotionPass") !== 2);
      expect(draws.map(m => m.getParameter("u_a3dMotionPass"))).toEqual([0]);
      for (const draw of draws) {
        expect(draw.getParameter("u_a3dMotionHash")).toBe(Number(hash));
        expect(draw.getParameter("u_a3dMotionAlpha")).toBe(0.75);
        expect(draw.getParameter("u_a3dMotionCutoff")).toBe(0.25);
        expect(draw.getParameter("u_alphaMapTextureOrigin")).toEqual([0.25, 0.5]);
        expect((draw.getParameter("u_baseColorTexture") as TextureBinding).texture).toBe(texture);
      }
      material.setParameter("u_a3dInstanceColorTarget", 1);
      expect(motionCoverage(item, {})?.instance).toBeUndefined();
    } finally {
      owner.dispose(); device.dispose(); geometry.dispose(); material.dispose(); texture.dispose();
    }
  });
});
