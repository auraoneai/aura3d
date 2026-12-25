/**
 * Renderer-owned object motion (C-14 / WP-06): per-view velocity and reactive
 * surfaces rendered from the prepared temporal draw list, so temporal
 * reconstruction and motion blur no longer require caller-supplied inputs.
 *
 *   velocity (rgba32f): rg = (ndcCurrent - ndcPrevious) * 0.5 in unjittered
 *     clip space (Y inverted on WebGPU), a = previous signed linear view
 *     depth of the same surface point, 3e38 where no previous surface exists.
 *   reactive (rgba8): r = 1 where history must not be trusted (transparent
 *     or particle coverage, deformation without previous-pose correspondence).
 *
 * The previous pose is exact for rigid, instanced (per-instance previous
 * matrices), skinned (previous joint palette), morphed (previous weights) and
 * batched content (each logical member draws with its own previous model,
 * keyed by its lifetime identity). Previous depth uses the committed
 * previous projection: view = inverse(previousProjection) * previousClip, so
 * it is independent of the standard, reversed or logarithmic raster depth
 * convention. Background pixels carry camera-only reprojection of the view
 * ray (rotation and, for orthographic cameras, translation).
 *
 * Line and point draws have no surface to reproject, so like transparent and
 * particle coverage they write no velocity and mark reactive instead, points at
 * their material `u_pointSize` on both backends (WebGL2 `gl_PointSize`; WebGPU
 * through screen-sized quads, `objectMotionPointQuads`).
 */
import { invertMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";
import { ALPHA_HASH_GLSL } from "../program/alphaHash";
import { batchMembersFor } from "../batching/BatchMembers";
import { ForwardPass, renderItemHasNegativeHandedness, renderStateForDepthConvention, resolveDrawRange, type RenderItem } from "../ForwardPass";
import { Geometry } from "../Geometry";
import { IndexBuffer } from "../IndexBuffer";
import { objectMotionRigidStages, objectMotionStages } from "../webgpu/ObjectMotion";
import { directRigidDrawsAvailable, directRigidGeometry, encodeRigidDraws, RIGID_DRAW_FLOATS, RIGID_DRAW_LAYOUT, type DirectRigidDraw } from "../webgpu/RigidDraws";
import { DEFAULT_RENDER_STATE, Material } from "../Material";
import { MaterialInstance } from "../MaterialInstance";
import { withStandardDeviceDepth } from "./FrameDepthConvention";
import { motionCoverage, motionCoverageBindings, motionCoverageCode, type MotionCoverage } from "./MotionCoverage";
import { RenderDeviceError, type InstanceVertexAttribute, type RenderBuffer, type RenderCommandState, type RenderDevice, type RenderTarget, type UniformValue } from "../RenderDevice";
import type { ShaderLibrary, ShaderSourcePair } from "../ShaderLibraryCore";
import { Sampler } from "../Sampler";
import { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import { RenderPipeline } from "../RenderPipeline";
import { ShaderModule } from "../ShaderModule";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import { VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES, sharedVelocityMotionInputs, type VelocityMotionInputs } from "../forward/Velocity";
import type { TemporalCameraMatrices } from "../contracts/velocity";

/** Program variants of the motion pass beyond its deformed / instanced / point inputs. */
export interface ObjectMotionFeatures {
  /** Skin current and previous poses in the vertex stage from `u_a3dMotionPalette` (four or eight influences). */
  readonly skin?: 4 | 8;
  /** Instances that did not move: the current matrices also serve as the previous ones, so no history streams bind. */
  readonly staticInstances?: boolean;
  /** Reactive coverage drawn without a depth attachment, tested against the velocity pass's stored depth. */
  readonly overlay?: boolean;
  /** Fullscreen background that also reprojects every opaque surface which did not move, from the drawn scene's depth. */
  readonly sceneDepth?: boolean;
}

/** Sentinel for "no previous surface", shared with linear depth and TAA. */
export const OBJECT_MOTION_NO_PREVIOUS_DEPTH = 3e38;

const PASS_VELOCITY = 0;
const PASS_REACTIVE = 1;
const PASS_BACKGROUND = 2;

const SHADER_NAME = "renderer-object-motion";
const MARKER = "AURA_RENDERER_OBJECT_MOTION";

const UNIFORMS = [
  { name: "u_a3dMotionHash", kind: "float" },
  { name: "u_a3dMotionCutoff", kind: "float" },
  { name: "u_a3dMotionAlpha", kind: "float" },
  { name: "u_a3dMotionModel", kind: "mat4" },
  { name: "u_a3dMotionPass", kind: "float" },
  { name: "u_a3dMotionDeformed", kind: "float" },
  { name: "u_a3dMotionReactive", kind: "float" },
  { name: "u_a3dMotionExactDepth", kind: "float" },
  { name: "u_a3dMotionRaster", kind: "mat4" },
  { name: "u_a3dMotionCurrent", kind: "mat4" },
  { name: "u_a3dMotionPrevious", kind: "mat4" },
  { name: "u_a3dMotionPreviousView", kind: "mat4" },
  { name: "u_a3dMotionGeometry", kind: "mat4" },
  { name: "u_a3dMotionInverseCurrent", kind: "mat4" },
  { name: "u_a3dMotionPreviousCamera", kind: "mat4" },
  { name: "u_a3dMotionViewport", kind: "vec2" },
  { name: "u_a3dMotionJitter", kind: "vec2" },
  { name: "u_a3dMotionPointSize", kind: "float" },
  { name: "u_a3dMotionPointMaxScreen", kind: "float" }
] as const;
const SKIN_UNIFORMS = [{ name: "u_a3dMotionPalette", kind: "texture2d" }, { name: "u_a3dMotionJoints", kind: "float" }] as const;
const SCENE_DEPTH_UNIFORMS = [{ name: "u_a3dMotionDepth", kind: "depth2d" }, { name: "u_a3dMotionDepthClip", kind: "vec2" },
  { name: "u_a3dMotionClipToPrevious", kind: "mat4" }, { name: "u_a3dMotionClipToPreviousView", kind: "mat4" }] as const;
const OVERLAY_UNIFORMS = [{ name: "u_a3dMotionDepth", kind: "depth2d" }, { name: "u_a3dMotionDepthSign", kind: "float" }] as const;

function motionUniforms(features: ObjectMotionFeatures, coverage?: MotionCoverage) {
  return [...UNIFORMS, ...(features.skin ? SKIN_UNIFORMS : []), ...(features.overlay ? OVERLAY_UNIFORMS : []), ...(features.sceneDepth ? SCENE_DEPTH_UNIFORMS : []), ...motionCoverageBindings(coverage)];
}

/**
 * GLSL + WGSL motion program for one variant. `point` is the WebGPU reactive-coverage variant for point draws (see
 * `objectMotionStages`); the GLSL program sizes points with `gl_PointSize` from the same uniforms.
 */
export function objectMotionShader(name: string, deformed: boolean, instanced: boolean, coverage?: MotionCoverage, point = false, features: ObjectMotionFeatures = {}): ShaderSourcePair {
  const code = motionCoverageCode(coverage, false, instanced);
  const skin = features.skin;
  return {
    name,
    marker: MARKER,
    portableBindings: motionUniforms(features, coverage),
    webgpu: objectMotionStages(deformed, instanced, coverage, point, features),
    vertex: `#version 300 es
// ${MARKER}
precision highp float;
${code.inputs}${code.outputs}in vec3 a_position;
${skin ? `in vec4 a_joints;
in vec4 a_weights;
${skin === 8 ? "in vec4 a_joints1;\nin vec4 a_weights1;\n" : ""}uniform highp sampler2D u_a3dMotionPalette;
uniform float u_a3dMotionJoints;
mat4 motionSkin4(vec4 joints, vec4 weights, int first) {
  mat4 skin = mat4(0.0);
  for (int i = 0; i < 4; i++) {
    if (weights[i] == 0.0) continue;
    int row = clamp(int(joints[i]), 0, int(u_a3dMotionJoints) - 1);
    skin += weights[i] * mat4(texelFetch(u_a3dMotionPalette, ivec2(first, row), 0), texelFetch(u_a3dMotionPalette, ivec2(first + 1, row), 0),
      texelFetch(u_a3dMotionPalette, ivec2(first + 2, row), 0), texelFetch(u_a3dMotionPalette, ivec2(first + 3, row), 0));
  }
  return skin;
}` : `in vec3 a_previousPosition;
in vec4 a_instanceMatrix0;
in vec4 a_instanceMatrix1;
in vec4 a_instanceMatrix2;
in vec4 a_instanceMatrix3;
${features.staticInstances ? "" : VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES.map((name) => `in vec4 ${name};\n`).join("")}uniform float u_a3dInstancing;`}
uniform float u_a3dMotionPass;
uniform float u_a3dMotionDeformed;
uniform mat4 u_a3dMotionRaster;
uniform mat4 u_a3dMotionCurrent;
uniform mat4 u_a3dMotionPrevious;
uniform mat4 u_a3dMotionPreviousView;
uniform mat4 u_a3dMotionGeometry;
uniform mat4 u_a3dMotionModel;
uniform float u_a3dMotionPointSize;
uniform float u_a3dMotionPointMaxScreen;
uniform vec2 u_a3dMotionViewport;
out vec3 v_motionWorld;
out vec4 v_current;
out vec4 v_previous;
out vec4 v_previousView;
void main() {
  if (u_a3dMotionPass > 1.5) {
    v_motionWorld = vec3(0.0);
    v_current = vec4(0.0); v_previous = vec4(0.0); v_previousView = vec4(0.0);
    gl_Position = vec4(a_position.xy, 0.0, 1.0);
    return;
  }
  ${skin ? `vec3 source = a_position, previousSource = a_position;
  if (dot(a_weights, vec4(1.0))${skin === 8 ? " + dot(a_weights1, vec4(1.0))" : ""} > 0.0001) {
    source = ((motionSkin4(a_joints, a_weights, 0)${skin === 8 ? " + motionSkin4(a_joints1, a_weights1, 0)" : ""}) * vec4(a_position, 1.0)).xyz;
    previousSource = ((motionSkin4(a_joints, a_weights, 4)${skin === 8 ? " + motionSkin4(a_joints1, a_weights1, 4)" : ""}) * vec4(a_position, 1.0)).xyz;
  }
  vec4 local = u_a3dMotionGeometry * vec4(source, 1.0);
  vec4 previousLocal = u_a3dMotionGeometry * vec4(u_a3dMotionDeformed > 0.5 ? previousSource : a_position, 1.0);` : `bool instanced = u_a3dInstancing > 0.5;
  mat4 instance = instanced ? mat4(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) : mat4(1.0);
  mat4 previousInstance = ${features.staticInstances ? "instance" : `instanced
    ? mat4(${VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES.join(", ")})
    : mat4(1.0)`};
  vec4 local = instance * (u_a3dMotionGeometry * vec4(a_position, 1.0));
  vec3 previousSource = u_a3dMotionDeformed > 0.5 ? a_previousPosition : a_position;
  vec4 previousLocal = previousInstance * (u_a3dMotionGeometry * vec4(previousSource, 1.0));`}
  ${code.assign}
  v_motionWorld = (u_a3dMotionModel * local).xyz;
  v_current = u_a3dMotionCurrent * local;
  v_previous = u_a3dMotionPrevious * previousLocal;
  v_previousView = u_a3dMotionPreviousView * previousLocal;
  gl_Position = u_a3dMotionRaster * local;
  // Point draws mark reactive coverage at their shaded size, attenuated like the forward point shader when
  // u_a3dMotionPointMaxScreen > 0 (ignored for other topologies).
  float pointPixels = u_a3dMotionPointMaxScreen > 0.0
    ? min(u_a3dMotionPointSize * 0.5 * u_a3dMotionViewport.y / max(gl_Position.w, 1e-3), u_a3dMotionPointMaxScreen * u_a3dMotionViewport.y)
    : u_a3dMotionPointSize;
  gl_PointSize = clamp(pointPixels, 1.0, 256.0);
}`,
    fragment: `#version 300 es
// ${MARKER}
precision highp float;
${ALPHA_HASH_GLSL}
in vec3 v_motionWorld;
${code.uniforms}${code.varyings}uniform float u_a3dMotionAlpha;
uniform float u_a3dMotionHash;
uniform float u_a3dMotionCutoff;
in vec4 v_current;
in vec4 v_previous;
in vec4 v_previousView;
uniform float u_a3dMotionPass;
uniform float u_a3dMotionReactive;
uniform float u_a3dMotionExactDepth;
uniform mat4 u_a3dMotionInverseCurrent;
uniform mat4 u_a3dMotionPreviousCamera;
uniform vec2 u_a3dMotionViewport;
uniform vec2 u_a3dMotionJitter;
${features.overlay ? "uniform highp sampler2D u_a3dMotionDepth;\nuniform float u_a3dMotionDepthSign;\n" : ""}${features.sceneDepth ? `uniform highp sampler2D u_a3dMotionDepth;
uniform vec2 u_a3dMotionDepthClip;
uniform mat4 u_a3dMotionClipToPrevious;
uniform mat4 u_a3dMotionClipToPreviousView;
` : ""}out vec4 outColor;
const float NO_PREVIOUS_DEPTH = 3.0e38;
void main() {
  ${code.sample}
  ${features.overlay ? `// Keep the opaque surfaces of the velocity pass in front: compare with the depth it stored.
  float occluder = texelFetch(u_a3dMotionDepth, ivec2(gl_FragCoord.xy), 0).r;
  if ((gl_FragCoord.z - occluder) * u_a3dMotionDepthSign > 2e-6) discard;` : ""}
  if (u_a3dMotionPass > 0.5 && u_a3dMotionPass < 1.5) {
    outColor = vec4(clamp(u_a3dMotionReactive, 0.0, 1.0), 0.0, 0.0, 1.0);
    return;
  }
  if (u_a3dMotionPass > 1.5) {
    // Camera-only reprojection of the view ray through this pixel center.
    vec2 ndc = gl_FragCoord.xy / u_a3dMotionViewport * 2.0 - 1.0 - u_a3dMotionJitter;
    ${features.sceneDepth ? `// A surface that did not move: its stored depth gives the point, the camera gives the motion. x scales and y offsets
    // the stored depth to clip z; the far clear value is background.
    float stored = texelFetch(u_a3dMotionDepth, ivec2(gl_FragCoord.xy), 0).r;
    gl_FragDepth = stored;
    if (abs(stored - (u_a3dMotionReactive > 0.5 ? 0.0 : 1.0)) > 0.0) {
      vec4 surface = vec4(ndc, stored * u_a3dMotionDepthClip.x + u_a3dMotionDepthClip.y, 1.0);
      vec4 before = u_a3dMotionClipToPrevious * surface;
      vec4 beforeView = u_a3dMotionClipToPreviousView * surface;
      if (!(before.w > 1e-9)) { outColor = vec4(0.0, 0.0, 0.0, NO_PREVIOUS_DEPTH); return; }
      float depth = -beforeView.z / beforeView.w;
      outColor = vec4(clamp((ndc - before.xy / before.w) * 0.5, vec2(-0.25), vec2(0.25)), 0.0,
        u_a3dMotionExactDepth > 0.5 && !(isnan(depth) || isinf(depth)) ? depth : NO_PREVIOUS_DEPTH);
      return;
    }` : ""}
    vec4 a = u_a3dMotionInverseCurrent * vec4(ndc, 0.25, 1.0);
    vec4 b = u_a3dMotionInverseCurrent * vec4(ndc, 0.75, 1.0);
    vec3 pointA = a.xyz / a.w;
    vec3 pointB = b.xyz / b.w;
    vec4 previous = u_a3dMotionPreviousCamera * vec4(pointB - pointA, 0.0);
    // Orthographic rays have no vanishing point; reproject a point instead.
    if (abs(previous.w) < 1e-6) previous = u_a3dMotionPreviousCamera * vec4(pointB, 1.0);
    vec2 velocity = abs(previous.w) < 1e-20 ? vec2(0.0) : clamp((ndc - previous.xy / previous.w) * 0.5, vec2(-0.25), vec2(0.25));
    outColor = vec4(velocity, 0.0, NO_PREVIOUS_DEPTH);
    return;
  }
  if (!(v_previous.w > 1e-6) || !(abs(v_current.w) > 1e-20)) {
    // Behind the previous camera: no correspondence.
    outColor = vec4(0.0, 0.0, 0.0, NO_PREVIOUS_DEPTH);
    return;
  }
  vec2 velocity = clamp((v_current.xy / v_current.w - v_previous.xy / v_previous.w) * 0.5, vec2(-0.25), vec2(0.25));
  float previousDepth = NO_PREVIOUS_DEPTH;
  if (u_a3dMotionExactDepth > 0.5 && abs(v_previousView.w) > 1e-20) {
    float depth = -v_previousView.z / v_previousView.w;
    previousDepth = isnan(depth) || isinf(depth) ? NO_PREVIOUS_DEPTH : depth;
  }
  outColor = vec4(velocity, 0.0, previousDepth);
}`
  };
}

export const OBJECT_MOTION_SHADER = objectMotionShader(SHADER_NAME, false, false);

const RIGID_SHADER_NAME = `${SHADER_NAME}-rigid`;

/**
 * Velocity of one opaque rigid surface. The geometry and model matrices are folded into the clip transforms on the CPU,
 * the unjittered position is the raster position less the jitter, and only the depth and w rows of the previous view
 * transform are kept, so a draw carries 176 bytes and no material. Instances place the geometry first (`instances`
 * "still" reuses the current matrices as the previous ones), so their geometry matrix stays a uniform.
 */
export type RigidMotionInstances = "none" | "still" | "moving";
export function objectMotionRigidShader(instances: RigidMotionInstances = "none"): ShaderSourcePair { return {
  name: instances === "none" ? RIGID_SHADER_NAME : `${RIGID_SHADER_NAME}-${instances}`,
  marker: MARKER,
  portableBindings: [
    { name: "u_a3dMotionRaster", kind: "mat4" }, { name: "u_a3dMotionPrevious", kind: "mat4" },
    { name: "u_a3dMotionPreviousDepthRow", kind: "vec4" }, { name: "u_a3dMotionPreviousWRow", kind: "vec4" },
    { name: "u_a3dMotionJitter", kind: "vec2" }, { name: "u_a3dMotionExactDepth", kind: "float" },
    ...(instances === "none" ? [] : [{ name: "u_a3dMotionGeometry", kind: "mat4" } as const])
  ],
  webgpu: objectMotionRigidStages(instances),
  vertex: `#version 300 es
// ${MARKER}
precision highp float;
in vec3 a_position;
${instances === "none" ? "" : `in vec4 a_instanceMatrix0;\nin vec4 a_instanceMatrix1;\nin vec4 a_instanceMatrix2;\nin vec4 a_instanceMatrix3;\nuniform mat4 u_a3dMotionGeometry;\n`}${instances === "moving" ? VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES.map((name) => `in vec4 ${name};\n`).join("") : ""}uniform mat4 u_a3dMotionRaster;
uniform mat4 u_a3dMotionPrevious;
uniform vec4 u_a3dMotionPreviousDepthRow;
uniform vec4 u_a3dMotionPreviousWRow;
out vec4 v_current;
out vec4 v_previous;
out vec2 v_previousView;
void main() {
  ${instances === "none" ? "vec4 local = vec4(a_position, 1.0);\n  vec4 prior = local;" : `vec4 placed = u_a3dMotionGeometry * vec4(a_position, 1.0);
  vec4 local = mat4(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3) * placed;
  vec4 prior = ${instances === "moving" ? `mat4(${VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES.join(", ")}) * placed` : "local"};`}
  v_current = u_a3dMotionRaster * local;
  v_previous = u_a3dMotionPrevious * prior;
  v_previousView = vec2(dot(u_a3dMotionPreviousDepthRow, prior), dot(u_a3dMotionPreviousWRow, prior));
  gl_Position = v_current;
}`,
  fragment: `#version 300 es
// ${MARKER}
precision highp float;
in vec4 v_current;
in vec4 v_previous;
in vec2 v_previousView;
uniform vec2 u_a3dMotionJitter;
uniform float u_a3dMotionExactDepth;
out vec4 outColor;
const float NO_PREVIOUS_DEPTH = 3.0e38;
void main() {
  if (!(v_previous.w > 1e-6) || !(abs(v_current.w) > 1e-20)) { outColor = vec4(0.0, 0.0, 0.0, NO_PREVIOUS_DEPTH); return; }
  vec2 velocity = clamp((v_current.xy / v_current.w - u_a3dMotionJitter - v_previous.xy / v_previous.w) * 0.5, vec2(-0.25), vec2(0.25));
  float previousDepth = NO_PREVIOUS_DEPTH;
  if (u_a3dMotionExactDepth > 0.5 && abs(v_previousView.y) > 1e-20) {
    float depth = -v_previousView.x / v_previousView.y;
    previousDepth = isnan(depth) || isinf(depth) ? NO_PREVIOUS_DEPTH : depth;
  }
  outColor = vec4(velocity, 0.0, previousDepth);
}`
}; }
export const OBJECT_MOTION_RIGID_SHADER = objectMotionRigidShader();

const MOTION_FORMAT = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "custom:a_previousPosition", components: 3, offset: 12, shaderLocation: 3, shaderName: "a_previousPosition" }
], 24);

