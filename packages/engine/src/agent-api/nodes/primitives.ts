// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraBuiltinPrimitive, AuraPrimitiveOptions, AuraPrimitiveNode, AuraPrimitiveParams } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { ignoredOptionsNote, materialIgnoredOptions } from "./optionDiagnostics.js";
import { assertValidPivot } from "../pivotGuard.js";

/** Require every builtin generator to declare the parameters it consumes. */
const PRIMITIVE_PARAM_KEYS: Readonly<Record<AuraBuiltinPrimitive, readonly (keyof AuraPrimitiveParams)[]>> = {
  cone: ["radius", "radiusBottom", "height", "radialSegments", "heightSegments", "openEnded", "thetaStart", "thetaLength"],
  circle: ["radius", "radialSegments", "thetaSegments", "thetaStart", "thetaLength"],
  ring: ["radius", "innerRadius", "outerRadius", "radialSegments", "thetaSegments", "phiSegments", "thetaStart", "thetaLength"],
  tube: ["path", "tubularSegments", "radialSegments", "radius", "closed"],
  extrude: ["shape", "curveSegments", "extrusionMode", "steps", "depth", "bevelEnabled", "bevelThickness", "bevelSize",
    "bevelOffset", "bevelSegments", "path", "extrudePath", "uvGenerator"],
  shape: ["shape", "curveSegments"],
  torusKnot: ["tubularSegments", "radialSegments", "radius", "tubeRadius", "tube", "p", "q"],
  polyhedron: ["variant", "radius", "detail"],
  roundedBox: ["widthSegments", "radialSegments", "radius", "uvLayout"],
  lathe: ["points", "phiStart", "phiLength", "radialSegments", "segments"],
  box: ["widthSegments", "heightSegments", "depthSegments", "materialGroups"],
  sphere: ["widthSegments", "heightSegments", "phiStart", "phiLength", "thetaStart", "thetaLength"],
  plane: ["widthSegments", "heightSegments", "orientation"],
  cylinder: ["radialSegments", "heightSegments", "radiusTop", "radiusBottom", "openEnded", "thetaStart", "thetaLength", "materialGroups"],
  capsule: ["radialSegments", "capSegments", "heightSegments", "bodyHeight", "radius"],
  torus: ["radialSegments", "tubularSegments", "tube", "radius", "arc", "thetaStart", "thetaLength"]
};

const SIZE_HINT: Readonly<Record<string, string>> = {
  lathe: "params.points",
  box: "size: [width, height, depth]",
  sphere: "size: diameter (radius * 2)",
  plane: "size: [width, 1, depth]",
  cylinder: "size: [diameter, height, diameter]",
  capsule: "size: [diameter, total height, diameter]",
  torus: "size: overall scale"
};

export function assertUnitPrimitiveParams(primitiveName: AuraPrimitiveNode["primitive"], params: unknown): void {
  if (primitiveName === "custom" || params === undefined || params === null) return;
  const allowed: readonly string[] = PRIMITIVE_PARAM_KEYS[primitiveName];
  if (typeof params !== "object" || Array.isArray(params)) {
    throw new AuraRuntimeError("invalid-primitive-params", `primitives.${primitiveName}: params must be an object`);
  }
  const unused = Object.keys(params).filter((key) => !allowed.includes(key));
  if (unused.length === 0) return;
  throw new AuraRuntimeError(
    "invalid-primitive-params",
    `primitives.${primitiveName}: params ${unused.map((key) => `"${key}"`).join(", ")} ${unused.length === 1 ? "has" : "have"} no effect on this kind` +
      (SIZE_HINT[primitiveName] ? ` (its shape comes from \`${SIZE_HINT[primitiveName]}\`)` : "") +
      `. Supported params: ${allowed.join(", ")}`
  );
}

