/**
 * Per-tree distance LOD for `world.forest` (collect-phase frame contributor `prd10.forestLod`).
 *
 * The mounted forest draws, per spatial cell and species, three instanced bands over the same tree list: `lod0`
 * (full hero mesh, shadows), `lod1` (simplified mesh, `TreeLodSimplify`) and `impostor` (octahedral card). Each band
 * item carries `userData.aura3dForestLod`. Every frame this contributor measures each tree's planar distance to the
 * camera (the same XZ metric as `.handle.classifyLod`), picks its band with per-tree hysteresis, and hands each band
 * item only the instances in that band, so every tree switches on its own distance. Trees beyond `cull` draw nothing.
 * Off-screen `lod1` / impostor trees (they cast no shadows) are also dropped with a bounding-sphere frustum test.
 */
import { registerFrameContributor, type FrameContributor } from "@aura3d/rendering/contracts";
import type { RenderItem } from "@aura3d/rendering";

export interface ForestLodTag {
  /** Stable id of the tree list this item draws (forest id, cell, species); shared by its three band items. */
  readonly key: string;
  /** 0 = lod0, 1 = lod1, 2 = impostor. */
  readonly band: 0 | 1 | 2;
  /** `[lod0, lod1, cull]` planar distances in metres. */
  readonly thresholds: readonly [number, number, number];
  readonly hysteresis: number;
  /** Bounding-sphere radius of one tree at scale 1 (frustum test). */
  readonly radius: number;
}

interface ListState {
  frame: number;
  bands: Int8Array;
}

const states = new Map<string | number, Map<string, ListState>>();

export function forestLodTagOf(item: Pick<RenderItem, "userData">): ForestLodTag | undefined {
  const data = (item as { readonly userData?: unknown }).userData;
  const tag = data && typeof data === "object" ? (data as { readonly aura3dForestLod?: ForestLodTag }).aura3dForestLod : undefined;
  return tag && typeof tag.key === "string" ? tag : undefined;
}

/** Band of one tree at planar distance `d` given its previous band (`-1` none; 3 culled). */
export function forestTreeBand(d: number, previous: number, thresholds: readonly [number, number, number], hysteresis: number): number {
  let band = d <= thresholds[0] ? 0 : d <= thresholds[1] ? 1 : d <= thresholds[2] ? 2 : 3;
  if (previous >= 0 && previous !== band) {
    // Stay in the previous band until the distance leaves it by more than the hysteresis margin.
    const lo = previous === 0 ? -Infinity : thresholds[previous - 1]!;
    const hi = previous === 3 ? Infinity : thresholds[previous]!;
    if (d >= lo - hysteresis && d <= hi + hysteresis) band = previous;
  }
  return band;
}

function insideFrustum(vp: Float32Array, x: number, y: number, z: number, r: number): boolean {
  // Gribb-Hartmann planes of a column-major view-projection.
  for (let p = 0; p < 6; p += 1) {
    const row = p >> 1, sign = p & 1 ? -1 : 1;
    const a = vp[3]! + sign * vp[row]!, b = vp[7]! + sign * vp[4 + row]!, c = vp[11]! + sign * vp[8 + row]!, d = vp[15]! + sign * vp[12 + row]!;
    const len = Math.hypot(a, b, c) || 1;
    if ((a * x + b * y + c * z + d) / len < -r) return false;
  }
  return true;
}

/**
 * Filter the forest band items of a frame to per-tree bands. `camera` is the eye position; `viewProjection` (optional)
 * enables the off-screen test for the shadowless bands. `scope` keys hysteresis state (per view). Other items pass
 * through unchanged.
 */
export function selectForestLodInstances(
  items: readonly RenderItem[],
  camera: readonly [number, number, number],
  frame: number,
  scope: string | number = "default",
  viewProjection?: Float32Array
): RenderItem[] {
  let lists = states.get(scope);
  if (!lists) states.set(scope, lists = new Map());
  let out: RenderItem[] | null = null;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const tag = forestLodTagOf(item);
    if (!tag || !item.instanceTransforms) continue;
    out ??= items.slice(0, i) as RenderItem[];
    const transforms = item.instanceTransforms;
    const count = transforms.length / 16;
    const m = item.modelMatrix;
    let state = lists.get(tag.key);
    if (!state || state.bands.length !== count) lists.set(tag.key, state = { frame: -1, bands: new Int8Array(count).fill(-1) });
    if (state.frame !== frame) {
      state.frame = frame;
      for (let n = 0; n < count; n += 1) {
        const lx = transforms[n * 16 + 12]!, ly = transforms[n * 16 + 13]!, lz = transforms[n * 16 + 14]!;
        const wx = m ? m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]! : lx;
        const wz = m ? m[2]! * lx + m[6]! * ly + m[10]! * lz + m[14]! : lz;
        state.bands[n] = forestTreeBand(Math.hypot(wx - camera[0], wz - camera[2]), state.bands[n]!, tag.thresholds, tag.hysteresis);
      }
    }
    const picked: number[] = [];
    for (let n = 0; n < count; n += 1) {
      if (state.bands[n] !== tag.band) continue;
      if (tag.band > 0 && viewProjection) {
        const lx = transforms[n * 16 + 12]!, ly = transforms[n * 16 + 13]!, lz = transforms[n * 16 + 14]!;
        const s = Math.hypot(transforms[n * 16]!, transforms[n * 16 + 1]!, transforms[n * 16 + 2]!);
        const wx = m ? m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]! : lx;
        const wy = m ? m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]! : ly;
        const wz = m ? m[2]! * lx + m[6]! * ly + m[10]! * lz + m[14]! : lz;
        if (!insideFrustum(viewProjection, wx, wy + tag.radius * s * 0.5, wz, tag.radius * s)) continue;
      }
      picked.push(n);
    }
    if (picked.length === 0) continue;
    if (picked.length === count) { out.push(item); continue; }
    const selected = new Float32Array(picked.length * 16);
    picked.forEach((n, k) => selected.set((transforms as Float32Array).subarray ? (transforms as Float32Array).subarray(n * 16, n * 16 + 16) : Array.prototype.slice.call(transforms, n * 16, n * 16 + 16), k * 16));
    const colors = item.instanceColors;
    const selectedColors = colors ? new Float32Array(picked.length * 4) : undefined;
    if (colors && selectedColors) picked.forEach((n, k) => { for (let c = 0; c < 4; c += 1) selectedColors[k * 4 + c] = colors[n * 4 + c]!; });
    out.push({ ...item, instanceTransforms: selected, ...(item.instanceCount !== undefined ? { instanceCount: picked.length } : {}), ...(selectedColors ? { instanceColors: selectedColors } : {}) });
  }
  if (!out) return items as RenderItem[];
  return out;
}

/** Collect contributor; registered by the first mounted forest. */
export const FOREST_LOD_CONTRIBUTOR: FrameContributor = {
  id: "prd10.forestLod",
  owner: "prd10",
  flag: "A3D_QR_CORE",
  phases: ["collect"],
  order: 5,
  collect(items, ctx) {
    const camera = ctx.camera;
    if (!camera) return items;
    return selectForestLodInstances(items, camera.position, ctx.frameIndex, ctx.viewId ?? "default", camera.viewProjectionMatrix);
  }
};

let release: (() => void) | null = null;

/** Install the per-tree forest LOD contributor (idempotent). */
export function ensureForestLodContributor(): void {
  release ??= registerFrameContributor(FOREST_LOD_CONTRIBUTOR);
}
