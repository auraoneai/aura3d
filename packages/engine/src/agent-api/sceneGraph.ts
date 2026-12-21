/**
 * C-06 real implementation (PRD-01, A3D_QR_CORE=v2). Column-major math written
 * into caller-supplied outputs; no `@aura3d/math` import (PRD §2.2 — the engine
 * has no dependency edge there and `Euler` only supports "XYZ").
 *
 * Semantics (PRD §6.1): order "ABC" composes `R = Ra · Rb · Rc` for column
 * vectors — the matrix three.js produces for Euler order "ABC". The default
 * "ZYX" is `Rz·Ry·Rx`, exactly today's `rotationXYZ` (`index.ts`), so every
 * existing single-node rotation renders identically. `quaternion` on the
 * transform wins over `rotation` when set.
 *
 * Delivery note: CONTRACTS C-06 names a `sceneGraphSlot.provide`, but the PR 0a
 * contract (`contracts/sceneGraph.ts`, owner 15) ships free functions, not a
 * slot — tracked as QR-OWN/Q-15 wiring; lane-15's `compiler/sceneGraph.ts`
 * bridge selects these bodies behind `A3D_QR_CORE`.
 */

import type { AuraEffectNode, AuraModelNode, AuraPrimitiveNode, AuraVec3, AuraTransformSpec } from "./index";
import { createModelMatrix } from "./sceneMath.js";
import type { AuraEulerOrder, AuraQuat, AuraWorldTransform } from "../contracts/sceneGraph";
import { assertValidPivot, hasNonzeroPivot } from "./pivotGuard.js";

export type { AuraEulerOrder, AuraQuat, AuraWorldTransform };
export { eulerToQuaternion } from "./eulerQuaternion.js";
// Pure transform math lives in sceneGraphCore.ts (boot-path safe); re-exported so every import site is unchanged.
export { SCENE_GRAPH_SHEAR, composeTRSInto, composeWorldMatrix, composeWorldMatrixWithLookAt, decomposeMatrix, identityMat4Into, localMatrixOf, lookAtWorldQuaternion, multiplyMat4Into, quaternionConjugate, quaternionMultiply } from "./sceneGraphCore.js";
import { composeTRSInto, composeWorldMatrix, composeWorldMatrixWithLookAt, decomposeMatrix, identityMat4Into, localMatrixOf, lookAtWorldQuaternion, multiplyMat4Into, quaternionConjugate, quaternionMultiply } from "./sceneGraphCore.js";

/**
 * Per-node version/dirty world-matrix cache (PRD §15 Phase-1). Nodes are plain
 * `AuraTransformSpec`s; the fingerprint compares transform fields (cheap) and
 * recomposes only when they change or the parent matrix changed. A static
 * 1,000-node scene composes 1,000 matrices on frame 1 and 0 on frame 2; the
 * `composed` counter feeds the `prd01.frameAllocations` C-31 section.
 */
export interface AuraWorldMatrixCache {
  /** local(node) — fingerprinted, no compose when unchanged. */
  local(node: AuraTransformSpec, out: Float32Array): Float32Array;
  /** world(node, parentWorld) — recomposes only on dirty local or parent. */
  world(node: AuraTransformSpec, parentWorld: Float32Array | null, out: Float32Array): Float32Array;
  /** matrices composed since the last beginFrame(). */
  readonly composed: number;
  beginFrame(): void;
  invalidate(node: AuraTransformSpec): void;
  clear(): void;
}

interface CacheEntry {
  fingerprint: string;
  local: Float32Array;
  world: Float32Array;
  parentSignature: number;
  worldDirty: boolean;
}

function fingerprintOf(spec: AuraTransformSpec): string {
  const p = spec.position ?? [0, 0, 0];
  const pivot = spec.pivot ?? [0, 0, 0];
  const r = spec.rotation ?? [0, 0, 0];
  const s = spec.scale === undefined ? [1, 1, 1] : typeof spec.scale === "number" ? [spec.scale, spec.scale, spec.scale] : spec.scale;
  const q = spec.quaternion ?? [0, 0, 0, 1];
  const l = spec.lookAt ?? [0, 0, 0];
  return `${p[0]},${p[1]},${p[2]}|${pivot[0]},${pivot[1]},${pivot[2]}|${r[0]},${r[1]},${r[2]}|${s[0]},${s[1]},${s[2]}|${q[0]},${q[1]},${q[2]},${q[3]}|${spec.rotationOrder ?? ""}|${spec.lookAt === undefined ? "none" : `${l[0]},${l[1]},${l[2]}`}`;
}

