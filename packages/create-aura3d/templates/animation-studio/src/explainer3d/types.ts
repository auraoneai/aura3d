/**
 * explainer3d/types.ts — shared contracts for the 3D-native explainer primitives (WP-6).
 *
 * Engine-free on purpose: this module, `math.ts` and `validate.ts` typecheck standalone under
 * `tsconfig.explainer.json` and are unit-tested without a GPU. The engine-bound rigs
 * (`globe-arcs.ts`, `data-columns.ts`, …, `index.ts`) mount inside the Broadcast Stage Host.
 *
 * Param conventions (binding for authors and `storyboard`):
 * - `anchor` is the world-space origin of the rig (default `[0, 1, -2.5]`).
 * - `chain-reaction.triggerAtSec` is seconds **into the beat** (relative to `startSec`).
 * - `chain-reaction.pieceSize` is `[width, height, thickness]`; thickness runs along the path.
 * - `terrain-route.route` points are normalized `[u, v]` tile coordinates in `0..1`
 *   (u → +x, v → +z across the terrain footprint).
 * - `label-leaders.anchors[].worldPos` is relative to the rig `anchor`.
 */
export type {
  DynamicPlanetPreset,
  Explainer3DBeat,
  Explainer3DKind,
  Explainer3DParams,
  Vec3
} from "../episode-document.js";
export { EXPLAINER_3D_KINDS } from "../episode-document.js";

import type { Explainer3DKind, Explainer3DParams, Vec3 } from "../episode-document.js";

/** Params narrowed to one kind. */
export type Explainer3DParamsOf<K extends Explainer3DKind> = Extract<Explainer3DParams, { readonly kind: K }>;

/**
 * Install command for the optional Rapier physics backend. Mirrors the engine's
 * `PHYSICS_BACKEND_INSTALL_COMMAND` (packages/engine/src/agent-api/physics/backendMissing.ts);
 * a unit test pins the two strings together.
 */
export const PHYSICS_BACKEND_INSTALL_COMMAND = "npm install @dimforge/rapier3d-compat@0.20.0";

/** Pre-roll / post-roll around a beat window during which the rig stays mounted and visible. */
export const EXPLAINER3D_WINDOW_PAD_SEC = 0.5;

/** Default rig origin when a beat has no `anchor`. */
export const EXPLAINER3D_DEFAULT_ANCHOR: Vec3 = [0, 1, -2.5];

/** Fixed physics bake rate and cap for `chain-reaction` (Decision 9). */
export const CHAIN_BAKE_HZ = 120;
export const CHAIN_BAKE_MAX_SEC = 20;

/** Camera framing a rig suggests at time `t` (WP-9 `storyboard` writes it into shot cameras). */
export interface Explainer3DCameraPose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fov: number;
}

/** Structural subset of the engine `AuraLabelNode` that a rig mounts. */
export interface Explainer3DLabelNode {
  readonly kind: "label";
  readonly label: "billboard" | "anchor" | "axis-tick" | "callout" | "hud";
  readonly name?: string;
  readonly text: string;
}

/** Per-frame context the host may pass (camera state lets label leaders resolve `side: "auto"`). */
export interface Explainer3DFrameContext {
  readonly camera?: Explainer3DCameraPose;
  /** Viewport width / height. */
  readonly aspect?: number;
}

export interface Explainer3DRig {
  readonly beatId: string;
  readonly kind: Explainer3DKind;
  /** Pure function of `t` (episode seconds). Applies the [start−0.5, end+0.5] visibility window. */
  update(t: number, ctx?: Explainer3DFrameContext): void;
  dispose(): void;
  /** Label nodes this rig mounted (fed into the readcheck label export). */
  labelNodes(): readonly Explainer3DLabelNode[];
  /** Suggested framing for this beat at episode time `t`. */
  suggestedCamera?(t: number): Explainer3DCameraPose;
  /** Non-fatal mount notes (e.g. DEM fetch fell back to procedural relief). */
  readonly warnings: readonly string[];
}

