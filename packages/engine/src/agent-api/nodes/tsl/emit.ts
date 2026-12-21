/**
 * SH-01 — GLSL 300 es emitter for the TSL subset. Produces an
 * `AuraCustomMaterialSpec` consumed by the existing `material.custom` path
 * (`compiler/customMaterial.ts`); that path is not modified.
 *
 * r187 parity (s12): the same tree is also lowered to WGSL (`emitWgsl.ts`) and
 * attached as the spec's `wgsl` twin, so the material draws on WebGPU as well.
 */

import type { AuraCustomMaterialSpec, AuraCustomUniformSpec } from "../types.js";
import {
  TslNode,
  blockHasReturn,
  constNode,
  dimOf,
  isIntScalar,
  isVec,
  scalarOf,
  tslError,
  toNode,
  vecOfScalar,
  type TslBlock,
  type TslBuiltinName,
  type TslInput,
  type TslOpName,
  type TslType,
  type TslStatement,
  isSamplerType
} from "./ir.js";
import type { AuraMaterialRenderOptions } from "../materialRenderOptions.js";
import type { Renderer } from "@aura3d/rendering";
import { applyNodesHandler } from "./nodesCompiler.js";
import { assertRegisteredCall } from "./operations.js";
import { isGraphFailure } from "../../materials/graphAdapter.js";
import { validateNodeSlots, hasLightingSlots, hasGraphStageSlots, migrateTslShaderGraph, migrateTslTree, shaderGraphMaterial, type ShaderGraphMaterialOptions } from "../shaderGraph.js";
import { lowerLitTslStages } from "./litStages.js";
import { MaterialPropertyInStatement, MaterialPropertyTable, isMaterialProperty, readsBuiltin, substituteMaterialProperties } from "./materialProperties.js";

const GRAPH_PROGRAM_BUILTINS: ReadonlySet<string> = new Set(["instanceMatrix", "instanceColor", "tangentGeometry"]);
import { emitTslWgsl } from "./emitWgsl.js";
import { hoistImplicitSamples, invalidateMutable, leaveBlock } from "./sampling.js";
import { pairedExpression } from "./pairedExpression.js";
import { tslHelperDeclarations, type TslHelperName } from "./helpers.js";
import { DEPTH_REMAPPED_WGSL_VERTEX, DEPTH_REMAPPED_WORLD_WGSL_VERTEX } from "../../materials/customSpec.js";

