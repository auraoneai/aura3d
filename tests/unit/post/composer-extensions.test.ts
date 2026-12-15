import { compilePostDag, replayPostChainEdit } from "../../../packages/engine/src/agent-api/post/postDag";
import { createPostChain, createPostChainHandle } from "../../../packages/engine/src/agent-api/post/postChain";
import { postEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.post";

import { describe, expect, it, vi } from "vitest";
import { postPassLibrary as pass } from "../../../packages/engine/src/agent-api/nodes/effects.passes";
import { drawScenePass, type ScenePassOptions } from "../../../packages/engine/src/agent-api/post/scenePass";
import { lowerPostPassMask } from "../../../packages/engine/src/agent-api/post/postChain";
import { postDestination } from "../../../packages/rendering/src/post/PostDestination";
import { translatePostFragmentToWgsl as translate, packPostWgslUniforms } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { setCustomPassGlUniform } from "../../../packages/rendering/src/post/CustomPassTextures";
import type { PostPassDescriptor } from "../../../packages/rendering/src/contracts/post";

describe("composer draws", () => {
  it("checks shader entry points, declared input space and authored uniform sizes", () => {
    const glsl = "uniform mat3 m; void main(){outColor=vec4(m * vec3(v_uv, 1.0), 1.0);}";
    expect(pass.fullscreen({ glsl, inputSpace: "display" }).insertAt).toBe("after-tonemap");
    expect(() => pass.fullscreen({ glsl, inputSpace: "display", insertAt: "before-tonemap" })).toThrow(/inputSpace/);
    expect(() => pass.fullscreen({ glsl, wgsl: "@vertex fn vs_post(){}" })).toThrow(/fragment/);
    expect(() => pass.fullscreen({ glsl, uniforms: { m: [1,2,3] } })).toThrow(/uniform/);
    expect(() => pass.fullscreen({ glsl, vertex: { glsl: "void main(){}", wgsl: "@vertex fn wrong(){}" } })).toThrow(/vs_post/);
    expect(pass.fullscreen({ glsl, vertex: { glsl: "void main(){}", wgsl: "@vertex fn vs_post(){}" } }).vertex?.wgsl).toContain("vs_post");
  });

  it("packs column-major matrices and array elements in separate slots", () => {
    const program = translate(`uniform mat3 uv; uniform float weights[2]; uniform vec2 offset;
      void main(){ vec3 p = uv * vec3(v_uv, 1.0); outColor = texture(u_color, p.xy + offset) * weights[1]; }`);
    expect(program.wgsl).toContain("mat3x3<f32>");
    expect(program.wgsl).toContain("array<f32, 2>");
    expect(Array.from(packPostWgslUniforms(program, { uv: [1,2,3,4,5,6,7,8,9], weights: [10,11], offset: [12,13] },
      { texelSize: [1,1], timeSeconds: 0, flipMask: 0 }).slice(8))).toEqual([1,2,3,0,4,5,6,0,7,8,9,0,10,0,0,0,11,0,0,0,12,13,0,0]);
    expect(() => packPostWgslUniforms(program, { weights: [2] }, { texelSize: [1,1], timeSeconds: 0, flipMask: 0 })).toThrow(/weights:2/);
  });

  it("submits the entire GL matrix and array", () => {
    const gl = { FLOAT_MAT3: 1, FLOAT: 2, getUniformLocation: () => ({}), getProgramParameter: () => 2,
      getActiveUniform: (_: unknown, i: number) => i ? { type: 1, name: "uv" } : { type: 2, name: "weights[0]" },
      uniformMatrix3fv: vi.fn(), uniform1fv: vi.fn() };
    const program = {};
    setCustomPassGlUniform(gl as never, program, "uv", [1,2,3,4,5,6,7,8,9]);
    setCustomPassGlUniform(gl as never, program, "weights", [1,2]);
    expect(gl.uniformMatrix3fv.mock.calls[0]![2]).toHaveLength(9);
    expect(gl.uniform1fv.mock.calls[0]![1]).toHaveLength(2);
  });

  it("uses a native cube sampler and ignores translation", () => {
    const cube = pass.texture({ cube: { kind: "aura-texture-ref" } as never, sourceColorSpace: "srgb",
      cameraOrientation: [1,0,0,0,0,1,0,0,0,0,1,0,51,63,77,1] });
    expect(cube.uniforms?.u_orientation).toEqual([1,0,0,0,1,0,0,0,1]);
    const result = translate(cube.fragment.glsl);
    expect(result.wgsl).toContain("texture_cube<f32>");
    expect(result.wgsl).toContain("textureSampleLevel(u_image, a3d_sampler, dir");
  });

  it("binds a caller-owned external target and refuses stale size and format", () => {
    const target = { width: 8, height: 4, colorTexture: { format: "rgba8" }, dispose: vi.fn() };
    const saved = pass.save({ target: (() => target) as never, lifetime: "external" });
    const descriptor = { ...saved, space: "display" } as unknown as PostPassDescriptor;
    expect(postDestination(descriptor, target)).toBe(target);
    expect(() => postDestination(descriptor, { width: 9, height: 4 })).toThrow(/resize/);
    expect(() => postDestination({ ...descriptor, space: "linear-hdr" }, target)).toThrow(/format/);
    expect(() => postDestination({ ...descriptor, loadOp: "discard" as never }, target)).toThrow(/loadOp/);
    expect(() => postDestination({ ...descriptor, storeOp: "discard" as never }, target)).toThrow(/storeOp/);
    expect(() => pass.fullscreen({ glsl: "void main(){outColor=vec4(1.0);}", loadOp: "load" })).toThrow(/destination/);
    expect(target.dispose).not.toHaveBeenCalled();
  });

  it("contains a scene override failure and masks both MRT outputs", () => {
    const item = { material: { id: 1 } };
    const render = vi.fn(() => { throw new Error("injected"); });
    const scene = { renderer: { render }, viewKey: "view", scene: { renderItems: [item] }, camera: {},
      destination: { colorTexture: {} }, override: { id: 2 } } as unknown as ScenePassOptions;
    expect(() => drawScenePass(scene)).toThrow("injected");
    expect(item.material.id).toBe(1);
    expect(render).toHaveBeenCalledTimes(1);
    const [mask, masked] = pass.geometryMask({ ...scene, reference: 17, passes: [
      { ...pass.copy(), fragment: { glsl: "layout(location=1) out vec4 aux; void main(){outColor=vec4(1.0);aux=vec4(0.0);}" }, outputs: ["aux"] }
    ] });
    expect(mask!.maskCost?.sceneDraws).toBe(1);
    const lowered = lowerPostPassMask(masked!);
    expect(lowered.fragment.glsl).toContain("aux = mix(");
    expect(translate(lowered.fragment.glsl).outputs).toEqual(["aux"]);
    expect(pass.copy().mask).toBeUndefined();
  });
});

describe("composer graph", () => {
  const resources = {
    passes: { copy: pass.copy(), sepia: pass.sepia(), split: pass.copy({ name: "split" }),
      join: postEffectBuilders.shaderPass({ glsl: "uniform sampler2D right; uniform sampler2D prev; void main(){outColor=texture(u_color,v_uv)+texture(right,v_uv)+texture(prev,v_uv);}" }) },
    history: { joined: { colorTexture: {} } as never }
  };
  it("uses stable same-frame edges and delays history writes until after all readers", () => {
    const graph = structuredClone({ output: "joined", nodes: [
      { id: "joined", pass: "join", source: "left", reads: { right: "right" }, previous: { prev: "joined" } },
      { id: "left", pass: "sepia", source: "input" }, { id: "right", pass: "copy", source: "input" },
      { id: "input", pass: "copy" }
    ] });
    const chain = compilePostDag(graph, resources);
    expect(chain.passes.map(p => p.name)).toEqual(["input", "left", "right", "joined", "history-joined", "graph-output"]);
    expect(chain.passes[3]!.previous?.prev).toBe(resources.history.joined);
    expect(chain.passes[4]!.destination).toBe(resources.history.joined);
    expect(() => compilePostDag({ ...graph, nodes: [{ id: "joined", pass: "join", source: "joined" }] }, resources)).toThrow(/CYCLE/);
  });
  it("replays serialized edits against receiver-local resources and unregisters every pass", () => {
    const live = new Set<string>();
    const handle = createPostChainHandle(createPostChain({ passes: [pass.copy()] }), p => {
      live.add(p.name);
      return () => { live.delete(p.name); };
    });
    for (const edit of JSON.parse(JSON.stringify([
      { op: "insert", pass: "sepia" }, { op: "move", name: "sepia", position: { before: "copy" } },
      { op: "enable", name: "copy", enabled: false }, { op: "insert", pass: "split" }, { op: "remove", name: "split" }
    ]))) replayPostChainEdit(handle, edit, resources);
    expect(handle.passes()).toEqual(["sepia", "copy"]);
    expect(handle.isEnabled("copy")).toBe(false);
    expect(live.size).toBe(2);
    replayPostChainEdit(handle, { op: "dispose" });
    expect(live.size).toBe(0);
  });
});
