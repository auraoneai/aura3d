import { describe, expect, it } from "vitest";
import { lowerMaterialRenderOptions } from "../../../packages/engine/src/contracts/materialRenderState";
import { modelRenderStateOverrides } from "../../../packages/engine/src/agent-api/compiler/modelRenderState";
import { submitMaterialFaces } from "../../../packages/rendering/src/forward/DrawSubmit";
import "../../../packages/rendering/src/lanes/prd01";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { MockRenderDevice, type DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { MATERIAL_OUTPUT, materialOutputCode } from "../../../packages/rendering/src/output/materialOutput";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedUnlitProgram } from "../../../packages/rendering/src/webgpu/GeneratedUnlitProgram";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { outputFragmentGlsl } from "../../../packages/rendering/src/output/ToneMappingOperators.glsl";
import { createOutputWgsl } from "../../../packages/rendering/src/output/ToneMappingOperators.wgsl";
import { FINALIZE_GLSL, FINALIZE_P3_GLSL, FINALIZE_FXAA_FUSED_GLSL } from "../../../packages/rendering/src/post/shaders/finalize.glsl";

describe("material display and face policies", () => {
  it("preserves explicit false on authored and imported surfaces and rejects truthy non-booleans", () => {
    const options = { forceSinglePass: false, toneMapped: false, dithering: false };
    expect(lowerMaterialRenderOptions(options)).toEqual(options);
    expect(modelRenderStateOverrides(undefined, [{ target: "badge", ...options }], "test")[0]?.renderState).toEqual(options);
    expect(lowerMaterialRenderOptions({})).toEqual({});
    for (const name of Object.keys(options)) expect(() => lowerMaterialRenderOptions({ [name]: 1 })).toThrow(name);
  });

  it("draws back then front within the original sort slot without mutating shared state", () => {
    const state = { blend: true, depthWrite: false, depthTest: true, depthCompare: "less-equal", cullMode: "none",
      colorWrite: [true, true, true, true], forceSinglePass: false } as const;
    const device = new MockRenderDevice();
    const command: DrawCommand = { topology: "triangles", renderState: state, vertexBuffer: device.createBuffer("vertex", 72), vertexCount: 3 };
    const draws: DrawCommand[] = [];
    submitMaterialFaces(command, state, false, face => draws.push(face));
    submitMaterialFaces(command, state, true, face => draws.push(face));
    submitMaterialFaces(command, { ...state, forceSinglePass: true }, false, face => draws.push(face));
    submitMaterialFaces(command, { ...state, blend: false }, false, face => draws.push(face));
    expect(draws.map(draw => draw.renderState?.cullMode)).toEqual(["front", "back", "back", "front", "none", "none"]);
    expect(draws[4]).toBe(command);
    expect(command.renderState).toBe(state);
    device.dispose();
  });

  it("submits exactly two and one draws in a real forward pass using the original materials", () => {
    const device = new MockRenderDevice();
    const vertices = new VertexBuffer(VertexFormat.P3N3, 3);
    for (let i = 0; i < 3; i++) {
      vertices.setAttribute(i, "position", [i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0]);
      vertices.setAttribute(i, "normal", [0, 0, 1]);
    }
    const geometry = new Geometry(vertices, null, "triangles", { min: [0, 0, 0], max: [1, 1, 0] });
    const items = [false, true].map(forceSinglePass => ({
      geometry, label: forceSinglePass ? "single" : "layered",
      material: new UnlitMaterial({ renderState: { blend: true, depthWrite: false, cullMode: "none", forceSinglePass } })
    }));
    device.beginFrame(8, 8);
    new ForwardPass({ items }).execute({ device, width: 8, height: 8 });
    expect(device.drawCommands.map(draw => [draw.label, draw.renderState?.cullMode])).toEqual([
      ["layered", "front"], ["layered", "back"], ["single", "none"]
    ]);
    expect(items[0]?.material.renderState.cullMode).toBe("none");
    device.endFrame();
    device.dispose();
  });

  it.each(["lit", "unlit"] as const)("generates %s direct transfer or a floating scene mask on both devices", lighting => {
    const code = materialOutputCode({ toneMapped: false, dithering: true });
    const gen = (direct: boolean) => generateProgramImpl(normalizeProgramFeatures({ lighting, features: {
      [MATERIAL_OUTPUT]: code, ...(direct ? { "a3d.output.srgb": true } : {}),
      ...(lighting === "unlit" ? { "a3d.nativePrimitive": "triangles" } : {})
    } }));
    const native = (source: ReturnType<typeof gen>) => lighting === "unlit"
      ? createGeneratedUnlitProgram(source.descriptor!) : createGeneratedPbrProgram(source.descriptor!);
    const hdr = gen(false), direct = gen(true);
    expect(hdr.fragment).toContain("a3dAlpha += 20.0;");
    expect(native(hdr).fragment).toContain("1.0 + 20.0");
    expect(native(hdr).requiresFloatColorAttachment).toBe(true);
    expect(direct.fragment).toContain("a3dMaterialNoise(gl_FragCoord.xy)");
    expect(direct.fragment).not.toContain("ACESFilmicToneMapping(");
    expect(native(direct).fragment).toContain("a3dDisplayTransfer(color) + vec3f(a3dMaterialNoise(input.position.xy))");
    expect(native(direct).requiresFloatColorAttachment).toBe(false);
  });

  it("protects colors before transfer and selects dither separately from the frame default", () => {
    const options = { toneMapping: "aces", backgroundCoverage: false, overlay: false, colorGrade: true };
    const gl = outputFragmentGlsl(options);
    const gpu = createOutputWgsl(options).webgpu.fragment;
    for (const source of [gl, gpu]) {
      expect(source).toContain("materialCode >= 3.0");
      expect(source).toContain("ditherMode == 2.0");
      expect(source.indexOf("materialCode >= 3.0")).toBeLessThan(source.indexOf("ditherMode == 2.0"));
    }
    for (const source of [FINALIZE_GLSL, FINALIZE_P3_GLSL, FINALIZE_FXAA_FUSED_GLSL]) {
      expect(source).toContain("texelFetch(u_materialScene");
      expect(source.match(/triangularDither\(gl_FragCoord.xy/g)).toHaveLength(1);
    }
  });
});

describe("world-space alpha coverage", () => {
  it.each(["lit", "unlit"] as const)("emits one deterministic %s threshold in both shader languages", lighting => {
    const generated = generateProgramImpl(normalizeProgramFeatures({ lighting, features: {
      "a3d.alphaHash": true, "a3d.sourcePremultiplied": true,
      ...(lighting === "unlit" ? { "a3d.nativePrimitive": "triangles" } : {})
    } }));
    const native = lighting === "unlit" ? createGeneratedUnlitProgram(generated.descriptor!) : createGeneratedPbrProgram(generated.descriptor!);
    expect(generated.fragment).toContain("a3dAlpha <= a3dAlphaHash(v_worldPosition)");
    expect(generated.fragment).toContain("a3dBaseColor.rgb / a3dBaseColor.a");
    expect(native.fragment).toContain("base.a <= a3dAlphaHash(input.world");
    expect(native.fragment).toContain("base.rgb / max(base.a, 1e-20)");
    for (const source of [native.fragment, generated.fragment]) {
      expect(source).toContain("floor(worldPosition * 256.0)");
      expect(source).toContain("0.06711056, 0.00583715, 0.03452843");
    }
  });
});
