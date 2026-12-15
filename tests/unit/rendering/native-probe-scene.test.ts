import { describe, expect, it } from "vitest";
import { NativeLightProbeGrid } from "../../../packages/rendering/src/lighting/NativeLightProbeGrid";
import { bakeProbeGrid, probeSceneCapture, PROBE_CUBE_FACES, readProbeCube, type ProbeCubeReadback } from "../../../packages/rendering/src/lighting/NativeProbeSceneBake";
import { Texture } from "../../../packages/rendering/src/Texture";
import { evaluateSH9Radiance } from "../../../packages/rendering/src/environment/SphericalHarmonics";
import { packEnvSH } from "../../../packages/rendering/src/environment/EnvUniforms";
import { sumProbeSH } from "../../../packages/engine/src/agent-api/compiler/probeSH";
import { tslLighting } from "../../../packages/engine/src/agent-api/nodes/tsl/lighting";
import { evaluateTsl } from "../../../packages/engine/src/agent-api/nodes/tsl/interpret";
import { compileShaderGraph } from "../../../packages/rendering/src/program/ShaderGraphCompiler";

const grid = () => new NativeLightProbeGrid({ dimensions: [2, 1, 2], min: [0, 0, 0], max: [1, 1, 1] });
const cube = (value: number): ProbeCubeReadback => ({
  size: 4, colorSpace: "linear", async readFace() { return new Float32Array(64).fill(value); }
});