const IDENTITY = Object.freeze(Array.from({ length: 16 }, (_, index) => (index % 5 === 0 ? 1 : 0)));
const mat = (value: ArrayLike<number> | undefined): Mat4 => Array.from(value ?? IDENTITY) as unknown as Mat4;
const f32 = (value: Mat4 | readonly number[]): Float32Array => Float32Array.from(value as ArrayLike<number>);

export interface ObjectMotionFrame {
  readonly matrices: TemporalCameraMatrices;
  /** Clip-space raster jitter of the current frame. */
  readonly jitterClip: readonly [number, number];
}

export interface ObjectMotionResult {
  /** Per-draw materials; the owner retires them after the frame's draws. */
  readonly materials: readonly Material[];
  /** True when velocity.a carries exact previous depth (both projections known). */
  readonly exactPreviousDepth: boolean;
  /** Stable reasons for content the pass could not represent. */
  readonly unsupported: readonly string[];
  /** Logical draws written per pass (diagnostics): opaque surfaces, and the draws that mark reactive. */
  readonly velocityDraws: number;
  readonly reactiveDraws: number;
  readonly deformedDraws: number;
}

/**
 * Expand engine batch carriers into their logical members so each member
 * reprojects with its own previous model. `prepare` registers a member in the
 * owning view's history and returns its prepared item. A source that was not prepared (`undefined`) and its members stay out.
 */
export function objectMotionDrawList(sources: readonly RenderItem[], prepared: readonly (RenderItem | undefined)[],
  prepare: (member: RenderItem) => RenderItem): RenderItem[] {
  const list: RenderItem[] = [];
  sources.forEach((source, index) => {
    if (!prepared[index]) return;
    const members = batchMembersFor(source);
    if (members?.length) for (const member of members) list.push(prepare(member));
    else list.push(prepared[index]!);
  });
  return list;
}

/** Transparent and particle coverage, lines and points: no surface to reproject, so the pass only marks them reactive. */
export function onlyMarksReactive(item: RenderItem): boolean {
  return blended(item) || Boolean(item.writesReactive) || item.geometry.topology !== "triangles";
}

function blended(item: RenderItem): boolean {
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  return Boolean(base?.renderState.blend || (base?.renderState.blendMode !== undefined && base.renderState.blendMode !== "opaque"));
}

function transformPoint(m: ArrayLike<number>, offset: number, x: number, y: number, z: number, out: number[], weight: number): void {
  out[0] = out[0]! + weight * (m[offset]! * x + m[offset + 4]! * y + m[offset + 8]! * z + m[offset + 12]!);
  out[1] = out[1]! + weight * (m[offset + 1]! * x + m[offset + 5]! * y + m[offset + 9]! * z + m[offset + 13]!);
  out[2] = out[2]! + weight * (m[offset + 2]! * x + m[offset + 6]! * y + m[offset + 10]! * z + m[offset + 14]!);
}

function vertexRate(buffer: VertexBuffer): boolean {
  return buffer.format.streams.find((stream) => stream.slot === buffer.bufferSlot)?.stepMode !== "instance";
}

/**
 * Current and previous deformed positions (morph, then skin) for one draw.
 * Returns undefined when a deformation input has no vertex correspondence.
 */
export function deformObjectMotionGeometry(item: RenderItem, inputs: Pick<VelocityMotionInputs, "previousMorphWeights" | "previousJointMatrices" | "positionHook" | "previousPositionHook">): Geometry | undefined {
  const source = item.geometry;
  const format = source.vertexBuffer.format;
  if (!format.hasAttribute("position")) return undefined;
  const positions = source.getAttributeBuffer("position");
  if (!vertexRate(positions)) return undefined;
  const count = positions.vertexCount;
  const morphTargets = item.morphTargets?.length && item.morphWeights ? item.morphTargets : undefined;
  const weights = morphTargets ? Array.from(item.morphWeights!) : [];
  const previousWeights = morphTargets
    ? (inputs.previousMorphWeights?.length === weights.length ? Array.from(inputs.previousMorphWeights) : weights)
    : [];
  const skin = item.skinning;
  let joints: VertexBuffer | undefined, skinWeights: VertexBuffer | undefined;
  let joints1: VertexBuffer | undefined, weights1: VertexBuffer | undefined;
  if (skin) {
    if (!format.hasAttribute("joints") || !format.hasAttribute("weights")) return undefined;
    joints = source.getAttributeBuffer("joints");
    skinWeights = source.getAttributeBuffer("weights");
    if (skin.extraInfluences && format.hasAttribute("joints1") && format.hasAttribute("weights1")) {
      joints1 = source.getAttributeBuffer("joints1");
      weights1 = source.getAttributeBuffer("weights1");
    }
    if (![joints, skinWeights, joints1, weights1].every((buffer) => !buffer || vertexRate(buffer))) return undefined;
  }
  const palette = skin?.matrices;
  const previousPalette = skin && inputs.previousJointMatrices?.length === palette!.length ? inputs.previousJointMatrices : palette;
  // Keep the original sample coordinates and color alpha through CPU skinning and morphing.
  const coverage = motionCoverage(item, {});
  const attributes = [...new Set(coverage?.maps.map(map => map.uv))] as ("uv" | "uv1" | "uv2" | "uv3" | "color")[];
  if (coverage?.vertex) attributes.push("color");
  let stride = MOTION_FORMAT.stride;
  const carried = attributes.map(semantic => {
    const offset = stride;
    // A UV stream that packs an upper set in `.zw` is carried whole.
    const components = semantic === "color" ? 4 as const : coverage?.maps.some(map => map.uv === semantic && map.high) ? 4 as const : 2 as const;
    stride += components * 4;
    return { semantic, offset, components };
  });
  const layout = carried.length ? new VertexFormat([...MOTION_FORMAT.attributes, ...carried], stride) : MOTION_FORMAT;
  const buffer = new VertexBuffer(layout, count);
  const out = buffer.floats;
  const current = [0, 0, 0], previous = [0, 0, 0];
  for (let vertex = 0; vertex < count; vertex += 1) {
    const p = positions.getDecodedAttribute(vertex, "position");
    let cx = p[0] ?? 0, cy = p[1] ?? 0, cz = p[2] ?? 0;
    let px = cx, py = cy, pz = cz;
    if (morphTargets) {
      for (let target = 0; target < morphTargets.length; target += 1) {
        const delta = morphTargets[target]!.positions?.[vertex];
        if (!delta) continue;
        const w = weights[target] ?? 0, pw = previousWeights[target] ?? 0;
        cx += w * delta[0]; cy += w * delta[1]; cz += w * delta[2];
        px += pw * delta[0]; py += pw * delta[1]; pz += pw * delta[2];
      }
    }
    if (skin && palette && previousPalette) {
      current[0] = current[1] = current[2] = 0;
      previous[0] = previous[1] = previous[2] = 0;
      let total = 0;
      const apply = (indices: readonly number[], factors: readonly number[]): void => {
        for (let slot = 0; slot < 4; slot += 1) {
          const weight = factors[slot] ?? 0;
          if (weight === 0) continue;
          const joint = Math.max(0, Math.min(skin.jointCount - 1, Math.trunc(indices[slot] ?? 0)));
          transformPoint(palette, joint * 16, cx, cy, cz, current, weight);
          transformPoint(previousPalette, joint * 16, px, py, pz, previous, weight);
          total += weight;
        }
      };
      apply(joints!.getDecodedAttribute(vertex, "joints"), skinWeights!.getDecodedAttribute(vertex, "weights"));
      if (joints1 && weights1) apply(joints1.getDecodedAttribute(vertex, "joints1"), weights1.getDecodedAttribute(vertex, "weights1"));
      if (total > 0.0001) {
        [cx, cy, cz] = current as [number, number, number];
        [px, py, pz] = previous as [number, number, number];
      }
    }
    if (inputs.positionHook) {
      const now = inputs.positionHook([cx, cy, cz]);
      const before = (inputs.previousPositionHook ?? inputs.positionHook)([px, py, pz]);
      cx = now[0]!; cy = now[1]!; cz = now[2]!;
      px = before[0]!; py = before[1]!; pz = before[2]!;
    }
    const offset = vertex * stride / 4;
    for (const attribute of carried) {
      const data = source.getAttributeBuffer(attribute.semantic).getDecodedAttribute(vertex, attribute.semantic);
      out.set(data.length > attribute.components ? data.slice(0, attribute.components) : data, offset + attribute.offset / 4);
    }
    out[offset] = cx; out[offset + 1] = cy; out[offset + 2] = cz;
    out[offset + 3] = px; out[offset + 4] = py; out[offset + 5] = pz;
  }
  if (!out.every(Number.isFinite)) {
    buffer.dispose();
    return undefined;
  }
  let index: IndexBuffer | null = null;
  try {
    const sourceIndex = source.indexBuffer;
    if (sourceIndex) index = new IndexBuffer(sourceIndex.data, count, sourceIndex.type);
    const geometry = new Geometry(buffer, index, source.topology);
    geometry.drawRange = source.drawRange;
    return geometry;
  } catch (error) {
    try { buffer.dispose(); } catch { /* Preserve the construction failure. */ }
    try { index?.dispose(); } catch { /* Preserve the construction failure. */ }
    throw error;
  }
}

