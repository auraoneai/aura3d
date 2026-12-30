import type { AuraRuntimeNodeHandle, AuraTransformSpec } from "@aura3d/engine";

type V3 = [number, number, number];
interface Spec {
  position: V3;
  rotation: V3;
  scale: V3;
}

export const HIDDEN_POS: V3 = [0, -80, 120];
export const HIDDEN_SCALE: V3 = [0.0001, 0.0001, 0.0001];

/** Build-time transforms for an instanced node of `capacity` slots, all parked out of view. */
export function parked(capacity: number): AuraTransformSpec[] {
  return Array.from({ length: capacity }, () => ({ position: [...HIDDEN_POS] as V3, scale: [...HIDDEN_SCALE] as V3 }));
}

/**
 * Whether a streamed model node has its GLB: until then the engine draws nothing for it, whatever its instances are. A handle
 * without material controls cannot tell and counts as loaded, so nothing stays hidden for good.
 */
export function modelLoaded(handle: Pick<AuraRuntimeNodeHandle, "materials"> | undefined): boolean {
  return handle !== undefined && (handle.materials === undefined || handle.materials.inspectMaterials().length > 0);
}

/**
 * One instanced node (`instances.*`) driven as a per-frame pool: `begin`, `add` each drawn entity, `commit`. Only the slots in
 * use are submitted, so empty capacity costs no vertex work in the colour or shadow passes; an empty pool hides the node.
 * Spec objects are preallocated and reused (the engine copies them on `setInstances`).
 */
export class InstancePool {
  readonly capacity: number;
  count = 0;
  /** Colour of an instance by its drawn height and z; the node needs `instanceColorTarget`. Unset: no colours are submitted. */
  tint: ((y: number, z: number) => string) | undefined;
  private readonly specs: Spec[];
  private readonly view: Spec[] = [];
  private readonly colors: string[] = [];
  private shown = true;

  constructor(private readonly handle: AuraRuntimeNodeHandle, capacity: number) {
    this.capacity = capacity;
    this.specs = Array.from({ length: capacity }, () => ({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }));
  }

  begin(): void {
    this.count = 0;
  }

  /** Add one instance; returns false (and draws nothing) when the pool is full. */
  add(px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): boolean {
    if (this.count >= this.capacity) return false;
    const s = this.specs[this.count++]!;
    s.position[0] = px; s.position[1] = py; s.position[2] = pz;
    s.rotation[0] = rx; s.rotation[1] = ry; s.rotation[2] = rz;
    s.scale[0] = sx; s.scale[1] = sy; s.scale[2] = sz;
    return true;
  }

  commit(): void {
    if (this.count === 0) {
      if (this.shown) {
        this.handle.setVisible(false);
        this.shown = false;
      }
      return;
    }
    this.view.length = this.count;
    for (let i = 0; i < this.count; i++) this.view[i] = this.specs[i]!;
    if (this.tint) {
      this.colors.length = this.count;
      for (let i = 0; i < this.count; i++) this.colors[i] = this.tint(this.view[i]!.position[1], this.view[i]!.position[2]);
      this.handle.setInstances(this.view, this.colors);
    } else this.handle.setInstances(this.view);
    if (!this.shown) {
      this.handle.setVisible(true);
      this.shown = true;
    }
  }
}

/**
 * Empty pools are hidden on the title screen, so normal program warmup misses
 * their meshes and textures. Stage just one slot of each behind the boot veil.
 * The race loop must not submit instances until the original view is restored.
 */
export async function warmEmptyPools(pools: readonly InstancePool[], warm: () => Promise<void>): Promise<void> {
  const staged: InstancePool[] = [];
  try {
    for (const pool of pools) {
      if (pool.count !== 0 || !pool.add(0, 0.5, -5, 0, 0, 0, 0.2)) continue;
      staged.push(pool);
      pool.commit();
    }
    await warm();
  } finally {
    for (const pool of staged) {
      pool.begin();
      pool.commit();
    }
  }
}

/** Reserve the largest traffic buffers in a single loading frame. Keep every
 * live transform intact and restore the submitted prefix before normal draws.
 * Small visible placeholders keep frustum culling from undoing the upload. */
export async function warmPoolCapacity(pools: readonly InstancePool[], draw: () => Promise<void>): Promise<void> {
  const staged = new Map<InstancePool, number>();
  try {
    for (const pool of pools) {
      if (pool.count >= pool.capacity) continue;
      staged.set(pool, pool.count);
      while (pool.count < pool.capacity) {
        const index = pool.count;
        pool.add((index % 16 - 8) * 0.1, 0.5, -5 - Math.floor(index / 16) * 0.1, 0, 0, 0, 0.01);
      }
      pool.commit();
    }
    await draw();
  } finally {
    for (const [pool, count] of staged) {
      pool.count = count;
      pool.commit();
    }
  }
}
