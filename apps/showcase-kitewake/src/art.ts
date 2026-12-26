// Wind above a morning cloud sea, the horizon gradually closing in.
// Tangerine lacquer, cream canvas, oxidised bronze and cool shale.
// The little courier and the storm bird both fold like the sails behind them.
import { game, group, instances, material, primitives as p, type AuraTransformSpec } from "@aura3d/engine";
import type { State } from "./sim";

type V = [number, number, number];
const paint = (color: string, roughness = 0.62, metalness = 0) =>
  material.pbr({ color, roughness, metalness });
const ink = paint("#142438", 0.32, 0.38);
const gold = paint("#f5a340", 0.29, 0.52);
const ember = paint("#fb5317", 0.28, 0.1);
const cloth = paint("#fff2cc");
const blue = paint("#137987");
const white = paint("#ffffff");
const glow = (color: string) => material.emissive({ color, emissive: color, emissiveIntensity: 1.3 });
export const lemon = glow("#ffdb54");
export const ice = glow("#64ffe2");
export const danger = glow("#ff2857");
type Finish = ReturnType<typeof paint>;

const tile = (position: V, size: V, material: Finish, roll = 0) =>
  p.roundedBox({ position, size, material, rotation: [0, 0, roll], params: { radius: 0.13, widthSegments: 2 } });
export const orb = (position: V, size: V, material: Finish) =>
  p.sphere({ position, size, material, params: { widthSegments: 14, heightSegments: 10 } });
export const hoop = (position: V, radius: number, tube: number, material: Finish) =>
  p.torus({ position, material, params: { radius, tube, radialSegments: 32, tubularSegments: 7 } });
function foil(position: V, shape: [number, number][], depth: number, material: Finish) {
  return p.extrude({ position, material, params: { shape, depth, bevelEnabled: false } });
}

export function courier() {
  const parts: NonNullable<Parameters<typeof group>[1]>[number][] = [
    tile([0, 0.54, 0], [0.78, 0.46, 0.49], ember),
    tile([0.11, 0.43, 0], [0.55, 0.3, 0.45], cloth),
    tile([0.25, 0.68, 0], [0.2, 0.55, 0.58], blue, 0.26),
    tile([0.4, 0.91, 0], [0.65, 0.56, 0.67], ember, 0.05),
    tile([0.61, 0.8, 0], [0.44, 0.24, 0.6], cloth, 0.09),
    orb([0.84, 0.862, 0], [0.15, 0.14, 0.23], ink),
    group("brush", [
      foil([0, 0, -0.115], [[0, -0.09], [-0.55, -0.065], [-0.76, 0.32], [-0.43, 0.32], [0, 0.09]], 0.23, ember),
      foil([0, 0, -0.117], [[-0.55, -0.065], [-0.93, 0.37], [-0.65, 0.32], [-0.48, 0.22]], 0.234, cloth),
      tile([-0.12, 0.035, 0], [0.085, 0.24, 0.25], gold, -0.17)
    ], { position: [-0.33, 0.57, 0] }).runtime(game.runtimeNode("brush"))
  ];
  for (const side of [-1, 1]) {
    const earX = 0.33 - 0.077 * side;
    parts.push(
      foil([earX, 1.11, side * 0.208 - 0.07], [[-0.14, 0], [0.175, 0], [-0.117, 0.43]], 0.14, ink),
      foil([earX, 1.10, side * 0.208 - 0.078], [[-0.131, 0], [0.18, 0], [-0.093, 0.28]], 0.156, ember),
      orb([0.55, 0.96, side * 0.327], [0.164, 0.215, 0.065], ink),
      orb([0.57, 0.983, side * 0.356], [0.055, 0.106, 0.026], ice)
    );
    for (const end of [-1, 1]) {
      const id = "paw-" + end + "-" + side;
      parts.push(group(id, [
        tile([0, -0.17, 0], [0.15, 0.38, 0.15], ink, end * 0.12),
        tile([0.038, -0.39, 0], [0.252, 0.145, 0.186], ink),
        orb([0, 0, 0], [0.23, 0.23, 0.17], gold),
        orb([0, 0, side * 0.078], [0.122, 0.122, 0.042], ink)
      ], { position: [end * 0.245, 0.46, side * 0.213] }).runtime(game.runtimeNode(id)));
    }
  }
  return group("courier", parts).runtime(game.runtimeNode("courier"));
}

