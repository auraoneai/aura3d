import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { createPathTracerConfig, type PathTraceSampler } from "../../../packages/rendering/src/pathtracing/WebGpuPathTracer";
import { pathTraceHash, PT_SOBOL_GLSL, PT_SOBOL_WGSL, reverseBits32, sobolPair } from "../../../packages/rendering/src/pathtracing/sobolSampler";
import { resolvePathTraceSettings } from "../../../packages/engine/src/agent-api/compiler/pathTrace";
import { rendererPathTrace } from "../../../packages/engine/src/agent-api/packs/frontierSystems";
import { pathTraceEncodedTraceGlsl, ScenePathTracer } from "../../../packages/engine/src/agent-api/pathtrace/runtime";
import { PT_FULLSCREEN_VERTEX_GLSL, PT_TRACE_FRAGMENT_GLSL, ptTraceComputeWgsl } from "../../../packages/engine/src/agent-api/pathtrace/shaders";
import { findPathTraceSpecs } from "../../../packages/engine/src/agent-api/pathtrace/state";

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;

function inTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-pt-sampler-"));
  try { run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

const pixelSeeds = Array.from({ length: 40 }, (_, i) => pathTraceHash(i * 1973 + 17));

/** The kernels' `ptRand` sequence. */
function randomSequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = pathTraceHash(state + 0x9e3779b9);
    return (state >>> 8) * 2 ** -24;
  };
}

describe("Sobol sampler reference", () => {
  it("puts one point in every power-of-two box of every power-of-two block", () => {
    let checks = 0;
    const failures: string[] = [];
    pixelSeeds.forEach((seed, s) => {
      for (const bits of [2, 4, 6, 8]) {
        const count = 1 << bits;
        const points = Array.from({ length: count }, (_, i) => sobolPair(i, s % 13, seed));
        for (let xBits = 0; xBits <= bits; xBits += 1) {
          const columns = 1 << xBits, rows = 1 << (bits - xBits);
          const boxes = new Set(points.map(([x, y]) => Math.floor(x * columns) + columns * Math.floor(y * rows)));
          checks += 1;
          if (boxes.size !== count) failures.push(`seed ${s}, ${count} points, ${columns}x${rows}`);
        }
      }
    });
    expect(checks).toBe(960);
    expect(failures).toEqual([]);
  });

  it("stays in [0, 1) and gives pairs and pixels their own points", () => {
    for (const seed of [...pixelSeeds, 0, 0xffffffff]) for (let i = 0; i < 256; i += 1) {
      for (const value of sobolPair(i * 16777, i, seed)) expect(value >= 0 && value < 1).toBe(true);
    }
    expect(sobolPair(3, 0, 5)).toEqual(sobolPair(3, 0, 5));
    expect(sobolPair(3, 1, 5)).not.toEqual(sobolPair(3, 0, 5));
    expect(sobolPair(3, 0, 6)).not.toEqual(sobolPair(3, 0, 5));
    expect(reverseBits32(1)).toBe(0x80000000);
    expect(reverseBits32(0x12345678)).toBe(0x1e6a2c48);
  });

  it.each([
    ["a hard-edged disk", (x: number, y: number) => ((x - 0.5) ** 2 + (y - 0.5) ** 2 < 0.16 ? 1 : 0), Math.PI * 0.16],
    ["a product of ramps", (x: number, y: number) => x * y, 0.25],
    ["a smooth exponential", (x: number, y: number) => Math.exp(-x - y), (1 - Math.exp(-1)) ** 2]
  ] as const)("integrates %s no worse than the random sequence at 16, 64 and 256 samples", (_label, f, exact) => {
    for (const count of [16, 64, 256]) {
      let sobol = 0, random = 0;
      for (const seed of pixelSeeds) {
        const next = randomSequence(seed);
        let a = 0, b = 0;
        for (let i = 0; i < count; i += 1) {
          a += f(...sobolPair(i, 0, seed));
          const x = next(), y = next();
          b += f(x, y);
        }
        sobol += (a / count - exact) ** 2;
        random += (b / count - exact) ** 2;
      }
      expect(Math.sqrt(sobol), `${count} samples`).toBeLessThanOrEqual(Math.sqrt(random));
    }
  });
});

