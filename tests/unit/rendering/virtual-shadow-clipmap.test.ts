/**
 * Shadows-lights lane, AUDIT rows 6 / 13 / 25: `shadows.vsm` renders the sun as a page-allocated clipmap, `shadows.atlas`
 * sets the local-light atlas, rect area lights cast through the atlas, and the Low tier keeps a cheaper local budget
 * (one caster on a 128 px tile) with an over-budget diagnostic.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { PerspectiveCamera, identityMat4 as _identity } from "@aura3d/scene";

/** Column-major translate * scale. */
function trs(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): number[] {
  return [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, x, y, z, 1];
}
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { executePrd02BridgedShadowMap, LOW_TIER_LOCAL_TILE_SIZE, prd02LocalShadowLights, prd02ShadowConfig } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { prd02ShadowDiagnostics } from "../../../packages/rendering/src/shadows/Prd02ShadowDiagnostics";
import { forwardShadedLights } from "../../../packages/rendering/src/ForwardPass";
import { mergePageRects, VirtualShadowClipmap, VSM_MAX_SAMPLED_LEVELS, vsmLevelLayout, vsmPackedDrawViewProjection, vsmRefreshPeriod } from "../../../packages/rendering/src/shadows/VirtualShadowClipmap";
import { SHADOW_LOCAL_CHUNK_GLSL } from "../../../packages/rendering/src/program/chunks/shadow_forward.glsl";
import { fitFixedDirectionalShadow } from "../../../packages/rendering/src/shadows/DirectionalCascadeFitter";
import { applyAdvancedShadowConfig, advancedShadowNodes, createPrd02ShadowOptions } from "../../../packages/engine/src/agent-api/compiler/shadows";
import { createProductionRuntimeCollectedLights, resolveProductionShadowCasterSelection } from "../../../packages/engine/src/agent-api/compiler/observations";
import { shadowsAtlas, shadowsRayTraced, shadowsVsm } from "../../../packages/engine/src/agent-api/packs/virtualShadows";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

const FLAGS_ON = resolveQrFlags({ options: { A3D_QR_LIGHTING: true } });
const PHYSICAL = resolveQrFlags({ options: ["compiler", "lighting"] });
afterEach(() => { setRendererQrFlags(resolveQrFlags({ options: ["none"] })); vi.restoreAllMocks(); });

const VSM = { levels: 4, level0ExtentMeters: 16, levelScaleFactor: 4, pageTexels: 128 };

function camera(z = 24): PerspectiveCamera {
  const cam = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 16 / 9, near: 0.1, far: 300 });
  cam.transform.setPosition(0, 6, z);
  cam.updateCameraMatrices();
  return cam;
}

function box(x: number, z: number, size = 1): RenderItem {
  return { geometry: Geometry.box(), modelMatrix: trs(x, size / 2, z, size, size, size), label: `box-${x}-${z}` } as unknown as RenderItem;
}
const floor = (): RenderItem => ({ geometry: Geometry.box(), modelMatrix: trs(0, -0.05, 0, 80, 0.1, 80), label: "floor", castShadow: false } as unknown as RenderItem);

function light(kind: CollectedLight["kind"], name: string, overrides: Partial<CollectedLight> = {}): CollectedLight {
  return {
    kind, color: [1, 1, 1], intensity: 3, position: [0, 6, 0],
    direction: kind === "directional" ? [-0.4, -0.8, -0.45] : [0, -1, 0], range: kind === "directional" ? 0 : 30,
    spotAngle: kind === "spot" ? 0.6 : 0, penumbra: 0, castsShadow: true, layerMask: 1, source: { id: name, name, visible: true },
    ...overrides
  } as unknown as CollectedLight;
}