export interface TslMaterialNodeOptions {
  readonly lightingModel?: import("@aura3d/rendering/shader-graph").ShaderGraphDocument["lightingModel"];
  readonly specularNode?: TslInput;
  readonly shininessNode?: TslInput;
  readonly rampNode?: TslInput;
  readonly thicknessNode?: TslInput;
  readonly distortionNode?: TslInput;
  readonly scaleNode?: TslInput;
  readonly powerNode?: TslInput;
  readonly attenuationNode?: TslInput;
  readonly scatteringColorNode?: TslInput;
  readonly clearcoatNode?: TslInput;
  /** Unit world-space normal of the clearcoat layer. */
  readonly clearcoatNormalNode?: TslInput;
  /** World-space tangent before the rotation, orthogonalized against the surface normal. */
  readonly anisotropyTangentNode?: TslInput;
  /** Rotation in radians around the surface normal. */
  readonly anisotropyRotationNode?: TslInput;
  /** Refractive index of the thin film, independent of substrate IOR. */
  readonly iridescenceIORNode?: TslInput;
  /** Spectral refraction spread. Only a transmitting surface samples the backdrop. */
  readonly dispersionNode?: TslInput;
  readonly clearcoatRoughnessNode?: TslInput;
  readonly transmissionNode?: TslInput;
  readonly iorNode?: TslInput;
  readonly sheenNode?: TslInput;
  readonly sheenColorNode?: TslInput;
  readonly sheenRoughnessNode?: TslInput;
  readonly iridescenceNode?: TslInput;
  readonly iridescenceThicknessNode?: TslInput;
  readonly anisotropyNode?: TslInput;
  readonly specularIntensityNode?: TslInput;
  readonly specularColorNode?: TslInput;
  readonly diffuseTransmissionNode?: TslInput;
  readonly diffuseTransmissionColorNode?: TslInput;
  readonly attenuationColorNode?: TslInput;
  readonly attenuationDistanceNode?: TslInput;
  /** Diameter in CSS pixels before attenuation, evaluated once per points draw. */
  readonly pointSizeNode?: TslInput;
  /** Billboard angle in radians, evaluated once per sprite draw. */
  readonly spriteRotationNode?: TslInput;
  /** Shadow receiver opacity multiplier in [0,1], applied to directional occlusion. */
  readonly shadowVisibilityNode?: TslInput;
  readonly colorNode?: TslInput;
  readonly emissiveNode?: TslInput;
  readonly opacityNode?: TslInput;
  readonly positionNode?: TslInput;
  /** Shading normal in world space. Setting it makes the material a lit metallic-roughness one that reads the scene lights. */
  readonly normalNode?: TslInput;
  /** Roughness in 0..1. Setting it makes the material a lit one (see `normalNode`). */
  readonly roughnessNode?: TslInput;
  /** Metalness in 0..1. Setting it makes the material a lit one (see `normalNode`). */
  readonly metalnessNode?: TslInput;
  /**
   * Ambient occlusion in 0..1 (three.js `aoNode`). Multiplies the indirect light only: hemisphere/ambient, the
   * environment's diffuse and specular radiance, and the clearcoat's environment reflection. Direct lights are not
   * occluded. Setting it makes the material lit.
   */
  readonly aoNode?: TslInput;
  /**
   * Environment radiance (vec3, linear) that replaces the scene environment for image-based lighting (three.js
   * `envNode`): it is used as the incoming radiance for the diffuse irradiance and for the specular (and clearcoat)
   * reflection, in place of the environment map, probes and light volume. Build a reflection lookup yourself, for
   * example from `tsl.reflect(tsl.positionWorld.sub(tsl.cameraPosition).normalize(), tsl.normalWorld)`.
   * Setting it makes the material lit.
   */
  readonly envNode?: TslInput;
  /**
   * Per-fragment light filter (vec3, linear, clamped at 0). Every direct light's radiance (directional, point, spot)
   * is multiplied by it before shading; `[0, 0, 0]` leaves only indirect light, `[1, 0.5, 0.5]` tints every light.
   * This is the lit node material's form of three.js `lightsNode`, which selects lights: Aura3D lights are scene
   * nodes, so the slot scales their contribution per fragment instead. Setting it makes the material lit.
   */
  readonly lightsNode?: TslInput;
  /**
   * Strength of the received shadow in 0..1 (three.js `shadowNode`): each light's shadow visibility becomes
   * `mix(1, visibility, shadowNode)`, so 0 ignores every shadow map and 1 (the default) applies them fully.
   * Setting it makes the material lit.
   */
  readonly shadowNode?: TslInput;
  /**
   * The final colour (vec3 or vec4) after lighting, emission and opacity (three.js `outputNode`). Read the lit result
   * with `tsl.output` (vec4, alpha in `.a`); a vec3 result keeps the lit alpha. Scene fog, when on, is applied before
   * it. Works on lit and unlit node materials.
   */
  readonly outputNode?: TslInput;
  /**
   * The whole fragment colour (vec3 or vec4), replacing lighting and `colorNode` alike (three.js `fragmentNode`). It
   * is `outputNode` without reading `tsl.output`; set one of the two, not both.
   */
  readonly fragmentNode?: TslInput;
  /**
   * The clip-space position (vec4) of each vertex, replacing the camera projection (three.js `vertexNode`). For
   * example `tsl.cameraProjectionMatrix.mul(tsl.cameraViewMatrix).mul(tsl.modelWorldMatrix).mul(tsl.vec4(p, 1))`.
   * `positionNode` still sets the surface position that lighting, clipping and the varyings use. On WebGPU the clip z
   * is remapped the same way as the default projection. The material casts its shadow through the same expression.
   */
  readonly vertexNode?: TslInput;
  /**
   * Fragment depth in 0..1 (window depth, three.js `depthNode`), written with `gl_FragDepth` / `@builtin(frag_depth)`
   * in the forward pass and in the shadow / depth pass, where the caster writes the same expression evaluated in the
   * light's view (so a constant depth is the same normalized value in both). It disables early depth testing for
   * the draw.
   */
  readonly depthNode?: TslInput;
  /**
   * The refracted scene colour behind a transmissive surface (vec3, linear; three.js `backdropNode`), replacing the
   * sample of the captured backdrop. Requires `transmissionNode`; the transmission, Fresnel and Beer-Lambert volume
   * attenuation (`thicknessNode`, `attenuationColorNode`, `attenuationDistanceNode`) still apply. With
   * `dispersionNode`, each colour channel of the backdrop is attenuated along its own spectral band's refraction ray.
   */
  readonly backdropNode?: TslInput;
  /** Discard fragments whose final alpha is below this value (three `alphaTest`). */
  readonly alphaTest?: number;
  /** Both languages are always emitted; `"wgsl"` only states that the material is meant for the WebGPU back end. */
  readonly backend?: "glsl" | "wgsl";
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly depthTest?: boolean;
  readonly side?: "front" | "back" | "double";
  readonly blending?: "normal" | "additive" | "subtractive" | "multiply" | "custom";
  readonly fog?: boolean;
  /** Depth comparison (three.js `depthFunc`). See `AuraMaterialRenderOptions`. */
  readonly depthFunc?: AuraMaterialRenderOptions["depthFunc"];
  /** Polygon offset against z-fighting (three.js `polygonOffset`). */
  readonly polygonOffset?: AuraMaterialRenderOptions["polygonOffset"];
  /** Colour channel write mask (three.js `colorWrite`). */
  readonly colorWrite?: AuraMaterialRenderOptions["colorWrite"];
  /** Stencil state (three.js `stencil*`). */
  readonly stencil?: AuraMaterialRenderOptions["stencil"];
  /** Blend equation (three.js `blendEquation`). */
  readonly blendEquation?: AuraMaterialRenderOptions["blendEquation"];
  /** Which faces cast shadows (three.js `shadowSide`). */
  readonly shadowSide?: AuraMaterialRenderOptions["shadowSide"];
  /** Preprocessor defines for the GLSL stages. WGSL has no preprocessor, so they have no effect on the WebGPU back end. */
  readonly defines?: Readonly<Record<string, string | number | boolean>>;
  /**
   * Cast the shadow of the displaced shape. With `true`, the shadow pass runs this material's own vertex stage, so a
   * `positionNode` moves the shadow as well as the surface, on both back ends. Absent or `false` (the default, and
   * the behaviour before this option existed): the shadow is that of the undisplaced geometry. Whether the object
   * casts a shadow at all is still its own `castShadow`. A lit node material (`normalNode`, `roughnessNode` or
   * `metalnessNode` set) already casts its displaced shadow and ignores this option.
   *
   * @example
   * import { material, primitives, tsl } from "@aura3d/engine";
   *
   * const swollen = material.node({
   *   colorNode: tsl.vec3(1, 0.4, 0.1),
   *   positionNode: tsl.positionLocal.mul(1.6),
   *   castShadow: true
   * });
   * primitives.sphere({ material: swollen, castShadow: true });
   */
  readonly castShadow?: boolean;
}

export interface TslCompiledUniform { readonly name: string; readonly type: TslType; readonly specType: string; }
export interface TslCompileResult {
  readonly spec: AuraCustomMaterialSpec;
  readonly vertex: string;
  readonly fragment: string;
  readonly uniforms: readonly TslCompiledUniform[];
  /**
   * The WGSL twin of `vertex` and `fragment`, as attached to `spec.wgsl`. `vertex` is empty when the graph needs no
   * vertex work (the material then keeps the default vertex stage). `tsl.compile` always sets it; the field is optional
   * in the type so a `TslCompileResult` written against 5.7 (which has no WGSL twin) stays valid.
   *
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * const { wgsl } = tsl.compile({ colorNode: tsl.vec3(tsl.uv(), 0) });
   * console.log(wgsl?.fragment); // "@fragment fn fs_main(input: TslVaryings) -> @location(0) vec4<f32> { ... }"
   */
  readonly wgsl?: { readonly vertex: string; readonly fragment: string };
}

