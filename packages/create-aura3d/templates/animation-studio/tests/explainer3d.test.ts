import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyDocument } from "../src/empty-document";
import type { Explainer3DBeat, Explainer3DParams, EpisodeDocument } from "../src/episode-document";
import {
  arcDrawProgress,
  bakeRigidBodies,
  chainLayout,
  chunkPolyline,
  columnGrowProgress,
  cutawayPlane,
  drawOnCount,
  eulerFromDirection,
  explodedOffsets,
  greatCircleArc,
  hashFloat32,
  labelSampleTimes,
  lonLatToUnit,
  monumentTextExtents,
  projectedLabelBox,
  quatFromAxisAngle,
  quatMultiply,
  quatSlerp,
  resolveLeaderSide,
  revealCount,
  sampleBake,
  stackLayout,
  v3cross,
  v3length,
  v3normalize,
  v3sub,
  type Q4,
  type RigidBodyStepper,
  type Vec3
} from "../src/explainer3d/math";
import { PHYSICS_BACKEND_INSTALL_COMMAND, type RigAppLike, type RigNodeHandle } from "../src/explainer3d/types";
import { validateExplainer3DBeat, validateExplainer3DBeats } from "../src/explainer3d/validate";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../../..");

function beat<K extends Explainer3DParams["kind"]>(kind: K, params: Omit<Extract<Explainer3DParams, { kind: K }>, "kind">, extra: Partial<Explainer3DBeat> = {}): Explainer3DBeat {
  return { id: `${kind}-1`, kind, startSec: 1, endSec: 5, ...extra, params: { kind, ...params } as unknown as Explainer3DParams };
}

const VALID: readonly Explainer3DBeat[] = [
  beat("globe-arcs", { planet: "earth", arcs: [{ fromLonLat: [-123.1, 49.3], toLonLat: [139.7, 35.7], altitude: 0.3 }], pins: [{ lonLat: [-123.1, 49.3], label: "Vancouver" }], cameraOrbitDeg: 30 }),
  beat("data-columns", { dataset: [[1, 2, 3], [4, 5, 6]], rowLabels: ["2024", "2025"], colLabels: ["Q1", "Q2", "Q3"], theme: "neon-analytics", growSec: 1.5 }),
  beat("cutaway", { assetKey: "luma", plane: { normal: [1, 0, 0], fromOffset: 1, toOffset: -0.2 }, capColor: "#ff5a36" }),
  beat("exploded-view", { assetKey: "luma", axis: [0, 1, 0], maxSpread: 1.2, partOrder: ["head", "body"], labels: [{ part: "head", label: "Sensor head" }] }),
  beat("scale-stack", { unitSize: [0.2, 0.1, 0.2], count: 500, layout: "pile", referenceAssetKey: "miko" }),
  beat("chain-reaction", { pieces: 40, path: "spiral", spacing: 0.12, pieceSize: [0.1, 0.25, 0.03], triggerAtSec: 0.5 }),
  beat("monument-type", { text: "1.4M HOMES", depth: 0.3, material: "brass", riseSec: 0.8 }),
  beat("label-leaders", { anchors: [{ worldPos: [0, 1, 0], text: "Intake", side: "auto" }, { worldPos: [1, 0.5, 0], text: "Exhaust", side: "right" }] }),
  beat("terrain-route", { route: [[0.1, 0.1], [0.5, 0.6], [0.9, 0.8]], lineColor: "#ffcc00", flyover: true })
];

const ASSET_KEYS = new Set(["luma", "miko", "moonGarden"]);