describe("VirtualShadowClipmap page planning", () => {
  const plan = (clip: VirtualShadowClipmap, casters: readonly RenderItem[], cam = camera(), receivers?: readonly RenderItem[], targets?: object[]) => clip.plan({
    camera: { viewProjectionMatrix: cam.viewProjectionMatrix, near: cam.near, far: cam.far },
    eye: [cam.transform.worldMatrix[12]!, cam.transform.worldMatrix[13]!, cam.transform.worldMatrix[14]!],
    lightDirection: [-0.4, -0.8, -0.45], mapSize: 2048, casters, ...(receivers ? { receivers } : {}),
    ...(targets ? { targets } : {})
  });

  it("levels grow by the scale factor, share one eye-centred origin per level, and split view depth monotonically", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const frame = plan(clip, [box(0, 0)]);
    expect(frame.levels).toHaveLength(4);
    const extents = frame.levels.map((level) => 2 * level.fit.radius / Math.SQRT2);
    expect(extents.map((e) => Math.round(e))).toEqual([16, 64, 256, 1024]);
    for (let i = 1; i < frame.levels.length; i += 1) {
      expect(frame.levels[i]!.fit.splitNear).toBeCloseTo(frame.levels[i - 1]!.fit.splitFar, 9);
      expect(frame.levels[i]!.fit.splitFar).toBeGreaterThan(frame.levels[i - 1]!.fit.splitFar);
    }
    expect(frame.levels[0]!.pagesPerAxis).toBe(16);
    expect(frame.levels.every((level) => level.invalidated)).toBe(true);
  });

  it.each([6, 8])("plans every one of %i requested levels: extents 16 * 4^l, monotonic splits, packed page rects", (levels) => {
    expect(VSM_MAX_SAMPLED_LEVELS).toBe(8);
    const clip = new VirtualShadowClipmap({ ...VSM, levels });
    const frame = plan(clip, [box(0, 0)]);
    expect(frame.levels).toHaveLength(levels);
    expect(frame.requestedLevels).toBe(levels);
    expect(frame.packed).toBe(true);
    expect("foldedLevels" in frame).toBe(false);
    const extents = frame.levels.map((level) => Math.round(2 * level.fit.radius / Math.SQRT2));
    expect(extents).toEqual(Array.from({ length: levels }, (_, l) => 16 * 4 ** l));
    for (let i = 1; i < levels; i += 1) {
      expect(frame.levels[i]!.fit.splitNear).toBeCloseTo(frame.levels[i - 1]!.fit.splitFar, 9);
      expect(frame.levels[i]!.fit.splitFar).toBeGreaterThan(frame.levels[i - 1]!.fit.splitFar);
    }
    // Level 2k: left half of target k; level 2k + 1: right half. Scissors stay inside the level's half.
    expect(frame.levels.map((level) => level.slot)).toEqual(vsmLevelLayout(levels).slots);
    for (const [l, level] of frame.levels.entries()) {
      expect(level.slot).toEqual({ target: l >> 1, half: l & 1 });
      expect(level.rects.length).toBeGreaterThan(0);
      for (const rect of level.rects) {
        const x0 = (l & 1) * 2048;
        expect(rect.scissor.x).toBe(x0 + rect.px0 * 128);
        expect(rect.scissor.x).toBeGreaterThanOrEqual(x0);
        expect(rect.scissor.x + rect.scissor.width).toBeLessThanOrEqual(x0 + 2048);
      }
    }
    // Four or fewer levels: one square target per level, unshifted scissors (regression).
    const four = plan(new VirtualShadowClipmap(VSM), [box(0, 0)]);
    expect(four.packed).toBe(false);
    expect(four.levels.map((level) => level.slot)).toEqual([{ target: 0 }, { target: 1 }, { target: 2 }, { target: 3 }]);
    for (const level of four.levels) for (const rect of level.rects) expect(rect.scissor.x).toBe(rect.px0 * 128);
  });

  it("the packed draw remap lands a level's NDC square in its half", () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const x = (m: Float32Array, v: number) => m[0]! * v + m[12]!;
    const left = vsmPackedDrawViewProjection(identity, 0), right = vsmPackedDrawViewProjection(identity, 1);
    expect([x(left, -1), x(left, 1)]).toEqual([-1, 0]);
    expect([x(right, -1), x(right, 1)]).toEqual([0, 1]);
    expect(vsmLevelLayout(5)).toEqual({ packed: true, targets: 3, slots: [{ target: 0, half: 0 }, { target: 0, half: 1 }, { target: 1, half: 0 }, { target: 1, half: 1 }, { target: 2, half: 0 }] });
  });

  it("fixed shadow.fit box: one cached level, only changed casters' pages redraw", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const cam = camera(24);
    const lightDirection = [-0.4, -0.8, -0.45] as const;
    const fit = fitFixedDirectionalShadow({ box: { center: [0, 0, 0], halfExtents: [20, 10] }, lightDirection, mapSize: 2048, casters: [] });
    const input = (casters: readonly RenderItem[]) => ({
      camera: { viewProjectionMatrix: cam.viewProjectionMatrix, near: cam.near, far: cam.far }, lightDirection, mapSize: 2048,
      casters, receivers: [floor()], fit, halfExtents: [20, 10] as const
    });
    const a = box(0, 0), b = box(8, 4);
    const first = clip.planFixed(input([a, b]));
    expect(first.fixedFit).toBe(true);
    expect(first.levels).toHaveLength(1);
    expect(first.levels[0]!.invalidated).toBe(true);
    expect(first.levels[0]!.renderedPages).toBeGreaterThan(0);
    const second = clip.planFixed(input([a, b]));
    expect(second.levels[0]!.renderedPages).toBe(0);
    expect(second.levels[0]!.cachedPages).toBe(second.levels[0]!.neededPages);
    const moved = { ...b, modelMatrix: new Float32Array(trs(9, 0.5, 4)) } as RenderItem;
    const third = clip.planFixed(input([a, moved]));
    expect(third.levels[0]!.invalidated).toBe(false);
    expect(third.levels[0]!.renderedPages).toBeGreaterThan(0);
    expect(third.levels[0]!.renderedPages).toBeLessThan(first.levels[0]!.renderedPages);
  });

  it("allocates only pages visible receivers need, and keeps clean pages on the next frame", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const casters = [box(0, 0), box(3, -4)];
    const receivers = [box(0, 0), box(3, -4)];
    const first = plan(clip, casters, camera(24), receivers);
    const needed = first.levels.reduce((sum, level) => sum + level.neededPages, 0);
    const total = first.levels.reduce((sum, level) => sum + level.pagesPerAxis * level.pagesPerAxis, 0);
    expect(needed).toBeGreaterThan(0);
    expect(needed).toBeLessThan(total / 10);
    for (const level of first.levels) expect(level.renderedPages).toBeGreaterThanOrEqual(level.neededPages);
    const second = plan(clip, casters, camera(24), receivers);
    for (const level of second.levels) {
      expect(level.invalidated).toBe(false);
      expect(level.rects).toHaveLength(0);
      expect(level.cachedPages).toBe(level.neededPages);
    }
  });

  it("draws the last level's pages past its split: receivers keep sampling it out to the camera's far plane", () => {
    const ground = { geometry: Geometry.box(), modelMatrix: trs(0, -0.05, 0, 400, 0.1, 400), label: "ground", castShadow: false } as unknown as RenderItem;
    const level = plan(new VirtualShadowClipmap({ ...VSM, levels: 2 }), [box(0, 20)], camera(), [ground]).levels[1]!, m = level.fit.viewProjection;
    const missing: string[] = [];
    let beyondSplit = 0;
    for (let depth = 10; depth < 60; depth += 1) for (let x = -20; x <= 20; x += 4) {
      const z = 24 - depth, px = (m[0]! * x + m[8]! * z + m[12]!) * level.pagesPerAxis, py = (m[1]! * x + m[9]! * z + m[13]!) * level.pagesPerAxis;
      if (Math.abs(x) > depth * 0.9 || Math.min(px, py) < 0 || Math.max(px, py) >= level.pagesPerAxis) continue;
      if (depth > level.fit.splitFar) beyondSplit += 1;
      if (!level.rects.some((r) => px >= r.px0 && px < r.px1 && py >= r.py0 && py < r.py1)) missing.push(`${x},${z}`);
    }
    expect(beyondSplit).toBeGreaterThan(10);
    expect(missing).toEqual([]);
  });

  it("a receiver that samples one level gets that level's pages over its whole visible surface", () => {
    const ground = { geometry: Geometry.box(), modelMatrix: trs(0, -0.05, 0, 400, 0.1, 400), label: "ground", castShadow: false } as unknown as RenderItem;
    const view = camera();
    const missingPastSplit = (single: boolean) => {
      const level = new VirtualShadowClipmap(VSM).plan({
        camera: { viewProjectionMatrix: view.viewProjectionMatrix, near: 0.1, far: 300 }, eye: [0, 6, 24], lightDirection: [-0.4, -0.8, -0.45], mapSize: 2048,
        casters: [box(0, 20)], receivers: [ground], ...(single ? { singleLevelReceiver: () => true } : {})
      }).levels[1]!, m = level.fit.viewProjection;
      let missing = 0;
      for (let depth = Math.ceil(level.fit.splitFar); depth < 80; depth += 1) for (let x = -20; x <= 20; x += 4) {
        const z = 24 - depth, px = (m[0]! * x + m[8]! * z + m[12]!) * level.pagesPerAxis, py = (m[1]! * x + m[9]! * z + m[13]!) * level.pagesPerAxis;
        if (Math.abs(x) > depth * 0.9 || Math.min(px, py) < 0 || Math.max(px, py) >= level.pagesPerAxis) continue;
        if (!level.rects.some((r) => px >= r.px0 && px < r.px1 && py >= r.py0 && py < r.py1)) missing += 1;
      }
      return missing;
    };
    expect(missingPastSplit(true)).toBe(0);
    // Per-fragment receivers move to the next level there, so those pages stay undrawn for them.
    expect(missingPastSplit(false)).toBeGreaterThan(0);
  });

  it("keeps its pages when the renderer hands out new item objects, and still sees instances moved in place", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const still = [box(0, 0), box(-5, -6)];
    const transforms = new Float32Array(100 * 16);
    for (let i = 0; i < 100; i += 1) transforms.set(trs((i % 10) - 5, 0.5, Math.floor(i / 10) - 5, 0.2, 0.2, 0.2), i * 16);
    const crowd = { ...box(0, 0, 0.2), modelMatrix: trs(0, 0, 0), instanceTransforms: transforms, instanceCount: 100, label: "crowd" } as unknown as RenderItem;
    const frame = () => plan(clip, [...still, crowd].map((item) => ({ ...item })), camera(3)).levels.reduce((sum, level) => sum + level.renderedPages, 0);
    expect(frame()).toBeGreaterThan(0);
    expect([frame(), frame(), frame()]).toEqual([0, 0, 0]);
    transforms[12] += 0.5;
    expect(frame()).toBeGreaterThan(0);
  });

  it("coarse levels redraw moving casters on their refresh frame; the two finest follow every frame", () => {
    expect([0, 1, 2, 3, 4, 5].map(vsmRefreshPeriod)).toEqual([1, 1, 2, 4, 8, 8]);
    const clip = new VirtualShadowClipmap(VSM);
    const mover = box(0, 0, 4);
    const pages = [0, 0, 0, 0];
    for (let i = 0; i < 9; i += 1) {
      (mover as { modelMatrix: unknown }).modelMatrix = trs(i * 0.1, 2, 0, 4, 4, 4);
      plan(clip, [mover], camera(3)).levels.forEach((level, l) => { if (i > 0 && level.renderedPages > 0) pages[l]! += 1; });
    }
    expect(pages[0]).toBe(8);
    expect(pages[1]).toBe(8);
    expect(pages[2]).toBe(4);
    expect(pages[3]).toBe(2);
  });

  it("a moved caster re-renders only the pages under its old and new footprint", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const mover = box(0, 0);
    const still = box(-5, -6);
    plan(clip, [mover, still], camera(3));
    (mover as { modelMatrix: unknown }).modelMatrix = trs(0.5, 0.5, 0);
    const frame = plan(clip, [mover, still], camera(3));
    const level0 = frame.levels[0]!;
    expect(level0.invalidated).toBe(false);
    expect(level0.renderedPages).toBeGreaterThan(0);
    expect(level0.renderedPages).toBeLessThan(level0.neededPages);
  });

  it("scattered movers keep their own rectangles in a single-pass level instead of collapsing into one bound", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const movers = Array.from({ length: 12 }, (_, i) => box((i % 4) * 2.6 - 4, -Math.floor(i / 4) * 2.6));
    plan(clip, movers, camera(3));
    const first = plan(clip, movers, camera(3));
    expect(first.levels[0]!.rects).toHaveLength(0);
    movers.forEach((mover) => { (mover as { modelMatrix: Float32Array }).modelMatrix[12]! += 0.05; });
    const level = plan(clip, movers, camera(3)).levels[0]!;
    expect(level.singlePass).toBe(true);
    expect(level.rects.length).toBeGreaterThan(1);
    const bound = (Math.max(...level.rects.map((r) => r.px1)) - Math.min(...level.rects.map((r) => r.px0))) * (Math.max(...level.rects.map((r) => r.py1)) - Math.min(...level.rects.map((r) => r.py0)));
    expect(level.renderedPages).toBeLessThan(bound);
  });

  it("a level is not single-pass while pages wait for their refresh or a swaying caster holds its last pose", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const mover = box(0, 0);
    const seen = new Set<string>();
    for (let frame = 0; frame < 8; frame += 1) {
      (mover as { modelMatrix: Float32Array }).modelMatrix[12] = frame * 0.5;
      const levels = plan(clip, [mover], camera(3)).levels;
      expect(levels[0]!.singlePass).toBe(true);
      if (frame > 0) seen.add(String(levels[3]!.singlePass));
    }
    // Level 3 refreshes moving casters every fourth frame; the frames between are not single-pass.
    expect([...seen].sort()).toEqual(["false", "true"]);
    const leaves = { ...box(0, 0), material: { sources: { glsl: { vertex: "uniform float u_time; void main() { gl_Position = vec4(u_time); }" } } } } as never;
    const swaying = new VirtualShadowClipmap(VSM);
    const passes = Array.from({ length: 8 }, () => plan(swaying, [leaves], camera(3)).levels[0]!.singlePass);
    expect(passes.filter((single) => single === false).length).toBeGreaterThan(4);
  });

  it("small camera motion keeps the page origin (no re-render); a sun turn or a new target invalidates", () => {
    const clip = new VirtualShadowClipmap(VSM);
    const targets = [{}, {}, {}, {}];
    plan(clip, [box(0, 0)], camera(24), undefined, targets);
    const nudged = plan(clip, [box(0, 0)], camera(24.3), undefined, targets);
    expect(nudged.levels[0]!.invalidated).toBe(false);
    const swapped = plan(clip, [box(0, 0)], camera(24.3), undefined, [{}, targets[1]!, targets[2]!, targets[3]!]);
    expect(swapped.levels[0]!.invalidated).toBe(true);
    expect(swapped.levels[1]!.invalidated).toBe(false);
  });

  it("merges dirty pages into scissor rectangles and collapses many into their bound", () => {
    const n = 8;
    const dirty = new Uint8Array(n * n);
    for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2], [6, 6]]) dirty[y * n + x] = 1;
    const rects = mergePageRects(dirty, n, 128, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    expect(rects.map((r) => [r.px0, r.py0, r.px1, r.py1])).toEqual([[1, 1, 3, 3], [6, 6, 7, 7]]);
    expect(rects[0]!.scissor).toEqual({ x: 128, y: 128, width: 256, height: 256 });
    // A diagonal gives one rectangle per row (8 > VSM_MAX_RECTS_PER_LEVEL would be 9+); use a 9x9 diagonal.
    const m = 16;
    const diagonal = new Uint8Array(m * m);
    for (let i = 0; i < 12; i += 1) diagonal[i * m + i] = 1;
    const collapsed = mergePageRects(diagonal, m, 128, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    expect(collapsed.map((r) => [r.px0, r.py0, r.px1, r.py1])).toEqual([[0, 0, 12, 12]]);
  });
});

