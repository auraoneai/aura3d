import { describe, expect, it, vi } from "vitest";
import { createAuraApp, group, physics, scene, world, type AuraSceneNode, type AuraSceneSnapshot } from "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd15";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { normalizeSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/normalizeSceneSnapshot";
import { checkedRendererOptions } from "../../../packages/engine/src/agent-api/app/checkedRendererOptions";
import { shadowsRayTraced, shadowsVsm, shadowsAtlas } from "../../../packages/engine/src/agent-api/packs/virtualShadows";

const names = (nodes: readonly AuraSceneNode[]) => nodes.map((node) => `${node.kind}:${(node as { name?: string }).name}`);

describe("descriptor nodes draw through their lowering", () => {
  it("toJSON() is the descriptor and every way into a scene mounts the drawn node", () => {
    const tree = world.tree({ id: "oak", seed: 3, position: [1, 0, 0] });
    expect(tree.toJSON().kind).toBe("procedural-tree");
    expect(names(scene().add(tree).toJSON().nodes)).toEqual(["group:oak"]);
    expect(names(scene().add(tree.toJSON() as never).toJSON().nodes)).toEqual(["group:oak"]);
    expect(names(group("grove", [tree] as never).toJSON().children)).toEqual(["group:oak"]);
    const raw = { nodes: [{ kind: "group", name: "grove", children: [tree.toJSON()] }] } as unknown as AuraSceneSnapshot;
    const [grove] = normalizeSceneSnapshot(raw).nodes as [Extract<AuraSceneNode, { kind: "group" }>];
    expect(names(grove.children)).toEqual(["group:oak"]);
  });

  it("a snapshot without descriptors is returned as it is", () => {
    const raw = scene().add(group("holder", [])).toJSON();
    expect(normalizeSceneSnapshot(raw)).toBe(raw);
  });

  it("builder calls and spread copies on a fluid descriptor reach the drawn points node", () => {
    const water = physics.particleFluids({ maxParticles: 32, position: [1, 2, 3] });
    const moved = water.position(4, 5, 6).toJSON();
    expect(moved).toMatchObject({ kind: "effect", effect: "particles", particleCount: 32, position: [4, 5, 6] });
    expect(toSceneNode(moved)).toMatchObject({ kind: "points", name: "pbf-fluid-liquid", position: [4, 5, 6], stream: { capacity: 32 } });
    expect(toSceneNode({ ...moved, name: "pool" })).toMatchObject({ kind: "points", name: "pool", position: [4, 5, 6] });
  });

  it("app.nodes.add mounts the drawn node of a descriptor builder", async () => {
    const app = createAuraApp(null as never, { scene: scene(), autoStart: false });
    try {
      const handle = app.nodes.add!(physics.mpm({ particles: 16, cpuParticleCap: 16 }).runtime({ id: "snow" }));
      expect(handle.id).toBe("snow");
      expect(handle.kind).toBe("points");
    } finally {
      app.dispose();
    }
  });
});

describe("6.4.2 members of the shadow builders", () => {
  it("reading postPass of a switched-on builder says once to add the builder itself; a switched-off one is silent", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      void shadowsVsm({ enabled: false }).postPass;
      expect(warn).not.toHaveBeenCalled();
      const vsm = shadowsVsm();
      void vsm.postPass; void vsm.postPass;
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]![0]).toContain("SHADOW_VSM_POST_PASS_INERT");
      expect(warn.mock.calls[0]![0]).toContain("app.nodes.add(shadows.vsm(...))");
    } finally { warn.mockRestore(); }
  });

  it("keep uniformPack, shaders and a disabled frame-copy postPass", () => {
    const vsm = shadowsVsm({ levels: 4, intensity: 0.5 });
    expect(vsm.uniformPack.uniforms.u_vsmClipParams).toEqual([vsm.config.levels, vsm.config.pagesPerAxis, vsm.config.level0ExtentMeters, vsm.config.levelScaleFactor]);
    expect(vsm.uniformPack.buffer).toHaveLength(16);
    expect(vsm.postPass).toMatchObject({ name: "vsm-shadows:desktop", insertAt: "before-tonemap", enabled: false });
    expect(vsm.postPass.fragment.glsl).toBe(vsm.shaders.postPassGlsl);
    expect(vsm.shaders.markAllocWgsl).toContain("@compute");

    const traced = shadowsRayTraced({ order: "after-tonemap" });
    expect(traced.postPass).toMatchObject({ name: "rt-shadows:edge-sparse", enabled: false });
    expect(traced.uniformPack.uniforms.u_rtRayParams).toHaveLength(4);
    expect(traced.shaders.traceWgsl.length).toBeGreaterThan(0);

    const atlas = shadowsAtlas({ softPcfRadius: 2, maxLocalLights: 16 });
    expect(atlas.uniformPack.uniforms.u_atlasParams).toEqual([1 / atlas.config.atlasSize, 2]);
    expect(atlas.shaders.failOpenGlsl).toContain("sampleAtlasSlotFailOpen");
    expect(atlas.shaders.failOpenWgsl).toContain("sampleAtlasSlotFailOpen");
  });
});

describe("renderer options that were untyped before 6.5.0", () => {
  const app = (renderer: Record<string, unknown>, strict?: boolean) => ({ scene: scene(), renderer, ...(strict === undefined ? {} : { strict }) });

  it("drops values the option cannot use, once each, and keeps usable ones", () => {
    const { options, notes } = checkedRendererOptions(app({ msaa: 8, resolution: "high", compile: { timeoutMs: 5 }, quality: "high" }));
    expect(options.renderer).toEqual({ compile: { timeoutMs: 5 }, quality: "high" });
    expect(notes).toHaveLength(2);
    expect(notes.join("\n")).toMatch(/OPTION_IGNORED createAuraApp: renderer\.resolution[\s\S]*OPTION_IGNORED createAuraApp: renderer\.msaa/);
    const valid = app({ msaa: 4, resolution: { pixelRatio: 2 } });
    expect(checkedRendererOptions(valid)).toEqual({ options: valid, notes: [] });
  });

  it("leaves malformed values to the resolvers under strict", () => {
    const strict = app({ msaa: 8 }, true);
    expect(checkedRendererOptions(strict).options).toBe(strict);
  });
});
