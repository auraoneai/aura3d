import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { evalIridescence } from "../qr/prd04/oracles/native-reference-optics";
import { startExampleDevServer } from "./example-dev-server";

const angles = [0, 20, 40, 60, 80];
const samples = [100, 250, 400].flatMap(thickness => angles.map(angle => ({
  thickness, cosine: Math.cos(angle * Math.PI / 180)
})));

function reference(thickness: number, cosine: number): [number, number, number] {
  const wavelengths = Array.from({ length: 401 }, (_, i) => 380 + i);
  const spectrum = evalIridescence({ filmThicknessNm: thickness, cosThetaIncident: cosine,
    samples: wavelengths.map(wavelengthNm => ({ wavelengthNm, incidentIor: 1, filmIor: 1.3, substrateIor: 1.5 })) });
  const reflected = [0, 0, 0], white = [0, 0, 0];
  for (const [i, nm] of wavelengths.entries()) {
    const g = (peak: number, left: number, right: number) => Math.exp(-0.5 * ((nm - peak) * (nm < peak ? left : right)) ** 2);
    const x = 0.362 * g(442, 0.0624, 0.0374) + 1.056 * g(599.8, 0.0264, 0.0323) - 0.065 * g(501.1, 0.049, 0.0382);
    const y = 0.821 * g(568.8, 0.0213, 0.0247) + 0.286 * g(530.9, 0.0613, 0.0322);
    const z = 1.217 * g(437, 0.0845, 0.0278) + 0.681 * g(459, 0.0385, 0.0725);
    for (const [channel, weight] of [3.2404542*x - 1.5371385*y - 0.4985314*z,
      -0.969266*x + 1.8760108*y + 0.041556*z, 0.0556434*x - 0.2040259*y + 1.0572252*z].entries()) {
      const w = weight * (i === 0 || i === wavelengths.length - 1 ? 0.5 : 1);
      reflected[channel]! += spectrum[i]! * w;
      white[channel]! += w;
    }
  }
  return [0, 1, 2].map(c => Math.max(0, Math.min(1, reflected[c]! / white[c]!))) as [number, number, number];
}

const srgb = (linear: readonly number[]): [number, number, number] => [0, 1, 2].map(c => {
  const v = linear[c]!;
  return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
}) as [number, number, number];

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-161 ${backend}: three thicknesses and five angles match the integrated reference`, async ({ page }, testInfo) => {
    const metricsPath = "../../tools/look-metrics/region-luma.mjs";
    const { deltaE2000 } = await import(metricsPath) as {
      deltaE2000(a: readonly number[], b: readonly number[]): number;
    };
    const server = await startExampleDevServer();
    try {
      await page.goto(server.origin);
      const gpu = await page.evaluate(async ({ backend, samples }) => {
        const renderingPath = "/packages/rendering/src/index.ts";
        const chunkPath = "/packages/rendering/src/shaders/physical/iridescence.glsl.ts";
        const { createRenderDevice, VertexFormat } = await import(renderingPath) as typeof import("../../packages/rendering/src");
        const { A3D_PRD04_IRIDESCENCE: chunk } = await import(chunkPath) as typeof import("../../packages/rendering/src/shaders/physical/iridescence.glsl");
        const width = samples.length * 2 + 1;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = 1;
        const device = await createRenderDevice(backend === "webgpu" ? { backend } : { backend, canvas });
        try {
          const target = device.createRenderTarget({ width, height: 1, format: "rgba16f", depth: false });
          const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
          const buffer = device.createBuffer("vertex", vertices.byteLength, vertices);
          const marker = "@aura3d-shader:r187-iridescence";
          const cases = (v3: string, v4: string) => samples.map(({ thickness, cosine }, index) => {
            const film = `a3dPrd04EvalIridescence(1.0, 1.3, ${cosine.toFixed(9)}, ${thickness.toFixed(1)}, ${v3}(0.04))`;
            return `if (x == ${index}) { return ${v4}(${film}, 1.0); }
if (x == ${index + samples.length}) { return ${v4}(a3dPrd04IridescenceFresnelMix(${v3}(0.04), ${film}, 0.0), 1.0); }`;
          }).join("\n");
          const mixFunction = (source: string, prefix: string) =>
            source.split(`${prefix} a3dPrd04IridescenceFresnelMix`)[1]!.split("\n}")[0];
          const shader = device.createShaderProgram({
            marker, label: "r187-iridescence",
            vertex: `#version 300 es\n// ${marker}\nin vec3 a_position;\nvoid main() { gl_Position = vec4(a_position, 1.0); }`,
            fragment: `#version 300 es\n// ${marker}\nprecision highp float;
const float PI = 3.141592653589793;
float saturate(float v) { return clamp(v, 0.0, 1.0); }
vec3 F_Schlick(vec3 f0, float f90, float cosine) { return mix(f0, vec3(f90), pow(1.0 - cosine, 5.0)); }
${chunk.glsl.split("void a3dPrd04IridescenceInit")[0]}
vec3 a3dPrd04IridescenceFresnelMix${mixFunction(chunk.glsl, "vec3")}
}
vec4 measure(int x) { ${cases("vec3", "vec4")} return vec4(vec3(0.04), 1.0); }
out vec4 result;
void main() { result = measure(int(gl_FragCoord.x)); }`,
            webgpu: {
              vertex: "@vertex fn vs_main(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(p, 1.0); }",
              fragment: `const PI: f32 = 3.141592653589793;
fn saturate(v: f32) -> f32 { return clamp(v, 0.0, 1.0); }
${chunk.wgsl?.split("fn a3dPrd04IridescenceInit")[0]}
fn a3dPrd04IridescenceFresnelMix${mixFunction(chunk.wgsl!, "fn")}
}
@fragment fn fs_main(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let x = i32(p.x);
  ${cases("vec3f", "vec4f")}
  return vec4f(vec3f(0.04), 1.0);
}`
            }
          });
          try {
            device.setRenderTarget(target);
            device.beginFrame(width, 1);
            try {
              device.draw({ topology: "triangles", vertexFormat: VertexFormat.P3, vertexBuffer: buffer, vertexCount: 3, shader,
                renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" } });
            } finally { device.endFrame(); device.setRenderTarget(null); }
            if (!device.readRenderTargetPixels) throw new Error("Typed readback unavailable");
            return { backend: device.kind, pixels: Array.from(await device.readRenderTargetPixels({ target })) };
          } finally { shader.dispose(); buffer.dispose(); target.dispose(); }
        } finally { device.dispose(); }
      }, { backend, samples });
      const measurements = samples.map(({ thickness, cosine }, i) => {
        const observed = gpu.pixels.slice(4 * i, 4 * i + 3);
        const expected = reference(thickness, cosine);
        return { thickness, cosine, observed, expected, deltaE: deltaE2000(srgb(observed), srgb(expected)) };
      });
      const median = measurements.map(x => x.deltaE).sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;
      const control = gpu.pixels.slice(samples.length * 8);
      await reportR187Metric(testInfo, "spectral-iridescence", { backend: gpu.backend, median, measurements, control });
      expect(gpu.backend).toBe(backend);
      expect(median).toBeLessThanOrEqual(2);
      expect(control[0]).toBeCloseTo(0.04, 3);
      for (let i = 0; i < samples.length; i++) {
        const offset = 4 * (i + samples.length);
        expect(gpu.pixels.slice(offset, offset + 4)).toEqual(control);
      }
    } finally { await server.close(); }
  });
}