function parentSignature(m: Float32Array | null): number {
  if (m === null) return -1;
  // Cheap identity hash: sum of elements * position weight. Parent matrix
  // writes must bump `markParentsChanged`; signature catches in-place writes.
  let h = 0;
  for (let i = 0; i < 16; i += 1) h += m[i] * (i + 1);
  return h;
}

/** `createModelMatrix`'s bounds parameter (the index.ts `GltfBounds` interface is not exported). */
export interface AuraModelBounds {
  readonly min: AuraVec3;
  readonly max: AuraVec3;
}

/**
 * PRD §15 Phase-6: retained-output memo over `createModelMatrix` for STATIC
 * nodes (`node.animation === undefined`). Keyed on node object identity; the
 * fingerprint covers position/rotation/scale, bounds, normalizeToUnit and the
 * model fit targets, so field mutations recompose. Animated nodes bypass the
 * cache — `createModelMatrix` already resolves their time-varying TRS.
 *
 * Fields not in the fingerprint (size spec, materials) are mount-frozen:
 * `createProductionRuntimePrimitiveEntries` builds geometry/materials once at
 * mount, so a size change would not re-render upstream either. The hot path
 * allocates nothing — the fingerprint compares into a module scratch.
 *
 * `composed`/`hits` feed `prd01.frameAllocations` (C-31).
 */
export interface AuraStaticModelMatrixCache {
  /** Same numbers as `createModelMatrix(...)`; the returned array is RETAINED — do not mutate. */
  modelMatrix(node: AuraModelNode | AuraPrimitiveNode | AuraEffectNode | undefined, bounds: AuraModelBounds, normalizeToUnit: boolean, time?: number): Float32Array;
  /** matrices composed since the last beginFrame(). */
  readonly composed: number;
  /** cache hits since the last beginFrame(). */
  readonly hits: number;
  beginFrame(): void;
}

type MatrixNode = AuraModelNode | AuraPrimitiveNode | AuraEffectNode;

const MODEL_FP_LEN = 31;

function fillModelFingerprint(out: Float64Array, node: MatrixNode, bounds: AuraModelBounds, normalizeToUnit: boolean): void {
  const position = node.position ?? [0, 0, 0];
  const rotation = node.rotation ?? [0, 0, 0];
  const scale = node.scale === undefined ? [1, 1, 1] : typeof node.scale === "number" ? [node.scale, node.scale, node.scale] : node.scale;
  out[0] = position[0];
  out[1] = position[1];
  out[2] = position[2];
  out[3] = rotation[0];
  out[4] = rotation[1];
  out[5] = rotation[2];
  out[6] = scale[0];
  out[7] = scale[1];
  out[8] = scale[2];
  out[9] = bounds.min[0];
  out[10] = bounds.min[1];
  out[11] = bounds.min[2];
  out[12] = bounds.max[0];
  out[13] = bounds.max[1];
  out[14] = bounds.max[2];
  out[15] = normalizeToUnit ? 1 : 0;
  const model = node.kind === "model" ? node : undefined;
  out[16] = model?.targetHeight ?? 0;
  out[17] = model?.targetLength ?? 0;
  out[18] = model?.targetMaxDimension ?? 0;
  const pivot = node.pivot ?? [0, 0, 0];
  out[19] = pivot[0];
  out[20] = pivot[1];
  out[21] = pivot[2];
  const quaternion = node.quaternion;
  out[22] = quaternion === undefined ? 0 : 1;
  out[23] = quaternion?.[0] ?? 0;
  out[24] = quaternion?.[1] ?? 0;
  out[25] = quaternion?.[2] ?? 0;
  out[26] = quaternion?.[3] ?? 0;
  const lookAt = node.lookAt;
  out[27] = lookAt === undefined ? 0 : 1;
  out[28] = lookAt?.[0] ?? 0;
  out[29] = lookAt?.[1] ?? 0;
  out[30] = lookAt?.[2] ?? 0;
}

interface ModelMatrixEntry {
  readonly fp: Float64Array;
  readonly refs: readonly unknown[];
  readonly matrix: Float32Array;
}

/** `createModelMatrix`'s signature; `createModelMatrixCache` memoizes any implementation of it. */
export type AuraModelMatrixFn = (node: MatrixNode | undefined, bounds: AuraModelBounds, normalizeToUnit: boolean, time?: number) => Float32Array;

/**
 * `compose` defaults to the legacy `createModelMatrix`; under `A3D_QR_CORE`
 * createAuraApp passes the C-06 `compiler/sceneGraph.ts` model matrix so
 * `rotationOrder`/`quaternion`/group world matrices reach the RenderSource.
 */
