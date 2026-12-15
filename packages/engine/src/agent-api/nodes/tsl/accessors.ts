/**
 * r187 parity (s12) — the accessor half of the `tsl` namespace added on top of the original subset: model and camera
 * matrices, view-space position and normal, screen coordinates, the second UV set, vertex colour, facing, plus the
 * matrix constructors and operations they need. Every one lowers to GLSL 300 es and to WGSL.
 */

import {
  TSL_BUILTIN_TYPES,
  TslNode,
  construct,
  constructMatrix,
  op,
  tslError,
  varyingNode,
  type TslBuiltinName,
  type TslInput
} from "./ir.js";

const builtin = (name: TslBuiltinName): TslNode => new TslNode(TSL_BUILTIN_TYPES[name], { k: "builtin", name });

const modelWorldMatrix = builtin("modelWorldMatrix");
const modelNormalMatrix = builtin("modelNormalMatrix");
const cameraViewMatrix = builtin("cameraViewMatrix");
const cameraProjectionMatrix = builtin("cameraProjectionMatrix");
const positionLocal = builtin("positionLocal");
const positionWorld = builtin("positionWorld");
const normalWorld = builtin("normalWorld");
const cameraPosition = builtin("cameraPosition");
const screenCoordinate = builtin("screenCoordinate");
const screenSize = builtin("screenSize");
const frontFacing = builtin("frontFacing");

const modelViewMatrix = op("mul", cameraViewMatrix, modelWorldMatrix);
const positionView = op("mul", cameraViewMatrix, construct("vec4", [positionWorld, 1])).xyz;
const screenUV = op("div", screenCoordinate, screenSize);

/** The names `tslAccessors` adds to `tsl` (also listed by `tsl.supportedNames`). */
export const TSL_ACCESSOR_NAMES = [
  "modelWorldMatrix", "modelNormalMatrix", "modelViewMatrix", "modelViewProjection", "modelPosition", "modelScale",
  "cameraViewMatrix", "cameraProjectionMatrix", "cameraWorldMatrix", "cameraProjectionMatrixInverse", "cameraNormalMatrix",
  "positionView", "positionViewDirection", "positionWorldDirection", "positionGeometry",
  "normalView", "normalGeometry",
  "screenCoordinate", "screenSize", "screenUV", "viewportCoordinate", "viewportSize", "viewportUV",
  "instanceIndex", "fragmentDepth", "cameraDepth", "vertexColor", "frontFacing", "faceDirection",
  "varying", "mat2", "mat3", "mat4", "transpose", "determinant", "inverse"
] as const;