export function sentinel() {
  const wings = [-1, 1].map(side => {
    const id = "wing-" + side;
    return group(id, [
      foil([0, 0, 0], [[0, -0.35], [0.86, -0.43], [1.92, 0.92], [0, 0.31]], 0.2, ink),
      foil([0, 0, 0.22], [[0, 0.16], [1.66, 0.78], [0, 0.38]], 0.025, gold),
      ...[0, 1, 2].map(i => tile([0.23 + i * 0.33, -0.32 + i * 0.22, 0.1], [0.25, 1.04, 0.32], blue, 0.39))
    ], { rotation: [0, side < 0 ? Math.PI : 0, 0], position: [side * 0.51, 0.03, 0] }).runtime(game.runtimeNode(id));
  });
  return group("sentinel", [
    ...wings, orb([0, 0, 0], [1.65, 1.57, 1.1], ink),
    hoop([0, 0, 0.48], 0.43, 0.078, gold),
    orb([0, 0, 0.5], [0.7, 0.7, 0.35], danger).runtime(game.runtimeNode("eye")),
    tile([0, 0, 0.68], [0.095, 0.43, 0.08], ink),
    ...[-1, 1].map(side => tile([0.48 * side, 0.54, 0.44], [1.04, 0.19, 0.23], cloth, side * 0.52))
  ]).runtime(game.runtimeNode("sentinel"));
}

// A slab's whole assembly inherits its moving collision surface's top centre.
export function island(platform: State["platforms"][number], index: number) {
  const { width: w, depth: d, kind } = platform;
  const machine = kind === "bridge" || kind === "lift";
  const parts: NonNullable<Parameters<typeof group>[1]>[number][] = [
    tile([0, -0.43, 0], [w * 0.966, 0.6, d * 0.97], ink),
    tile([0, -0.26, 0], [w * 0.99, 0.1, d * 0.99], machine ? ice : gold),
    tile([0, -0.1, 0], [w, 0.2, d], machine ? blue : paint(index % 2 ? "#87c86a" : "#a7d65e")),
    instances.box({
      name: "approach lights", material: machine ? ice : cloth,
      transforms: [-1, 1].flatMap(end => [-1, 0, 1].map(i => ({
        position: [end * (w / 2 - 0.25), 0.009, i * d * 0.232] as V,
        scale: [0.1, 0.016, d * 0.16] as V
      })))
    })
  ];
  if (machine) {
    for (const side of [-1, 1]) {
      parts.push(tile([0, 0.011, side * 0.4 * d], [w * 0.82, 0.02, 0.1], gold));
    }
  } else {
    const crags = Array.from({ length: 12 }, (_, i): AuraTransformSpec => {
      const a = i * 2.4, r = 0.36 * Math.sqrt(i / 12), h = 3.6 - 6.2 * r + 0.61 * Math.sin(i * 6.94 + index);
      return { position: [Math.cos(a) * w * r, -0.44 - h / 2, Math.sin(a) * d * r],
        rotation: [0.07 * Math.cos(a), a, -0.12 * Math.sin(a)], scale: [0.33 * w, h, 0.31 * d] };
    });
    parts.push(instances.cylinder({
      name: "hanging basalt", transforms: crags, material: white, params: { radialSegments: 6, radiusTop: 0.5, radiusBottom: 0.21 },
      colors: crags.map((_, i) => ["#495578", "#455a68", "#364360", "#658291"][i % 4]!)
    }));
    const grass = Array.from({ length: 48 }, (_, i): AuraTransformSpec => ({
      position: [(i / 48 - 0.49) * w * 0.9, 0.035, -d * 0.448 + 0.064 * Math.sin(i * 3.7)],
      scale: [0.085, 0.28 + 0.17 * Math.sin(i * 5.26), 0.059], rotation: [0, 0, 0.28 + i % 3 * 0.25]
    }));
    parts.push(instances.cone({ name: "wind grass", transforms: grass, material: white, params: { radialSegments: 4 },
      colors: grass.map((_, i) => i % 7 === 0 ? "#ff753e" : i % 3 ? "#479847" : "#9abc39") }));
  }
  if (kind === "checkpoint" || kind === "start") {
    const x = -w * 0.33, z = -d / 2 - 0.1;
    parts.push(tile([x, 1.07, z], [0.065, 2.6, 0.065], ink),
      foil([x, 2.26, z], [[0, 0], [0, -0.56], [1.22, -0.37], [0.89, -0.22], [1.2, -0.08]], 0.04, ember),
      orb([x, 2.41, z], [0.16, 0.16, 0.16], gold));
  }
  if (kind === "exit") {
    parts.push(hoop([0, 1.4, 0], 1.48, 0.124, gold), hoop([0, 1.4, 0], 1.32, 0.056, ice));
  }
  const id = "island-" + index;
  return group(id, parts, { position: [platform.x, platform.y, platform.z] }).runtime(game.runtimeNode(id));
}