describe("validateExplainer3DBeat", () => {
  it("accepts a valid beat of every kind", () => {
    expect(new Set(VALID.map((b) => b.kind)).size).toBe(9);
    for (const b of VALID) expect(validateExplainer3DBeat(b, { assetKeys: ASSET_KEYS, physicsAvailable: true }), b.kind).toEqual([]);
  });

  it("rejects common envelope problems", () => {
    const b = VALID[0]!;
    expect(validateExplainer3DBeat({ ...b, endSec: b.startSec }).join()).toMatch(/endSec/);
    expect(validateExplainer3DBeat({ ...b, anchor: [0, Number.NaN, 0] }).join()).toMatch(/anchor/);
    expect(validateExplainer3DBeat({ ...b, seed: -1 }).join()).toMatch(/seed/);
    expect(validateExplainer3DBeat({ ...b, kind: "data-columns" }).join()).toMatch(/params\.kind/);
    expect(validateExplainer3DBeat({ ...b, kind: "nope" as never }).join()).toMatch(/unknown kind/);
  });

  const invalid: readonly [string, Explainer3DBeat, RegExp][] = [
    ["globe-arcs lat", beat("globe-arcs", { planet: "earth", arcs: [{ fromLonLat: [0, 95], toLonLat: [10, 10] }] }), /fromLonLat/],
    ["globe-arcs planet", beat("globe-arcs", { planet: "pluto" as never, arcs: [{ fromLonLat: [0, 0], toLonLat: [10, 10] }] }), /planet/],
    ["data-columns > 8 rows", beat("data-columns", { dataset: Array.from({ length: 9 }, () => [1]) }), /1\.\.8 rows/],
    ["data-columns NaN", beat("data-columns", { dataset: [[1, Number.NaN]] }), /finite numbers/],
    ["cutaway asset", beat("cutaway", { assetKey: "rocket", plane: { normal: [0, 1, 0], fromOffset: 1, toOffset: 0 } }), /assets resolve/],
    ["cutaway normal", beat("cutaway", { assetKey: "luma", plane: { normal: [0, 0, 0], fromOffset: 1, toOffset: 0 } }), /normal/],
    ["exploded no parts", beat("exploded-view", { assetKey: "luma", axis: [1, 0, 0], maxSpread: 1 }), /partOrder/],
    ["exploded label part", beat("exploded-view", { assetKey: "luma", axis: [1, 0, 0], maxSpread: 1, partOrder: ["a"], labels: [{ part: "b", label: "B" }] }), /not in partOrder/],
    ["scale-stack count", beat("scale-stack", { unitSize: [1, 1, 1], count: 0, layout: "grid" }), /count/],
    ["scale-stack layout", beat("scale-stack", { unitSize: [1, 1, 1], count: 3, layout: "heap" as never }), /layout/],
    ["chain overlap", beat("chain-reaction", { pieces: 10, path: "line", spacing: 0.02, pieceSize: [0.1, 0.25, 0.03], triggerAtSec: 0 }), /exceed piece thickness/],
    ["chain propagate", beat("chain-reaction", { pieces: 10, path: "line", spacing: 0.3, pieceSize: [0.1, 0.25, 0.03], triggerAtSec: 0 }), /cannot propagate/],
    ["chain trigger", beat("chain-reaction", { pieces: 10, path: "line", spacing: 0.1, pieceSize: [0.1, 0.25, 0.03], triggerAtSec: 9 }), /triggerAtSec/],
    ["monument glyphs", beat("monument-type", { text: "€100!", depth: 0.2 }), /A–Z/],
    ["monument depth", beat("monument-type", { text: "OK", depth: 0 }), /depth/],
    ["leaders empty", beat("label-leaders", { anchors: [] }), /1\.\.12/],
    ["leaders side", beat("label-leaders", { anchors: [{ worldPos: [0, 0, 0], text: "x", side: "up" as never }] }), /side/],
    ["route range", beat("terrain-route", { route: [[0, 0], [1.2, 0.5]] }), /0\.\.1/],
    ["route color", beat("terrain-route", { route: [[0, 0], [1, 1]], lineColor: "red" }), /lineColor/]
  ];
  for (const [name, b, re] of invalid) {
    it(`rejects ${name}`, () => {
      expect(validateExplainer3DBeat(b, { assetKeys: ASSET_KEYS }).join("\n")).toMatch(re);
    });
  }

  it("skips asset-key checks without a key set", () => {
    expect(validateExplainer3DBeat(beat("cutaway", { assetKey: "rocket", plane: { normal: [0, 1, 0], fromOffset: 1, toOffset: 0 } }))).toEqual([]);
  });

  it("fails chain-reaction with the physics install command when the backend is missing", () => {
    const chain = VALID.find((b) => b.kind === "chain-reaction")!;
    const errors = validateExplainer3DBeat(chain, { physicsAvailable: false });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(PHYSICS_BACKEND_INSTALL_COMMAND);
    expect(validateExplainer3DBeat(VALID[0]!, { physicsAvailable: false })).toEqual([]);
  });

  it("pins the install command to the engine constant", () => {
    const src = readFileSync(resolve(REPO_ROOT, "packages/engine/src/agent-api/physics/backendMissing.ts"), "utf8");
    expect(src).toContain(`PHYSICS_BACKEND_INSTALL_COMMAND = "${PHYSICS_BACKEND_INSTALL_COMMAND}"`);
  });

  it("flags duplicate ids across beats", () => {
    expect(validateExplainer3DBeats([VALID[0]!, VALID[0]!]).join()).toMatch(/duplicate id/);
  });
});