describe("world-space probe lighting", () => {
  it("retains second-order equatorial lobes and folds mixed irradiance and radiance once", () => {
    const sh = new Float32Array(27);
    sh[0] = 2; sh[18] = 1;
    const light = { kind: "light", light: "probe", sh, intensity: 0.5 };
    const preconvolved = packEnvSH(sh).slice(0, 27);
    const second = { ...light, sh: preconvolved, shSpace: "irradiance" };
    const sum = sumProbeSH([light, second]);
    const folded = packEnvSH(sum!);
    const at = (x: number, y: number, z: number) => evaluateSH9Radiance(folded, x, y, z)[0];
    expect(at(0, 1, 0)).toBe(at(0, -1, 0));
    expect(at(0, 0, 1) - at(1, 0, 0)).toBeCloseTo(3 * 0.315392 * Math.PI / 4, 5);
  });

  it("reads typed sRGB faces in GL order and reconstructs an axis lobe", async () => {
    const texture = new Texture({ width: 2, height: 2, format: "rgba8", colorSpace: "srgb",
      cubeFaces: PROBE_CUBE_FACES.map(face => ({ face, mipLevels: [{ width: 2, height: 2, data: new Uint8Array(16).fill(128) }] })) });
    const sh = await readProbeCube(texture);
    texture.dispose();
    expect(sh[0]).toBeCloseTo(0.2158605 * Math.sqrt(4 * Math.PI), 5);
    expect(Math.max(...sh.slice(3).map(Math.abs))).toBeLessThan(1e-4);
    const axis = await readProbeCube({ ...cube(0), async readFace(face) { return new Float32Array(64).fill(face === "px" ? 1 : 0); } });
    expect(Math.atan2(Math.hypot(axis[3]!, axis[6]!), -axis[9]!)).toBeLessThan(Math.PI / 90);
  });

  it("bakes a singleton axis atomically and restores fit on cancellation, edits and capture failure", async () => {
    const target = grid();
    let fit = "original", released = 0;
    const scene = {
      getShadowFit: () => fit, fitShadows() { fit = "grid"; }, restoreShadowFit(old: string) { fit = old; },
      async capture([x, y, z]: readonly number[]) {
        expect(y).toBe(0.5);
        return { cube: cube(x! + z!), release() { released++; } };
      }
    };
    await bakeProbeGrid(target, scene);
    expect(released).toBe(4);
    expect(target.revision).toBe(1);
    expect(target.evaluate([0.5, 0, 0.5], [0, 1, 0])![0]).toBeCloseTo(Math.PI, 4);
    const controller = new AbortController();
    await expect(bakeProbeGrid(target, scene, { batchSize: 1, signal: controller.signal,
      async yieldBatch() { controller.abort(); } })).rejects.toMatchObject({ name: "AbortError" });
    expect(released).toBe(5);
    expect(fit).toBe("original");
    expect(target.revision).toBe(1);
    await expect(bakeProbeGrid(target, scene, { batchSize: 1,
      async yieldBatch() { target.setProbeIrradiance(0, 0, 0, [1, 1, 1]); } })).rejects.toThrow(/changed/);
    await expect(bakeProbeGrid(target, { ...scene, async capture() { throw new Error("failed"); } })).rejects.toThrow("failed");
    expect(fit).toBe("original");
    target.dispose();
  });

  it("captures every face at the actual probe position and releases targets after readback failures", async () => {
    const target = grid();
    let releases = 0, restored = false, reads = 0;
    const faces: number[] = [];
    const renderer = {
      device: {
        createRenderTarget() { return { dispose() { releases++; } }; },
        async readRenderTargetPixels() {
          if (++reads === 7) throw new Error("target read failed");
          return new Float32Array(16).fill(1);
        }
      },
      renderProbeFace(_source: unknown, face: number, _target: unknown, vp: Float32Array, options: { cameraPosition: number[] }) {
        expect(vp.every(Number.isFinite)).toBe(true);
        expect(options.cameraPosition).toEqual([faces.length < 6 ? 0 : 1, 0.5, 0]);
        faces.push(face);
      }
    } as unknown as Parameters<typeof probeSceneCapture>[0];
    const capture = probeSceneCapture(renderer, [], {
      getShadowFit: () => "original", fitShadows() {}, restoreShadowFit(fit) { restored = fit === "original"; },
      currentMap: () => undefined
    }, { size: 2 });
    await expect(bakeProbeGrid(target, capture)).rejects.toThrow("target read failed");
    expect(faces).toEqual([0, 1, 2, 3, 4, 5, 0]);
    expect(releases).toBe(2);
    expect(restored).toBe(true);
    expect(target.revision).toBe(0);
    target.dispose();
  });

  it("uses live grid edits, null or clamped outside policy and disposal at arbitrary coordinates", () => {
    const target = grid();
    const node = tslLighting.lightProbeGrid();
    const sample = (x: number, outside: "null" | "clamp" = "null") => evaluateTsl(node, {
      positionWorld: [x, 0.1, 0.5], normalWorld: [0, 1, 0], probeGrid: { grid: target, outside, intensity: 2 }
    }).value[0];
    target.setProbeIrradiance(1, 0, 0, [4, 0, 0]);
    expect(sample(0)).toBe(0);
    expect(sample(0.5)).toBeCloseTo(2, 4);
    expect(sample(2)).toBe(0);
    expect(sample(2, "clamp")).toBeCloseTo(4, 4);
    target.setProbeIrradiance(1, 0, 0, [8, 0, 0]);
    expect(sample(0.5)).toBeCloseTo(4, 4);
    target.dispose();
    expect(() => sample(1)).toThrow(/disposed/i);
  });

  it.each(["glsl", "wgsl"] as const)("lowers a grid query with arbitrary position and normal to %s", target => {
    const result = compileShaderGraph({ version: 1, stage: "material", nodes: [
      { id: "p", op: "constant", type: "vec3", value: [0.25, 0.5, 0.75] },
      { id: "n", op: "input", name: "normalWorld", type: "vec3" },
      { id: "light", op: "lightProbeGrid", type: "vec3", inputs: ["p", "n"] }
    ], outputs: { color: "light" } }, target);
    expect(result.fragment).toContain("a3dNativeProbeIrradiance");
    expect(result.fragment).toContain("u_a3dNativeProbeOutside");
    expect(result.fragment!.match(/auraGraphProbeGrid\(/g)).toHaveLength(2);
  });
});
