import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildRetainedDrawList,
  composeTrsMatrixInto,
  createRetainedSceneCache,
  createSkinningScratchPool,
  lookAtMat4Into,
  syncDynamicTransforms,
  type DynamicTransformReader,
  type DynamicTransformSample,
  type RetainedDrawItem,
  type RetainedDrawItemDescriptor
} from "../../../packages/engine/src/agent-api/compiler/retainedScene";
import { createModelMatrixV2 } from "../../../packages/engine/src/agent-api/compiler/sceneGraph";
import { groups } from "../../../packages/engine/src/agent-api/nodes/groups";
import { lookAtMat4 } from "../../../packages/scene/src/MathTypes";
import { ForwardPass, Renderer, WebGL2StateCache, type RenderItem } from "../../../packages/rendering/src";
import { makeFakeGl, mountFakeCube, mountFakeScene } from "../../support/fakeWebGl2";

function makeStubRenderItem(options: {
  label: string;
  transparent?: boolean;
  renderOrder?: number;
  material?: object;
  geometry?: object;
} = { label: "item" }): RenderItem {
  const mat = options.material ?? { renderState: { blend: options.transparent === true } };
  const geom = options.geometry ?? { id: options.label };
  return {
    label: options.label,
    geometry: geom as RenderItem["geometry"],
    material: mat as RenderItem["material"],
    modelMatrix: new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1
    ]),
    renderOrder: options.renderOrder ?? 0
  };
}