/** Screen-space text box shared with readcheck (structurally identical to `ReadcheckBox`). */
export interface Label3DBox {
  readonly text: string;
  readonly role: string;
  readonly source: "overlay" | "caption" | "label3d";
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly alpha: number;
}

/** `label-boxes.json` (structurally identical to readcheck `LabelBoxesFile`). */
export interface Label3DBoxesFile {
  readonly schema: "aura3d.label-boxes/1.0";
  readonly aspect: "16:9" | "9:16";
  readonly width: number;
  readonly height: number;
  readonly samples: readonly { readonly t: number; readonly boxes: readonly Label3DBox[] }[];
}

/** Context for `validateExplainer3DBeat`. */
export interface Explainer3DValidationContext {
  /** Typed asset keys from `src/aura-assets.ts`; omit to skip asset-key checks. */
  readonly assetKeys?: ReadonlySet<string>;
  /** `false` → `chain-reaction` beats fail with the backend install command. */
  readonly physicsAvailable?: boolean;
}

// ---------------------------------------------------------------------------
// Structural runtime surface (engine-free). The engine `AuraApp` / runtime node handles satisfy
// these shapes; keeping them structural lets the plan/bind split typecheck without the engine.
// ---------------------------------------------------------------------------
export type RigVec3 = readonly [number, number, number];

export interface RigNodeHandle {
  readonly visible: boolean;
  readonly position?: RigVec3;
  setPosition(x: number, y: number, z: number): unknown;
  setRotation(x: number, y: number, z: number): unknown;
  setScale(scale: number | RigVec3): unknown;
  setVisible(visible: boolean): unknown;
  setInstances?(transforms: readonly { readonly position?: RigVec3; readonly rotation?: RigVec3; readonly scale?: number | RigVec3 }[]): unknown;
  setInstanceMatrices?(matrices: Float32Array, count: number): unknown;
  part?(name: string): RigNodeHandle | undefined;
  getWorldPosition?(): RigVec3;
}

export interface RigAppLike {
  readonly nodes: {
    get(id: string): RigNodeHandle | undefined;
    has(id: string): boolean;
    add?(node: never): unknown;
  };
}

/** Per-kind runtime returned by `Explainer3DPlan.bind`. Owns visibility of every node while active. */
export interface Explainer3DKindRuntime {
  update(t: number, ctx?: Explainer3DFrameContext): void;
  suggestedCamera(t: number): Explainer3DCameraPose;
  dispose(): void;
  readonly warnings: readonly string[];
}

/**
 * Build-time plan for one beat: scene nodes to add to the stage builder before `createAuraApp`
 * (labels must exist at mount for the engine label layer to project them), the runtime ids it
 * owns, and a `bind` that attaches to the mounted app.
 */
export interface Explainer3DPlan {
  readonly beatId: string;
  readonly kind: Explainer3DKind;
  readonly startSec: number;
  readonly endSec: number;
  /** Engine scene nodes (`AuraSceneNode` JSON). */
  readonly nodes: readonly unknown[];
  /** Runtime ids of every top-level node, hidden together outside the beat window. */
  readonly ids: readonly string[];
  readonly labels: readonly Explainer3DLabelNode[];
  readonly warnings: readonly string[];
  bind(app: RigAppLike): Explainer3DKindRuntime | Promise<Explainer3DKindRuntime>;
}

/** `setVisible` only when the state changes (avoids per-frame version churn). */
export function setRigVisible(handle: RigNodeHandle | undefined, visible: boolean): void {
  if (handle && handle.visible !== visible) handle.setVisible(visible);
}

/**
 * World `size` for explainer world labels. The engine maps size → CSS font px as
 * `round(size * 46)` (clamped 11–26); a ≥ 28 px readcheck line box needs ≥ 17 px font, so every
 * rig label uses at least this size.
 */
export const EXPLAINER_LABEL_SIZE = 0.42;

/** Runtime id / label name convention for explainer nodes. */
export function rigNodeId(beatId: string, part: string): string {
  return `x3d:${beatId}:${part}`;
}
