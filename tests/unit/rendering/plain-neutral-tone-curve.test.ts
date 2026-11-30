import { describe, expect, it } from "vitest";
import { ldrFragmentSource, ldrVariantKey } from "../../../packages/rendering/src/webgl2/LdrPostprocessShader";
import { TONE_MAPPING_OPERATORS_GLSL } from "../../../packages/rendering/src/output/ToneMappingOperators.glsl";
import { neutralToneCurve, setNeutralToneCurve } from "../../../packages/rendering/src/output/neutralToneCurve";
import { neutralToneMapping } from "../../../packages/rendering/src/post/ToneOperators";
import { neutralToneMapInverse } from "../../../packages/engine/src/agent-api/colorUtils";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { WEBGPU_TONE_NEUTRAL_KHRONOS, WEBGPU_TONE_NEUTRAL_LEGACY, webgpuNeutralToneOperatorId } from "../../../packages/rendering/src/webgpu/NativeToneNeutral";
import { postDiagnostics } from "../../../packages/rendering/src/renderer/PostDiagnosticsScope";

/**
 * N3 plain parity: the fused WebGL2 LDR present ran `toneMapping: "neutral"` as a per-channel x (1 + x / 7.5) / (1 + x)
 * curve (scene white -> sRGB ~198), so plain scenes read darker and greyer than their authored colours. Plain apps now
 * select Khronos PBR Neutral there (operator 7, the output pass's curve); every other app keeps operator 6.
 */
const variant = (operator: number) => ({ toneMapping: true, operator, inputSrgb: false, outputSrgb: true, grade: false, sharpening: false, fxaa: false });
const numbers = (source: string): string[] => source.match(/\d+\.\d+/g) ?? [];

describe("plain look PBR Neutral on the LDR present", () => {
  it("operator 7 compiles the output pass's Khronos PBR Neutral, operator 6 keeps the legacy curve", () => {
    const khronos = ldrFragmentSource(variant(7));
    expect(khronos).toContain("#define LDR_OP 7");
    expect(khronos).toContain("pbrNeutralToneMap(");
    const start = TONE_MAPPING_OPERATORS_GLSL.indexOf("vec3 NeutralToneMapping");
    const reference = TONE_MAPPING_OPERATORS_GLSL.slice(start, TONE_MAPPING_OPERATORS_GLSL.indexOf("\n}", start));
    for (const constant of numbers(reference)) expect(khronos).toContain(constant);
    expect(ldrVariantKey(variant(7))).not.toBe(ldrVariantKey(variant(6)));
    const legacy = ldrFragmentSource(variant(6));
    expect(legacy).toContain("#define LDR_OP 6");
    expect(legacy).toContain("return neutral(exposed);");
  });

  it("the curve is chosen per device and defaults to legacy", () => {
    const a = {};
    const b = {};
    expect(neutralToneCurve(a)).toBe("legacy");
    setNeutralToneCurve(a, "khronos");
    expect(neutralToneCurve(a)).toBe("khronos");
    expect(neutralToneCurve(b)).toBe("legacy");
    setNeutralToneCurve(a, "legacy");
    expect(neutralToneCurve(a)).toBe("legacy");
  });

  it("the plain clear colour inverts PBR Neutral, so the background presents as authored", () => {
    const displays: [number, number, number][] = [[0.005, 0.007, 0.018], [0.0144, 0.0168, 0.0242], [0.2, 0.5, 0.1], [0.9, 0.85, 0.8], [0.8, 0.3, 0.05], [0, 0, 0]];
    for (const display of displays) {
      const roundTrip = neutralToneMapping(neutralToneMapInverse(display), 1);
      for (let i = 0; i < 3; i++) expect(roundTrip[i]).toBeCloseTo(display[i]!, 4);
    }
  });
});

describe("authored neutral output opt-in (5.6.1)", () => {
  it("neutralCurve: \"khronos\" selects Khronos PBR Neutral only for a neutral operator; authored outputs default to legacy", async () => {
    const { usesKhronosNeutral, createPlainOutput } = await import("../../../packages/engine/src/agent-api/looks/plainLook");
    expect(usesKhronosNeutral(createPlainOutput())).toBe(true);
    expect(usesKhronosNeutral({ toneMapping: "neutral", neutralCurve: "khronos" })).toBe(true);
    expect(usesKhronosNeutral({ toneMapping: "pbr-neutral", neutralCurve: "khronos" })).toBe(true);
    expect(usesKhronosNeutral({ toneMapping: "neutral" })).toBe(false);
    expect(usesKhronosNeutral({ toneMapping: "neutral", neutralCurve: "legacy" })).toBe(false);
    expect(usesKhronosNeutral({ toneMapping: "aces", neutralCurve: "khronos" })).toBe(false);
    expect(usesKhronosNeutral({ neutralCurve: "khronos" })).toBe(false);
    expect(usesKhronosNeutral(undefined)).toBe(false);
  });
});

