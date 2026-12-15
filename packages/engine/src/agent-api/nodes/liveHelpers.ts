// Live helpers (three.js r187 parity, helpers): a helper that is bound to a scene object and follows it.
//
// three.js helpers hold a reference to the object they visualise (`new SkeletonHelper(mesh)`,
// `new BoxHelper(object)`, `new SpotLightHelper(light)`) and re-read it when rendered. The static
// `helpers.*` builders in helpers.ts take plain values instead, and `helpers.dynamic` replaces the
// whole line node whenever its reader returns different data. The helpers here are mounted once as a
// single `lines.segments` node and rewrite that node's vertex buffer in place, at the point of the
// frame where node transforms, animation poses and light values are final. No GPU resource is created
// after the first frame unless the segment count outgrows the buffer or the stroke switches layouts. `dispose()` removes the node
// and its buffer.

import { Matrix3 } from "@aura3d/math";
import { visitHelperVertices } from "./helperVertices.js";
import { parseAuraColor } from "../color.js";
import {
  bindLiveLine, subscribeHelperPositions, liveLightState, liveNodeSpec, subscribeActorPose, subscribeFrameCollected, writeLiveLine,
  type ActorPoseNode, type ActorPoseSource, type LiveItemsReader, type LiveLineBinding, type LiveLineColor, type LiveLineData
} from "../../contracts/liveLines.js";
import { AuraNodeBuilder } from "./builder.js";
import {
  audioConeGlyph, glyphBasis, boxGlyph, cameraGlyphOf, createGlyphSink, directionalLightGlyph, glyphNormalize, hemisphereLightGlyph, pointLightGlyph, pointWireGlyph,
  rectLightGlyph, skeletonGlyph, spotLightGlyph, type CameraGlyphMatrix, type CameraGlyphPose, type GlyphSink
} from "./helperGlyphs.js";
import { normalizeLinePositions, validateLineStrokeOptions } from "./lines.js";
import type { AuraApp, AuraColor, AuraLightNode, AuraLineNode, AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry, AuraVec3 } from "./types.js";

/**
 * Options shared by every live helper.
 *
 * @example
 * import type { AuraLiveHelperOptions } from "@aura3d/engine";
 *
 * const options: AuraLiveHelperOptions = { id: "debug-bones", depthTest: false, renderOrder: 10 };
 */
export interface AuraLiveHelperOptions {
  /** Runtime id of the helper's line node. Generated when omitted. */
  readonly id?: string;
  readonly name?: string;
  /** Start hidden. Default `true`. */
  readonly visible?: boolean;
  /**
   * `false` draws the helper over opaque geometry (no depth test), as three's `SkeletonHelper` does.
   * Default `false` for `skeletonOf`, `true` for the others.
   */
  readonly depthTest?: boolean;
  /** Draw-order override of the helper's line node. */
  readonly renderOrder?: number;
}

/**
 * A mounted live helper: the object every `helpers.live*`-style call returns.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 * import type { AuraLiveHelper } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, {
 *   scene: scene().add(primitives.box({ name: "crate" }).runtime({ id: "crate" }))
 * });
 * const outline: AuraLiveHelper = helpers.boxOf(app, "crate");
 * outline.setVisible(false);
 * outline.dispose();
 */
export interface AuraLiveHelper {
  /** Runtime id of the helper's line node. */
  readonly id: string;
  readonly disposed: boolean;
  /** The helper's line node, or undefined once it was removed (dispose, or a scene replacement). */
  readonly handle: AuraRuntimeNodeHandle | undefined;
  /** Number of line segments written on the last update. */
  readonly segmentCount: number;
  /** World-space segment endpoints written on the last update: segment `n` runs from `positions[2n]` to `positions[2n + 1]`. */
  readonly positions: readonly AuraVec3[];
  /** Re-read the target now. Rendered frames do this on their own. */
  update(): void;
  setVisible(visible: boolean): void;
  /** Stop following the target and remove the line node with its GPU buffer. */
  dispose(): void;
}

type LiveApp = { readonly nodes: AuraRuntimeNodeRegistry };
type LiveSink = GlyphSink<LiveLineColor>;
type Target = string | AuraRuntimeNodeHandle;

let nextLiveId = 0;
const colorCache = new Map<AuraColor, LiveLineColor>();

function linear(color: AuraColor): LiveLineColor {
  let parsed = colorCache.get(color);
  if (!parsed) {
    parsed = parseAuraColor(color);
    if (colorCache.size < 4096) colorCache.set(color, parsed);
  }
  return parsed;
}

function sameData(a: LiveLineData | undefined, b: LiveLineData): boolean {
  if (!a || a.width !== b.width || a.worldUnits !== b.worldUnits ||
      a.positions.length !== b.positions.length || (a.colors === undefined) !== (b.colors === undefined)) return false;
  for (let i = 0; i < a.positions.length; i += 1) {
    const p = a.positions[i]!, q = b.positions[i]!;
    if (p[0] !== q[0] || p[1] !== q[1] || p[2] !== q[2]) return false;
    if (a.colors) {
      const c = a.colors[i]!, d = b.colors![i]!;
      if (c[0] !== d[0] || c[1] !== d[1] || c[2] !== d[2] || c[3] !== d[3]) return false;
    }
  }
  return true;
}

function assertFinite(data: LiveLineData, label: string): void {
  if (data.positions.length % 2 !== 0) throw new Error(`${label} must produce segment pairs.`);
  for (const p of data.positions) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) throw new RangeError(`${label} produced a non-finite position.`);
  }
}

const EMPTY: LiveLineData = { positions: [], colors: [] };

/**
 * Mount one live segments node. `sample` builds the current segments; `subscribe` wires the frame
 * signal that calls `refresh` (it defaults to the end of every frame's collection).
 */