describe("Sobol sampler in the trace kernels", () => {
  it("compiles in both GLSL programs and both WGSL variants", () => {
    for (const fragment of [PT_TRACE_FRAGMENT_GLSL, pathTraceEncodedTraceGlsl()]) {
      expect(fragment).toContain(PT_SOBOL_GLSL);
      if (glslang) inTempDir((dir) => {
        writeFileSync(join(dir, "s.vert"), PT_FULLSCREEN_VERTEX_GLSL);
        writeFileSync(join(dir, "s.frag"), fragment);
        const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
        expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
      });
    }
    for (const envFilterable of [true, false]) {
      const wgsl = ptTraceComputeWgsl({ envFilterable });
      expect(wgsl).toContain(PT_SOBOL_WGSL);
      if (naga) inTempDir((dir) => {
        const file = join(dir, "trace.wgsl");
        writeFileSync(file, wgsl);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
      });
    }
  });

  it("uses the same constants in the same order in both languages", () => {
    const constants = (source: string): string[] => source.slice(source.indexOf("ptOwenReversed")).match(/0x[0-9a-f]{8}/g) ?? [];
    expect(constants(PT_SOBOL_GLSL)).toHaveLength(8);
    expect(constants(PT_SOBOL_WGSL)).toEqual(constants(PT_SOBOL_GLSL));
  });

  it.each([
    ["GLSL", PT_TRACE_FRAGMENT_GLSL, "void main() {"],
    ["WGSL", ptTraceComputeWgsl({ envFilterable: true }), "fn cs_trace("]
  ])("keeps the random draws of the %s kernel in their original order", (_label, source, entry) => {
    const helpers = source.slice(source.indexOf("ptDraw2("), source.indexOf("ptBox("));
    expect(helpers).toMatch(/if \(sobol\) \{? ?return ptSobolPair\(sampleIndex, pair, pixelSeed\); ?\}?\s+\w+ u1 = ptRand\(seed\);\s+\w+ u2 = ptRand\(seed\);/);
    const main = source.slice(source.indexOf(entry));
    // Every draw goes through the helpers, in the order the hash sequence was always consumed.
    expect(main).not.toContain("ptRand(");
    const draws = [...main.matchAll(/(ptDraw2?)\(sobol, ([^,]+), (?:(0u|pair[^,]*), )?/g)].map((m) => `${m[1]}:${m[3] ?? m[2]}`);
    expect(draws).toEqual([
      "ptDraw2:0u",
      "ptDraw:glass.x",
      "ptDraw2:pair + 1u",
      "ptDraw:glass.y",
      "ptDraw:pick",
      expect.stringMatching(/^ptDraw2:pair \+ 4u \+ (uint|u32)\(li\)$/),
      "ptDraw:choice.x",
      "ptDraw2:pair + 1u",
      "ptDraw:choice.y"
    ]);
    // Rough glass and area lights alone consume their pairs; ptLight itself draws nothing.
    expect(main).toMatch(/if \(rough > 0\.05\) \{\s+\w+ u = ptDraw2\(/);
    expect(main).toMatch(/\.w > 2\.5\) (\{ )?lightU = ptDraw2\(/);
    const light = source.slice(source.search(/(vec3|fn) ptLight\(/), source.indexOf(entry));
    expect(light).not.toMatch(/ptRand|ptDraw|seed/);
  });
});

const camera = {
  viewMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1]),
  projectionMatrix: new Float32Array([1.7, 0, 0, 0, 0, 1.7, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2, 0]),
  viewProjectionMatrix: new Float32Array([1.7, 0, 0, 0, 0, 1.7, 0, 0, 0, 0, -1.002, -1, 0, 0, 4.81, 5]),
  position: [0, 0, 5] as [number, number, number], near: 0.1, far: 100, projection: "perspective" as const
};
const items = [{ geometry: Geometry.box(), material: new PBRMaterial({ baseColor: [0.8, 0.8, 0.8, 1] }) }];
const settingsOf = (sampler?: PathTraceSampler) =>
  resolvePathTraceSettings(findPathTraceSpecs([rendererPathTrace({ denoise: "none", ...(sampler ? { sampler } : {}) }).toJSON()])[0]!, "high");
const traceFrame = (tracer: ScenePathTracer) =>
  tracer.frame({ items, lights: [], environment: { color: [1, 1, 1], intensity: 1 }, camera, width: 8, height: 8 });

describe("path tracer sampler option", () => {
  it("defaults to random, reaches the settings and rejects anything else", () => {
    expect(createPathTracerConfig().sampler).toBe("random");
    expect(createPathTracerConfig({ sampler: "sobol" }).sampler).toBe("sobol");
    expect(() => createPathTracerConfig({ sampler: "halton" as "sobol" })).toThrow(RangeError);
    expect(() => rendererPathTrace({ sampler: "" as "sobol" })).toThrow(RangeError);
    expect(settingsOf().sampler).toBe("random");
    expect(settingsOf("sobol").sampler).toBe("sobol");
  });

  it("sets counts.z on WebGL2 and restarts the accumulation when the sampler changes", () => {
    const device = new MockRenderDevice();
    const counts: number[][] = [];
    const draw = device.draw.bind(device);
    device.draw = (command) => {
      if (command.label === "path-trace") counts.push([...(command.uniforms as Map<string, number[]>).get("u_ptCounts")!]);
      draw(command);
    };
    const tracer = new ScenePathTracer(device, settingsOf());
    traceFrame(tracer);
    traceFrame(tracer);
    expect(tracer.stats()).toMatchObject({ frames: 2, resets: 0 });
    tracer.updateSettings(settingsOf("sobol"));
    traceFrame(tracer);
    expect(tracer.stats()).toMatchObject({ frames: 1, resets: 1 });
    expect(counts.map((c) => c[2])).toEqual([0, 0, 1]);
    tracer.dispose();
  });

  it.each([["random", 0], ["sobol", 1]] as const)("sets counts.z on WebGPU for %s", async (sampler, expected) => {
    const uniforms: Float32Array[] = [];
    const pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
    const gpu = {
      features: new Set<string>(["float32-filterable"]),
      lost: new Promise(() => {}),
      queue: {
        submit() {}, writeTexture() {}, onSubmittedWorkDone: async () => {},
        writeBuffer(_buffer: unknown, _offset: number, data: ArrayBuffer | ArrayBufferView, dataOffset = 0, size?: number) {
          const view = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data, dataOffset, size);
          // PtParams is the only 272-byte upload: 68 floats, counts last.
          if (view.byteLength === 272) uniforms.push(new Float32Array(view.slice().buffer));
        }
      },
      createBuffer: ({ size, usage }: { size: number; usage: number }) => ({ size, usage, destroy() {}, getMappedRange: () => new ArrayBuffer(size), unmap() {}, mapAsync: async () => {} }),
      createTexture: (d: { label?: string; format: string; usage: number }) => ({ label: d.label ?? "", format: d.format, usage: d.usage, sampleCount: 1, mipLevelCount: 1, createView: () => ({}), destroy() {} }),
      createShaderModule: ({ code }: { code: string }) => ({ code }),
      createSampler: () => ({}),
      createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createBindGroup: () => ({}),
      createCommandEncoder: () => ({ beginComputePass: () => pass, copyBufferToBuffer() {}, copyTextureToBuffer() {}, finish: () => ({}) }),
      destroy() {}
    } as unknown as WebGPUDeviceLike;
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => gpu }, device: gpu });
    const tracer = new ScenePathTracer(device as never, settingsOf(sampler));
    expect(traceFrame(tracer)).not.toBeNull();
    expect(tracer.stats()).toMatchObject({ backend: "webgpu", warnings: [] });
    expect(uniforms).toHaveLength(1);
    expect(uniforms[0]![66]).toBe(expected);
    tracer.dispose();
  });
});
