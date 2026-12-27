// Yard plan in metres. Pure data and queries: no engine imports, so the drive model and tests share it.
export type Point = readonly [number, number, number];
export type BedMaterial = "sand" | "wet-sand" | "snow" | "mud";

export interface Bed {
  readonly id: BedMaterial;
  readonly label: string;
  /** Centre on the ground plane. */
  readonly x: number;
  readonly z: number;
  /** How far the tracks sink into the material. */
  readonly sink: number;
  /** Share of the full speed the dozer keeps while it crosses the bed. */
  readonly grip: number;
  /** A second material in the same simulation: a layer over or under the main one. */
  readonly layer?: { readonly material: BedMaterial; readonly at: "top" | "bottom"; readonly share: number };
}

export const BED_SIZE = { x: 2.8, z: 2 } as const;
/** Depth of material below the yard surface, and the headroom above it that thrown material may use. */
export const BED_DEPTH = 0.24;
export const BED_HEADROOM = 0.5;

export const beds: readonly Bed[] = [
  { id: "sand", label: "Dry sand", x: -1.75, z: 1.4, sink: 0.055, grip: 0.86 },
  // A dry crust on wet sand: the blade scrapes it off and shows the dark, firm sand below.
  { id: "wet-sand", label: "Wet sand", x: 1.75, z: 1.4, sink: 0.035, grip: 0.92, layer: { material: "sand", at: "top", share: 0.17 } },
  // Snow lies on mud, so the tracks churn brown slush.
  { id: "snow", label: "Snow", x: -1.75, z: -1.4, sink: 0.1, grip: 0.78, layer: { material: "mud", at: "bottom", share: 0.34 } },
  { id: "mud", label: "Mud", x: 1.75, z: -1.4, sink: 0.085, grip: 0.62 }
];

/** Simulation box of a bed: exactly the pit, plus headroom. */
export function bedBounds(bed: Bed): { readonly min: Point; readonly max: Point } {
  const hx = BED_SIZE.x / 2, hz = BED_SIZE.z / 2;
  return { min: [bed.x - hx, -BED_DEPTH - 0.02, bed.z - hz], max: [bed.x + hx, BED_HEADROOM, bed.z + hz] };
}

export function bedAt(x: number, z: number): Bed | undefined {
  return beds.find((bed) => Math.abs(x - bed.x) <= BED_SIZE.x / 2 && Math.abs(z - bed.z) <= BED_SIZE.z / 2);
}

/** Distance from a point to the edge of a bed; 0 inside it. */
export function distanceToBed(bed: Bed, x: number, z: number): number {
  return Math.hypot(Math.max(0, Math.abs(x - bed.x) - BED_SIZE.x / 2), Math.max(0, Math.abs(z - bed.z) - BED_SIZE.z / 2));
}

/** Water basin: `origin` is the node position, `bounds` the container in its local space. */
export const basin = {
  origin: [4.75, 0.1, 0] as Point,
  bounds: { min: [-0.8, 0, -0.62] as Point, max: [0.8, 1.15, 0.62] as Point },
  rim: 0.5,
  spout: [-0.45, 0.98, 0] as Point
} as const;

/** Where the dozer may go, and the round obstacles inside that area. */
export const driveArea = { minX: -4.1, maxX: 5.6, minZ: -3.2, maxZ: 3.3 } as const;
export const obstacles: readonly { readonly x: number; readonly z: number; readonly radius: number }[] = [
  { x: 4.75, z: 0, radius: 1.12 },
  // The timber stack.
  { x: 5.1, z: 1.95, radius: 0.72 }
];
export const start = { x: -3.75, z: 1.4, heading: Math.PI / 2 } as const;
