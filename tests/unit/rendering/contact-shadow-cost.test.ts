/**
 * What `effects.contactShadows()` leaves out of its own camera depth when only spot and point lights are marched:
 * surfaces no marched light reaches, and the single draws of participants that have not moved for a while.
 */
import { describe, expect, it } from "vitest";
import { PerspectiveCamera, SpotLight } from "@aura3d/scene";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { collectLight } from "../../../packages/rendering/src/LightCollector";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import { packContactVolumes, type ContactLightVolume } from "../../../packages/rendering/src/passes/ContactShadowPass";
import { contactBlockerReach, contactDepthItemReached, createPrd02ContactShadowsContributor } from "../../../packages/rendering/src/passes/Prd02ContactShadowsContributor";
import { ContactStaticDepth, CONTACT_STATIC_STILL_FRAMES } from "../../../packages/rendering/src/shadows/ContactStaticDepth";

const material = new UnlitMaterial({ name: "m", color: [1, 1, 1, 1] });
const cube = Geometry.litCube(1);
const at = (x: number, y: number, z: number, extra: Partial<RenderItem> = {}): RenderItem =>
  ({ label: `${x},${y},${z}`, geometry: cube, material, modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]), ...extra });

const EYE = [0, 2, 10] as const;
function viewProjection(): Float32Array {
  const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 2, near: 0.1, far: 60 });
  camera.transform.setPosition(...EYE);
  camera.updateCameraMatrices();
  return Float32Array.from(camera.viewProjectionMatrix);
}
/** Straight down from 8 m: a disc of about 3.1 m on the floor. */
const DOWN: ContactLightVolume = { position: [0, 8, 0], range: 20, cone: { direction: [0, -1, 0], halfAngle: 0.37 } };

describe("surfaces no marched light reaches", () => {
  const reach = contactBlockerReach(0.5, viewProjection(), EYE, 640, 360)!;

  it("keeps what is inside the cone and what can stand in front of it, drops what is beside or behind it", () => {
    expect(contactDepthItemReached(at(0, 0.5, 0), [DOWN], reach)).toBe(true);
    expect(contactDepthItemReached(at(2.8, 0, 0), [DOWN], reach)).toBe(true);
    // Half a metre in front of the lit disc, on the camera's side: it can hide a lit receiver's march point.
    expect(contactDepthItemReached(at(0, 0, 4.2), [DOWN], reach)).toBe(true);
    // The same distance behind the disc: moving away from the camera only leaves it farther behind.
    expect(contactDepthItemReached(at(0, 0, -4.6), [DOWN], reach)).toBe(false);
    expect(contactDepthItemReached(at(6, 0, 0), [DOWN], reach)).toBe(false);
    // Above the narrow end of the cone.
    expect(contactDepthItemReached(at(2.5, 6, 0), [DOWN], reach)).toBe(false);
  });

  it("any one of several lights keeps an item; a light without a cone keeps everything in its range", () => {
    const point: ContactLightVolume = { position: [6, 1, 0], range: 2 };
    expect(contactDepthItemReached(at(6, 0, 0), [DOWN, point], reach)).toBe(true);
    expect(contactDepthItemReached(at(14, 0, 0), [DOWN, point], reach)).toBe(false);
    expect(contactDepthItemReached(at(14, 0, 0), [{ ...point, range: Infinity }], reach)).toBe(true);
  });

  it("never drops a skinned or morphed item, and gives no reach for an orthographic matrix", () => {
    expect(contactDepthItemReached(at(30, 0, 0, { morphTargets: [] as never }), [DOWN], reach)).toBe(true);
    expect(contactDepthItemReached(at(30, 0, 0, { skinning: {} as never }), [DOWN], reach)).toBe(true);
    expect(contactBlockerReach(0.5, [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, -0.1, 0, 0, 0, 0, 1], EYE, 640, 360)).toBeUndefined();
  });

  it("agrees with a dense search for blockers over random boxes (nothing it drops could have been used)", () => {
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const inCone = (p: readonly number[]) => {
      const x = p[0]! - DOWN.position[0], y = p[1]! - DOWN.position[1], z = p[2]! - DOWN.position[2], d = Math.hypot(x, y, z);
      return d <= DOWN.range && -y >= Math.cos(DOWN.cone!.halfAngle) * d;
    };
    let dropped = 0;
    for (let n = 0; n < 400; n += 1) {
      const c = [random() * 14 - 7, random() * 7, random() * 14 - 7];
      const item = at(c[0]!, c[1]!, c[2]!);
      if (contactDepthItemReached(item, [DOWN], reach)) continue;
      dropped += 1;
      for (let k = 0; k < 300; k += 1) {
        const p = [c[0]! + random() - 0.5, c[1]! + random() - 0.5, c[2]! + random() - 0.5];
        const ray = [p[0]! - EYE[0], p[1]! - EYE[1], p[2]! - EYE[2]], length = Math.hypot(...ray);
        // The march point it could block: on the same view ray, less than one metre (twice the length) deeper.
        const deeper = random() * 1 / (Math.abs(ray[2]!) / length);
        expect(inCone(p.map((v, i) => v + ray[i]! / length * deeper))).toBe(false);
      }
    }
    expect(dropped).toBeGreaterThan(100);
  });

  it("packs each spot's cone for the march and a pass-everything vector for the rest", () => {
    const packed = packContactVolumes([DOWN, undefined, { position: [0, 0, 0], range: 3 }]);
    expect(Array.from(packed.slice(0, 3)).map((v) => v + 0)).toEqual([0, -1, 0]);
    expect(packed[3]).toBeLessThan(Math.cos(0.37));
    expect(packed[3]).toBeGreaterThan(Math.cos(0.45));
    expect(Array.from(packed.slice(4, 12))).toEqual([0, 0, 0, -1, 0, 0, 0, -1]);
  });
});

