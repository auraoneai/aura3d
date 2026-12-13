import { describe, expect, it } from "vitest";
import { environments, lights, shadows, texture } from "../../../packages/engine/src/index";
import { groundedSkyboxGeometry } from "../../../packages/engine/src/agent-api/environmentsR187";
import { projectPlanarShadow } from "../../../packages/engine/src/agent-api/nodes/shadows";
import { SUN_DEFAULT_SHADOW } from "../../../packages/engine/src/agent-api/nodes/lights.sun";
import { sunDirection as skySunDirection } from "../../../packages/rendering/src/atmosphere/PreethamSky";

type Json = Record<string, unknown>;
const json = (builder: { toJSON(): unknown }): Json => builder.toJSON() as Json;

describe("R187-179 environments.color", () => {
  it("emits a prefiltered environment with the background off, cached per colour", () => {
    const red = json(environments.color({ color: "#ff0000" }));
    expect(red.environment).toBe("prefiltered");
    expect(red.background).toBe(false);
    expect((red.prefiltered as Json).kind).toBe("aura-prefiltered-environment");
    expect(json(environments.color({ color: "#ff0000" })).prefiltered).toBe(red.prefiltered);
    expect(json(environments.color({ color: "#ff0000", exposure: 1 })).prefiltered).not.toBe(red.prefiltered);
    expect(json(environments.color({ color: "#00ff00", background: true })).background).toBe(true);
    expect(() => environments.color({ exposure: Number.NaN })).toThrow(RangeError);
  });
});

describe("R187-180 environments.debug", () => {
  it("emits the axis environment with the background on by default", () => {
    const node = json(environments.debug());
    expect(node.environment).toBe("prefiltered");
    expect(node.background).toBe(true);
    expect(json(environments.debug({ background: false })).background).toBe(false);
  });
});

describe("R187-185 environments.grounded", () => {
  const height = 15, radius = 100, origin = [2, 0, -3] as const;
  const dome = groundedSkyboxGeometry({ height, radius, origin, resolution: 32 });
  const center = [origin[0], origin[1] + height, origin[2]];

  it("keeps every vertex on the background's equirect direction for its uv", () => {
    for (let i = 0; i < dome.uvs.length / 2; i += 1) {
      const d = [0, 1, 2].map((k) => dome.positions[i * 3 + k]! - center[k]!);
      const len = Math.hypot(d[0]!, d[1]!, d[2]!);
      const v = Math.acos(Math.min(1, Math.max(-1, d[1]! / len))) / Math.PI;
      expect(v).toBeCloseTo(dome.uvs[i * 2 + 1]!, 4);
      if (Math.hypot(d[0]!, d[2]!) / len > 1e-3) {
        const u = Math.atan2(d[2]!, d[0]!) / (2 * Math.PI) + 0.5;
        const delta = Math.abs(u - dome.uvs[i * 2]!);
        expect(Math.min(delta, 1 - delta)).toBeLessThan(1e-4);
      }
    }
  });

  it("flattens steep downward directions onto the floor at the origin", () => {
    let floor = 0;
    for (let i = 0; i < dome.uvs.length / 2; i += 1) {
      const y = dome.positions[i * 3 + 1]!;
      const dirY = Math.cos(dome.uvs[i * 2 + 1]! * Math.PI);
      if (dirY * radius < -1.5 * height) {
        expect(y).toBeCloseTo(origin[1], 3);
        floor += 1;
      }
      expect(y).toBeGreaterThanOrEqual(origin[1] - 1e-3);
    }
    expect(floor).toBeGreaterThan(0);
  });

  it("winds every triangle to face the capture point", () => {
    for (let t = 0; t < dome.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => dome.indices[t + k]!);
      const p = (i: number) => [0, 1, 2].map((k) => dome.positions[i * 3 + k]!);
      const pa = p(a!), pb = p(b!), pc = p(c!);
      const e1 = pb.map((x, k) => x - pa[k]!), e2 = pc.map((x, k) => x - pa[k]!);
      const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
      expect(n.reduce((s, x, k) => s + x * (center[k]! - pa[k]!), 0)).toBeGreaterThan(0);
    }
  });

  it("emits an unlit custom mesh and validates its options", () => {
    const node = json(environments.grounded({ map: texture.data({ width: 2, height: 1, format: "rgba8", data: new Uint8Array(8) }) }));
    expect(node.kind).toBe("primitive");
    expect(node.castShadow).toBe(false);
    expect(() => groundedSkyboxGeometry({ height: 0 })).toThrow(RangeError);
    expect(() => groundedSkyboxGeometry({ height: 10, radius: 5 })).toThrow(RangeError);
    expect(() => groundedSkyboxGeometry({ resolution: 4 })).toThrow(RangeError);
    expect(() => environments.grounded({} as never)).toThrow(RangeError);
  });
});