describe("explainer3d math", () => {
  const close = (a: Vec3, b: Vec3, eps = 1e-6): void => {
    for (let i = 0; i < 3; i += 1) expect(a[i]).toBeCloseTo(b[i]!, -Math.log10(eps));
  };

  it("maps lon/lat to unit vectors (+Y north, lon 0 → +Z)", () => {
    close(lonLatToUnit(0, 0), [0, 0, 1]);
    close(lonLatToUnit(90, 0), [1, 0, 0]);
    close(lonLatToUnit(0, 90), [0, 1, 0]);
  });

  it("builds a lifted great-circle arc that touches down at both ends", () => {
    const arc = greatCircleArc([0, 0], [90, 0], 2, 0.5, 32);
    expect(arc).toHaveLength(33);
    close(arc[0]!, [0, 0, 2]);
    close(arc[32]!, [2, 0, 0]);
    expect(v3length(arc[16]!)).toBeCloseTo(3, 6);
    // antipodal arcs stay finite
    expect(greatCircleArc([0, 0], [180, 0], 1, 0, 8).every((p) => p.every(Number.isFinite))).toBe(true);
  });

  it("chunks polylines with shared endpoints and reveals chunks by progress", () => {
    const pts: Vec3[] = Array.from({ length: 65 }, (_, i) => [i, 0, 0]);
    const chunks = chunkPolyline(pts, 16);
    expect(chunks).toHaveLength(16);
    expect(chunks[0]![0]).toEqual([0, 0, 0]);
    expect(chunks[15]![chunks[15]!.length - 1]).toEqual([64, 0, 0]);
    for (let i = 1; i < chunks.length; i += 1) expect(chunks[i]![0]).toEqual(chunks[i - 1]![chunks[i - 1]!.length - 1]);
    expect(drawOnCount(0, 16)).toBe(0);
    expect(drawOnCount(0.5, 16)).toBe(8);
    expect(drawOnCount(1, 16)).toBe(16);
    expect(arcDrawProgress(-1, 0, 1, 4)).toBe(0);
    expect(arcDrawProgress(10, 0, 1, 4)).toBe(1);
  });

  it("grows columns with a left-to-right stagger", () => {
    expect(columnGrowProgress(0, 0, 4, 2)).toBe(0);
    expect(columnGrowProgress(2, 3, 4, 2)).toBeCloseTo(1, 6);
    const mid = columnGrowProgress(0.6, 0, 4, 2);
    expect(mid).toBeGreaterThan(columnGrowProgress(0.6, 3, 4, 2));
    let prev = -1;
    for (let t = 0; t <= 2; t += 0.05) {
      const g = columnGrowProgress(t, 1, 4, 2);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
  });

  it("spreads exploded parts symmetrically along the axis", () => {
    const offs = explodedOffsets(3, [0, 2, 0], 1.5);
    close(offs[0]!, [0, -1.5, 0]);
    close(offs[1]!, [0, 0, 0]);
    close(offs[2]!, [0, 1.5, 0]);
    close(explodedOffsets(1, [1, 0, 0], 2)[0]!, [2, 0, 0]);
  });

  it("lays out stacks deterministically, bottom-up", () => {
    for (const layout of ["tower", "grid", "pile"] as const) {
      const a = stackLayout(137, [0.2, 0.1, 0.2], layout, 7);
      expect(a).toHaveLength(137);
      expect(a.every((p) => p[1] > 0)).toBe(true);
      for (let i = 1; i < a.length; i += 1) expect(a[i]![1]).toBeGreaterThanOrEqual(a[i - 1]![1] - 1e-9);
      expect(stackLayout(137, [0.2, 0.1, 0.2], layout, 7)).toEqual(a);
    }
    expect(stackLayout(50, [1, 1, 1], "pile", 1)).not.toEqual(stackLayout(50, [1, 1, 1], "pile", 2));
    expect(revealCount(-1, 4, 100)).toBe(0);
    expect(revealCount(10, 4, 100)).toBe(100);
  });

  it("places chain pieces at the requested spacing", () => {
    for (const path of ["line", "arc", "spiral"] as const) {
      const poses = chainLayout(24, path, 0.12, [0.1, 0.25, 0.03], 3);
      expect(poses).toHaveLength(24);
      for (let i = 1; i < poses.length; i += 1) {
        const d = v3length(v3sub(poses[i]!.position, poses[i - 1]!.position));
        expect(d).toBeGreaterThan(0.1);
        expect(d).toBeLessThan(0.13);
      }
      expect(poses.every((p) => Math.abs(p.position[1] - 0.125) < 1e-9)).toBe(true);
    }
  });

  it("slerps quaternions and orients +Y onto a direction", () => {
    const a = quatFromAxisAngle([0, 1, 0], 0);
    const b = quatFromAxisAngle([0, 1, 0], Math.PI / 2);
    const m = quatSlerp(a, b, 0.5);
    const expected = quatFromAxisAngle([0, 1, 0], Math.PI / 4);
    for (let i = 0; i < 4; i += 1) expect(m[i]).toBeCloseTo(expected[i]!, 9);
    // Euler XYZ → matrix (Rx·Ry·Rz) applied to +Y must land on the direction.
    for (const dir of [[1, 0, 0], [0, 0, -1], [0.3, 0.5, -0.8], [0, -1, 0]] as Vec3[]) {
      const [x, y, z] = eulerFromDirection(dir);
      const qx = quatFromAxisAngle([1, 0, 0], x);
      const qy = quatFromAxisAngle([0, 1, 0], y);
      const qz = quatFromAxisAngle([0, 0, 1], z);
      const q = quatMultiply(quatMultiply(qx, qy), qz);
      const v = rotate(q, [0, 1, 0]);
      close(v, v3normalize(dir), 1e-6);
    }
  });

  it("projects labels into readcheck boxes and builds the sample schedule", () => {
    const box = projectedLabelBox({ text: "Tokyo", x: 100, y: 50, width: 60, height: 20, fontSize: 14, visible: true, occlusionOpacity: 0.8 }, 2, 2);
    expect(box).toEqual({ text: "Tokyo", role: "label3d", source: "label3d", x0: 140, y0: 80, x1: 260, y1: 120, alpha: 0.8 });
    expect(projectedLabelBox({ text: "x", x: 0, y: 0, fontSize: 10, visible: false, occlusionOpacity: 1 }).alpha).toBe(0);
    const times = labelSampleTimes([0, 4.2, 8], 10);
    expect(times).toContain(0.3);
    expect(times).toContain(4.5);
    expect(times).toContain(8.3);
    expect(times).toContain(9.5);
    expect(times.every((t) => t >= 0 && t < 10)).toBe(true);
    const capped = labelSampleTimes([0, 30], 200, 120);
    expect(capped).toHaveLength(120);
    expect(capped).toContain(30.3);
  });

  it("resolves leader sides and cutaway planes", () => {
    expect(resolveLeaderSide("left", [5, 0, 0], [0, 0, 0])).toBe(-1);
    expect(resolveLeaderSide("auto", [-1, 0, 0], [0, 0, 0])).toBe(-1);
    const cam = { position: [0, 0, 5] as Vec3, target: [0, 0, 0] as Vec3, fov: 40 };
    expect(resolveLeaderSide("auto", [1, 0, 0], [0, 0, 0], cam)).toBe(1);
    // camera looking from -Z flips screen x
    expect(resolveLeaderSide("auto", [1, 0, 0], [0, 0, 0], { ...cam, position: [0, 0, -5] })).toBe(-1);
    const plane = cutawayPlane([0, 2, 0], [0, 1, 0], 0.5);
    expect(plane).toEqual([0, 1, 0, -0.5]);
    expect(monumentTextExtents("AB", 7).height).toBe(7);
  });
});

function rotate(q: Q4, v: Vec3): Vec3 {
  const u: Vec3 = [q[0], q[1], q[2]];
  const w = q[3];
  const t = v3cross(u, v).map((c) => c * 2) as unknown as Vec3;
  const c2 = v3cross(u, t);
  return [v[0] + w * t[0] + c2[0], v[1] + w * t[1] + c2[1], v[2] + w * t[2] + c2[2]];
}

/** Deterministic stand-in for the physics backend: dominoes topple in sequence after the trigger. */
function stubChainStepper(pieces: number, seed: number, triggerFrame: number): RigidBodyStepper {
  const layout = chainLayout(pieces, "arc", 0.12, [0.1, 0.25, 0.03], seed);
  const angle = new Float64Array(pieces);
  const omega = new Float64Array(pieces);
  let started = -1;
  return {
    bodyCount: pieces,
    step(dt, frame) {
      if (frame === triggerFrame) started = 0;
      if (started < 0) return;
      for (let i = 0; i < pieces; i += 1) {
        const prevDown = i === 0 ? frame >= triggerFrame : angle[i - 1]! > 0.35;
        if (!prevDown) continue;
        omega[i] = Math.min(6, omega[i]! + 9.81 * 4 * dt);
        angle[i] = Math.min(1.3, angle[i]! + omega[i]! * dt);
      }
    },
    readPose(i) {
      const pose = layout[i]!;
      const axis = v3normalize(v3cross([0, 1, 0], pose.tangent));
      const q = quatMultiply(quatFromAxisAngle(axis, angle[i]!), pose.rotation);
      const lean: Vec3 = [pose.tangent[0] * Math.sin(angle[i]!) * 0.125, 0.125 * Math.cos(angle[i]!), pose.tangent[2] * Math.sin(angle[i]!) * 0.125];
      return { position: [pose.position[0] + lean[0], lean[1], pose.position[2] + lean[2]], rotation: q };
    }
  };
}

describe("chain-reaction bake", () => {
  it("is deterministic per seed and samples with lerp/slerp", () => {
    const a = bakeRigidBodies(stubChainStepper(30, 11, 60), { durationSec: 3, hz: 120 });
    const b = bakeRigidBodies(stubChainStepper(30, 11, 60), { durationSec: 3, hz: 120 });
    const c = bakeRigidBodies(stubChainStepper(30, 12, 60), { durationSec: 3, hz: 120 });
    expect(a.frameCount).toBe(361);
    expect(a.positions).toHaveLength(361 * 30 * 3);
    expect(a.quaternions).toHaveLength(361 * 30 * 4);
    expect(hashFloat32(a.positions, a.quaternions)).toBe(hashFloat32(b.positions, b.quaternions));
    expect(hashFloat32(a.positions, a.quaternions)).not.toBe(hashFloat32(c.positions, c.quaternions));

    const f = 200;
    const exact = sampleBake(a, f / 120, 5);
    const i = (f * 30 + 5) * 3;
    expect(exact.position[0]).toBeCloseTo(a.positions[i]!, 6);
    const half = sampleBake(a, (f + 0.5) / 120, 5);
    const j = ((f + 1) * 30 + 5) * 3;
    expect(half.position[1]).toBeCloseTo((a.positions[i + 1]! + a.positions[j + 1]!) / 2, 6);
    expect(Math.hypot(...half.rotation)).toBeCloseTo(1, 6);
    // clamps outside the bake window
    expect(sampleBake(a, -5, 0)).toEqual(sampleBake(a, 0, 0));
    expect(sampleBake(a, 99, 0)).toEqual(sampleBake(a, 3, 0));
  });

  it("caps the bake at 20 s", () => {
    const bake = bakeRigidBodies(stubChainStepper(2, 1, 0), { durationSec: 45, hz: 120, maxSec: 20 });
    expect(bake.durationSec).toBe(20);
    expect(bake.frameCount).toBe(2401);
  });
});

/** Minimal runtime-node registry for binding rigs without a GPU. */
function fakeApp(ids: readonly string[]): RigAppLike & { readonly handles: Map<string, RigNodeHandle & { scale?: unknown; pos?: unknown }> } {
  const handles = new Map<string, RigNodeHandle & { scale?: unknown; pos?: unknown }>();
  for (const id of ids) {
    const h = {
      visible: true,
      scale: 1 as unknown,
      pos: [0, 0, 0] as unknown,
      setPosition(x: number, y: number, z: number) {
        h.pos = [x, y, z];
      },
      setRotation() {},
      setScale(s: unknown) {
        h.scale = s;
      },
      setVisible(v: boolean) {
        h.visible = v;
      }
    };
    handles.set(id, h);
  }
  return { handles, nodes: { get: (id) => handles.get(id), has: (id) => handles.has(id) } };
}

describe("explainer3d rigs (engine node plans, no GPU)", () => {
  it("plans, binds and windows a monument-type rig", async () => {
    const { planExplainer3DBeat, bindExplainer3DPlan, createExplainer3DRig, explainerAssetKeys } = await import("../src/explainer3d/index");
    expect(typeof createExplainer3DRig).toBe("function");
    expect(explainerAssetKeys().has("luma")).toBe(true);
    const mono = VALID.find((b) => b.kind === "monument-type")!;
    const plan = await planExplainer3DBeat(mono);
    expect(plan.nodes.length).toBe(2);
    expect(plan.ids.every((id) => id.startsWith("x3d:monument-type-1:"))).toBe(true);
    const app = fakeApp(plan.ids);
    const rig = await bindExplainer3DPlan(app, plan);
    const text = app.handles.get("x3d:monument-type-1:text")!;
    rig.update(0);
    expect(text.visible).toBe(false); // outside [start − 0.5, end + 0.5]
    rig.update(1.0);
    expect((text.scale as number[])[1]).toBeLessThan(0.01);
    rig.update(3);
    expect(text.visible).toBe(true);
    expect((text.scale as number[])[1]).toBeCloseTo(1, 6);
    rig.update(6);
    expect(text.visible).toBe(false);
    const cam = rig.suggestedCamera!(3);
    expect(cam.fov).toBeGreaterThan(0);
    rig.dispose();
  }, 60_000);

  it("exposes label nodes and draws label leaders on by t", async () => {
    const { planExplainer3DBeat, bindExplainer3DPlan } = await import("../src/explainer3d/index");
    const leaders = VALID.find((b) => b.kind === "label-leaders")!;
    const plan = await planExplainer3DBeat(leaders);
    const app = fakeApp(plan.ids);
    const rig = await bindExplainer3DPlan(app, plan);
    expect(rig.labelNodes().map((l) => l.text)).toEqual(["Intake", "Exhaust"]);
    rig.update(1.0, { camera: { position: [0, 1, 6], target: [0, 1, -2.5], fov: 40 }, aspect: 16 / 9 });
    expect(app.handles.get("x3d:label-leaders-1:a0-label")!.visible).toBe(false);
    rig.update(3, { camera: { position: [0, 1, 6], target: [0, 1, -2.5], fov: 40 }, aspect: 16 / 9 });
    expect(app.handles.get("x3d:label-leaders-1:a0-label")!.visible).toBe(true);
    expect(app.handles.get("x3d:label-leaders-1:a1-label")!.visible).toBe(true);
  }, 60_000);

  it("keeps undefined dataset cells out of data-columns and grows bars from zero", async () => {
    const { planExplainer3DBeat, bindExplainer3DPlan } = await import("../src/explainer3d/index");
    const cols = VALID.find((b) => b.kind === "data-columns")!;
    const plan = await planExplainer3DBeat(cols);
    const names = plan.nodes.map((n) => String((n as { name?: string }).name ?? ""));
    expect(names.filter((n) => n.startsWith("height-colored data bar"))).toHaveLength(6);
    expect(names.some((n) => n === "height-colored data bar 3-1")).toBe(false);
    expect(plan.nodes.some((n) => (n as { animation?: unknown }).animation !== undefined)).toBe(false);
    const app = fakeApp(plan.ids);
    const rig = await bindExplainer3DPlan(app, plan);
    const barIndex = names.indexOf("height-colored data bar 2-3");
    const bar = app.handles.get(plan.ids[barIndex]!)!;
    rig.update(1);
    expect(bar.visible).toBe(false);
    rig.update(4.9);
    expect(bar.visible).toBe(true);
    expect((bar.scale as number[])[1]).toBeGreaterThan(1);
  }, 60_000);
});

describe("explain3d CLI", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
    delete process.env.AURA_DOCUMENT;
    vi.restoreAllMocks();
  });

  it("adds, lists and removes beats on the working document", async () => {
    dir = mkdtempSync(join(tmpdir(), "explain3d-"));
    const docPath = join(dir, "working.document.json");
    writeFileSync(docPath, JSON.stringify(emptyDocument));
    process.env.AURA_DOCUMENT = docPath;
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const errLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { runExplain3dVerb } = await import("../scripts/explain3d-cli");

    const params = JSON.stringify({ text: "UP", depth: 0.3 });
    expect(await runExplain3dVerb(["add", "--kind", "monument-type", "--id", "m1", "--start", "1", "--end", "3", "--params", params, "--anchor", "0,1,-2", "--seed", "4"])).toBe(0);
    let doc = JSON.parse(readFileSync(docPath, "utf8")) as EpisodeDocument;
    expect(doc.explainer3d).toEqual([{ id: "m1", kind: "monument-type", startSec: 1, endSec: 3, anchor: [0, 1, -2], seed: 4, params: { kind: "monument-type", text: "UP", depth: 0.3 } }]);

    // overlapping same-kind beat, duplicate id, window past the episode and bad params are rejected
    expect(await runExplain3dVerb(["add", "--kind", "monument-type", "--id", "m2", "--start", "2", "--end", "4", "--params", params])).toBe(1);
    expect(await runExplain3dVerb(["add", "--kind", "monument-type", "--id", "m1", "--start", "4", "--end", "5", "--params", params])).toBe(1);
    expect(await runExplain3dVerb(["add", "--kind", "monument-type", "--id", "m3", "--start", "4", "--end", "60", "--params", params])).toBe(1);
    expect(await runExplain3dVerb(["add", "--kind", "monument-type", "--id", "m4", "--start", "4", "--end", "5", "--params", "{\"text\":\"\",\"depth\":1}"])).toBe(1);
    expect(errLog.mock.calls.flat().join("\n")).toMatch(/overlapping monument-type|already exists|outside episode duration|text must be/);

    log.mockClear();
    expect(await runExplain3dVerb(["list", "--json"])).toBe(0);
    expect(JSON.parse(String(log.mock.calls[0]![0]))).toHaveLength(1);

    expect(await runExplain3dVerb(["remove", "--id", "m1"])).toBe(0);
    doc = JSON.parse(readFileSync(docPath, "utf8")) as EpisodeDocument;
    expect(doc.explainer3d).toBeUndefined();
    expect(await runExplain3dVerb(["remove", "--id", "m1"])).toBe(1);
    expect(await runExplain3dVerb(["bogus"])).toBe(1);
  }, 60_000);
});

