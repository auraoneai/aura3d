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
  group,
  instances,
  lights,
  material,
  model,
  primitives,
  scene,
  shadows,
  type AuraMaterialSpec,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { BALL_RADIUS, PLAY_HALF_X, PLAY_HALF_Z, POCKET_CENTERS } from "./gameplay/table";
import { ballMap, baizeMaps, brickMap, diffuserMap, floorBoardMap, leatherMap, reededGlassMap, rugMap, walnutMap } from "./art/textures";

export const BALL_DIAMETER = BALL_RADIUS * 2;
/** Boot pose (first frame before the free camera takes over): high three-quarter from the head-rail corner. */
export const BANK_CAMERA_POSITION: readonly [number, number, number] = [-2.5, 1.6, 2.75];
export const BANK_CAMERA_TARGET: readonly [number, number, number] = [0.1, 0.02, 0];
export const BANK_CAMERA_FOV = 40;
/** Runtime id of the lamp's key spot. */
export const KEY_SPOT_NODE = "pendant-spot";
// 6.0: 53 -> 68 with output exposure 1.05 -> 0.95 (main.ts): a hotter, crisper pool on the cloth against the same dark
// room, so the balls' clearcoat highlights and the lacquered rails catch the lamp and bloom.
export const KEY_SPOT_INTENSITY = 68;
export const KEY_SPOT_POSITION: readonly [number, number, number] = [0, 0.98, 0];
/** Underside of the canopy lamp above the cloth (regulation ~1 m). */
export const LAMP_SHADE_RIM_Y = 1.0;
/** Runtime id of the lamp group (hidden while the free camera's eye or sightline passes near the canopy). */
export const LAMP_NODE = "pendant-lamp";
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
  const baize = baizeMaps();
  const feltMat = material.felt({
    name: "tournament-baize-felt",
    color: "#06401f",
    // 6.0: a stronger, brighter sheen lobe so the nap catches the lamp at grazing angles (worsted baize, not paint).
    sheen: 0.85,
    sheenColor: "#4f9a68",
    sheenRoughness: 0.5,
    ...maybe(baize, (b) => ({ texture: b.color, normal: b.normal, normalScale: 0.55 }))
  } as AuraMaterialSpec);
  const cushionFeltMat = material.felt({
    name: "cushion-nose-felt",
    color: "#053519",
    sheen: 0.85,
    sheenColor: "#46905f",
    ...maybe(baize, (b) => ({ texture: b.color, normal: b.normal, normalScale: 0.45 }))
  } as AuraMaterialSpec);
  const walnut = (key: string, repeat: readonly [number, number], rotation = 0, roughness = 0.24, envMapIntensity = 1) => {
    const map = walnutMap(key, repeat, rotation);
    return material.lacquer({
      name: `walnut-${key}`,
      color: map ? "#ffffff" : "#3a1d0e",
      roughness,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMapIntensity,
      ...(map ? { texture: map } : {})
    } as AuraMaterialSpec);
  };
  const railMat = walnut("rail", [1 / 1.4, 1 / 0.36]);
  const apronMat = walnut("apron", [2.4, 0.8], 0, 0.3, 0.35);
  const apronSideMat = walnut("apron-side", [1.4, 0.8], 0, 0.3, 0.35);
  const legMat = material.lacquer({ name: "walnut-leg", color: "#2a1309", roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
  const brassMat = material.brushedMetal({ name: "lamp-brass", color: "#c9a04e", roughness: 0.26, envMapIntensity: 2.2 });
  const castingMat = material.metal({ name: "pocket-casting-polished-brass", color: "#d2a24a", roughness: 0.16, envMapIntensity: 2.6 });
  const darkBrassMat = material.brushedMetal({ name: "aged-brass", color: "#8f6a30", roughness: 0.38 });
  const leather = leatherMap();
  const leatherMat = material.physical({
    name: "pocket-drop-leather",
    color: leather ? "#ffffff" : "#24150c",
    roughness: 0.62,
    metallic: 0,
    clearcoat: 0.25,
    clearcoatRoughness: 0.4,
    side: "double",
    ...(leather ? { texture: leather } : {})
  } as AuraMaterialSpec);
  const pocketVoidMat = material.pbr({ name: "pocket-throat-shadow", color: "#050302", roughness: 1, metalness: 0 });
  const pearlMat = material.physical({ name: "mother-of-pearl-sight", color: "#efe9dc", roughness: 0.18, metallic: 0, clearcoat: 1, clearcoatRoughness: 0.04, iridescence: 0.8 } as AuraMaterialSpec);
  const cueCeramicMat = material.ceramic({ name: "cue-ball-ceramic", color: "#f2ead6", roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.015 });
  const aimMat = material.pbr({ name: "aim-guide-mat", color: "#f0d9a8", roughness: 0.35, metalness: 0, opacity: 0.5 });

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
    primitives.roundedBox({ name: "table-apron-moulding", material: darkBrassMat, castShadow: false, receiveShadow: true, params: { radius: 0.006 } } as never)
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
  // Satin oil finish: a soft, low clearcoat keeps the boards' grain readable at grazing angles instead of a flat grey
  // HDRI sheen across the far floor.
  const floorMat = material.physical({ name: "oak-board-floor", color: floorMap ? "#ffffff" : "#1c120b", roughness: 0.55, metallic: 0, clearcoat: 0.18, clearcoatRoughness: 0.42, envMapIntensity: 0.3, ...(floorMap ? { texture: floorMap } : {}) } as AuraMaterialSpec);
  const rug = rugMap();
  const rugMat = material.fabric({ name: "hall-rug-wool", color: rug ? "#ffffff" : "#4a1418", roughness: 0.95, sheen: 0.35, ...(rug ? { texture: rug } : {}) } as AuraMaterialSpec);
  const brick = brickMap([5, 1.6]);
  const brickMat = material.physical({ name: "hall-brick", color: brick ? "#ffffff" : "#3a1a10", roughness: 0.9, metallic: 0, ...(brick ? { texture: brick } : {}) } as AuraMaterialSpec);
  const brickSideMat = material.physical({ name: "hall-brick-east", color: brick ? "#ffffff" : "#3a1a10", roughness: 0.9, metallic: 0, ...(brickMap([4, 1.6]) ? { texture: brickMap([4, 1.6]) } : {}) } as AuraMaterialSpec);
  const wainscotMat = walnut("wainscot", [3, 1], 0, 0.34);
  const panelMat = walnut("panel", [1, 1], 0, 0.3);
  const shelfMat = walnut("shelf", [2, 0.3], 0, 0.3);
  const feltBoardMat = material.felt({ name: "scoreboard-felt", color: "#0e3a22", sheen: 0.4 });

  const BACK_Z = -3.0, EAST_X = 3.9, WALL_H = 3.4, WAINSCOT_H = 1.05;
  nodes.push(
    primitives.plane({ name: "hall-floor", material: floorMat, castShadow: false, receiveShadow: true, size: [11, 9] } as never)
      .position(0.4, FLOOR_Y, 0).toJSON(),
    primitives.plane({ name: "hall-rug", material: rugMat, castShadow: false, receiveShadow: true, size: [4.6, 3.2] } as never)
      .position(0, FLOOR_Y + 0.004, 0).toJSON(),
    shadows.contact({ name: "table-plinth-shadow", position: [0, FLOOR_Y + 0.008, 0], footprint: [3.6, 2.3], opacity: 0.6, color: "#030202" }).toJSON(),
    // back (north) wall: brick above a panelled walnut wainscot with a brass chair rail
    primitives.box({ name: "hall-wall-north-brick", material: brickMat, castShadow: false, receiveShadow: true })
      .position(0.4, FLOOR_Y + WALL_H / 2, BACK_Z - 0.05).scale([11, WALL_H, 0.1]).toJSON(),
    primitives.box({ name: "hall-wainscot-north", material: wainscotMat, castShadow: false, receiveShadow: true })
      .position(0.4, FLOOR_Y + WAINSCOT_H / 2, BACK_Z + 0.02).scale([11, WAINSCOT_H, 0.06]).toJSON(),
    primitives.box({ name: "hall-chair-rail-north", material: darkBrassMat, castShadow: false, receiveShadow: true })
      .position(0.4, FLOOR_Y + WAINSCOT_H + 0.015, BACK_Z + 0.06).scale([11, 0.03, 0.04]).toJSON(),
    primitives.box({ name: "hall-skirting-north", material: shelfMat, castShadow: false, receiveShadow: true })
      .position(0.4, FLOOR_Y + 0.06, BACK_Z + 0.06).scale([11, 0.12, 0.04]).toJSON(),
    // east wall: brick, wainscot and the bar shelves
    primitives.box({ name: "hall-wall-east-brick", material: brickSideMat, castShadow: false, receiveShadow: true })
      .position(EAST_X + 0.05, FLOOR_Y + WALL_H / 2, 0).scale([0.1, WALL_H, 9]).toJSON(),
    primitives.box({ name: "hall-wainscot-east", material: wainscotMat, castShadow: false, receiveShadow: true })
      .position(EAST_X - 0.02, FLOOR_Y + WAINSCOT_H / 2, 0).scale([0.06, WAINSCOT_H, 9]).toJSON(),
    primitives.box({ name: "hall-chair-rail-east", material: darkBrassMat, castShadow: false, receiveShadow: true })
      .position(EAST_X - 0.06, FLOOR_Y + WAINSCOT_H + 0.015, 0).scale([0.04, 0.03, 9]).toJSON()
  );
  // raised wainscot panels (one instanced draw per wall)
  const northPanels = Array.from({ length: 12 }, (_, i) => ({ position: [-4.5 + i * 0.82, FLOOR_Y + 0.55, BACK_Z + 0.06] as [number, number, number], scale: [0.66, 0.7, 0.025] as [number, number, number] }));
  const eastPanels = Array.from({ length: 10 }, (_, i) => ({ position: [EAST_X - 0.06, FLOOR_Y + 0.55, -4 + i * 0.86] as [number, number, number], scale: [0.025, 0.7, 0.7] as [number, number, number] }));
  nodes.push(
    instances.box({ name: "hall-wainscot-panels", material: panelMat, castShadow: false, receiveShadow: true, transforms: [...northPanels, ...eastPanels] } as never).toJSON()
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
  nodes.push(
    instances.lathe({ name: "hall-bar-bottles", material: material.physical({ name: "bottle-glass", color: "#ffffff", roughness: 0.06, metallic: 0, clearcoat: 1, clearcoatRoughness: 0.02 } as AuraMaterialSpec), castShadow: true, receiveShadow: true, params: { points: bottleProfile, radialSegments: 16 }, transforms: bottleTransforms, colors: bottleColors } as never).toJSON(),
    primitives.box({ name: "hall-bar-backboard", material: wainscotMat, castShadow: false, receiveShadow: true })
      .position(EAST_X - 0.035, FLOOR_Y + 1.75, shelfZ0 + 1.1).scale([0.02, 1.1, 2.5]).toJSON()
  );

  // Brass wall sconces either side of the scoreboard (the left one carries the room practical light).
  const sconceBulbMat = material.emissive({ name: "sconce-bulb-practical", color: "#fff0d0", emissive: "#ffc27a", emissiveIntensity: 2.6, practical: true });
  for (const x of [boardX - 1.25, boardX + 1.25]) {
    nodes.push(
      primitives.roundedBox({ name: `hall-sconce-plate-${x.toFixed(2)}`, material: brassMat, castShadow: false, params: { radius: 0.01 } } as never)
        .position(x, boardY + 0.1, BACK_Z + 0.03).scale([0.09, 0.16, 0.02]).toJSON(),
      primitives.lathe({ name: `hall-sconce-shade-${x.toFixed(2)}`, material: material.physical({ name: "sconce-glass", color: "#f3d9a6", roughness: 0.4, metallic: 0, side: "double" } as AuraMaterialSpec), castShadow: false, params: { points: [[0.03, 0], [0.045, 0.03], [0.07, 0.12]], radialSegments: 20 } } as never)
        .position(x, boardY + 0.12, BACK_Z + 0.12).toJSON(),
      primitives.sphere({ name: `hall-sconce-bulb-${x.toFixed(2)}`, material: sconceBulbMat, castShadow: false })
        .position(x, boardY + 0.16, BACK_Z + 0.12).scale(0.05).toJSON()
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

  // ---- pendant lamp -----------------------------------------------------------------------------
  // A long enamel canopy with brass trim and finials hung on two link chains; its opal diffuser glows from below.
  const enamelMat = material.lacquer({ name: "lamp-canopy-green-enamel", color: "#0f3a24", roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 });
  const liningMat = material.pbr({ name: "lamp-canopy-lining", color: "#efe3c8", roughness: 0.6, metalness: 0 });
  // Reeded opal glass skirt tucked inside the canopy, and an egg-crate louvre over the opal diffuser underneath, so
  // the lit underside reads as a fixture (hot centre, amber ends, louvre bars) rather than a flat cream slab.
  const reeded = reededGlassMap();
  const glowBandMat = material.emissive({ name: "lamp-opal-band-practical", color: "#ffe2b0", emissive: "#ffc47a", emissiveIntensity: 1.3, practical: true, ...(reeded ? { texture: reeded, emissiveMap: reeded } : {}) } as AuraMaterialSpec);
  const louvre = diffuserMap();
  const diffuserMat = material.emissive({ name: "lamp-diffuser-practical", color: "#fff4dc", emissive: "#ffd9a0", emissiveIntensity: 2.4, practical: true, ...(louvre ? { texture: louvre, emissiveMap: louvre } : {}) } as AuraMaterialSpec);
  const trimMat = material.brushedMetal({ name: "lamp-trim-brass", color: "#9c7838", roughness: 0.34, envMapIntensity: 1.2 });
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
      instances.torus({ name: `lamp-chain-${side}`, material: darkBrassMat, castShadow: false, params: { tube: 0.12, radialSegments: 14, tubularSegments: 6 }, transforms: links } as never).toJSON(),
      primitives.lathe({ name: `lamp-ceiling-rose-${side}`, material: darkBrassMat, castShadow: false, params: { points: [[0.001, 0], [0.06, 0.005], [0.07, 0.03], [0.001, 0.035]], radialSegments: 20 } } as never)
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
      color: skin ? "#ffffff" : number === 8 ? "#0b0b0d" : "#c8201e",
      roughness: 0.07,
      metallic: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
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
    turned("cue-joint", material.metal({ name: "cue-joint-steel", color: "#c9ccd0", roughness: 0.22 }), [[0.0106, -0.74], [0.0113, -0.742], [0.0113, -0.766], [0.0112, -0.768]]),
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
    primitives.sphere({ name: "aim-ghost", material: aimMat, castShadow: false }).position(0, -5, 0).scale(BALL_DIAMETER)
      .runtime(game.runtimeNode("aim-ghost", { tags: ["aim-preview"] })).toJSON(),
    primitives.box({ name: "aim-object", material: aimMat, castShadow: false }).position(0, -5, 0).scale([1, 0.004, 0.004])
      .runtime(game.runtimeNode("aim-object", { tags: ["aim-preview"] })).toJSON(),
    primitives.box({ name: "aim-tangent", material: aimMat, castShadow: false }).position(0, -5, 0).scale([1, 0.004, 0.004])
      .runtime(game.runtimeNode("aim-tangent", { tags: ["aim-preview"] })).toJSON()
  );

  // ---- light -------------------------------------------------------------------------------------------
  // The lamp's own 3000K downlight is the only shadow caster; the diffuser glow and one wall sconce are the
  // practicals; a dim HDRI gives reflections without lifting the room out of its darkness.
  nodes.push(
    environments.hdri({ name: "pool-hall hdri reflections", texture: envAssets.poolHallHdr, intensity: 0.16, background: false }).toJSON(),
    lights.spot({
      name: "pendant spot",
      color: "#ffd6a0",
      intensity: KEY_SPOT_INTENSITY,
      position: [...KEY_SPOT_POSITION],
      target: [0, 0, 0],
      angle: 1.0,
      penumbra: 0.7,
      decay: 1.6,
      // 5.9 honours `decay` (5.8 always used 2): at 1.6 the cloth edges and rails (1.4-1.8 m from the lamp) read
      // 15-25% brighter and the table flatter. A 2.8 m range window plus 53 (was 52) restores the 5.8.1 falloff on the
      // real GPU (Apple Metal stills: cloth centre/near edge/far end/rail within 2% of 5.8.1) and drops the floor
      // beyond the cone into the dark, as the direction asks.
      distance: 2.8,
      // 5.8.0: `camera` gives the lamp its own 1024 px shadow block (without it the spot used the shared 256 px tile and
      // `mapSize` was ignored), so the balls cast tight contact shadows on the cloth. 1024, not 2048: the engine's local
      // block plan caps a spot tile at maxAtlas / 3 without flooring it, so 2048 gives a fractional scissor and no frame.
      shadow: { mapSize: 1024, softness: 3, filter: "pcf", normalBias: 0.02, camera: { near: 0.05, far: 4 } }
    }).runtime({ id: KEY_SPOT_NODE }).toJSON(),
    lights.point({ name: "pendant diffuser glow", color: "#ffc98a", intensity: 0.7, distance: 3, position: [0, LAMP_SHADE_RIM_Y - 0.08, 0], shadow: false }).toJSON(),
    lights.point({ name: "scoreboard wall sconce", color: "#ffa45a", intensity: 1.3, distance: 3, position: [boardX - 0.3, boardY + 0.2, BACK_Z + 0.5], shadow: false }).toJSON()
  );

  // Warm smoke: thin exp2 fog that fades the far walls into the dark without greying the cloth.
  // 6.0 post chain, authored at production strength (the engine's defaults are tuned for metre-scale scenes; a 2.5 m
  // table needs a short AO radius so the rail undercuts, pocket throats and ball contacts darken without a halo):
  // GTAO under the rails and balls, screen-space contact shadows from the lamp, SSR on the lacquered rails and the
  // clearcoated balls, a warm halo bloom on the diffuser and sconces, and a filmic tungsten grade with an edge vignette
  // (smoothness 2: the corners fall to black, the table keeps its light) so the lit table is the only thing the eye reads.
  nodes.push(
    effects.fog({ name: "hall smoke", mode: "exp2", color: "#0e0907", density: 0.13 } as never).toJSON(),
    effects.ambientOcclusion({ name: "table gtao", intensity: 1.4, radius: 0.22, falloff: 0.55, multiBounce: true }).toJSON(),
    effects.contactShadows({ length: 0.14, thickness: 0.02, steps: 16, intensity: 1, lights: "shadowed" }).toJSON(),
    effects.screenSpaceReflections({ name: "lacquer and resin reflections", intensity: 1, roughness: 0.12, maxDistance: 3, thickness: 0.04 }).toJSON(),
    effects.cinematicBloom({ threshold: 0.75, intensity: 0.6, maxIntensity: 0.8, radius: 0.55, color: "#ffcf8f", antiBlowout: true }).toJSON(),
    effects.colorGrade({ name: "tungsten hall grade", contrast: 1.16, saturation: 1.2, vibrance: 0.28, temperature: 0.06, gain: [1.08, 1.03, 0.96] }).toJSON(),
    effects.vignette({ name: "hall vignette", intensity: 0.48, smoothness: 2 }).toJSON()
  );

  return scene()
    .background("#090605")
    .camera(camera.perspective({ position: [...BANK_CAMERA_POSITION], target: [...BANK_CAMERA_TARGET], fov: BANK_CAMERA_FOV }))
    .addMany(nodes);
}
