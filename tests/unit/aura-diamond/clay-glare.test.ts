import { describe, expect, it } from "vitest";
import { shotPose, walkupShot } from "../../../apps/showcase-aura-diamond-3d/art/cameraDirector";
import { PARK_LOOKS } from "../../../apps/showcase-aura-diamond-3d/art/look";
import { DIRT_NODE_IDS, InfieldDirt, type DirtPark } from "../../../apps/showcase-aura-diamond-3d/src/infieldDirt";
import { PARKS, PARK_ORDER, type ParkId } from "../../../apps/showcase-aura-diamond-3d/src/rules";
import { DEFAULT_SCENE_CONTEXT, buildFieldNodes, clayFinish } from "../../../apps/showcase-aura-diamond-3d/src/scene";
import { pbrDirectLight, pbrReferenceLuminance } from "../../../packages/rendering/src/PbrReference";

type Vec3 = readonly [number, number, number];
interface Clay { readonly color: string; readonly roughness: number; readonly specularIntensity?: number; readonly clearcoat?: number }
const CLAY = ["field-clay", "field-basepaths", "pitcher-mound", "batter-box-clay"];
const PORTRAIT = { ...DEFAULT_SCENE_CONTEXT, portrait: true }, LANDSCAPE = { ...DEFAULT_SCENE_CONTEXT, portrait: false };
const clayOf = (park: ParkId, ctx: typeof PORTRAIT): Record<string, Clay> => Object.fromEntries(
  (buildFieldNodes(PARKS[park], ctx) as { toJSON(): { name?: string; material: Clay } }[]).map((n) => n.toJSON()).filter((n) => CLAY.includes(n.name ?? "")).map((n) => [n.name!, n.material])
);
const linear = (hex: string): Vec3 => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as unknown as Vec3;

/** How much brighter the sunlit clay is, seen from the walk-up shot, than from high above: the reflection, without the clearcoat. */
function glare(clay: Clay): number {
  const { elevationDeg, azimuthDeg } = PARK_LOOKS.sandlot.sun, el = (elevationDeg * Math.PI) / 180, az = (azimuthDeg * Math.PI) / 180;
  const sun: Vec3 = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)], shot = walkupShot();
  const seen = (viewDirection: Vec3): number => pbrReferenceLuminance(pbrDirectLight({
    albedo: linear(clay.color), normal: [0, 1, 0], viewDirection, lightDirection: sun, lightColor: [1, 1, 1], lightIntensity: 1, metallic: 0,
    // Watered lanes of the roughness map go down to 0.46 of the clay's roughness.
    roughness: clay.roughness * 0.6, specularFactor: clay.specularIntensity ?? 1
  }));
  let most = 0;
  for (let u = 0; u <= 1; u += 0.1) for (const at of [[0, 0, 0], [-4, 0, -4], [-8, 0, -8]] as const) {
    const { eye } = shotPose(shot, u);
    most = Math.max(most, seen([eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]]));
  }
  return most / seen([0, 1, 0]);
}

describe("sun glare on Harbor's clay", () => {
  it("no longer turns the clay white in the portrait walk-up shot", () => {
    const portrait = clayOf("sandlot", PORTRAIT);
    expect(Object.keys(portrait).sort()).toEqual([...CLAY].sort());
    for (const [name, clay] of Object.entries(portrait)) {
      expect(glare(clay), name).toBeLessThan(1.5);
      expect(clay.clearcoat, name).toBe(0);
    }
    // The shot really looks into the reflection: without the change the clay is many times brighter than from above.
    expect(glare(clayOf("sandlot", LANDSCAPE)["field-basepaths"]!)).toBeGreaterThan(5);
  });

  it("changes nothing in landscape, in the other parks or in the original look", () => {
    for (const park of PARK_ORDER) {
      expect(clayFinish(park, LANDSCAPE)).toEqual({});
      expect(clayOf(park, LANDSCAPE)).toEqual(clayOf(park, DEFAULT_SCENE_CONTEXT as typeof PORTRAIT));
      if (park !== "sandlot") expect(clayOf(park, PORTRAIT)).toEqual(clayOf(park, LANDSCAPE));
    }
    expect(clayFinish("sandlot", { ...PORTRAIT, variant: "original" })).toEqual({});
  });

  it("gives the loose dirt the same finish as the clay round it, so no patch shows", () => {
    const { turf } = PARK_LOOKS.sandlot;
    const materials = (surface: NonNullable<DirtPark["surface"]>): Record<string, Clay> => {
      const seen: Record<string, Clay> = {}, handle = { setVisible: () => handle, setInstanceMatrices: () => handle, updateAttribute: () => handle, setGeometry: () => handle };
      const nodes = { has: () => false, remove: () => undefined, add: (node: { toJSON(): { runtime?: { id?: string }; material?: Clay } }) => { const { runtime, material } = node.toJSON(); if (runtime?.id && material) seen[runtime.id] = material; return handle; } };
      new InfieldDirt({ nodes, scene: {} } as unknown as ConstructorParameters<typeof InfieldDirt>[0]).mount({ clay: turf.clay, chalk: turf.chalk, night: false, gravity: 9.8, surface }, "mobile", false);
      return seen;
    };
    const matte = materials({ roughness: 0.88, ...clayFinish("sandlot", PORTRAIT) }), glossy = materials({ roughness: 0.88, ...clayFinish("sandlot", LANDSCAPE) });
    for (const id of ["diamond-dirt-bed", "diamond-dirt-gouges", "diamond-dirt-clods"] satisfies (typeof DIRT_NODE_IDS)[number][]) {
      expect(matte[id]!.specularIntensity, id).toBe(clayOf("sandlot", PORTRAIT)["field-clay"]!.specularIntensity);
      expect(glossy[id]!.specularIntensity, id).toBeUndefined();
    }
  });
});
