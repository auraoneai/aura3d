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
  constNode,
  tslError,
  toNode,
  type TslInput,
  type TslType
} from "./ir.js";
import type { AuraMaterialRenderOptions } from "../materialRenderOptions.js";
import type { Renderer } from "@aura3d/rendering";
import { applyNodesHandler } from "./nodesCompiler.js";
import { isGraphFailure } from "../../materials/graphAdapter.js";
import { validateNodeSlots, hasLightingSlots, hasGraphStageSlots, migrateTslShaderGraph, migrateTslTree, shaderGraphMaterial, type ShaderGraphMaterialOptions } from "../shaderGraph.js";
import { lowerLitTslStages } from "./litStages.js";
import { GLSL_TYPE, VARYING, NeedsSceneBindings, Program, StageEmitter, TSL_EXTRA_ATTRIBUTES, formatFloat } from "./stageEmitter.js";
import { MaterialPropertyInStatement, MaterialPropertyTable, readsBuiltin, substituteMaterialProperties } from "./materialProperties.js";

export { NeedsSceneBindings, Program, StageEmitter, TSL_EXTRA_ATTRIBUTES, formatFloat } from "./stageEmitter.js";
export type { TslBuiltinResolver, TslOpResolver } from "./stageEmitter.js";

const GRAPH_PROGRAM_BUILTINS: ReadonlySet<string> = new Set(["instanceMatrix", "instanceColor", "tangentGeometry"]);
import { emitTslWgsl } from "./emitWgsl.js";
import { tslHelperDeclarations } from "./helpers.js";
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
