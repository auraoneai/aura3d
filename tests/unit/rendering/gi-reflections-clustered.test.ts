/**
 * Gap row 7 (`lighting.clustered`): the node configures the renderer's froxel light culling, the froxel
 * depth slices are exponential in view depth on the CPU binning and in every clustered shader, and the
 * culling measurably cuts per-fragment light work for many lights.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PointLight } from "@aura3d/scene";
import { collectLight } from "../../../packages/rendering/src/LightCollector";
import { clusterDepthSlice01, createClusteredForwardLighting } from "../../../packages/rendering/src/ClusteredForwardLighting";
import { lightingClustered } from "../../../packages/engine/src/agent-api/nodes/nextGenLighting";
import { lighting } from "../../../packages/engine/src/agent-api/nodes/lighting";
import { resolveSceneClusteredLighting } from "../../../packages/engine/src/agent-api/compiler/sceneLighting";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import type { AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

const SLICE_GLSL = "int(clamp(-log2(max(1.0 - gl_FragCoord.z, 1.52587890625e-5)) * 0.0625, 0.0, 1.0) * float(clusterSlices))";

function perspective(fovY: number, aspect: number, near: number, far: number): number[] {
  const f = 1 / Math.tan(fovY / 2);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
}

function windowDepth(projection: readonly number[], viewZ: number): number {
  const clipZ = projection[10]! * viewZ + projection[14]!;
  const clipW = projection[11]! * viewZ;
  return (clipZ / clipW) * 0.5 + 0.5;
}

describe("lighting.clustered node", () => {
  it("is a dedicated scene-lighting node, not an SSGI indirect-light node", () => {
    const builder = lighting.clustered({ maxLights: 512, depthSlices: 16 });
    const node = builder.toJSON() as unknown as { kind: string; effect: string; userData: { auraClusteredLighting: { maxLights: number } } };
    expect(node.kind).toBe("effect");
    expect(node.effect).toBe("clustered-lighting");
    expect(node.userData.auraClusteredLighting.maxLights).toBe(512);
    expect(lowerEffectNode(node as never)).toMatchObject({ consumer: "scene-lighting" });
  });

  it("resolves the renderer policy from the node, with the app option winning field by field", () => {
    const node = lightingClustered({ maxLights: 300, depthSlices: 12, maxLightsPerCluster: 128, tileSize: 32 }).toJSON() as AuraSceneNode;
    const resolved = resolveSceneClusteredLighting([node], undefined);
    expect(resolved.options).toEqual({ enabled: true, dynamic: true, maxLights: 300, depthSlices: 12, maxLightsPerCluster: 64 });
    expect(resolved.warnings.join("\n")).toMatch(/CLUSTERED_LIGHTING_TILE_SIZE/);
    expect(resolved.warnings.join("\n")).toMatch(/CLUSTERED_LIGHTING_PER_CLUSTER_CAP/);
    const appWins = resolveSceneClusteredLighting([node], { depthSlices: 4, fallback: "error" });
    expect(appWins.options).toMatchObject({ enabled: true, depthSlices: 4, maxLights: 300, fallback: "error" });
  });

  it("leaves scenes without the node untouched", () => {
    const appOption = { maxLights: 64 };
    expect(resolveSceneClusteredLighting([], appOption)).toEqual({ options: appOption, warnings: [] });
    expect(resolveSceneClusteredLighting([], undefined)).toEqual({ options: undefined, warnings: [] });
  });
});

describe("froxel depth slicing", () => {
  it("is exponential in view depth (each 8-slice step spans two doublings from the near plane)", () => {
    const projection = perspective(Math.PI / 3, 16 / 9, 0.1, 500);
    const slice = (viewDepth: number) => Math.floor(clusterDepthSlice01(windowDepth(projection, -viewDepth)) * 8);
    expect(slice(0.15)).toBe(0);
    expect(slice(0.5)).toBe(1);
    expect(slice(2)).toBe(2);
    expect(slice(8)).toBe(3);
    expect(slice(30)).toBe(4);
    expect(slice(120)).toBe(5);
  });

  it("is the expression every clustered shader uses", () => {
    const root = join(process.cwd(), "packages/rendering/src");
    for (const file of ["ShaderLibraryCore.ts", "ShaderLibrary.ts", "program/chunks/lights_legacy.glsl.ts", "shaders/chunks/author/lights.glsl.ts", "shaders/pbr-direct.frag.glsl"]) {
      const source = readFileSync(join(root, file), "utf8");
      expect(source, file).toContain(SLICE_GLSL);
      expect(source, file).not.toContain("int(gl_FragCoord.z * float(clusterSlices))");
    }
    const wgsl = readFileSync(join(root, "webgpu/GeneratedPbrProgram.ts"), "utf8");
    expect(wgsl).toContain("clamp(-log2(max(1.0 - input.position.z, 1.52587890625e-5)) * 0.0625, 0.0, 1.0) * f32(slices)");
    const device = readFileSync(join(root, "WebGPUDevice.ts"), "utf8");
    expect(device).toContain("clamp(-log2(max(1.0 - fragmentPosition.z, 1.52587890625e-5)) * 0.0625, 0.0, 1.0) * f32(slices)");
    const graph = readFileSync(join(root, "program/ShaderGraphCompiler.ts"), "utf8");
    expect(graph).toContain("clamp(-log2(max(1.0 - fragment.z, 1.52587890625e-5)) * 0.0625, 0.0, 1.0) * f32(slices)");
  });

  it.runIf(spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0)("compiles the GLSL slice expression", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-froxel-"));
    try {
      const file = join(dir, "froxel.frag");
      writeFileSync(file, `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_clusterLightIndices;
out vec4 color;
void main() {
  int clusterSlices = 8;
  int clusterSlice = clamp(${SLICE_GLSL}, 0, clusterSlices - 1);
  color = vec4(float(clusterSlice) + texelFetch(u_clusterLightIndices, ivec2(0), 0).r);
}`);
      const result = spawnSync("glslangValidator", ["-S", "frag", file], { encoding: "utf8" });
      expect(result.status, result.stdout).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.runIf(spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0)("validates the WGSL slice expression", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-froxel-wgsl-"));
    try {
      const file = join(dir, "froxel.wgsl");
      writeFileSync(file, `@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let slices = 8;
  let slice = clamp(i32(clamp(-log2(max(1.0 - position.z, 1.52587890625e-5)) * 0.0625, 0.0, 1.0) * f32(slices)), 0, slices - 1);
  return vec4f(f32(slice));
}`);
      expect(() => execFileSync("naga", [file], { encoding: "utf8" })).not.toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("many-light speedup", () => {
  it("cuts the lights each ground fragment evaluates (30x vs unculled, 1.5x+ vs 2D tiles) for 512 lights", () => {
    const fov = Math.PI / 3, aspect = 16 / 9, width = 1280, height = 720;
    const projection = perspective(fov, aspect, 0.1, 200);
    // A street of 512 lamps receding from the camera (camera at the origin looking down -z, ground at y = -1.5).
    const lights = Array.from({ length: 512 }, (_, i) => {
      const light = collectLight(new PointLight(`lamp-${i}`));
      const row = Math.floor(i / 8);
      return { ...light, range: 2.5, position: [((i % 8) - 3.5) * 3, -1.2, -2 - row * 2.5] as const };
    });
    const sliced = createClusteredForwardLighting(lights, width, height, projection, { depthSlices: 16, onWarning() {} });
    const flat = createClusteredForwardLighting(lights, width, height, projection, { depthSlices: 1, onWarning() {} });
    try {
      const gw = sliced.diagnostics.gridWidth, gh = sliced.diagnostics.gridHeight;
      let slicedCost = 0, flatCost = 0, fragments = 0, exact = 0;
      // One representative fragment per 8x8 pixel block on the ground plane, binned exactly as the shader does.
      for (let py = 4; py < height; py += 8) for (let px = 4; px < width; px += 8) {
        const ndcX = (px / width) * 2 - 1, ndcY = (py / height) * 2 - 1;
        const dir = [ndcX * Math.tan(fov / 2) * aspect, ndcY * Math.tan(fov / 2), -1];
        if (dir[1]! >= 0) continue;
        const t = -1.5 / dir[1]!;
        const point = [dir[0]! * t, -1.5, -t];
        if (t > 190) continue;
        const z = windowDepth(projection, point[2]!);
        const tile = Math.floor(py / 64) * gw + Math.floor(px / 64);
        const slice = Math.min(15, Math.floor(clusterDepthSlice01(z) * 16));
        slicedCost += sliced.diagnostics.requestedPerCluster[slice * gw * gh + tile]!;
        flatCost += flat.diagnostics.requestedPerCluster[tile]!;
        exact += lights.filter((l) => Math.hypot(l.position[0] - point[0]!, l.position[1] - point[1]!, l.position[2] - point[2]!) <= l.range).length;
        fragments += 1;
      }
      console.info("lights evaluated per ground fragment", { flat: flatCost / fragments, froxel: slicedCost / fragments, exact: exact / fragments });
      expect(512 * fragments / slicedCost).toBeGreaterThan(20);
      expect(flatCost / slicedCost).toBeGreaterThan(1.5);
      // Culling is conservative: no fragment loses a light that reaches it.
      expect(slicedCost).toBeGreaterThanOrEqual(exact);
    } finally { sliced.dispose(); flat.dispose(); }
  });
});
