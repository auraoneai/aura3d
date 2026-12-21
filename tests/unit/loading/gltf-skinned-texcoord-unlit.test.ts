import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd06";
import { GLTFLoader, LoadContext, createGLTFRenderResources, type DecodedGLTFImage } from "@aura3d/assets";
import { createRenderDevice } from "../../../packages/rendering/src";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { MockRenderDevice, type RenderDevice, type RenderShaderProgram, type ShaderSources } from "../../../packages/rendering/src/RenderDevice";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { QUAD_UV, QUAD_UV_MIRRORED, texturedQuad } from "../../browser/parity-loading-gltf-fixtures";
import { createProofWebGPU } from "../rendering/webgpu-rtt-mock";

/**
 * AUDIT row 38: a skinned glTF mesh samples the texture-coordinate set that KHR_texture_transform `texCoord` names,
 * and a skinned KHR_materials_unlit mesh draws on WebGPU (generated skinned-unlit WGSL) as well as WebGL2.
 * Documents are the synthetic quads of the browser extension spec; TEXCOORD_1 mirrors TEXCOORD_0.
 */
const imageDecoder = async (): Promise<DecodedGLTFImage> => ({ width: 2, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]) });
const FLAGS = ["A3D_QR_CORE", "A3D_QR_CORE_GENERATOR", "A3D_QR_ANIMATION", "A3D_QR_MATERIALS"];
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const transform = (value: Record<string, unknown>) => ({ extensions: { KHR_texture_transform: value } });

async function load(document: Buffer) {
  const asset = await new GLTFLoader().load({ url: `data:model/gltf+json;base64,${document.toString("base64")}`, format: "gltf" }, new LoadContext());
  const resources = await createGLTFRenderResources(asset, { imageDecoder });
  const geometry = resources.geometryLibrary.get("QuadMesh")!;
  const material = resources.materialLibrary.get("Textured")!;
  return { resources, geometry, material };
}

class CaptureDevice extends MockRenderDevice {
  readonly sources: ShaderSources[] = [];
  override createShaderProgram(source: ShaderSources): RenderShaderProgram {
    this.sources.push(source);
    return super.createShaderProgram(source);
  }
}

function flagsOn(device: RenderDevice): void {
  setRendererQrFlags({ values: Object.fromEntries(FLAGS.map((name) => [name, true])), on: (name: string) => FLAGS.includes(name) } as never, device);
}