describe("R187-188 shadows.planar", () => {
  const quad = { positions: [-1, 2, -1, 1, 2, -1, 1, 2, 1, -1, 2, 1], indices: [0, 2, 1, 0, 3, 2] };

  it("projects from a point light through each vertex onto the plane", () => {
    const { positions, indices } = projectPlanarShadow({ caster: quad, light: { position: [0, 4, 0] }, offset: 0 });
    // Light at 4, caster at 2: the floor shadow is twice the caster.
    expect(Array.from(positions)).toEqual([-2, 0, -2, 2, 0, -2, 2, 0, 2, -2, 0, 2]);
    expect(indices.length).toBe(6);
  });

  it("projects along a directional light onto a tilted plane, faces the normal and lifts by offset", () => {
    const normal = [0, Math.SQRT1_2, Math.SQRT1_2] as const;
    const { positions, indices } = projectPlanarShadow({ caster: quad, light: { direction: [0, -1, 0] }, plane: { normal }, offset: 0.01 });
    for (let i = 0; i < 4; i += 1) {
      const p = [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
      expect(p[0]).toBeCloseTo(quad.positions[i * 3]!, 6);
      expect(p[1] * normal[1] + p[2] * normal[2]).toBeCloseTo(0.01, 6);
    }
    for (let t = 0; t < indices.length; t += 3) {
      const at = (i: number) => [0, 1, 2].map((k) => positions[indices[t + i]! * 3 + k]!);
      const a = at(0), b = at(1), c = at(2);
      const e1 = b.map((x, k) => x - a[k]!), e2 = c.map((x, k) => x - a[k]!);
      const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
      expect(n[1]! * normal[1] + n[2]! * normal[2]).toBeGreaterThan(0);
    }
  });

  it("applies the caster matrix and drops edge-on triangles", () => {
    const wall = { positions: [0, 1, 0, 0, 2, 0, 0, 1, 1] };
    expect(projectPlanarShadow({ caster: wall, light: { direction: [1, 0, 0] }, plane: { normal: [-1, 0, 0], point: [5, 0, 0] } }).indices.length).toBe(3);
    expect(projectPlanarShadow({ caster: wall, light: { direction: [0, -1, 0] } }).indices.length).toBe(0);
    const moved = projectPlanarShadow({ caster: quad, light: { direction: [0, -1, 0] }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1], offset: 0 });
    expect(moved.positions[0]).toBeCloseTo(2, 6);
  });

  it("draws one translucent stencil-union mesh and rejects bad input", () => {
    const node = json(shadows.planar({ caster: quad, light: { position: [0, 6, 0] }, opacity: 0.6 }));
    const mat = (node.material as Json).custom as Json;
    expect(mat.stencil).toEqual({ func: "equal", ref: 0, zPass: "increment" });
    expect(mat.depthWrite).toBe(false);
    expect(() => projectPlanarShadow({ caster: quad, light: { position: [0, 1, 0] } })).toThrow(/beyond the light/);
    expect(() => projectPlanarShadow({ caster: quad, light: { position: [0, -1, 0] } })).toThrow(RangeError);
    expect(() => projectPlanarShadow({ caster: { positions: [0, 1] }, light: { position: [0, 4, 0] } })).toThrow(RangeError);
    expect(() => projectPlanarShadow({ caster: { ...quad, indices: [0, 1, 9] }, light: { position: [0, 4, 0] } })).toThrow(RangeError);
    expect(() => shadows.planar({ caster: quad, light: { position: [0, 6, 0] }, opacity: 2 })).toThrow(RangeError);
  });
});

describe("R187-184 lights.sun", () => {
  const angleDeg = (a: readonly number[], b: readonly number[]): number => {
    const dot = a.reduce((s, x, k) => s + x * b[k]!, 0) / (Math.hypot(...a) * Math.hypot(...b));
    return (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
  };

  it("puts the light on the sky's sun vector at 12 daylight times", () => {
    let checked = 0;
    for (let hour = 6.5; hour <= 17.5; hour += 1) {
      const sun = lights.sunPosition(hour);
      if (sun.elevationDeg <= 0) continue;
      const light = json(lights.sun({ sun }));
      expect(angleDeg(light.position as number[], skySunDirection(sun))).toBeLessThan(1);
      expect(light.intensity).toBe(3);
      expect(light.shadow).toEqual(SUN_DEFAULT_SHADOW);
      checked += 1;
    }
    expect(checked).toBe(12);
  });

  it("drops light and shadow below the horizon and lets explicit options win", () => {
    const dusk = json(lights.sun({ sun: { elevationDeg: -2, azimuthDeg: 270 } }));
    expect(dusk.intensity).toBe(0);
    expect(dusk.shadow).toBe(false);
    expect(json(lights.sun({ hour: 12, shadow: false })).shadow).toBe(false);
    expect(json(lights.sun({ hour: 12, shadow: { mapSize: 512 } })).shadow).toEqual({ mapSize: 512 });
    expect(SUN_DEFAULT_SHADOW.cascades).toBe(2);
    const placed = json(lights.sun({ sun: { elevationDeg: 30, azimuthDeg: 0 }, target: [1, 0, 0], distance: 10 })).position as number[];
    [1, 5, 10 * Math.cos(Math.PI / 6)].forEach((value, k) => expect(placed[k]).toBeCloseTo(value, 9));
    expect(() => lights.sun({ sun: { elevationDeg: Number.NaN, azimuthDeg: 0 } })).toThrow(RangeError);
    expect(() => lights.sunPosition(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