/** Skinning the motion program can evaluate itself; morphs, position hooks and instanced skins deform on the CPU. */
function gpuSkin(item: RenderItem, inputs: VelocityMotionInputs): 4 | 8 | undefined {
  const skin = item.skinning;
  if (!skin || inputs.positionHook || item.instanceTransforms?.length || skin.matrices.length < skin.jointCount * 16) return undefined;
  const zero = (weights: ArrayLike<number> | undefined): boolean => !weights || Array.prototype.every.call(weights, (weight: number) => weight === 0);
  if (item.morphTargets?.length && !(zero(item.morphWeights) && zero(inputs.previousMorphWeights))) return undefined;
  const format = item.geometry.vertexBuffer.format;
  const streams = (names: readonly ("joints" | "weights" | "joints1" | "weights1")[]): boolean =>
    names.every((name) => format.hasAttribute(name) && vertexRate(item.geometry.getAttributeBuffer(name)));
  if (!streams(["joints", "weights"])) return undefined;
  return skin.extraInfluences && streams(["joints1", "weights1"]) ? 8 : 4;
}

/**
 * Per-view GPU data of the motion pass that outlives a frame: instance matrices (`instances`) and the
 * current and previous joint matrices of the skinned draws, one texture per object: a row per joint, the
 * current pose in texels 0..3 and the previous one in 4..7. Owned by the view and reused across frames.
 */
export class ObjectMotionPalettes {
  private readonly entries = new Map<unknown, { readonly data: Float32Array; readonly texture: Texture; readonly binding: TextureBinding; used: number }>();
  private frame = 0;

  beginFrame(): void {
    this.frame += 1;
    for (const [key, entry] of this.entries) if (this.frame - entry.used > 120) { entry.texture.dispose(); this.entries.delete(key); }
    for (const [key, entry] of this.instanced) if (this.frame - entry.used > 120) {
      for (const buffer of entry.buffers) if (!buffer.disposed) buffer.dispose();
      this.instanced.delete(key);
    }
  }

  update(device: RenderDevice, key: unknown, joints: number, current: Float32Array, previous: Float32Array): TextureBinding {
    let entry = this.entries.get(key);
    if (entry && (entry.texture.disposed || entry.texture.height !== joints)) { entry.texture.dispose(); entry = undefined; }
    if (!entry) {
      const data = new Float32Array(joints * 32);
      const texture = new Texture({ width: 8, height: joints, format: "rgba32f", colorSpace: "linear", label: "aura3d-object-motion-palette", data, dynamic: true });
      entry = { data, texture, binding: new TextureBinding({ name: "u_a3dMotionPalette", texture, sampler: PALETTE_SAMPLER, required: true }), used: -1 };
      this.entries.set(key, entry);
    }
    // Primitives of one skinned object share its key and pose.
    if (entry.used === this.frame) return entry.binding;
    entry.used = this.frame;
    for (let joint = 0; joint < joints; joint += 1) for (let i = 0; i < 16; i += 1) {
      entry.data[joint * 32 + i] = current[joint * 16 + i]!;
      entry.data[joint * 32 + 16 + i] = previous[joint * 16 + i]!;
    }
    entry.texture.update(entry.data);
    device.prepareTexture?.(entry.texture);
    return entry.binding;
  }

  private readonly instanced = new Map<unknown, { readonly buffers: [RenderBuffer, RenderBuffer]; readonly data: [Float32Array, Float32Array]; readonly device: RenderDevice; current: 0 | 1; filled: boolean; used: number }>();

  /**
   * Vertex buffers of an instanced draw's current and previous matrices. Two buffers per object take turns: what was
   * current last frame is this frame's previous, so a moving object uploads one set of matrices a frame.
   */
  instances(device: RenderDevice, key: unknown, current: ArrayLike<number>, previous: Float32Array | undefined): readonly [RenderBuffer, RenderBuffer] {
    let entry = this.instanced.get(key);
    if (entry && (entry.device !== device || entry.data[0].length !== current.length || entry.buffers.some((buffer) => buffer.disposed))) {
      for (const buffer of entry.buffers) if (!buffer.disposed) buffer.dispose();
      entry = undefined;
    }
    if (!entry) {
      const make = (): RenderBuffer => device.createBuffer("vertex", current.length * 4, undefined, "dynamic");
      entry = { buffers: [make(), make()], data: [new Float32Array(current.length), new Float32Array(current.length)], device, current: 0, filled: false, used: -1 };
      this.instanced.set(key, entry);
    }
    const put = (side: 0 | 1, matrices: ArrayLike<number>): void => {
      if (entry!.filled && sameTransforms(entry!.data[side], matrices)) return;
      entry!.data[side].set(matrices);
      device.updateBuffer(entry!.buffers[side], 0, entry!.data[side]);
    };
    if (entry.used !== this.frame) {
      if (previous) entry.current = entry.current === 0 ? 1 : 0;
      put(entry.current, current);
      if (previous || !entry.filled) put(entry.current === 0 ? 1 : 0, previous ?? current);
      entry.filled = true;
      entry.used = this.frame;
    }
    return [entry.buffers[entry.current], entry.buffers[entry.current === 0 ? 1 : 0]];
  }

  dispose(): void {
    for (const entry of this.entries.values()) entry.texture.dispose();
    this.entries.clear();
    for (const entry of this.instanced.values()) for (const buffer of entry.buffers) if (!buffer.disposed) buffer.dispose();
    this.instanced.clear();
  }
}
const PALETTE_SAMPLER = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

const POINT_CORNERS = [0, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1] as const;

/**
 * WebGPU point coverage for the motion pass: six triangle vertices per point (honouring the index buffer and draw
 * range), each with the point's position and its quad corner in the `a_previousPosition` slot. The point variant of
 * the motion program offsets each corner by the point size in pixels. Deformed points keep their current position.
 */
export function objectMotionPointQuads(source: Geometry): Geometry {
  const positions = source.getAttributeBuffer("position");
  const available = source.indexBuffer?.count ?? positions.vertexCount;
  const start = Math.max(0, Math.min(available, source.drawRange?.start ?? 0));
  const count = Math.max(0, Math.min(available - start, source.drawRange?.count ?? available));
  const buffer = new VertexBuffer(MOTION_FORMAT, Math.max(1, count * 6));
  const out = buffer.floats;
  const index = source.indexBuffer?.data;
  for (let i = 0; i < count; i += 1) {
    const vertex = index ? index[start + i]! : start + i;
    const p = positions.getDecodedAttribute(vertex, "position");
    for (let corner = 0; corner < 6; corner += 1) {
      const offset = (i * 6 + corner) * 6;
      out[offset] = p[0] ?? 0; out[offset + 1] = p[1] ?? 0; out[offset + 2] = p[2] ?? 0;
      out[offset + 3] = POINT_CORNERS[corner * 2]!; out[offset + 4] = POINT_CORNERS[corner * 2 + 1]!; out[offset + 5] = 0;
    }
  }
  const geometry = new Geometry(buffer, null, "triangles");
  if (count === 0) geometry.drawRange = { start: 0, count: 0 };
  return geometry;
}

interface MotionDraw {
  readonly item: RenderItem;
  readonly transparent: boolean;
  readonly reactive: number;
  readonly coverage?: MotionCoverage;
  readonly parameters: Record<string, UniformValue>;
  /** WebGPU point draw expanded to quads (`objectMotionPointQuads`). */
  readonly point?: boolean;
  readonly features: ObjectMotionFeatures;
}

/** Fold the per-draw clip and previous-view transforms in double precision. */
function drawParameters(inputs: VelocityMotionInputs, frame: ObjectMotionFrame, previousView: Mat4 | undefined,
  geometryMatrix: ArrayLike<number> | undefined, deformed: boolean, reactive: number): Record<string, UniformValue> {
  const model = mat(inputs.model), previousModel = mat(inputs.previousModel);
  return {
    u_a3dMotionModel: f32(model),
    u_a3dMotionDeformed: deformed ? 1 : 0,
    u_a3dMotionReactive: reactive,
    u_a3dMotionExactDepth: previousView ? 1 : 0,
    u_a3dMotionRaster: f32(multiplyMat4(mat(frame.matrices.jittered), model)),
    u_a3dMotionCurrent: f32(multiplyMat4(mat(frame.matrices.unjittered), model)),
    u_a3dMotionPrevious: f32(multiplyMat4(mat(frame.matrices.previous), previousModel)),
    u_a3dMotionPreviousView: f32(previousView ? multiplyMat4(previousView, previousModel) : IDENTITY),
    u_a3dMotionGeometry: f32(geometryMatrix ? Array.from(geometryMatrix) : IDENTITY)
  };
}