describe("plate label burn-in", () => {
  it("paints exactly the box readcheck measures, and skips hidden labels", async () => {
    const { labelBurnInstruction, projectedLabelBox } = await import("../src/explainer3d/math");
    const label = {
      text: "Result is",
      x: 500,
      y: 300,
      fontSize: 19,
      visible: true,
      occlusionOpacity: 1,
      color: "#ffffff",
      background: "rgba(0,0,0,0.5)",
      leader: true,
      anchorX: 500,
      anchorY: 400
    };
    const ins = labelBurnInstruction(label, 1, 1)!;
    const box = projectedLabelBox(label, 1, 1);
    expect(ins.box).toEqual({ x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 });
    expect(box.y1 - box.y0).toBeGreaterThanOrEqual(28);
    // The engine's leader runs from (x1, y1) on the box edge to (x2, y2) at the anchor.
    expect(ins.leader).toMatchObject({ x1: 500, y1: box.y1, x2: 500, y2: 400 });
    expect([ins.centerX, ins.centerY]).toEqual([500, 300]);
    expect(labelBurnInstruction({ ...label, visible: false })).toBeNull();
    expect(labelBurnInstruction({ ...label, text: "  " })).toBeNull();
    const scaled = labelBurnInstruction(label, 2, 2)!;
    expect(scaled.fontPx).toBe(38);
    expect(scaled.box.x0).toBeCloseTo(box.x0 * 2, 6);
  });

  it("draws the studio's look through the engine: 700 Inter, borderless pill, butt-ended leader over earlier pills", async () => {
    const { labelBurnInstruction } = await import("../src/explainer3d/math");
    const { drawLabelBurnIn } = await import("@aura3d/engine");
    const ops: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (_t, key: string) => (...args: unknown[]) => void ops.push(`${key}(${args.join(",")})`),
      set: (_t, key: string, value) => (ops.push(`${key}=${value}`), true)
    }) as unknown as Parameters<typeof drawLabelBurnIn>[0];
    const label = {
      text: "Dome", x: 100, y: 100, width: 80, height: 40, fontSize: 20, visible: true, occlusionOpacity: 0.5,
      color: "#ffffff", background: "#101010", leader: true, anchorX: 100, anchorY: 200
    };
    drawLabelBurnIn(ctx, [labelBurnInstruction(label, 2, 2)!], { leaderCap: "butt" });
    expect(ops).toContain('font=700 40.0px Inter, "SF Pro Display", system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", "Geeza Pro", sans-serif');
    expect(ops).toContain("fillText(Dome,200,200,152)");
    expect(ops).toContain("moveTo(200,240)");
    expect(ops).toContain("lineTo(200,400)");
    expect(ops).toContain("lineWidth=3.5999999999999996");
    expect(ops).toContain("lineCap=butt");
    // Occlusion dims leader and pill alike; the only stroke is the leader (no border).
    expect(ops.filter((op) => op.startsWith("globalAlpha="))).toEqual(["globalAlpha=0.5", "globalAlpha=0.5"]);
    expect(ops.filter((op) => op === "stroke()")).toHaveLength(1);
  });

  it("sizes every rig label to a readable >= 28 px line box", async () => {
    const { EXPLAINER_LABEL_SIZE } = await import("../src/explainer3d/types");
    const fontPx = Math.max(11, Math.min(26, Math.round(EXPLAINER_LABEL_SIZE * 46)));
    expect(fontPx * 1.35 + 6).toBeGreaterThanOrEqual(28);
  });
});