export function createModelMatrixCache(compose: AuraModelMatrixFn = createModelMatrix): AuraStaticModelMatrixCache {
  const entries = new WeakMap<MatrixNode, ModelMatrixEntry>();
  const scratch = new Float64Array(MODEL_FP_LEN);
  let composed = 0;
  let hits = 0;
  return {
    get composed() {
      return composed;
    },
    get hits() {
      return hits;
    },
    beginFrame() {
      composed = 0;
      hits = 0;
    },
    modelMatrix(node, bounds, normalizeToUnit, time = 0) {
      if (node !== undefined) assertValidPivot(node.pivot);
      if (node === undefined || node.animation !== undefined) {
        return compose(node, bounds, normalizeToUnit, time);
      }
      fillModelFingerprint(scratch, node, bounds, normalizeToUnit);
      const entry = entries.get(node);
      if (entry !== undefined) {
        let same = true;
        for (let i = 0; i < MODEL_FP_LEN; i += 1) {
          if (entry.fp[i] !== scratch[i]) {
            same = false;
            break;
          }
        }
        if (same
          && entry.refs[0] === node.kind
          && entry.refs[1] === (node.kind === "primitive" ? node.primitive : undefined)
          && entry.refs[2] === (node.kind === "model" ? node.scaleMode : undefined)
          && entry.refs[3] === node.rotationOrder
          && entry.refs[4] === node.quaternion) {
          hits += 1;
          return entry.matrix;
        }
      }
      const matrix = compose(node, bounds, normalizeToUnit, time);
      entries.set(node, {
        fp: Float64Array.from(scratch),
        refs: [node.kind, node.kind === "primitive" ? node.primitive : undefined, node.kind === "model" ? node.scaleMode : undefined, node.rotationOrder, node.quaternion],
        matrix
      });
      composed += 1;
      return matrix;
    }
  };
}

export function createWorldMatrixCache(): AuraWorldMatrixCache {
  const entries = new WeakMap<AuraTransformSpec, CacheEntry>();
  let composed = 0;
  const entryFor = (node: AuraTransformSpec): CacheEntry => {
    let entry = entries.get(node);
    if (!entry) {
      entry = {
        fingerprint: "",
        local: new Float32Array(16),
        world: new Float32Array(16),
        parentSignature: -2,
        worldDirty: true
      };
      entries.set(node, entry);
    }
    return entry;
  };
  return {
    get composed() {
      return composed;
    },
    beginFrame() {
      composed = 0;
    },
    invalidate(node) {
      const entry = entries.get(node);
      if (entry) entry.worldDirty = true;
    },
    clear() {
      composed = 0;
    },
    local(node, out) {
      assertValidPivot(node.pivot);
      const entry = entryFor(node);
      const fp = fingerprintOf(node);
      if (entry.fingerprint === fp) {
        out.set(entry.local);
        return out;
      }
      composeWorldMatrixWithLookAt(null, node, entry.local);
      entry.fingerprint = fp;
      entry.worldDirty = true;
      composed += 1;
      out.set(entry.local);
      return out;
    },
    world(node, parentWorld, out) {
      assertValidPivot(node.pivot);
      const entry = entryFor(node);
      const fp = fingerprintOf(node);
      const sig = parentSignature(parentWorld);
      if (!entry.worldDirty && entry.fingerprint === fp && entry.parentSignature === sig) {
        out.set(entry.world);
        return out;
      }
      if (hasNonzeroPivot(node.pivot)) {
        // Stage both matrices before committing fingerprint or parent state.
        const local = new Float32Array(16);
        const world = new Float32Array(16);
        composeWorldMatrixWithLookAt(null, node, local);
        if (node.lookAt) composeWorldMatrixWithLookAt(parentWorld, node, world);
        else if (parentWorld === null) world.set(local);
        else multiplyMat4Into(world, parentWorld, local);
        if (!world.every(Number.isFinite)) throw new RangeError("PIVOT_UNSUPPORTED_NONFINITE: pivoted world matrix must be finite.");
        entry.local.set(local);
        entry.world.set(world);
        entry.fingerprint = fp;
        entry.worldDirty = false;
        entry.parentSignature = sig;
        composed += 1;
        out.set(world);
        return out;
      }
      if (entry.fingerprint !== fp) {
        composeWorldMatrixWithLookAt(null, node, entry.local);
        entry.fingerprint = fp;
      }
      entry.worldDirty = false;
      entry.parentSignature = sig;
      if (node.lookAt) {
        composeWorldMatrixWithLookAt(parentWorld, node, entry.world);
      } else if (parentWorld === null) {
        entry.world.set(entry.local);
      } else {
        multiplyMat4Into(entry.world, parentWorld, entry.local);
      }
      composed += 1;
      out.set(entry.world);
      return out;
    }
  };
}