const GLSL_TYPE: Readonly<Record<TslType, string>> = {
  float: "float", int: "int", uint: "uint", bool: "bool",
  vec2: "vec2", vec3: "vec3", vec4: "vec4",
  ivec2: "ivec2", ivec3: "ivec3", ivec4: "ivec4",
  uvec2: "uvec2", uvec3: "uvec3", uvec4: "uvec4",
  bvec2: "bvec2", bvec3: "bvec3", bvec4: "bvec4",
  sampler2D: "sampler2D", samplerCube: "samplerCube", sampler3D: "sampler3D", mat2: "mat2", mat3: "mat3", mat4: "mat4"
};
const GLSL_NAME: Partial<Record<TslOpName, string>> = {
  atan2: "atan",
  // `round` is ties-to-even so it agrees with WGSL `round` (GLSL `round` leaves ties to the implementation).
  inverseSqrt: "inversesqrt", round: "roundEven", faceForward: "faceforward"
};
const BIT_INFIX: Partial<Record<TslOpName, string>> = { bitAnd: "&", bitOr: "|", bitXor: "^", shiftLeft: "<<", shiftRight: ">>" };
const DERIVATIVES: ReadonlySet<TslOpName> = new Set(["dFdx", "dFdy", "fwidth"]);
const INFIX: Partial<Record<TslOpName, string>> = {
  add: "+", sub: "-", mul: "*", div: "/",
  lessThan: "<", greaterThan: ">", lessThanEqual: "<=", greaterThanEqual: ">=", equal: "==", notEqual: "!=", and: "&&", or: "||"
};
const VARYING: Readonly<Record<"positionLocal" | "positionWorld" | "normalLocal" | "normalWorld" | "uv" | "uv1" | "uv2" | "uv3" | "instanceIndex" | "vertexIndex" | "vertexColor", { readonly name: string; readonly type: TslType; readonly flat?: boolean }>> = {
  positionLocal: { name: "vTslPositionLocal", type: "vec3" },
  positionWorld: { name: "vTslPositionWorld", type: "vec3" },
  normalLocal: { name: "vTslNormalLocal", type: "vec3" },
  normalWorld: { name: "vTslNormalWorld", type: "vec3" },
  uv: { name: "vTslUv", type: "vec2" },
  uv2: { name: "vTslUv2", type: "vec2" },
  uv3: { name: "vTslUv3", type: "vec2" },
  instanceIndex: { name: "vTslInstance", type: "float" },
  vertexIndex: { name: "vTslVertexIndex", type: "float", flat: true },
  uv1: { name: "vTslUv1", type: "vec2" },
  vertexColor: { name: "vTslColor", type: "vec4" }
};
/** Built-ins that read the same uniform in either stage. */
const GLSL_FRAME_BUILTIN: Partial<Record<TslBuiltinName, string>> = {
  time: "uTime", cameraPosition: "cameraPosition", modelWorldMatrix: "modelMatrix", modelNormalMatrix: "normalMatrix",
  cameraViewMatrix: "viewMatrix", cameraProjectionMatrix: "projectionMatrix", screenSize: "uResolution"
};
/** Engine vertex attributes a node material can read beyond position, normal and the first UV set. */
export const TSL_EXTRA_ATTRIBUTES = {
  uv3: { name: "a_uv3", type: "vec2" },
  uv2: { name: "a_uv2", type: "vec2" },
  uv1: { name: "a_uv1", type: "vec2" },
  vertexColor: { name: "a_color", type: "vec4" }
} as const;

export function formatFloat(value: number): string {
  if (!Number.isFinite(value)) tslError("invalid-tsl-graph", "non-finite number in shader literal");
  const text = Object.is(value, -0) ? "0.0" : Number.isInteger(value) && Math.abs(value) < 1e15 ? `${value}.0` : String(value);
  return value < 0 ? `(${text})` : text;
}

const SIMPLE = /^[A-Za-z_]\w*(?:\.[xyzw]{1,4})?$|^\(?-?[\d.e+-]+u?\)?$/;
const atom = (expr: string): string => (SIMPLE.test(expr) ? expr : `(${expr})`);

function literal(type: TslType, value: readonly number[]): string {
  if (type === "int") return String(Math.trunc(value[0]!)).replace(/^-(\d+)$/, "(-$1)");
  if (type === "uint") return `${Math.trunc(value[0]!) >>> 0}u`;
  if (type === "bool") return value[0] ? "true" : "false";
  if (type === "float") return formatFloat(value[0]!);
  if (type.startsWith("ivec")) return `${GLSL_TYPE[type]}(${value.map((v) => String(Math.trunc(v))).join(", ")})`;
  if (type.startsWith("uvec")) return `${GLSL_TYPE[type]}(${value.map((v) => `${Math.trunc(v) >>> 0}u`).join(", ")})`;
  if (type.startsWith("bvec")) return `${GLSL_TYPE[type]}(${value.map((v) => (v ? "true" : "false")).join(", ")})`;
  return `${GLSL_TYPE[type]}(${value.map(formatFloat).join(", ")})`;
}

function zeroLiteral(type: TslType): string {
  if (type === "int") return "0";
  if (type === "uint") return "0u";
  if (type === "bool") return "false";
  if (type === "float") return "0.0";
  if (type.startsWith("ivec")) return `${GLSL_TYPE[type]}(0)`;
  if (type.startsWith("uvec")) return `${GLSL_TYPE[type]}(0u)`;
  if (type.startsWith("bvec")) return `${GLSL_TYPE[type]}(false)`;
  return `${GLSL_TYPE[type]}(0.0)`;
}

interface UniformRecord { readonly name: string; readonly type: TslType; readonly specType: string; readonly value: unknown; }

/** Maps a built-in to stage source for a host program (the lit graph program); undefined keeps the default lowering. */
export type TslBuiltinResolver = (name: TslBuiltinName, stage: "vertex" | "fragment") => string | undefined;
/** Maps an operation to host-program source (given its argument expressions); undefined keeps the default lowering. */
export type TslOpResolver = (name: TslOpName, args: readonly string[], stage: "vertex" | "fragment") => string | undefined;

export class Program {
  /** `prefix` is prepended to every uniform's shader name (the lit graph program names its resources `auraGraph_resource_<name>`). */
  /** `paddedMat3`: mat3 uniforms live in padded mat4 slots (material.custom); the graph program declares real mat3s. */
  constructor(private readonly prefix = "", readonly paddedMat3 = true) {}
  readonly uniforms = new Map<TslNode, UniformRecord>();
  readonly names = new Map<string, TslNode>();
  readonly fragmentVaryings = new Set<keyof typeof VARYING>();
  /** `varying(node)` nodes the fragment stage reads, in first-use order, with the name each is carried under. */
  readonly customVaryings = new Map<TslNode, string>();
  /** Extra engine attributes the vertex stage reads (`a_uv1`, `a_color`). */
  usesInstanceIndex = false;
  readonly extraAttributes = new Set<keyof typeof TSL_EXTRA_ATTRIBUTES>();
  private autoUniform = 0;
  private autoSampler = 0;

  register(node: TslNode): string {
    const known = this.uniforms.get(node);
    if (known) return this.prefix + known.name;
    if (node.data.k !== "uniform") return tslError("invalid-tsl-graph", "internal: not a uniform node");
    const data = node.data;
    const name = data.name ?? (isSamplerType(node.type) ? `tslMap${this.autoSampler++}` : `tslUniform${this.autoUniform++}`);
    const other = this.names.get(name);
    if (other && other !== node) tslError("invalid-tsl-graph", `two different uniform nodes are both named "${name}"; give each a unique name`);
    this.names.set(name, node);
    this.uniforms.set(node, { name, type: node.type, specType: data.specType, value: data.value });
    return this.prefix + name;
  }
}