function mountLive(
  app: LiveApp,
  label: string,
  options: AuraLiveHelperOptions,
  depthTestDefault: boolean,
  sample: (itemsFor?: LiveItemsReader) => LiveLineData,
  subscribe?: (registry: object, refresh: () => void) => () => void,
  target?: Target
): AuraLiveHelper {
  const worker = (app as Partial<AuraApp>).execution?.active === "worker";
  const host = app as Partial<AuraApp>;
  if (worker && typeof host.onFrame !== "function") throw new Error(`${label} requires a main-thread app or a worker app with frame transport.`);
  const registry = app.nodes;
  if (typeof registry.add !== "function" || typeof registry.remove !== "function") throw new Error(`${label} requires a runtime registry with add and remove support.`);
  const add = registry.add.bind(registry), remove = registry.remove.bind(registry);
  let id = options.id;
  if (id !== undefined && (typeof id !== "string" || !id.trim())) throw new Error(`${label} id must be a non-empty string.`);
  if (id === undefined) do { id = `aura-live-helper-${++nextLiveId}`; } while (registry.has(id));
  if (registry.has(id)) throw new Error(`${label} node id '${id}' is already in use.`);
  const ownedId = id;

  let closed = false;
  let shown = options.visible ?? true;
  let last: LiveLineData | undefined;
  let warned = false;
  const read = (itemsFor?: LiveItemsReader): LiveLineData => {
    const data = sample(itemsFor);
    assertFinite(data, label);
    return data;
  };
  let initial = EMPTY;
  try { if (!worker || !target) initial = read(); } catch { /* The target may not be ready (a model still loading): start empty. */ }
  const binding: LiveLineBinding = { initial };
  last = initial;
  const bound = bindLiveLine(binding);
  const token = worker ? "worker-" + bound.tag : bound.tag;

  const refresh = (itemsFor?: LiveItemsReader): void => {
    if (closed || !shown) return;
    let data: LiveLineData;
    try { data = read(itemsFor); }
    catch (error) {
      // A frame must not fail because a debug helper could not read its target: keep the last lines.
      if (!warned && typeof console !== "undefined") {
        warned = true;
        console.warn(`${label} '${ownedId}' kept its last lines: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    if (sameData(last, data)) { last = binding.initial = data; return; }
    // Kept on the binding too: a scene remount recompiles the node from it.
    binding.initial = data;
    last = data;
    if (worker) {
      // Camera and callback sources run on the host and send cloneable samples, never callbacks.
      if (owned()) {
        remove(ownedId);
        add(workerNode(data));
      }
    } else writeLiveLine(binding, data);
  };

  const depthTest = options.depthTest ?? depthTestDefault;
  const node: AuraLineNode = {
    kind: "line",
    line: "segments",
    name: options.name ?? label,
    positions: [],
    ...(depthTest ? {} : { material: { depthTest: false } }),
    ...(options.renderOrder === undefined ? {} : { renderOrder: options.renderOrder }),
    visible: shown,
    runtime: { id: ownedId, mutable: true, tags: [token] }
  };
  const workerNode = (data: LiveLineData): AuraLineNode => ({
    ...node, visible: shown, userData: { auraLiveHelper: {
      token, label, options: { ...options, id: ownedId, visible: shown, camera: undefined, viewport: undefined },
      ...(target ? { target: typeof target === "string" ? target : target.id } : { data })
    } }
  });
  let unsubscribe: (() => void) | undefined;
  try {
    if (worker) {
      add(workerNode(initial));
      unsubscribe = target ? subscribeHelperPositions(registry, token, (positions) => { last = { positions }; })
        : host.onFrame!(() => refresh());
    } else {
      add(node);
      unsubscribe = subscribe ? subscribe(registry, () => refresh()) : subscribeFrameCollected(registry, refresh);
    }
  } catch (error) {
    bound.dispose();
    try { if (registry.get(ownedId)?.tags.includes(token)) remove(ownedId); } catch { /* Preserve the mount error. */ }
    throw error;
  }

  const owned = (): AuraRuntimeNodeHandle | undefined => {
    const handle = registry.get(ownedId);
    return handle?.tags.includes(token) ? handle : undefined;
  };
  return {
    id: ownedId,
    get disposed() { return closed; },
    get handle() { return closed ? undefined : owned(); },
    get segmentCount() { return (last?.positions.length ?? 0) / 2; },
    get positions() { return last?.positions ?? []; },
    update() {
      if (closed) throw new Error(`${label} has been disposed.`);
      if (worker && target) return; // The renderer samples this target at the next draw.
      const wasShown = shown;
      shown = true;
      try { refresh(); } finally { shown = wasShown; }
    },
    setVisible(visible) {
      if (closed) throw new Error(`${label} has been disposed.`);
      shown = visible;
      owned()?.setVisible(visible);
    },
    dispose() {
      if (closed) return;
      closed = true;
      try { unsubscribe?.(); }
      finally {
        const handle = owned();
        bound.dispose();
        if (handle) remove(ownedId);
        last = undefined;
      }
    }
  };
}

function resolveTarget(app: LiveApp, target: Target, label: string): () => AuraRuntimeNodeHandle | undefined {
  if (typeof target === "string") {
    if (!target.trim()) throw new Error(`${label} target must be a runtime node id or handle.`);
    return () => app.nodes.get(target);
  }
  if (!target || typeof target.id !== "string") throw new Error(`${label} target must be a runtime node id or handle.`);
  const id = target.id;
  // Resolve through the registry each frame: a handle is replaced when its scene is.
  return () => app.nodes.get(id) ?? target;
}

function sinkData(sink: LiveSink): LiveLineData {
  return { positions: sink.positions, colors: sink.colors };
}

/** Sample a position track without seeking an action. The immediate parent's live world transform
 * includes all ancestors. Each key gets a camera-facing cross measured in drawing-buffer pixels. */
export function animationPathOf(
  app: LiveApp & Pick<AuraApp, "camera" | "canvas">, target: Target,
  clip: Pick<import("@aura3d/animation").AnimationClip, "tracks" | "duration">,
  options: AuraLiveHelperOptions & {
    readonly divisions?: number; readonly markerSize?: number; readonly track?: string;
    readonly color?: AuraColor; readonly markerColor?: AuraColor;
  } = {}
): AuraLiveHelper {
  const resolve = resolveTarget(app, target, "helpers.animationPathOf");
  const id = typeof target === "string" ? target : target.id;
  const divisions = options.divisions ?? 100, pixels = options.markerSize ?? 6;
  if (!Number.isInteger(divisions) || divisions < 1 || divisions > 65536 || !Number.isFinite(pixels) || pixels < 0)
    throw new RangeError("Invalid animation path divisions or marker size.");
  const matches = clip.tracks.filter(t => t.valueType === "vector3" && (options.track !== undefined
    ? t.target === options.track : [id + ".position", id + ".translation", ".position", "position"].includes(t.target)));
  const track = matches[0];
  if (!track || matches.length !== 1) throw new Error("Specify one vector3 position track for helpers.animationPathOf.");
  const color = linear(options.color ?? "#ffcc33"), key = linear(options.markerColor ?? "#ffffff");
  const points = Array.from({ length: divisions + 1 }, (_, i) => track.sample(clip.duration * i / divisions) as AuraVec3);
  const keys = pixels ? track.keyframes.map(frame => track.sample(frame.time) as AuraVec3) : [];
  return mountLive(app, "helpers.animationPathOf", options, true, () => {
    const handle = resolve();
    if (!handle || !liveNodeSpec(handle)) return EMPTY;
    let parent: AuraRuntimeNodeHandle | undefined;
    handle.traverseAncestors?.(node => { parent = node; return false; });
    const world = (point: AuraVec3) => parent?.localToWorld?.(point) ?? point;
    const sink: LiveSink = createGlyphSink();
    let prev = world(points[0]!);
    for (let i = 1; i < points.length; i++) {
      const next = world(points[i]!);
      sink.positions.push(prev, next);
      sink.colors.push(color, color);
      prev = next;
    }
    const camera: CameraGlyphPose | undefined = app.camera?.presented();
    const height = app.canvas?.height;
    if (!camera || !height || !keys.length) return sinkData(sink);
    const { target: aim, position: eye } = camera;
    const forward = glyphNormalize([aim[0]-eye[0], aim[1]-eye[1], aim[2]-eye[2]]);
    if (!forward) return sinkData(sink);
    const { right, up } = glyphBasis(forward, camera.up ?? [0,1,0]);
    for (const point of keys) {
      const [x,y,z] = world(point);
      const depth = (x-eye[0])*forward[0] + (y-eye[1])*forward[1] + (z-eye[2])*forward[2];
      const half = pixels / height * (camera.orthographicSize ?? depth * Math.tan((camera.fov ?? 50)*Math.PI/360));
      for (const [a,b,c] of [right,up]) {
        sink.positions.push([x-a*half,y-b*half,z-c*half], [x+a*half,y+b*half,z+c*half]);
        sink.colors.push(key,key);
      }
    }
    return sinkData(sink);
  });
}

/** Inspect the emitter's current world-space panner pose and full cone angles. */
export function audioOf(app: LiveApp, emitter: Pick<import("@aura3d/audio").PositionalEmitter, "pose" | "getDirectionalCone">,
  options: AuraLiveHelperOptions & { readonly range?: number; readonly up?: AuraVec3; readonly innerColor?: AuraColor; readonly outerColor?: AuraColor } = {}
): AuraLiveHelper {
  const range = options.range ?? 1;
  if (!(range > 0 && Number.isFinite(range))) throw new RangeError("helpers.audioOf range must be positive and finite.");
  const inner = linear(options.innerColor ?? "#00ff00"), outer = linear(options.outerColor ?? "#ffff00");
  return mountLive(app, "helpers.audioOf", options, true, () => {
    const { position: p, orientation: d } = emitter.pose;
    const direction = glyphNormalize([d.x, d.y, d.z]);
    if (!direction) return EMPTY;
    const cone = emitter.getDirectionalCone();
    const sink: LiveSink = createGlyphSink();
    audioConeGlyph(sink, [p.x,p.y,p.z], direction, options.up, range, cone.innerAngle, cone.outerAngle, 30, 16, inner, outer);
    return sinkData(sink);
  });
}

// ── helpers.live ────────────────────────────────────────────────────────────

/**
 * Mount a helper built by any `helpers.*` builder (or `lines.segments`) and re-read it every rendered
 * frame, rewriting one retained line buffer in place. The in-place form of `helpers.dynamic`: the node
 * is never replaced. Switching between thin and expanded strokes changes its buffer layout.
 *
 * `read` runs after the frame's node transforms and poses are final. Positions are world coordinates;
 * the builder's own `position`, `rotation` and `scale` are not applied.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, {
 *   scene: scene().add(primitives.sphere({ name: "ball" }).runtime({ id: "ball" }))
 * });
 * const velocity = helpers.live(app, () => {
 *   const ball = app.nodes.require("ball").getWorldPosition();
 *   return helpers.arrow({ origin: ball, dir: [0, 1, 0], length: 1.5 });
 * });
 * // later: velocity.dispose();
 */
export function live(
  app: LiveApp,
  read: () => AuraNodeBuilder<AuraLineNode> | AuraLineNode,
  options: AuraLiveHelperOptions = {}
): AuraLiveHelper {
  if (typeof read !== "function") throw new TypeError("helpers.live requires a reader function.");
  return mountLive(app, "helpers.live", options, true, () => {
    const supplied = read();
    const value = supplied instanceof AuraNodeBuilder ? supplied.toJSON() : supplied;
    if (!value || value.kind !== "line" || value.line !== "segments") throw new Error("helpers.live requires a line-segments helper.");
    validateLineStrokeOptions(value, "helpers.live");
    if (value.worldUnits !== undefined && typeof value.worldUnits !== "boolean") throw new TypeError("helpers.live worldUnits must be boolean.");
    const positions = normalizeLinePositions(value.positions, 2, "helpers.live");
    if (value.colors !== undefined && value.colors.length !== positions.length) throw new Error("helpers.live colors must match the position count.");
    const tint = value.material?.color === undefined ? undefined : linear(value.material.color);
    const white: LiveLineColor = tint ?? [1, 1, 1, 1];
    return {
      positions, colors: value.colors ? value.colors.map(linear) : positions.map(() => white),
      width: value.width, worldUnits: value.worldUnits
    };
  });
}

/** Draw TransformControls hit geometry or ArcballControls guides with scene depth testing. */
export function controlGizmo(
  app: LiveApp,
  control: { handles(): readonly {
    readonly color: LiveLineColor;
    readonly segments: readonly { readonly start: AuraVec3; readonly end: AuraVec3 }[];
  }[] },
  options: AuraLiveHelperOptions = {}
): AuraLiveHelper {
  return mountLive(app, "helpers.controlGizmo", options, true, () => {
    const positions: AuraVec3[] = [], colors: LiveLineColor[] = [];
    for (const { color, segments } of control.handles()) {
      for (const { start, end } of segments) {
        positions.push(start, end);
        colors.push(color, color);
      }
    }
    return { positions, colors, width: 2 };
  });
}

// ── helpers.skeletonOf ──────────────────────────────────────────────────────

/**
 * Options of `helpers.skeletonOf`.
 *
 * @example
 * import type { AuraSkeletonHelperOptions } from "@aura3d/engine";
 *
 * const options: AuraSkeletonHelperOptions = { color: "#00e5ff", parentColor: "#ffffff" };
 */
export interface AuraSkeletonHelperOptions extends AuraLiveHelperOptions {
  /** Colour at the bone's own joint. Default blue (`#0000ff`), three's `SkeletonHelper`. */
  readonly color?: AuraColor;
  /** Colour at the bone's parent joint. Default green (`#00ff00`). */
  readonly parentColor?: AuraColor;
}

interface Rig {
  readonly nodes: readonly ActorPoseNode[];
  readonly parents: readonly number[];
}

const rigs = new WeakMap<object, Rig>();

/** Bones of a loaded model: the joints of its skins, or every node of an unskinned model. */
function rigOf(actor: ActorPoseSource): Rig {
  let rig = rigs.get(actor);
  if (rig) return rig;
  const skins = actor.pipeline.asset.skins ?? [];
  const jointIndices = new Set<number>();
  const jointNames = new Set<string>();
  for (const skin of skins) {
    for (const joint of skin.joints) jointIndices.add(joint);
    for (const name of skin.jointNames ?? []) jointNames.add(name);
  }
  const all: ActorPoseNode[] = [];
  actor.pipeline.resources.scene.traverse((node) => { all.push(node); });
  let nodes = all.filter((node) => typeof node.userData.gltfNodeIndex === "number" && jointIndices.has(node.userData.gltfNodeIndex));
  if (nodes.length === 0 && jointNames.size > 0) nodes = all.filter((node) => jointNames.has(node.name));
  if (nodes.length === 0) nodes = all;
  const indexOf = new Map<ActorPoseNode, number>(nodes.map((node, index) => [node, index]));
  rig = { nodes, parents: nodes.map((node) => (node.parent ? indexOf.get(node.parent) ?? -1 : -1)) };
  rigs.set(actor, rig);
  return rig;
}

/**
 * A skeleton helper bound to a model: one line per bone, from each joint to its parent joint, redrawn
 * from the pose the model is rendered with on that frame (three's `new SkeletonHelper(mesh)`).
 *
 * The lines follow clips, cross-fades, IK, spring bones, pose overrides and the model node's own
 * transform with no frame of lag: they are written after the model's pose is applied and before the
 * frame is drawn. The helper is empty until the model has loaded. A model with no skin shows its node
 * hierarchy.
 *
 * @example
 * import { createAuraApp, helpers, model, scene } from "@aura3d/engine";
 *
 * const robot = model.unverifiedUrl("https://cdn.example.com/models/robot.glb");
 * const app = createAuraApp(document.querySelector("canvas")!, {
 *   scene: scene().add(model(robot, { name: "robot" }).runtime({ id: "robot" }))
 * });
 * app.nodes.require("robot").play("Walk", { loop: true });
 * const bones = helpers.skeletonOf(app, "robot");
 * // bones.setVisible(false); bones.dispose();
 */
export function skeletonOf(app: LiveApp, target: Target, options: AuraSkeletonHelperOptions = {}): AuraLiveHelper {
  const targetId = typeof target === "string" ? target : target?.id;
  if (typeof targetId !== "string" || !targetId.trim()) throw new Error("helpers.skeletonOf target must be a model node id or handle.");
  const color = linear(options.color ?? "#0000ff");
  const parentColor = linear(options.parentColor ?? "#00ff00");
  // Alternate two joint buffers so comparing against the previous frame remains valid.
  const buffers: [number, number, number][][] = [[], []];
  let next = 0;
  let pose: { readonly actor: ActorPoseSource; readonly modelMatrix: ArrayLike<number> } | undefined;
  return mountLive(app, "helpers.skeletonOf", options, false, () => {
    if (!pose) return EMPTY;
    const { actor, modelMatrix: m } = pose;
    const rig = rigOf(actor);
    actor.pipeline.resources.scene.updateWorldTransforms();
    const joints = buffers[next]!;
    rig.nodes.forEach((node, i) => {
      const w = node.transform.worldMatrix;
      const x = w[12]!, y = w[13]!, z = w[14]!;
      const point = joints[i] ??= [0, 0, 0];
      for (let k = 0; k < 3; ++k) point[k] = m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!;
    });
    const sink: LiveSink = createGlyphSink();
    joints.length = rig.nodes.length;
    skeletonGlyph(sink, joints, rig.parents, color, parentColor);
    next = 1 - next;
    return sinkData(sink);
  }, (registry, refresh) => {
    const offPose = subscribeActorPose(registry, targetId, (actor, modelMatrix) => {
      pose = { actor, modelMatrix };
      refresh();
    });
    // A hidden or removed model publishes no pose: clear the bones instead of leaving the last ones.
    const offFrame = subscribeFrameCollected(registry, () => {
      if (!pose) return;
      const handle = app.nodes.get(targetId);
      if (handle && liveNodeSpec(handle)) return;
      pose = undefined;
      refresh();
    });
    return () => { offPose(); offFrame(); };
  }, target);
}

// ── helpers.boxOf ───────────────────────────────────────────────────────────

/**
 * Options of `helpers.boxOf`.
 *
 * @example
 * import type { AuraBoxHelperOptions } from "@aura3d/engine";
 *
 * const options: AuraBoxHelperOptions = { color: "#ff8800" };
 */
export interface AuraBoxHelperOptions extends AuraLiveHelperOptions {
  /** Exact samples the submitted vertices. Conservative transforms the local bounding envelope. */
  readonly precision?: "exact" | "conservative";
  /** Line colour. Default yellow (`#ffff00`), three's `BoxHelper`. */
  readonly color?: AuraColor;
}

function expand(box: { min: [number, number, number]; max: [number, number, number]; empty: boolean }, x: number, y: number, z: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  box.empty = false;
  if (x < box.min[0]) box.min[0] = x;
  if (y < box.min[1]) box.min[1] = y;
  if (z < box.min[2]) box.min[2] = z;
  if (x > box.max[0]) box.max[0] = x;
  if (y > box.max[1]) box.max[1] = y;
  if (z > box.max[2]) box.max[2] = z;
}

/**
 * Grow `box` by a drawable node that published no draw list (a child without a runtime id): a primitive
 * contributes its `size` box under its world position, rotation and scale, which contains every built-in
 * shape; a model contributes its reported bounds. Groups and lights contribute nothing themselves.
 */
function expandFromTransform(box: { min: [number, number, number]; max: [number, number, number]; empty: boolean }, handle: AuraRuntimeNodeHandle): void {
  if (handle.kind === "model") {
    const bounds = handle.bounds();
    expand(box, bounds.min[0], bounds.min[1], bounds.min[2]);
    expand(box, bounds.max[0], bounds.max[1], bounds.max[2]);
    return;
  }
  if (handle.kind !== "primitive") return;
  const spec = liveNodeSpec(handle) as { readonly size?: number | AuraVec3 | readonly [number, number]; readonly geometry?: { readonly positions?: unknown } } | undefined;
  if (!spec) return;
  if (spec.geometry) {
    // Custom geometry: the handle's bounds come from its vertices under the world matrix.
    const bounds = handle.bounds();
    expand(box, bounds.min[0], bounds.min[1], bounds.min[2]);
    expand(box, bounds.max[0], bounds.max[1], bounds.max[2]);
    return;
  }
  const size = spec.size;
  const half: AuraVec3 = typeof size === "number" ? [size / 2, size / 2, size / 2]
    : size && size.length === 3 ? [size[0] / 2, size[1] / 2, size[2] / 2]
      : size && size.length === 2 ? [size[0] / 2, 0, size[1] / 2] : [0.5, 0.5, 0.5];
  const position = handle.getWorldPosition(), rotation = handle.getWorldQuaternion(), scale = handle.getWorldScale();
  for (let corner = 0; corner < 8; corner += 1) {
    const p = rotateByQuat([
      (corner & 1 ? half[0] : -half[0]) * scale[0],
      (corner & 2 ? half[1] : -half[1]) * scale[1],
      (corner & 4 ? half[2] : -half[2]) * scale[2]
    ], rotation);
    expand(box, position[0] + p[0], position[1] + p[1], position[2] + p[2]);
  }
}

/**
 * The world-space bounding box of an object, redrawn every frame from what the object submitted to the
 * renderer (three's `new BoxHelper(object)`).
 *
 * The box is the union of the target and all its descendants on that frame. A node with a runtime id
 * is measured from what it drew: each drawn geometry's bounds under its world matrix. A descendant
 * without a runtime id is measured from its world transform: a primitive by its `size` box, which
 * contains every built-in shape. A target with nothing drawable (an empty group, a light) uses
 * `handle.bounds()`. A skinned model is measured in its bind pose unless the node carries the
 * `aura:evidence-deformed-bounds` runtime tag.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, {
 *   scene: scene().add(primitives.box({ name: "crate", size: [1, 2, 1] }).runtime({ id: "crate" }))
 * });
 * const outline = helpers.boxOf(app, "crate", { color: "#ff8800" });
 * app.onFrame(() => { app.nodes.require("crate").translate(0.01, 0, 0); }); // the outline follows
 */
export function boxOf(app: LiveApp, target: Target, options: AuraBoxHelperOptions = {}): AuraLiveHelper {
  const resolve = resolveTarget(app, target, "helpers.boxOf");
  const color = linear(options.color ?? "#ffff00");
  return mountLive(app, "helpers.boxOf", options, true, (itemsFor) => {
    const root = resolve();
    if (!root || !root.visible) return EMPTY;
    const box = { min: [Infinity, Infinity, Infinity] as [number, number, number], max: [-Infinity, -Infinity, -Infinity] as [number, number, number], empty: true };
    {
      // `itemsFor` is absent on the mount sample and on `update()`, which run outside a frame.
      root.traverse((handle) => {
        if (!handle.visible) return;
        const deformed = handle.kind === "model" ? handle.importedAssetEvidence()?.deformedBounds : undefined;
        if (deformed && (options.precision !== "exact" || !itemsFor?.(handle)?.length)) {
          expand(box, deformed.min[0], deformed.min[1], deformed.min[2]);
          expand(box, deformed.max[0], deformed.max[1], deformed.max[2]);
          return;
        }
        const items = itemsFor?.(handle) ?? [];
        if (options.precision !== "exact" && items.some((item) => item.instanceTransforms !== undefined)) {
          // An instanced node: its handle already unions every instance.
          const all = handle.bounds();
          expand(box, all.min[0], all.min[1], all.min[2]);
          expand(box, all.max[0], all.max[1], all.max[2]);
          return;
        }
        if (items.length === 0) {
          // A child with no runtime id publishes no draw list: measure it from its world transform.
          expandFromTransform(box, handle);
          return;
        }
        for (const item of items) {
          if (item.instanceCount === 0) continue;
          if ((options.precision === "exact" || item.skinning || item.morphWeights?.length) &&
              visitHelperVertices(item, false, (positions, _, m) => {
                for (const [x,y,z] of positions) {
                  if (!m) expand(box, x, y, z);
                  else expand(box, m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
                }
              })) continue;
          const bounds = item.geometry.bounds;
          if (!bounds) continue;
          const m = item.modelMatrix;
          for (let corner = 0; corner < 8; corner += 1) {
            const x = (corner & 1 ? bounds.max : bounds.min)[0]!;
            const y = (corner & 2 ? bounds.max : bounds.min)[1]!;
            const z = (corner & 4 ? bounds.max : bounds.min)[2]!;
            if (!m) expand(box, x, y, z);
            else expand(box, m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
          }
        }
      });
    }
    if (box.empty && options.precision === "exact" && itemsFor) return EMPTY;
    if (box.empty) {
      const bounds = root.bounds();
      expand(box, bounds.min[0], bounds.min[1], bounds.min[2]);
      expand(box, bounds.max[0], bounds.max[1], bounds.max[2]);
    }
    if (box.empty) return EMPTY;
    const sink: LiveSink = createGlyphSink();
    boxGlyph(sink, box.min, box.max, color);
    return sinkData(sink);
  }, undefined, target);
}

// ── helpers.lightOf ─────────────────────────────────────────────────────────

/**
 * Options of `helpers.lightOf`.
 *
 * @example
 * import type { AuraLightHelperOptions } from "@aura3d/engine";
 *
 * const options: AuraLightHelperOptions = { size: 0.5, color: "#ffffff" };
 */
export interface AuraLightHelperOptions extends AuraLiveHelperOptions {
  readonly wireSphere?: boolean;
  /** Display length for unlimited spot lights. The migration preset uses 1000 units. */
  readonly unlimitedLength?: number | "migration";
  /** Line colour. Default: the light's own colour, as three's light helpers do. */
  readonly color?: AuraColor;
  /**
   * Glyph size in world units: the side of a directional light's square, the radius of a point light's
   * sphere, the half-extent of a hemisphere light's octahedron. Default 1 (0.5 for a point light).
   */
  readonly size?: number;
}

function rotateByQuat(v: AuraVec3, q: readonly [number, number, number, number]): AuraVec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/** The direction a light node shines along when the renderer has not published one (the mount rule in compiler/lights.ts). */
function authoredLightDirection(spec: AuraLightNode, position: AuraVec3, handle: AuraRuntimeNodeHandle): AuraVec3 {
  const aim = spec.target ?? spec.lookAt;
  const toAim = aim && glyphNormalize([aim[0] - position[0], aim[1] - position[1], aim[2] - position[2]]);
  if (toAim) return toAim;
  if (spec.rotation || spec.quaternion) return glyphNormalize(rotateByQuat([0, 0, -1], handle.getWorldQuaternion())) ?? [0, -1, 0];
  return glyphNormalize([-position[0], -position[1], -position[2]]) ?? [0, -1, 0];
}

/**
 * A light helper bound to a light node. It reads the light's kind and draws the matching glyph from
 * the values the light is rendered with: a square and aim line (directional, three's
 * `DirectionalLightHelper`), a wire sphere (point, `PointLightHelper`), a cone (spot,
 * `SpotLightHelper`), a two-coloured octahedron (hemisphere, ambient and probe lights,
 * `HemisphereLightHelper`) or an outlined rectangle (rect and softbox, `RectAreaLightHelper`). A
 * hemisphere light's sky half points along the direction of its authored position, the direction the
 * renderer takes the sky colour from.
 *
 * The glyph follows `setPosition`, a moving parent group, `setLight({ direction, color, distance })`
 * and running `setLight` transitions, and is hidden while the light is hidden.
 *
 * @example
 * import { createAuraApp, helpers, lights, primitives, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, {
 *   scene: scene()
 *     .add(primitives.plane({ size: [10, 10] }))
 *     .add(lights.spot({ position: [0, 4, 0], target: [0, 0, 0], angle: 0.4 }).runtime({ id: "lamp" }))
 * });
 * const cone = helpers.lightOf(app, "lamp");
 * app.nodes.require("lamp").setPosition(2, 4, 0); // the cone moves and re-aims with the light
 */
export function lightOf(app: LiveApp, target: Target, options: AuraLightHelperOptions = {}): AuraLiveHelper {
  const resolve = resolveTarget(app, target, "helpers.lightOf");
  const unlimitedLength = options.unlimitedLength === "migration" ? 1000 : options.unlimitedLength ?? 10;
  if (!Number.isFinite(unlimitedLength) || unlimitedLength <= 0) throw new RangeError("helpers.lightOf unlimitedLength must be positive and finite.");
  const override = options.color === undefined ? undefined : linear(options.color);
  if (options.size !== undefined && !(Number.isFinite(options.size) && options.size > 0)) throw new RangeError("helpers.lightOf size must be a positive finite number.");
  return mountLive(app, "helpers.lightOf", options, true, () => {
    const handle = resolve();
    if (!handle) return EMPTY;
    const spec = liveNodeSpec(handle) as AuraLightNode | undefined;
    // No spec: the node is hidden (itself or through an ancestor).
    if (!spec) return EMPTY;
    if (spec.kind !== "light") throw new Error(`helpers.lightOf target '${handle.id}' is a ${String((spec as { kind?: string }).kind)} node, not a light.`);
    const state = liveLightState(handle);
    const position = state?.position ?? handle.getWorldPosition();
    const direction = state?.direction ?? authoredLightDirection(spec, position, handle);
    const shownColor: LiveLineColor = state?.color ? [state.color[0], state.color[1], state.color[2], 1] : linear(spec.color ?? "#ffffff");
    const color = override ?? shownColor;
    const sink: LiveSink = createGlyphSink();
    switch (spec.light) {
      case "directional":
      case "studio": {
        const aim = spec.target ?? spec.lookAt ?? [0, 0, 0];
        const distance = Math.hypot(aim[0] - position[0], aim[1] - position[1], aim[2] - position[2]);
        directionalLightGlyph(sink, position, direction, options.size ?? 1, distance > 1e-6 ? distance : options.size ?? 1, color);
        break;
      }
      case "point":
        (options.wireSphere ? pointWireGlyph : pointLightGlyph)(sink, position, options.size ?? 0.5, color);
        break;
      case "spot": {
        const range = state?.range ?? spec.distance ?? 0;
        spotLightGlyph(sink, position, direction, Math.min(Math.max(state?.spotAngle ?? spec.angle ?? Math.PI / 6, 0.001), Math.PI / 2 - 0.001), range > 0 ? range : unlimitedLength, color);
        break;
      }
      case "rect":
      case "softbox":
        rectLightGlyph(sink, position, direction, spec.width ?? 1, spec.height ?? 1, color, state?.basis);
        break;
      default: {
        // A hemisphere light's sky side is the direction of its authored position (the renderer's rule); an
        // ambient or probe light has no direction and is drawn sky half up. The ground colour defaults to
        // the renderer's (#352f28) for a hemisphere light and to the light's colour for the others.
        const axis = spec.light === "hemisphere" ? glyphNormalize(state?.direction ?? spec.position ?? [0, 1, 0]) ?? [0, 1, 0] : [0, 1, 0] as const;
        const ground = (spec as { readonly groundColor?: AuraColor }).groundColor ?? (spec.light === "hemisphere" ? "#352f28" : undefined);
        hemisphereLightGlyph(sink, position, axis, options.size ?? 1, color, override ?? (state?.groundColor ? [...state.groundColor, 1] : ground === undefined ? color : linear(ground)));
      }
    }
    return sinkData(sink);
  }, undefined, target);
}

// ── helpers.cameraOf ────────────────────────────────────────────────────────

/**
 * A camera pose for `helpers.cameraOf` and `helpers.cameraFrustum`. `fov` is the vertical field of view in degrees.
 *
 * @example
 * import type { AuraCameraHelperPose } from "@aura3d/engine";
 *
 * const pose: AuraCameraHelperPose = { position: [0, 2, 6], target: [0, 1, 0], fov: 45, aspect: 16 / 9, near: 0.5, far: 20 };
 */
export type AuraCameraHelperPose = CameraGlyphPose;

/**
 * A camera given by its view-projection matrix (column-major, clip z from -1 at the near plane to 1 at
 * the far plane): the form to use for an off-axis, sheared or otherwise custom projection.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 * import type { AuraCameraHelperMatrix } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
 * // `app.camera.evidence().viewProjection` is the matrix the app's camera was presented with.
 * const matrix: AuraCameraHelperMatrix = { viewProjection: app.camera!.evidence().viewProjection };
 * helpers.cameraOf(app, { camera: matrix });
 */
export type AuraCameraHelperMatrix = CameraGlyphMatrix;

/**
 * Options of `helpers.cameraOf`.
 *
 * @example
 * import type { AuraCameraHelperOptions } from "@aura3d/engine";
 *
 * const options: AuraCameraHelperOptions = {
 *   camera: { position: [0, 2, 6], target: [0, 1, 0], fov: 45, aspect: 16 / 9, near: 0.5, far: 20 },
 *   color: "#ffaa00"
 * };
 */
export interface AuraCameraHelperOptions extends AuraLiveHelperOptions {
  /** Active viewport dimensions. Explicit matrices already encode their own aspect. */
  readonly viewport?: { readonly width: number; readonly height: number } | (() => { readonly width: number; readonly height: number });
  /**
   * The camera to draw: a pose, a view-projection matrix, or a function returning either (return
   * `undefined` to draw nothing). Default: the app's presented camera (`app.camera.presented()`) with
   * the canvas aspect.
   */
  readonly camera?: AuraCameraHelperPose | AuraCameraHelperMatrix | (() => AuraCameraHelperPose | AuraCameraHelperMatrix | undefined);
  /** Frustum edge colour. Default `#ffaa00`. */
  readonly color?: AuraColor;
  /** Colour of the lines from the eye to the near plane. Default `#ff0000`. */
  readonly coneColor?: AuraColor;
  /** Colour of the up triangle. Default `#00aaff`. */
  readonly upColor?: AuraColor;
  /** Colour of the view axis. Default `#ffffff`. */
  readonly targetColor?: AuraColor;
  /** Colour of the centre crosses. Default `#333333`. */
  readonly crossColor?: AuraColor;
}

/**
 * A camera frustum helper that follows a camera (three's `new CameraHelper(camera)`): near and far
 * rectangles, side edges, the eye cone, the up triangle, the view axis and the centre crosses. An
 * orthographic pose (`orthographicSize`) draws a box. A camera given as `{ viewProjection }` is drawn
 * by unprojecting the clip cube, so an off-axis or sheared projection is shown exactly.
 *
 * With no `camera` option it draws the app's own presented camera, which is useful when the scene is
 * also shown from a second viewpoint or when the pose is frozen for inspection. Pass a function to
 * follow any other camera: a shadow frustum, a recorded path, a second app's camera.
 *
 * @example
 * import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
 * let angle = 0;
 * app.onFrame((frame) => { angle += frame.dt; });
 * const frustum = helpers.cameraOf(app, {
 *   camera: () => ({ position: [Math.cos(angle) * 3, 1, Math.sin(angle) * 3], target: [0, 0, 0], fov: 40, aspect: 16 / 9, near: 0.5, far: 4 })
 * });
 */
export function cameraOf(app: LiveApp & Pick<AuraApp, "camera" | "canvas">, options: AuraCameraHelperOptions = {}): AuraLiveHelper {
  const colors = {
    frustum: linear(options.color ?? "#ffaa00"),
    cone: linear(options.coneColor ?? "#ff0000"),
    up: linear(options.upColor ?? "#00aaff"),
    target: linear(options.targetColor ?? "#ffffff"),
    cross: linear(options.crossColor ?? "#333333")
  };
  const source = options.camera;
  const readPose = (): CameraGlyphPose | CameraGlyphMatrix | undefined => {
    if (typeof source === "function") return source();
    if (source) return source;
    const presented = app.camera?.presented();
    if (!presented) return undefined;
    const canvas = app.canvas;
    const aspect = canvas && canvas.height > 0 ? canvas.width / canvas.height : 1;
    return { ...presented, aspect };
  };
  return mountLive(app, "helpers.cameraOf", options, true, () => {
    const pose = readPose();
    if (!pose) return EMPTY;
    const sink: LiveSink = createGlyphSink();
    const view = typeof options.viewport === "function" ? options.viewport() : options.viewport;
    if (view && (!(view.width > 0 && view.height > 0) || !Number.isFinite(view.width / view.height))) return EMPTY;
    cameraGlyphOf(sink, view && !("viewProjection" in pose) ? { ...pose, aspect: view.width / view.height } : pose, colors);
    return sinkData(sink);
  });
}

// Worker helpers are part of the runtime graph. Stream segments into its line sink
// without building a temporary DebugRenderLine array for every mesh and instance.
function appendMeshNormals(sink: LiveSink, positions: AuraVec3[], normals: AuraVec3[],
  m: number[] | undefined, length: number, color: LiveLineColor): void {
  if (sink.positions.length / 2 + positions.length > 262144) throw new RangeError("Normal helper exceeds 262144 lines.");
  let normalMatrix: Matrix3["elements"] | undefined;
  if (m) {
    if (m.length !== 16 || !m.every(Number.isFinite) || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) {
      throw new RangeError("Vertex normal transform must be a finite column-major affine matrix.");
    }
    const linear = new Matrix3([m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!]);
    const determinant = linear.determinant();
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) throw new RangeError("Vertex normal transform must be invertible.");
    normalMatrix = linear.inverse().transpose().elements;
  }
  for (let i = 0; i < positions.length; i++) {
    const position = positions[i]!, normal = normals[i]!;
    if (!position.every(Number.isFinite) || !normal.every(Number.isFinite)) throw new RangeError("Vertex normal data must be finite.");
    const [x, y, z] = position;
    const [a, b, c] = normal;
    const n = normalMatrix;
    const dx = n ? n[0] * a + n[3] * b + n[6] * c : a;
    const dy = n ? n[1] * a + n[4] * b + n[7] * c : b;
    const dz = n ? n[2] * a + n[5] * b + n[8] * c : c;
    const magnitude = Math.hypot(dx, dy, dz);
    if (magnitude <= 1e-12) continue;
    const scale = length / magnitude;
    const from: AuraVec3 = m ? [
      m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
      m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
      m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    ] : position;
    sink.positions.push(from, [from[0] + dx * scale, from[1] + dy * scale, from[2] + dz * scale]);
    sink.colors.push(color, color);
  }
}

/** Draw normals for the current submitted mesh, including skinning, morph targets and instances. */
export function meshNormalsOf(app: LiveApp, target: Target, options: AuraLiveHelperOptions & {
  readonly length?: number; readonly color?: AuraColor;
} = {}): AuraLiveHelper {
  const resolve = resolveTarget(app, target, "helpers.vertexNormalsOf");
  const color = linear(options.color ?? "#ffff00");
  if (options.length !== undefined && !(Number.isFinite(options.length) && options.length > 0)) throw new RangeError("Normal length must be positive and finite.");
  return mountLive(app, "helpers.vertexNormalsOf", options, true, (itemsFor) => {
    const handle = resolve();
    if (!handle?.visible || !itemsFor) return EMPTY;
    const sink: LiveSink = createGlyphSink();
    for (const item of itemsFor(handle) ?? []) {
      visitHelperVertices(item, true, (positions, normals, transform) => {
        appendMeshNormals(sink, positions, normals, transform, options.length ?? 0.2, color);
      });
    }
    return sinkData(sink);
  }, undefined, target);
}

/** Reconstruct a transported live helper beside the renderer, using its actual pose and draw registry. */
export function mountWorkerHelper(nodes: AuraRuntimeNodeRegistry, node: AuraLineNode): AuraLiveHelper {
  const { label, target, options, data } = node.userData!.auraLiveHelper as {
    label: string; target?: string; options: AuraLiveHelperOptions; data?: LiveLineData;
  };
  if (options.id !== node.runtime?.id || !options.id) throw new Error("Invalid worker helper id.");
  if (target) {
    // Host visibility patches address the registry handle. Always keep its worker sampler subscribed.
    const active = { ...options, visible: true };
    const helper = label === "helpers.skeletonOf" ? skeletonOf({ nodes }, target, active)
      : label === "helpers.lightOf" ? lightOf({ nodes }, target, active)
      : label === "helpers.boxOf" ? boxOf({ nodes }, target, active)
      : label === "helpers.vertexNormalsOf" ? meshNormalsOf({ nodes }, target, active) : undefined;
    if (!helper) throw new Error("Unknown worker helper source.");
    if (options.visible === false) helper.handle?.setVisible(false);
    return helper;
  }
  if (!data) throw new Error("Invalid worker helper source.");
  assertFinite(data, label);
  return mountLive({ nodes }, label, options, true, () => data, () => () => {});
}
