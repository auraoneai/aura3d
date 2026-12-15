import { describe, expect, it } from "vitest";
import { postPassLibrary as pass, postChainBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.passes";
import { createPostChain } from "../../../packages/engine/src/agent-api/post/postChain";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { recordBloomSelection, postBloomSelection } from "../../../packages/rendering/src/renderer/BloomSelection";
import { bindGodRayShadow } from "../../../packages/rendering/src/renderer/GodRayShadow";
import { resolveWebGPUGodRays, shadowShaftFragment, shadowShaftUniforms } from "../../../packages/rendering/src/webgpu/WebGPUDepthEffects";
import { visualEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.visual";

const texture = { kind: "aura-texture-ref" } as never;
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
describe("bloom resources and optical effects", () => {
  it.each([1, 2, 3])("exposes the bright and blurred buffers of %i levels", levels => {
    const resources = pass.bloomResources("lamp");
    const group = pass.bloom({ name: "lamp", levels, intensity: 2, threshold: 1.3, radius: 7, tint: [1, 0, 0] });
    expect(group).toHaveLength(2 + 2 * levels);
    expect(group[0]).toMatchObject({ saveAs: resources.bright, uniforms: { u_threshold: 1.3 } });
    expect(group[1]!.uniforms).toMatchObject({ u_radius: 7 });
    expect(group.at(-1)!.uniforms).toMatchObject({ u_tint: [1, 0, 0], u_intensity: 2 });
    const dirt = pass.lensDirt({ texture, light: resources.level(levels - 1) });
    const ghosts = pass.lensFlare({ light: resources.bright, count: 3, tint: [1,0,0], spacing: 0.2, threshold: 1 });
    expect(ghosts.fragment.glsl.match(/ghost\(vec2\(0.5\)/g)).toHaveLength(3);
    expect(ghosts.uniforms).toMatchObject({ u_tint: [1,0,0], u_spacing: 0.2, u_threshold: 1 });
    expect(createPostChain({ name: "hdr", insertAt: "before-tonemap", passes: [group, dirt, ghosts] })).toBeTruthy();
    for (const effect of [dirt, ghosts]) {
      const shader = translatePostFragmentToWgsl(effect.fragment.glsl);
      expect(shader.textures.map(t => t.name)).toContain("u_light");
    }
  });

  it("exposes the bright extraction as a directly addressable DAG output", () => {
    const bloom = postChainBuilders.bloomGraph({ name: "lamp", levels: 2 });
    const chain = postChainBuilders.graph({ name: "test", nodes: bloom.nodes, output: bloom.bright, insertAt: "before-tonemap" }, bloom);
    expect(chain.passes.at(-1)).toMatchObject({ source: "lamp.bright" });
    expect(bloom.nodes).toHaveLength(6);
    expect(bloom.nodes.at(-1)).toMatchObject({ id: "lamp", reads: { u_bloom0: bloom.level(0), u_bloom1: bloom.level(1) } });
  });

  it("binds live texture inputs and rejects invalid levels and ghost counts", () => {
    expect(pass.lensDirt({ texture, light: texture }).textures).toEqual({ u_dirt: texture, u_light: texture });
    expect(pass.lensDirt({ texture, light: 2 }).reads).toEqual({ u_light: "bloom.level2" });
    expect(() => pass.lensDirt({ texture, light: 3 })).toThrow(/level/);
    expect(() => pass.lensFlare({ count: 1.5 })).toThrow(/integer/);
  });

  it("keeps authored weights distinct from actual fallback and scopes them by canvas", () => {
    const canvas = {};
    const items = [{ label: "red", material: { name: "lamp" }, bloomWeight: 3 }, { label: "patch", bloomWeight: 0 }] as never;
    recordBloomSelection(canvas, items, "batching");
    expect(postBloomSelection(canvas)).toMatchObject([{ requested: 2, effective: 1, material: "lamp" }, { requested: 0, effective: 1, fallback: "batching" }]);
    expect(postBloomSelection({})).toEqual([]);
    recordBloomSelection(canvas, items);
    expect(postBloomSelection(canvas).map(i => i.effective)).toEqual([2, 0]);
    recordBloomSelection(canvas);
    expect(postBloomSelection(canvas)).toEqual([]);
  });
});

describe("shadow-integrated shafts", () => {
  it("binds only the current sun and clears a stale shadow if it disappears", () => {
    expect(() => visualEffectBuilders.godRays({ mode: "shadow-integrated", source: [1,2,3] })).toThrow(/sun/);
    const post = { pipeline: { godRays: { shadowLight: "sun" } } };
    const map = { texture: { texture: { dimension: "2d" } }, lightMatrix: identity, bias: 0.003, strength: 0.8 };
    const skipped: string[] = [];
    const bound = bindGodRayShadow(post, map as never, [0,-1,0], reason => skipped.push(reason));
    const pipeline = bound.pipeline as typeof post.pipeline;
    const vp = [...identity];
    vp[12] = -2;
    const request = resolveWebGPUGodRays({ ...pipeline.godRays, samples: 48, medium: 0.3 }, {
      projection: "orthographic", near: 1, far: 20, position: [2,0,0], projectionMatrix: identity, viewProjectionMatrix: vp });
    const uniforms = shadowShaftUniforms(request);
    expect(uniforms[32]).toEqual(2);
    expect(uniforms.slice(36, 40)).toEqual(new Float32Array([0.003, 0.8, 0.3, 48]));
    const missing = bindGodRayShadow(bound, undefined, [0,-1,0], reason => skipped.push(reason));
    expect(missing.pipeline).toMatchObject({ godRays: { shadow: undefined } });
    expect(skipped).toEqual(["POST_GOD_RAYS_SHADOW_UNAVAILABLE:sun"]);
    for (const ms of [false, true]) {
      expect(shadowShaftFragment(ms, false)).toContain("visibility -= u.settings.y");
      expect(shadowShaftFragment(ms, true)).toContain("abs(tap.a - log2(1.0 + z))");
    }
  });
});