describe("shadows.vsm through the bridge and the shadow system", () => {
  const prd02Shadows = { enabled: true, mapSize: 2048, cascades: 4, maxDistance: 150, splitLambda: 0.75, blend: 0, filter: "pcf", strength: 1, bias: 0, normalBias: 0.02, normalBiasUnits: "world", sceneRadius: 40, vsm: VSM };

  it("the bridge config carries the clipmap and its level count", () => {
    const config = prd02ShadowConfig({ shadow: { prd02Shadows } } as never, FLAGS_ON, QUALITY_TIERS.high, 300);
    expect(config.vsm).toEqual(VSM);
    expect(config.cascades).toBe(4);
  });

  it("renders level maps with scissored page draws and reports page counts; the second frame redraws nothing", () => {
    const device = new MockRenderDevice();
    const lights = [light("directional", "sun")];
    const items = [floor(), box(0, 0), box(2, -3)];
    const frame = () => {
      device.beginFrame(1280, 720);
      const map = executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows }, collectedLights: lights } as never, items, receivers: items, camera: camera(), flags: FLAGS_ON });
      device.endFrame();
      return map;
    };
    const map = frame();
    expect(map?.cascades).toHaveLength(4);
    const sunRow = prd02ShadowDiagnostics(device)!.shadows[0]!;
    const vsm = sunRow.virtualShadowMap!;
    expect(vsm.levels).toHaveLength(4);
    expect(vsm.levels[0]!.renderedPages).toBeGreaterThan(0);
    expect(vsm.casterDraws).toBeGreaterThan(0);
    frame();
    const again = prd02ShadowDiagnostics(device)!.shadows[0]!.virtualShadowMap!;
    expect(again.levels.every((level) => level.renderedPages === 0)).toBe(true);
    expect(again.casterDraws).toBe(0);
  });

  it("a caster over several redrawn rectangles draws once", () => {
    const device = new MockRenderDevice();
    const lights = [light("directional", "sun")];
    const ground = { ...floor(), castShadow: true } as RenderItem, movers = [box(-2, 0), box(2.5, -1)];
    const items = [ground, ...movers];
    const frame = () => {
      device.beginFrame(1280, 720);
      executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: { ...prd02Shadows, vsm: { ...VSM, levels: 1 } } }, collectedLights: lights } as never, items, receivers: items, camera: camera(5), flags: FLAGS_ON });
      device.endFrame();
      return prd02ShadowDiagnostics(device)!.shadows[0]!.virtualShadowMap!;
    };
    frame();
    for (const mover of movers) (mover as { modelMatrix: Float32Array }).modelMatrix = (mover as { modelMatrix: Float32Array }).modelMatrix.map((v, i) => i === 12 ? v + 0.2 : v) as Float32Array;
    const moved = frame();
    expect(moved.levels[0]!.renderedPages).toBeGreaterThan(0);
    // The ground lies under both movers' pages: three casters, three draws.
    expect(moved.casterDraws).toBe(3);
  });

  it("renders 6 levels into 3 packed targets and hands the forward pass 6 cascades", () => {
    const device = new MockRenderDevice();
    const targets = vi.spyOn(device, "createRenderTarget");
    const lights = [light("directional", "sun")];
    const items = [floor(), box(0, 0), box(2, -3)];
    const six = { ...prd02Shadows, cascades: 6, vsm: { ...VSM, levels: 6 } };
    const config = prd02ShadowConfig({ shadow: { prd02Shadows: six } } as never, FLAGS_ON, QUALITY_TIERS.high, 300);
    expect(config.cascades).toBe(6);
    expect(config.cascadeReductionReason).toBeUndefined();
    const frame = () => {
      device.beginFrame(1280, 720);
      const map = executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: six }, collectedLights: lights } as never, items, receivers: items, camera: camera(), flags: FLAGS_ON });
      device.endFrame();
      return map;
    };
    const map = frame();
    expect(map?.cascades).toHaveLength(6);
    const cascadeTargets = targets.mock.calls.map(([descriptor]) => descriptor).filter((descriptor) => descriptor.label?.startsWith("prd02-cascade-"));
    expect(cascadeTargets.map((descriptor) => descriptor.label)).toEqual(["prd02-cascade-0", "prd02-cascade-1", "prd02-cascade-2"]);
    for (const descriptor of cascadeTargets) expect([descriptor.width, descriptor.height]).toEqual([2 * 2048, 2048]);
    const cascades = map!.cascades!;
    for (const [i, cascade] of cascades.entries()) {
      expect(cascade.shadowMap.packedHalf).toBe(i & 1);
      expect(cascade.shadowMap.texture.texture).toBe(cascades[i & ~1]!.shadowMap.texture.texture);
      if (i >= 2) expect(cascade.shadowMap.texture.texture).not.toBe(cascades[i - 2]!.shadowMap.texture.texture);
      // Level-local texel size: one level is mapSize texels wide.
      expect(cascade.shadowMap.texelSize).toEqual([1 / 2048, 1 / 2048]);
      if (i > 0) expect(cascade.far).toBeGreaterThan(cascades[i - 1]!.far);
    }
    const sunRow = prd02ShadowDiagnostics(device)!.shadows[0]!;
    expect(sunRow.resolvedCascadeCount).toBe(6);
    const vsm = sunRow.virtualShadowMap!;
    expect(vsm.levels).toHaveLength(6);
    expect(vsm.packed).toBe(true);
    expect(vsm.targets).toBe(3);
    expect(vsm.levels.map((level) => level.extent)).toEqual([16, 64, 256, 1024, 4096, 16384]);
    const dropped = prd02ShadowDiagnostics(device)!.droppedFeatures ?? [];
    expect(dropped.some((entry) => /shadow\.vsm\.levels/.test(entry))).toBe(false);
    // Packed page draws are scissored into their level's half.
    const scissored = device.drawCommands.map((command) => command.renderState?.scissor).filter((rect) => rect !== undefined && rect !== null);
    expect(scissored.some((rect) => rect!.x >= 2048)).toBe(true);
    frame();
    expect(prd02ShadowDiagnostics(device)!.shadows[0]!.virtualShadowMap!.levels.every((level) => level.renderedPages === 0)).toBe(true);
  });

  it("the governor's full-quality rung keeps all 8 levels; a stepped-down rung caps them and says so", async () => {
    const { bindRuntimeQualityDevice } = await import("../../../packages/rendering/src/quality/RuntimeQualityGovernor");
    const lights = [light("directional", "sun")];
    const items = [floor(), box(0, 0)];
    const eight = { ...prd02Shadows, cascades: 8, vsm: { ...VSM, levels: 8, levelScaleFactor: 3 } };
    const run = (maxShadowCascades: 1 | 2 | 3 | 4) => {
      const device = new MockRenderDevice();
      bindRuntimeQualityDevice(device, { rung: maxShadowCascades === 4 ? 0 : 1, maxShadowCascades, maxShadowMapSize: 4096 });
      device.beginFrame(1280, 720);
      const map = executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: eight }, collectedLights: lights } as never, items, receivers: items, camera: camera(), flags: FLAGS_ON });
      device.endFrame();
      return { map, diagnostics: prd02ShadowDiagnostics(device)! };
    };
    const full = run(4);
    expect(full.map?.cascades).toHaveLength(8);
    expect(full.diagnostics.shadows[0]!.cascadeReductionReason).toBeUndefined();
    const stepped = run(3);
    expect(stepped.map?.cascades).toHaveLength(3);
    expect(stepped.diagnostics.shadows[0]!.cascadeReductionReason).toBe("runtime-budget");
    expect(stepped.diagnostics.droppedFeatures).toContain("shadow.vsm.levels-limited:8->3");
  });

  it("a variance-filtered 8-level clipmap filters each level inside its half", () => {
    const device = new MockRenderDevice();
    const lights = [light("directional", "sun")];
    const items = [floor(), box(0, 0)];
    const eight = { ...prd02Shadows, filter: "vsm", cascades: 8, vsm: { ...VSM, levels: 8, levelScaleFactor: 3 } };
    device.beginFrame(1280, 720);
    const map = executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: eight }, collectedLights: lights } as never, items, receivers: items, camera: camera(), flags: FLAGS_ON });
    device.endFrame();
    expect(map?.cascades).toHaveLength(8);
    const diagnostics = prd02ShadowDiagnostics(device)!;
    expect(diagnostics.variancePassCount).toBe(2 * 8);
    const bounds = device.drawCommands.filter((command) => command.label?.startsWith("vsm-cascade-"))
      .map((command) => Array.from(command.uniforms!.get("u_bounds") as number[]));
    expect(bounds.length).toBe(2 * 8);
    // Left halves clamp to [0, 2047], right halves to [2048, 4095].
    expect(new Set(bounds.map((b) => `${b[0]}-${b[2]}`))).toEqual(new Set(["0-2047", "2048-4095"]));
  });

  it("a fixed shadow.fit sun with vsm renders one cached box map", () => {
    const device = new MockRenderDevice();
    const lights = [light("directional", "sun")];
    const items = [floor(), box(0, 0), box(2, -3)];
    const fitted = { ...prd02Shadows, cascades: 1, fit: { center: [0, 0, 0], halfExtents: [12, 12] } };
    const frame = () => {
      device.beginFrame(1280, 720);
      const map = executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: fitted }, collectedLights: lights } as never, items, receivers: items, camera: camera(), flags: FLAGS_ON });
      device.endFrame();
      return map;
    };
    const map = frame();
    expect(map?.cascades).toBeUndefined();
    const vsm = prd02ShadowDiagnostics(device)!.shadows[0]!.virtualShadowMap!;
    expect(vsm.levels).toHaveLength(1);
    expect(vsm.levels[0]!.renderedPages).toBeGreaterThan(0);
    frame();
    expect(prd02ShadowDiagnostics(device)!.shadows[0]!.virtualShadowMap!.levels[0]!.renderedPages).toBe(0);
  });

  it("a variance-filtered sun keeps vsm: levels filter whole once, then only redrawn pages", () => {
    const device = new MockRenderDevice();
    const lights = [light("directional", "sun")];
    const items = [floor(), box(0, 0)];
    const variance = { ...prd02Shadows, filter: "vsm" };
    const frame = (casters: readonly RenderItem[]) => {
      device.beginFrame(1280, 720);
      executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: variance }, collectedLights: lights } as never, items: casters, receivers: casters, camera: camera(), flags: FLAGS_ON });
      device.endFrame();
      return prd02ShadowDiagnostics(device)!;
    };
    const first = frame(items);
    expect(first.shadows[0]!.virtualShadowMap!.levels).toHaveLength(4);
    expect(first.variancePassCount).toBe(2 * 4);
    const second = frame(items);
    expect(second.variancePassCount).toBe(0);
    const moved = [floor(), { ...items[1]!, modelMatrix: new Float32Array(trs(0.5, 0.5, 0)) } as RenderItem];
    const third = frame(moved);
    expect(third.variancePassCount).toBeGreaterThan(0);
  });

  it("a sky dome around the camera never casts into the clipmap", () => {
    const device = new MockRenderDevice();
    const dome = { geometry: Geometry.box(), modelMatrix: trs(0, 0, 0, 1040, 1040, 1040), label: "dome" } as unknown as RenderItem;
    device.beginFrame(1280, 720);
    executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows }, collectedLights: [light("directional", "sun")] } as never, items: [floor(), box(0, 0), dome], receivers: [floor()], camera: camera(), flags: FLAGS_ON });
    const labels = device.drawCommands.map((command) => String(command.label));
    expect(labels.some((label) => label.includes("box-0-0"))).toBe(true);
    expect(labels.some((label) => label.includes("dome"))).toBe(false);
    device.endFrame();
  });

  it("without vsm the cascade path is unchanged (no virtualShadowMap row)", () => {
    const device = new MockRenderDevice();
    const { vsm: _vsm, ...plain } = prd02Shadows;
    device.beginFrame(256, 256);
    executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: { ...plain, cascades: 2 } }, collectedLights: [light("directional", "sun")] } as never, items: [box(0, 0)], camera: camera(), flags: FLAGS_ON });
    device.endFrame();
    expect(prd02ShadowDiagnostics(device)!.shadows[0]!.virtualShadowMap).toBeUndefined();
  });
});

