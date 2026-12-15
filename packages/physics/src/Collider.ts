import { Shape, type Bounds, type PhysicsShape, type Vec3 } from "./Shape.js";

export type CollisionFilter = {
  readonly layer: number;
  readonly mask: number;
};

export type ColliderMaterial = {
  readonly restitution: number;
  readonly friction: number;
};

export type ColliderDescriptor = {
  readonly shape: PhysicsShape;
  readonly sensor?: boolean;
  readonly filter?: Partial<CollisionFilter>;
  readonly material?: Partial<ColliderMaterial>;
};

interface RememberedBounds {
  readonly px: number; readonly py: number; readonly pz: number;
  readonly qx: number; readonly qy: number; readonly qz: number; readonly qw: number;
  readonly bounds: Bounds;
}

export class Collider {
  readonly id: number;
  readonly bodyId: number;
  readonly shape: PhysicsShape;
  readonly sensor: boolean;
  readonly filter: CollisionFilter;
  readonly material: ColliderMaterial;

  constructor(id: number, bodyId: number, descriptor: ColliderDescriptor) {
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error("Collider id must be a positive integer.");
    }
    if (!Number.isInteger(bodyId) || bodyId <= 0) {
      throw new Error("Collider body id must be a positive integer.");
    }
    this.id = id;
    this.bodyId = bodyId;
    this.shape = descriptor.shape;
    this.sensor = descriptor.sensor ?? false;
    this.filter = {
      layer: descriptor.filter?.layer ?? 1,
      mask: descriptor.filter?.mask ?? 0xffffffff
    };
    this.material = {
      restitution: descriptor.material?.restitution ?? 0,
      friction: descriptor.material?.friction ?? 0.5
    };
    if (this.filter.layer < 0 || this.filter.mask < 0) {
      throw new Error("Collider filter layer and mask must be non-negative bit masks.");
    }
    if (
      !Number.isFinite(this.material.restitution) ||
      !Number.isFinite(this.material.friction) ||
      this.material.restitution < 0 ||
      this.material.friction < 0
    ) {
      throw new Error("Collider material values must be finite and non-negative.");
    }
  }

  canCollideWith(other: Collider): boolean {
    return (this.filter.mask & other.filter.layer) !== 0 && (other.filter.mask & this.filter.layer) !== 0;
  }

  /**
   * World AABB at `position` / `rotation`. The last pose queried with and without a rotation is remembered: static and
   * sleeping bodies ask again with the same pose every broadphase pass (several per step with adaptive substeps) and
   * every swept time-of-impact pass, and a mesh collider's bounds walk every vertex. Bounds are immutable values, so a
   * remembered object is returned as is.
   */
  bounds(position: Vec3, rotation?: readonly [number, number, number, number]): Bounds {
    const last = rotation === undefined ? this.#unrotatedBounds : this.#rotatedBounds;
    if (
      last
      && last.px === position[0] && last.py === position[1] && last.pz === position[2]
      && (rotation === undefined || (last.qx === rotation[0] && last.qy === rotation[1] && last.qz === rotation[2] && last.qw === rotation[3]))
    ) {
      return last.bounds;
    }
    const bounds = Shape.bounds(this.shape, position, rotation);
    const entry: RememberedBounds = {
      px: position[0], py: position[1], pz: position[2],
      qx: rotation?.[0] ?? 0, qy: rotation?.[1] ?? 0, qz: rotation?.[2] ?? 0, qw: rotation?.[3] ?? 1,
      bounds
    };
    if (rotation === undefined) this.#unrotatedBounds = entry;
    else this.#rotatedBounds = entry;
    return bounds;
  }

  #rotatedBounds: RememberedBounds | undefined;
  #unrotatedBounds: RememberedBounds | undefined;
}
