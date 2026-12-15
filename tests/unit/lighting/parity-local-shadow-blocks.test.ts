/**
 * three.js r187 parity, step 9: point-light shadows for more than one light.
 *
 * Before, a point light took six of the six local shadow slots, so a second shadowed point light was dropped. With
 * `lighting.maxShadowedLights` each local light gets one slot: a point light's six cube faces share one 3 x 2 atlas
 * block (`shadows/LocalShadowBlocks.ts`) and the receiver turns the fragment into the face's view space.
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { AuraLightNode, AuraSceneSnapshot } from "@aura3d/engine";
import { PerspectiveCamera, identityMat4 } from "@aura3d/scene";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { executePrd02BridgedShadowMap, LOCAL_SHADOW_BLOCK_PLAN_MARKER } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { collectShadowSystemLights } from "../../../packages/rendering/src/shadows/Prd02ShadowsContributor";
import { cubeFaceOf, cubeFaceView, localShadowClipPlanes, planLocalShadowBlocks, type LocalShadowBlockLight } from "../../../packages/rendering/src/shadows/LocalShadowBlocks";
import { buildCascadeCasterCullEntries, cullCastersPerLocalTile } from "../../../packages/rendering/src/shadows/ShadowSystem";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createProductionRuntimeCollectedLights, resolveLocalShadowSettings, resolveMaxLocalShadowLights, withLocalShadowLightBudget } from "../../../packages/engine/src/agent-api/compiler/observations";

const FLAGS_ON = resolveQrFlags({ options: { A3D_QR_LIGHTING: true } });
const PHYSICAL = resolveQrFlags({ options: { A3D_QR_COMPILER: true, A3D_QR_LIGHTING: true } });
const BASE = resolveQrFlags({ options: ["none"] });
afterEach(() => setRendererQrFlags(BASE));

const point = (lightIndex: number, position: readonly [number, number, number], size = 256): LocalShadowBlockLight =>
  ({ lightIndex, kind: "point", size, position, direction: [0, -1, 0], range: 20 });

function transform(m: Float32Array, p: readonly [number, number, number]): [number, number, number, number] {
  return [0, 1, 2, 3].map((r) => m[r]! * p[0] + m[4 + r]! * p[1] + m[8 + r]! * p[2] + m[12 + r]!) as [number, number, number, number];
}

describe("local shadow block plan", () => {
  it("two point lights take one slot each, six face draws each, in separate 3 x 2 blocks", () => {
    const plan = planLocalShadowBlocks([point(0, [-3, 3, 0]), point(1, [3, 3, 0])]);
    expect(plan.slots.map((slot) => [slot.lightIndex, slot.kind])).toEqual([[0, "cube"], [1, "cube"]]);
    expect(plan.tiles).toHaveLength(12);
    expect(plan.dropped).toEqual([]);
    for (const slot of plan.slots) expect([slot.rect.width, slot.rect.height]).toEqual([768, 512]);
    const [a, b] = plan.slots;
    const overlap = a!.rect.x < b!.rect.x + b!.rect.width && b!.rect.x < a!.rect.x + a!.rect.width
      && a!.rect.y < b!.rect.y + b!.rect.height && b!.rect.y < a!.rect.y + a!.rect.height;
    expect(overlap).toBe(false);
    for (const slot of plan.slots) expect(slot.rect.x + slot.rect.width <= plan.atlasSize && slot.rect.y + slot.rect.height <= plan.atlasSize).toBe(true);
  });

  it("each face tile sits in its cell of the block, faces 0..2 on the first row and 3..5 on the second", () => {
    const plan = planLocalShadowBlocks([point(0, [0, 3, 0])]);
    const rect = plan.slots[0]!.rect;
    for (const tile of plan.tiles) {
      expect(tile.scissor).toEqual({ x: rect.x + (tile.face % 3) * 256, y: rect.y + Math.floor(tile.face / 3) * 256, width: 256, height: 256 });
    }
  });

  it("the atlas grows to hold six point lights and drops the seventh", () => {
    const lights = Array.from({ length: 7 }, (_, index) => point(index, [index, 3, 0], 512));
    const plan = planLocalShadowBlocks(lights);
    expect(plan.slots).toHaveLength(6);
    expect(plan.tiles).toHaveLength(36);
    expect(plan.dropped).toEqual([6]);
    expect(plan.atlasSize).toBe(4096);
  });

  it("a spot tile larger than a third of the atlas is clamped to whole texels (2048 and 4096 used to give 1365.33)", () => {
    for (const size of [2048, 4096]) {
      const spot: LocalShadowBlockLight = { lightIndex: 0, kind: "spot", size, position: [0, 4, 0], direction: [0, -1, 0], range: 20 };
      const plan = planLocalShadowBlocks([spot]);
      const rect = plan.slots[0]!.rect;
      for (const value of [rect.x, rect.y, rect.width, rect.height]) expect(Number.isInteger(value)).toBe(true);
      for (const tile of plan.tiles) for (const value of Object.values(tile.allocation).filter((v) => typeof v === "number")) expect(Number.isInteger(value)).toBe(true);
    }
  });

  it("the slot matrix applied to the face-view vector equals the matrix the face was drawn with", () => {
    const position = [1.5, 2, -0.5] as const;
    const plan = planLocalShadowBlocks([point(0, position)]);
    const slot = plan.slots[0]!;
    const directions: (readonly [number, number, number])[] = [[4, 1, 0.5], [-3, 0.2, 1], [0.3, 5, -1], [1, -4, 2], [0.5, 1, 6], [-1, 2, -7], [2, 2, 1.9]];
    for (const direction of directions) {
      const face = cubeFaceOf(direction);
      const world: [number, number, number] = [position[0] + direction[0], position[1] + direction[1], position[2] + direction[2]];
      const drawn = transform(plan.tiles[face]!.viewProjection, world);
      const sampled = transform(slot.matrix, cubeFaceView(direction, face));
      for (let i = 0; i < 4; i += 1) expect(sampled[i]).toBeCloseTo(drawn[i]!, 4);
      // The receiver lands inside the face it selected.
      expect(drawn[0] / drawn[3]).toBeGreaterThanOrEqual(0);
      expect(drawn[0] / drawn[3]).toBeLessThanOrEqual(1);
      expect(drawn[1] / drawn[3]).toBeGreaterThanOrEqual(0);
      expect(drawn[1] / drawn[3]).toBeLessThanOrEqual(1);
    }
  });

  it("projects a rectangular spot onto the requested edges and reports actual clamped dimensions", () => {
    const spot = { ...point(0, [0, 0, 0]), kind: "spot" as const, direction: [0, 0, -1] as const,
      size: 1280, height: 640, outerAngleRadians: 0.8, focus: 0.5, near: 6, far: 10 };
    const { slots, tiles } = planLocalShadowBlocks([spot], { maxAtlasSize: 768 });
    expect(slots[0]).toMatchObject({ near: 6, far: 10, clamped: true, fov: 0.8, rect: { width: 768, height: 384 } });
    expect(tiles[0]!.scissor).toEqual(slots[0]!.rect);
    const [x, y, z, w] = transform(slots[0]!.matrix, [12 * Math.tan(0.4), 6 * Math.tan(0.4), -6]);
    expect(x / w).toBeCloseTo(1, 6);
    expect(y / w).toBeCloseTo(1, 6);
    expect(z / w).toBeCloseTo(0, 6);
    const far = transform(slots[0]!.matrix, [0, 0, -10]);
    expect(far[2] / far[3]).toBeCloseTo(1, 6);
    expect(planLocalShadowBlocks([spot]).slots[0]!.texelScale).toBeCloseTo(2 * Math.tan(0.4) / 640, 8);
  });

  it("a spot light keeps one tile whose matrix takes world positions", () => {
    const plan = planLocalShadowBlocks([{ lightIndex: 0, kind: "spot", size: 512, position: [0, 6, 0], direction: [0, -1, 0], range: 12, outerAngleRadians: 0.5 }, point(1, [3, 3, 0])]);
    expect(plan.slots.map((slot) => slot.kind)).toEqual(["spot", "cube"]);
    expect(plan.tiles).toHaveLength(7);
    expect(plan.slots[0]!.matrix).toBe(plan.tiles[0]!.viewProjection);
    expect(plan.slots[0]!.texelScale).toBeCloseTo((2 * Math.tan(0.5)) / 512, 8);
  });

  it("focus narrows a spot's shadow camera to a fraction of its cone", () => {
    const spot = (focus?: number): LocalShadowBlockLight => ({ lightIndex: 0, kind: "spot", size: 512, position: [0, 8, 0], direction: [0, -1, 0], range: 30, outerAngleRadians: 0.5, ...(focus === undefined ? {} : { focus }) });
    const full = planLocalShadowBlocks([spot()]).slots[0]!;
    const half = planLocalShadowBlocks([spot(0.5)]).slots[0]!;
    expect(full.texelScale).toBeCloseTo((2 * Math.tan(0.5)) / 512, 8);
    expect(half.texelScale).toBeCloseTo((2 * Math.tan(0.25)) / 512, 8);
    // A point 0.4 rad off the axis is inside the full cone's map and outside the focused one.
    const point: [number, number, number] = [7 * Math.tan(0.4), 1, 0];
    const inside = (slot: typeof full): boolean => {
      const clip = transform(slot.matrix, point);
      const u = clip[0] / clip[3];
      const v = clip[1] / clip[3];
      return u >= 0 && u <= 1 && v >= 0 && v <= 1;
    };
    expect(inside(full)).toBe(true);
    expect(inside(half)).toBe(false);
    // Values outside (0, 1] are ignored by the planner (the engine rejects them before they get here).
    expect(planLocalShadowBlocks([spot(3)]).slots[0]!.texelScale).toBeCloseTo(full.texelScale, 8);
  });

  it("shadow camera planes: authored near and far win, the range is the default far, 500 for an unbounded light", () => {
    expect(localShadowClipPlanes({ range: 20 })).toEqual({ near: 0.1, far: 20 });
    expect(localShadowClipPlanes({ range: 0 })).toEqual({ near: 0.5, far: 500 });
    expect(localShadowClipPlanes({ range: 20, near: 0.25, far: 8 })).toEqual({ near: 0.25, far: 8 });
  });
});

describe("per-tile caster culling", () => {
  const box = (label: string, x: number, y: number, z: number): RenderItem => ({
    geometry: Geometry.box(), modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1], label
  }) as unknown as RenderItem;

  it("a caster is drawn only into the cube faces it can reach", () => {
    const plan = planLocalShadowBlocks([point(0, [0, 0, 0])]);
    const casters = [box("east", 6, 0, 0), box("below", 0, -6, 0), box("far", 60, 0, 0)];
    const lists = cullCastersPerLocalTile(plan.tiles, [{ shadowIndex: 0, kind: "point", position: [0, 0, 0], direction: [0, -1, 0], range: 20, far: 20 }], buildCascadeCasterCullEntries(casters));
    const labels = lists.map((list) => list.map((item) => item.label));
    expect(labels[0]).toEqual(["east"]);
    expect(labels[1]).toEqual([]);
    expect(labels[3]).toEqual(["below"]);
    expect(labels[2]).toEqual([]);
    expect(labels.flat()).not.toContain("far");
    // Six faces of three casters would be 18 draws without culling; two remain.
    expect(labels.flat()).toHaveLength(2);
  });
});

describe("the bridge plans blocks for lights with per-light shadow settings", () => {
  function light(name: string, position: readonly [number, number, number], localShadow?: CollectedLight["localShadow"]): CollectedLight {
    return {
      kind: "point", color: [1, 1, 1], intensity: 40, position, direction: [0, -1, 0], range: 20, spotAngle: 0, penumbra: 0,
      castsShadow: true, layerMask: 1, source: { id: name, name, visible: true }, ...(localShadow ? { localShadow } : {})
    } as unknown as CollectedLight;
  }
  function bridge(lights: readonly CollectedLight[]) {
    const device = new MockRenderDevice();
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 1, near: 0.1, far: 80 });
    camera.transform.setPosition(0, 12, 24);
    camera.updateCameraMatrices();
    const source = { shadow: { enabled: true, prd02Shadows: { enabled: true, mapSize: 1024, cascades: 1, maxDistance: 150, splitLambda: 0.75, blend: 0.1, filter: "pcf", strength: 1, bias: 0, normalBias: 1.5, sceneRadius: 20 } }, collectedLights: lights } as never;
    device.beginFrame(256, 256);
    const map = executePrd02BridgedShadowMap({ device, source, items: [{ geometry: Geometry.triangle(), modelMatrix: identityMat4(), label: "caster" } as RenderItem], camera, flags: FLAGS_ON });
    device.endFrame();
    return map!.localShadows!;
  }

  it("two point lights both get a slot, and the frame is marked as a block plan", () => {
    const a = light("a", [-3, 3, 0], {});
    const b = light("b", [3, 3, 0], { mapSize: 256 });
    const local = bridge([a, b]);
    expect([local.slots.get(a), local.slots.get(b)]).toEqual([0, 1]);
    expect(local.texelScale[LOCAL_SHADOW_BLOCK_PLAN_MARKER]).toBe(1);
    expect(local.texelScale[0]).toBeCloseTo(2 / 512, 8);
    expect(local.texelScale[1]).toBeCloseTo(2 / 256, 8);
    // The second light's block is 3 x 2 faces of its own map size.
    expect(local.rects[6]! * local.atlasSize).toBeCloseTo(768, 3);
    expect(local.rects[7]! * local.atlasSize).toBeCloseTo(512, 3);
  });

  it("packs distinct hard and quality filters on a shared nearest-comparison atlas", () => {
    const a = light("a", [-3, 3, 0], { filter: "hard", bias: 0 });
    const b = light("b", [3, 3, 0], { filter: "pcf", softness: 4, filterQuality: "quality", normalBiasUnits: "world" });
    const local = bridge([a, b]);
    expect(local.texelScale[7]).toBe(1);
    expect(local.texture?.sampler.minFilter).toBe("nearest");
    expect(local.receivers?.[3]).toBe(4 + 1);
    expect(local.receivers?.[7]).toBe(4 * (4 * 512 + 1) + 2);
  });

  it("without per-light settings the tile plan is unchanged: the first point light fills the atlas", () => {
    const a = light("a", [-3, 3, 0]);
    const b = light("b", [3, 3, 0]);
    const local = bridge([a, b]);
    expect(local.slots.get(a)).toBe(0);
    expect(local.slots.has(b)).toBe(false);
    expect(local.texelScale[LOCAL_SHADOW_BLOCK_PLAN_MARKER]).toBe(0);
    expect(local.atlasSize).toBe(1024);
  });
});

describe("the lookup-chunk pass keeps the tile plan", () => {
  it("strips the block plan from lights with per-light settings, because its shader reads one tile per face", () => {
    const lamp = { kind: "point", color: [1, 1, 1], intensity: 40, position: [0, 3, 0], direction: [0, -1, 0], range: 20, spotAngle: 0, penumbra: 0, castsShadow: true, layerMask: 1, source: { id: "lamp", name: "lamp", visible: true }, localShadow: { mapSize: 1024 } } as unknown as CollectedLight;
    const { localLights } = collectShadowSystemLights({ source: { collectedLights: [lamp] } } as never);
    expect(localLights).toHaveLength(1);
    expect(localLights[0]!.cubeBlock).toBe(false);
    expect(localLights[0]!.size).toBe(1024);
  });
});

describe("the generated receiver samples a cube block", () => {
  it("the local shadow chunk reads the block marker and remaps the face inside the slot rect", () => {
    const fragment = generateProgramImpl(normalizeProgramFeatures({
      lighting: "lit", lights: { dir: 0, point: 2, spot: 0, rect: 0, clustered: false, hemisphere: false },
      shadows: { cascades: 0, pcfTaps: 4, localShadows: 6, contact: false }
    }), { flags: resolveQrFlags({ options: ["A3D_QR_CORE", "A3D_QR_LIGHTING"] }) }).fragment;
    expect(fragment).toContain("u_localShadowTexelScale[1].z > 0.5");
    expect(fragment).toContain("a3dLocalCubeFaceView(point - lightPosition, face)");
  });
});

describe("lighting.maxShadowedLights", () => {
  const snapshot = (nodes: readonly AuraLightNode[]): AuraSceneSnapshot => ({
    schema: "aura3d-scene-snapshot/1.0", background: "#000000", camera: { mode: "orbit", position: [0, 2, 5], target: [0, 0, 0] },
    nodes: nodes as never, diagnostics: { enabled: false }
  });
  const lamp = (x: number, shadow: unknown = true) => ({ kind: "light", light: "point", intensity: 5, distance: 20, position: [x, 2, 0], shadow }) as unknown as AuraLightNode;
  const lamps = [lamp(0), lamp(1), lamp(2), lamp(3, { mapSize: 1024, camera: { near: 0.2, far: 9 } }), lamp(4)];

  it("unset: the quality tier caps the local casters and no light carries per-light settings", () => {
    const lights = createProductionRuntimeCollectedLights(snapshot(lamps), PHYSICAL, { shadowTier: "high" });
    expect(lights.filter((light) => light.castsShadow)).toHaveLength(2);
    expect(lights.some((light) => light.localShadow !== undefined)).toBe(false);
  });

  it("set: that many spot and point lights cast, each with its own map size and camera planes", () => {
    const lights = createProductionRuntimeCollectedLights(snapshot(lamps), PHYSICAL, { shadowTier: "high", maxLocalShadowLights: 4 });
    const casters = lights.filter((light) => light.castsShadow);
    expect(casters).toHaveLength(4);
    expect(casters.every((light) => light.localShadow !== undefined)).toBe(true);
    expect(lights[3]!.localShadow).toEqual({ mapSize: 1024, near: 0.2, far: 9 });
    expect(lights[0]!.localShadow).toEqual({});
    expect(lights[4]!.castsShadow).toBe(false);
  });

  it("a light that sets shadow.camera carries its own settings without the app option", () => {
    const own = lamp(0, { camera: { near: 0.3, far: 7 }, mapSize: 1024 });
    const lights = createProductionRuntimeCollectedLights(snapshot([own, lamp(1)]), PHYSICAL, { shadowTier: "high" });
    expect(lights[0]!.localShadow).toEqual({ mapSize: 1024, near: 0.3, far: 7 });
    // The other caster has no settings of its own; a size request alone opts in.
    expect(lights[1]!.castsShadow).toBe(true);
    expect(lights[1]!.localShadow).toBeUndefined();
    const sized = createProductionRuntimeCollectedLights(snapshot([lamp(0, { mapSize: 2048 })]), PHYSICAL, { shadowTier: "high" });
    expect(sized[0]!.localShadow).toEqual({ mapSize: 2048 });
    expect(resolveLocalShadowSettings({ mapSize: [720, 360], intensity: 2, bias: -0.05, normalBias: 0.01, normalBiasUnits: "world" }))
      .toEqual({ mapSize: 720, mapHeight: 360, intensity: 1, bias: -0.05, normalBias: 0.01, normalBiasUnits: "world" });
    expect(() => resolveLocalShadowSettings({ mapSize: [0, 256] })).toThrow(/SHADOW_MAP_SIZE_INVALID/);
  });

  it("caps the budget at six, rejects a value that is not a whole number >= 0, and rejects an invalid shadow camera", () => {
    expect(resolveMaxLocalShadowLights(undefined)).toBeUndefined();
    expect(resolveMaxLocalShadowLights(6)).toBe(6);
    // The option was accepted and unread before: a larger value keeps mounting and is capped at the six slots.
    expect(resolveMaxLocalShadowLights(12)).toBe(6);
    expect(resolveMaxLocalShadowLights(0)).toBe(0);
    for (const bad of [-1, 2.5, Number.NaN, "4"]) expect(() => resolveMaxLocalShadowLights(bad)).toThrow(/MAX_SHADOWED_LIGHTS_INVALID/);
    expect(() => resolveLocalShadowSettings({ camera: { near: 5, far: 2 } })).toThrow(/SHADOW_CAMERA_INVALID/);
    expect(() => resolveLocalShadowSettings({ camera: { far: -1 } })).toThrow(/SHADOW_CAMERA_INVALID/);
    expect(resolveLocalShadowSettings({ camera: { focus: 0.5 } })).toEqual({ focus: 0.5 });
    expect(() => resolveLocalShadowSettings({ camera: { focus: 1.5 } })).toThrow(/SHADOW_CAMERA_INVALID/);
  });
});

describe("the mount passes lighting.maxShadowedLights as a scoped budget", () => {
  const snapshot = (nodes: readonly AuraLightNode[]): AuraSceneSnapshot => ({
    schema: "aura3d-scene-snapshot/1.0", background: "#000000", camera: { mode: "orbit", position: [0, 2, 5], target: [0, 0, 0] },
    nodes: nodes as never, diagnostics: { enabled: false }
  });
  const lamps = [0, 1, 2].map((x) => ({ kind: "light", light: "point", intensity: 5, distance: 20, position: [x, 2, 0], shadow: true }) as unknown as AuraLightNode);
  const casters = (options?: Parameters<typeof createProductionRuntimeCollectedLights>[2]) =>
    createProductionRuntimeCollectedLights(snapshot(lamps), PHYSICAL, { shadowTier: "high", ...options }).filter((light) => light.castsShadow).length;

  it("applies inside the scope, is gone after it, and an explicit option wins", () => {
    expect(withLocalShadowLightBudget(3, () => casters())).toBe(3);
    expect(casters()).toBe(2);
    expect(withLocalShadowLightBudget(3, () => casters({ maxLocalShadowLights: 1 }))).toBe(1);
    expect(withLocalShadowLightBudget(undefined, () => casters())).toBe(2);
    expect(withLocalShadowLightBudget(9, () => casters())).toBe(3);
    expect(() => withLocalShadowLightBudget(-2, () => casters())).toThrow(/MAX_SHADOWED_LIGHTS_INVALID/);
    expect(casters()).toBe(2);
  });
});