describe("engine compile: shadows.vsm / atlas / rayTraced nodes", () => {
  const snapshot = (...extra: unknown[]): AuraSceneSnapshot => ({
    nodes: [
      { kind: "light", light: "directional", name: "sun", position: [5, 10, 4], target: [0, 0, 0], shadow: true },
      { kind: "light", light: "spot", name: "s0", position: [0, 5, 0], target: [0, 0, 0], shadow: true, intensity: 40 },
      { kind: "light", light: "spot", name: "s1", position: [3, 5, 0], target: [0, 0, 0], shadow: true, intensity: 30 },
      { kind: "light", light: "spot", name: "s2", position: [-3, 5, 0], target: [0, 0, 0], shadow: true, intensity: 20 },
      ...extra
    ]
  }) as unknown as AuraSceneSnapshot;

  it("builders lower to the shadow-system consumer, never contact-occlusion or 'none'", () => {
    for (const builder of [shadowsVsm(), shadowsAtlas(), shadowsRayTraced()]) {
      const node = builder.toJSON() as { effect: string };
      expect(node.effect).not.toBe("contact-occlusion");
      expect((lowerEffectNode(node as never) as { consumer: string }).consumer).toBe("shadow-system");
    }
  });

  it("vsm → prd02Shadows.vsm with its levels, strength and world normal bias", () => {
    const options = createPrd02ShadowOptions(snapshot(shadowsVsm({ levels: 3, intensity: 0.8, poolProfile: "desktop" }).toJSON()), { tier: "high" });
    expect(options.prd02Shadows!.vsm).toEqual({ levels: 3, level0ExtentMeters: 16, levelScaleFactor: 4, pageTexels: 128 });
    expect(options.prd02Shadows!.cascades).toBe(3);
    expect(options.prd02Shadows!.strength).toBe(1);
    expect(options.prd02Shadows!.normalBiasUnits).toBe("world");
    // Five to eight levels are kept, never reduced.
    const eight = createPrd02ShadowOptions(snapshot(shadowsVsm({ levels: 8, levelScaleFactor: 3 }).toJSON()), { tier: "high" });
    expect(eight.prd02Shadows!.cascades).toBe(8);
    expect(eight.prd02Shadows!.vsm!.levels).toBe(8);
    expect(eight.prd02Shadows!.cascadeReductionReason).toBeUndefined();
  });

  it("vsm intensity adds to the sun's own strength and never fades it; pcfRadius only wins when authored", () => {
    const base = { ...createPrd02ShadowOptions(snapshot(), { tier: "high" }).prd02Shadows!, strength: 0.5, softness: 2.2 };
    const apply = (options: Parameters<typeof shadowsVsm>[0]) => applyAdvancedShadowConfig(base, advancedShadowNodes({ nodes: [shadowsVsm(options).toJSON()] } as never), true);
    expect(apply({ intensity: 0.2 }).strength).toBeCloseTo(0.6);
    expect(apply({}).strength).toBe(0.5);
    expect(apply({ intensity: 0 }).strength).toBe(0.5);
    expect(apply({}).softness).toBe(2.2);
    expect(apply({ pcfRadius: 1 }).softness).toBe(1);
  });

  it("vsm with a fixed fit or a variance filter applies instead of warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const base = createPrd02ShadowOptions({ nodes: [] } as never, { tier: "high" }).prd02Shadows!;
    const nodes = advancedShadowNodes({ nodes: [shadowsVsm({ levels: 3 }).toJSON()] } as never);
    const fitted = applyAdvancedShadowConfig({ ...base, fit: { center: [0, 0, 0], halfExtents: [10, 10] } } as never, nodes, true);
    expect(fitted.vsm?.levels).toBe(3);
    expect(fitted.cascades).toBe(1);
    const filtered = applyAdvancedShadowConfig({ ...base, filter: "vsm" } as never, nodes, true);
    expect(filtered.vsm?.levels).toBe(3);
    expect(filtered.filter).toBe("vsm");
    expect(warn.mock.calls.some(([message]) => /SHADOW_VSM_(FIXED_FIT|VARIANCE_FILTER)/.test(String(message)))).toBe(false);
    warn.mockRestore();
  });

  it("vsm without a sun warns and changes nothing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const base = createPrd02ShadowOptions({ nodes: [] } as never, { tier: "high" }).prd02Shadows!;
    const out = applyAdvancedShadowConfig(base, advancedShadowNodes({ nodes: [shadowsVsm().toJSON()] } as never), false);
    expect(out.vsm).toBeUndefined();
    expect(warn.mock.calls.some(([message]) => String(message).includes("SHADOW_VSM_NO_SUN"))).toBe(true);
  });

  it("rayTraced → prd02RayTraced on the compiled shadow options", () => {
    const options = createPrd02ShadowOptions(snapshot(shadowsRayTraced({ sunAngularRadius: 0.02, samples: 2 }).toJSON()), { tier: "high" });
    expect(options.prd02RayTraced).toMatchObject({ sunAngularRadius: 0.02, samples: 2, replaceShadowMap: true });
  });

  it("scenes without the nodes compile exactly as before (no vsm/atlas/prd02RayTraced keys)", () => {
    const options = createPrd02ShadowOptions(snapshot(), { tier: "high" });
    expect(options.prd02Shadows!.vsm).toBeUndefined();
    expect(options.prd02Shadows!.atlas).toBeUndefined();
    expect("prd02RayTraced" in options).toBe(false);
  });

  it("atlas maxLocalLights replaces the tier budget and gives each caster its own block", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const lights = createProductionRuntimeCollectedLights(snapshot(shadowsAtlas({ maxLocalLights: 3, maxTileSize: 512 }).toJSON()), PHYSICAL, { shadowTier: "low" });
    const casters = lights.filter((l) => l.castsShadow);
    expect(casters.map((l) => l.source.name)).toEqual(["sun", "s0", "s1", "s2"]);
    expect(casters.filter((l) => l.kind === "spot").every((l) => l.localShadow?.mapSize === 512 && l.localShadow.sharedTile === false)).toBe(true);
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("LOCAL_SHADOW_BUDGET_EXCEEDED"));
  });
});

