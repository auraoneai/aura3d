import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MESHY_ASSETS } from "../../../apps/showcase-aura-diamond-3d/src/meshy-assets";
import { FAN_MODEL, FAN_SKIN, FANS_PER_BENCH, fanColors, fanModelYaw, fanSeats, fanTint } from "../../../apps/showcase-aura-diamond-3d/art/crowd";
import { PARK_LOOKS } from "../../../apps/showcase-aura-diamond-3d/art/look";
import { buildStandsNodes, DEFAULT_SCENE_CONTEXT } from "../../../apps/showcase-aura-diamond-3d/src/scene";
import { fenceRadius, PARKS, PARK_ORDER } from "../../../apps/showcase-aura-diamond-3d/src/rules";

const ROOT = join(__dirname, "../../..");

function hoopsHexes(): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "public") continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else for (const m of readFileSync(full, "utf8").match(/#[0-9a-fA-F]{6}\b/g) ?? []) out.add(m.toLowerCase());
    }
  };
  walk(join(ROOT, "apps/showcase-aura-hoops-3d"));
  return out;
}

describe("aura-diamond stands crowd (DIA-A2)", () => {
  it("seats 588 fans on the 21 benches (half on Low), every one behind its park's fence", () => {
    for (const park of PARK_ORDER) {
      const seats = fanSeats(PARKS[park], "high");
      expect(seats).toHaveLength(7 * 3 * FANS_PER_BENCH);
      expect(fanSeats(PARKS[park], "low")).toHaveLength((7 * 3 * FANS_PER_BENCH) / 2);
      for (const s of seats) {
        const [x, y, z] = s.position;
        const theta = (Math.atan2(x, -z) * 180) / Math.PI;
        // Behind the 0.5 m wall with clearance; bench ends sit closer to the wall where the fence curves out (C3 rule).
        expect(Math.hypot(x, z)).toBeGreaterThan(fenceRadius(PARKS[park], theta) + 1);
        expect(y).toBeGreaterThan(1);
      }
    }
  });

  it("dresses the sections in the park's crowd palette, the same way every time", () => {
    for (const park of PARK_ORDER) {
      const seats = fanSeats(PARKS[park], "high");
      const a = fanColors(PARKS[park], seats);
      expect(fanColors(PARKS[park], seats)).toEqual(a);
      const palette = new Set(PARK_LOOKS[park].crowd);
      expect(a.shirts.every((c) => palette.has(c))).toBe(true);
      expect(new Set(a.shirts).size).toBeGreaterThanOrEqual(5);
      const own = seats.filter((s, i) => a.shirts[i] === PARK_LOOKS[park].crowd[s.section]).length / seats.length;
      expect(own).toBeGreaterThan(0.5);
      expect(a.skin.every((c) => (FAN_SKIN as readonly string[]).includes(c))).toBe(true);
    }
  });

  it("uses no Hoops hex for the fans", () => {
    const hoops = hoopsHexes();
    expect(FAN_SKIN.filter((h) => hoops.has(h))).toEqual([]);
  });

  it("seats one instanced model per fan without clearcoat or sheen and preserves all 18 wavers", () => {
    const fan = MESHY_ASSETS.diaBleacherFan;
    const bytes = readFileSync(join(ROOT, "public", fan.url));
    expect(bytes.readUInt32LE(16)).toBe(0x4e4f534a); // glTF JSON chunk
    const gltf = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12))) as {
      materials: { extensions?: { KHR_materials_clearcoat?: { clearcoatFactor?: number }; KHR_materials_sheen?: { sheenColorFactor?: number[] } } }[];
    };
    expect(gltf.materials.length).toBeGreaterThan(0);
    for (const { extensions } of gltf.materials) {
      expect(extensions?.KHR_materials_clearcoat?.clearcoatFactor ?? 0).toBe(0);
      expect(extensions?.KHR_materials_sheen?.sheenColorFactor ?? [0, 0, 0]).toEqual([0, 0, 0]);
    }
    for (const tier of ["high", "low"] as const) {
      const nodes = buildStandsNodes(PARKS.ivy, { ...DEFAULT_SCENE_CONTEXT, tier }).map((n) => n.toJSON());
      const batches = nodes.filter((n) => n.asset?.url === fan.url || /stand-fans|stand-fan-heads/.test(n.name));
      expect(batches).toHaveLength(1);
      expect(batches[0]).toMatchObject({
        name: "meshy-stand-fans", kind: "model", asset: { url: fan.url }, scaleMode: "world",
        castShadow: false, receiveShadow: true
      });
      const seats = fanSeats(PARKS.ivy, tier);
      expect(batches[0].instances).toHaveLength(seats.length);
      for (const [i, seat] of seats.entries()) {
        const [x, y, z] = seat.position;
        expect(batches[0].instances[i]).toMatchObject({
          position: [x, y - FAN_MODEL.height * FAN_MODEL.seat, z],
          rotation: [0, fanModelYaw(seat.yaw), 0],
          scale: [0.85, 0.85, 0.85]
        });
      }
      expect(nodes.filter((n) => /^waver-\d+$/.test(String(n.name)))).toHaveLength(18);
      const original = buildStandsNodes(PARKS.ivy, { ...DEFAULT_SCENE_CONTEXT, tier, variant: "original" }).map((n) => n.toJSON());
      expect(original.some((n) => n.asset?.url === fan.url || /stand-fans|stand-fan-heads/.test(n.name))).toBe(false);
    }
  });

  it("turns each fan to face home plate and tints the cream kit towards the section colour", () => {
    // The mesh faces +z; a bench at angle theta has yaw theta + pi and its fan turns by -theta.
    for (const theta of [-0.66, 0, 0.4]) {
      const yaw = fanModelYaw(theta + Math.PI);
      const seat = [Math.sin(theta), -Math.cos(theta)];
      const forward = [Math.sin(yaw), Math.cos(yaw)];
      expect(forward[0]! * -seat[0]! + forward[1]! * -seat[1]!).toBeCloseTo(1, 6);
    }
    expect(fanTint("#000000", 1)).toBe("#000000");
    expect(fanTint("#000000", 0)).toBe("#ffffff");
    expect(FAN_MODEL.height).toBeLessThan(1.5);
  });
});