export class StageEmitter {
  private lines: string[] = [];
  private depth = 1;
  private readonly scopes: Map<TslNode, string>[] = [new Map()];
  private temp = 0;
  private varCounter = 0;
  private readonly names = new Map<TslNode, string>();
  private readonly returnTargets: Array<{ readonly varName: string; readonly doneName: string; readonly type: TslType; loopDepth: number }> = [];
  /** Shader functions this stage calls (declared ahead of `main`). */
  readonly helpers = new Set<TslHelperName>();

  constructor(private readonly program: Program, private readonly stage: "vertex" | "fragment", private readonly trace?: Map<string, TslNode>, private readonly resolveBuiltin?: TslBuiltinResolver, private readonly resolveOp?: TslOpResolver,
    private readonly properties?: MaterialPropertyTable) {}

  get body(): readonly string[] { return this.lines; }
  line(text: string): void { this.lines.push(`${"  ".repeat(this.depth)}${text}`); }

  private lookup(node: TslNode): string | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const hit = this.scopes[i]!.get(node);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }

  private remember(node: TslNode, expr: string): string {
    this.scopes[this.scopes.length - 1]!.set(node, expr);
    return expr;
  }

  private materialize(node: TslNode, expr: string): string {
    const name = `t${this.temp++}`;
    this.trace?.set(name, node);
    this.line(`${GLSL_TYPE[node.type]} ${name} = ${expr};`);
    return this.remember(node, name);
  }

  coerce(expr: string, from: TslType, to: TslType): string {
    if (from === to) return expr;
    const fromScalar = scalarOf(from);
    const toScalar = scalarOf(to);
    if (dimOf(from) === 1 && dimOf(to) === 1) return `${GLSL_TYPE[to]}(${expr})`;
    if (dimOf(from) === 1 && isVec(to)) {
      const converted = fromScalar === toScalar ? expr : `${GLSL_TYPE[toScalar]}(${expr})`;
      return `${GLSL_TYPE[to]}(${converted})`;
    }
    if (isVec(from) && isVec(to) && dimOf(from) === dimOf(to)) return `${GLSL_TYPE[to]}(${expr})`;
    return tslError("tsl-type-mismatch", `cannot convert ${from} to ${to}`);
  }

  private genTarget(args: readonly TslNode[]): TslType {
    const vec = args.find((arg) => isVec(arg.type));
    return vec ? vec.type : "float";
  }

  expr(node: TslNode): string {
    const hit = this.lookup(node);
    if (hit !== undefined) return hit;
    const d = node.data;
    switch (d.k) {
      case "const": return literal(node.type, d.value);
      case "builtin": return this.builtin(node, d.name);
      // A mat3 uniform is stored in a padded mat4 slot (see compiler/customMaterial.ts).
      case "uniform": return this.program.paddedMat3 && node.type === "mat3" && (d as { specType: string }).specType === "mat3" ? `mat3(${this.program.register(node)})` : this.program.register(node);
      case "swizzle": return `${atom(this.expr(d.src))}.${d.comps}`;
      case "op": return this.materialize(node, this.opExpr(node, d.op, d.args));
      case "construct": {
        const targetScalar = scalarOf(node.type);
        const parts = d.args.map((arg) => {
          const e = this.expr(arg);
          const argScalar = scalarOf(arg.type);
          if (argScalar === targetScalar) return e;
          const targetArgType = vecOfScalar(targetScalar, dimOf(arg.type));
          return `${GLSL_TYPE[targetArgType]}(${e})`;
        });
        return this.materialize(node, `${GLSL_TYPE[node.type]}(${parts.join(", ")})`);
      }
      case "matrix": {
        // GLSL builds a matrix from a diagonal value, from columns, from scalars and from a larger matrix alike.
        const parts = d.args.map((arg) => (isIntScalar(arg.type) ? `float(${this.expr(arg)})` : this.expr(arg)));
        return this.materialize(node, `${GLSL_TYPE[node.type]}(${parts.join(", ")})`);
      }
      case "varying": {
        if (this.stage === "vertex") return this.expr(d.src);
        let name = this.program.customVaryings.get(node);
        if (!name) {
          name = `vTslVarying${this.program.customVaryings.size}`;
          this.program.customVaryings.set(node, name);
        }
        return name;
      }
      case "texture": {
        const inputs = `${this.expr(d.sampler)}, ${this.expr(d.uv)}`;
        if (d.level) return this.materialize(node, `textureLod(${inputs}, ${this.expr(d.level)})`);
        if (d.gradients) {
          if (this.stage !== "fragment") tslError("invalid-tsl-graph", "gradient sampling requires the fragment stage");
          return this.materialize(node, `textureGrad(${inputs}, ${this.expr(d.gradients[0])}, ${this.expr(d.gradients[1])})`);
        }
        if (this.stage === "fragment" && this.depth !== 1) tslError("invalid-tsl-graph", "a control-dependent UV needs explicit level or gradients");
        return this.materialize(node, this.stage === "vertex" ? `textureLod(${inputs}, 0.0)` : `texture(${inputs})`);
      }
      case "textureQuery": {
        const sampler = this.expr(d.sampler);
        const level = `int(${this.expr(d.level)})`;
        if (d.query === "size") return this.materialize(node, `textureSize(${sampler}, ${level})`);
        return this.materialize(node, `texelFetch(${sampler}, ${this.expr(d.coord!)}, ${level})`);
      }
      case "element": {
        const index = this.expr(d.index);
        const idx = d.index.type === "int" ? index : `int(${index})`;
        const elements = d.array.elements.map((element) => this.expr(element));
        let chain = elements[elements.length - 1]!;
        for (let i = elements.length - 2; i >= 0; i--) chain = `(${idx} == ${i} ? ${elements[i]} : ${chain})`;
        return this.materialize(node, chain);
      }
      case "var":
      case "loopIndex": {
        const name = this.names.get(node);
        if (!name) return tslError("invalid-tsl-graph", "a variable is used outside the block that declared it");
        return name;
      }
      case "call": {
        assertRegisteredCall(node);
        if (d.native) return this.materialize(node, pairedExpression(d.native, this.stage, "glsl", d.args.map(arg => this.expr(arg))));
        // Call-site semantics: arguments are evaluated before the body, so a texture or other
        // expensive argument is computed once outside any loop/branch the body contains.
        for (const arg of d.args) this.expr(arg);
        if (this.stage === "fragment" && this.depth === 1) hoistImplicitSamples(d.block, (sample) => this.expr(sample));
        if (blockHasReturn(d.block)) {
          const varName = `tslRet${this.varCounter++}`;
          const doneName = `tslRetDone${this.varCounter++}`;
          this.line(`${GLSL_TYPE[node.type]} ${varName} = ${zeroLiteral(node.type)};`);
          this.line(`bool ${doneName} = false;`);
          this.returnTargets.push({ varName, doneName, type: node.type, loopDepth: 0 });
          try {
            this.statements(d.block);
            if (!d.block.some((stmt) => stmt.s === "return")) {
              this.line(`if (!${doneName}) {`);
              this.depth++;
              this.scopes.push(new Map());
              const fallback = this.coerce(this.expr(d.result), d.result.type, node.type);
              this.line(`${varName} = ${fallback};`);
              this.scopes.pop();
              this.depth--;
              this.line("}");
            }
          } finally {
            this.returnTargets.pop();
            leaveBlock(d.block, this.names);
          }
          invalidateMutable(this.scopes);
          return this.remember(node, varName);
        }
        this.statements(d.block);
        const result = this.expr(d.result);
        leaveBlock(d.block, this.names);
        return this.remember(node, result);
      }
    }
  }

  private builtin(node: TslNode, name: TslBuiltinName): string {
    if (isMaterialProperty(name)) {
      if (!this.properties) return tslError("invalid-tsl-graph", `${name} reads a node material slot and is only available in a material`);
      return this.properties.resolve(name, (value) => this.expr(value), () => this.expr(new TslNode("vec3", { k: "builtin", name: "normalWorld" })));
    }
    const resolved = this.resolveBuiltin?.(name, this.stage);
    if (resolved !== undefined) return name === "normalWorld" && this.stage === "fragment" ? this.materialize(node, resolved) : resolved;
    if (name === "materialOutput") tslError("invalid-tsl-graph", "tsl.output (the lit colour) can only be read by outputNode");
    if (name.startsWith("scene")) throw new NeedsSceneBindings();
    const frame = GLSL_FRAME_BUILTIN[name];
    if (frame) return frame;
    if (name === "depth" || name === "screenCoordinate" || name === "frontFacing") {
      if (this.stage === "vertex") tslError("invalid-tsl-graph", `${name} exists per fragment only: it cannot be used in positionNode or inside varying()`);
      if (name === "depth") return "gl_FragCoord.z";
      if (name === "frontFacing") return "gl_FrontFacing";
      // Pixels from the top-left corner, y down, on both back ends (GLSL window coordinates have y up).
      return this.materialize(node, "vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y)");
    }
    if (name === "uv3" || name === "uv2" || name === "uv1" || name === "vertexColor") {
      if (this.stage === "vertex") {
        this.program.extraAttributes.add(name);
        return TSL_EXTRA_ATTRIBUTES[name].name;
      }
      this.program.fragmentVaryings.add(name);
      return VARYING[name].name;
    }
    if (this.stage === "vertex") {
      if (name === "instanceIndex") { this.program.usesInstanceIndex = true; return "(u_a3dInstanceBase + float(gl_InstanceID))"; }
      if (name === "vertexIndex") return "float(gl_VertexID)";
      if (name === "positionLocal") return "position";
      if (name === "normalLocal") return "normal";
      if (name === "uv") return "uv";
      if (name === "positionWorld") return this.materialize(node, "(modelMatrix * vec4(position, 1.0)).xyz");
      return this.materialize(node, "normalize(normalMatrix * normal)");
    }
    const key = name as keyof typeof VARYING;
    this.program.fragmentVaryings.add(key);
    if (name === "normalWorld") return this.materialize(node, `normalize(${VARYING.normalWorld.name})`);
    return VARYING[key].name;
  }

  private opExpr(node: TslNode, name: TslOpName, args: readonly TslNode[]): string {
    if (this.resolveOp && (name === "lightProbeGrid" || name === "viewportColor")) {
      const hosted = this.resolveOp(name, args.map((arg) => this.expr(arg)), this.stage);
      if (hosted !== undefined) return hosted;
    }
    if (name === "lightProbeGrid" || name === "viewportColor") throw new NeedsSceneBindings();
    const infix = INFIX[name];
    if (infix) {
      if (name === "and" || name === "or") return `(${this.expr(args[0]!)} ${infix} ${this.expr(args[1]!)})`;
      const mixed = args[0]!.type !== args[1]!.type && args.every((arg) => arg.type === "int" || arg.type === "uint" || arg.type === "float");
      const sides = args.map((arg) => {
        const e = this.expr(arg);
        const promote = isIntScalar(arg.type) && (mixed || (scalarOf(node.type) === "float" && node.type !== "bool"));
        return promote ? `float(${e})` : e;
      });
      return `(${sides[0]} ${infix} ${sides[1]})`;
    }
    const bit = BIT_INFIX[name];
    if (bit) return `(${this.expr(args[0]!)} ${bit} ${this.expr(args[1]!)})`;
    if (DERIVATIVES.has(name)) this.assertDerivativeAllowed(name);
    switch (name) {
      case "transpose": case "determinant": case "inverse": return `${name}(${this.expr(args[0]!)})`;
      case "floatBitsToInt": case "intBitsToFloat": case "floatBitsToUint": case "uintBitsToFloat":
      case "packHalf2x16": case "unpackHalf2x16": case "packSnorm2x16": case "unpackSnorm2x16":
      case "packUnorm2x16": case "unpackUnorm2x16":
        return `${name}(${this.expr(args[0]!)})`;
      case "packUnorm4x8": this.helpers.add("packUnorm4x8"); return `tslPackUnorm4x8(${this.expr(args[0]!)})`;
      case "unpackUnorm4x8": this.helpers.add("unpackUnorm4x8"); return `tslUnpackUnorm4x8(${this.expr(args[0]!)})`;
      case "packSnorm4x8": this.helpers.add("packSnorm4x8"); return `tslPackSnorm4x8(${this.expr(args[0]!)})`;
      case "unpackSnorm4x8": this.helpers.add("unpackSnorm4x8"); return `tslUnpackSnorm4x8(${this.expr(args[0]!)})`;
      case "countOneBits": {
        const helper = args[0]!.type === "uint" ? "countOneBitsU" : "countOneBitsI";
        this.helpers.add(helper);
        return `tsl${helper[0]!.toUpperCase()}${helper.slice(1)}(${this.expr(args[0]!)})`;
      }
      case "countLeadingZeros": {
        const helper = args[0]!.type === "uint" ? "countLeadingZerosU" : "countLeadingZerosI";
        this.helpers.add(helper);
        return `tsl${helper[0]!.toUpperCase()}${helper.slice(1)}(${this.expr(args[0]!)})`;
      }
      case "countTrailingZeros": {
        const helper = args[0]!.type === "uint" ? "countTrailingZerosU" : "countTrailingZerosI";
        this.helpers.add(helper);
        return `tsl${helper[0]!.toUpperCase()}${helper.slice(1)}(${this.expr(args[0]!)})`;
      }
      case "bitNot": return `(~${atom(this.expr(args[0]!))})`;
      case "modInt":
        this.helpers.add("modInt");
        return `tslModInt(${this.expr(args[0]!)}, ${this.expr(args[1]!)})`;
      case "hash":
        this.helpers.add("hash");
        return `tslHash(${this.coerce(this.expr(args[0]!), args[0]!.type, "float")})`;
      case "refract": {
        const eta = this.coerce(this.expr(args[2]!), args[2]!.type, "float");
        return `refract(${this.expr(args[0]!)}, ${this.expr(args[1]!)}, ${eta})`;
      }
      case "not": return `(!${atom(this.expr(args[0]!))})`;
      case "negate": return `(-${atom(this.expr(args[0]!))})`;
      case "oneMinus": return `(1.0 - ${atom(this.coerce(this.expr(args[0]!), args[0]!.type, node.type))})`;
      case "saturate": return `clamp(${this.coerce(this.expr(args[0]!), args[0]!.type, node.type)}, 0.0, 1.0)`;
      case "toFloat": return `float(${this.expr(args[0]!)})`;
      case "toInt": return `int(${this.expr(args[0]!)})`;
      case "toUint": return `uint(${this.expr(args[0]!)})`;
      case "select": {
        const cond = this.expr(args[0]!);
        const a = this.coerce(this.expr(args[1]!), args[1]!.type, node.type);
        const b = this.coerce(this.expr(args[2]!), args[2]!.type, node.type);
        return `(${cond} ? ${a} : ${b})`;
      }
      case "length": case "dot": case "distance": {
        const target = this.genTarget(args);
        const parts = args.map((arg) => this.coerce(this.expr(arg), arg.type, target));
        return `${name}(${parts.join(", ")})`;
      }
      case "cross": return `cross(${this.expr(args[0]!)}, ${this.expr(args[1]!)})`;
      default: {
        const parts = args.map((arg) => this.coerce(this.expr(arg), arg.type, node.type));
        return `${GLSL_NAME[name] ?? name}(${parts.join(", ")})`;
      }
    }
  }

  /**
   * Screen-space derivatives exist in the fragment stage only, and WGSL accepts them only outside `If` and `Loop`
   * bodies. Both languages are emitted from one tree, so the rule is enforced for both.
   */
  private assertDerivativeAllowed(name: TslOpName): void {
    if (this.stage === "vertex") tslError("invalid-tsl-graph", `${name}() is a screen-space derivative and is only valid in the fragment stage (colorNode, emissiveNode, opacityNode), not in positionNode`);
    if (this.depth > 1) tslError("invalid-tsl-graph", `${name}() cannot be evaluated inside an If or Loop body (WGSL requires derivatives in uniform control flow); compute it before the block and use the result inside`);
  }

  statements(block: TslBlock): void {
    const retTarget = this.returnTargets[this.returnTargets.length - 1];
    let guardDepth = 0;
    for (let i = 0; i < block.length; i++) {
      const stmt = block[i]!;
      this.statement(stmt);
      if (stmt.s === "return") break;
      if (retTarget && blockHasReturn([stmt]) && i + 1 < block.length) {
        this.line(`if (!${retTarget.doneName}) {`);
        this.depth++;
        this.scopes.push(new Map());
        guardDepth++;
      }
    }
    while (guardDepth-- > 0) {
      this.scopes.pop();
      this.depth--;
      this.line("}");
    }
  }

  private nested(block: TslBlock): void {
    this.depth++;
    this.scopes.push(new Map());
    this.statements(block);
    leaveBlock(block, this.names);
    this.scopes.pop();
    this.depth--;
  }

  private statement(statement: TslStatement): void {
    switch (statement.s) {
      case "decl": {
        const node = statement.node;
        const init = (node.data as { init: TslNode }).init;
        const value = this.coerce(this.expr(init), init.type, node.type);
        const name = `tslv${this.varCounter++}`;
        this.line(`${GLSL_TYPE[node.type]} ${name} = ${value};`);
        this.names.set(node, name);
        break;
      }
      case "assign": {
        const name = this.names.get(statement.target);
        if (!name) return tslError("invalid-tsl-graph", "assign() target was declared in a block that is not in scope");
        const rhs = this.expr(statement.value);
        const fix = statement.op && isVec(statement.target.type) && statement.value.type === scalarOf(statement.target.type)
          ? rhs
          : this.coerce(rhs, statement.value.type, statement.target.type);
        this.line(`${name} ${statement.op ?? ""}= ${fix};`);
        invalidateMutable(this.scopes);
        break;
      }
      case "if": {
        const conds = statement.branches.map((branch) => this.expr(branch.cond));
        statement.branches.forEach((branch, i) => {
          this.line(i === 0 ? `if (${conds[i]}) {` : `} else if (${conds[i]}) {`);
          this.nested(branch.block);
        });
        if (statement.otherwise) {
          this.line("} else {");
          this.nested(statement.otherwise);
        }
        this.line("}");
        break;
      }
      case "loop": {
        const start = this.expr(statement.start);
        const end = this.expr(statement.end);
        const name = `tslLoopI${this.varCounter++}`;
        const retTarget = this.returnTargets[this.returnTargets.length - 1];
        this.names.set(statement.index, name);
        this.line(`for (int ${name} = ${start}; ${name} < ${end}; ${name}++) {`);
        invalidateMutable(this.scopes);
        if (retTarget) retTarget.loopDepth += 1;
        try {
          this.nested(statement.block);
        } finally {
          if (retTarget) retTarget.loopDepth -= 1;
          this.names.delete(statement.index);
        }
        this.line("}");
        if (retTarget && retTarget.loopDepth > 0 && blockHasReturn(statement.block)) {
          this.line(`if (${retTarget.doneName}) break;`);
        }
        break;
      }
      case "break":
        this.line("break;");
        break;
      case "continue":
        this.line("continue;");
        break;
      case "discard":
        if (this.stage !== "fragment") tslError("invalid-tsl-graph", "Discard() is only valid in the fragment stage");
        this.line("discard;");
        break;
      case "return": {
        const retTarget = this.returnTargets[this.returnTargets.length - 1];
        if (!retTarget) return tslError("tsl-statement-outside-fn", "Return() is only valid inside Fn()");
        if (statement.value) {
          const val = this.coerce(this.expr(statement.value), statement.value.type, retTarget.type);
          this.line(`${retTarget.varName} = ${val};`);
        }
        this.line(`${retTarget.doneName} = true;`);
        if (retTarget.loopDepth > 0) this.line("break;");
        invalidateMutable(this.scopes);
        break;
      }
    }
  }
}

