// Patrol Wing airbase structures: multi-part, multi-material procedural
// assemblies (PRD §7.8 item 8) grounded on the authored island height field.
//
// Every builder samples `islandHeight` under its footprint and stands on a
// concrete plinth that reaches below the lowest corner, so nothing floats on
// the slope. Materials are separated by real surface: painted sheet, bare
// steel, oxide paint, concrete, rubber, glass and emissive practical lamps.
import { geometry, material, primitives, text3D, type AuraNodeInput } from "@aura3d/engine";
import { latheGeometry } from "@aura3d/engine/procedural";
import { worldHeight as islandHeight } from "./gameplay/terrain";

const CONCRETE = material.asphalt({ name: "base concrete", color: "#8d877c", roughness: 0.88, normalScale: 0.42 });
const CONCRETE_DARK = material.asphalt({ name: "base concrete stained", color: "#6c665d", roughness: 0.92, normalScale: 0.5 });
const SHEET_CREAM = material.powderCoat({ name: "hangar painted sheet cream", color: "#cdbf9f", roughness: 0.56, metallic: 0.12, clearcoat: 0.24, clearcoatRoughness: 0.42, doubleSided: true });
const SHEET_SHADE = material.powderCoat({ name: "hangar sheet rib shade", color: "#b1a385", roughness: 0.62, metallic: 0.12, clearcoat: 0.18, clearcoatRoughness: 0.48 });
const OXIDE_ROOF = material.galvanizedZinc({ name: "hangar oxide roof", color: "#8f3f28", roughness: 0.56, metallic: 0.32, clearcoat: 0.2, clearcoatRoughness: 0.45 });
const STEEL_DARK = material.castIron({ name: "structural steel dark", color: "#3a3c3e", roughness: 0.54, metallic: 0.82 });
const STEEL_RIB = material.galvanizedZinc({ name: "hangar rib steel", color: "#5b5650", roughness: 0.48, metallic: 0.78 });
const WALKWAY_DECK = material.diamondPlate({ name: "steel walkway diamond plate", color: "#5b626b", roughness: 0.38, metallic: 0.88 });
const DOOR_PANEL = material.powderCoat({ name: "hangar door panel olive", color: "#4f5a3f", roughness: 0.58, metallic: 0.2, clearcoat: 0.32, clearcoatRoughness: 0.38 });
const HAZARD_AMBER = material.pbr({ name: "hazard stripe amber", color: "#e0a22c", roughness: 0.55, metalness: 0 });
const HAZARD_BLACK = material.pbr({ name: "hazard stripe black", color: "#1d1c1b", roughness: 0.6, metalness: 0 });
const INTERIOR = material.pbr({ name: "hangar interior shadow", color: "#15130f", roughness: 0.95, metalness: 0 });
const GLASS = material.pbr({ name: "window glass", color: "#2b3a44", roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 });
const SIGN_BOARD = material.powderCoat({ name: "hangar sign board", color: "#1f2a33", roughness: 0.52, metallic: 0.12 });
const SIGN_LETTER = material.pbr({ name: "hangar sign lettering", color: "#f1e6cc", roughness: 0.5, metalness: 0 });
const TOWER_RED = material.powderCoat({ name: "tower paint signal red", color: "#b3321f", roughness: 0.52, metallic: 0.15 });
const TOWER_WHITE = material.powderCoat({ name: "tower paint white", color: "#e8e2d6", roughness: 0.52, metallic: 0.1 });
const DISH = material.galvanizedZinc({ name: "radar dish aluminium", color: "#c9cdd0", roughness: 0.34, metallic: 0.85, doubleSided: true });
const TANK_PAINT = material.powderCoat({ name: "fuel tank cream paint", color: "#c9bb98", roughness: 0.46, metallic: 0.12, clearcoat: 0.42, clearcoatRoughness: 0.28 });
const TANK_BAND = material.powderCoat({ name: "fuel tank band red", color: "#9b2f21", roughness: 0.5, metallic: 0.14, clearcoat: 0.35, clearcoatRoughness: 0.32 });
const PIPE = material.galvanizedZinc({ name: "fuel pipe galvanised", color: "#9ba1a6", roughness: 0.44, metallic: 0.86 });
const RUBBER = material.blackRubber({ name: "rubber", color: "#151515", roughness: 0.88 });
const SOCK = material.pbr({ name: "windsock fabric orange", color: "#e1561f", roughness: 0.8, metalness: 0, doubleSided: true });
const LAMP_RED = material.emissive({ name: "aviation lamp red", color: "#ff3b26", emissive: "#ff3b26", emissiveIntensity: 2.2 });
const LAMP_AMBER = material.emissive({ name: "apron lamp amber", color: "#ffb04a", emissive: "#ff9a1f", emissiveIntensity: 1.6 });
const LAMP_CYAN = material.emissive({ name: "terrain beacon cyan", color: "#59d7ff", emissive: "#59d7ff", emissiveIntensity: 1.6 });

type V3 = readonly [number, number, number];