describe("one draw for unmoving participants", () => {
  const props = () => Array.from({ length: 10 }, (_, i) => at(i * 1.5 - 7, 0, 0));
  const run = (statics: ContactStaticDepth, items: readonly RenderItem[], visible: (bounds: { min: readonly number[] }) => boolean = () => true, skip: readonly RenderItem[] = []) => {
    statics.begin();
    const tracks = items.map((item) => statics.track({ ...item }));
    items.forEach((item, i) => { if (skip.includes(item)) statics.skip(tracks[i]); });
    const kept = items.map((item, i) => [item, tracks[i]] as const).filter(([item]) => !skip.includes(item));
    return statics.resolve(kept.map(([item]) => item), kept.map(([, track]) => track), (bounds) => !visible(bounds));
  };
  const settle = (statics: ContactStaticDepth, items: readonly RenderItem[]) => {
    let out: readonly RenderItem[] = items;
    for (let i = 0; i < CONTACT_STATIC_STILL_FRAMES + 16; i += 1) out = run(statics, items);
    return out;
  };

  it("merges what stood still, in world space, and keeps drawing what moves", () => {
    const statics = new ContactStaticDepth(), items = props(), mover = at(0, 3, 0);
    let out: readonly RenderItem[] = [];
    for (let i = 0; i < CONTACT_STATIC_STILL_FRAMES + 16; i += 1) {
      (mover as { modelMatrix: Float32Array }).modelMatrix = Float32Array.from(mover.modelMatrix!, (v, k) => k === 12 ? i * 0.01 : v);
      out = run(statics, [...items, mover]);
      if (i < CONTACT_STATIC_STILL_FRAMES - 1) expect(out).toHaveLength(11);
    }
    expect(out).toHaveLength(2);
    expect(out[1]).toBe(mover);
    const merged = out[0]!.geometry;
    expect(merged.vertexBuffer.vertexCount).toBe(10 * cube.vertexBuffer.vertexCount);
    expect(merged.bounds.min[0]).toBeCloseTo(-7.5, 5);
    expect(merged.bounds.max[0]).toBeCloseTo(7, 5);
  });

  /** World x of every triangle the merged draw still covers (a withdrawn copy has only zero-area ones). */
  const covered = (item: RenderItem): Set<number> => {
    const p = item.geometry.vertexBuffer.floats, index = item.geometry.indexBuffer!.data, out = new Set<number>();
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
      const u = [0, 1, 2].map((k) => p[b + k]! - p[a + k]!), v = [0, 1, 2].map((k) => p[c + k]! - p[a + k]!);
      if (Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) > 1e-9) for (const k of [a, b, c]) out.add(Math.round((p[k]! + 7) / 1.5 * 3) / 3);
    }
    return out;
  };

  it("takes a copy out in the very frame its source moves, changes or goes away, and keeps the others", () => {
    for (const change of ["move", "remove", "edit"] as const) {
      const statics = new ContactStaticDepth(), items = props();
      const own = Geometry.litCube(1);
      items[3] = { ...items[3]!, geometry: own };
      expect(covered(settle(statics, items)[0]!)).toContain(3 + 1 / 3);
      if (change === "move") items[3] = at(items[3]!.modelMatrix![12]!, 0.01, 0, { geometry: own });
      if (change === "remove") items.splice(3, 1);
      if (change === "edit") own.vertexBuffer.setAttribute(0, "position", [9, 9, 9]);
      const out = run(statics, items);
      expect(out, change).toHaveLength(change === "remove" ? 1 : 2);
      expect(covered(out[0]!), change).not.toContain(3 + 1 / 3);
      expect(covered(out[0]!), change).toContain(4 + 1 / 3);
      if (change !== "remove") expect(out[1]).toBe(items[3]);
    }
  });

  it("a source that rests and moves again must rest longer before it is copied again", () => {
    const statics = new ContactStaticDepth(), items = props(), own = Geometry.litCube(1);
    items.push(at(0, 4, 0, { geometry: own }));
    expect(settle(statics, items)).toHaveLength(1);
    items[10] = at(0, 5, 0, { geometry: own });
    let single = 0;
    for (let i = 0; i < 300; i += 1) single += run(statics, items).length === 2 ? 1 : 0;
    // Drawn on its own until it is worth a new build, then copied again.
    expect(single).toBeGreaterThan(2 * CONTACT_STATIC_STILL_FRAMES);
    expect(run(statics, items)).toHaveLength(1);
  });

  it("keeps it while a source is off screen or cannot matter, and withdraws a source that stops qualifying", () => {
    const statics = new ContactStaticDepth(), items = props();
    expect(settle(statics, items)).toHaveLength(1);
    // The renderer culled the first one: allowed while its place is out of view.
    expect(run(statics, items.slice(1), (bounds) => bounds.min[0]! > -7)).toHaveLength(1);
    expect(run(statics, items, undefined, [items[2]!])).toHaveLength(1);
    // Seen and relevant, but refused by the depth proof this frame: its copy goes, and it is not drawn either.
    statics.begin();
    const tracks = items.map((item) => statics.track(item));
    const out = statics.resolve(items.slice(1), tracks.slice(1), () => false);
    expect(out).toHaveLength(1);
    expect(covered(out[0]!)).not.toContain(1 / 3);
    expect(covered(out[0]!)).toContain(1 + 1 / 3);
  });

  it("copies a large mesh over several frames, keeps single draws meanwhile, and starts over when a source moves", () => {
    const big = Geometry.uvSphere(1, 96, 64), statics = new ContactStaticDepth(), items = [...props().slice(0, 7), at(0, 5, 0, { geometry: big }), at(3, 5, 0, { geometry: big })];
    expect(big.vertexBuffer.vertexCount).toBeGreaterThan(4000);
    const lengths: number[] = [];
    for (let i = 0; i < CONTACT_STATIC_STILL_FRAMES + 16; i += 1) lengths.push(run(statics, items).length);
    const done = lengths.indexOf(1);
    expect(done).toBeGreaterThan(CONTACT_STATIC_STILL_FRAMES);
    expect(lengths.slice(0, done).every((length) => length === 9)).toBe(true);
    const late = new ContactStaticDepth();
    for (let i = 0; i < done; i += 1) run(late, items);
    items[7] = at(0, 5.5, 0, { geometry: big });
    expect(run(late, items)).toHaveLength(9);
  });

  it("lets an unchanged source's proof wait at most 30 frames, and asks again at once when it changes", () => {
    const statics = new ContactStaticDepth(), items = props(), asked: number[] = [];
    const step = () => { statics.begin(); const track = statics.track({ ...items[0]! }); const recent = statics.provenRecently(track); if (!recent) statics.proved(track); return !recent; };
    for (let i = 0; i < 95; i += 1) if (step()) asked.push(i);
    expect(asked[0]).toBe(0);
    for (let i = 1; i < asked.length; i += 1) expect(asked[i]! - asked[i - 1]!).toBeLessThanOrEqual(30);
    expect(asked.length).toBeLessThan(6);
    expect(step()).toBe(false);
    items[0] = at(-7, 0.01, 0);
    expect(step()).toBe(true);
    items[0] = { ...items[0]!, material: new UnlitMaterial({ name: "other", color: [1, 1, 1, 1] }) };
    expect(step()).toBe(true);
  });

  it("reverses the winding of mirrored items and separates two-sided ones", () => {
    const statics = new ContactStaticDepth(), items = props();
    items[0] = { ...items[0]!, modelMatrix: new Float32Array([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -7, 0, 0, 1]) };
    items[1] = { ...items[1]!, material: new UnlitMaterial({ name: "two", color: [1, 1, 1, 1], renderState: { cullMode: "none" } }) };
    const out = settle(statics, items);
    expect(out.map((item) => (item.material as UnlitMaterial).renderState.cullMode)).toEqual(["back", "none"]);
    const indices = out[0]!.geometry.indexBuffer!.data, source = cube.indexBuffer!.data;
    expect([indices[0], indices[1], indices[2]]).toEqual([source[0], source[2], source[1]]);
    const second = source.length, base = cube.vertexBuffer.vertexCount;
    expect([indices[second], indices[second + 1], indices[second + 2]]).toEqual([base + source[0]!, base + source[1]!, base + source[2]!]);
  });
});