/** Camera transforms of the frame, read once: every getter of `TemporalCameraMatrices` copies. */
interface RigidMotionCamera {
  readonly unjittered: Mat4;
  readonly previous: Mat4;
  readonly previousView: Mat4 | undefined;
  readonly jitter: Float32Array;
}

/** One opaque rigid surface of `OBJECT_MOTION_RIGID_SHADER`. */
interface RigidMotionDraw {
  readonly item: RenderItem;
  /** `RIGID_DRAW_LAYOUT` values. */
  readonly block: Float32Array;
  readonly instances: RigidMotionInstances;
  readonly key: unknown;
  /** The previous frame's matrices of instances that moved. */
  readonly before?: Float32Array;
}

function matrixAttributes(buffer: RenderBuffer, names: readonly string[]): InstanceVertexAttribute[] {
  return names.map((shaderName, column) => ({ buffer, shaderName, components: 4 as const, stride: 64, offset: column * 16, divisor: 1 }));
}
const CURRENT_INSTANCE_ATTRIBUTES = ["a_instanceMatrix0", "a_instanceMatrix1", "a_instanceMatrix2", "a_instanceMatrix3"] as const;

/** An opaque draw the rigid program can place: no deformation, cut-out coverage or instance streams of its own. */
function rigidMotion(item: RenderItem, inputs: VelocityMotionInputs): boolean {
  const { format } = item.geometry.vertexBuffer;
  return !inputs.poseUnavailable && !inputs.positionHook && !item.skinning && !item.morphTargets?.length && item.instanceCount === undefined
    && (item.instanceTransforms === undefined || item.instanceTransforms.length >= 16)
    && format.hasAttribute("position") && format.streams.every((stream) => stream.stepMode !== "instance") && !motionCoverage(item, {});
}

const folding = new Float64Array(16), foldedModel = new Float64Array(16);
/** `view * model * geometry` in double precision, into a buffer the next call reuses. */
function folded(view: ArrayLike<number>, model: ArrayLike<number>, geometry: ArrayLike<number> | undefined, out = folding): Float64Array {
  // Groups place their instances themselves: most have no matrix of their own.
  if (geometry && !changesNothing(geometry)) model = changesNothing(model) ? geometry : multiplyInto(foldedModel, model, geometry);
  if (!changesNothing(model)) return multiplyInto(out, view, model);
  out.set(view);
  return out;
}
function changesNothing(m: ArrayLike<number>): boolean {
  return m[0] === 1 && m[5] === 1 && m[10] === 1 && m[15] === 1 && m[12] === 0 && m[13] === 0 && m[14] === 0 && m[1] === 0 && m[2] === 0 && m[3] === 0
    && m[4] === 0 && m[6] === 0 && m[7] === 0 && m[8] === 0 && m[9] === 0 && m[11] === 0;
}
function multiplyInto(out: Float64Array, a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  for (let col = 0; col < 16; col += 4) {
    const x = b[col]!, y = b[col + 1]!, z = b[col + 2]!, w = b[col + 3]!;
    out[col] = a[0]! * x + a[4]! * y + a[8]! * z + a[12]! * w;
    out[col + 1] = a[1]! * x + a[5]! * y + a[9]! * z + a[13]! * w;
    out[col + 2] = a[2]! * x + a[6]! * y + a[10]! * z + a[14]! * w;
    out[col + 3] = a[3]! * x + a[7]! * y + a[11]! * z + a[15]! * w;
  }
  return out;
}

/** One block per rigid draw, reused by the next pass: a pass submits its draws before it returns. */
const rigidBlocks: Float32Array[] = [];
/** Fill one draw's `RIGID_DRAW_LAYOUT` block. */
function rigidBlock(slot: number, item: RenderItem, inputs: VelocityMotionInputs, camera: RigidMotionCamera): Float32Array {
  const instanced = item.instanceTransforms !== undefined, at = RIGID_DRAW_LAYOUT;
  const geometry = instanced ? undefined : item.geometryMatrix;
  const block = rigidBlocks[slot] ??= new Float32Array(RIGID_DRAW_FLOATS);
  const raster = folded(camera.unjittered, inputs.model, geometry);
  // Jitter is added in double precision, so the shader's subtraction leaves a resting surface at zero velocity.
  for (let col = 0; col < 16; col += 4) {
    raster[col] = raster[col]! + camera.jitter[0]! * raster[col + 3]!;
    raster[col + 1] = raster[col + 1]! + camera.jitter[1]! * raster[col + 3]!;
  }
  block.set(raster, at.raster);
  block.set(folded(camera.previous, inputs.previousModel, geometry), at.previous);
  const view = camera.previousView ? folded(camera.previousView, inputs.previousModel, geometry) : IDENTITY;
  for (let col = 0; col < 4; col += 1) {
    block[at.depthRow + col] = view[col * 4 + 2]!;
    block[at.wRow + col] = view[col * 4 + 3]!;
  }
  if (instanced) block.set(item.geometryMatrix ?? IDENTITY, at.geometry);
  block.set(camera.jitter, at.jitter);
  block[at.exactDepth] = camera.previousView ? 1 : 0;
  return block;
}

function rigidUniforms(block: Float32Array, instanced: boolean): Map<string, UniformValue> {
  const at = RIGID_DRAW_LAYOUT, part = (from: number, size: number): Float32Array => block.subarray(from, from + size);
  return new Map<string, UniformValue>([
    ["u_a3dMotionRaster", part(at.raster, 16)],
    ["u_a3dMotionPrevious", part(at.previous, 16)],
    ["u_a3dMotionPreviousDepthRow", part(at.depthRow, 4)],
    ["u_a3dMotionPreviousWRow", part(at.wRow, 4)],
    ["u_a3dMotionJitter", part(at.jitter, 2)],
    ["u_a3dMotionExactDepth", block[at.exactDepth]!],
    ...(instanced ? [["u_a3dMotionGeometry", part(at.geometry, 16)] as [string, UniformValue]] : [])
  ]);
}

/** Own motion (pixels of blur) below which motion blur cannot show a surface apart from one that stands still. */
const SETTLED_PIXELS = 0.5;
const settled = [new Float64Array(16), new Float64Array(16), new Float64Array(16)] as const;

/**
 * True when a moved rigid draw need not write velocity for motion blur: every corner of its box stays within
 * `SETTLED_PIXELS` of where the camera alone would have put it last frame (the scene-depth draw already gives that
 * motion), or the box is out of view. `shutter` is the part of a frame's motion the blur shows (at most all of it counts).
 * Temporal resolves need the exact value and never skip.
 */
export function settledForBlur(item: RenderItem, inputs: Pick<VelocityMotionInputs, "model" | "previousModel">,
  camera: { readonly unjittered: Mat4; readonly previous: Mat4 }, width: number, height: number, shutter = 1): boolean {
  if (item.instanceTransforms) return false;
  const scale = 0.5 * Math.min(1, shutter);
  const { min, max } = item.geometry.bounds;
  const [now, rest, before] = settled, geometry = item.geometryMatrix;
  folded(camera.unjittered, inputs.model, geometry, now);
  folded(camera.previous, inputs.model, geometry, rest);
  folded(camera.previous, inputs.previousModel, geometry, before);
  let left = 0, right = 0, below = 0, above = 0, still = true;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? max[0] : min[0], y = corner & 2 ? max[1] : min[1], z = corner & 4 ? max[2] : min[2];
    const at = (m: ArrayLike<number>, row: number): number => m[row]! * x + m[row + 4]! * y + m[row + 8]! * z + m[row + 12]!;
    const cx = at(now, 0), cy = at(now, 1), cw = at(now, 3);
    if (cx < -cw) left += 1;
    if (cx > cw) right += 1;
    if (cy < -cw) below += 1;
    if (cy > cw) above += 1;
    if (!still) continue;
    const restW = at(rest, 3), beforeW = at(before, 3);
    // Written so that a corner behind the camera or a non-finite value keeps the draw.
    still = restW > 1e-4 && beforeW > 1e-4
      && Math.abs(at(rest, 0) / restW - at(before, 0) / beforeW) * scale * width <= SETTLED_PIXELS
      && Math.abs(at(rest, 1) / restW - at(before, 1) / beforeW) * scale * height <= SETTLED_PIXELS;
  }
  return still || left === 8 || right === 8 || below === 8 || above === 8;
}

/** Length of a clip row's xyz: how much it can change over one unit of distance. */
const rowReach = (m: ArrayLike<number>, row: number): number => Math.hypot(m[row]!, m[row + 4]!, m[row + 8]!);
/** Instances worth testing: beyond this the test costs about as much as the draw it may save. */
const MAX_SETTLED_INSTANCES = 64;

/**
 * `settledForBlur` for a group: true when every instance is too slow for the blur to show or out of view. Each is taken as
 * a sphere around its box, and its motion as the most any point of that sphere can have moved, so the answer errs on the
 * side of drawing. The first instance that shows ends the test.
 */
