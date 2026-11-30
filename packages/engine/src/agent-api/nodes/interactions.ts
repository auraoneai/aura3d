// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.
// Beat-three.js WP-S.2: every builder reports an option it does not read (an `OPTION_IGNORED` note on the node,
// surfaced as an `option-ignored` degradation at compile) and `orbit` takes a node name or a world point
// through typed overloads.

import type { AuraVec3, AuraInteractionNode } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { ignoredOptionsNote } from "./optionDiagnostics.js";

type InteractionBuilder = AuraNodeBuilder<AuraInteractionNode>;

/** What `interactions.orbit` aims at: a node name (reported in scene evidence) or a world point to pivot around. */
export type AuraOrbitTarget = string | AuraVec3;

export interface AuraOrbitOptions {
  /** A node name, or a world point `[x, y, z]` the orbit camera pivots around. */
  readonly target?: AuraOrbitTarget;
  /** World-space eye of the orbit camera (otherwise `camera.orbit`'s own `position`, moved with a point `target`). */
  readonly position?: AuraVec3;
  /** Orbit speed around the pivot in radians per second; `true` is 0.5. */
  readonly autoRotate?: boolean | number;
}

/** Radians per second for `autoRotate: true`. */
export const ORBIT_AUTO_ROTATE_DEFAULT = 0.5;

const ORBIT_KEYS = ["target", "position", "autoRotate"] as const;

/**
 * `interactions.orbit` marks the scene as orbit-controlled.
 * - `orbit({ target: "cube" })` / `orbit("cube")`: names the node it orbits (reported in scene evidence).
 * - `orbit({ target: [0, 0.5, 0] })` / `orbit([0, 0.5, 0])`: the world point the orbit camera pivots around.
 * - `position` and `autoRotate` set the eye and an orbit speed.
 * The point, `position` and `autoRotate` are applied to the scene's orbit camera (`camera.orbit`) when the
 * snapshot is built; with any other camera mode they have no effect.
 */
function orbit(options?: AuraOrbitOptions): InteractionBuilder;
function orbit(target: AuraOrbitTarget): InteractionBuilder;
function orbit(arg: AuraOrbitOptions | AuraOrbitTarget = {}): InteractionBuilder {
  const options: AuraOrbitOptions = typeof arg === "string" || Array.isArray(arg) ? { target: arg as AuraOrbitTarget } : arg as AuraOrbitOptions;
  const { target, position, autoRotate } = options;
  const speed = autoRotate === true ? ORBIT_AUTO_ROTATE_DEFAULT : typeof autoRotate === "number" && Number.isFinite(autoRotate) ? autoRotate : undefined;
  return new AuraNodeBuilder<AuraInteractionNode>({
    kind: "interaction",
    mode: "orbit",
    target: typeof target === "string" ? target : undefined,
    ...(Array.isArray(target) ? { targetPoint: [target[0], target[1], target[2]] as const } : {}),
    ...(position !== undefined ? { orbitPosition: [position[0], position[1], position[2]] as const } : {}),
    ...(speed !== undefined && speed !== 0 ? { autoRotate: speed } : {}),
    ...ignoredOptionsNote("interactions.orbit", options, ORBIT_KEYS)
  });
}

const interaction = (builder: string, options: unknown, valid: readonly string[]) => ignoredOptionsNote(`interactions.${builder}`, options, valid);