/**
 * r187 parity (s04b): the WebGPU tone pass follows the same per-device selection. It always ran the per-channel curve,
 * so a plain app drew scene white at sRGB 198 on WebGPU and 239 on WebGL2. This drives the device's own post chain
 * against a recording GPU and reads the operator the tone pass was given; rendered pixels on both back ends are in
 * tests/browser/parity-material-render-state*.spec.ts.
 */
describe("plain look PBR Neutral on the WebGPU tone pass", () => {
  async function toneOperatorFor(operator: string, curve: "legacy" | "khronos" | undefined): Promise<number> {
    const uniformBytes = new Map<object, Uint8Array>();
    const groups: { label?: string; entries: readonly { binding: number; resource: { buffer?: object } }[] }[] = [];
    const pass = { setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setViewport() {}, setScissorRect() {}, draw() {}, end() {} };
    const native = {
      queue: {
        submit() {},
        onSubmittedWorkDone: async () => {},
        writeTexture() {},
        writeBuffer(buffer: object, _offset: number, data: ArrayBuffer | ArrayBufferView) {
          uniformBytes.set(buffer, data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
        }
      },
      createBuffer: ({ size, usage }: { size: number; usage: number }) => ({ size, usage, mapAsync: async () => {}, getMappedRange: () => new ArrayBuffer(size), unmap() {}, destroy() {} }),
      createShaderModule: () => ({}),
      createSampler: () => ({}),
      createBindGroup(descriptor: (typeof groups)[number]) { groups.push(descriptor); return {}; },
      createBindGroupLayout: (descriptor: unknown) => ({ descriptor }),
      createPipelineLayout: (descriptor: unknown) => ({ descriptor }),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createCommandEncoder: () => ({ beginRenderPass: () => pass, copyBufferToBuffer() {}, finish: () => ({}) }),
      createTexture: () => { const handle = { destroy() {}, createView: () => ({ texture: handle }) }; return handle; },
      destroy() {}
    };
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike } });
    try {
      if (curve) setNeutralToneCurve(device, curve);
      const source = device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false, label: "source" });
      const output = device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false, label: "output" });
      const scopeId = {};
      device.presentLdrPostprocess(source, {
        outputTarget: output, passes: [{ name: "tone-mapping", options: { operator, exposure: 1 } }],
        postFrameContext: { scopeId, viewId: "main", frameId: 1, diagnosticToken: postDiagnostics.begin(scopeId, "main", 1) }
      } as never);
      const tone = groups.filter((group) => group.label === "webgpu-tone-bind").at(-1);
      if (!tone) throw new Error(`the tone pass did not run; bind groups: ${groups.map((group) => group.label).join(", ")}`);
      const bytes = uniformBytes.get(tone.entries.find((entry) => entry.binding === 0)!.resource.buffer!)!;
      // The tone pass uniform is [exposure, operator, sRGB output, white point].
      return new Float32Array(bytes.buffer, bytes.byteOffset, 4)[1]!;
    } finally {
      device.dispose();
    }
  }

  it("runs Khronos PBR Neutral when the device selects it and the per-channel curve otherwise", async () => {
    expect(webgpuNeutralToneOperatorId("legacy")).toBe(WEBGPU_TONE_NEUTRAL_LEGACY);
    expect(webgpuNeutralToneOperatorId("khronos")).toBe(WEBGPU_TONE_NEUTRAL_KHRONOS);
    expect(WEBGPU_TONE_NEUTRAL_KHRONOS).not.toBe(WEBGPU_TONE_NEUTRAL_LEGACY);
    // Default and an explicit "legacy": the curve every authored `toneMapping: "neutral"` app has always had.
    expect(await toneOperatorFor("neutral", undefined)).toBe(WEBGPU_TONE_NEUTRAL_LEGACY);
    expect(await toneOperatorFor("neutral", "legacy")).toBe(WEBGPU_TONE_NEUTRAL_LEGACY);
    // The plain look's selection.
    expect(await toneOperatorFor("neutral", "khronos")).toBe(WEBGPU_TONE_NEUTRAL_KHRONOS);
  });

  it("leaves every other operator alone under either selection", async () => {
    for (const [operator, id] of [["linear", 0], ["reinhard", 1], ["aces", 2], ["filmic", 3], ["agx", 4], ["uncharted2", 5], ["cineon", 7]] as const) {
      expect(await toneOperatorFor(operator, "khronos"), operator).toBe(id);
      expect(await toneOperatorFor(operator, "legacy"), operator).toBe(id);
    }
  });
});