function need(node: TslInput | undefined, label: string, allowed: readonly TslType[]): TslNode | undefined {
  if (node === undefined) return undefined;
  const converted = toNode(node);
  if (!allowed.includes(converted.type)) {
    tslError("tsl-type-mismatch", `${label} must be ${allowed.join(" or ")} (got ${converted.type})`);
  }
  return converted;
}

/** Compile a node-material description into a `material.custom` spec with paired GLSL and WGSL stages (and the generated sources). */
export function compileTslMaterial(options: TslMaterialNodeOptions, renderer?: Renderer): TslCompileResult {
  if (options.backend !== undefined && options.backend !== "glsl" && options.backend !== "wgsl") {
    tslError("invalid-tsl-graph", `Unknown nodes compiler backend ${String(options.backend)}`);
  }
  validateNodeSlots(options);
  if (options.pointSizeNode !== undefined || options.spriteRotationNode !== undefined) {
    tslError("tsl-unsupported-output", "Use material.node for native points and sprite draw controls");
  }
  if (options.outputNode !== undefined && options.fragmentNode !== undefined) {
    tslError("invalid-tsl-graph", "set either outputNode or fragmentNode: both replace the final colour");
  }
  const transformed = applyNodesHandler(options, renderer);
  if (transformed) return graphStages(options, transformed);
  // The per-instance matrix and the tangent attribute are inputs of the graph program's vertex stage (instanced
  // geometry folding, attribute marker), so a material reading them is built there even when it is unlit.
  const native = options.lightingModel !== undefined || hasLightingSlots(options) || hasGraphStageSlots(options) || readsBuiltin(options, GRAPH_PROGRAM_BUILTINS);
  if (!native) {
    // Preserve existing WebGPU graph keys. Unsupported unlit expressions such as
    // dynamic loops still have a paired direct emitter.
    if (options.backend === "wgsl") {
      try {
        return graphStages(options, migrateTslTree(options));
      } catch (error) {
        if (!isGraphFailure(error, "legacy-unsupported")) throw error;
      }
    }
    try {
      return compileDirect(options);
    } catch (error) {
      if (!(error instanceof NeedsSceneBindings)) throw error;
    }
  }
  let migrated: ShaderGraphMaterialOptions;
  try {
    migrated = migrateTslShaderGraph(substituteMaterialProperties(options));
  } catch (error) {
    if (error instanceof MaterialPropertyInStatement) {
      const lit = lowerLitTslStages(options);
      return graphStages(options, lit.migration, lit.external);
    }
    // Statements the serializable graph has no form for (dynamic loops, early returns, varyings, explicit-level
    // sampling, matrix truncation) or a graph too large for its node limit (MaterialX noise): emit the slot code
    // directly and splice it into the lit graph program (see litStages.ts).
    if (!isGraphFailure(error, "legacy-unsupported") && !isGraphFailure(error, "graph-limit")) throw error;
    const lit = lowerLitTslStages(options);
    return graphStages(options, lit.migration, lit.external);
  }
  return graphStages(options, migrated);
}

