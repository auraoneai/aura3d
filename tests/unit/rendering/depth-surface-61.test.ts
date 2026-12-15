import { beforeAll, describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd03";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { registerPrd04ShaderFeatures } from "../../../packages/rendering/src/materials/features";
import { registerPrd04MaterialLobes } from "../../../packages/rendering/src/materials/lobes";
import { registerPrd04ShaderChunks } from "../../../packages/rendering/src/shaders/physical/index";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedUnlitProgram } from "../../../packages/rendering/src/webgpu/GeneratedUnlitProgram";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";

import { depthOutputHook } from "../../../packages/rendering/src/shaders/depthOutput";
import { OUTPUT_HOOK_FEATURE } from "../../../packages/rendering/src/ShaderTemplateHooks";
import { combinedShadow } from "../../../packages/engine/src/agent-api/nodes/shaders/receiver";
import { shadowViewer } from "../../../packages/engine/src/agent-api/nodes/shadowViewer";
import { surfaceOutputs } from "../../../packages/engine/src/agent-api/nodes/depthPreviewTarget";

import { applyForwardShadowMapUniforms } from "../../../packages/rendering/src/forward/Lighting";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";

import { createPrimitiveGeometry } from "../../../packages/rendering/src/geometry/Primitives";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";

beforeAll(() => {
  registerPrd04ShaderChunks();
  registerPrd04MaterialLobes();
  registerPrd04ShaderFeatures();
});

const flags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_MATERIALS: true, A3D_QR_POST: true });