function nagaValidate(modules: readonly string[]): void {
  let naga: string | undefined;
  try { naga = execFileSync("sh", ["-c", "command -v naga"], { encoding: "utf8" }).trim() || undefined; } catch { naga = undefined; }
  if (!naga) return;
  const dir = mkdtempSync(join(tmpdir(), "aura-row38-"));
  try {
    modules.forEach((code, index) => {
      const file = join(dir, `m${index}.wgsl`);
      writeFileSync(file, code);
      execFileSync(naga!, [file], { stdio: "pipe" });
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const documents = {
  // Lit (emissive map on a black PBR material) skinned quad whose transform extension names TEXCOORD_1.
  litSkinned: () => texturedQuad({ slot: "emissive", info: transform({ texCoord: 1, offset: [0.25, 0] }), quad: { uv1: QUAD_UV_MIRRORED, skinned: true } }),
  // Unlit skinned quad, base colour texture on TEXCOORD_1 through the extension.
  unlitSkinned: () => texturedQuad({ slot: "unlit", info: transform({ texCoord: 1 }), quad: { uv1: QUAD_UV_MIRRORED, skinned: true } }),
  // Unlit skinned quad on TEXCOORD_0 (the plain skinned-unlit route).
  unlitSkinnedUv0: () => texturedQuad({ slot: "unlit", quad: { skinned: true } })
};

describe("skinned glTF texture-transform texCoord and skinned unlit (both backends)", () => {
  it("routes the extension texCoord into skinned lit and unlit materials and keeps TEXCOORD_1 on the skinned geometry", async () => {
    for (const [name, slot] of [["litSkinned", "u_emissiveTexture"], ["unlitSkinned", "u_baseColorTexture"]] as const) {
      const { resources, geometry, material } = await load(documents[name]());
      try {
        expect(geometry.vertexBuffer.format.hasAttribute("joints"), name).toBe(true);
        expect(geometry.vertexBuffer.format.hasAttribute("uv1"), name).toBe(true);
        const uv1 = geometry.getAttributeBuffer("uv1");
        expect([0, 1, 2, 3].flatMap((index) => [...uv1.getAttribute(index, "uv1")]), name).toEqual([...QUAD_UV_MIRRORED]);
        const uv0 = geometry.getAttributeBuffer("uv");
        expect([0, 1, 2, 3].flatMap((index) => [...uv0.getAttribute(index, "uv")]), name).toEqual([...QUAD_UV]);
        expect(material.getParameter(`${slot}TexCoord`), name).toBe(1);
        expect(material.requiredAttributes, name).toContain("a_uv1");
        expect(resources.materialFidelityDiagnostics.filter((d) => d.issue === "unsupported-texcoord-set"), name).toEqual([]);
      } finally { resources.dispose(); }
    }
  });

  it("generates WebGL2 skinned programs that sample v_uv1 for lit and unlit materials", async () => {
    for (const [name, map] of [["litSkinned", "u_emissiveMap"], ["unlitSkinned", "u_baseColorMap"]] as const) {
      const { resources, geometry, material } = await load(documents[name]());
      const device = new CaptureDevice();
      Object.defineProperty(device, "kind", { value: "webgl2" });
      flagsOn(device);
      try {
        device.beginFrame(8, 8);
        new ForwardPass({ items: [{ geometry, material, skinning: { jointCount: 1, matrices: IDENTITY } }] }).execute({ device, width: 8, height: 8 });
        device.endFrame();
        expect(device.drawCommands, name).toHaveLength(1);
        const draw = device.drawCommands[0]!;
        expect(draw.uniforms?.has("u_boneTexture") || draw.uniforms?.has("u_jointMatrices") || draw.uniforms?.has("u_boneMatrices"), name).toBe(true);
        const source = device.sources.at(-1)!;
        expect(source.vertex, name).toMatch(/a3d_prd06|skin/i);
        const sample = source.fragment.split("\n").find((line) => line.includes(`texture(${map}`));
        expect(sample, name).toBeDefined();
        expect(sample, name).toContain("v_uv1");
      } finally { device.dispose(); resources.dispose(); }
    }
  });

  it("draws skinned lit and unlit materials on WebGPU with generated WGSL that samples uv1 and validates", async () => {
    for (const name of ["litSkinned", "unlitSkinned", "unlitSkinnedUv0"] as const) {
      const { resources, geometry, material } = await load(documents[name]());
      const mock = createProofWebGPU();
      const native = mock.native as unknown as Record<string, unknown> & { queue: Record<string, unknown> };
      // The proof mock lacks these three entry points; they record nothing and let the real device code run.
      native.queue.writeTexture = () => undefined;
      native.createBindGroupLayout = (descriptor: unknown) => ({ descriptor });
      native.createPipelineLayout = (descriptor: unknown) => ({ descriptor });
      const device = await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu });
      flagsOn(device);
      try {
        const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" } as never);
        device.setRenderTarget(target);
        device.beginFrame(8, 8);
        new ForwardPass({ items: [{ geometry, material, skinning: { jointCount: 1, matrices: IDENTITY } }] }).execute({ device, width: 8, height: 8 });
        device.endFrame();
        expect(device.getDiagnostics().drawCalls, name).toBe(1);
        const vertex = mock.modules.find((code) => code.includes("@vertex"))!;
        const fragment = mock.modules.find((code) => code.includes("@fragment"))!;
        expect(vertex, name).toMatch(/joints/);
        expect(vertex, name).toMatch(/weights/);
        if (name === "unlitSkinnedUv0") { expect(fragment, name).toMatch(/textureSample\([^;]*input\.uv[,)]/); expect(fragment, name).not.toMatch(/input\.uv1/); }
        else expect(fragment, name).toMatch(/textureSample\([^;]*input\.uv1[,)]/);
        nagaValidate(mock.modules);
        target.dispose();
      } finally { device.dispose(); resources.dispose(); }
    }
  });
});