function graphStages(options: TslMaterialNodeOptions, migrated: ShaderGraphMaterialOptions, external?: Parameters<typeof shaderGraphMaterial>[1]): TslCompileResult {
  const spec = shaderGraphMaterial({ ...options, ...migrated }, external).custom;
  if (!spec) return tslError("tsl-unsupported-output", "A per-draw control has no shader stages");
  const uniforms = (migrated.graph.resources ?? []).map(resource => {
    const specType = resource.kind === "texture2d" || resource.kind === "texture3d" || resource.kind === "textureCube" ? resource.kind : resource.type!;
    const type = specType === "texture2d" ? "sampler2D" : specType === "texture3d" ? "sampler3D" : specType === "textureCube" ? "samplerCube"
      : specType === "f32" ? "float" : specType === "i32" ? "int" : specType;
    return { name: spec.uniformAliases?.[resource.name] ?? resource.name, specType, type: type as TslType };
  });
  return { spec, vertex: spec.glsl.vertex!, fragment: spec.glsl.fragment, uniforms,
    wgsl: { vertex: spec.wgsl!.vertex!, fragment: spec.wgsl!.fragment! } };
}

export class NeedsSceneBindings extends Error {}

export interface TslSourceTrace {
  readonly glsl: Map<string, TslNode>;
  readonly wgsl: Map<string, TslNode>;
}