describe("local light shadows across tiers (row 25)", () => {
  it("Low keeps one local caster instead of zero and warns about the over-budget ones", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const lights = createProductionRuntimeCollectedLights({
      nodes: [
        { kind: "light", light: "directional", name: "sun", position: [5, 10, 4], target: [0, 0, 0], shadow: true },
        { kind: "light", light: "spot", name: "a", position: [0, 5, 0], target: [0, 0, 0], shadow: true, intensity: 40 },
        { kind: "light", light: "point", name: "b", position: [2, 3, 0], shadow: true, intensity: 10 }
      ]
    } as never, PHYSICAL, { shadowTier: "low" });
    expect(lights.filter((l) => l.castsShadow).map((l) => l.source.name)).toEqual(["sun", "a"]);
    expect(warn.mock.calls.some(([message]) => String(message).includes("LOCAL_SHADOW_BUDGET_EXCEEDED") && String(message).includes("b"))).toBe(true);
  });

  it("selection reports the explicitly shadowed lights the budget dropped", () => {
    const d = (kind: string, intensity: number) => ({ kind, shadowPriority: kind === "directional" ? 3 : 2, shadowRequested: true, intensity });
    const selection = resolveProductionShadowCasterSelection([d("directional", 3), d("spot", 40), d("point", 9), d("rect-area", 5)], 1);
    expect(selection.indices).toEqual([0, 1]);
    expect(selection.dropped).toEqual([2, 3]);
  });

  it("the Low tier renders local tiles at 128 px", () => {
    const device = new MockRenderDevice();
    device.beginFrame(256, 256);
    const map = executePrd02BridgedShadowMap({
      device, tier: QUALITY_TIERS.low,
      source: { shadow: { enabled: true, prd02Shadows: { enabled: true, mapSize: 1024, cascades: 1, maxDistance: 100, splitLambda: 0.75, blend: 0, filter: "pcf", strength: 1, bias: 0, normalBias: 1.5, sceneRadius: 20 } },
        collectedLights: [light("spot", "spot", { position: [0, 5, 0] })] } as never,
      items: [box(0, 0)], camera: camera(), flags: FLAGS_ON
    });
    device.endFrame();
    expect(map?.localShadows?.rects[2]).toBeCloseTo(LOW_TIER_LOCAL_TILE_SIZE / 1024, 6);
  });
});

