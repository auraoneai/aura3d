// Bank Shot hall scene: one pure builder shared by the browser route and the
// headless art-direction audit (tests/unit). The HDRI url is passed in because
// the `?url` import is a Vite transform. Surface maps come from src/art/textures.ts
// and are null without a DOM, so the audit sees the same nodes with plain colours.
import {
  camera,
  effects,
  defineAuraAssets,
  environments,
  game,
  geometry,
  group,
  instances,
  lights,
  material,
  model,
  prefabs,
  primitives,
  scene,
  shadows,
  world,
  type AuraMaterialSpec,
  type AuraNodeInput,
  type AuraTransformSpec
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { BALL_RADIUS, PLAY_HALF_X, PLAY_HALF_Z, POCKET_CENTERS } from "./gameplay/table";
import { createEasedLevel } from "./steady";
import { ballMap, baizeMaps, brickMap, diffuserMap, floorBoardMap, leatherMap, reededGlassMap, rugMap, walnutMap } from "./art/textures";
import { vintageMahoganyWainscotShaderSpec } from "./art/hallShaders";

export const BALL_DIAMETER = BALL_RADIUS * 2;
/** Boot pose (first frame before the free camera takes over): high three-quarter from the head-rail corner. */
export const BANK_CAMERA_POSITION: readonly [number, number, number] = [-2.5, 1.6, 2.75];
export const BANK_CAMERA_TARGET: readonly [number, number, number] = [0.1, 0.02, 0];
export const BANK_CAMERA_FOV = 40;
/** Runtime id of the lamp's key spot. */
export const KEY_SPOT_NODE = "pendant-spot";
// 6.1.4 broadcast billiard hall: warm overhead golden tournament pool spanning the whole cloth cleanly without
// blowing out the center hotspot, paired with PCSS contact-hardening shadows underneath every ball.
export const KEY_SPOT_INTENSITY = 32;
export const KEY_SPOT_POSITION: readonly [number, number, number] = [0, 1.06, 0];
/** Underside of the canopy lamp above the cloth (regulation ~1 m). */
export const LAMP_SHADE_RIM_Y = 1.0;
/** Runtime id of the lamp group (hidden while the free camera's eye or sightline passes near the canopy). */
export const LAMP_NODE = "pendant-lamp";
/** Runtime ids for v6.4.2 billiards lounge neon sign & warm floating chalk/dust motes. */
export const NEON_LOUNGE_NODE = "hall-neon-8ball-tubes";
export const CHALK_MOTES_NODE = "hall-chalk-dust-motes";

export interface BankLoungeAtmosphere {
  step(dt: number, timeSec: number, neonHandle: any, motesHandle: any, cameraPosition?: readonly [number, number, number]): void;
}

let activeBankAtmosphere: BankLoungeAtmosphere | null = null;
export function getBankLoungeAtmosphere(): BankLoungeAtmosphere | null {
  return activeBankAtmosphere;
}
/** Room floor top (table legs stand on it). */
export const FLOOR_Y = -0.79;

// Table plan (metres, felt top at y = 0, x is the long axis).
const RAIL_TOP = 0.052;
const CUSHION_BACK_X = PLAY_HALF_X + 0.05;
const CUSHION_BACK_Z = PLAY_HALF_Z + 0.05;
const RAIL_OUTER_X = CUSHION_BACK_X + 0.18;
const RAIL_OUTER_Z = CUSHION_BACK_Z + 0.18;
const CORNER_MOUTH = 0.072;
const SIDE_MOUTH = 0.064;
const mouthOf = (id: string) => (id.startsWith("corner") ? CORNER_MOUTH : SIDE_MOUTH);

type P2 = readonly [number, number];

/** A closed polygon sampled along a rectangle, with every point inside a pocket circle pushed onto that circle (union outline). */
function rectWithPocketBites(halfX: number, halfZ: number, step = 0.006, flip = false): P2[] {
  const corners: P2[] = [[-halfX, -halfZ], [halfX, -halfZ], [halfX, halfZ], [-halfX, halfZ]];
  const out: P2[] = [];
  for (let edge = 0; edge < 4; edge += 1) {
    const a = corners[edge]!, b = corners[(edge + 1) % 4]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let i = 0; i < n; i += 1) {
      let x = a[0] + (b[0] - a[0]) * (i / n), z = a[1] + (b[1] - a[1]) * (i / n);
      for (const pocket of POCKET_CENTERS) {
        const r = mouthOf(pocket.id);
        const dx = x - pocket.x, dz = z - pocket.z, d = Math.hypot(dx, dz);
        if (d < r && d > 1e-6) { x = pocket.x + (dx / d) * r; z = pocket.z + (dz / d) * r; }
      }
      out.push([x, z]);
    }
  }
  // Shape y maps to world -z after the -90 degree X rotation used below.
  const shape = out.map(([x, z]) => [x, -z] as P2);
  return flip ? shape.reverse() : shape;
}

/** The outline of a rectangle (center cx,cz, half sizes) minus one pocket circle: the brass casting plates. */
function plateMinusPocket(cx: number, cz: number, hx: number, hz: number, px: number, pz: number, r: number): P2[] {
  const corners: P2[] = [[cx - hx, cz - hz], [cx + hx, cz - hz], [cx + hx, cz + hz], [cx - hx, cz + hz]];
  const out: P2[] = [];
  const step = 0.004;
  for (let edge = 0; edge < 4; edge += 1) {
    const a = corners[edge]!, b = corners[(edge + 1) % 4]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    let inside: P2[] = [];
    for (let i = 0; i < n; i += 1) {
      const x = a[0] + (b[0] - a[0]) * (i / n), z = a[1] + (b[1] - a[1]) * (i / n);
      const dx = x - px, dz = z - pz, d = Math.hypot(dx, dz);
      if (d < r) inside.push([px + (dx / Math.max(d, 1e-6)) * r, pz + (dz / Math.max(d, 1e-6)) * r]);
      else { if (inside.length) { out.push(...inside); inside = []; } out.push([x, z]); }
    }
    out.push(...inside);
  }
  return out.map(([x, z]) => [x, -z] as P2);
}

function circle(cx: number, cz: number, r: number, n = 40): P2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * r, -(cz + Math.sin(a) * r)] as P2;
  });
}

/** XZ-plane extrude: shape points in (x, -z), depth along +y from `y0`. */
function slab(name: string, mat: AuraMaterialSpec, shape: readonly P2[], holes: readonly (readonly P2[])[], y0: number, depth: number, bevel = 0, opts: { castShadow?: boolean; receiveShadow?: boolean } = {}) {
  return primitives.extrude({
    name,
    material: mat,
    castShadow: opts.castShadow ?? true,
    receiveShadow: opts.receiveShadow ?? true,
    params: bevel > 0
      ? { shape: { shape, holes }, depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 1 }
      : { shape: { shape, holes }, depth, extrusionMode: "linear", curveSegments: 1 }
  } as never).position(0, y0 + bevel, 0).rotate(-Math.PI / 2, 0, 0).toJSON();
}

const maybe = <T,>(value: T | null | undefined, spec: (value: T) => Record<string, unknown>): Record<string, unknown> => (value ? spec(value) : {});