export const tslAccessors = {
  /**
   * The model-to-world matrix of the object being drawn (mat4).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.modelWorldMatrix.mul(tsl.vec4(tsl.positionLocal, 1)).xyz.mul(0.5).add(0.5) });
   */
  modelWorldMatrix,
  /** Zero-based index within the draw. Interpolated as a constant across each instance. */
  instanceIndex: builtin("instanceIndex"),
  /** Window-space depth, including the frame's reversed-Z convention. Fragment only. */
  fragmentDepth: builtin("depth"),
  /** Positive view-space distance along the optical axis, independent of projection. */
  cameraDepth: positionView.z.negate(),
  /**
   * The object's normal matrix (mat3): the inverse transpose of the upper-left 3 x 3 of its world matrix.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.modelNormalMatrix.mul(tsl.normalLocal).normalize().mul(0.5).add(0.5) });
   */
  modelNormalMatrix,
  /**
   * World-to-view times model-to-world (mat4): takes a local position into the camera's space.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.modelViewMatrix.mul(tsl.vec4(tsl.positionLocal, 1)).z.negate().div(10)) });
   */
  modelViewMatrix,
  /**
   * The clip-space position of the vertex (vec4): projection times view times model times the local position.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.varying(tsl.modelViewProjection.xy.div(tsl.modelViewProjection.w)).mul(0.5).add(0.5), 0) });
   */
  modelViewProjection: op("mul", op("mul", cameraProjectionMatrix, modelViewMatrix), construct("vec4", [positionLocal, 1])),
  /**
   * The world position of the object's origin (vec3).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.positionWorld.sub(tsl.modelPosition).length().mul(tsl.vec3(1, 1, 1)) });
   */
  modelPosition: op("mul", modelWorldMatrix, construct("vec4", [0, 0, 0, 1])).xyz,
  /**
   * The object's world scale along its three local axes (vec3): the lengths of the world matrix's first three columns.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.modelScale.div(4) });
   */
  modelScale: construct("vec3", [
    op("length", op("mul", modelWorldMatrix, construct("vec4", [1, 0, 0, 0])).xyz),
    op("length", op("mul", modelWorldMatrix, construct("vec4", [0, 1, 0, 0])).xyz),
    op("length", op("mul", modelWorldMatrix, construct("vec4", [0, 0, 1, 0])).xyz)
  ]),
  /**
   * The camera's world-to-view matrix (mat4).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.cameraViewMatrix.mul(tsl.vec4(tsl.positionWorld, 1)).xyz.mul(0.25).add(0.5) });
   */
  cameraViewMatrix,
  /**
   * The camera's projection matrix (mat4). Its x and y terms are the same on both back ends; its depth terms follow the
   * frame's depth convention, so do not derive depth from it.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.cameraProjectionMatrix.mul(tsl.vec4(0, 1, 0, 0)).y.div(4)) });
   */
  cameraProjectionMatrix,
  /**
   * The camera's view-to-world matrix (mat4), the inverse of `cameraViewMatrix`.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.cameraWorldMatrix.mul(tsl.vec4(0, 0, 0, 1)).xyz.mul(0.1).add(0.5) });
   */
  cameraWorldMatrix: op("inverse", cameraViewMatrix),
  /**
   * The inverse of the camera's projection matrix (mat4).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.cameraProjectionMatrixInverse.mul(tsl.vec4(0, 1, 0, 0)).y) });
   */
  cameraProjectionMatrixInverse: op("inverse", cameraProjectionMatrix),
  /**
   * The upper-left 3 x 3 of the camera's view matrix (mat3): takes a world direction into view space.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.cameraNormalMatrix.mul(tsl.normalWorld).mul(0.5).add(0.5) });
   */
  cameraNormalMatrix: constructMatrix("mat3", [cameraViewMatrix]),
  /**
   * The position in view space (vec3): the camera is at the origin and looks down the negative z axis.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.positionView.z.negate().div(10)) });
   */
  positionView,
  /**
   * The unit direction from the surface point toward the camera, in view space (vec3).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.positionViewDirection.dot(tsl.normalView).saturate()) });
   */
  positionViewDirection: op("normalize", op("negate", positionView)),
  /**
   * The unit direction from the camera toward the surface point, in world space (vec3).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.positionWorldDirection.mul(0.5).add(0.5) });
   */
  positionWorldDirection: op("normalize", op("sub", positionWorld, cameraPosition)),
  /**
   * The position as stored in the geometry (vec3), before any `positionNode` displacement. In the vertex stage it is
   * the same value as `positionLocal`.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.varying(tsl.positionGeometry).mul(0.5).add(0.5) });
   */
  positionGeometry: positionLocal,
  /**
   * The unit surface normal in view space (vec3).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.normalView.mul(0.5).add(0.5) });
   */
  normalView: op("normalize", op("mul", constructMatrix("mat3", [cameraViewMatrix]), normalWorld)),
  /**
   * The normal as stored in the geometry (vec3), the same value as `normalLocal`.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.normalGeometry.mul(0.5).add(0.5) });
   */
  normalGeometry: builtin("normalLocal"),
  /**
   * The fragment's position in pixels from the top-left corner of the frame (vec2), at the pixel centre; y grows
   * downward on both back ends. Fragment stage only.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.mod(tsl.floor(tsl.screenCoordinate.x.div(8)).add(tsl.floor(tsl.screenCoordinate.y.div(8))), 2)) });
   */
  screenCoordinate,
  /**
   * The size of the frame in pixels (vec2).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.screenSize.x.div(tsl.screenSize.y).mul(0.5)) });
   */
  screenSize,
  /**
   * The fragment's position across the frame in 0..1 (vec2): (0, 0) is the top-left corner. Fragment stage only.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.screenUV, 0) });
   */
  screenUV,
  /**
   * The same value as `screenCoordinate`: a node material is given the frame, not a sub-rectangle of it, so inside a
   * viewport smaller than the frame this is still measured from the frame's corner.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.fract(tsl.viewportCoordinate.div(16)), 0) });
   */
  viewportCoordinate: screenCoordinate,
  /**
   * The same value as `screenSize` (see `viewportCoordinate`).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.viewportSize.y.div(tsl.viewportSize.x).mul(0.5)) });
   */
  viewportSize: screenSize,
  /**
   * The same value as `screenUV` (see `viewportCoordinate`).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.viewportUV, 0) });
   */
  viewportUV: screenUV,
  /**
   * The geometry's vertex colour (vec4: red, green, blue, alpha), interpolated across the triangle. The geometry must
   * carry colours (`geometry.dynamic({ colors })`); one without them fails the draw with a named error.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vertexColor().rgb });
   */
  vertexColor: (): TslNode => builtin("vertexColor"),
  /**
   * True for a fragment of a front-facing triangle (bool). Fragment stage only; use `side: "double"` to see both.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ side: "double", colorNode: tsl.select(tsl.frontFacing, tsl.vec3(0, 1, 0), tsl.vec3(1, 0, 0)) });
   */
  frontFacing,
  /**
   * +1 for a front-facing fragment and -1 for a back-facing one (float): multiply a normal by it to light both sides.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ side: "double", colorNode: tsl.normalWorld.mul(tsl.faceDirection).mul(0.5).add(0.5) });
   */
  faceDirection: op("select", frontFacing, 1, -1),
  /**
   * Evaluates a float or vector node once per vertex and interpolates the result across the triangle, in place of
   * evaluating it for every fragment.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.varying(tsl.sin(tsl.positionLocal.x.mul(4))).mul(0.5).add(0.5).mul(tsl.vec3(1, 1, 1)) });
   */
  varying: varyingNode,
  /**
   * A 2 x 2 matrix from one number (on the diagonal), a larger matrix (its upper-left part), two vec2 columns, or four
   * numbers in column-major order.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.mat2(0, 1, -1, 0).mul(tsl.uv().sub(0.5)).add(0.5), 0) });
   */
  mat2: (...args: TslInput[]): TslNode => constructMatrix("mat2", args),
  /**
   * A 3 x 3 matrix from one number, a mat4 (its upper-left part), three vec3 columns, or nine numbers in column-major order.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.mat3(tsl.modelWorldMatrix).mul(tsl.normalLocal).normalize().mul(0.5).add(0.5) });
   */
  mat3: (...args: TslInput[]): TslNode => constructMatrix("mat3", args),
  /**
   * A 4 x 4 matrix from one number, four vec4 columns, or sixteen numbers in column-major order.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.mat4(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.2, 0, 0, 1).mul(tsl.vec4(tsl.uv(), 0, 1)).xyz });
   */
  mat4: (...args: TslInput[]): TslNode => constructMatrix("mat4", args),
  /**
   * The transpose of a matrix.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.transpose(tsl.mat3(tsl.cameraViewMatrix)).mul(tsl.vec3(0, 0, 1)).mul(0.5).add(0.5) });
   */
  transpose: (matrix: TslInput): TslNode => op("transpose", matrix),
  /**
   * The determinant of a matrix (float).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.determinant(tsl.mat3(tsl.modelWorldMatrix)).abs().saturate()) });
   */
  determinant: (matrix: TslInput): TslNode => op("determinant", matrix),
  /**
   * The inverse of a matrix; the result is undefined for a matrix whose determinant is zero.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.inverse(tsl.modelWorldMatrix).mul(tsl.vec4(tsl.positionWorld, 1)).xyz.mul(0.5).add(0.5) });
   */
  inverse: (matrix: TslInput): TslNode => op("inverse", matrix)
};

/** `uv(index)`: UV set 0, 1, or the geometry’s vec2 custom attribute uv2 at location 14. */
export function tslUv(index = 0): TslNode {
  if (index === 0) return builtin("uv");
  if (index === 1) return builtin("uv1");
  if (index === 2) return builtin("uv2");
  return tslError("tsl-unsupported-node", `tsl.uv(${index}): expected UV set 0, 1 or 2`);
}