export function compileDirect(options: TslMaterialNodeOptions, trace?: TslSourceTrace): TslCompileResult {
  if (options.alphaTest !== undefined && (!Number.isFinite(options.alphaTest) || options.alphaTest < 0 || options.alphaTest > 1)) {
    tslError("invalid-tsl-graph", "alphaTest must be a number in 0..1");
  }

  const color = need(options.colorNode, "colorNode", ["vec3", "vec4"]) ?? constNode("vec3", [1, 1, 1]);
  const emissive = need(options.emissiveNode, "emissiveNode", ["vec3"]);
  const opacity = need(options.opacityNode, "opacityNode", ["float"]);
  const position = need(options.positionNode, "positionNode", ["vec3"]);

  const program = new Program();
  const properties = new MaterialPropertyTable(options);

  // Fragment first: it discovers which varyings the vertex stage must write.
  const fe = new StageEmitter(program, "fragment", trace?.glsl, undefined, undefined, properties);
  const colorExpr = properties.within("colorNode", () => fe.expr(color));
  fe.line(`${color.type === "vec4" ? "vec4" : "vec3"} tslColor = ${colorExpr};`);
  fe.line("vec3 tslRgb = tslColor.rgb;");
  fe.line(`float tslAlpha = ${color.type === "vec4" ? "tslColor.a" : "1.0"};`);
  if (emissive) fe.line(`tslRgb += ${properties.within("emissiveNode", () => fe.expr(emissive))};`);
  if (opacity) fe.line(`tslAlpha *= ${properties.within("opacityNode", () => fe.expr(opacity))};`);
  if (options.alphaTest !== undefined && options.alphaTest > 0) fe.line(`if (tslAlpha < ${formatFloat(options.alphaTest)}) discard;`);
  fe.line("outColor = vec4(tslRgb, tslAlpha);");

  const varyings = [...program.fragmentVaryings].sort();
  const ve = new StageEmitter(program, "vertex", undefined, undefined, undefined, properties);
  const positionExpr = position ? properties.within("positionNode", () => ve.expr(position)) : "position";
  ve.line(`vec3 tslPosition = ${positionExpr};`);
  for (const key of varyings) {
    const target = VARYING[key].name;
    if (key === "positionLocal") ve.line(`${target} = tslPosition;`);
    else if (key === "positionWorld") ve.line(`${target} = (modelMatrix * vec4(tslPosition, 1.0)).xyz;`);
    else if (key === "normalLocal") ve.line(`${target} = normal;`);
    else if (key === "normalWorld") ve.line(`${target} = normalize(normalMatrix * normal);`);
    else if (key === "instanceIndex") ve.line(`${target} = u_a3dInstanceBase + float(gl_InstanceID);`);
    else if (key === "vertexIndex") ve.line(`${target} = float(gl_VertexID);`);
    else if (key === "uv3" || key === "uv2" || key === "uv1" || key === "vertexColor") {
      program.extraAttributes.add(key);
      ve.line(`${target} = ${TSL_EXTRA_ATTRIBUTES[key].name};`);
    }
    else ve.line(`${target} = uv;`);
  }
  for (const [node, name] of program.customVaryings) {
    const source = (node.data as { src: TslNode }).src;
    ve.line(`${name} = ${ve.expr(source)};`);
  }
  ve.line("gl_Position = modelViewProjectionMatrix * vec4(tslPosition, 1.0);");

  const needsVertex = position !== undefined || varyings.length > 0 || program.customVaryings.size > 0;
  const varyingDecls = (qualifier: "in" | "out"): string[] => [
    ...varyings.map((key) => `${VARYING[key].flat ? "flat " : ""}${qualifier} ${GLSL_TYPE[VARYING[key].type]} ${VARYING[key].name};`),
    ...[...program.customVaryings].map(([node, name]) => `${node.data.k === "varying" && node.data.interpolation === "flat" ? "flat " : ""}${qualifier} ${GLSL_TYPE[node.type]} ${name};`)
  ];
  // The marker names the engine attributes this stage reads, so a geometry without them fails with a named error on
  // both back ends (WebGL2 would read zeros; WebGPU would reject the pipeline).
  const extra = [...program.extraAttributes].sort();
  const attributeDecls = extra.length === 0 ? [] : [
    `// @aura3d-tsl-attributes:${extra.map((key) => TSL_EXTRA_ATTRIBUTES[key].name).join(",")}`,
    ...extra.map((key) => `in ${TSL_EXTRA_ATTRIBUTES[key].type} ${TSL_EXTRA_ATTRIBUTES[key].name};`)
  ];

  const fragment = [
    "out vec4 outColor;",
    ...varyingDecls("in"),
    ...tslHelperDeclarations(fe.helpers, "glsl"),
    "void main() {",
    ...fe.body,
    "}"
  ].join("\n");
  const vertex = needsVertex ? [...(program.usesInstanceIndex || varyings.includes("instanceIndex") ? ["uniform float u_a3dInstanceBase;"] : []), ...attributeDecls, ...varyingDecls("out"), ...tslHelperDeclarations(ve.helpers, "glsl"), "void main() {", ...ve.body, "}"].join("\n") : "";

  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  const compiled: TslCompiledUniform[] = [];
  for (const record of program.uniforms.values()) {
    uniforms[record.name] = record.value === undefined
      ? (record.specType as AuraCustomUniformSpec)
      : ({ type: record.specType, value: record.value } as AuraCustomUniformSpec);
    compiled.push({ name: record.name, type: record.type, specType: record.specType });
  }

  // The WGSL twin reuses the registry, so a uniform node has one name in both languages (all are registered by now).
  const wgsl = emitTslWgsl({ trace: trace?.wgsl, registry: program, color, emissive, opacity, position, alphaTest: options.alphaTest, fog: options.fog === true, properties });
  const wgslVertex = wgsl.vertexNeed === "own" ? wgsl.vertex : wgsl.vertexNeed === "world" ? DEPTH_REMAPPED_WORLD_WGSL_VERTEX : DEPTH_REMAPPED_WGSL_VERTEX;

  const spec: AuraCustomMaterialSpec = {
    glsl: needsVertex ? { vertex, fragment } : { fragment },
    // A graph with no vertex work still names a vertex stage: the depth-correct default (see its declaration).
    wgsl: { vertex: wgslVertex, fragment: wgsl.fragment },
    ...(Object.keys(uniforms).length > 0 ? { uniforms } : {}),
    ...(options.defines ? { defines: options.defines } : {}),
    ...(options.transparent !== undefined ? { transparent: options.transparent } : {}),
    ...(options.depthWrite !== undefined ? { depthWrite: options.depthWrite } : {}),
    ...(options.depthTest !== undefined ? { depthTest: options.depthTest } : {}),
    ...(options.side !== undefined ? { side: options.side } : {}),
    ...(options.blending !== undefined ? { blending: options.blending } : {}),
    ...(options.fog !== undefined ? { fog: options.fog } : {}),
    ...(options.castShadow !== undefined ? { castShadow: options.castShadow } : {})
  };
  return { spec, vertex, fragment, uniforms: compiled, wgsl: { vertex: wgsl.vertex, fragment: wgsl.fragment } };
}