export function buildBankScene(hdriUrl: string) {
  const envAssets = defineAuraAssets({
    poolHallHdr: { type: "texture", format: "hdr", url: hdriUrl }
  });
  const nodes: AuraNodeInput[] = [];

  // ---- materials ------------------------------------------------------------------------------
  // Rich Charlie microfiber velvet billiard baize (grazing velvet sheen + directional worsted nap + subtle chalk dust & wear marks)
  const baize = baizeMaps();
  const feltMat = material.felt({
    name: "tournament-baize-felt",
    color: "#05472a",
    roughness: 0.86,
    metallic: 0,
    sheen: 0.96,
    sheenColor: "#3cd488",
    sheenRoughness: 0.44,
    envMapIntensity: 0.2,
    ...maybe(baize, (b) => ({ texture: b.color, normal: b.normal, roughnessMap: b.roughness, normalScale: 0.88 }))
  } as AuraMaterialSpec);
  // Aura3D 6.4.2 `material.velvet` — plush brushed worsted-wool tournament baize on cushion rails & pocket liners
  const cushionFeltMat = material.velvet({
    color: "#064c2b",
    sheenColor: "#3cd488",
    fuzzRoughness: 0.42,
    subsurface: 0.22,
    sheenWeight: 1.15,
    baseRoughness: 0.86
  });
  const walnut = (key: string, repeat: readonly [number, number], rotation = 0, roughness = 0.18, envMapIntensity = 0.2) => {
    const map = walnutMap(key, repeat, rotation);
    return material.lacquer({
      name: `walnut-${key}`,
      color: map ? "#ffffff" : "#4a2210",
      roughness,
      clearcoat: 0.88,
      clearcoatRoughness: 0.06,
      ior: 1.54,
      envMapIntensity,
      ...(map ? { texture: map } : {})
    } as AuraMaterialSpec);
  };
  const railMat = walnut("rail", [1 / 1.4, 1 / 0.36], 0, 0.18, 0.2);
  const apronMat = walnut("apron", [2.4, 0.8], 0, 0.22, 0.18);
  const apronSideMat = walnut("apron-side", [1.4, 0.8], 0, 0.22, 0.18);
  const legMat = material.lacquer({ name: "walnut-leg", color: "#3b1b0c", roughness: 0.22, clearcoat: 0.88, clearcoatRoughness: 0.07, envMapIntensity: 0.18 } as AuraMaterialSpec);
  const brassMat = material.turnedMetal({ name: "lamp-brass", color: "#e5b95c", roughness: 0.2, clearcoat: 0.85, clearcoatRoughness: 0.08, envMapIntensity: 1.4 } as AuraMaterialSpec);
  const castingMat = material.turnedMetal({ name: "pocket-casting-polished-brass", color: "#ecc062", roughness: 0.16, clearcoat: 0.88, clearcoatRoughness: 0.06, envMapIntensity: 1.45 } as AuraMaterialSpec);
  const darkBrassMat = material.turnedMetal({ name: "aged-brass", color: "#b6883e", roughness: 0.28, clearcoat: 0.65, clearcoatRoughness: 0.12, envMapIntensity: 1.25 } as AuraMaterialSpec);
  const castIronMat = material.castIron({ name: "table-cast-iron", color: "#2d2a28", roughness: 0.54, envMapIntensity: 0.95 } as AuraMaterialSpec);
  const leather = leatherMap();
  const leatherMat = material.tooledLeather({
    name: "pocket-drop-leather",
    color: leather ? "#ffffff" : "#2e1a0f",
    roughness: 0.56,
    metallic: 0,
    clearcoat: 0.22,
    clearcoatRoughness: 0.38,
    side: "double",
    ...(leather ? { texture: leather } : {})
  } as AuraMaterialSpec);
  const pocketVoidMat = material.pbr({ name: "pocket-throat-shadow", color: "#050302", roughness: 1, metalness: 0 });
  const pearlMat = material.physical({ name: "mother-of-pearl-sight", color: "#f4eee0", roughness: 0.16, metallic: 0, clearcoat: 0.92, clearcoatRoughness: 0.04, iridescence: 0.85, envMapIntensity: 0.8 } as AuraMaterialSpec);
  const cueCeramicMat = material.physical({ name: "cue-ball-ceramic", color: "#f6efe0", roughness: 0.032, metallic: 0, clearcoat: 1.0, clearcoatRoughness: 0.018, ior: 1.58, envMapIntensity: 1.4 } as AuraMaterialSpec);
  const aimMat = material.pbr({ name: "aim-guide-mat", color: "#e0d6be", roughness: 0.85, metalness: 0, opacity: 0.34, envMapIntensity: 0.1 } as AuraMaterialSpec);
  const aimGhostMat = material.pbr({ name: "aim-ghost-mat", color: "#e8dfc8", roughness: 0.85, metalness: 0, opacity: 0.16, envMapIntensity: 0.08 } as AuraMaterialSpec);

  // ---- the table ----------------------------------------------------------------------------------
  // Slate bed baize with six real pocket holes; its top face is the physics felt plane (y = 0).
  const pocketHoles = POCKET_CENTERS.map((pocket) => circle(pocket.x, pocket.z, mouthOf(pocket.id)));
  const bedHalfX = CUSHION_BACK_X + 0.05, bedHalfZ = CUSHION_BACK_Z + 0.05;
  nodes.push(slab("felt", feltMat, [[-bedHalfX, -bedHalfZ], [bedHalfX, -bedHalfZ], [bedHalfX, bedHalfZ], [-bedHalfX, bedHalfZ]], pocketHoles, -0.04, 0.04, 0, { castShadow: false }));

  // Rubber-backed cushion noses, split at the pocket jaws exactly like the physics cushions.
  const cushion = (name: string, cx: number, cz: number, sx: number, sz: number) =>
    primitives.roundedBox({ name, material: cushionFeltMat, castShadow: false, receiveShadow: true, params: { radius: 0.012, widthSegments: 3 } } as never)
      .position(cx, 0.024, cz).scale([sx, 0.048, sz]).toJSON();
  const cornerGap = 0.1, sideGap = 0.095;
  const longHalf = (PLAY_HALF_X - cornerGap - sideGap) / 2, longCenter = (PLAY_HALF_X - cornerGap + sideGap) / 2;
  for (const side of [-1, 1] as const) {
    for (const sign of [-1, 1] as const) {
      nodes.push(cushion(`cushion-${side < 0 ? "north" : "south"}-${sign < 0 ? "west" : "east"}`, sign * longCenter, side * (PLAY_HALF_Z + 0.025), longHalf * 2, 0.05));
    }
    nodes.push(cushion(`cushion-${side < 0 ? "west" : "east"}`, side * (PLAY_HALF_X + 0.025), 0, 0.05, (PLAY_HALF_Z - cornerGap) * 2));
  }

  // Figured walnut rail frame, notched round each pocket, lacquered with a soft bevel.
  const railOuter: P2[] = [[-RAIL_OUTER_X, RAIL_OUTER_Z], [RAIL_OUTER_X, RAIL_OUTER_Z], [RAIL_OUTER_X, -RAIL_OUTER_Z], [-RAIL_OUTER_X, -RAIL_OUTER_Z]];
  nodes.push(slab("rail-walnut", railMat, railOuter, [rectWithPocketBites(CUSHION_BACK_X, CUSHION_BACK_Z)], -0.035, RAIL_TOP + 0.035, 0.009));

  // Mother-of-pearl diamond sights on the rail tops (one instanced draw).
  const sightLineX = CUSHION_BACK_X + 0.085, sightLineZ = CUSHION_BACK_Z + 0.085;
  const sights: { position: [number, number, number]; rotation: [number, number, number] }[] = [];
  for (const x of [-0.975, -0.65, -0.325, 0.325, 0.65, 0.975]) for (const z of [-sightLineZ, sightLineZ]) sights.push({ position: [x, RAIL_TOP + 0.001, z], rotation: [0, 0, 0] });
  for (const z of [-0.35, 0, 0.35]) for (const x of [-sightLineX, sightLineX]) sights.push({ position: [x, RAIL_TOP + 0.001, z], rotation: [0, Math.PI / 2, 0] });
  nodes.push(
    instances.cylinder({
      name: "rail-sights-pearl",
      material: pearlMat,
      castShadow: false,
      receiveShadow: true,
      params: { radialSegments: 4 },
      transforms: sights.map((s) => ({ ...s, scale: [0.036, 0.004, 0.022] }))
    } as never).toJSON()
  );

  // Brass corner and side castings framing each pocket, plus the leather drop cup below the mouth.
  for (const pocket of POCKET_CENTERS) {
    const r = mouthOf(pocket.id);
    const corner = pocket.id.startsWith("corner");
    const sx = Math.sign(pocket.x), sz = Math.sign(pocket.z);
    const plate = corner
      ? plateMinusPocket(pocket.x + sx * 0.05, pocket.z + sz * 0.05, 0.085, 0.085, pocket.x, pocket.z, r + 0.003)
      : plateMinusPocket(0, pocket.z + sz * 0.06, 0.085, 0.06, pocket.x, pocket.z, r + 0.003);
    nodes.push(slab(`pocket-casting-${pocket.id}`, castingMat, plate, [], RAIL_TOP - 0.006, 0.014, 0.004));
    nodes.push(
      primitives.lathe({
        name: `pocket-leather-${pocket.id}`,
        material: leatherMat,
        castShadow: false,
        receiveShadow: true,
        params: { points: [[r + 0.002, RAIL_TOP + 0.004], [r, -0.03], [r * 0.95, -0.09], [r * 0.72, -0.16], [r * 0.35, -0.19], [0.001, -0.195]], radialSegments: 36 }
      } as never).position(pocket.x, 0, pocket.z).toJSON(),
      primitives.cylinder({ name: `pocket-throat-${pocket.id}`, material: pocketVoidMat, castShadow: false, receiveShadow: false })
        .position(pocket.x, -0.12, pocket.z).scale([r * 1.7, 0.004, r * 1.7]).toJSON()
    );
  }

  // Cabinet: inset walnut apron with a darker base moulding, on six turned legs.
  nodes.push(
    primitives.box({ name: "table-apron", material: apronMat, castShadow: true, receiveShadow: true })
      .position(0, -0.125, 0).scale([RAIL_OUTER_X * 2 - 0.05, 0.17, RAIL_OUTER_Z * 2 - 0.05]).toJSON(),
    // Grained walnut facing boards over the rail's outer edge and the apron (the extrude side walls carry no grain).
    ...[[0, -1], [0, 1], [-1, 0], [1, 0]].map(([fx, fz]) => {
      const alongX = fx === 0;
      const off = 0.014;
      return primitives.roundedBox({ name: `table-facing-${fx}-${fz}`, material: alongX ? apronMat : apronSideMat, castShadow: true, receiveShadow: true, params: { radius: 0.006 } } as never)
        .position(fx * (RAIL_OUTER_X + off), -0.08, fz * (RAIL_OUTER_Z + off))
        .scale(alongX ? [RAIL_OUTER_X * 2 + off * 2 + 0.03, 0.245, 0.03] : [0.03, 0.245, RAIL_OUTER_Z * 2 + off * 2 - 0.03]).toJSON();
    }),
    primitives.roundedBox({ name: "table-apron-moulding", material: castIronMat, castShadow: false, receiveShadow: true, params: { radius: 0.006 } } as never)
      .position(0, -0.2, 0).scale([RAIL_OUTER_X * 2 - 0.02, 0.018, RAIL_OUTER_Z * 2 - 0.02]).toJSON()
  );
  const legProfile: [number, number][] = [
    [0.001, FLOOR_Y], [0.07, FLOOR_Y], [0.075, FLOOR_Y + 0.03], [0.055, FLOOR_Y + 0.06], [0.05, FLOOR_Y + 0.12],
    [0.085, FLOOR_Y + 0.22], [0.09, FLOOR_Y + 0.3], [0.06, FLOOR_Y + 0.4], [0.045, FLOOR_Y + 0.46],
    [0.06, FLOOR_Y + 0.5], [0.07, -0.22], [0.001, -0.21]
  ];
  for (const [x, z] of [[-1.3, -0.78], [1.3, -0.78], [-1.3, 0.78], [1.3, 0.78], [0, -0.78], [0, 0.78]] as const) {
    nodes.push(
      primitives.lathe({ name: `table-leg-${x}-${z}`, material: legMat, castShadow: true, receiveShadow: true, params: { points: legProfile, radialSegments: 28 } } as never)
        .position(x, 0, z).toJSON()
    );
  }

  // ---- room ---------------------------------------------------------------------------------------
  const floorMap = floorBoardMap([5, 4]);
  // Satin-lacquered oak strip floor: warm specular reflections without blowing out into HDRI haze.
  const floorMat = material.physical({ name: "oak-board-floor", color: floorMap ? "#ffffff" : "#26180f", roughness: 0.48, metallic: 0, clearcoat: 0.18, clearcoatRoughness: 0.36, envMapIntensity: 0.05, ...(floorMap ? { texture: floorMap } : {}) } as AuraMaterialSpec);
  const rug = rugMap();
  const rugMat = material.fabric({ name: "hall-rug-wool", color: rug ? "#ffffff" : "#4a1418", roughness: 0.95, sheen: 0.35, ...(rug ? { texture: rug } : {}) } as AuraMaterialSpec);
  const brick = brickMap([5, 1.6]);
  const brickMat = material.physical({ name: "hall-brick", color: brick ? "#ffffff" : "#3a1a10", roughness: 0.9, metallic: 0, ...(brick ? { texture: brick } : {}) } as AuraMaterialSpec);
  const brickSideMat = material.physical({ name: "hall-brick-east", color: brick ? "#ffffff" : "#3a1a10", roughness: 0.9, metallic: 0, ...(brickMap([4, 1.6]) ? { texture: brickMap([4, 1.6]) } : {}) } as AuraMaterialSpec);
  const wainscotMat = material.custom(vintageMahoganyWainscotShaderSpec());
  const panelMat = walnut("panel", [1, 1], 0, 0.28, 0.28);
  const shelfMat = walnut("shelf", [2, 0.3], 0, 0.28, 0.26);
  const feltBoardMat = material.velvet({
    color: "#0d3e24",
    sheenColor: "#36c97f",
    fuzzRoughness: 0.46,
    subsurface: 0.18,
    sheenWeight: 0.95,
    baseRoughness: 0.88
  });
  // Aura3D 6.4.2 `material.study` — Belgian billiard slate plinth trim & Calacatta marble bar ledge
  const slateTrimMat = material.study("slate-shingles", {
    scale: 3.4,
    seed: 17,
    color: "#2b3036",
    accentColor: "#171b20",
    roughness: 0.56,
    metallic: 0.06
  });
  const marbleBarMat = material.study("calacatta-marble", {
    scale: 2.2,
    seed: 42,
    color: "#e6ddd0",
    accentColor: "#6d645b",
    roughness: 0.24,
    metallic: 0.02
  });
  // Aura3D 6.4.2 `material.gemstone` — faceted emerald trophy orb & ruby crystal bar decanter accents
  const emeraldTrophyMat = material.gemstone({
    preset: "emerald",
    bounces: 4,
    ior: 1.58,
    dispersion: 0.032,
    spectralBands: 3
  });
  const rubyAccentMat = material.gemstone({
    preset: "ruby",
    bounces: 4,
    ior: 1.77,
    dispersion: 0.026,
    spectralBands: 3
  });

  const BACK_Z = -2.85, EAST_X = 3.9, WEST_X = -3.75, WALL_H = 3.4, WAINSCOT_H = 1.48;
  nodes.push(
    primitives.plane({ name: "hall-floor", material: floorMat, castShadow: false, receiveShadow: true, size: [11, 9] } as never)
      .position(0.1, FLOOR_Y, 0).toJSON(),
    primitives.plane({ name: "hall-rug", material: rugMat, castShadow: false, receiveShadow: true, size: [4.6, 3.2] } as never)
      .position(0, FLOOR_Y + 0.004, 0).toJSON(),
    shadows.contact({ name: "table-plinth-shadow", position: [0, FLOOR_Y + 0.008, 0], footprint: [3.6, 2.3], opacity: 0.6, color: "#030202" }).toJSON(),
    // back (north) wall: brick above dimly-lit vintage figured mahogany & inlaid brass wainscoting (kills upper-left pitch-black void)
    primitives.box({ name: "hall-wall-north-brick", material: brickMat, castShadow: false, receiveShadow: true })
      .position(0.1, FLOOR_Y + WALL_H / 2, BACK_Z - 0.05).scale([11, WALL_H, 0.1]).toJSON(),
    primitives.box({ name: "hall-wainscot-north", material: wainscotMat, castShadow: false, receiveShadow: true })
      .position(0.1, FLOOR_Y + WAINSCOT_H / 2, BACK_Z + 0.02).scale([11, WAINSCOT_H, 0.06]).toJSON(),
    primitives.box({ name: "hall-chair-rail-north", material: brassMat, castShadow: false, receiveShadow: true })
      .position(0.1, FLOOR_Y + WAINSCOT_H + 0.018, BACK_Z + 0.065).scale([11, 0.036, 0.048]).toJSON(),
    primitives.box({ name: "hall-picture-rail-north", material: darkBrassMat, castShadow: false, receiveShadow: true })
      .position(0.1, FLOOR_Y + 2.38, BACK_Z + 0.055).scale([11, 0.028, 0.04]).toJSON(),
    primitives.box({ name: "hall-skirting-north", material: slateTrimMat, castShadow: false, receiveShadow: true })
      .position(0.1, FLOOR_Y + 0.06, BACK_Z + 0.06).scale([11, 0.12, 0.05]).toJSON(),
    // Belgian slate hearth mantel trim & trophy pedestal shelf on the north wall below the wall clock (clear of table)
    primitives.box({ name: "hall-slate-hearth-plinth", material: slateTrimMat, castShadow: false, receiveShadow: true })
      .position(1.35, FLOOR_Y + 1.38, BACK_Z + 0.075).scale([0.96, 0.16, 0.05]).toJSON(),
    primitives.roundedBox({ name: "hall-trophy-ledge", material: marbleBarMat, castShadow: true, receiveShadow: true, params: { radius: 0.008 } } as never)
      .position(1.35, FLOOR_Y + 1.48, BACK_Z + 0.18).scale([0.74, 0.042, 0.26]).toJSON(),
    primitives.lathe({ name: "hall-trophy-cup-base", material: brassMat, castShadow: true, receiveShadow: true, params: { points: [[0.001, 0], [0.068, 0], [0.062, 0.022], [0.026, 0.052], [0.022, 0.11], [0.056, 0.145], [0.062, 0.16], [0.001, 0.155]], radialSegments: 24 } } as never)
      .position(1.35, FLOOR_Y + 1.50, BACK_Z + 0.18).toJSON(),
    primitives.sphere({ name: "hall-trophy-gemstone-orb", material: emeraldTrophyMat, castShadow: true, receiveShadow: false, params: { widthSegments: 32, heightSegments: 24 } })
      .position(1.35, FLOOR_Y + 1.72, BACK_Z + 0.18).scale(0.115).toJSON(),
    primitives.cylinder({ name: "hall-trophy-side-plinth", material: darkBrassMat, castShadow: false, receiveShadow: true })
      .position(1.13, FLOOR_Y + 1.525, BACK_Z + 0.18).scale([0.052, 0.048, 0.052]).toJSON(),
    primitives.sphere({ name: "hall-trophy-ruby-cue-accent", material: rubyAccentMat, castShadow: false, receiveShadow: false, params: { widthSegments: 28, heightSegments: 20 } })
      .position(1.13, FLOOR_Y + 1.585, BACK_Z + 0.18).scale(0.068).toJSON(),
    // west wall: encloses the upper-left billiards-hall corner with vintage mahogany wainscoting, brass rails & warm club sconces
    primitives.box({ name: "hall-wall-west-brick", material: brickSideMat, castShadow: false, receiveShadow: true })
      .position(WEST_X - 0.05, FLOOR_Y + WALL_H / 2, 0).scale([0.1, WALL_H, 9]).toJSON(),
    primitives.box({ name: "hall-wainscot-west", material: wainscotMat, castShadow: false, receiveShadow: true })
      .position(WEST_X + 0.02, FLOOR_Y + WAINSCOT_H / 2, 0).scale([0.06, WAINSCOT_H, 9]).toJSON(),
    primitives.box({ name: "hall-chair-rail-west", material: brassMat, castShadow: false, receiveShadow: true })
      .position(WEST_X + 0.065, FLOOR_Y + WAINSCOT_H + 0.018, 0).scale([0.048, 0.036, 9]).toJSON(),
    primitives.box({ name: "hall-picture-rail-west", material: darkBrassMat, castShadow: false, receiveShadow: true })
      .position(WEST_X + 0.055, FLOOR_Y + 2.38, 0).scale([0.04, 0.028, 9]).toJSON(),
    // east wall: brick, wainscot and the bar shelves
    primitives.box({ name: "hall-wall-east-brick", material: brickSideMat, castShadow: false, receiveShadow: true })
      .position(EAST_X + 0.05, FLOOR_Y + WALL_H / 2, 0).scale([0.1, WALL_H, 9]).toJSON(),
    primitives.box({ name: "hall-wainscot-east", material: wainscotMat, castShadow: false, receiveShadow: true })
      .position(EAST_X - 0.02, FLOOR_Y + WAINSCOT_H / 2, 0).scale([0.06, WAINSCOT_H, 9]).toJSON(),
    primitives.box({ name: "hall-chair-rail-east", material: darkBrassMat, castShadow: false, receiveShadow: true })
      .position(EAST_X - 0.06, FLOOR_Y + WAINSCOT_H + 0.015, 0).scale([0.04, 0.03, 9]).toJSON()
  );
  // raised mahogany wainscot pilasters & framed brass wall plaques wrapping north, west and east walls (1 instanced draw)
  const northPanels = Array.from({ length: 12 }, (_, i) => ({ position: [-4.1 + i * 0.82, FLOOR_Y + 0.72, BACK_Z + 0.06] as [number, number, number], scale: [0.66, 0.96, 0.025] as [number, number, number] }));
  const westPanels = Array.from({ length: 10 }, (_, i) => ({ position: [WEST_X + 0.06, FLOOR_Y + 0.72, -3.6 + i * 0.86] as [number, number, number], scale: [0.025, 0.96, 0.7] as [number, number, number] }));
  const eastPanels = Array.from({ length: 10 }, (_, i) => ({ position: [EAST_X - 0.06, FLOOR_Y + 0.72, -4 + i * 0.86] as [number, number, number], scale: [0.025, 0.96, 0.7] as [number, number, number] }));
  nodes.push(
    instances.box({ name: "hall-wainscot-panels", material: panelMat, castShadow: false, receiveShadow: true, transforms: [...northPanels, ...westPanels, ...eastPanels] } as never).toJSON()
  );

  // Scoreboard: walnut frame, felt back, two brass wires of ivory and ebony beads.
  const boardX = -0.55, boardY = FLOOR_Y + 1.85, boardZ = BACK_Z + 0.08;
  nodes.push(
    primitives.roundedBox({ name: "hall-scoreboard-frame", material: shelfMat, castShadow: true, receiveShadow: true, params: { radius: 0.02 } } as never)
      .position(boardX, boardY, boardZ).scale([1.6, 0.62, 0.06]).toJSON(),
    primitives.box({ name: "hall-scoreboard-felt", material: feltBoardMat, castShadow: false, receiveShadow: true })
      .position(boardX, boardY, boardZ + 0.032).scale([1.46, 0.5, 0.01]).toJSON()
  );
  const beadTransforms: { position: [number, number, number]; scale: number }[] = [];
  const beadColors: string[] = [];
  for (const [row, y] of [[0, boardY + 0.11], [1, boardY - 0.11]] as const) {
    nodes.push(
      primitives.cylinder({ name: `hall-scoreboard-wire-${row}`, material: brassMat, castShadow: false })
        .position(boardX, y, boardZ + 0.06).rotate(0, 0, Math.PI / 2).scale([0.006, 1.42, 0.006]).toJSON()
    );
    const left = row === 0 ? 7 : 4;
    for (let i = 0; i < 20; i += 1) {
      const x = i < left ? boardX - 0.68 + i * 0.05 : boardX + 0.68 - (19 - i) * 0.05;
      beadTransforms.push({ position: [x, y, boardZ + 0.06], scale: 0.042 });
      beadColors.push(Math.floor(i / 5) % 2 === 0 ? "#e9dfc6" : "#1a1410");
    }
  }
  nodes.push(instances.sphere({ name: "hall-scoreboard-beads", material: material.ceramic({ name: "score-bead", color: "#ffffff", roughness: 0.2 }), castShadow: false, receiveShadow: true, transforms: beadTransforms, colors: beadColors } as never).toJSON());

  // Bar shelves on the east wall: three walnut boards on brass brackets with bottles (instanced lathe).
  const bottleProfile: [number, number][] = [[0.001, 0], [0.036, 0], [0.038, 0.012], [0.038, 0.2], [0.03, 0.24], [0.013, 0.27], [0.012, 0.33], [0.014, 0.335], [0.001, 0.34]];
  const bottleTransforms: { position: [number, number, number]; scale: number }[] = [];
  const bottleColors: string[] = [];
  const glassHues = ["#5a2a0c", "#1d3b1a", "#7a4a12", "#2a1a10", "#3c0f14", "#56401a", "#1a2a2e"];
  const shelfZ0 = -1.3;
  for (const [index, y] of [FLOOR_Y + 1.35, FLOOR_Y + 1.75, FLOOR_Y + 2.15].entries()) {
    nodes.push(
      primitives.box({ name: `hall-bar-shelf-${index}`, material: shelfMat, castShadow: true, receiveShadow: true })
        .position(EAST_X - 0.14, y, shelfZ0 + 1.1).scale([0.26, 0.035, 2.4]).toJSON()
    );
    for (let i = 0; i < 13; i += 1) {
      const jitter = ((i * 7 + index * 3) % 5) / 5;
      bottleTransforms.push({ position: [EAST_X - 0.15 + (jitter - 0.5) * 0.06, y + 0.018, shelfZ0 + 0.05 + i * 0.17 + jitter * 0.03], scale: 0.85 + jitter * 0.35 });
      bottleColors.push(glassHues[(i + index * 2) % glassHues.length]!);
    }
  }
  const barBacklightMat = material.emissive({ name: "bar-shelf-strip-practical", color: "#ffdfa8", emissive: "#ffb347", emissiveIntensity: 3.2, practical: true });
  nodes.push(
    instances.lathe({ name: "hall-bar-bottles", material: material.physical({ name: "bottle-glass", color: "#ffffff", roughness: 0.06, metallic: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.4 } as AuraMaterialSpec), castShadow: true, receiveShadow: true, params: { points: bottleProfile, radialSegments: 16 }, transforms: bottleTransforms, colors: bottleColors } as never).toJSON(),
    primitives.box({ name: "hall-bar-backboard", material: wainscotMat, castShadow: false, receiveShadow: true })
      .position(EAST_X - 0.035, FLOOR_Y + 1.75, shelfZ0 + 1.1).scale([0.02, 1.1, 2.5]).toJSON(),
    primitives.box({ name: "hall-bar-strip-low", material: barBacklightMat, castShadow: false, receiveShadow: false })
      .position(EAST_X - 0.055, FLOOR_Y + 1.38, shelfZ0 + 1.1).scale([0.012, 0.018, 2.34]).toJSON(),
    primitives.box({ name: "hall-bar-strip-mid", material: barBacklightMat, castShadow: false, receiveShadow: false })
      .position(EAST_X - 0.055, FLOOR_Y + 1.78, shelfZ0 + 1.1).scale([0.012, 0.018, 2.34]).toJSON(),
    // Calacatta marble billiard-bar counter top & Belgian slate backsplash trim on the east wall
    primitives.roundedBox({ name: "hall-bar-marble-counter", material: marbleBarMat, castShadow: true, receiveShadow: true, params: { radius: 0.012 } } as never)
      .position(EAST_X - 0.24, FLOOR_Y + 0.96, shelfZ0 + 1.1).scale([0.44, 0.056, 2.52]).toJSON(),
    primitives.box({ name: "hall-bar-slate-apron", material: slateTrimMat, castShadow: false, receiveShadow: true })
      .position(EAST_X - 0.06, FLOOR_Y + 1.14, shelfZ0 + 1.1).scale([0.03, 0.34, 2.48]).toJSON(),
    primitives.sphere({ name: "hall-bar-ruby-decanter-orb", material: rubyAccentMat, castShadow: false, receiveShadow: false, params: { widthSegments: 24, heightSegments: 18 } })
      .position(EAST_X - 0.22, FLOOR_Y + 1.055, shelfZ0 + 0.32).scale(0.12).toJSON()
  );

  // Brass wall sconces framing the scoreboard and the north-west & west vintage mahogany wainscoting
  const sconceBulbMat = material.emissive({ name: "sconce-bulb-practical", color: "#fff2d4", emissive: "#ffbe6b", emissiveIntensity: 3.4, practical: true });
  for (const x of [boardX - 2.35, boardX - 1.25, boardX + 1.25]) {
    nodes.push(
      primitives.roundedBox({ name: `hall-sconce-plate-${x.toFixed(2)}`, material: brassMat, castShadow: false, params: { radius: 0.01 } } as never)
        .position(x, boardY + 0.1, BACK_Z + 0.03).scale([0.09, 0.16, 0.02]).toJSON(),
      primitives.lathe({ name: `hall-sconce-shade-${x.toFixed(2)}`, material: material.physical({ name: "sconce-glass", color: "#f3d9a6", roughness: 0.4, metallic: 0, side: "double" } as AuraMaterialSpec), castShadow: false, params: { points: [[0.03, 0], [0.045, 0.03], [0.07, 0.12]], radialSegments: 20 } } as never)
        .position(x, boardY + 0.12, BACK_Z + 0.12).toJSON(),
      primitives.sphere({ name: `hall-sconce-bulb-${x.toFixed(2)}`, material: sconceBulbMat, castShadow: false })
        .position(x, boardY + 0.16, BACK_Z + 0.12).scale(0.05).toJSON()
    );
  }
  for (const wz of [-1.45, 0.35] as const) {
    nodes.push(
      primitives.roundedBox({ name: `hall-west-sconce-plate-${wz.toFixed(2)}`, material: brassMat, castShadow: false, params: { radius: 0.01 } } as never)
        .position(WEST_X + 0.03, boardY + 0.1, wz).scale([0.02, 0.16, 0.09]).toJSON(),
      primitives.lathe({ name: `hall-west-sconce-shade-${wz.toFixed(2)}`, material: material.physical({ name: "sconce-glass", color: "#f3d9a6", roughness: 0.4, metallic: 0, side: "double" } as AuraMaterialSpec), castShadow: false, params: { points: [[0.03, 0], [0.045, 0.03], [0.07, 0.12]], radialSegments: 20 } } as never)
        .position(WEST_X + 0.12, boardY + 0.12, wz).toJSON(),
      primitives.sphere({ name: `hall-west-sconce-bulb-${wz.toFixed(2)}`, material: sconceBulbMat, castShadow: false })
        .position(WEST_X + 0.12, boardY + 0.16, wz).scale(0.05).toJSON()
    );
  }

  // Generated hall props (cue rack and clock on the wall, lounge chair in the corner).
  nodes.push(
    model(assets.bankCueRack, { name: "hall-cue-rack", role: "setDressing", scaleMode: "fit", targetHeight: 1.3, castShadow: true, receiveShadow: true })
      .position(-2.35, FLOOR_Y + 0.62, BACK_Z + 0.12).toJSON(),
    model(assets.bankWallClock, { name: "hall-wall-clock", role: "setDressing", scaleMode: "fit", targetHeight: 0.5, castShadow: true, receiveShadow: false })
      .position(1.35, FLOOR_Y + 1.85, BACK_Z + 0.08).toJSON(),
    model(assets.bankLoungeSeat, { name: "hall-lounge-chair", role: "setDressing", scaleMode: "fit", targetHeight: 0.95, castShadow: true, receiveShadow: true })
      .position(3.05, FLOOR_Y, -2.15).rotate(0, -0.7, 0).toJSON()
  );

  // Aura3D 6.4.2 `prefabs.neonSign` — warm classic "8-BALL" billiards lounge neon sign mounted on the back brick wall
  const neonColor = "#ff9c42";
  const loungeNeon = prefabs.neonSign({
    text: "8-BALL",
    color: neonColor,
    flicker: "buzz",
    emissive: 3.4,
    tubeRadius: 0.013,
    letterHeight: 0.28,
    backingFrame: true,
    seed: 808
  });
  const neonParts: AuraNodeInput[] = [];
  if (loungeNeon.spec.backingGeometry) {
    const bg = loungeNeon.spec.backingGeometry;
    neonParts.push(
      geometry.custom(
        geometry.define({ positions: bg.positions, normals: bg.normals, uvs: bg.uvs, indices: bg.indices }),
        { name: "hall-neon-8ball-backing", material: material.pbr({ color: "#19120e", roughness: 0.55, metalness: 0.55 }), castShadow: false, receiveShadow: true }
      ).toJSON()
    );
  }
  const tg = loungeNeon.spec.tubeGeometry;
  neonParts.push(
    geometry.custom(
      geometry.define({ positions: tg.positions, normals: tg.normals, uvs: tg.uvs, indices: tg.indices }),
      {
        name: NEON_LOUNGE_NODE,
        material: material.pbr({ name: "neon-8ball-practical", color: "#ffd39c", emissive: neonColor, emissiveIntensity: 3.4, roughness: 0.16, practical: true }),
        castShadow: false,
        receiveShadow: false
      }
    ).runtime(game.runtimeNode(NEON_LOUNGE_NODE)).toJSON()
  );
  nodes.push(
    group("hall-neon-8ball-sign", neonParts, { position: [1.35, FLOOR_Y + 2.52, BACK_Z + 0.08] }).toJSON()
  );

  // Aura3D 6.4.2 `world.fireflies` — 48 subtle warm sunlit floating chalk/dust motes drifting through the overhead lamp cone
  const moteCount = 48;
  const chalkMotes = world.fireflies({
    count: moteCount,
    color: "#ffe3a8",
    syncPulse: 0.45,
    area: [3.2, 1.55, 2.1],
    baseFrequency: 0.85,
    frequencySpread: 0.42,
    pulseSharpness: 1.8,
    seed: 8192
  });
  const moteField = chalkMotes.field;
  const moteTransforms: AuraTransformSpec[] = new Array(moteCount);
  const packMotes = () => {
    for (let i = 0; i < moteCount; i += 1) {
      const i3 = i * 3;
      const pulse = 0.45 + 0.75 * moteField.intensities[i]!;
      const r = (0.0055 + (moteField.sizes[i]! - 0.08) * 0.04) * pulse;
      moteTransforms[i] = {
        position: [moteField.positions[i3]!, moteField.positions[i3 + 1]! - 0.12, moteField.positions[i3 + 2]!],
        scale: [r, r, r]
      };
    }
  };
  packMotes();
  nodes.push(
    instances.sphere({
      name: CHALK_MOTES_NODE,
      transforms: moteTransforms,
      // Dust has no light of its own: it shows where the lamp catches it.
      material: material.pbr({
        color: "#ffedc2",
        opacity: 0.48,
        transparent: true,
        depthWrite: false,
        roughness: 0.3
      }),
      castShadow: false,
      receiveShadow: false
    }).runtime(game.runtimeNode(CHALK_MOTES_NODE)).toJSON()
  );

  // Aura3D 6.4.2 `shadows.vsm` — billiard hall toroidal Virtual Shadow Maps + live controller snapped to camera
  const hallVsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "billiard-hall-vsm",
    sunDirection: [0.16, -0.96, 0.22],
    intensity: 0.42,
    poolProfile: "desktop"
  });
  nodes.push(hallVsm.toJSON());
  const hallVsmController = hallVsm.createController();

  const neonLevel = createEasedLevel();
  activeBankAtmosphere = {
    step(dt: number, timeSec: number, neonHandle: any, motesHandle: any, cameraPosition?: readonly [number, number, number]): void {
      if (cameraPosition) {
        hallVsm.snapOrigin(cameraPosition, 0);
        void hallVsmController;
      }
      if (dt <= 0) return;
      const clampedDt = Math.min(dt, 0.05);
      if (neonHandle) {
        const flick = loungeNeon.handle.sampleFlicker(timeSec);
        neonHandle.setEmissive?.(neonColor, neonLevel(flick.effectiveEmissive, clampedDt));
      }
      if (motesHandle) {
        chalkMotes.step(clampedDt);
        packMotes();
        motesHandle.setInstances?.(moteTransforms);
      }
    }
  };

  // ---- pendant lamp -----------------------------------------------------------------------------
  // A long enamel canopy with brass trim and finials hung on two link chains; its opal diffuser glows from below.
  const enamelMat = material.lacquer({ name: "lamp-canopy-green-enamel", color: "#0f3a24", roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 });
  const liningMat = material.pbr({ name: "lamp-canopy-lining", color: "#efe3c8", roughness: 0.6, metalness: 0 });
  // Reeded opal glass skirt tucked inside the canopy, and an egg-crate louvre over the opal diffuser underneath, so
  // the lit underside reads as a fixture (hot centre, amber ends, louvre bars) rather than a flat cream slab.
  const reeded = reededGlassMap();
  const glowBandMat = material.emissive({ name: "lamp-opal-band-practical", color: "#ffe5b8", emissive: "#ffc476", emissiveIntensity: 1.85, practical: true, ...(reeded ? { texture: reeded, emissiveMap: reeded } : {}) } as AuraMaterialSpec);
  const louvre = diffuserMap();
  const diffuserMat = material.emissive({ name: "lamp-diffuser-practical", color: "#fff6e0", emissive: "#ffda9e", emissiveIntensity: 3.0, practical: true, ...(louvre ? { texture: louvre, emissiveMap: louvre } : {}) } as AuraMaterialSpec);
  const trimMat = material.turnedMetal({ name: "lamp-trim-brass", color: "#9c7838", roughness: 0.32, envMapIntensity: 1.2 });
  const rimY = LAMP_SHADE_RIM_Y;
  const lampParts: AuraNodeInput[] = [
    primitives.roundedBox({ name: "lamp-canopy", material: enamelMat, castShadow: false, receiveShadow: false, params: { radius: 0.05, widthSegments: 4 } } as never)
      .position(0, rimY + 0.12, 0).scale([1.72, 0.15, 0.5]).toJSON(),
    primitives.box({ name: "lamp-canopy-lining", material: liningMat, castShadow: false, receiveShadow: false })
      .position(0, rimY + 0.03, 0).scale([1.64, 0.05, 0.42]).toJSON(),
    primitives.plane({ name: "lamp-diffuser", material: diffuserMat, castShadow: false, receiveShadow: false, size: [1.58, 0.38] } as never)
      .position(0, rimY + 0.004, 0).rotate(Math.PI, 0, 0).toJSON(),
    primitives.roundedBox({ name: "lamp-glow-band", material: glowBandMat, castShadow: false, receiveShadow: false, params: { radius: 0.006 } } as never)
      .position(0, rimY + 0.03, 0).scale([1.69, 0.034, 0.47]).toJSON(),
    primitives.roundedBox({ name: "lamp-trim-lower", material: trimMat, castShadow: false, params: { radius: 0.005 } } as never)
      .position(0, rimY + 0.007, 0).scale([1.73, 0.012, 0.51]).toJSON(),
    primitives.roundedBox({ name: "lamp-trim-upper", material: brassMat, castShadow: false, params: { radius: 0.006 } } as never)
      .position(0, rimY + 0.19, 0).scale([1.6, 0.016, 0.36]).toJSON()
  ];
  for (const side of [-1, 1] as const) {
    lampParts.push(
      primitives.lathe({ name: `lamp-finial-${side}`, material: brassMat, castShadow: false, params: { points: [[0.001, 0], [0.03, 0.01], [0.035, 0.03], [0.018, 0.05], [0.026, 0.07], [0.001, 0.1]], radialSegments: 20 } } as never)
        .position(side * 0.9, rimY + 0.06, 0).rotate(0, 0, -side * Math.PI / 2).toJSON(),
      primitives.lathe({ name: `lamp-hanger-${side}`, material: brassMat, castShadow: false, params: { points: [[0.001, 0], [0.03, 0], [0.03, 0.02], [0.012, 0.05], [0.001, 0.06]], radialSegments: 16 } } as never)
        .position(side * 0.6, rimY + 0.195, 0).toJSON()
    );
    // link chain from the hanger to the ceiling rose
    const links = Array.from({ length: 46 }, (_, i) => ({
      position: [side * 0.6, rimY + 0.27 + i * 0.042, 0] as [number, number, number],
      rotation: [0, i % 2 === 0 ? 0 : Math.PI / 2, 0] as [number, number, number],
      scale: [0.07, 0.11, 0.07] as [number, number, number]
    }));
    lampParts.push(
      instances.torus({ name: `lamp-chain-${side}`, material: castIronMat, castShadow: false, params: { tube: 0.12, radialSegments: 14, tubularSegments: 6 }, transforms: links } as never).toJSON(),
      primitives.lathe({ name: `lamp-ceiling-rose-${side}`, material: castIronMat, castShadow: false, params: { points: [[0.001, 0], [0.06, 0.005], [0.07, 0.03], [0.001, 0.035]], radialSegments: 20 } } as never)
        .position(side * 0.6, rimY + 2.2, 0).toJSON()
    );
  }
  nodes.push(group(LAMP_NODE, lampParts).runtime(game.runtimeNode(LAMP_NODE, { tags: ["lamp"] })).toJSON());

  // ---- balls ----------------------------------------------------------------------------------------
  // Cue ball: the admitted ivory GLB under a glazed ceramic coat. Object balls: printed solids/stripes with numbers.
  nodes.push(
    model(assets.bankShotBall00, { name: "ball-00", scaleMode: "world", material: cueCeramicMat, castShadow: true, receiveShadow: true })
      .position(0, -5, 0).scale(BALL_DIAMETER).runtime(game.runtimeNode("ball-00", { tags: ["physics-synced"] })).toJSON()
  );
  for (let number = 1; number <= 15; number += 1) {
    const name = `ball-${String(number).padStart(2, "0")}`;
    const skin = ballMap(number);
    const ballMat = material.physical({
      name: `${name}-resin`,
      color: skin ? "#ffffff" : number === 8 ? "#090a0d" : "#d41e1c",
      roughness: 0.032,
      metallic: 0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.018,
      ior: 1.58,
      envMapIntensity: 1.45,
      ...(skin ? { texture: skin } : {})
    } as AuraMaterialSpec);
    nodes.push(
      primitives.sphere({ name, material: ballMat, castShadow: true, receiveShadow: true, params: { widthSegments: 48, heightSegments: 32 } })
        .position(0, -5, 0).scale(BALL_DIAMETER).runtime(game.runtimeNode(name, { tags: ["physics-synced"] })).toJSON()
    );
  }

  // ---- cue stick ---------------------------------------------------------------------------------
  // Turned cue, tip at the group origin, strike axis +X, butt raised 4 degrees: chalked tip, ivory ferrule, maple
  // shaft, steel joint, ebony forearm, linen wrap, walnut butt sleeve with a brass ring, rubber bumper.
  const turned = (name: string, mat: AuraMaterialSpec, points: [number, number][]) =>
    primitives.lathe({ name, material: mat, castShadow: true, receiveShadow: false, params: { points, radialSegments: 20 } } as never)
      .rotate(0, 0, -Math.PI / 2 - 0.07).toJSON();
  const cueParts: AuraNodeInput[] = [
    turned("cue-tip", material.pbr({ name: "cue-tip-chalked", color: "#3b6fb4", roughness: 0.9, metalness: 0 }), [[0.001, 0], [0.004, -0.0008], [0.0062, -0.0035], [0.0064, -0.011]]),
    turned("cue-ferrule", material.ceramic({ name: "cue-ferrule-ivory", color: "#efe8d8", roughness: 0.2 }), [[0.0064, -0.011], [0.0064, -0.036]]),
    turned("cue-shaft", material.lacquer({ name: "cue-shaft-maple", color: "#e3c48e", roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1 }), [[0.0064, -0.036], [0.0068, -0.3], [0.0086, -0.55], [0.0106, -0.74]]),
    turned("cue-joint", material.turnedMetal({ name: "cue-joint-steel", color: "#c9ccd0", roughness: 0.22 }), [[0.0106, -0.74], [0.0113, -0.742], [0.0113, -0.766], [0.0112, -0.768]]),
    turned("cue-forearm", material.lacquer({ name: "cue-forearm-ebony", color: "#1a0f0a", roughness: 0.2, clearcoat: 1 }), [[0.0112, -0.768], [0.0128, -1.05]]),
    turned("cue-wrap", material.fabric({ name: "cue-wrap-linen", color: "#2b2a2e", roughness: 0.85 }), [[0.0129, -1.05], [0.0139, -1.3]]),
    turned("cue-ring", brassMat, [[0.014, -1.3], [0.0143, -1.302], [0.0143, -1.312], [0.0142, -1.314]]),
    turned("cue-butt", material.lacquer({ name: "cue-butt-walnut", color: "#4a2412", roughness: 0.22, clearcoat: 1 }), [[0.0142, -1.314], [0.015, -1.455]]),
    turned("cue-bumper", material.pbr({ name: "cue-bumper-rubber", color: "#0c0c0c", roughness: 0.8, metalness: 0 }), [[0.015, -1.455], [0.0145, -1.47], [0.001, -1.472]])
  ];
  nodes.push(group("cue-stick", cueParts).position(0, -5, 0).runtime(game.runtimeNode("cue-stick", { tags: ["cue"] })).toJSON());

  nodes.push(
    primitives.sphere({ name: "cue-ghost", material: aimMat, castShadow: false }).position(0, -5, 0).scale(BALL_DIAMETER)
      .runtime(game.runtimeNode("cue-ghost", { tags: ["cue-ghost"] })).toJSON(),
    primitives.box({ name: "aim-line", material: aimMat, castShadow: false }).position(0, -5, 0).scale([1, 0.004, 0.004])
      .runtime(game.runtimeNode("aim-line", { tags: ["aim-preview"] })).toJSON(),
    primitives.box({ name: "aim-bank", material: aimMat, castShadow: false }).position(0, -5, 0).scale([1, 0.004, 0.004])
      .runtime(game.runtimeNode("aim-bank", { tags: ["aim-preview"] })).toJSON(),
    // Projected contact: the ghost ball where the cue ball meets the object ball, the object ball's departure
    // line (along the contact normal) and the cue ball's tangent deflection line.
    primitives.sphere({ name: "aim-ghost", material: aimGhostMat, castShadow: false }).position(0, -5, 0).scale(BALL_DIAMETER)
      .runtime(game.runtimeNode("aim-ghost", { tags: ["aim-preview"] })).toJSON(),
    primitives.box({ name: "aim-object", material: aimMat, castShadow: false }).position(0, -5, 0).scale([1, 0.004, 0.004])
      .runtime(game.runtimeNode("aim-object", { tags: ["aim-preview"] })).toJSON(),
    primitives.box({ name: "aim-tangent", material: aimMat, castShadow: false }).position(0, -5, 0).scale([1, 0.004, 0.004])
      .runtime(game.runtimeNode("aim-tangent", { tags: ["aim-preview"] })).toJSON()
  );

  // ---- light -------------------------------------------------------------------------------------------
  // Luxury tournament billiard hall: one warm 3000K pendant key casting PCSS contact-hardening shadows underneath
  // every ball, balanced warm hall IBL (higher diffuse fill than specular to keep zero softbox glare on rails), and
  // two warm tungsten practicals giving the lounge chair, bar bottles, wainscot, and oak floor inviting depth.
  nodes.push(
    environments.hdri({
      name: "pool-hall hdri reflections",
      texture: envAssets.poolHallHdr,
      color: "#ffc985",
      intensity: 0.34,
      diffuseIntensity: 0.36,
      specularIntensity: 0.12,
      rotation: 0.4,
      background: false
    }).toJSON(),
    lights.spot({
      name: "pendant spot",
      color: "#ffd9a3",
      intensity: KEY_SPOT_INTENSITY,
      position: [...KEY_SPOT_POSITION],
      target: [0, 0, 0],
      angle: 1.08,
      penumbra: 0.72,
      decay: 1.45,
      distance: 5.8,
      shadow: {
        mapSize: 1024,
        softness: 1.6,
        filter: "pcss",
        normalBias: 0.005,
        bias: -0.0004,
        camera: { near: 0.15, far: 4.5 }
      }
    }).runtime({ id: KEY_SPOT_NODE }).toJSON(),
    // Aura3D 6.4.2 analytic Heitz LTC rectangular area light (`lights.area({ shape: "rect" })`) matching the 1.58 x 0.38 m brass pendant canopy diffuser
    lights.area({
      name: "pendant ltc brass lamp",
      shape: "rect",
      color: "#ffe5b8",
      intensity: 4.8,
      size: [1.58, 0.38],
      position: [0, LAMP_SHADE_RIM_Y - 0.015, 0],
      direction: [0, -1, 0],
      up: [0, 0, -1]
    }).toJSON(),
    lights.point({ name: "scoreboard wall sconce", color: "#ffa84d", intensity: 3.4, distance: 11.5, position: [-2.15, boardY + 0.55, BACK_Z + 0.72], shadow: false }).toJSON()
  );

  // Subtle warm club atmosphere + Aura3D 6.4.2 WebGPU post stack: warm dimly-lit mahogany hall depth (zero pitch-black crush),
  // thin-geometry-safe table contact AO, felt tungsten bounce, contact shadows, crisp SSR on rails/brass/resin balls,
  // glare-controlled HDR bloom, rich tungsten grade, and subtle club vignette.
  nodes.push(
    effects.fog({ name: "hall smoke", mode: "exp2", color: "#21130b", density: 0.022 } as never).toJSON(),
    effects.ambientOcclusion({ name: "table gtao", intensity: 1.55, radius: 0.18, thickness: 0.09, falloff: 0.55, multiBounce: true }).toJSON(),
    effects.indirectLight({ name: "felt tungsten bounce", radius: 1.4, intensity: 0.32, depthCutoff: 0.06, diffuseColor: "#ffdcb0", probeColor: "#332116" }).toJSON(),
    effects.contactShadows({ length: 0.12, thickness: 0.018, steps: 16, intensity: 1, lights: "shadowed" }).toJSON(),
    effects.screenSpaceReflections({ name: "lacquer and resin reflections", intensity: 1.0, roughness: 0.22, maxDistance: 4.8, thickness: 0.045 }).toJSON(),
    effects.cinematicBloom({ threshold: 1.08, knee: 0.36, clampLuminance: 6.0, intensity: 0.44, maxIntensity: 0.72, radius: 0.48, color: "#ffca7a", antiBlowout: true }).toJSON(),
    effects.colorGrade({ name: "tungsten hall grade", contrast: 1.15, saturation: 1.15, vibrance: 0.22, temperature: 0.06, shadows: [0.97, 0.98, 1.02], highlights: [1.03, 1.0, 0.96], gain: [1.04, 1.01, 0.96] }).toJSON(),
    effects.vignette({ name: "hall vignette", intensity: 0.2, smoothness: 2.3 }).toJSON()
  );

  return scene()
    .background("#1c1009")
    .camera(camera.perspective({ position: [...BANK_CAMERA_POSITION], target: [...BANK_CAMERA_TARGET], fov: BANK_CAMERA_FOV }))
    .addMany(nodes);
}