export function settledGroupForBlur(item: RenderItem, inputs: Pick<VelocityMotionInputs, "model" | "previousModel" | "previousInstanceTransforms">,
  camera: { readonly unjittered: Mat4; readonly previous: Mat4 }, width: number, height: number, shutter = 1): boolean {
  const now = item.instanceTransforms, before = inputs.previousInstanceTransforms;
  if (!now || !before || now.length !== before.length || now.length > MAX_SETTLED_INSTANCES * 16 || !sameTransforms(inputs.model, inputs.previousModel)) return false;
  const { min, max } = item.geometry.bounds, geometry = item.geometryMatrix ?? IDENTITY;
  const mx = (min[0] + max[0]) / 2, my = (min[1] + max[1]) / 2, mz = (min[2] + max[2]) / 2;
  const cx = geometry[0]! * mx + geometry[4]! * my + geometry[8]! * mz + geometry[12]!;
  const cy = geometry[1]! * mx + geometry[5]! * my + geometry[9]! * mz + geometry[13]!;
  const cz = geometry[2]! * mx + geometry[6]! * my + geometry[10]! * mz + geometry[14]!;
  const reach = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2
    * Math.hypot(geometry[0]!, geometry[1]!, geometry[2]!, geometry[4]!, geometry[5]!, geometry[6]!, geometry[8]!, geometry[9]!, geometry[10]!);
  const [seen, last] = settled;
  folded(camera.unjittered, inputs.model, undefined, seen);
  folded(camera.previous, inputs.model, undefined, last);
  const seenX = rowReach(seen, 0) + rowReach(seen, 3), seenY = rowReach(seen, 1) + rowReach(seen, 3), lastW = rowReach(last, 3);
  // A point of the picture sits at most at 1 from its middle; 1.5 leaves room for what the camera turned since.
  const pixels = 0.5 * Math.min(1, shutter) * Math.max((rowReach(last, 0) + 1.5 * lastW) * width, (rowReach(last, 1) + 1.5 * lastW) * height);
  for (let at = 0; at < now.length; at += 16) {
    let size = 0, turned = 0;
    for (let col = 0; col < 12; col += 4) for (let row = 0; row < 3; row += 1) {
      const value = now[at + col + row]!, change = value - before[at + col + row]!;
      size += value * value;
      turned += change * change;
    }
    const x = now[at]! * cx + now[at + 4]! * cy + now[at + 8]! * cz + now[at + 12]!;
    const y = now[at + 1]! * cx + now[at + 5]! * cy + now[at + 9]! * cz + now[at + 13]!;
    const z = now[at + 2]! * cx + now[at + 6]! * cy + now[at + 10]! * cz + now[at + 14]!;
    const moved = Math.hypot(x - (before[at]! * cx + before[at + 4]! * cy + before[at + 8]! * cz + before[at + 12]!),
      y - (before[at + 1]! * cx + before[at + 5]! * cy + before[at + 9]! * cz + before[at + 13]!),
      z - (before[at + 2]! * cx + before[at + 6]! * cy + before[at + 10]! * cz + before[at + 14]!)) + reach * Math.sqrt(turned);
    const radius = reach * Math.sqrt(size);
    const nearest = last[3]! * x + last[7]! * y + last[11]! * z + last[15]! - (radius + moved) * lastW;
    // Written so that a non-finite value keeps the draw.
    if (nearest > 1e-4 && moved * pixels <= SETTLED_PIXELS * nearest) continue;
    const clipX = seen[0]! * x + seen[4]! * y + seen[8]! * z + seen[12]!, clipY = seen[1]! * x + seen[5]! * y + seen[9]! * z + seen[13]!;
    const clipW = seen[3]! * x + seen[7]! * y + seen[11]! * z + seen[15]!;
    if (Math.abs(clipX) - clipW > radius * seenX || Math.abs(clipY) - clipW > radius * seenY) continue;
    return false;
  }
  return true;
}

interface RigidPrograms { readonly modules: Map<RigidMotionInstances, ShaderModule>; readonly pipelines: WeakMap<VertexFormat, Map<string, RenderPipeline>> }
const rigidPrograms = new WeakMap<RenderDevice, RigidPrograms>();

/** Depth state of the rigid draws: over the drawn scene, its own draw of the surface is already in the depth buffer, from another vertex program. */
const rigidState = (overScene: boolean, cullMode: "none" | "front" | "back") => ({ ...DEFAULT_RENDER_STATE, cullMode, ...(overScene ? { polygonOffset: { factor: -1, units: -4 } } : {}) });

/** The faces the scene's own draw of a surface leaves out are never the visible ones. Instances may mirror one by one, so they draw both. */
export function rigidMotionCull(item: RenderItem): "none" | "front" | "back" {
  const base = item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
  const side = item.instanceTransforms ? "none" : base?.renderState.cullMode ?? "none";
  if (side === "none" || renderItemHasNegativeHandedness(item, true) === (base?.renderState.frontFace === "cw")) return side;
  return side === "back" ? "front" : "back";
}

const RIGID_MOTION_PROGRAM = { label: "object-motion-velocity", stages: objectMotionRigidStages };

/** WebGPU: the draws that only need their positions go into one render pass (`encodeRigidDraws`). Returns the others. */
function drawRigidDirect(device: RenderDevice, target: RenderTarget, draws: readonly RigidMotionDraw[], overScene: boolean, palettes: ObjectMotionPalettes): readonly RigidMotionDraw[] {
  if (draws.length === 0 || !directRigidDrawsAvailable(device, target)) return draws;
  const direct: DirectRigidDraw[] = [], rest: RigidMotionDraw[] = [], uniforms = new Float32Array(draws.length * RIGID_DRAW_FLOATS);
  const convention = device.getDepthConvention?.(), states: RenderCommandState[] = [];
  const bySide = { none: rigidState(overScene, "none"), front: rigidState(overScene, "front"), back: rigidState(overScene, "back") };
  for (const draw of draws) {
    const { item, instances, before, block, key } = draw, now = item.instanceTransforms;
    if (!directRigidGeometry(item.geometry)) { rest.push(draw); continue; }
    const range = resolveDrawRange(item.geometry, item.drawRange);
    if (range.count === 0) continue;
    uniforms.set(block, direct.length * RIGID_DRAW_FLOATS);
    states.push(renderStateForDepthConvention(bySide[rigidMotionCull(item)], convention));
    direct.push({ geometry: item.geometry, range, instances, instanceCount: now ? now.length / 16 : 1,
      ...(!now ? {} : before ? { moving: [now, before] as const } : { resting: palettes.instances(device, key, now, undefined)[0] }) });
  }
  if (direct.length > 0) encodeRigidDraws(device, target, RIGID_MOTION_PROGRAM, direct, uniforms, states);
  return rest;
}

/** Submit rigid draws straight to the device: one program, one pipeline per vertex format, no materials. */
function drawRigidMotion(device: RenderDevice, target: RenderTarget, all: readonly RigidMotionDraw[], overScene: boolean, palettes: ObjectMotionPalettes): void {
  const draws = drawRigidDirect(device, target, all, overScene, palettes);
  if (draws.length === 0) return;
  let programs = rigidPrograms.get(device);
  if (!programs) rigidPrograms.set(device, programs = { modules: new Map(), pipelines: new WeakMap() });
  const convention = device.getDepthConvention?.();
  device.beginDrawBatch?.();
  try {
    for (const { item, block, instances, before, key: object } of draws) {
      const { geometry } = item;
      const available = resolveDrawRange(geometry, item.drawRange);
      if (available.count === 0) continue;
      let module = programs.modules.get(instances);
      if (!module) {
        const source = objectMotionRigidShader(instances);
        programs.modules.set(instances, module = new ShaderModule({ ...source, label: source.name }));
      }
      const shader = module.compile(device);
      const cull = rigidMotionCull(item), key = `${convention?.mode ?? "standard"}:${overScene}:${instances}:${cull}`;
      const vertexFormat = geometry.vertexBuffer.format;
      let byState = programs.pipelines.get(vertexFormat);
      if (!byState) programs.pipelines.set(vertexFormat, byState = new Map());
      let pipeline = byState.get(key);
      if (!pipeline || pipeline.shader !== shader) {
        byState.set(key, pipeline = new RenderPipeline({ label: RIGID_SHADER_NAME, shader, vertexFormat, topology: "triangles", requiredAttributes: ["a_position"],
          renderState: renderStateForDepthConvention(rigidState(overScene, cull), convention) }));
      }
      const instanceCount = item.instanceTransforms ? item.instanceTransforms.length / 16 : 1;
      const buffers = item.instanceTransforms && palettes.instances(device, object, item.instanceTransforms, before);
      const vertexBuffers = geometry.uploadVertexBuffers(device, instanceCount);
      const index = geometry.indexBuffer;
      device.draw(pipeline.createDrawCommand({
        label: `object-motion:${item.label ?? "item"}`,
        vertexBuffer: vertexBuffers[0]!, vertexBuffers, uniforms: rigidUniforms(block, buffers !== undefined),
        ...(buffers ? { instanceCount, instanceAttributes: [...matrixAttributes(buffers[0], CURRENT_INSTANCE_ATTRIBUTES),
          ...(instances === "moving" ? matrixAttributes(buffers[1], VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES) : [])] } : {}),
        ...(index
          ? { vertexCount: geometry.vertexBuffer.vertexCount, indexBuffer: index.upload(device), indexType: index.type, indexCount: available.count, firstIndex: available.start }
          : { vertexCount: available.count, firstVertex: available.start })
      }));
    }
  } finally { device.endDrawBatch?.(); }
}

const MOTION_DEFAULTS: Readonly<Record<string, UniformValue>> = {
  u_a3dMotionAlpha: 1, u_a3dMotionHash: 0, u_a3dMotionCutoff: 0, u_a3dMotionModel: f32(IDENTITY),
  u_a3dMotionDeformed: 0, u_a3dMotionReactive: 0, u_a3dMotionExactDepth: 0,
  u_a3dMotionRaster: f32(IDENTITY), u_a3dMotionCurrent: f32(IDENTITY), u_a3dMotionPrevious: f32(IDENTITY),
  u_a3dMotionPreviousView: f32(IDENTITY), u_a3dMotionGeometry: f32(IDENTITY), u_a3dMotionPointSize: 1, u_a3dMotionPointMaxScreen: 0
};