export const millSites: V[] = [[-7, 0, -17], [14, -2, -22], [32, 0, -18], [56, 1, -20], [73, 0, -24], [99, 2, -18]];

export function cloudSea() {
  const banks: AuraTransformSpec[] = [];
  for (let i = 0; i < 44; ++i) {
    const x = -52 + i * 4.28, y = -9 + 7 * Math.sin(i * 34.9), z = -13 - i % 5 * 8;
    for (let j = -2; j <= 2; ++j) {
      banks.push({ position: [x + j * 2.4, y - j * j * 0.34, z + Math.sin(i + j)],
        scale: [8, 6 + Math.sin(i * 9.3 + j) * 2.8, 8] });
    }
  }
  const stacks = Array.from({ length: 24 }, (_, i): AuraTransformSpec => ({
    position: [i * 7.9 - 48, -12, -44 + Math.sin(i * 1.3) * 8],
    scale: [8 + i % 6, 24 + 14 * Math.cos(i * 21.4), 10], rotation: [0, i, 0]
  }));
  const backdrop = [
    instances.cylinder({ name: "far pinnacles", transforms: stacks, material: paint("#709bb5"),
      params: { radiusTop: 0.24, radialSegments: 7 }, castShadow: false }),
    instances.sphere({ name: "cotton banks", transforms: banks, material: paint("#deeef6"),
      params: { widthSegments: 12, heightSegments: 8 }, castShadow: false })
  ];
  const mills = millSites.map((position, i) => {
    const mill = "mill-" + i;
    const sails = [0, 1, 2, 3].map(k => group("sail", [
      foil([0, 0, 0], [[-0.05, 0.45], [0.85, 3.8], [0.1, 3.68]], 0.05, k % 2 ? cloth : ember),
      tile([0, 1.88, 0.055], [0.09, 3.85, 0.085], ink)
    ], { rotation: [0, 0, k * Math.PI / 2] }));
    return group("roost", [
      p.cylinder({ position: [0, -4.5, 0], size: [8.2, 8, 7], params: { radiusBottom: 0.058, radialSegments: 7 }, material: paint("#527793") }),
      orb([0, -0.68, 0], [8.4, 2.2, 7], paint("#60a690")),
      p.cylinder({ position: [0, 2.24, 0], size: [2.05, 4.8, 2], params: { radiusTop: 0.3, radialSegments: 10 }, material: cloth }),
      p.cone({ position: [0, 5.1, 0], size: [2.2, 1.25, 2.2], params: { radialSegments: 10 }, material: blue }),
      group(mill, [...sails, orb([0, 0, 0.1], [0.63, 0.63, 0.46], gold)],
        { position: [0, 4.25, 1.15] }).runtime(game.runtimeNode(mill))
    ], { position });
  });
  return group("highlands", [...backdrop, ...mills]);
}