/** Ground heights under a rectangular footprint (corners and centre). */
export function footprint(x: number, z: number, w: number, d: number): { readonly min: number; readonly max: number; readonly mean: number } {
  const hs = [
    islandHeight(x, z),
    islandHeight(x - w / 2, z - d / 2),
    islandHeight(x + w / 2, z - d / 2),
    islandHeight(x - w / 2, z + d / 2),
    islandHeight(x + w / 2, z + d / 2)
  ];
  const min = Math.min(...hs);
  const max = Math.max(...hs);
  return { min, max, mean: hs.reduce((a, b) => a + b, 0) / hs.length };
}

/** A concrete plinth whose top is `top` and whose bottom sinks below the lowest ground. */
function plinth(name: string, x: number, z: number, w: number, d: number, top: number, low: number, yaw = 0): AuraNodeInput {
  const bottom = low - 0.6;
  return primitives.box({ name, material: CONCRETE_DARK, castShadow: true, receiveShadow: true })
    .position(x, (top + bottom) / 2, z).rotate(0, yaw, 0).scale([w, top - bottom, d]);
}

/** Thin box from `a` to `b` (a strut), `t` thick. */
function strut(name: string, a: V3, b: V3, t: number, mat = STEEL_DARK, castShadow = true): AuraNodeInput {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  // Align local +Y to (dx, dy, dz): yaw about Y, then pitch about the rotated X ("YXZ"-style via ZYX order).
  const yaw = Math.atan2(dx, dz);
  const pitch = Math.acos(Math.max(-1, Math.min(1, dy / (len || 1))));
  return primitives.box({ name, material: mat, castShadow, receiveShadow: false })
    .position((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
    .rotate(pitch, yaw, 0)
    .scale([t, len, t]);
}

// ------------------------------------------------------------------ hangar --

/** Unit half-disc (radius 1, upper half after a -90 deg X turn) for the hangar gable ends. */
const GABLE_GEOMETRY = latheGeometry({ profile: [[0, 0], [1, 0]], phiStart: -Math.PI / 2, phiLength: Math.PI, segments: 32 });

export interface HangarSpec {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/**
 * Arched maintenance hangar: concrete plinth cut into the slope, painted
 * corrugated walls with steel pilasters, an oxide barrel roof with steel ribs,
 * cream gable ends with a clerestory window band, four olive sliding door
 * panels (one rolled back onto a dark bay), a door rail, hazard-striped sill,
 * a sign board with extruded lettering and amber apron lamps. Doors face +Z.
 */
export function hangarParts(spec: HangarSpec): { readonly nodes: AuraNodeInput[]; readonly floorY: number; readonly frontZ: number } {
  const { x, z, width: w, depth: d, height: h } = spec;
  const ground = footprint(x, z, w + 0.8, d + 0.8);
  const floorY = Math.round(Math.max(ground.max + 0.08, ground.mean + 0.15) * 100) / 100;
  const r = d / 2;
  const nodes: AuraNodeInput[] = [
    plinth("hangar-plinth", x, z, w + 0.9, d + 0.9, floorY, ground.min),
    primitives.box({ name: "hangar-walls", material: SHEET_CREAM, castShadow: true, receiveShadow: true })
      .position(x, floorY + h / 2, z).scale([w, h, d]),
    // Barrel roof: cylinder axis along X, centred on the wall top so the upper half shows.
    primitives.cylinder({ name: "hangar-roof", material: OXIDE_ROOF, castShadow: true, receiveShadow: true, params: { radialSegments: 48 } })
      .position(x, floorY + h, z).rotate(0, 0, Math.PI / 2).scale([d * 0.76, w * 0.995, d * 1.06])
  ];
  // End walls: a corrugated panel wall (vertical ribs) under a cream half-ellipse
  // gable, framed by a steel truss arch, with a louvred vent, a clerestory
  // window strip, a personnel door and a small roller door.
  for (const side of [-1, 1]) {
    nodes.push(...hangarEndWall(side < 0 ? "w" : "e", x + side * (w * 0.5 + 0.02), z, side, floorY, h, d));
  }
  // Roof ribs: steel arches every ~0.9 m along the roof.
  const ribCount = Math.max(4, Math.round(w / 1.4));
  for (let i = 0; i <= ribCount; i += 1) {
    const rx = x - w * 0.5 + (i / ribCount) * w;
    nodes.push(
      primitives.torus({ name: `hangar-rib-${i}`, material: STEEL_RIB, castShadow: true, params: { tube: 0.035 } })
        .position(rx, floorY + h, z).rotate(0, Math.PI / 2, 0).scale([d * 1.255, d * 0.905, 0.6])
    );
  }
  // Wall pilasters (front and back) and a steel eave beam.
  for (let i = 0; i <= 6; i += 1) {
    const px = x - w / 2 + (i / 6) * w;
    for (const side of [-1, 1]) {
      nodes.push(primitives.box({ name: `hangar-pilaster-${i}-${side < 0 ? "n" : "s"}`, material: STEEL_RIB, castShadow: true })
        .position(px, floorY + h / 2, z + side * (r + 0.04)).scale([0.12, h, 0.1]));
    }
  }
  nodes.push(primitives.box({ name: "hangar-eave-beam", material: STEEL_DARK, castShadow: true })
    .position(x, floorY + h - 0.06, z + r + 0.09).scale([w + 0.2, 0.14, 0.12]));
  // Door bay: dark interior, four sliding panels (panel 3 rolled back behind panel 4), rail, sill stripes.
  const bayW = w * 0.78;
  const bayH = h * 0.86;
  const frontZ = z + r;
  nodes.push(primitives.box({ name: "hangar-door-interior", material: INTERIOR })
    .position(x, floorY + bayH / 2, frontZ + 0.02).scale([bayW, bayH, 0.04]));
  const panelW = bayW / 4;
  const panelX = [0, 1, 3, 3].map((slot) => x - bayW / 2 + panelW * (slot + 0.5));
  panelX.forEach((px, i) => {
    const zOff = i === 3 ? 0.2 : 0.11;
    nodes.push(
      primitives.box({ name: `hangar-door-panel-${i}`, material: DOOR_PANEL, castShadow: true, receiveShadow: true })
        .position(px, floorY + bayH / 2, frontZ + zOff).scale([panelW - 0.04, bayH - 0.05, 0.07]),
      primitives.box({ name: `hangar-door-window-${i}`, material: GLASS })
        .position(px, floorY + bayH * 0.78, frontZ + zOff + 0.04).scale([panelW * 0.62, 0.22, 0.02]),
      primitives.box({ name: `hangar-door-brace-${i}`, material: STEEL_RIB })
        .position(px, floorY + bayH * 0.42, frontZ + zOff + 0.04).scale([panelW * 0.9, 0.05, 0.02])
    );
  });
  nodes.push(primitives.box({ name: "hangar-door-rail", material: STEEL_DARK, castShadow: true })
    .position(x, floorY + bayH + 0.06, frontZ + 0.16).scale([bayW + 0.4, 0.1, 0.12]));
  const stripes = 12;
  for (let i = 0; i < stripes; i += 1) {
    nodes.push(primitives.box({ name: `hangar-sill-stripe-${i}`, material: i % 2 === 0 ? HAZARD_AMBER : HAZARD_BLACK, receiveShadow: true })
      .position(x - bayW / 2 + (i + 0.5) * (bayW / stripes), floorY + 0.015, frontZ + 0.4).scale([bayW / stripes, 0.03, 0.5]));
  }
  // Sign board above the doors with extruded lettering (route-original name, no marks).
  const signY = floorY + h + 0.3;
  nodes.push(
    primitives.box({ name: "hangar-sign-board", material: SIGN_BOARD, castShadow: true })
      .position(x, signY, frontZ + 0.3).scale([w * 0.56, 0.5, 0.08]),
    text3D("PATROL WING 07", { name: "hangar-sign-text", material: SIGN_LETTER, size: 0.26, depth: 0.04, castShadow: false })
      .position(x, signY, frontZ + 0.36)
  );
  // Amber apron lamps on short posts either side of the doors.
  for (const side of [-1, 1]) {
    const lx = x + side * (bayW / 2 + 0.35);
    nodes.push(
      primitives.box({ name: `hangar-lamp-arm-${side}`, material: STEEL_DARK })
        .position(lx, floorY + bayH + 0.25, frontZ + 0.25).scale([0.06, 0.06, 0.4]),
      primitives.sphere({ name: `hangar-lamp-${side}`, material: LAMP_AMBER })
        .position(lx, floorY + bayH + 0.2, frontZ + 0.45).scale(0.16)
    );
  }
  return { nodes, floorY, frontZ };
}

/** One hangar end wall at plane x = `ex`, facing `side` (+1 east, -1 west). */
function hangarEndWall(tag: string, ex: number, cz: number, side: number, floorY: number, h: number, d: number): AuraNodeInput[] {
  const r = d / 2;
  const rise = d * 0.38;
  const nodes: AuraNodeInput[] = [];
  const out = (o: number) => ex + side * o;
  // Gable: the half-ellipse, set back so the ribs and truss sit proud of it.
  nodes.push(
    geometry.custom(GABLE_GEOMETRY, { name: `hangar-gable-${tag}`, material: SHEET_CREAM, castShadow: true, receiveShadow: true })
      .position(out(0.0), floorY + h - 0.01, cz + (0)).rotate(-Math.PI / 2, side * Math.PI / 2, 0).scale([r * 1.04, 1, rise])
  );
  // Corrugated vertical ribs over wall and gable: height follows the ellipse.
  const ribs = 17;
  for (let i = 0; i < ribs; i += 1) {
    const t = (i + 0.5) / ribs * 2 - 1; // -1..1 across the depth
    const zz = t * r;
    const top = h + rise * Math.sqrt(Math.max(0, 1 - t * t)) * 0.98;
    nodes.push(primitives.box({ name: `hangar-end-${tag}-rib-${i}`, material: i % 2 === 0 ? SHEET_CREAM : SHEET_SHADE, castShadow: false, receiveShadow: true })
      .position(out(0.03), floorY + top / 2, cz + (zz)).scale([0.04, top, (2 * r) / ribs * 0.55]));
  }
  // Truss arch: steel segments along the ellipse, with a lattice of verticals.
  const segs = 12;
  const pt = (k: number): V3 => {
    const a = Math.PI * (k / segs);
    return [out(0.08), floorY + h + rise * Math.sin(a), cz - Math.cos(a) * r * 1.02];
  };
  for (let k = 0; k < segs; k += 1) {
    nodes.push(strut(`hangar-end-${tag}-truss-${k}`, pt(k), pt(k + 1), 0.09, STEEL_RIB));
    const a = pt(k), b = pt(k + 1);
    const inner: V3 = [a[0], floorY + h + (a[1] - floorY - h) * 0.78, cz + (a[2] - cz) * 0.9];
    nodes.push(strut(`hangar-end-${tag}-web-${k}`, inner, b, 0.035, STEEL_DARK, false));
  }
  nodes.push(
    // Eave beam and corner posts framing the end.
    primitives.box({ name: `hangar-end-${tag}-eave`, material: STEEL_DARK, castShadow: true }).position(out(0.08), floorY + h, cz + (0)).scale([0.1, 0.12, d + 0.12]),
    primitives.box({ name: `hangar-end-${tag}-post-n`, material: STEEL_DARK, castShadow: true }).position(out(0.08), floorY + h / 2, cz + (-r - 0.02)).scale([0.12, h, 0.12]),
    primitives.box({ name: `hangar-end-${tag}-post-s`, material: STEEL_DARK, castShadow: true }).position(out(0.08), floorY + h / 2, cz + (r + 0.02)).scale([0.12, h, 0.12]),
    // Oxide wainscot band at the foot.
    primitives.box({ name: `hangar-end-${tag}-base`, material: OXIDE_ROOF, receiveShadow: true }).position(out(0.05), floorY + 0.25, cz + (0)).scale([0.05, 0.5, d]),
    // Clerestory window strip under the gable with mullions.
    primitives.box({ name: `hangar-end-${tag}-window`, material: GLASS }).position(out(0.06), floorY + h + rise * 0.28, cz + (0)).scale([0.03, rise * 0.24, r * 1.2]),
    // Louvred vent high in the gable.
    primitives.box({ name: `hangar-end-${tag}-vent-frame`, material: STEEL_DARK }).position(out(0.06), floorY + h + rise * 0.7, cz + (0)).scale([0.04, rise * 0.3, r * 0.42]),
    // Personnel door with a frame and a lamp, and a small roller door.
    primitives.box({ name: `hangar-end-${tag}-door`, material: DOOR_PANEL, castShadow: true }).position(out(0.07), floorY + 0.55, cz + (-r * 0.55)).scale([0.06, 1.1, 0.55]),
    primitives.box({ name: `hangar-end-${tag}-door-frame`, material: STEEL_DARK }).position(out(0.05), floorY + 0.58, cz + (-r * 0.55)).scale([0.05, 1.2, 0.68]),
    primitives.sphere({ name: `hangar-end-${tag}-door-lamp`, material: LAMP_AMBER }).position(out(0.14), floorY + 1.3, cz + (-r * 0.55)).scale(0.1),
    primitives.box({ name: `hangar-end-${tag}-roller`, material: STEEL_RIB, castShadow: true }).position(out(0.07), floorY + 0.75, cz + (r * 0.35)).scale([0.06, 1.5, r * 0.75])
  );
  for (let i = 0; i < 5; i += 1) {
    nodes.push(primitives.box({ name: `hangar-end-${tag}-louvre-${i}`, material: STEEL_RIB })
      .position(out(0.09), floorY + h + rise * (0.6 + i * 0.05), cz + (0)).rotate(side * 0.5, 0, 0).scale([0.02, 0.05, r * 0.38]));
    nodes.push(primitives.box({ name: `hangar-end-${tag}-mullion-${i}`, material: STEEL_DARK })
      .position(out(0.08), floorY + h + rise * 0.28, cz + (-r * 0.6 + i * r * 0.3)).scale([0.04, rise * 0.26, 0.04]));
    nodes.push(primitives.box({ name: `hangar-end-${tag}-roller-slat-${i}`, material: STEEL_DARK })
      .position(out(0.105), floorY + 0.2 + i * 0.3, cz + (r * 0.35)).scale([0.01, 0.03, r * 0.74]));
  }
  return nodes;
}

/**
 * Sloped concrete apron ramp from (x, zFrom, yFrom) down to (x, zTo, yTo),
 * `w` wide, with a darker seam pattern so it reads as poured slabs.
 */
export function apronRamp(x: number, zFrom: number, yFrom: number, zTo: number, yTo: number, w: number): AuraNodeInput[] {
  const dz = zTo - zFrom;
  const dy = yFrom - yTo;
  const len = Math.hypot(dz, dy);
  const angle = Math.atan2(dy, dz);
  const cz = (zFrom + zTo) / 2;
  const cy = (yFrom + yTo) / 2;
  const nodes: AuraNodeInput[] = [
    primitives.box({ name: "hangar-apron", material: CONCRETE, receiveShadow: true, castShadow: true })
      .position(x, cy - 0.12, cz).rotate(angle, 0, 0).scale([w, 0.3, len + 0.3])
  ];
  // A retaining skirt under the ramp so it never shows daylight beneath it.
  const low = Math.min(islandHeight(x - w / 2, cz), islandHeight(x + w / 2, cz), islandHeight(x, cz));
  if (cy - low > 0.3) nodes.push(primitives.box({ name: "hangar-apron-skirt", material: CONCRETE_DARK, castShadow: true, receiveShadow: true })
    .position(x, (cy + low) / 2 - 0.4, cz).scale([w - 0.1, cy - low + 0.8, len * 0.9]));
  for (let i = 1; i < 4; i += 1) {
    const t = i / 4;
    nodes.push(primitives.box({ name: `hangar-apron-seam-${i}`, material: CONCRETE_DARK, receiveShadow: true })
      .position(x, yFrom + (yTo - yFrom) * t + 0.035, zFrom + dz * t).rotate(angle, 0, 0).scale([w, 0.012, 0.06]));
  }
  return nodes;
}

// ------------------------------------------------------------- radar tower --

const DISH_GEOMETRY = latheGeometry({
  // Shallow parabolic reflector, radius 1.0, depth 0.32, with a rolled rim.
  profile: [[0.0, 0.0], [0.2, 0.013], [0.4, 0.051], [0.6, 0.115], [0.8, 0.205], [0.98, 0.307], [1.02, 0.33], [1.0, 0.345]],
  segments: 40
});

/**
 * Lattice radar tower: concrete footing, four tapered steel legs in signal
 * red and white bands, horizontal rings and X bracing on every face, a grated
 * platform with a hand rail, an equipment cabin, a turntable and a tilted
 * parabolic dish with a feed boom, and a red aviation lamp on top.
 */
export function radarTowerParts(name: string, x: number, z: number, height: number, yaw: number): AuraNodeInput[] {
  const base = footprint(x, z, 2.4, 2.4);
  const y0 = base.max + 0.12;
  const nodes: AuraNodeInput[] = [plinth(`${name}-footing`, x, z, 2.6, 2.6, y0, base.min, yaw)];
  const bottomHalf = 1.0;
  const topHalf = 0.42;
  const levels = Math.max(3, Math.round(height / 1.25));
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const at = (lx: number, ly: number, lz: number): V3 => [x + lx * cos + lz * sin, y0 + ly, z - lx * sin + lz * cos];
  const half = (t: number) => bottomHalf + (topHalf - bottomHalf) * t;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  for (let level = 0; level < levels; level += 1) {
    const t0 = level / levels, t1 = (level + 1) / levels;
    const mat = level % 2 === 0 ? TOWER_RED : TOWER_WHITE;
    corners.forEach(([cx, cz], ci) => {
      nodes.push(strut(`${name}-leg-${level}-${ci}`, at(cx * half(t0), t0 * height, cz * half(t0)), at(cx * half(t1), t1 * height, cz * half(t1)), 0.11, mat));
    });
    for (let face = 0; face < 4; face += 1) {
      const [ax, az] = corners[face]!;
      const [bx, bz] = corners[(face + 1) % 4]!;
      nodes.push(
        strut(`${name}-ring-${level}-${face}`, at(ax * half(t1), t1 * height, az * half(t1)), at(bx * half(t1), t1 * height, bz * half(t1)), 0.06, STEEL_DARK),
        strut(`${name}-xa-${level}-${face}`, at(ax * half(t0), t0 * height, az * half(t0)), at(bx * half(t1), t1 * height, bz * half(t1)), 0.04, STEEL_DARK, false),
        strut(`${name}-xb-${level}-${face}`, at(bx * half(t0), t0 * height, bz * half(t0)), at(ax * half(t1), t1 * height, az * half(t1)), 0.04, STEEL_DARK, false)
      );
    }
  }
  const top = at(0, height, 0);
  nodes.push(
    primitives.box({ name: `${name}-platform`, material: WALKWAY_DECK, castShadow: true, receiveShadow: true })
      .position(top[0], top[1] + 0.05, top[2]).rotate(0, yaw, 0).scale([1.6, 0.1, 1.6]),
    primitives.box({ name: `${name}-cabin`, material: TOWER_WHITE, castShadow: true, receiveShadow: true })
      .position(top[0], top[1] + 0.42, top[2]).rotate(0, yaw, 0).scale([0.9, 0.65, 0.8]),
    primitives.box({ name: `${name}-cabin-window`, material: GLASS })
      .position(...at(0, height + 0.5, 0.41)).rotate(0, yaw, 0).scale([0.7, 0.2, 0.02]),
    primitives.cylinder({ name: `${name}-turntable`, material: STEEL_RIB, castShadow: true })
      .position(top[0], top[1] + 0.85, top[2]).scale([0.5, 0.22, 0.5])
  );
  for (const [cx, cz] of corners) {
    const p = at(cx * 0.78, height + 0.42, cz * 0.78);
    nodes.push(primitives.box({ name: `${name}-rail-post-${cx}${cz}`, material: STEEL_DARK }).position(...p).scale([0.04, 0.72, 0.04]));
  }
  for (let face = 0; face < 4; face += 1) {
    const [ax, az] = corners[face]!;
    const [bx, bz] = corners[(face + 1) % 4]!;
    nodes.push(strut(`${name}-rail-${face}`, at(ax * 0.78, height + 0.78, az * 0.78), at(bx * 0.78, height + 0.78, bz * 0.78), 0.035, STEEL_DARK, false));
  }
  // Dish: tilted 28 deg up, facing out along the tower's local +Z.
  const dishCentre = at(0, height + 1.55, 0.25);
  const tilt = Math.PI / 2 - 0.49;
  nodes.push(geometry.custom(DISH_GEOMETRY, { name: `${name}-dish`, material: DISH, castShadow: true })
    .position(...dishCentre).rotate(tilt, yaw, 0).scale(0.95));
  nodes.push(
    strut(`${name}-dish-arm`, at(0, height + 0.95, 0), dishCentre, 0.12, STEEL_RIB),
    strut(`${name}-feed-boom`, dishCentre, at(0, height + 2.05, 1.05), 0.04, STEEL_DARK, false),
    primitives.cylinder({ name: `${name}-feed-horn`, material: STEEL_RIB })
      .position(...at(0, height + 2.05, 1.05)).scale([0.12, 0.14, 0.12]),
    primitives.box({ name: `${name}-mast`, material: TOWER_RED, castShadow: true })
      .position(...at(-0.55, height + 1.25, -0.55)).scale([0.06, 1.7, 0.06]),
    primitives.sphere({ name: `${name}-lamp`, material: LAMP_RED })
      .position(...at(-0.55, height + 2.15, -0.55)).scale(0.2)
  );
  return nodes;
}

/** Radio mast: a guyed lattice-free pole in signal bands with a red lamp. */
export function radioMastParts(name: string, x: number, z: number, height: number): AuraNodeInput[] {
  const g = footprint(x, z, 1.0, 1.0);
  const y0 = g.max + 0.1;
  const nodes: AuraNodeInput[] = [plinth(`${name}-footing`, x, z, 1.0, 1.0, y0, g.min)];
  const bands = 6;
  for (let i = 0; i < bands; i += 1) {
    nodes.push(primitives.cylinder({ name: `${name}-band-${i}`, material: i % 2 === 0 ? TOWER_RED : TOWER_WHITE, castShadow: true })
      .position(x, y0 + (i + 0.5) * (height / bands), z).scale([0.16, height / bands, 0.16]));
  }
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const gx = x + Math.cos(a) * height * 0.45, gz = z + Math.sin(a) * height * 0.45;
    nodes.push(strut(`${name}-guy-${i}`, [x, y0 + height * 0.85, z], [gx, islandHeight(gx, gz) + 0.05, gz], 0.018, STEEL_DARK, false));
  }
  nodes.push(primitives.sphere({ name: `${name}-lamp`, material: LAMP_RED }).position(x, y0 + height + 0.12, z).scale(0.18));
  return nodes;
}

// -------------------------------------------------------------- fuel tanks --

/**
 * Fuel depot: a level concrete bund, two horizontal cream tanks with red
 * bands on steel saddle stands, a ladder and walkway, a manifold pipe and a
 * rubber hose reel. `yaw` turns the tank axis.
 */
export function fuelDepotParts(name: string, x: number, z: number, yaw: number): AuraNodeInput[] {
  const w = 4.2, d = 3.2;
  const g = footprint(x, z, w, d);
  const top = g.max + 0.12;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const at = (lx: number, ly: number, lz: number): V3 => [x + lx * cos + lz * sin, top + ly, z - lx * sin + lz * cos];
  const nodes: AuraNodeInput[] = [
    plinth(`${name}-bund`, x, z, w, d, top, g.min, yaw),
    primitives.box({ name: `${name}-bund-kerb-n`, material: CONCRETE, castShadow: true }).position(...at(0, 0.12, -d / 2 + 0.08)).rotate(0, yaw, 0).scale([w, 0.24, 0.16]),
    primitives.box({ name: `${name}-bund-kerb-s`, material: CONCRETE, castShadow: true }).position(...at(0, 0.12, d / 2 - 0.08)).rotate(0, yaw, 0).scale([w, 0.24, 0.16])
  ];
  const tankLen = 3.2, tankDia = 1.05, tankY = 0.95;
  // Local +X in world is (cos yaw, 0, -sin yaw); lay the Y-axis capsule along it (strut convention).
  const axisYaw = Math.atan2(cos, -sin);
  for (const [ti, lz] of [[0, -0.7], [1, 0.7]] as const) {
    // Capsule along local X: a rounded-end horizontal tank.
    nodes.push(
      primitives.capsule({ name: `${name}-tank-${ti}`, material: TANK_PAINT, castShadow: true, receiveShadow: true })
        .position(...at(0, tankY, lz)).rotate(Math.PI / 2, axisYaw, 0).scale([tankDia, tankLen, tankDia]),
      primitives.cylinder({ name: `${name}-tank-${ti}-band`, material: TANK_BAND, castShadow: false })
        .position(...at(0, tankY, lz)).rotate(Math.PI / 2, axisYaw, 0).scale([tankDia * 1.02, 0.28, tankDia * 1.02])
    );
    for (const lx of [-1.0, 1.0]) {
      nodes.push(
        primitives.box({ name: `${name}-saddle-${ti}-${lx}`, material: STEEL_DARK, castShadow: true })
          .position(...at(lx, tankY * 0.45, lz)).rotate(0, yaw, 0).scale([0.16, tankY * 0.9, tankDia * 0.8]),
        primitives.box({ name: `${name}-saddle-foot-${ti}-${lx}`, material: STEEL_RIB, castShadow: true })
          .position(...at(lx, 0.04, lz)).rotate(0, yaw, 0).scale([0.34, 0.08, tankDia * 0.95])
      );
    }
    nodes.push(primitives.cylinder({ name: `${name}-tank-${ti}-hatch`, material: STEEL_RIB, castShadow: true })
      .position(...at(0.6, tankY + tankDia / 2 + 0.04, lz)).scale([0.32, 0.1, 0.32]));
  }
  // Walkway between the tanks with a ladder and a rail.
  nodes.push(
    primitives.box({ name: `${name}-walkway`, material: WALKWAY_DECK, castShadow: true }).position(...at(0, tankY + 0.55, 0)).rotate(0, yaw, 0).scale([2.4, 0.05, 0.36]),
    strut(`${name}-ladder-l`, at(-1.35, 0, -0.12), at(-1.2, tankY + 0.55, -0.12), 0.04, PIPE),
    strut(`${name}-ladder-r`, at(-1.35, 0, 0.12), at(-1.2, tankY + 0.55, 0.12), 0.04, PIPE),
    strut(`${name}-rail-a`, at(-1.2, tankY + 1.0, 0.16), at(1.2, tankY + 1.0, 0.16), 0.03, PIPE, false),
    strut(`${name}-rail-b`, at(-1.2, tankY + 1.0, -0.16), at(1.2, tankY + 1.0, -0.16), 0.03, PIPE, false),
    // Manifold out to the apron and a hose reel.
    strut(`${name}-manifold`, at(1.6, 0.35, -0.7), at(1.6, 0.35, 0.7), 0.1, PIPE),
    strut(`${name}-feed`, at(1.6, 0.35, 0), at(2.4, 0.2, 0), 0.1, PIPE),
    primitives.cylinder({ name: `${name}-hose-reel`, material: RUBBER, castShadow: true })
      .position(...at(1.75, 0.45, 1.25)).rotate(Math.PI / 2, yaw, 0).scale([0.6, 0.22, 0.6]),
    primitives.sphere({ name: `${name}-lamp`, material: LAMP_AMBER }).position(...at(-1.9, 1.6, -1.4)).scale(0.12),
    primitives.box({ name: `${name}-lamp-post`, material: STEEL_DARK }).position(...at(-1.9, 0.8, -1.4)).scale([0.05, 1.6, 0.05])
  );
  return nodes;
}

// ---------------------------------------------------------- terrain beacons --

/** Ground beacon under a ring gate: concrete base, striped pole, cyan lamp. */
export function terrainBeaconParts(name: string, x: number, z: number): AuraNodeInput[] {
  const gy = Math.max(islandHeight(x, z), 0);
  const nodes: AuraNodeInput[] = [
    primitives.cylinder({ name: `${name}-base`, material: CONCRETE, castShadow: true, receiveShadow: true })
      .position(x, gy + 0.05, z).scale([0.7, 0.5, 0.7])
  ];
  for (let i = 0; i < 4; i += 1) {
    nodes.push(primitives.cylinder({ name: `${name}-pole-${i}`, material: i % 2 === 0 ? TOWER_WHITE : TOWER_RED, castShadow: true })
      .position(x, gy + 0.3 + (i + 0.5) * 0.4, z).scale([0.12, 0.4, 0.12]));
  }
  nodes.push(
    primitives.cylinder({ name: `${name}-cage`, material: STEEL_DARK }).position(x, gy + 2.0, z).scale([0.36, 0.06, 0.36]),
    primitives.sphere({ name: `${name}-lamp`, material: LAMP_CYAN }).position(x, gy + 2.2, z).scale(0.34)
  );
  return nodes;
}

/** Windsock on a pole beside the runway, the sock leaning down-wind. */
export function windsockParts(x: number, z: number, windYaw: number): AuraNodeInput[] {
  const gy = islandHeight(x, z);
  const top = gy + 2.6;
  const nodes: AuraNodeInput[] = [
    primitives.cylinder({ name: "windsock-base", material: CONCRETE, castShadow: true }).position(x, gy + 0.1, z).scale([0.5, 0.4, 0.5]),
    primitives.cylinder({ name: "windsock-pole", material: TOWER_WHITE, castShadow: true }).position(x, gy + 1.3, z).scale([0.07, 2.6, 0.07]),
    primitives.torus({ name: "windsock-hoop", material: STEEL_DARK, params: { tube: 0.08 } }).position(x + Math.sin(windYaw) * 0.12, top, z + Math.cos(windYaw) * 0.12).rotate(0, windYaw, 0).scale(0.6)
  ];
  // The sock: three tapered cone segments alternating orange and white along the wind.
  for (let i = 0; i < 3; i += 1) {
    const dist = 0.35 + i * 0.36;
    nodes.push(primitives.cone({ name: `windsock-seg-${i}`, params: { radius: 1 }, material: i % 2 === 0 ? SOCK : TOWER_WHITE, castShadow: true })
      .position(x + Math.sin(windYaw) * dist, top - 0.06 - i * 0.05, z + Math.cos(windYaw) * dist)
      .rotate(Math.PI / 2 + 0.12, windYaw, 0)
      .scale([0.5 - i * 0.1, 0.38, 0.5 - i * 0.1]));
  }
  return nodes;
}

// ------------------------------------------------------------------ drones --

const DRONE_HULL = material.carbonFiber({ name: "drone hull black", color: "#1b1c1f", roughness: 0.32, metallic: 0.38, clearcoat: 0.65, clearcoatRoughness: 0.16 });
const DRONE_PANEL = material.powderCoat({ name: "drone panel orange", color: "#e2611c", roughness: 0.42, metallic: 0.18, clearcoat: 0.5, clearcoatRoughness: 0.24 });
const DRONE_METAL = material.galvanizedZinc({ name: "drone machined metal", color: "#8b8f94", roughness: 0.34, metallic: 0.88 });
const DRONE_ROTOR = material.pbr({ name: "drone rotor blur", color: "#2a2a2c", roughness: 0.6, metalness: 0.2, opacity: 0.45 });
const DRONE_EYE = material.emissive({ name: "drone sensor eye", color: "#ff7a1f", emissive: "#ff5a0a", emissiveIntensity: 2.4 });

/**
 * Procedural patrol drones, nose (sensor eye) along local +X so the frame
 * loop's yaw-to-player turn faces them at the plane. Two variants: a
 * quad-rotor interceptor and a delta-wing scout with a pusher ring. Each is
 * a group of parent-local parts; the group is the runtime node.
 */
export function droneParts(variant: "quad" | "delta"): AuraNodeInput[] {
  if (variant === "quad") {
    const parts: AuraNodeInput[] = [
      primitives.sphere({ name: "hull", material: DRONE_HULL, castShadow: true }).scale([0.9, 0.42, 0.7]),
      primitives.box({ name: "spine", material: DRONE_PANEL, castShadow: true }).position(0, 0.2, 0).scale([0.7, 0.06, 0.24]),
      primitives.cylinder({ name: "eye-ring", material: DRONE_METAL }).position(0.42, 0, 0).rotate(0, 0, Math.PI / 2).scale([0.26, 0.08, 0.26]),
      primitives.sphere({ name: "eye", material: DRONE_EYE }).position(0.47, 0, 0).scale(0.17),
      primitives.box({ name: "skid", material: DRONE_METAL, castShadow: true }).position(0, -0.28, 0).scale([0.6, 0.04, 0.5])
    ];
    for (const [i, [ax, az]] of ([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const).entries()) {
      const x = ax * 0.62, z = az * 0.62;
      parts.push(
        primitives.box({ name: `arm-${i}`, material: DRONE_HULL, castShadow: true }).position(x / 2, 0.04, z / 2).rotate(0, Math.atan2(-z, x), 0).scale([0.88, 0.07, 0.1]),
        primitives.cylinder({ name: `motor-${i}`, material: DRONE_PANEL, castShadow: true }).position(x, 0.08, z).scale([0.16, 0.18, 0.16]),
        primitives.torus({ name: `guard-${i}`, material: DRONE_METAL, params: { tube: 0.06 } }).position(x, 0.12, z).rotate(Math.PI / 2, 0, 0).scale(0.78),
        primitives.cylinder({ name: `rotor-${i}`, material: DRONE_ROTOR, castShadow: false }).position(x, 0.16, z).scale([0.62, 0.01, 0.62])
      );
    }
    return parts;
  }
  return [
    primitives.cone({ name: "nose", params: { radius: 1 }, material: DRONE_HULL, castShadow: true }).position(0.35, 0, 0).rotate(0, 0, -Math.PI / 2).scale([0.36, 0.7, 0.3]),
    primitives.capsule({ name: "body", material: DRONE_HULL, castShadow: true }).position(-0.15, 0, 0).rotate(0, 0, Math.PI / 2).scale([0.36, 0.9, 0.32]),
    primitives.box({ name: "wing", material: DRONE_PANEL, castShadow: true }).position(-0.2, 0, 0).scale([0.6, 0.05, 1.7]),
    primitives.box({ name: "wing-tip-l", material: DRONE_HULL, castShadow: true }).position(-0.32, 0.1, 0.85).scale([0.4, 0.24, 0.04]),
    primitives.box({ name: "wing-tip-r", material: DRONE_HULL, castShadow: true }).position(-0.32, 0.1, -0.85).scale([0.4, 0.24, 0.04]),
    primitives.box({ name: "fin", material: DRONE_PANEL, castShadow: true }).position(-0.5, 0.2, 0).scale([0.34, 0.32, 0.04]),
    primitives.torus({ name: "pusher-ring", material: DRONE_METAL, params: { tube: 0.07 } }).position(-0.72, 0, 0).rotate(0, Math.PI / 2, 0).scale(0.62),
    primitives.cylinder({ name: "pusher-blur", material: DRONE_ROTOR, castShadow: false }).position(-0.72, 0, 0).rotate(0, 0, Math.PI / 2).scale([0.5, 0.01, 0.5]),
    primitives.sphere({ name: "eye", material: DRONE_EYE }).position(0.66, 0.02, 0).scale(0.14)
  ];
}