describe("retainedScene epoch caching, draw list & skinning scratch pool", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("caches flattened nodes and label metadata keyed by topologyEpoch", () => {
    const cache = createRetainedSceneCache();
    type FakeNode = { kind: "label" | "primitive" | "group"; label?: string; text3D?: { backend: string }; children?: FakeNode[] };

    const tree: FakeNode[] = [
      { kind: "label", label: "hud" },
      { kind: "group", children: [{ kind: "label", label: "world" }, { kind: "primitive", text3D: { backend: "sdf" } }] }
    ];

    let flattenCalls = 0;
    const flatten = (nodes: readonly FakeNode[]): readonly FakeNode[] => {
      flattenCalls += 1;
      const out: FakeNode[] = [];
      for (const n of nodes) {
        if (n.kind === "group" && n.children) out.push(...n.children);
        else out.push(n);
      }
      return out;
    };

    const flat1 = cache.getFlattenedNodes(tree, flatten);
    expect(flattenCalls).toBe(1);
    expect(flat1).toHaveLength(3);

    // Transform, material, light, and camera bumps do not invalidate topology flatten cache.
    cache.bumpTransform();
    cache.bumpMaterial();
    cache.bumpLight();
    cache.bumpCamera();

    const flat2 = cache.getFlattenedNodes(tree, flatten);
    expect(flat2).toBe(flat1);
    expect(flattenCalls).toBe(1);
    expect(cache.stats.flattenHits).toBe(1);

    // Label metadata uses the cached flatten result and stays cached across steady frames.
    const meta1 = cache.getLabelMetadata(
      tree,
      flatten,
      (n) => n.kind === "label",
      (n) => n.kind === "label" && n.label === "hud",
      (n) => n.kind === "primitive" && n.text3D?.backend === "sdf"
    );
    expect(meta1.labelNodes).toHaveLength(2);
    expect(meta1.accessibleDom).toHaveLength(1);
    expect(meta1.sdfTexts).toHaveLength(1);
    expect(flattenCalls).toBe(1);

    const meta2 = cache.getLabelMetadata(
      tree,
      flatten,
      (n) => n.kind === "label",
      (n) => n.kind === "label" && n.label === "hud",
      (n) => n.kind === "primitive" && n.text3D?.backend === "sdf"
    );
    expect(meta2).toBe(meta1);
    expect(cache.stats.labelHits).toBe(1);

    // Topology bump invalidates both flatten and label caches.
    cache.bumpTopology();
    const meta3 = cache.getLabelMetadata(
      tree,
      flatten,
      (n) => n.kind === "label",
      (n) => n.kind === "label" && n.label === "hud",
      (n) => n.kind === "primitive" && n.text3D?.backend === "sdf"
    );
    expect(meta3).not.toBe(meta1);
    expect(flattenCalls).toBe(2);
  });

  it("sorts draw items by transparency, renderOrder, programId, materialId, geometryKey and reuses worldMatrix buffers", () => {
    const cache = createRetainedSceneCache();
    const sharedMat = { renderState: { blend: false } };
    const otherMat = { renderState: { blend: false } };
    const transMat = { renderState: { blend: true } };
    const geomA = { id: "A" };
    const geomB = { id: "B" };

    const descriptors: RetainedDrawItemDescriptor[] = [
      { nodeId: "glass", renderItem: makeStubRenderItem({ label: "glass", transparent: true, material: transMat, geometry: geomA }), programId: 1, materialId: 1, geometryKey: 1, transparent: true },
      { nodeId: "b2", renderItem: makeStubRenderItem({ label: "b2", material: otherMat, geometry: geomB }), programId: 2, materialId: 2, geometryKey: 2 },
      { nodeId: "a2", renderItem: makeStubRenderItem({ label: "a2", material: sharedMat, geometry: geomB }), programId: 1, materialId: 1, geometryKey: 2 },
      { nodeId: "a1", renderItem: makeStubRenderItem({ label: "a1", material: sharedMat, geometry: geomA }), programId: 1, materialId: 1, geometryKey: 1 },
      { nodeId: "priority", renderItem: makeStubRenderItem({ label: "priority", material: otherMat, geometry: geomA, renderOrder: -1 }), programId: 9, materialId: 9, geometryKey: 9, renderOrder: -1 }
    ];

    const list1 = cache.buildDrawList(descriptors);
    expect(list1.items.map((i) => i.nodeId)).toEqual(["priority", "a1", "a2", "b2", "glass"]);
    expect(list1.renderItems).toHaveLength(5);

    // Every renderItem.modelMatrix aliases the preallocated retained worldMatrix.
    for (const item of list1.items) {
      expect(item.worldMatrix).toBeInstanceOf(Float32Array);
      expect(item.worldMatrix.length).toBe(16);
      expect(item.renderItem.modelMatrix).toBe(item.worldMatrix);
    }

    // Rebuilding the draw list reuses the exact same Float32Array(16) worldMatrix instances for unchanged items.
    const prevMatrices = new Map(list1.items.map((i) => [i.nodeId, i.worldMatrix]));
    cache.bumpMaterial();
    const list2 = cache.buildDrawList(descriptors);
    for (const item of list2.items) {
      expect(item.worldMatrix).toBe(prevMatrices.get(item.nodeId));
    }
  });

  it("matches createModelMatrixV2 exactly and updates transforms + visibility in place with zero matrix reallocations", () => {
    const cache = createRetainedSceneCache();
    const items = Array.from({ length: 20 }, (_, i) => makeStubRenderItem({ label: `coin-${i}` }));
    const drawList = cache.buildDrawList(
      items.map((renderItem, i) => ({
        nodeId: `coin-${i}`,
        handleId: i,
        renderItem,
        visible: true,
        transformVersion: 0
      }))
    );

    const originalMatrices = drawList.items.map((i) => i.worldMatrix);
    const originalRenderItemsRef = drawList.renderItems;

    const states = drawList.items.map((_, i) => ({
      version: 0,
      visible: true,
      position: [i * 0.5 - 5, 0.5, i * 0.25] as [number, number, number],
      rotation: [0.1 * i, 0.2 * i, 0.05 * i] as [number, number, number],
      scale: [1 + i * 0.05, 1, 0.8] as [number, number, number],
      baseScale: [0.8, 0.1, 0.8] as [number, number, number]
    }));

    const scratch: DynamicTransformSample & {
      version: number;
      visible: boolean;
      position: readonly [number, number, number];
      rotation: readonly [number, number, number];
      scale: readonly [number, number, number];
      baseScale: readonly [number, number, number];
    } = {
      version: 0,
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      baseScale: [1, 1, 1]
    };

    const reader: DynamicTransformReader = {
      read(item: RetainedDrawItem) {
        const s = states[item.handleId]!;
        if (s.version === item.transformVersion) return null;
        scratch.version = s.version;
        scratch.visible = s.visible;
        scratch.position = s.position;
        scratch.rotation = s.rotation;
        scratch.scale = s.scale;
        scratch.baseScale = s.baseScale;
        return scratch;
      }
    };

    // Unchanged frame performs zero updates.
    const idle = cache.syncDynamicTransforms(reader);
    expect(idle.status).toBe("unchanged");
    expect(idle.updatedCount).toBe(0);

    // Mutate half the items' transforms and hide two items.
    for (let i = 0; i < 10; i += 1) {
      states[i]!.version += 1;
      states[i]!.rotation[1] += 0.35;
      if (i === 3 || i === 7) states[i]!.visible = false;
    }

    const updated = cache.syncDynamicTransforms(reader);
    expect(updated.status).toBe("updated");
    expect(updated.updatedCount).toBe(10);
    expect(updated.visibilityChanged).toBe(true);

    // Same Float32Array(16) instances and same dense renderItems array updated in place.
    expect(drawList.renderItems).toBe(originalRenderItemsRef);
    expect(drawList.renderItems).toHaveLength(18);
    drawList.items.forEach((item, idx) => {
      expect(item.worldMatrix).toBe(originalMatrices[idx]);
      expect(item.renderItem.modelMatrix).toBe(originalMatrices[idx]);
    });

    // Verify mathematical parity with createModelMatrixV2 on rotated, scaled, translated item.
    const refOut = new Float32Array(16);
    const s = states[5]!;
    createModelMatrixV2(
      {
        kind: "primitive",
        primitive: "cylinder",
        size: [s.baseScale[0], s.baseScale[1], s.baseScale[2]],
        position: s.position,
        rotation: s.rotation,
        scale: s.scale
      },
      { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      false,
      0,
      refOut
    );
    const actual = drawList.byNodeId.get("coin-5")!.worldMatrix;
    for (let k = 0; k < 16; k += 1) {
      expect(actual[k]).toBeCloseTo(refOut[k]!, 5);
    }

    // Also verify zero-rotation fast path in composeTrsMatrixInto.
    const zeroRotOut = new Float32Array(16);
    composeTrsMatrixInto([3, 4, 5], [0, 0, 0], [2, 3, 4], zeroRotOut, [0.5, 1, 0.25]);
    expect(Array.from(zeroRotOut)).toEqual([
      1, 0, 0, 0,
      0, 3, 0, 0,
      0, 0, 1, 0,
      3, 4, 5, 1
    ]);
  });

  it("enforces dirty-bit invalidation across all epochs and zero-alloc camera sync", () => {
    const cache = createRetainedSceneCache();
    cache.buildDrawList([{ nodeId: "a", renderItem: makeStubRenderItem({ label: "a" }) }]);
    expect(cache.isDrawListValid()).toBe(true);

    // Transform and camera epochs keep the draw list valid.
    cache.bumpTransform();
    cache.bumpCamera();
    expect(cache.isDrawListValid()).toBe(true);

    // Topology, material, and light epochs invalidate the draw list.
    cache.bumpMaterial();
    expect(cache.isDrawListValid()).toBe(false);
    cache.buildDrawList([{ nodeId: "a", renderItem: makeStubRenderItem({ label: "a" }) }]);
    expect(cache.isDrawListValid()).toBe(true);

    cache.bumpLight();
    expect(cache.isDrawListValid()).toBe(false);
    cache.buildDrawList([{ nodeId: "a", renderItem: makeStubRenderItem({ label: "a" }) }]);
    expect(cache.isDrawListValid()).toBe(true);

    cache.bumpTopology();
    expect(cache.isDrawListValid()).toBe(false);
    cache.buildDrawList([{ nodeId: "a", renderItem: makeStubRenderItem({ label: "a" }) }]);

    // Reader "invalidate" clears draw list cleanly.
    const inv = cache.syncDynamicTransforms({ read: () => "invalidate" });
    expect(inv.status).toBe("invalidated");
    expect(cache.getDrawList()).toBeNull();

    // Camera matrix sync reuses preallocated buffers and matches lookAtMat4.
    const viewRef = cache.camera.view;
    const projRef = cache.camera.projection;
    const vpRef = cache.camera.viewProjection;
    const posRef = cache.camera.position;

    const eye: [number, number, number] = [4.5, 2.2, 5.5];
    const target: [number, number, number] = [0, 0.8, 0];
    const up: [number, number, number] = [0, 1, 0];
    const fastView = new Float32Array(16);
    lookAtMat4Into(eye, target, up, fastView);
    const referenceView = lookAtMat4(eye, target, up);
    for (let i = 0; i < 16; i += 1) {
      expect(fastView[i]).toBeCloseTo(referenceView[i]!, 5);
    }

    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(cache.syncCameraMatrices(fastView, identity, fastView, eye)).toBe(true);
    const epochAfterChange = cache.epochs.cameraEpoch;
    // Repeating identical camera data does not bump cameraEpoch or reallocate.
    expect(cache.syncCameraMatrices(fastView, identity, fastView, eye)).toBe(false);
    expect(cache.epochs.cameraEpoch).toBe(epochAfterChange);
    expect(cache.camera.view).toBe(viewRef);
    expect(cache.camera.projection).toBe(projRef);
    expect(cache.camera.viewProjection).toBe(vpRef);
    expect(cache.camera.position).toBe(posRef);
  });

  it("reuses SkinningScratchPool Float32Array bone buffers with zero steady-frame allocations", () => {
    const pool = createSkinningScratchPool();
    const skeletonKey = { id: "soldier-skeleton" };

    const first = pool.acquire(skeletonKey, 65);
    expect(first).toBeInstanceOf(Float32Array);
    expect(first.length).toBe(65 * 16);
    expect(pool.allocationCount).toBe(1);
    expect(pool.reuseCount).toBe(0);

    for (let frame = 0; frame < 100; frame += 1) {
      const buf = pool.acquire(skeletonKey, 65);
      expect(buf).toBe(first);
    }
    expect(pool.allocationCount).toBe(1);
    expect(pool.reuseCount).toBe(100);

    // Growing joint count reallocates cleanly and then reuses again.
    const grown = pool.acquire(skeletonKey, 80);
    expect(grown).not.toBe(first);
    expect(grown.length).toBe(80 * 16);
    expect(pool.allocationCount).toBe(2);
    expect(pool.acquire(skeletonKey, 80)).toBe(grown);
    expect(pool.allocationCount).toBe(2);

    // Frame scratch pool recycles indexed slots across frames without allocations.
    pool.beginFrame();
    const slot0Frame1 = pool.acquireFrameScratch(32);
    const slot1Frame1 = pool.acquireFrameScratch(48);
    const allocsAfterFrame1 = pool.allocationCount;

    for (let f = 0; f < 50; f += 1) {
      pool.beginFrame();
      expect(pool.acquireFrameScratch(32)).toBe(slot0Frame1);
      expect(pool.acquireFrameScratch(48)).toBe(slot1Frame1);
    }
    expect(pool.allocationCount).toBe(allocsAfterFrame1);

    // Standalone helper buildRetainedDrawList still works independently.
    const list = buildRetainedDrawList(
      [{ nodeId: "solo", renderItem: makeStubRenderItem({ label: "solo" }) }],
      { topologyEpoch: 1, transformEpoch: 2, materialEpoch: 3, lightEpoch: 4, cameraEpoch: 5 }
    );
    expect(list.topologyEpoch).toBe(1);
    expect(list.items).toHaveLength(1);
  });

  it("deduplicates GL state transitions in WebGL2StateCache across programs, VAOs, FBOs, textures and blend/depth states", () => {
    const cache = new WebGL2StateCache({ label: "test-cache" });
    let glCalls = 0;
    const bump = () => { glCalls += 1; };

    const prog = { id: "prog1" };
    const vao = { id: "vao1" };
    const fbo = { id: "fbo1" };
    const tex0 = { id: "tex0" };
    const texCube = { id: "texCube" };
    const sampler0 = { id: "samp0" };

    expect(cache.useProgram(prog, bump)).toBe(true);
    expect(cache.useProgram(prog, bump)).toBe(false);
    expect(cache.bindVertexArray(vao, bump)).toBe(true);
    expect(cache.bindVertexArray(vao, bump)).toBe(false);
    expect(cache.bindFramebuffer(0x8d40, fbo, bump)).toBe(true);
    expect(cache.bindFramebuffer(0x8d40, fbo, bump)).toBe(false);
    expect(cache.isFramebufferBound(0x8d40, fbo)).toBe(true);

    expect(cache.activeTexture(0, bump)).toBe(true);
    expect(cache.activeTexture(0, bump)).toBe(false);
    expect(cache.bindTexture(0x0de1, tex0, bump)).toBe(true);
    expect(cache.bindTexture(0x0de1, tex0, bump)).toBe(false);
    expect(cache.bindTexture(0x8513, texCube, bump)).toBe(true);
    expect(cache.bindTexture(0x8513, texCube, bump)).toBe(false);
    expect(cache.bindSampler(0, sampler0, bump)).toBe(true);
    expect(cache.bindSampler(0, sampler0, bump)).toBe(false);

    expect(cache.viewport(0, 0, 640, 360, bump)).toBe(true);
    expect(cache.viewport(0, 0, 640, 360, bump)).toBe(false);
    expect(cache.colorMask(true, true, true, true, bump)).toBe(true);
    expect(cache.colorMask(true, true, true, true, bump)).toBe(false);
    expect(cache.blendFunc(1, 0, bump)).toBe(true);
    expect(cache.blendFunc(1, 0, bump)).toBe(false);
    expect(cache.depthFunc(0x0203, bump)).toBe(true);
    expect(cache.depthFunc(0x0203, bump)).toBe(false);
    expect(cache.depthMask(true, bump)).toBe(true);
    expect(cache.depthMask(true, bump)).toBe(false);

    expect(glCalls).toBe(12);
    expect(cache.issuedTotal()).toBe(12);
    expect(cache.skippedTotal()).toBe(12);
    expect(cache.issuedCount("useProgram")).toBe(1);
    expect(cache.issuedCount("bindTexture")).toBe(2);

    const snap = cache.snapshot();
    expect(snap.program).toBe(prog);
    expect(snap.vertexArray).toBe(vao);
    expect(snap.framebuffer).toBe(fbo);
    expect(snap.viewport).toEqual([0, 0, 640, 360]);
    expect(snap.textures[`0:${0x0de1}`]).toBe(tex0);
    expect(snap.textures[`0:${0x8513}`]).toBe(texCube);
    expect(snap.samplers[0]).toBe(sampler0);

    cache.invalidate();
    expect(cache.useProgram(prog, bump)).toBe(true);
    expect(glCalls).toBe(13);
  });

  it("keeps direct-path cube strictly at {0 FBO, 0 RB, 1 program, 2 shaders}, 1 draw, and 0 static GPU buffer writes", async () => {
    const { app, calls, frame } = await mountFakeCube("auto");
    try {
      // First-frame resource census on direct path.
      expect(calls.createFramebuffer ?? 0).toBe(0);
      expect(calls.createRenderbuffer ?? 0).toBe(0);
      expect(calls.linkProgram ?? 0).toBe(1);
      expect(calls.compileShader ?? 0).toBe(2);

      // Warm up static frame once, then measure 10 static frames.
      app.step(0);
      const resetCalls = () => {
        for (const k of Object.keys(calls)) delete calls[k];
      };

      resetCalls();
      for (let i = 0; i < 10; i += 1) app.step(0);

      const staticDraws = (calls.drawElements ?? 0) + (calls.drawArrays ?? 0);
      expect(staticDraws).toBe(10);
      expect(calls.bufferSubData ?? 0).toBe(0);
      expect(calls.bufferData ?? 0).toBe(0);
      expect(calls.getError ?? 0).toBe(0);
      expect(calls.createBuffer ?? 0).toBe(0);
      expect(calls.createTexture ?? 0).toBe(0);
      expect(calls.createFramebuffer ?? 0).toBe(0);
      expect(calls.createProgram ?? 0).toBe(0);
      expect(calls.createVertexArray ?? 0).toBe(0);
      expect(calls.useProgram ?? 0).toBe(0);

      // Rotating frames draw 1x per frame with zero allocations and zero program switches.
      resetCalls();
      for (let i = 0; i < 10; i += 1) frame();
      const movingDraws = (calls.drawElements ?? 0) + (calls.drawArrays ?? 0);
      expect(movingDraws).toBe(10);
      expect(calls.createBuffer ?? 0).toBe(0);
      expect(calls.createProgram ?? 0).toBe(0);
      expect(calls.useProgram ?? 0).toBe(0);
    } finally {
      app.dispose();
    }
  }, 30_000);

  it("reuses forwardFeatureMemo and retained dynamic transforms on shadowed multi-object scenes", async () => {
    const { app, calls } = await mountFakeScene({
      quality: "auto",
      build: ({ camera, lights, material, primitives, scene }) => {
        let builder = scene()
          .background("#0d2230")
          .camera(camera.perspective({ fov: 50, near: 0.1, far: 100, position: [0, 16, 14], target: [0, 0, 0] }))
          .add(lights.hemisphere({ skyColor: "#eef6ff", groundColor: "#4d6358", intensity: 1.2 }))
          .add(lights.directional({ color: "#fff6e5", intensity: 2.2, position: [8, 16, 6], shadow: true }))
          .add(primitives.plane({ name: "ground", size: [20, 1, 20], material: material.pbr({ color: "#2b678e", roughness: 0.9 }) }))
          .add(primitives.box({ name: "player", size: [1, 1, 1], material: material.pbr({ color: "#f3f0dc", roughness: 0.6 }), castShadow: true }).runtime({ id: "player" }));
        for (let i = 0; i < 10; i += 1) {
          builder = builder.add(
            primitives.cylinder({ name: `coin-${i}`, size: [0.8, 0.1, 0.8], material: material.pbr({ color: "#ffd24a", metallic: 0.8, roughness: 0.3 }), castShadow: true })
              .position(i - 5, 0.5, 0)
              .runtime({ id: `coin-${i}` })
          );
        }
        return builder;
      }
    });

    try {
      const player = app.nodes.require("player");
      const coins = Array.from({ length: 10 }, (_, i) => app.nodes.require(`coin-${i}`));

      // Warm up past initial program compilation & memo population.
      for (let i = 0; i < 3; i += 1) {
        player.setPosition(i * 0.1, 0.5, 0);
        coins.forEach((c, idx) => c.setRotation(0, i * 0.1 + idx, 0));
        app.step(1 / 60);
      }

      const computeFeaturesSpy = vi.spyOn(
        ForwardPass.prototype as unknown as { computeProgramFeatures: (...args: unknown[]) => unknown },
        "computeProgramFeatures"
      );

      for (const k of Object.keys(calls)) delete calls[k];
      for (let i = 0; i < 5; i += 1) {
        player.setPosition(0.5 + i * 0.1, 0.5, 0.2);
        coins.forEach((c, idx) => c.setRotation(0, (i + 3) * 0.1 + idx, 0));
        app.step(1 / 60);
      }

      // Shadowed scene hits forwardFeatureMemo on every steady frame: 0 recomputations!
      expect(computeFeaturesSpy).not.toHaveBeenCalled();
      expect(calls.createProgram ?? 0).toBe(0);
      expect(calls.createFramebuffer ?? 0).toBe(0);

      // Visibility toggle cleanly reduces active draws without errors.
      coins[0]!.setVisible(false);
      coins[1]!.setVisible(false);
      app.step(1 / 60);
      expect(app.diagnostics().errors).toHaveLength(0);
    } finally {
      app.dispose();
    }
  }, 30_000);

  it("avoids redundant scene-graph & render-input rebuilds on single-node transform updates", async () => {
    const { app, calls, frame } = await mountFakeCube("auto");
    try {
      // Warm past initial capture + shader compilation.
      for (let i = 0; i < 3; i += 1) frame();

      const bindFrameItemsSpy = vi.spyOn(Renderer, "bindCompilerFrameItems");
      const flattenSpy = vi.spyOn(groups, "flatten");
      const computeFeaturesSpy = vi.spyOn(
        ForwardPass.prototype as unknown as { computeProgramFeatures: (...args: unknown[]) => unknown },
        "computeProgramFeatures"
      );

      for (const k of Object.keys(calls)) delete calls[k];
      for (let i = 0; i < 20; i += 1) frame();

      // Steady transform-only frames stay 100% on the retained path: 0 full rebuilds, 0 flattens, 0 program feature recomputations.
      expect(bindFrameItemsSpy).not.toHaveBeenCalled();
      expect(flattenSpy).not.toHaveBeenCalled();
      expect(computeFeaturesSpy).not.toHaveBeenCalled();
      expect((calls.drawElements ?? 0) + (calls.drawArrays ?? 0)).toBe(20);
      expect(calls.createBuffer ?? 0).toBe(0);
      expect(calls.createProgram ?? 0).toBe(0);
      expect(calls.createTexture ?? 0).toBe(0);
      expect(app.diagnostics().errors).toHaveLength(0);

      // Material swap invalidates cleanly without errors, and topology add invalidates the retained draw list,
      // renders the newly added mesh (2 draws/frame), then resumes retained reuse with zero flattens/rebuilds.
      const cube = app.nodes.require("cube");
      cube.setMaterial({ color: "#44cc88", roughness: 0.4 });
      frame();
      expect(app.diagnostics().errors).toHaveLength(0);
      app.nodes.add!(
        (await import("../../../packages/engine/src")).primitives.sphere({ name: "extra", size: 0.5 }).position(2, 0.5, 0)
      );
      for (const k of Object.keys(calls)) delete calls[k];
      frame();
      expect((calls.drawElements ?? 0) + (calls.drawArrays ?? 0)).toBe(2);
      const buildsAfterAdd = bindFrameItemsSpy.mock.calls.length;
      const flattensAfterAdd = flattenSpy.mock.calls.length;
      for (const k of Object.keys(calls)) delete calls[k];
      frame();
      frame();
      expect((calls.drawElements ?? 0) + (calls.drawArrays ?? 0)).toBe(4);
      expect(bindFrameItemsSpy.mock.calls.length).toBe(buildsAfterAdd);
      expect(flattenSpy.mock.calls.length).toBe(flattensAfterAdd);
      expect(app.diagnostics().errors).toHaveLength(0);
    } finally {
      app.dispose();
    }
  }, 30_000);

  it("reuses retained draw list with zero rebuilds on 10,000-instance static forest camera-only updates", async () => {
    const { app, calls } = await mountFakeScene({
      quality: "auto",
      build: ({ camera, effects, instances, lights, material, primitives, scene }) => {
        const trunks = Array.from({ length: 5000 }, (_, i) => ({
          position: [(i % 100) * 1.5 - 75, 1.2, Math.floor(i / 100) * 1.5 - 37.5] as [number, number, number],
          scale: [1, 1 + (i % 5) * 0.1, 1] as [number, number, number]
        }));
        const canopies = Array.from({ length: 5000 }, (_, i) => ({
          position: [(i % 100) * 1.5 - 75, 3.0, Math.floor(i / 100) * 1.5 - 37.5] as [number, number, number],
          scale: [1.1, 1 + (i % 4) * 0.1, 1.1] as [number, number, number]
        }));
        return scene()
          .background("#c5d4e2")
          .camera(camera.perspective({ fov: 50, near: 0.2, far: 300, position: [0, 8, 28], target: [0, 2, 0] }))
          .add(lights.hemisphere({ skyColor: "#d8e6f4", groundColor: "#4b5a3c", intensity: 1.1 }))
          .add(lights.directional({ color: "#fff4e0", intensity: 2.0, position: [40, 60, 30], shadow: { mapSize: 1024, fit: { center: [0, 0, 0], extent: 60, depth: 120 } } }))
          .add(effects.fog({ color: "#c5d4e2", density: 0.008 }))
          .add(primitives.plane({ name: "ground", size: [200, 1, 200], material: material.pbr({ color: "#4b5a3c", roughness: 0.95 }) }))
          .add(instances.cylinder({ name: "trunks", size: [0.3, 2.4, 0.3], material: material.pbr({ color: "#6a4b35", roughness: 0.9 }), transforms: trunks, castShadow: true }))
          .add(instances.cone({ name: "canopies", size: [1.6, 2.8, 1.6], material: material.pbr({ color: "#2f6b3d", roughness: 0.85 }), transforms: canopies, castShadow: true }));
      }
    });

    try {
      // Warm up initial capture + static instance batch + shadow pass.
      for (let i = 0; i < 3; i += 1) {
        app.camera?.setPose({ position: [Math.sin(i * 0.1) * 24, 8, Math.cos(i * 0.1) * 24], target: [0, 2, 0], fov: 50 });
        app.step(1 / 60);
      }

      const bindFrameItemsSpy = vi.spyOn(Renderer, "bindCompilerFrameItems");
      const flattenSpy = vi.spyOn(groups, "flatten");
      const computeFeaturesSpy = vi.spyOn(
        ForwardPass.prototype as unknown as { computeProgramFeatures: (...args: unknown[]) => unknown },
        "computeProgramFeatures"
      );

      for (const k of Object.keys(calls)) delete calls[k];
      for (let i = 0; i < 10; i += 1) {
        const angle = (i + 3) * 0.08;
        app.camera?.setPose({ position: [Math.sin(angle) * 24, 8, Math.cos(angle) * 24], target: [0, 2, 0], fov: 50 });
        app.step(1 / 60);
      }

      // 10,000 static instances with camera orbit: 0 full scene rebuilds, 0 flattens, 0 program feature recomputations, 0 GPU allocations.
      expect(bindFrameItemsSpy).not.toHaveBeenCalled();
      expect(flattenSpy).not.toHaveBeenCalled();
      expect(computeFeaturesSpy).not.toHaveBeenCalled();
      expect(calls.createBuffer ?? 0).toBe(0);
      expect(calls.createProgram ?? 0).toBe(0);
      expect(calls.createFramebuffer ?? 0).toBe(0);
      expect(app.diagnostics().errors).toHaveLength(0);
    } finally {
      app.dispose();
    }
  }, 30_000);

  it("updates custom shader scalar uniforms in place without invalidating the retained frame", async () => {
    const { gl: baseGl, calls } = makeFakeGl();
    const gl = new Proxy(baseGl as unknown as Record<string, unknown>, {
      get(target, prop) {
        if (prop === "getExtension") return (name: string) => (name === "EXT_color_buffer_float" || name === "OES_texture_float_linear" ? {} : null);
        return Reflect.get(target, prop);
      }
    });
    class FakeHdrCanvas {
      width = 640; height = 360; style = {}; parentElement = null; clientWidth = 640; clientHeight = 360; dataset = {};
      getBoundingClientRect() { return { width: 640, height: 360, left: 0, top: 0, right: 640, bottom: 360 }; }
      setAttribute() {} hasAttribute() { return true; } getAttribute() { return null; }
      getContext() { return gl; } addEventListener() {} removeEventListener() {}
    }
    vi.stubGlobal("HTMLCanvasElement", FakeHdrCanvas);
    vi.stubGlobal("WebGL2RenderingContext", class {});
    vi.stubGlobal("window", { innerWidth: 640, innerHeight: 360, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, location: { href: "http://localhost/" } });
    const { camera, createAuraApp, material, primitives, scene } = await import("../../../packages/engine/src");
    const app = createAuraApp(new FakeHdrCanvas() as unknown as HTMLCanvasElement, {
      autoStart: false,
      resize: false,
      pixelRatio: 1,
      quality: "auto",
      plainLook: false,
      effects: false,
      scene: scene()
        .background("#0c1824")
        .camera(camera.perspective({ fov: 50, near: 0.1, far: 100, position: [0, 2, 6], target: [0, 0, 0] }))
        .add(
          primitives.plane({
            name: "water",
            size: [8, 1, 8],
            material: material.custom({
              uniforms: {
                phase: { type: "f32", value: 0 },
                tint: { type: "vec3", value: [0.1, 0.4, 0.7] }
              },
              glsl: {
                vertex: "void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }",
                fragment: "out vec4 outColor; void main() { outColor = vec4(tint * (0.5 + 0.5 * sin(phase)), 1.0); }"
              }
            })
          }).runtime({ id: "water" })
        )
    });
    await app.ready();
    expect(app.diagnostics().errors).toEqual([]);

    try {
      const water = app.nodes.require("water");
      for (let i = 0; i < 3; i += 1) {
        water.setUniform!("phase", i * 0.1);
        app.step(1 / 60);
      }

      const bindFrameItemsSpy = vi.spyOn(Renderer, "bindCompilerFrameItems");
      const flattenSpy = vi.spyOn(groups, "flatten");
      for (const k of Object.keys(calls)) delete calls[k];

      for (let i = 0; i < 10; i += 1) {
        water.setUniform!("phase", (i + 3) * 0.1);
        app.step(1 / 60);
      }

      expect(bindFrameItemsSpy).not.toHaveBeenCalled();
      expect(flattenSpy).not.toHaveBeenCalled();
      expect(calls.createBuffer ?? 0).toBe(0);
      expect(calls.createProgram ?? 0).toBe(0);
      expect(app.diagnostics().errors).toHaveLength(0);
    } finally {
      app.dispose();
    }
  }, 30_000);
});
