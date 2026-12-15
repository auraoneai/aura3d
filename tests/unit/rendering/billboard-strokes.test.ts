import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { lineNodeHandler, pointsNodeHandler, spriteNodeHandler } from "../../../packages/engine/src/agent-api/compiler/lines.js";
import { lines } from "../../../packages/engine/src/agent-api/nodes/lines.js";
import { points } from "../../../packages/engine/src/agent-api/nodes/points.js";
import { sprite } from "../../../packages/engine/src/agent-api/nodes/sprites.js";
import { texture, auraTextureRefTexture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";
import type { SceneCompileContext } from "../../../packages/engine/src/contracts/compiler.js";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem.js";
import { InstancedPBRMaterial } from "../../../packages/rendering/src/InstancedPBRMaterial.js";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial.js";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial.js";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator.js";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures.js";
import { programKey } from "../../../packages/rendering/src/program/ProgramKey.js";
import type { TextureBinding } from "../../../packages/rendering/src/TextureBinding.js";

const flags = resolveQrFlags({ env: { A3D_QR_CORE: "v2", A3D_PARITY_LINES: "1" } });
function fixture(dpr = 1) {
  const ctx = { flags, renderer: { device: { kind: "webgl2" } }, canvas: { width: 400*dpr, height: 200*dpr, clientWidth: 400 },
    degrade: vi.fn() } as unknown as SceneCompileContext;
  const items: RenderItem[] = [];
  return { ctx, items, out: { addItems: (next: RenderItem[]) => items.push(...next), feature() {} } as never };
}
const pixel = (g: number) => texture.data({ width: 1, height: 1, data: new Uint8Array([255,g,0,255]) });

describe("billboard sampling and strokes", () => {
  it.each([1,2])("separates terminal caps and round joins at DPR %i", dpr => {
    const { ctx, out, items } = fixture(dpr);
    const n = lines.fat({ points: [[0,0,0],[1,0,0],[1,1,0]], cap: "square", join: "round", width: 5 }).toJSON();
    lineNodeHandler.compile(n, ctx, out);
    lineNodeHandler.update!(n, undefined, ctx, out, 0);
    const { material, geometry } = items[0]!;
    expect(material!.getParameter("u_lineSquareCaps")).toBe(1);
    expect(material!.getParameter("u_linePixelRatio")).toBe(dpr);
    expect(geometry.vertexBuffer.getAttribute(0,"lineCorner")).toEqual([7,0]);
    expect(geometry.vertexBuffer.getAttribute(4,"lineCorner")).toEqual([6,0]);
    lineNodeHandler.dispose!(n);
  });
  it("expands oversized point centers, preserves byte colors and reuses the quad", () => {
    const { ctx, out, items } = fixture(2);
    const n = points({ positions: new Float32Array([1,2,3]), colors: new Uint8Array([5,10,15,255]),
      size: 20, maxPointSize: 32, sizeAttenuation: false }).toJSON();
    pointsNodeHandler.compile(n,ctx,out);
    pointsNodeHandler.update!(n,undefined,ctx,out,0);
    pointsNodeHandler.update!(n,undefined,ctx,out,1);
    const { geometry, material } = items[0]!;
    expect(items[1]!.geometry).toBe(geometry);
    expect(geometry.topology).toBe("triangles");
    expect(geometry.vertexBuffer.getAttribute(3,"color")).toEqual([5,10,15,255]);
    expect(geometry.vertexBuffer.getAttribute(3,"position")).toEqual([1,2,3]);
    expect(material!.getParameter("u_pointSize")).toBe(40);
    expect(material!.getParameter("u_pointQuad")).toBe(1);
    pointsNodeHandler.dispose!(n);
  });
  it("keeps borrowed mask and atlas transforms independent across live edits", () => {
    const { ctx, out, items } = fixture();
    const map = pixel(64), alphaMap = pixel(192);
    map.repeat = [0.5,1];
    alphaMap.offset = [0.25,0];
    const n = sprite({ center: [0.2,0.8], rotation: 0.7, map, alphaMap }).toJSON();
    spriteNodeHandler.compile(n,ctx,out);
    spriteNodeHandler.update!(n,undefined,ctx,out,0);
    const { material } = items[0]!;
    expect(material!.getParameter("u_baseColorTextureScale")).toEqual([0.5,1]);
    expect(material!.getParameter("u_billboardMaskOffset")).toEqual([0.25,0]);
    alphaMap.offset = [0.75,0];
    spriteNodeHandler.update!(n,undefined,ctx,out,1);
    expect(material!.getParameter("u_billboardMaskOffset")).toEqual([0.75,0]);
    const replacement = pixel(77);
    const geometry = items[0]!.geometry;
    Object.assign(n, { map: replacement });
    spriteNodeHandler.update!(n,undefined,ctx,out,2);
    expect(items[2]!.geometry).toBe(geometry);
    expect((material!.getParameter("u_baseColorTexture") as TextureBinding).texture).toBe(auraTextureRefTexture(replacement));
    expect(material!.getParameter("u_spriteCenter")).toEqual([0.2,0.8]);
    expect(material!.getParameter("u_spriteRotation")).toBe(0.7);
    replacement.dispose();
    spriteNodeHandler.dispose!(n);
    expect(auraTextureRefTexture(map)).toBeTruthy();
    map.dispose();
    alphaMap.dispose();
  });
  it("loads both asset slots and retires only the owned handles", async () => {
    const { ctx, out, items } = fixture();
    const map = pixel(21), mask = pixel(50);
    const load = vi.spyOn(texture,"load").mockImplementation(async url => url === "/mask.png" ? mask : map);
    try {
      const asset = (url: string) => ({kind:"aura-asset-ref", type:"texture", url, id:url, format:"png"} as const);
      const n = points({ positions: [[0,0,0]], map: asset("/atlas.png") as never, alphaMap: asset("/mask.png") as never }).toJSON();
      pointsNodeHandler.compile(n,ctx,out);
      await Promise.resolve();
      pointsNodeHandler.update!(n,undefined,ctx,out,0);
      const { material } = items[0]!;
      expect((material!.getParameter("u_pointMap") as TextureBinding).texture).toBe(auraTextureRefTexture(map));
      expect((material!.getParameter("u_billboardMask") as TextureBinding).texture).toBe(auraTextureRefTexture(mask));
      pointsNodeHandler.dispose!(n);
      expect(auraTextureRefTexture(map)).toBeNull();
      expect(auraTextureRefTexture(mask)).toBeNull();
    } finally { load.mockRestore(); }
  });
  it.each(["wgsl","glsl300es"] as const)("generates point and sprite mask samplers for %s", target => {
    for (const isPoint of [false,true]) {
      const program = generateProgramImpl(normalizeProgramFeatures({ target,
        maps: isPoint ? {} : { baseColor: { uvSet:0, transform:false } },
        features: isPoint ? { "prd15.parityPoints": target === "wgsl" ? 115 : 123, ...(target === "wgsl" ? { "a3d.nativePrimitive":"points" } : {}) }
          : { "prd15.paritySprite": true, "prd15.parityPoints":32 }
      }), { flags });
      if (target === "glsl300es" && spawnSync("glslangValidator", ["--version"]).status === 0) {
        for (const [stage, input] of [["vert", program.vertex], ["frag", program.fragment]] as const) {
          const check = spawnSync("glslangValidator", ["--stdin", "-S", stage], { input, encoding: "utf8" });
          expect(check.status, check.stdout + check.stderr).toBe(0);
        }
      }
      expect(program.fragment).toContain("u_billboardMask");
      if (isPoint) expect(program.fragment).toContain("u_pointMap");
      if (isPoint && target === "glsl300es") expect(program.vertex).toContain("gl_VertexID");
    }
  });
  it("keys mutable PBR color policy without changing instance tint", () => {
    for (const material of [new PBRMaterial(),new InstancedPBRMaterial(),new TexturedPBRMaterial()]) {
      const ctx = { flags, tier: { tier:"high" } } as never;
      const initial = material.programFeatures(ctx);
      material.vertexColors = "on";
      const enabled = material.programFeatures(ctx);
      material.vertexColors = "off";
      const disabled = material.programFeatures(ctx);
      expect(enabled.vertexColors).toBe(true);
      expect(disabled.vertexColors).toBe(false);
      expect(enabled.instancing).toEqual(disabled.instancing);
      expect(new Set([initial, enabled, disabled].map(programKey)).size).toBe(3);
      material.dispose();
    }
  });
});