/** Lower an expression against the fullscreen post ABI. The post runtime translates this
 * source to WGSL with its own binding layout and render-target coordinate convention. */
export function emitPostFragment(color: TslNode, resolve: (node: TslNode) => string | undefined): string {
  class PostEmitter extends StageEmitter {
    override expr(node: TslNode): string {
      const input = resolve(node);
      if (input !== undefined) return input;
      if (node.data.k === "builtin") {
        switch (node.data.name) {
          case "uv": return "v_uv";
          case "time": return "u_time";
          case "screenSize": return "(vec2(1.0) / u_texelSize)";
          case "screenCoordinate": return "(vec2(v_uv.x, 1.0 - v_uv.y) / u_texelSize)";
          default: return tslError("invalid-tsl-graph", `Post pass cannot access material builtin ${node.data.name}`);
        }
      }
      if (node.data.k === "varying" || node.data.k === "uniform" || node.data.k === "element") {
        return tslError("invalid-tsl-graph", "Use pass attachments and constants in a fullscreen post expression");
      }
      return super.expr(node);
    }
  }
  const emitter = new PostEmitter(new Program(), "fragment");
  const result = emitter.expr(color);
  emitter.line(`outColor = ${color.type === "vec4" ? result : `vec4(${result}, 1.0)`};`);
  return [...tslHelperDeclarations(emitter.helpers, "glsl"), "void main() {", ...emitter.body, "}"].join("\n");
}