export const interactions = {
  /**
   * Marks the scene as orbit-controlled and configures its orbit camera. A world point as `target`, a `position`
   * and `autoRotate` (radians per second; `true` is 0.5) are written into the scene's `camera.orbit` when the scene
   * is built, and have no effect with any other camera mode. A node name as `target` is stored on the node and does
   * not move the camera. The node attaches no pointer or wheel handling.
   *
   * @example
   * ```ts
   * import { camera, interactions, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.box({ name: "cube", position: [0, 0.5, 0] }))
   *   // Pivot around the cube's centre and turn slowly.
   *   .add(interactions.orbit({ target: [0, 0.5, 0], autoRotate: 0.3 }))
   *   .camera(camera.orbit({ distance: 5 }));
   * ```
   */
  orbit,
  /**
   * Declares pointer input for the scene. With `target` (a node name or runtime id) pointer events are routed only
   * when that node is the nearest hit under the pointer; without it every pointer sample is routed. Events are
   * delivered by `bindPointerInteractions(app, listener)`.
   */
  pointer: (options: { readonly target?: string } = {}): InteractionBuilder =>
    new AuraNodeBuilder({
      kind: "interaction",
      mode: "pointer",
      target: options.target,
      ...interaction("pointer", options, ["target"])
    }),
  /**
   * Records that the scene expects keyboard control, optionally of the node named `target`. The engine does not
   * read keys for it: the node is reported by scene evidence (`interactions.modes`), and you read input yourself,
   * for example with `app.input(...)`.
   *
   * @example
   * ```ts
   * import { interactions, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.capsule({ name: "player", size: [0.5, 1.7, 0.5], position: [0, 0.85, 0] }))
   *   .add(interactions.keyboard({ target: "player" }));
   * ```
   */
  keyboard: (options: { readonly target?: string } = {}): InteractionBuilder =>
    new AuraNodeBuilder({
      kind: "interaction",
      mode: "keyboard",
      target: options.target,
      ...interaction("keyboard", options, ["target"])
    }),
  /**
   * Records that the node named `target` reacts to the pointer hovering over it, and optionally that the node
   * named `selected` is currently shown as selected. Both names are reported by scene evidence
   * (`interactions.hoverTargets` and `hoverSelections`); the engine does not detect the hover or change the node's
   * look for you.
   *
   * @example
   * ```ts
   * import { interactions, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.box({ name: "door", size: [1, 2, 0.1], position: [0, 1, 0] }))
   *   .add(interactions.hover({ target: "door", selected: "door" }));
   * ```
   */
  hover: (options: { readonly target?: string; readonly selected?: string } = {}): InteractionBuilder =>
    new AuraNodeBuilder({
      kind: "interaction",
      mode: "hover",
      target: options.target,
      selected: options.selected,
      ...interaction("hover", options, ["target", "selected"])
    }),
  /**
   * The same declaration as `interactions.hover` (it produces a `hover` node with the same `target` and
   * `selected`); only the name the option diagnostics report differs.
   *
   * @example
   * ```ts
   * import { interactions, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.sphere({ name: "planet", position: [0, 1, 0] }))
   *   .add(interactions.raycastHover({ target: "planet" }));
   * ```
   */
  raycastHover: (options: { readonly target?: string; readonly selected?: string } = {}): InteractionBuilder =>
    new AuraNodeBuilder({
      ...interactions.hover({ target: options.target, selected: options.selected }).toJSON(),
      ...interaction("raycastHover", options, ["target", "selected"])
    }),
  /**
   * `interactions.hover` with `selected` defaulting to `target`, so one call declares a node as both hoverable and
   * selected.
   *
   * @example
   * ```ts
   * import { interactions, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.box({ name: "chest", position: [0, 0.5, 0] }))
   *   // Same as interactions.hover({ target: "chest", selected: "chest" }).
   *   .add(interactions.highlight({ target: "chest" }));
   * ```
   */
  highlight: (options: { readonly target?: string; readonly selected?: string } = {}): InteractionBuilder =>
    new AuraNodeBuilder({
      ...interactions.hover({ target: options.target, selected: options.selected ?? options.target }).toJSON(),
      ...interaction("highlight", options, ["target", "selected"])
    }),
  /**
   * Records that the node named `target` can be dragged along `vector` (a world direction, default `[1, 0, 0]`).
   * The name is reported by scene evidence (`interactions.dragTargets`); the engine does not move the node, so
   * apply the drag yourself.
   *
   * @example
   * ```ts
   * import { interactions, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.box({ name: "slider", size: [0.4, 0.4, 0.4], position: [0, 0.2, 0] }))
   *   .add(interactions.dragVector({ target: "slider", vector: [0, 0, 1] }));
   * ```
   */
  dragVector: (options: { readonly target?: string; readonly vector?: AuraVec3 } = {}): InteractionBuilder =>
    new AuraNodeBuilder({
      kind: "interaction",
      mode: "drag-vector",
      target: options.target,
      vector: options.vector ?? [1, 0, 0],
      ...interaction("dragVector", options, ["target", "vector"])
    }),
  /**
   * Records that clicking the node named `target` should push it with strength `impulse` (default 1) along
   * `vector` (default `[1, 0, 0]`). The name is reported by scene evidence (`interactions.impulseTargets`); the
   * engine applies no force, so apply the impulse yourself when the click arrives.
   *
   * @example
   * ```ts
   * import { interactions, primitives, scene } from "@aura3d/engine";
   *
   * const world = scene()
   *   .add(primitives.sphere({ name: "ball", size: 0.4, position: [0, 0.2, 0] }))
   *   .add(interactions.clickImpulse({ target: "ball", impulse: 4, vector: [0, 1, 0] }));
   * ```
   */
  clickImpulse: (options: { readonly target?: string; readonly impulse?: number; readonly vector?: AuraVec3 } = {}): InteractionBuilder =>
    new AuraNodeBuilder({
      kind: "interaction",
      mode: "click-impulse",
      target: options.target,
      impulse: options.impulse ?? 1,
      vector: options.vector ?? [1, 0, 0],
      ...interaction("clickImpulse", options, ["target", "impulse", "vector"])
    })
} as const;