const backgroundPipelines = new WeakMap<RenderDevice, Map<string, { readonly module: ShaderModule; pipeline?: RenderPipeline }>>();

/** The fullscreen draw under the moving surfaces, straight to the device: it needs no lights, frame uniforms or sorting. */
function drawBackground(device: RenderDevice, overScene: boolean, uniforms: Readonly<Record<string, UniformValue>>): void {
  const geometry = backgroundGeometryForDevice(device), convention = device.getDepthConvention?.();
  let known = backgroundPipelines.get(device);
  if (!known) backgroundPipelines.set(device, known = new Map());
  const key = `${overScene}:${convention?.mode ?? "standard"}`;
  let entry = known.get(key);
  if (!entry) {
    const source = overScene ? objectMotionShader(`${SHADER_NAME}-scene-depth`, false, false, undefined, false, { sceneDepth: true }) : OBJECT_MOTION_SHADER;
    known.set(key, entry = { module: new ShaderModule({ ...source, label: source.name }) });
  }
  const shader = entry.module.compile(device);
  if (entry.pipeline?.shader !== shader) entry.pipeline = new RenderPipeline({ label: SHADER_NAME, shader, vertexFormat: geometry.vertexBuffer.format, topology: "triangles", requiredAttributes: ["a_position"],
    renderState: renderStateForDepthConvention({ ...DEFAULT_RENDER_STATE, cullMode: "none", depthTest: overScene, depthWrite: overScene, depthCompare: overScene ? "always" : "less-equal" }, convention) });
  const vertexBuffers = geometry.uploadVertexBuffers(device);
  device.draw(entry.pipeline.createDrawCommand({ label: "object-motion-background", vertexBuffer: vertexBuffers[0]!, vertexBuffers, vertexCount: 3,
    uniforms: new Map(Object.entries(uniforms).filter(([name]) => device.kind === "webgpu" || shader.reflection.uniforms.has(name))) }));
}

function motionMaterial(pass: number, parameters: Record<string, UniformValue>, depthWrite: boolean,
  depthTest: boolean, frame: ObjectMotionFrame, width: number, height: number, inverseCurrent: Float32Array, shaderKey = SHADER_NAME, coverage?: MotionCoverage, features: ObjectMotionFeatures = {}, depthCompare: "always" | "less-equal" = "less-equal",
  polygonOffset?: { readonly factor: number; readonly units: number }): Material {
  return new Material({
    name: SHADER_NAME,
    shaderKey,
    requiredAttributes: ["a_position"],
    uniformSchema: motionUniforms(features, coverage),
    parameters: {
      ...MOTION_DEFAULTS,
      ...parameters,
      u_a3dMotionPass: pass,
      u_a3dMotionInverseCurrent: inverseCurrent,
      u_a3dMotionPreviousCamera: f32(Array.from(frame.matrices.previous)),
      u_a3dMotionViewport: Float32Array.of(width, height),
      u_a3dMotionJitter: Float32Array.of(frame.jitterClip[0], frame.jitterClip[1])
    },
    renderState: { cullMode: "none", depthTest, depthWrite, blend: false, depthCompare, ...(polygonOffset ? { polygonOffset } : {}) }
  });
}

/** True when the drawn surface is exactly where it was: the scene's depth and the camera then give its motion. */
function unmoved(item: RenderItem, inputs: VelocityMotionInputs): boolean {
  if (inputs.poseUnavailable || inputs.positionHook || !sameTransforms(inputs.model, inputs.previousModel)) return false;
  const same = (now: ArrayLike<number> | undefined, before: ArrayLike<number> | undefined): boolean =>
    !now?.length || !before || (now.length === before.length && sameTransforms(now, before));
  return (!item.instanceTransforms?.length || inputs.instancesUnchanged === true)
    && (!item.morphTargets?.length || same(item.morphWeights, inputs.previousMorphWeights))
    && (!item.skinning || same(item.skinning.matrices, inputs.previousJointMatrices));
}

/**
 * Instances whose number changed have no previous matrices, so the pass would draw them as standing still, which is what
 * the scene's depth and the camera already say. Only the reactive mask tells them apart.
 */
function unmatchedInstances(item: RenderItem, inputs: VelocityMotionInputs): boolean {
  return inputs.poseUnavailable && !inputs.positionHook && !item.skinning && !item.morphTargets?.length && Boolean(item.instanceTransforms?.length)
    && sameTransforms(inputs.model, inputs.previousModel);
}

/** The drawn scene's depth: a single-sample texture of the motion targets' size in the frame's depth convention. */
export interface ObjectMotionSceneDepth { readonly texture: Texture }

function instanceColumns(transforms: Float32Array): RenderItem["instanceAttributes"] {
  // Four columns of one interleaved buffer.
  return VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES.map((shaderName, column) =>
    ({ shaderName, components: 4 as const, data: transforms, stride: 16, offset: column * 4, divisor: 1 }));
}

function sameTransforms(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a === b) return true;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

interface CachedBackgroundGeometry {
  readonly generation: number | undefined;
  readonly geometry: Geometry;
  unsubscribe?: () => void;
}

// Keep one fullscreen background triangle per device so ObjectMotionPass does
// not allocate and immediately dispose a 36-byte VBO + VAO on every steady frame.
const cachedBackgroundGeometries = new WeakMap<RenderDevice, CachedBackgroundGeometry>();

function disposeCachedBackground(device: RenderDevice, cached: CachedBackgroundGeometry): void {
  if (cachedBackgroundGeometries.get(device) === cached) {
    cachedBackgroundGeometries.delete(device);
  }
  cached.unsubscribe?.();
  try { cached.geometry.dispose(); } catch { /* Best-effort cleanup on loss or generation change. */ }
}