describe("depth surface outputs", () => {
  it.each(["lit", "unlit"] as const)("preserves %s alpha discard and clipping before packed output", lighting => {
    const output = surfaceOutputs({ kind: "depth-preview", depthPreview: { near: 0, far: 20, side: "front", packing: "packed" } });
    const features = { [OUTPUT_HOOK_FEATURE]: depthOutputHook(output.depthOutput!), "a3d.clipping": true,
      ...(lighting === "unlit" ? { "a3d.nativePrimitive": "triangles" } : {}) };
    const generated = generateProgramImpl(normalizeProgramFeatures({ lighting, alphaMode: "mask", target: "wgsl", features }), { flags });
    const program = lighting === "lit" ? createGeneratedPbrProgram(generated.descriptor!) : createGeneratedUnlitProgram(generated.descriptor!);
    expect(program.fragment).toContain("discard;");
    expect(program.fragment).toContain(lighting === "lit" ? "input.worldPosition);" : "input.world);");
    expect(program.fragment).toContain("frame.view * vec4f(a3dWorld, 1.0)");
    expect(program.fragment).toContain("16777215.0");
    const gl = generateProgramImpl(normalizeProgramFeatures({ lighting, alphaMode: "mask", features }), { flags });
    expect(gl.fragment).toContain("a3dTemplateMain();");
    expect(gl.fragment).toContain("u_view * vec4(v_worldPosition, 1.0)");
    expect(gl.fragment).toContain("bits >> 16u");
  });
  it("submits different program variants for regular and packed draws sharing a material", () => {
    const device = new MockRenderDevice();
    const programs = vi.spyOn(device, "createShaderProgram");
    setRendererQrFlags(flags, device);
    const geometry = createPrimitiveGeometry("box", undefined, { primitiveSegments: "full" });
    const material = new PBRMaterial({ name: "model-mask" });
    material.setParameter("u_alphaCutoff", 0.4);
    try {
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry, material }, { geometry, material, depthOutput: {
        near: 0.1, far: 100, packing: "packed", alphaCutoff: 0.75
      } }] }).execute({ device, width: 8, height: 8 });
      expect(device.drawCommands).toHaveLength(2);
      expect(device.drawCommands[0]!.shader).not.toBe(device.drawCommands[1]!.shader);
      expect(device.drawCommands[1]!.uniforms!.get("u_alphaCutoff")).toBe(0.75);
      expect(material.getParameter("u_alphaCutoff")).toBe(0.4);
      const packed = programs.mock.calls.find(([source]) => source.fragment.includes("16777215.0"));
      expect(packed?.[0].fragment).toContain("a3dApplyAlpha");
    } finally { material.dispose(); geometry.dispose(); device.dispose(); }
  });
  it("rejects malformed ranges and encodings before emitting shader source", () => {
    expect(() => depthOutputHook({ near: 1, far: 1, packing: "normalized" })).toThrow();
    expect(() => depthOutputHook({ near: 1, far: 10, packing: "x" as never })).toThrow();
    expect(depthOutputHook({ near: 1, far: 10, packing: "normalized" })).not.toContain("16777215");
  });
  it.each([
    [["key"], 1, 0], [["rim"], 0, 1], [["key", "rim"], 1, 1], [["missing"], 0, 0]
  ] as const)("filters sun and spot shadow uniforms independently for %j", (ids, sun, spot) => {
    const matrix = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
    const uniforms = new Map();
    const shader = { reflection: { uniforms: { has: () => true } } };
    const texture = new TextureBinding({ name: "u_shadowMapTexture" });
    const packet = { lightId: "key", texture, lightMatrix: matrix, strength: 1, spotLight: {
      lightId: "rim", texture, lightPosition: [0,2,0] as const, lightDirection: [0,-1,0] as const,
      angle: 0.5, penumbra: 0, range: 10, shadowMatrix: matrix, strength: 1
    } };
    applyForwardShadowMapUniforms(packet, { shadowLightIds: ids } as never, shader as never, uniforms);
    expect(uniforms.get("u_shadowMapEnabled")).toBe(sun);
    expect(uniforms.get("u_spotShadowMapEnabled")).toBe(spot);
    expect(uniforms.get("u_shadowMapStrength")).toBe(sun);
    expect(uniforms.get("u_spotShadowStrength")).toBe(spot);
    expect(uniforms.get("u_pointShadowMapEnabled")).toBe(0);
  });
  it("composes three visibility functions into one transparent output per backend", () => {
    for (const lang of ["glsl", "wgsl"] as const) {
      const source = combinedShadow(lang);
      expect(source.match(/void main\(|@fragment fn fs_main\(/g)).toHaveLength(1);
      expect(source).toContain("pointPunctualVisibility(");
      expect(source).toContain("spotPunctualVisibility(");
      expect(source).toContain("shadowOpacity * clamp(1.0 -");
    }
  });
  it("clears a dedicated CPU overlay on switch, hide and teardown", () => {
    const view = { light: "key", viewport: [7, 9, 1, 1] as const };
    const viewer = shadowViewer(() => ({ width: 1, height: 1, encoding: "depth-texture", pixels: new Float32Array([0.5]) }), view);
    const clearRect = vi.fn();
    const canvas = { createImageData: () => ({ data: new Uint8ClampedArray(4) } as ImageData), putImageData: vi.fn(), clearRect };
    viewer.draw(canvas);
    viewer.select({ ...view, light: "spot" });
    expect(clearRect).toHaveBeenCalledWith(7, 9, 1, 1);
    viewer.draw(canvas);
    viewer.setVisible(false);
    viewer.setVisible(true);
    viewer.draw(canvas);
    viewer.dispose();
    viewer.dispose();
    expect(clearRect).toHaveBeenCalledTimes(3);
  });
  it("refreshes the selected map on replacement and rejects invalid layers and encoding", () => {
    let pixels = new Float32Array([0.1, 0.2, 0.3, 0.4]);
    const view = { light: "sun", viewport: [0, 0, 2, 2] as const };
    const overlay = shadowViewer(() => ({ width: 2, height: 2, encoding: "depth-texture", pixels }), view);
    for (const flipY of [true, false]) for (const invert of [true, false]) {
      overlay.select({ ...view, flipY, invert });
      for (const x of [0, 1]) for (const y of [0, 1]) {
        const d = pixels[2 * (flipY ? 1 - y : y) + x]!;
        expect(overlay.sample(x, y)).toBeCloseTo(invert ? 1 - d : d, 6);
      }
    }
    pixels = new Float32Array([0.9, 0.8, 0.7, 0.6]);
    expect(overlay.sample(0, 0)).toBeCloseTo(0.9, 5);
    expect(() => overlay.select({ ...view, layer: -1 })).toThrow();
    overlay.select({ ...view, layer: 1 });
    expect(() => overlay.sample(0, 0)).toThrow();
    overlay.dispose();
    expect(() => overlay.select(view)).toThrow();
    const malformed = shadowViewer(() => ({ width: 1, height: 1, encoding: "unknown" as never, pixels }), view);
    expect(() => malformed.sample(0, 0)).toThrow(/encoding/);
    malformed.dispose();
  });
});
