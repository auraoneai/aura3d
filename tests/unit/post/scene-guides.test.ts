import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createSceneOutputs } from "../../../packages/engine/src/agent-api/post/sceneOutputs";
import { scenePass, type ScenePassOptions } from "../../../packages/engine/src/agent-api/post/scenePass";
import type { RenderDeviceDiagnostics, Renderer, RenderItem, RenderTarget } from "@aura3d/rendering";

const channels = ["id", "normal", "velocity", "material"] as const;
const transform = (x: number) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,0,0,1];

function fixtures() {
  const device = {
    kind: "webgpu", getDiagnostics: () => ({ deviceCapabilities: { limits: { maxColorAttachments: 2 } } }),
    createRenderTarget: (data: { colorAttachments: { format: string }[] }) =>
      ({ ...data, colorTextures: data.colorAttachments, colorTexture: data.colorAttachments[0], dispose: vi.fn() })
  };
  const renderer = { device } as unknown as Renderer;
  const destination = { width: 100, height: 80, colorTexture: {} } as RenderTarget;
  const material = {} as NonNullable<RenderItem["material"]>;
  const scene = (x: number): ScenePassOptions => ({
    viewKey: "main", renderer, destination, camera: {},
    scene: { renderItems: [{ temporalObjectKey: "mesh", material, geometry: {} as never,
      instanceTransforms: [...transform(x), ...transform(0)], instanceColors: [1,0,0,1, 0,1,0,1] }] }
  });
  return { renderer, destination, scene, material };
}

describe("scene guide planes", () => {
  it("separates instance IDs and previous transforms and never reuses invalidated motion", () => {
    const { renderer, destination, scene, material } = fixtures();
    const outputs = { channels, objectId: (_: RenderItem, i: number) => 0xfedcba98 + i, onCost: vi.fn() };
    expect(scenePass({ ...scene(0), outputs }).outputs?.length).toBe(4);
    const session = createSceneOutputs(renderer, outputs);
    const items: RenderItem[][] = [];
    const draw = (pass: ScenePassOptions) => {
      items.push(Array.from(pass.scene.renderItems!));
      return pass.destination as RenderTarget;
    };
    session.draw(scene(0), destination, draw);
    expect(session.planes().map(p => p.target.colorTexture.format)).toEqual(["rgba8", "rgba16f", "rgba16f", "rgba16f"]);
    expect(outputs.onCost).toHaveBeenCalledWith({ sceneDraws: 5, auxiliaryDraws: 4, auxiliaryItemDraws: 8, bytesPerPixel: 28 });
    expect(items.map(draws => draws[0]!.sceneGuide!.channel)).toEqual(channels);
    expect(items[0]!.map(item => Array.from(item.sceneGuide!.bytes, n => Math.round(n * 255))))
      .toEqual([[152,186,220,254],[153,186,220,254]]);
    expect(items[1]![1]!.material).toBe(material);
    expect(items[1]![1]!.instanceColors).toEqual([0,1,0,1]);
    session.draw(scene(0.1), destination, draw);
    const [moving, fixed] = items[6]!;
    expect(-moving!.sceneGuide!.previousClip[12]! * moving!.sceneGuide!.halfSize[0]!).toBeCloseTo(5);
    expect(fixed!.sceneGuide!.previousClip[12]).toBe(0);
    expect(() => session.draw(scene(0.2), destination, () => { throw new Error("lost"); })).toThrow("lost");
    expect(session.planes()).toHaveLength(0);
    session.draw(scene(0.3), destination, draw);
    expect(items[10]![0]!.sceneGuide!.previousClip[12]).toBe(0);
  });

  it("withholds pending surfaces while reporting the actual submitted draws", () => {
    const { renderer, destination, scene } = fixtures();
    const cost = vi.fn();
    const session = createSceneOutputs(renderer, { channels, onCost: cost });
    let calls = 0;
    const result = session.draw(scene(0), destination, (_, report) => {
      calls++;
      report?.({ drawCalls: calls, pendingProgramDraws: { count: calls === 3 ? 1 : 0, draws: [] } } as unknown as RenderDeviceDiagnostics);
      return destination;
    });
    expect(result).toEqual({});
    expect(session.planes()).toHaveLength(0);
    expect(cost).toHaveBeenCalledWith(expect.objectContaining({ submittedAuxiliaryDraws: 10 }));
  });

  it("limits custom writers to the device budget and rejects duplicate IDs", () => {
    const { renderer, destination, scene, material } = fixtures();
    const writer = vi.fn(() => material);
    const session = createSceneOutputs(renderer, { channels, material: writer });
    session.draw(scene(0), destination, () => destination);
    expect(writer).toHaveBeenCalledTimes(2);
    expect(session.planes().map(plane => plane.index)).toEqual([0, 1, 0, 1]);
    const bad = createSceneOutputs(renderer, { channels, objectId: () => 1 });
    expect(() => bad.draw(scene(0), destination, () => destination)).toThrow("POST_SCENE_DUPLICATE_ID");
  });

  it.each(channels)("generates masked, mapped %s outputs after alpha rejection", channel => {
    const fragment = (target: "wgsl" | "glsl300es") => generateProgramImpl(normalizeProgramFeatures({
      target, lighting: "lit", alphaMode: "mask",
      maps: { metallicRoughness: { uvSet: 0, transform: false }, normal: { uvSet: 0, transform: false } },
      features: { "a3d.sceneGuide": channel }
    }), { flags: { values: {}, on: () => true } }).fragment;
    const gl = fragment("glsl300es"), gpu = fragment("wgsl");
    const output = { id: ["u_sceneId", "material.sceneGuide"], normal: ["mat3(u_view) * N", "ssrNormal, ssrDepth"],
      velocity: ["u_sceneHalfSize", "velocity, 0.0"], material: ["material.specularColorBlended", "ssrF0, roughness"] }[channel];
    expect(gl).toContain("discard");
    expect(gpu).toContain("discard");
    expect(gl.lastIndexOf(output[0]!)).toBeGreaterThan(gl.lastIndexOf("discard"));
    expect(gpu.lastIndexOf(output[1]!)).toBeGreaterThan(gpu.lastIndexOf("discard"));
    if (spawnSync("glslangValidator", ["--version"]).status === 0) {
      execFileSync("glslangValidator", ["--stdin", "-S", "frag"], { input: gl });
    }
  });
});
