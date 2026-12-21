/**
 * SH-01 — the GLSL 300 es stage emitter for the TSL subset: uniform `Program` registry and the per-stage
 * `StageEmitter` that lowers a TSL tree to statements. `emit.ts` (material compile) and `litStages.ts` (lit graph
 * program stages) both drive it; it lives in its own module so neither imports the other's value graph.
 */

import {
  TslNode,
  blockHasReturn,
  dimOf,
  isIntScalar,
  isVec,
  scalarOf,
  tslError,
  vecOfScalar,
  isSamplerType,
  type TslBlock,
  type TslBuiltinName,
  type TslOpName,
  type TslType,
  type TslStatement
} from "./ir.js";
import { assertRegisteredCall } from "./operations.js";
import { MaterialPropertyTable, isMaterialProperty } from "./materialProperties.js";
import { hoistImplicitSamples, invalidateMutable, leaveBlock } from "./sampling.js";
import { pairedExpression } from "./pairedExpression.js";
import type { TslHelperName } from "./helpers.js";

/** Thrown when a stage reads scene bindings the direct `material.custom` path cannot provide (the lit graph program can). */
export class NeedsSceneBindings extends Error {}

export const GLSL_TYPE: Readonly<Record<TslType, string>> = {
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
export const VARYING: Readonly<Record<"positionLocal" | "positionWorld" | "normalLocal" | "normalWorld" | "uv" | "uv1" | "uv2" | "uv3" | "instanceIndex" | "vertexIndex" | "vertexColor", { readonly name: string; readonly type: TslType; readonly flat?: boolean }>> = {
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
