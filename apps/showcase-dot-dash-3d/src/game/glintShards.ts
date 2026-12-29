// Glint Courier — glint shards and the bevelled cabinet frame (presentation only).
//
// Every pickup throws faceted crystal shards that arc up, bounce, stay in the corridor (a wall tile turns them back),
// lie flat for a few seconds and shrink away. They are ballistic pieces (SettlingDebris), read the sim, never change it,
// and draw randomness from their own seed. The frame is one baked mesh plus one for its steady lights.
//
// Flash safety: nothing here blinks. Shards glow less than the pellets and leave by shrinking.
import { geometry, instances, material, type AuraVec3 } from "@aura3d/engine";
import { bakeBevelledBoxes, type BevelledBox } from "../../../showcase-port-shared/bevelledBoxes";
import { SettlingDebris, linearRgb, type DebrisBurst, type DebrisHandle } from "../../../showcase-port-shared/settlingDebris";
import { BOARD_HALF_X, BOARD_HALF_Z } from "./camera.js";

export const GLINT_SHARDS_NODE = "glint-shards";
/** Most shards alive at once per tier: 12 triangles each, one draw. */
export const GLINT_SHARD_LIMIT = { full: 96, mobile: 48, low: 0 } as const;
export type GlintTier = keyof typeof GLINT_SHARD_LIMIT;

export function glintTier(o: { readonly webgpu: boolean; readonly coarse: boolean; readonly low: boolean }): GlintTier {
  if (o.low) return "low";
  return o.webgpu && !o.coarse ? "full" : "mobile";
}

/** Cyan crystal: apart from the blue walls, and never read as a warm pellet that is still to be eaten. */
export const PELLET_SHARD = "#5ff3ff";
export const SURGE_SHARD = "#b06cff";

/** A stretched six-sided crystal inside [-0.5, 0.5]^3, long side on x. */
function shardGeometry() {
  const points: [number, number, number][] = [[0.5, 0, 0], [-0.5, 0, 0]];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    points.push([0.1, Math.cos(a) * 0.5, Math.sin(a) * 0.5]);
  }
  return geometry.convex(points);
}

export function glintShardNode() {
  const capacity = GLINT_SHARD_LIMIT.full;
  return instances.custom(shardGeometry(), {
    name: "glint shards",
    material: material.pbr({
      name: "glint shard crystal", color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.55, roughness: 0.14, metalness: 0, practical: true
    }),
    castShadow: false, receiveShadow: false, frustumCulled: false, instanceColorTarget: "both",
    transforms: Array.from({ length: capacity }, () => ({ scale: 1e-4 })),
    colors: Array.from({ length: capacity }, () => "#ffffff")
  }).runtime({ id: GLINT_SHARDS_NODE, tags: ["vfx-shards"] });
}

export type GlintEvent = "dot" | "orb" | "sentry" | "fruit" | "death";
const BURSTS: Readonly<Record<GlintEvent, Pick<DebrisBurst, "count" | "speed" | "size" | "seconds">>> = {
  // About a third of a tile: smaller ones could not be picked out at normal size.
  dot: { count: 3, speed: [1.4, 2.8], size: [0.26, 0.4], seconds: 3 },
  orb: { count: 20, speed: [2.2, 4.4], size: [0.36, 0.58], seconds: 5 },
  sentry: { count: 20, speed: [2.2, 4.6], size: [0.36, 0.6], seconds: 5 },
  fruit: { count: 16, speed: [2, 4], size: [0.34, 0.56], seconds: 5 },
  death: { count: 24, speed: [2.4, 5], size: [0.36, 0.6], seconds: 4 }
};

/** What one event scatters at a world point, in an sRGB hex colour. */
export function glintBurst(kind: GlintEvent, at: AuraVec3, color: string): DebrisBurst {
  return { at, ...BURSTS[kind], spread: 0.9, shape: [1, 0.42, 0.5], color: linearRgb(color) };
}

export interface GlintShardsOptions {
  readonly resolve: () => DebrisHandle | null | undefined;
  readonly tier: () => GlintTier;
  readonly reducedMotion: () => boolean;
  /** True where a wall tile stands at a world point. */
  readonly wallAt: (x: number, z: number) => boolean;
}

export function createGlintShards(o: GlintShardsOptions): SettlingDebris {
  return new SettlingDebris({
    capacity: GLINT_SHARD_LIMIT.full,
    limit: () => GLINT_SHARD_LIMIT[o.tier()],
    resolve: o.resolve,
    // Off the board (through a tunnel mouth) a shard falls away.
    groundAt: (x, z) => (Math.abs(x) <= BOARD_HALF_X && Math.abs(z) <= BOARD_HALF_Z ? 0 : null),
    blocked: o.wallAt,
    lostBelow: -1,
    reducedMotion: o.reducedMotion,
    seed: 0x51a7
  });
}

/** Rail centre lines: outside the board and its tunnel mouths, inside the perimeter racks. */
export const FRAME = { x: 10.95, z: 11.55, width: 0.6, height: 0.34 } as const;

/** Four bevelled rails, a block on each corner, a post on each side between the racks, and a light strip or cap on all. */
export function frameBoxes(): { readonly bodies: BevelledBox[]; readonly lights: BevelledBox[] } {
  const { x, z, width: w, height: h } = FRAME, bodies: BevelledBox[] = [], lights: BevelledBox[] = [];
  const lamp = (size: AuraVec3, at: AuraVec3): void => { lights.push({ size, position: at }); };
  for (const s of [-1, 1]) {
    bodies.push({ size: [w, h, z * 2], position: [s * x, h / 2, 0] }, { size: [x * 2, h, w], position: [0, h / 2, s * z] });
    lamp([0.08, 0.04, z * 2 - 1.6], [s * x, h + 0.01, 0]);
    lamp([x * 2 - 1.6, 0.04, 0.08], [0, h + 0.01, s * z]);
    for (const t of [-1, 1]) {
      bodies.push({ size: [1.1, 0.56, 1.1], position: [s * x, 0.28, t * z], bevel: 0.12 }, { size: [0.9, 0.48, 0.9], position: [s * x, 0.24, t * 3.75], bevel: 0.1 });
      lamp([0.42, 0.05, 0.42], [s * x, 0.58, t * z]);
      lamp([0.32, 0.05, 0.32], [s * x, 0.5, t * 3.75]);
    }
  }
  return { bodies, lights };
}

export function cabinetFrameNodes() {
  const { bodies, lights } = frameBoxes();
  return [
    geometry.custom(bakeBevelledBoxes(bodies, { width: 0.09, segments: 2 }), {
      name: "bevelled cabinet frame", castShadow: false, receiveShadow: true,
      material: material.pbr({ name: "cabinet frame lacquer", color: "#46557c", roughness: 0.34, metalness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.12 })
    }),
    geometry.custom(bakeBevelledBoxes(lights, { width: 0.012 }), {
      name: "cabinet frame lights", castShadow: false, receiveShadow: false,
      material: material.pbr({ name: "cabinet frame light", color: "#ff9a3c", emissive: "#ff9a3c", emissiveIntensity: 0.7, roughness: 0.4, metalness: 0, practical: true })
    })
  ];
}