/**
 * Every top-level option `primitive()` reads (`AuraPrimitiveOptions`). Anything else
 * (for example `segments`, `radius`, `color`, or the `instances.*`-only `transforms`)
 * used to be dropped silently; it is now reported as OPTION_IGNORED.
 */
export const PRIMITIVE_OPTION_KEYS: readonly string[] = [
  "name", "position", "pivot", "rotation", "scale", "lookAt", "rotationOrder", "quaternion",
  "renderOrder", "frustumCulled", "layers", "userData",
  "material", "size", "castShadow", "receiveShadow", "physics",
  "instances", "instanceColors", "geometry", "text3D", "lod", "params"
];

/** `instances.<kind>` reads the primitive options plus its `transforms` / `colors` pair (anim-phys-07). */
export const INSTANCED_PRIMITIVE_OPTION_KEYS: readonly string[] = [...PRIMITIVE_OPTION_KEYS, "transforms", "colors"];

/** Builder label and readable keys for the OPTION_IGNORED note; `instances.*` passes its own. */
export interface PrimitiveOptionGuard {
  readonly builder: string;
  readonly validKeys: readonly string[];
  /** The options as the caller wrote them, before the builder mapped any key. */
  readonly options: unknown;
}

function canonicalExtrusionParams(params: AuraPrimitiveParams | undefined): AuraPrimitiveParams | undefined {
  if (params?.path == null) return params;
  if (params.extrudePath != null) {
    throw new AuraRuntimeError("invalid-primitive-params", "primitives.extrude: pass either params.path or params.extrudePath.");
  }
  const { path, ...rest } = params;
  return { ...rest, extrudePath: path };
}

export function primitive(primitiveName: AuraPrimitiveNode["primitive"], options: AuraPrimitiveOptions = {}, guard?: PrimitiveOptionGuard): AuraNodeBuilder<AuraPrimitiveNode> {
  assertValidPivot(options.pivot);
  const pivot = options.pivot === undefined ? undefined : [...options.pivot] as [number, number, number];
  const builderIgnored = guard
    ? ignoredOptionsNote(guard.builder, guard.options, guard.validKeys)
    : ignoredOptionsNote(`primitives.${primitiveName}`, options, PRIMITIVE_OPTION_KEYS);
  // S5-WP19-04: material fields the material builder recorded as never rendered.
  const materialIgnored = materialIgnoredOptions(options.material);
  const ignored = materialIgnored.length === 0 ? builderIgnored
    : { ignoredOptions: [...(builderIgnored.ignoredOptions ?? []), ...materialIgnored] };
  assertUnitPrimitiveParams(primitiveName, options.params);
  return new AuraNodeBuilder({
    kind: "primitive",
    primitive: primitiveName,
    name: options.name,
    position: options.position,
    ...(pivot === undefined ? {} : { pivot }),
    rotation: options.rotation,
    scale: options.scale,
    lookAt: options.lookAt,
    // Transform extras: the compiler reads these off the node (renderInput.ts, sceneGraph.ts)
    // but the builder used to drop them. Spread only when set so node JSON is unchanged otherwise.
    ...(options.rotationOrder !== undefined ? { rotationOrder: options.rotationOrder } : {}),
    ...(options.quaternion !== undefined ? { quaternion: options.quaternion } : {}),
    ...(options.renderOrder !== undefined ? { renderOrder: options.renderOrder } : {}),
    ...(options.frustumCulled !== undefined ? { frustumCulled: options.frustumCulled } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {}),
    ...(options.userData !== undefined ? { userData: options.userData } : {}),
    ...ignored,
    material: options.material,
    size: options.size,
    castShadow: options.castShadow ?? (
      primitiveName !== "plane" &&
      (primitiveName as string) !== "points" &&
      options.geometry?.topology !== "points" &&
      options.material?.emissive === undefined
    ),
    receiveShadow: options.receiveShadow ?? true,
    physics: options.physics,
    instances: options.instances,
    instanceColors: options.instanceColors,
    geometry: options.geometry,
    // threejs-parity SG-03 (L2): per-kind generator params (radius, segments,
    // theta/phi ranges, path/points/shape, bevel, p/q, detail, variant...).
    params: primitiveName === "extrude" ? canonicalExtrusionParams(options.params) : options.params,
    text3D: options.text3D,
    lod: options.lod
  });
}

