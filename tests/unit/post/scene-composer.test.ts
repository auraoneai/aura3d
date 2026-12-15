import { describe, expect, it, vi } from "vitest";
import type { RenderTarget, Renderer, RendererInput } from "@aura3d/rendering";
import { compilePostDag } from "../../../packages/engine/src/agent-api/post/postDag";
import { drawScenePass, geometryMask, scenePass, type ScenePassOptions } from "../../../packages/engine/src/agent-api/post/scenePass";
import { createSceneOutputs, type SceneOutputOptions } from "../../../packages/engine/src/agent-api/post/sceneOutputs";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";

function fixture() {
  const released = vi.fn();
  const createRenderTarget = vi.fn(({ width, height, colorAttachments }: {
    width: number; height: number; colorAttachments: { format: string }[]
  }) => {
    const colorTextures = colorAttachments.map(({ format }) => ({ format }));
    return { width, height, colorTexture: colorTextures[0], colorTextures, dispose: released };
  });
  const device = { createRenderTarget, captureState: () => new Map() };
  const render = vi.fn((_input: RendererInput) => {});
  const destination = { width: 8, height: 4, colorTexture: {} } as RenderTarget;
  const renderer = { device, render } as unknown as Renderer;
  const scene = { viewKey: "aux", renderer, camera: {}, scene: { renderItems: [] }, destination } as unknown as ScenePassOptions;
  const outputs: SceneOutputOptions = { channels: ["normal", "id", "velocity"], maxAttachments: 2,
    material: () => ({} as never), onCost: vi.fn() };
  return { scene, outputs, destination, renderer, createRenderTarget, released, render };
}

describe("scene composition", () => {
  it("orders named attachments before their consumers, target sinks and previous-frame copies", () => {
    const { scene, outputs, render } = fixture();
    const data = { scenes: { main: { ...scene, outputs } }, targets: { preview: {} as RenderTarget },
      passes: { copy: { name: "copy", insertAt: "after-tonemap" as const, fragment: { glsl: "void main() {}" } } },
      history: { "scene.velocity": {} as RenderTarget } };
    const graph = { output: "effect", nodes: [
      { kind: "target", target: "preview", id: "out", source: "effect" },
      { kind: "builtin", id: "effect", pass: "copy", source: "scene.id", previous: { prev: "scene.velocity" } },
      { kind: "scene", scene: "main", id: "scene" }
    ] } as const;
    const chain = compilePostDag(structuredClone(graph), data);
    expect(chain.passes.map(p => p.name)).toEqual(["scene", "effect", "out", "history-scene.velocity", "graph-output"]);
    expect(chain.passes[2]!.destination).toBe(data.targets.preview);
    expect(chain.passes[0]!.outputs).toContainEqual({ name: "scene.id", format: "rgba8" });
    expect(translatePostFragmentToWgsl(chain.passes[0]!.fragment.glsl).outputs).toEqual(["a3d_out_normal", "a3d_out_id", "a3d_out_velocity"]);
    expect(() => compilePostDag(graph, { ...data, targets: { preview: data.history["scene.velocity"] } })).toThrow(/ALIAS/);
    expect(() => compilePostDag({ ...graph, nodes: [...graph.nodes, { id: "scene.id", pass: "copy" }] }, data)).toThrow(/ALIAS/);
    expect(() => compilePostDag({ ...graph, nodes: [...graph.nodes, { id: "loop", pass: "copy", reads: { r: "loop" } }] }, data)).toThrow(/CYCLE/);
    expect(render).not.toHaveBeenCalled();
  });

  it("splits geometry draws, reuses targets, retires a resized set and releases all leases after failure", () => {
    const { scene, outputs, destination, renderer, createRenderTarget, released, render } = fixture();
    const session = createSceneOutputs(renderer, outputs);
    const first = session.draw(scene, destination, drawScenePass);
    expect(first.a3d_scene_id?.format).toBe("rgba8");
    expect(first.a3d_scene_velocity?.format).toBe("rgba16f");
    expect(outputs.onCost).toHaveBeenCalledWith({ sceneDraws: 3, auxiliaryDraws: 2, bytesPerPixel: 20 });
    expect(render).toHaveBeenCalledTimes(2);
    expect(session.draw(scene, destination, drawScenePass).a3d_scene_normal).toBe(first.a3d_scene_normal);
    expect(createRenderTarget).toHaveBeenCalledTimes(2);
    const resized = { ...destination, width: 4 };
    expect(session.draw(scene, resized, drawScenePass).a3d_scene_normal).not.toBe(first.a3d_scene_normal);
    expect(released).toHaveBeenCalledTimes(2);
    render.mockImplementationOnce(() => { throw new Error("interrupted"); });
    expect(() => session.draw(scene, resized, drawScenePass)).toThrow("interrupted");
    session.dispose();
    expect(released).toHaveBeenCalledTimes(4);
    expect(() => scenePass({ ...scene, outputs: { ...outputs, channels: ["id", "id"] } })).toThrow(/CHANNELS/);
  });

  it("restores the target, viewport origin and depth convention after an override throws", () => {
    const { scene, renderer, render } = fixture();
    const previous = {};
    const depth = {};
    const device = Object.assign(renderer.device, { getRenderTarget: vi.fn().mockReturnValueOnce(previous).mockReturnValue(null),
      getDepthConvention: vi.fn().mockReturnValueOnce(depth).mockReturnValue({}), setDepthConvention: vi.fn(),
      captureState: () => new Map([["viewport", "2,3,8,6"]]), setViewport: vi.fn(), setRenderTarget: vi.fn() });
    render.mockImplementation(() => { throw new Error("injected"); });
    expect(() => drawScenePass({ ...scene, override: {} as never })).toThrow("injected");
    expect(device.setRenderTarget).toHaveBeenCalledWith(previous);
    expect(device.setViewport).toHaveBeenCalledWith(2, 3, 8, 6);
    expect(device.setDepthConvention).toHaveBeenCalledWith(depth);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("uses one collection for a stencil write and equal-test resolve, then clears the reference", () => {
    const { scene, render } = fixture();
    const collectRenderItems = vi.fn(() => []);
    const stencilWriter = { renderState: { colorWrite: [false, false, false, false], stencil: { reference: 42, depthPass: "replace" } } };
    const override = { renderState: { colorWrite: [true, true, true, true], stencil: { reference: 42, compare: "equal", depthPass: "zero" } } };
    const [mask] = geometryMask({ ...scene, scene: { collectRenderItems }, reference: 42, passes: [],
      stencilWriter: stencilWriter as never, override: override as never });
    expect(mask!.maskCost?.method).toBe("stencil");
    drawScenePass(mask!.sceneDraw!);
    expect(collectRenderItems).toHaveBeenCalledTimes(1);
    expect(render.mock.calls.map(([input]) => input.loadOps?.stencil)).toEqual(["clear", "load"]);
    expect(() => geometryMask({ ...scene, reference: 2, passes: [], stencilWriter: stencilWriter as never, override: override as never })).toThrow(/STENCIL_STATE/);
  });
});
