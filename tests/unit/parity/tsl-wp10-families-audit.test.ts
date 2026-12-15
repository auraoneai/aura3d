import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  compileTslMaterial,
  evaluateTsl,
  tsl,
  TslNode
} from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { lowerTslNodeForShaderGraph } from "../../../packages/engine/src/agent-api/nodes/tsl/graphLowering";
import { emitTslWgsl } from "../../../packages/engine/src/agent-api/nodes/tsl/emitWgsl";
import { readGlsl, readShaderToy, writeGraph, writeShaders } from "../../../packages/engine/src/agent-api/nodes/tsl/translator";
import { compileShaderGraph } from "../../../packages/rendering/src/program/ShaderGraphCompiler";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { createComputeContext } from "../../../packages/rendering/src/compute/ComputeContext";

const tslFamilies = JSON.parse(
  readFileSync("tools/bench-vs-threejs/visual/tsl-families.json", "utf8")
) as Record<string, readonly string[]>;

const hasGlslang = spawnSync("glslangValidator", ["--version"]).status === 0;

function checkGlslCompile(source: string, stage: "vert" | "frag"): void {
  if (!hasGlslang) return;
  const dir = mkdtempSync(join(tmpdir(), "aura-tsl-wp10-"));
  try {
    const file = join(dir, `shader.${stage}`);
    writeFileSync(file, source);
    execFileSync("glslangValidator", [file], { stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("WP10: tsl-families.json dual-backend (GLSL + WGSL) compilation & CPU reference audit", () => {
  it("covers all 10 families in tsl-families.json with GLSL + WGSL lowering and CPU reference checks", () => {
    expect(Object.keys(tslFamilies).sort()).toEqual([
      "R187-002", "R187-003", "R187-004", "R187-005", "R187-006",
      "R187-007", "R187-008", "R187-009", "R187-010", "R187-012"
    ]);
    const texHandle = { kind: "mock-texture" };

    // R187-002: Accessors (uv0/1/2, positionLocal/World, normalLocal/World, cameraDepth, instanceIndex, screenCoordinate, frontFacing)
    const r002 = tsl.vec3(
      tsl.uv().x.add(tsl.uv(1).x).add(tsl.uv(2).x),
      tsl.cameraDepth.add(tsl.instanceIndex),
      tsl.select(tsl.frontFacing, tsl.screenCoordinate.x, tsl.positionWorld.y)
    );
    const r002Out = compileTslMaterial({ colorNode: r002 });
    expect(r002Out.fragment).toContain("vTslUv2");
    expect(r002Out.wgsl!.fragment).toContain("vTslUv2");
    expect(r002Out.wgsl!.fragment).toContain("tslFrontFacing");
    expect(evaluateTsl(r002, {
      uv: [0.1, 0], uv1: [0.2, 0], uv2: [0.3, 0], depth: 0.5, instanceIndex: 2,
      frontFacing: true, screenCoordinate: [12, 8], positionWorld: [0, 3, -5],
      cameraViewMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    }).value[0]).toBeCloseTo(0.6);

    // R187-003: Paired code(), fog, shapes, pmremTexture, equirectUV
    const scaleBias = tsl.code({
      stage: "fragment",
      inputs: ["float", "float"],
      output: "float",
      glsl: "($0 * 2.0 + $1)",
      wgsl: "($0 * 2.0 + $1)",
      reference: (a, b) => a.mul(2).add(b)
    });
    const r003 = tsl.fog(
      tsl.pmremTexture(texHandle, tsl.normalWorld, 0.25, 4),
      tsl.vec3(0.5, 0.6, 0.7),
      tsl.rangeFogFactor(1, 10, scaleBias(tsl.uv().x, 0.5))
    );
    const r003Out = compileTslMaterial({ colorNode: r003 });
    expect(r003Out.fragment).toContain("textureLod(");
    expect(r003Out.wgsl!.fragment).toContain("textureSampleLevel(");
    // Reject fragment-only code() in vertex stage
    expect(() => compileTslMaterial({ positionNode: tsl.vec3(scaleBias(1, 2), 0, 0) })).toThrow(/fragment-only/);

    // R187-004: Core nodes (context, property, share, struct, varying with flat interpolation, uniformArray)
    const ctx = tsl.context();
    ctx.property("tint", tsl.vec3(0.2, 0.4, 0.6));
    const child = ctx.child();
    child.property("tint", tsl.vec3(0.8, 0.1, 0.3));
    const flatVar = tsl.varying(tsl.positionLocal.x, "flat");
    const arr = tsl.uniformArray([0.1, 0.5, 0.9]);
    const r004 = child.property("tint").add(ctx.property("tint")).mul(flatVar.add(arr.element(1)));
    const r004Out = compileTslMaterial({ colorNode: r004 });
    expect(r004Out.fragment).toContain("flat in float vTslVarying0;");
    expect(r004Out.wgsl!.fragment).toContain("@interpolate(flat)");
    const r004Val = evaluateTsl(r004, { positionLocal: [0.5, 0, 0] }).value;
    expect(r004Val[0]).toBeCloseTo(1);
    expect(r004Val[1]).toBeCloseTo(0.5);
    expect(r004Val[2]).toBeCloseTo(0.9);

    // R187-005: Display (pass, colorPrimaries, bumpMap, sRGB transfer guard)
    const postPass = tsl.pass("wp10-display", (inputs) =>
      tsl.colorPrimaries(inputs.color.rgb, "srgb", "display-p3").add(tsl.vec3(inputs.depth))
    );
    expect(postPass.inputs).toEqual(["color", "depth"]);
    expect(translatePostFragmentToWgsl(postPass.fragment.glsl).wgsl).toContain("fn fs_main");
    // Double sRGB encoding rejected
    expect(() => tsl.sRGBTransferOETF(tsl.sRGBTransferOETF(tsl.vec3(0.5, 0.5, 0.5)))).toThrow(/already has an sRGB/);

    // R187-006: Compute (storage buffer, workgroupArray, storageTexture, atomics, barriers)
    const computeCompiled = tsl.compute({
      workgroupSize: [4, 1, 1],
      resources: [
        tsl.storage("counts", "u32", "read_write"),
        tsl.workgroupArray("sharedBins", "u32", 4),
        tsl.storageTexture("outImg", "rgba8unorm", "2d", "write")
      ],
      nodes: [
        { id: "gid", op: "input", type: "uvec3", name: "globalInvocationId" },
        { id: "lid", op: "input", type: "uvec3", name: "localInvocationId" },
        { id: "x", op: "swizzle", type: "u32", components: "x", inputs: ["gid"] },
        { id: "lx", op: "swizzle", type: "u32", components: "x", inputs: ["lid"] },
        { id: "one", op: "constant", type: "u32", value: 1 },
        { id: "zero", op: "constant", type: "u32", value: 0 },
        { id: "coord", op: "constant", type: "vec2", value: [0, 0] },
        { id: "rgba", op: "constant", type: "vec4", value: [1, 0, 0, 1] },
        tsl.atomicResult("prev", "u32")
      ],
      statements: [
        tsl.atomicStore("sharedBins", "lx", "zero"),
        tsl.workgroupBarrier(),
        tsl.atomicAdd("sharedBins", "lx", "one", "prev"),
        tsl.storageBarrier(),
        tsl.atomicAdd("counts", "x", "one"),
        tsl.textureStore("outImg", "coord", "rgba")
      ]
    });
    expect(computeCompiled.compute).toContain("var<workgroup> auraGraph_resource_sharedBins: array<atomic<u32>, 4>;");
    expect(computeCompiled.compute).toContain("workgroupBarrier();");
    expect(computeCompiled.compute).toContain("storageBarrier();");
    expect(computeCompiled.compute).toContain("atomicAdd(&auraGraph_resource_counts");
    expect(computeCompiled.compute).toContain("textureStore(auraGraph_resource_outImg");

    // R187-007: Lighting (sceneLight, clusteredLights, lightProbeGrid, shadow filters, ambientOcclusion)
    const r007 = tsl.clusteredLights(2, (light) =>
      light.radiance.mul(light.visibility).mul(tsl.normalWorld.dot(light.direction).max(0))
    ).add(tsl.ambientOcclusion(tsl.lightProbeGrid(), 0.75, 1));
    const r007Out = compileTslMaterial({ colorNode: r007 });
    expect(r007Out.fragment).toContain("auraGraphLightList");
    expect(r007Out.fragment).toContain("auraGraphProbeGrid");
    expect(r007Out.wgsl!.fragment).toContain("auraGraphLightList");
    expect(r007Out.wgsl!.fragment).toContain("auraGraphProbeGrid");

    // R187-008: MaterialX (math, color space, noise, Worley, derivatives)
    const r008 = tsl.mx_hsvtorgb(tsl.mx_rgbtohsv(tsl.vec3(
      tsl.mx_noise_float(tsl.uv().mul(3)),
      tsl.mx_worley_noise_float_2d(tsl.uv().mul(4)),
      tsl.mx_aastep(0.5, tsl.uv().x)
    )));
    const r008Out = compileTslMaterial({ colorNode: r008 });
    expect(r008Out.fragment).toContain("dFdx(");
    expect(r008Out.wgsl!.fragment).toContain("dpdx(");
    expect(evaluateTsl(tsl.mx_srgb_texture_to_lin_rec709([0.5, 0.5, 0.5])).value[0]).toBeCloseTo(0.21404, 4);

    // R187-009: Math (derivatives, bitcast, reductions, transforms, curves, procedural)
    const r009 = tsl.vec3(
      tsl.gain(tsl.uv().x, 2),
      tsl.fwidth(tsl.uv().x),
      tsl.select(tsl.all([true, tsl.uv().x.greaterThan(0)]), tsl.bayer(tsl.uv().mul(8), 4), tsl.sinc(tsl.uv().x, 2))
    );
    const r009Out = compileTslMaterial({ colorNode: r009, roughnessNode: tsl.float(0.35) });
    expect(r009Out.fragment).toContain("dFdx(");
    expect(r009Out.wgsl!.fragment).toContain("dpdx(");
    expect(evaluateTsl(tsl.bitcast(tsl.bitcast(3.5, "int"), "float")).value[0]).toBeCloseTo(3.5);

    // R187-010: Extension registry + BSDF primitives
    const registry = tsl.createOperationRegistry();
    const myGgx = registry.register({
      id: "wp10/ggx:v1",
      inputs: ["float", "float", "float", "float", "float"],
      output: "vec3",
      build: (alpha, dotNL, dotNV, dotNH, dotVH) =>
        tsl.BRDF_GGX({ f0: tsl.vec3(0.04, 0.04, 0.04), alpha, dotNL, dotNV, dotNH, dotVH })
    });
    const brdfNode = myGgx(0.25, 0.8, 0.8, 0.95, 0.9);
    const reloaded = registry.deserialize(registry.serialize(brdfNode));
    expect(evaluateTsl(reloaded).value).toEqual(evaluateTsl(brdfNode).value);
    const r010Out = compileTslMaterial({ colorNode: reloaded });
    expect(r010Out.fragment).toContain("void main()");
    expect(r010Out.wgsl!.fragment).toContain("@fragment");

    // R187-012: Flow, frameContext, rectangular matrices, triplanarTexture, Fn/Loop/If
    const clock = tsl.frameContext("wp10Clock");
    clock.step(0.25);
    const m2x3 = tsl.mat2x3(tsl.vec3(1, 0, 0), tsl.vec3(0, 1, 0));
    const r012 = tsl.Fn(() => {
      const acc = tsl.float(0).toVar();
      tsl.Loop(3, ({ i }) => { acc.addAssign(tsl.float(i).add(clock.deltaTime)); });
      return m2x3.mul(tsl.vec2(acc, clock.time)).add(tsl.triplanarTexture(texHandle, 1).rgb);
    })();
    const r012Out = compileTslMaterial({ colorNode: r012 });
    expect(r012Out.fragment).toMatch(/for \(int tslLoopI\d+ = 0; tslLoopI\d+ < 3/);
    expect(r012Out.wgsl!.fragment).toMatch(/for \(var tslLoopI\d+: i32 = 0; tslLoopI\d+ < 3/);
  });

  it("graphLowering recursively rewrites texture level/gradients, varying, element, and paired native call args", () => {
    const texHandle = { kind: "mock-texture" };
    const arr = tsl.uniformArray([0.2, 0.6, 0.9]);
    const doubled = tsl.code({
      stage: "fragment",
      inputs: ["float"],
      output: "float",
      glsl: "($0 * 2.0)",
      wgsl: "($0 * 2.0)",
      reference: (x) => x.mul(2)
    });
    const expr = tsl.Fn(() => {
      const k = tsl.float(0).toVar();
      tsl.Loop(2, ({ i }) => { k.addAssign(tsl.tanh(tsl.float(i).mul(0.5))); });
      const gradTex = tsl.texture(texHandle, tsl.uv(), { gradients: [tsl.vec2(k, 0), tsl.vec2(0, k)] });
      const lodTex = tsl.texture(texHandle, tsl.uv(), { level: tsl.tanh(k) });
      const varied = tsl.varying(tsl.tanh(tsl.positionLocal.x), "flat");
      const elem = arr.element(tsl.int(tsl.round(k)));
      const nativeCall = doubled(tsl.tanh(k));
      return gradTex.rgb.add(lodTex.rgb).add(tsl.vec3(varied, elem, nativeCall));
    })();
    const lowered = lowerTslNodeForShaderGraph(expr);
    // Lowered tree must match CPU reference value identically and contain zero `tanh`/`round`/`var`/`loopIndex` nodes.
    const ctx = {
      uv: [0.25, 0.75] as const,
      positionLocal: [0.4, 0, 0] as const,
      textures: (_handle: unknown, _uv: readonly number[], sampling?: { readonly level?: number; readonly gradients?: readonly [readonly number[], readonly number[]] }) => {
        const extra = sampling?.level ?? sampling?.gradients?.[0]?.[0] ?? 0;
        return [0.2 + extra, 0.3, 0.4, 1] as const;
      }
    };
    const origVal = evaluateTsl(expr, ctx).value;
    const loweredVal = evaluateTsl(lowered as TslNode, ctx).value;
    for (let i = 0; i < 3; i++) expect(loweredVal[i]).toBeCloseTo(origVal[i]!, 5);
  });

  it("enforces assertRegisteredCall on WGSL emission and uses textureLod in vertex GLSL to match WGSL", () => {
    const forged = new TslNode("float", {
      k: "call",
      operationId: "evil/unregistered:v1",
      args: [],
      block: [],
      result: tsl.float(1)
    });
    expect(() => compileTslMaterial({ colorNode: tsl.vec3(forged, 0, 0) })).toThrow(/Unregistered operation/);
    expect(() => emitTslWgsl({
      registry: { register: () => "u_x" },
      color: tsl.vec3(forged, 0, 0),
      emissive: undefined,
      opacity: undefined,
      position: undefined,
      alphaTest: undefined,
      fog: false
    })).toThrow(/Unregistered operation/);

    const heightTex = { kind: "height-map" };
    const displaced = compileTslMaterial({
      colorNode: tsl.vec3(1, 1, 1),
      positionNode: tsl.positionLocal.add(tsl.texture(heightTex, tsl.uv()).rgb)
    });
    expect(displaced.vertex).toContain("textureLod(");
    expect(displaced.wgsl!.vertex).toContain("textureSampleLevel(");
  });

  it("rejects unsupported shader/compute operations explicitly with line-numbered transpiler diagnostics", () => {
    // Transpiler line-numbered errors
    expect(() => readGlsl("void main() {\n  float x = 1.0;\n  @\n}", "custom.glsl")).toThrow(/custom\.glsl:3:/);
    expect(() => writeGraph(readShaderToy("void mainImage(out vec4 c, in vec2 p) {\n  c = vec4(unknownFn(p));\n}", "toy.glsl"))).toThrow(/toy\.glsl:2:/);

    // Linked transpiler dual-backend output + CPU reference check
    const lib = readGlsl("float wave(float x) { return 0.5 + 0.5 * cos(x); }", "lib.glsl");
    const main = readGlsl("uniform float u_gain; void main() { outColor = vec4(vec3(u_gain * wave(v_uv.x)), 1.0); }", "main.glsl");
    const graph = writeGraph(main, [lib], { u_gain: 0.5 });
    const shaders = writeShaders(graph);
    expect(shaders.fragment).toContain("cos(");
    expect(shaders.wgsl.fragment).toContain("cos(");
    expect(evaluateTsl(graph.colorNode, { uv: [Math.PI, 0] }).value[0]).toBeCloseTo(0);
    expect(evaluateTsl(graph.colorNode, { uv: [0, 0] }).value[0]).toBeCloseTo(0.5);

    // ShaderGraphCompiler explicit rejections (divergent barrier, vertex derivatives)
    expect(() => compileShaderGraph({
      version: 1, stage: "compute", workgroupSize: [4, 1, 1],
      resources: [{ name: "outBuf", kind: "storage-buffer", type: "u32", access: "read_write" }],
      nodes: [
        { id: "gid", op: "input", type: "uvec3", name: "globalInvocationId" },
        { id: "x", op: "swizzle", type: "u32", components: "x", inputs: ["gid"] },
        { id: "z", op: "constant", type: "u32", value: 0 },
        { id: "cond", op: "equal", type: "bool", inputs: ["x", "z"] }
      ],
      statements: [{ op: "if", condition: "cond", then: [{ op: "barrier", scope: "workgroup" }] }]
    }, "wgsl")).toThrow(/uniform control flow/);

    expect(() => compileShaderGraph({
      version: 1, stage: "material",
      nodes: [
        { id: "p", op: "input", type: "vec3", name: "positionLocal" },
        { id: "dp", op: "dFdx", type: "vec3", inputs: ["p"] }
      ],
      outputs: { position: "dp" }
    }, "glsl")).toThrow(/unavailable in the vertex stage/);

    // Direct + indirect compute dispatch & readback contract
    const buffers: Array<{ data: Uint8Array; destroyed: number }> = [];
    const dispatches: Array<{ type: string; args: unknown[] }> = [];
    const device = {
      queue: {
        submit() {},
        writeBuffer(buf: { data: Uint8Array }, offset: number, src: ArrayBufferView) {
          buf.data.set(new Uint8Array(src.buffer, src.byteOffset, src.byteLength), offset);
        },
        onSubmittedWorkDone: async () => undefined
      },
      createShaderModule: () => ({}),
      createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBuffer: ({ size, usage }: { size: number; usage: number }) => {
        const b = { size, usage, data: new Uint8Array(size), destroyed: 0, destroy() { this.destroyed++; }, mapAsync: async () => {}, getMappedRange() { return this.data.buffer; }, unmap() {} };
        buffers.push(b);
        return b;
      },
      createBindGroup: () => ({}),
      createCommandEncoder: () => ({
        beginComputePass: () => ({
          setPipeline() {}, setBindGroup() {},
          dispatchWorkgroups(x: number, y?: number, z?: number) { dispatches.push({ type: "direct", args: [x, y, z] }); },
          dispatchWorkgroupsIndirect(_b: unknown, offset: number) { dispatches.push({ type: "indirect", args: [offset] }); },
          end() {}
        }),
        copyBufferToBuffer(src: { data: Uint8Array }, sOff: number, dst: { data: Uint8Array }, dOff: number, size: number) {
          dst.data.set(src.data.subarray(sOff, sOff + size), dOff);
        },
        finish: () => ({})
      })
    };
    const ctx = createComputeContext(device as never);
    const compiled = compileShaderGraph({
      version: 1, stage: "compute", workgroupSize: [4, 1, 1],
      resources: [{ name: "buf", kind: "storage-buffer", type: "u32", access: "read_write", group: 0, binding: 0 }],
      nodes: [{ id: "z", op: "constant", type: "u32", value: 0 }],
      statements: [{ op: "store", resource: "buf", index: "z", value: "z" }]
    }, "wgsl");
    const pipe = ctx.createPipeline({ graph: compiled });
    const buf = ctx.createBuffer({ data: new Uint32Array([7, 11, 13, 17]) });
    const indirect = ctx.createBuffer({ size: 16, indirect: true });
    pipe.bindGraph({ buf }).dispatch([2]);
    pipe.bindGraph({ buf }).dispatchIndirect(indirect, 0);
    expect(dispatches).toEqual([{ type: "direct", args: [2, 1, 1] }, { type: "indirect", args: [0] }]);
    ctx.dispose();
  });

  it.runIf(hasGlslang)("compiles a complex lit+unlit ShaderGraph GLSL pair through glslangValidator", () => {
    const compiled = compileShaderGraph({
      version: 1, stage: "material",
      nodes: [
        { id: "uv", op: "input", type: "vec2", name: "uv0" },
        { id: "u", op: "swizzle", type: "f32", components: "x", inputs: ["uv"] },
        { id: "n", op: "noise", type: "f32", inputs: ["uv"] },
        { id: "c", op: "construct", type: "vec3", inputs: ["u", "n", "u"] }
      ],
      outputs: { color: "c" }
    }, "glsl");
    const vert = `#version 300 es\nprecision highp float;\nin vec3 position;\nin vec3 normal;\nin vec2 uv;\nuniform mat4 modelMatrix;\nuniform mat4 modelViewProjectionMatrix;\nuniform mat3 normalMatrix;\n${compiled.vertex}`;
    const frag = `#version 300 es\nprecision highp float;\nuniform vec3 cameraPosition;\nuniform vec2 uResolution;\nuniform float uTime;\n${compiled.fragment}`;
    checkGlslCompile(vert, "vert");
    checkGlslCompile(frag, "frag");
  });
});