describe("through the contributor", () => {
  function frame(device: MockRenderDevice, contributor: ReturnType<typeof createPrd02ContactShadowsContributor>, items: readonly RenderItem[], scope: object, frameIndex: number): string[] {
    const spot = new SpotLight("key", { angle: 0.37, range: 20 } as never);
    spot.castsShadow = true;
    const light = { ...collectLight(spot), position: [0, 8, 0] as const, direction: [0, -1, 0] as const, range: 20, spotAngle: 0.37 };
    const vp = viewProjection();
    const ctx = {
      device, postScopeId: scope, viewId: "main", rasterViewportIsFull: true, width: 1280, height: 720, frameIndex, timeSeconds: frameIndex / 60,
      camera: { viewProjectionMatrix: vp, viewMatrix: vp, projectionMatrix: vp, position: EYE, near: 0.1, far: 60, projection: "perspective" },
      source: { renderItems: items, collectedLights: [light], shadow: { prd02Contact: { length: 0.5 } } }, items, tier: QUALITY_TIERS.high,
      flags: createTrustedQrFlags({ A3D_QR_LIGHTING: true }), sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 60, orthographic: false } }, blackboard: new Map()
    } as unknown as FrameContributorContext;
    device.beginFrame(1280, 720);
    const start = device.drawCommands.length;
    for (const pass of contributor.passes!("shadows", ctx)) pass.execute({ device, width: 1280, height: 720 });
    const labels = device.drawCommands.slice(start).map((command) => (command.label ?? "").replace(/:0$/, ""));
    device.endFrame();
    return labels;
  }

  it("draws no depth for props outside the spot, and one draw for the still ones inside it", () => {
    const device = new MockRenderDevice(), contributor = createPrd02ContactShadowsContributor(), scope = {};
    const inside = Array.from({ length: 8 }, (_, i) => at((i % 4) * 0.9 - 1.3, 0, Math.floor(i / 4) - 0.5)), outside = [at(5.5, 0, 0), at(-5.5, 0, 0), at(0, 0, -8)];
    const first = frame(device, contributor, [...inside, ...outside], scope, 0);
    expect(first.filter((label) => label !== "prd02-contact-shadow-mask")).toEqual(inside.map((item) => item.label));
    let last: string[] = [];
    for (let i = 1; i < CONTACT_STATIC_STILL_FRAMES + 16; i += 1) last = frame(device, contributor, [...inside, ...outside], scope, i);
    expect(last).toEqual(["contact-static-back", "prd02-contact-shadow-mask"]);
    contributor.dispose?.();
  });
});