/**
 * Expand a two-number plane size along its authored axes, leaving the normal scale at one.
 */
export type AuraPlaneOptions = Omit<AuraPrimitiveOptions, "size"> & { readonly size?: AuraPrimitiveOptions["size"] | readonly [number, number] };

function planeOptions(options: AuraPlaneOptions | undefined): AuraPrimitiveOptions | undefined {
  const size = options?.size;
  if (options === undefined || !Array.isArray(size) || size.length !== 2) return options as AuraPrimitiveOptions | undefined;
  if (options.params?.orientation === "xy") return { ...options, size: [size[0] as number, size[1] as number, 1] };
  return { ...options, size: [size[0] as number, 1, size[1] as number] };
}

export const primitives = {
  /**
   * A unit cube centred on its origin. `size` sets width, height and depth in world units (one number makes a cube).
   * Returns a node builder: chain `.position()`, `.rotate()` or `.material()` and pass it to `scene().add()`.
   * Set widthSegments, heightSegments and depthSegments to subdivide each face. With
   * `params.materialGroups`, slots 0 through 5 correspond to +X, −X, +Y, −Y, +Z, −Z.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const crate = primitives.box({
   *   name: "crate",
   *   size: [2, 1, 1],
   *   position: [0, 0.5, 0],
   *   material: material.pbr({ color: "#b08050", roughness: 0.8 })
   * });
   * const world = scene().add(crate);
   * ```
   */
  box: (options?: AuraPrimitiveOptions) => primitive("box", options),
  /**
   * A sphere of diameter 1 centred on its origin, so `size` reads as the diameter (a three-number `size` makes an
   * ellipsoid). Default tessellation is 64 by 32 segments; lower it with `params.widthSegments` and
   * `params.heightSegments` when you draw many. Use phiStart/phiLength for longitude and thetaStart/thetaLength for polar angles.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const ball = primitives.sphere({ name: "ball", size: 0.5, position: [0, 0.25, 0] });
   * const lowPoly = primitives.sphere({ size: 2, params: { widthSegments: 12, heightSegments: 8 } })
   *   .position(3, 1, 0)
   *   .material(material.pbr({ color: "#4f8cff" }));
   * const world = scene().addMany([ball, lowPoly]);
   * ```
   */
  sphere: (options?: AuraPrimitiveOptions) => primitive("sphere", options),
  /**
   * A flat 1 by 1 quad lying on the ground (the XZ plane) with its face pointing up (+Y). `size` is
   * `[width, depth]` or `[width, 1, depth]`. It receives shadows but does not cast them unless you pass
   * `castShadow: true`. Set `params.orientation: "xy"` for a +Z wall with size [width, height].
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const ground = primitives.plane({ name: "ground", size: [40, 40], material: material.pbr({ color: "#3a4a3a" }) });
   * const wall = primitives.plane({ name: "wall", size: [40, 6] }).rotate(Math.PI / 2, 0, 0).position(0, 3, -20);
   * const world = scene().addMany([ground, wall]);
   * ```
   */
  plane: (options?: AuraPlaneOptions) => primitive("plane", planeOptions(options)),
  /**
   * A cylinder along the Y axis, diameter 1 and height 1, centred on its origin. `size` is
   * `[diameter, height, diameter]` (or the short form `[diameter, height]`). `params.radiusTop` and
   * `params.radiusBottom` (default 0.5 each, in unit-shape terms) taper it; `params.openEnded` removes the caps.
   * With thetaStart or thetaLength, angles run from +Z toward +X. Sweeps and `materialGroups: true`
   * provide side, top and bottom slots 0, 1 and 2.
   *
   * @example
   * ```ts
   * import { primitives, scene } from "@aura3d/engine";
   *
   * const pillar = primitives.cylinder({ name: "pillar", size: [0.6, 4, 0.6], position: [0, 2, 0] });
   * // Half as wide at the top as at the bottom.
   * const funnel = primitives.cylinder({ size: [2, 1, 2], params: { radiusTop: 0.25, openEnded: true } });
   * const world = scene().addMany([pillar, funnel]);
   * ```
   */
  cylinder: (options?: AuraPrimitiveOptions) => primitive("cylinder", options),
  /**
   * A cylinder with a rounded cap on each end, along the Y axis. `size` is `[diameter, total height, diameter]`
   * (or `[diameter, height]`). The mesh is built for that size, so the caps stay round however tall it is. The
   * height is raised to at least the diameter, where the capsule becomes a sphere.
   * Explicit radius and bodyHeight override folded dimensions. heightSegments divides the straight body.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * // 0.6 across and 1.8 tall, standing on the ground.
   * const body = primitives.capsule({
   *   name: "player",
   *   size: [0.6, 1.8, 0.6],
   *   position: [0, 0.9, 0],
   *   material: material.pbr({ color: "#e0a030" })
   * });
   * const world = scene().add(body);
   * ```
   */
  capsule: (options?: AuraPrimitiveOptions) => primitive("capsule", options),
  /**
   * A thin ring (doughnut) that stands in the XY plane, its hole facing +Z. At `size: 1` it is 0.95 across with a
   * tube 0.09 thick. `params.tube` is the tube radius in unit-shape terms (default 0.045, ring radius 0.43).
   * The major radius is `params.radius`. radialSegments divides the main arc and tubularSegments
   * divides the tube sweep (thetaStart and thetaLength), all angles in radians.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * // A hoop lying flat on the ground, 3 units across, with a thicker tube.
   * const hoop = primitives.torus({ name: "hoop", size: 3, params: { tube: 0.08 } })
   *   .rotate(Math.PI / 2, 0, 0)
   *   .material(material.pbr({ color: "#ffd24a", metalness: 1, roughness: 0.3 }));
   * const world = scene().add(hoop);
   * ```
   */
  torus: (options?: AuraPrimitiveOptions) => primitive("torus", options),
  // ── threejs-parity L2-01/02 (SG-03): the ten widened kinds. Params map onto
  // three's constructor args — `primitives.cone({ params: { radius, height,
  // radialSegments, heightSegments, openEnded, thetaStart, thetaLength } })`.
  /**
   * A cone with its apex on +Y. It is unit-sized like the cylinder and the sphere: base diameter 1 and height 1, so
   * `size` reads as width, height and depth. `params.radius` sets the base radius of the mesh itself (default 0.5).
   * The default was 1 before, which drew every cone twice as wide as its `size`; `params: { radius: 1 }` restores that.
   *
   * @example
   * ```ts
   * import { primitives } from "@aura3d/engine";
   *
   * // 2 wide, 3 tall, 2 deep: the same box a cylinder of this size fills.
   * const roof = primitives.cone({ name: "roof", size: [2, 3, 2] });
   * // The former double-width cone (base 4 across for the same size).
   * const wideRoof = primitives.cone({ name: "wide roof", size: [2, 3, 2], params: { radius: 1 } });
   * ```
   */
  cone: (options?: AuraPrimitiveOptions) => primitive("cone", options),
  /**
   * A flat disc in the XY plane facing +Z. `params.radius` is the disc radius (default 1, so 2 across at `size: 1`).
   * `params.thetaStart` and `params.thetaLength` (radians) cut a pie slice; `params.thetaSegments` sets the number
   * of edge segments (default 32, minimum 3).
   *
   * @example
   * ```ts
   * import { primitives, scene } from "@aura3d/engine";
   *
   * // A landing pad 4 units across, laid flat just above the ground.
   * const pad = primitives.circle({ name: "pad", params: { radius: 2 } })
   *   .rotate(-Math.PI / 2, 0, 0)
   *   .position(0, 0.01, 0);
   * // A half disc.
   * const fan = primitives.circle({ params: { radius: 1, thetaLength: Math.PI } });
   * const world = scene().addMany([pad, fan]);
   * ```
   */
  circle: (options?: AuraPrimitiveOptions) => primitive("circle", options),
  /**
   * A flat ring (a disc with a hole) in the XY plane facing +Z. `params.innerRadius` defaults to 0.5 and
   * `params.outerRadius` to 1. `params.thetaStart` and `params.thetaLength` (radians) make an arc;
   * `params.thetaSegments` (default 32) and `params.phiSegments` (default 1) set the tessellation.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * // A target marker on the ground: 0.8 inner radius, 1 outer radius.
   * const marker = primitives.ring({ name: "marker", params: { innerRadius: 0.8, outerRadius: 1 } })
   *   .rotate(-Math.PI / 2, 0, 0)
   *   .position(0, 0.02, 0)
   *   .material(material.pbr({ color: "#ff5533", emissive: "#ff5533" }));
   * const world = scene().add(marker);
   * ```
   */
  ring: (options?: AuraPrimitiveOptions) => primitive("ring", options),
  /**
   * A round pipe swept along a path. `params.path` is required: a list of at least two `[x, y, z]` points, joined
   * by a smooth spline, or a curve object. Building the mesh throws without it. `params.radius` is the pipe
   * radius (default 1), `params.tubularSegments` (default 64) and `params.radialSegments` (default 8) set the
   * tessellation, and `params.closed` joins the end to the start.
   *
   * @example
   * ```ts
   * import { primitives, scene } from "@aura3d/engine";
   *
   * const pipe = primitives.tube({
   *   name: "pipe",
   *   params: { path: [[0, 0, 0], [1, 1, 0], [2, 0, 0], [3, 1, 0]], radius: 0.1, radialSegments: 12 }
   * });
   * const world = scene().add(pipe);
   * ```
   */
  tube: (options?: AuraPrimitiveOptions) => primitive("tube", options),
  /**
   * A surface of revolution: the profile in `params.points` is spun around the Y axis. Each point is
   * `[radius, height]` or `[radius, height, 0]` and at least two are required, otherwise building the mesh throws.
   * `params.radialSegments` sets the number of steps around (default 12); `params.phiStart` and `params.phiLength`
   * (radians) make a partial turn.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * // A vase: narrow foot, wide belly, narrow neck. 1 unit tall, 1 unit across at the belly.
   * const vase = primitives.lathe({
   *   name: "vase",
   *   params: { points: [[0.2, 0, 0], [0.5, 0.5, 0], [0.3, 1, 0]], radialSegments: 32 },
   *   material: material.pbr({ color: "#c96f4a", roughness: 0.6 })
   * });
   * const world = scene().add(vase);
   * ```
   */
  lathe: (options?: AuraPrimitiveOptions) => primitive("lathe", options),
  /**
   * A flat outline pushed out along +Z into a solid. `params.shape` is required (a list of `[x, y]` points or a
   * shape object) and `params.depth` is the thickness (default 1). Edges are bevelled by default, which grows the
   * outline by 0.1 and the depth by 0.2 on each side; pass `bevelEnabled: false` for exact dimensions.
   * Pass several shapes in `params.shape` for separate cap/wall pairs. `params.uvGenerator` maps each vertex.
   * Use `params.path` or `params.extrudePath` to sweep a profile along a curve, and `params.curveSegments` to sample a curved outline.
   *
   * @example
   * ```ts
   * import { primitives, scene } from "@aura3d/engine";
   *
   * // A 2 by 1 plate, exactly 0.5 thick, with square edges.
   * const plate = primitives.extrude({
   *   name: "plate",
   *   params: { shape: [[0, 0], [2, 0], [2, 1], [0, 1]], depth: 0.5, bevelEnabled: false }
   * });
   * const world = scene().add(plate);
   * ```
   */
  extrude: (options?: AuraPrimitiveOptions) => primitive("extrude", options),
  /**
   * Supply an array of shapes for one material slot per shape. `params.curveSegments` controls path sampling.
   * A flat filled polygon in the XY plane facing +Z, triangulated from the outline in `params.shape` (a list of
   * `[x, y]` points, or a shape object that can carry holes). The outline is required and may hold at most 8192
   * points. Vertex positions are the outline coordinates, so the polygon is not centred for you.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * // An arrow-head sign, 2 wide and 1 tall, standing upright.
   * const sign = primitives.shape({
   *   name: "sign",
   *   params: { shape: [[0, 0], [2, 0.5], [0, 1], [0.5, 0.5]] },
   *   material: material.pbr({ color: "#22c55e" })
   * });
   * const world = scene().add(sign);
   * ```
   */
  shape: (options?: AuraPrimitiveOptions) => primitive("shape", options),
  /**
   * A tube wound into a knot. `params.radius` is the knot radius (default 1), `params.tubeRadius` the tube radius
   * (default 0.4), and `params.p` and `params.q` the winding counts (default 2 and 3). With the defaults the mesh
   * is about 3.6 units across at `size: 1`. `params.tubularSegments` defaults to 64 and `params.radialSegments` to 8.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const knot = primitives.torusKnot({
   *   name: "knot",
   *   size: 0.5,
   *   position: [0, 1.5, 0],
   *   params: { tubeRadius: 0.25, tubularSegments: 128, radialSegments: 16 },
   *   material: material.pbr({ color: "#8b5cf6", metalness: 0.9, roughness: 0.25 })
   * });
   * const world = scene().add(knot);
   * ```
   */
  torusKnot: (options?: AuraPrimitiveOptions) => primitive("torusKnot", options),
  /**
   * A regular solid: `params.variant` is `"tetrahedron"`, `"octahedron"`, `"icosahedron"` (the default) or
   * `"dodecahedron"`. Its corners lie on a sphere of `params.radius` (default 1). `params.detail` subdivides each
   * face and pushes the new points onto that sphere: 0 keeps flat faces, higher values approach a smooth ball.
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const gem = primitives.polyhedron({
   *   name: "gem",
   *   params: { variant: "octahedron", radius: 0.5 },
   *   position: [0, 1, 0],
   *   material: material.pbr({ color: "#34d399", roughness: 0.1 })
   * });
   * const boulder = primitives.polyhedron({ name: "boulder", params: { variant: "icosahedron", detail: 2 } });
   * const world = scene().addMany([gem, boulder]);
   * ```
   */
  polyhedron: (options?: AuraPrimitiveOptions) => primitive("polyhedron", options),
  /**
   * A unit cube with rounded edges and corners, sized by `size` like `primitives.box`. `params.radius` is the
   * corner radius in unit-cube terms (default 0.1, at most 0.5), so a non-uniform `size` stretches the corners
   * with the box. `params.widthSegments` sets the segments per corner (default 2).
   *
   * @example
   * ```ts
   * import { material, primitives, scene } from "@aura3d/engine";
   *
   * const button = primitives.roundedBox({
   *   name: "button",
   *   size: [1, 1, 1],
   *   params: { radius: 0.2, widthSegments: 4 },
   *   material: material.pbr({ color: "#ef4444", roughness: 0.4 })
   * });
   * const world = scene().add(button);
   * ```
   */
  roundedBox: (options?: AuraPrimitiveOptions) => primitive("roundedBox", options)
} as const;