function backgroundGeometryForDevice(device: RenderDevice): Geometry {
  const existing = cachedBackgroundGeometries.get(device);
  if (existing) {
    if (existing.generation === device.generation && !existing.geometry.disposed) {
      return existing.geometry;
    }
    disposeCachedBackground(device, existing);
  }
  const backgroundVertices = new VertexBuffer(VertexFormat.P3, 3);
  backgroundVertices.floats.set([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
  const geometry = new Geometry(backgroundVertices, null, "triangles");
  const cached: CachedBackgroundGeometry = { generation: device.generation, geometry };
  cachedBackgroundGeometries.set(device, cached);
  cached.unsubscribe = device.onDeviceLost?.(() => disposeCachedBackground(device, cached));
  return geometry;
}

/**
 * Render the view's velocity and reactive surfaces from prepared draws. Draws
 * without a live velocity context (not prepared for this frame) are skipped
 * and reported; transparent and particle coverage only marks reactive.
 *
 * The velocity target needs a sampleable depth texture: the reactive target has no depth of its own, and its draws (only
 * the content that marks reactive) compare with the opaque depth the velocity pass stored. `palettes` keeps the joint
 * textures of GPU-skinned draws between frames; without it they last for this call.
 *
 * With `sceneDepth` (the pass then runs after the scene) one fullscreen draw gives every opaque surface that did not move
 * its camera motion and depth, and only the draws that moved are drawn again.
 *
 * `reactiveRead: false` (motion blur alone reads velocity only) leaves the reactive target untouched and skips the
 * draws that would only mark it, and those of rigid objects too slow for the blur to show (`settledForBlur`).
 */
export function renderObjectMotion(device: RenderDevice, library: ShaderLibrary, velocity: RenderTarget, reactive: RenderTarget,
  prepared: readonly RenderItem[], frame: ObjectMotionFrame, width: number, height: number, palettes?: ObjectMotionPalettes, sceneDepth?: ObjectMotionSceneDepth, reactiveRead = true, shutter = 1): ObjectMotionResult {
  const unsupported = new Set<string>();
  const materials: Material[] = [];
  const transient: Geometry[] = [];
  const draws: MotionDraw[] = [];
  const { projection, previousProjection } = frame.matrices;
  let previousView: Mat4 | undefined;
  if (projection && previousProjection) {
    const inverse = invertMat4(mat(previousProjection));
    const folded = multiplyMat4(inverse, mat(frame.matrices.previous));
    if ((folded as unknown as number[]).every(Number.isFinite)) previousView = folded;
  }
  const inverseCurrent = f32(invertMat4(mat(frame.matrices.unjittered)));
  let deformedDraws = 0;
  const rigid: RigidMotionDraw[] = [];
  const camera: RigidMotionCamera = { unjittered: mat(frame.matrices.unjittered), previous: mat(frame.matrices.previous), previousView,
    jitter: Float32Array.of(frame.jitterClip[0], frame.jitterClip[1]) };
  const joints = palettes ?? new ObjectMotionPalettes();
  joints.beginFrame();
  const reversed = device.getDepthConvention?.()?.mode === "reversed";
  try {
    for (const item of prepared) {
      const inputs = sharedVelocityMotionInputs(item);
      if (!inputs) { unsupported.add("motion-context"); continue; }
      if ((item as RenderItem & { readonly multiDraw?: unknown }).multiDraw !== undefined) { unsupported.add("batch-motion"); continue; }
      const transparent = onlyMarksReactive(item);
      if (transparent ? !reactiveRead : sceneDepth && unmoved(item, inputs)) continue;
      if (!reactiveRead && sceneDepth && unmatchedInstances(item, inputs)) continue;
      if (!transparent && rigidMotion(item, inputs)) {
        if (!reactiveRead && sceneDepth && (item.instanceTransforms ? settledGroupForBlur : settledForBlur)(item, inputs, camera, width, height, shutter)) continue;
        const block = rigidBlock(rigid.length, item, inputs, camera), now = item.instanceTransforms;
        if (!now) { rigid.push({ item, block, instances: "none", key: inputs.objectKey }); continue; }
        const before = inputs.previousInstanceTransforms;
        const moved = before?.length === now.length && inputs.instancesUnchanged !== true && !sameTransforms(now, before);
        rigid.push({ item, block, instances: moved ? "moving" : "still", key: inputs.objectKey, ...(moved ? { before } : {}) });
        continue;
      }
      let geometry = item.geometry;
      let deformed = false;
      let poseUnavailable = inputs.poseUnavailable;
      const skin = gpuSkin(item, inputs);
      if (skin) { deformed = true; deformedDraws += 1; }
      else if (item.skinning || item.morphTargets?.length || inputs.positionHook) {
        const result = deformObjectMotionGeometry(item, inputs);
        if (result) { transient.push(result); geometry = result; deformed = true; deformedDraws += 1; }
        else { poseUnavailable = true; unsupported.add("deformation-motion"); }
      }
      const reactiveValue = transparent || poseUnavailable ? 1 : 0;
      // The pass draws before control returns to the caller, so it reads the item's own array (static ones upload once).
      const source = item.instanceTransforms;
      const instances = source?.length ? source instanceof Float32Array ? source : Float32Array.from(source) : undefined;
      const previousInstances = instances && inputs.previousInstanceTransforms?.length === instances.length
        ? inputs.previousInstanceTransforms : instances;
      const staticInstances = instances !== undefined && (inputs.instancesUnchanged === true || sameTransforms(instances, previousInstances!));
      const parameters = drawParameters(inputs, frame, previousView, item.geometryMatrix, deformed, reactiveValue);
      if (skin) {
        const { matrices, jointCount } = item.skinning!;
        const before = inputs.previousJointMatrices;
        parameters.u_a3dMotionJoints = jointCount;
        parameters.u_a3dMotionPalette = joints.update(device, inputs.objectKey, jointCount, matrices, before?.length === matrices.length ? before : matrices);
      }
      let point = false;
      if (item.geometry.topology === "points") {
        const size = item.material?.getParameter("u_pointSize");
        const attenuation = item.material?.getParameter("u_pointSizeAttenuation");
        const maxScreen = item.material?.getParameter("u_pointMaxScreen");
        parameters.u_a3dMotionPointSize = typeof size === "number" && Number.isFinite(size) ? size : 1;
        parameters.u_a3dMotionPointMaxScreen = attenuation === 1 ? (typeof maxScreen === "number" && maxScreen > 0 ? maxScreen : 0.12) : 0;
        if (device.kind === "webgpu") {
          const quads = objectMotionPointQuads(geometry);
          transient.push(quads);
          geometry = quads;
          point = true;
        }
      }
      // A point quad carries no source UVs; its whole footprint is reactive.
      const coverage = point ? undefined : motionCoverage(item, parameters);
      const columns = previousInstances && !staticInstances ? instanceColumns(previousInstances)! : [];
      const motionItem: RenderItem = {
        geometry,
        // Distinct from the forward draw it shadows (diagnostics key on labels).
        label: `object-motion:${item.label ?? "item"}`,
        temporalObjectKey: inputs.objectKey,
        ...(item.drawRange && !point ? { drawRange: item.drawRange } : {}),
        ...(item.modelMatrix ? { modelMatrix: item.modelMatrix } : {}),
        ...(instances ? { instanceTransforms: instances, instanceAttributes: coverage?.instance ? [...columns, coverage.instance] : columns } : {}),
        ...(item.instanceCount !== undefined ? { instanceCount: item.instanceCount } : {})
      };
      draws.push({ item: motionItem, transparent, reactive: reactiveValue, parameters, coverage, point,
        features: { ...(skin ? { skin } : {}), ...(staticInstances ? { staticInstances } : {}) } });
    }
    let depthBinding: TextureBinding | undefined;
    // These targets own their depth, so a logarithmic frame's per-fragment encoding is not needed (nor written) here.
    const inOwnDepth = (draw: () => void): void => {
      if (device.getDepthConvention?.()?.mode === "logarithmic") withStandardDeviceDepth(device, draw); else draw();
    };
    const execute = (items: readonly RenderItem[]): void => {
      if (items.length === 0) return;
      inOwnDepth(() => { new ForwardPass({ items, shaderLibrary: library }).execute({ device, width, height }); });
    };
    const withMaterial = (draw: MotionDraw, pass: number, overlay: boolean): RenderItem => {
      let shaderKey = SHADER_NAME;
      const deformed = draw.parameters.u_a3dMotionDeformed === 1;
      const instanced = Boolean(draw.item.instanceTransforms);
      const coverage = draw.coverage;
      const point = draw.point === true;
      const features: ObjectMotionFeatures = { ...draw.features, overlay };
      if ((device.kind === "webgpu" && (deformed || instanced || point)) || coverage || overlay || features.skin || features.staticInstances) {
        shaderKey += `-${Number(deformed)}-${Number(instanced)}`;
        if (point) shaderKey += "-pt";
        if (features.skin) shaderKey += `-skin${features.skin}`;
        if (features.staticInstances) shaderKey += "-still";
        if (overlay) shaderKey += "-over";
        if (coverage) shaderKey += `-alpha${Number(coverage.vertex)}${Number(!!coverage.instance)}` +
          coverage.maps.map(map => `-${map.channel}${map.uv}`).join("");
        if (!library.has(shaderKey)) library.register(objectMotionShader(shaderKey, deformed, instanced, coverage, point, features));
      }
      const parameters = overlay ? { ...draw.parameters, u_a3dMotionDepth: depthBinding!, u_a3dMotionDepthSign: reversed ? -1 : 1 } : draw.parameters;
      const material = motionMaterial(pass, parameters, !overlay, !overlay, frame, width, height, inverseCurrent, shaderKey, coverage, features, "less-equal",
        // The scene's own draw of this surface is already in the depth buffer, from another vertex program.
        sceneDepth && !overlay ? { factor: -1, units: -4 } : undefined);
      materials.push(material);
      return { ...draw.item, material };
    };
    // Velocity: camera-only background first, then every opaque surface.
    const viewport = Float32Array.of(width, height), previousCamera = f32(camera.previous);
    let still: Record<string, UniformValue> = {};
    if (sceneDepth) {
      const inverse = invertMat4(camera.unjittered);
      const zeroToOne = device.getDepthConvention?.()?.projectionClipRange === "zero-to-one";
      still = {
        u_a3dMotionDepth: new TextureBinding({ name: "u_a3dMotionDepth", texture: sceneDepth.texture, sampler: PALETTE_SAMPLER, required: true }),
        u_a3dMotionDepthClip: Float32Array.from(zeroToOne ? [1, 0] : [2, -1]),
        // Folded in double precision, so distant worlds keep sub-pixel velocity.
        u_a3dMotionClipToPrevious: f32(multiplyMat4(camera.previous, inverse)),
        u_a3dMotionClipToPreviousView: f32(previousView ? multiplyMat4(previousView, inverse) : IDENTITY),
        u_a3dMotionExactDepth: previousView ? 1 : 0,
        // The far clear value of a reversed frame is 0.
        u_a3dMotionReactive: reversed ? 1 : 0
      };
    }
    device.setRenderTarget(velocity);
    device.clear([0, 0, 0, OBJECT_MOTION_NO_PREVIOUS_DEPTH]);
    const opaque = draws.filter((draw) => !draw.transparent);
    // One window: WebGPU submits the background and the rigid draws together.
    device.beginDrawBatch?.();
    try {
      inOwnDepth(() => drawBackground(device, sceneDepth !== undefined, { ...MOTION_DEFAULTS, ...still, u_a3dMotionPass: PASS_BACKGROUND, u_a3dMotionInverseCurrent: inverseCurrent,
        u_a3dMotionPreviousCamera: previousCamera, u_a3dMotionViewport: viewport, u_a3dMotionJitter: camera.jitter }));
      inOwnDepth(() => drawRigidMotion(device, velocity, rigid, sceneDepth !== undefined, joints));
    } finally { device.endDrawBatch?.(); }
    execute(opaque.map((draw) => withMaterial(draw, PASS_VELOCITY, false)));
    // Reactive: only content that marks history as unreliable draws, tested against the depth of the velocity pass.
    // Every other pixel keeps the clear value, so the scene is not drawn a second time.
    const marking = reactiveRead ? draws.filter((draw) => draw.reactive > 0) : [];
    if (reactiveRead) {
      device.setRenderTarget(reactive);
      device.clear([0, 0, 0, 1]);
    }
    if (marking.length > 0) {
      if (!velocity.depthTexture) throw new RenderDeviceError("Object motion needs a velocity target with a depth texture", "TEMPORAL_INVALID_INPUT", { label: velocity.label });
      depthBinding = new TextureBinding({ name: "u_a3dMotionDepth", texture: velocity.depthTexture, sampler: PALETTE_SAMPLER, required: true });
      execute(marking.map((draw) => withMaterial(draw, PASS_REACTIVE, true)));
    }
    return { materials, exactPreviousDepth: previousView !== undefined, unsupported: [...unsupported],
      velocityDraws: rigid.length + opaque.length, reactiveDraws: marking.length, deformedDraws };
  } catch (error) {
    for (const material of materials) {
      try { material.dispose(); } catch { /* Preserve the pass failure. */ }
    }
    throw error;
  } finally {
    if (!palettes) joints.dispose();
    for (const geometry of transient) {
      try { geometry.dispose(); } catch { /* Transient motion geometry is not retained. */ }
    }
  }
}