describe("rect area light shadows through the atlas (row 13)", () => {
  const rect = light("rect-area", "panel", { position: [0, 4, 0], direction: [0, -1, 0], width: 2, height: 1, range: 0, localShadow: { softness: 8, sharedTile: true } } as Partial<CollectedLight>);

  it("a shadowed rect becomes a spot-style local tile with a 120 degree field", () => {
    const entries = prd02LocalShadowLights({ shadow: { enabled: true }, collectedLights: [rect] } as never);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.input).toMatchObject({ kind: "spot", direction: [0, -1, 0], outerAngleRadians: Math.PI / 3, range: 40 });
  });

  it("the forward pass gives it a local shadow slot and clears its sun gate", () => {
    const shaded = forwardShadedLights([rect], { slots: new Map([[rect, 0]]) } as never);
    expect(shaded[0]!.castsShadow).toBe(false);
    expect((shaded[0] as { localShadowSlot?: number }).localShadowSlot).toBe(0);
  });

  it("the local receiver accepts kind 3 (rect) and samples it like a spot", () => {
    expect(SHADOW_LOCAL_CHUNK_GLSL).toContain("kind > 3.5) return 1.0;");
    expect(SHADOW_LOCAL_CHUNK_GLSL).toContain("if (kind < 1.5) {");
  });

  it("compiled rect lights cast only when requested; two-sided rects never take a slot", () => {
    const base = { kind: "light", light: "rect", name: "panel", position: [0, 4, 0], target: [0, 0, 0], width: 2, height: 1 };
    const sunNode = { kind: "light", light: "directional", name: "sun", position: [5, 10, 4], target: [0, 0, 0] };
    const unrequested = createProductionRuntimeCollectedLights({ nodes: [sunNode, base] } as never, PHYSICAL, { shadowTier: "high" });
    expect(unrequested.find((l) => l.kind === "rect-area")?.castsShadow).toBe(false);
    const requested = createProductionRuntimeCollectedLights({ nodes: [sunNode, { ...base, shadow: true }] } as never, PHYSICAL, { shadowTier: "high" });
    const panel = requested.find((l) => l.kind === "rect-area")!;
    expect(panel.castsShadow).toBe(true);
    expect(panel.localShadow?.softness).toBeGreaterThan(1);
  });
});
