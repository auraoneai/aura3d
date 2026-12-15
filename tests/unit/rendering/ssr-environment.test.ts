import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { ssrDistribution } from "../../../packages/rendering/src/post/SsrEnvironment";
import { fromHalfFloat } from "../../../packages/rendering/src/textures/TextureFormatInfo";
import { SSR_TRACE_GLSL } from "../../../packages/rendering/src/post/shaders/ssr.glsl";
import { ssrEnvironmentTrace } from "../../../packages/rendering/src/post/shaders/ssr.wgsl";
import { runV2HdrStages } from "../../../packages/rendering/src/post/v2Stages";
import { CAMERA, fakeHost, fakeTarget, recordingGl } from "../gu47/ec/recordingGl";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite";
import { createRootPostPipeline } from "../../../packages/engine/src/agent-api/postBridge";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";

describe("SSR importance-sampled miss lighting", () => {
  it("caches a solid-angle distribution per RGB revision and normalizes the polar texels", () => {
    const rgb = new Array<number>(32 * 16 * 3).fill(2);
    const source = { width: 32, height: 16, revision: 0, rgb };
    const data = ssrDistribution(source);
    expect(ssrDistribution({ ...source })).toBe(data);
    let total = 0;
    for (let i = 0; i < 512; i++) {
      const mass = fromHalfFloat(data.pixels[i * 4 + 3]!) / 16384;
      const y = Math.floor(i / 32);
      expect(mass).toBeCloseTo((Math.cos(y * Math.PI / 16) - Math.cos((y + 1) * Math.PI / 16)) / 64, 5);
      total += mass;
    }
    expect(Math.abs(1 - total)).toBeLessThan(0.0001);
    rgb.fill(0);
    rgb[0] = 500;
    const next = ssrDistribution({ ...source, revision: 1 });
    expect(next).not.toBe(data);
    expect(fromHalfFloat(next.pixels[3]!)).toBe(16384);
    expect(() => ssrDistribution({ ...source, width: 4 })).toThrow(/linear RGB/);
  });

  it("matches the analytic GGX polar cap and lowers equal-cost variance for a small HDR emitter", () => {
    // Align R to the north pole so P(cap) follows directly from the GGX CDF.
    // One lat-long column makes the cap a single texel.
    const height = 128, a2 = 0.4 ** 4, cap = Math.cos(Math.PI / height);
    const probability = (1 - cap) / ((1 - cap) + a2 * (1 + cap));
    let seed = 595;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const sampleBrdf = () => {
      const u = random();
      return 1 - 2 * a2 * u / (1 - u + a2 * u);
    };
    for (const bright of [1, 500]) {
      const rgb = new Array<number>(height * 3).fill(1);
      rgb.fill(bright, 0, 3);
      const { pixels } = ssrDistribution({ rgb, width: 1, height, revision: 0 });
      const read = (i: number) => fromHalfFloat(pixels[i]!);
      const area = (i: number) => Math.cos(i * Math.PI / height) - Math.cos((i + 1) * Math.PI / height);
      function term(y: number) {
        const i = Math.min(height - 1, Math.floor(Math.acos(y) * height / Math.PI));
        const den = 0.5 * (1 - y + a2 * (1 + y));
        const p = a2 / (2 * den * den);
        const q = read(4 * i + 3) / (16384 * area(i));
        return read(4 * i) * p / (p + q);
      }
      const reference = 1 + probability * (bright - 1);
      let sum = 0, error = 0, brdfError = 0;
      const samples = 32768;
      for (let k = 0; k < samples; k++) {
        const index = Math.floor(random() * height);
        const slot = (height + index) * 4;
        const i = random() < read(slot) + read(slot + 3) / 2048 ? index : read(slot + 2);
        const y = Math.cos(i * Math.PI / height) - random() * area(i);
        const z = sampleBrdf();
        const mis = term(z) + term(y);
        const baseline = ((z >= cap ? bright : 1) + (sampleBrdf() >= cap ? bright : 1)) / 2;
        sum += mis;
        error += (mis - reference) ** 2;
        brdfError += (baseline - reference) ** 2;
      }
      expect(Math.abs(sum / samples / reference - 1)).toBeLessThan(0.05);
      if (bright > 1) expect(error).toBeLessThan(brdfError);
    }
  });

  it("binds the map only when a public SSR node supplies it", () => {
    const missEnvironment = { width: 1, height: 1, rgb: [3, 2, 1], revision: 1 };
    const node = effects.screenSpaceReflections({ missEnvironment }).toJSON();
    const pipeline = createRootPostPipeline({ nodes: [node] } as never, undefined, undefined, QUALITY_TIERS.high);
    expect(pipeline.options.ssr).toMatchObject({ missEnvironment });
    const rec = recordingGl();
    runV2HdrStages(fakeHost(rec.gl), fakeTarget(), { antiAliasing: "off", ssr: pipeline.options.ssr, toneMapping: "aces" } as never, CAMERA);
    const trace = rec.draws.find(d => d.fragment.includes("#define AURA_SSR_ENV 1"));
    expect(trace?.uniforms.u_ssrEnv).toEqual([3]);
    expect(trace?.uniforms.u_inverseView).toBeDefined();
    for (const guided of [false, true]) for (const history of [false, true]) for (const msaa of [false, true]) {
      const shader = ssrEnvironmentTrace(guided, msaa, history);
      expect(shader).toContain(`@binding(${4 + Number(guided) * 2 + Number(history) * 2}) var u_ssrEnv`);
      expect(shader.includes("texture_depth_multisampled_2d")).toBe(msaa);
    }
  });

  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles both receiver variants", () => {
    for (const guided of [false, true]) {
      const input = SSR_TRACE_GLSL.replace("#version 300 es", `#version 300 es\n#define AURA_SSR_ENV 1\n${guided ? "#define AURA_SSR_MATERIAL 1" : ""}`);
      const result = spawnSync("glslangValidator", ["--stdin", "-S", "frag"], { input, encoding: "utf8" });
      expect(result.status, result.stdout + result.stderr).toBe(0);
    }
  });
});
