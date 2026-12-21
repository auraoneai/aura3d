/**
 * SH-01 — reference interpreter for the TSL subset. It evaluates a graph on the
 * CPU with the same op semantics as constant folding (`evalOp`), so tests can
 * check numeric results of the exact graph the GLSL emitter lowers.
 */

import { leaveBlock } from "./sampling.js";
import { TSL_BUILTIN_TYPES, TSL_MAX_STATIC_LOOP, TslNode, componentCount, dimOf, evalOp, isMat, matrixComponents, parseHexColor, scalarOf, tslError, type TslBlock, type TslSceneInput, type TslBuiltinName, type TslType, type TslValue } from "./ir.js";

export interface TslEvalContext extends Partial<Record<TslSceneInput, readonly number[] | number>> {
  readonly probeGrid?: {
    readonly grid: import("@aura3d/rendering/lighting").NativeLightProbeGrid;
    readonly outside?: "null" | "clamp";
    readonly intensity?: number;
  };
  readonly positionLocal?: readonly number[];
  readonly positionWorld?: readonly number[];
  readonly normalLocal?: readonly number[];
  readonly normalWorld?: readonly number[];
  readonly uv?: readonly number[];
  readonly time?: number;
  readonly cameraPosition?: readonly number[];
  /** Texel extent of a texture handle at a mip level, for `textureSize` (default 1 x 1 / 1 x 1 x 1). */
  readonly textureSizes?: (handle: unknown, level: number) => readonly number[];
  /** `tsl.output`: the lit fragment colour (vec4) that `outputNode` reads. */
  readonly materialOutput?: readonly number[];
  /** `tsl.instanceMatrix` (16 numbers, column-major), `tsl.instanceColor` (4) and `tsl.tangentGeometry` (4). */
  readonly instanceMatrix?: readonly number[];
  readonly instanceColor?: readonly number[];
  readonly tangentGeometry?: readonly number[];
  /** Per-uniform-node overrides (mirrors `handle.setUniform`). */
  readonly uniforms?: ReadonlyMap<TslNode, number | boolean | readonly number[]>;
  /** Texture sampler for `texture(handle, uv)` nodes (default: opaque white). */
  readonly textures?: (handle: unknown, uv: readonly number[], sampling?: { level?: number; gradients?: readonly [readonly number[], readonly number[]] }) => readonly number[];
  /**
   * Model-to-world matrix, 16 numbers in column-major order.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.modelWorldMatrix.mul(tsl.vec4(1, 0, 0, 1)), { modelWorldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] });
   */
  readonly modelWorldMatrix?: readonly number[];
  /**
   * Normal matrix of the model (inverse transpose of its upper-left 3 x 3), 9 numbers in column-major order.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.modelNormalMatrix.mul(tsl.vec3(0, 1, 0)), { modelNormalMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
   */
  readonly modelNormalMatrix?: readonly number[];
  /**
   * World-to-view matrix of the camera, 16 numbers in column-major order.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.cameraViewMatrix.mul(tsl.vec4(0, 0, 0, 1)), { cameraViewMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -4, 1] });
   */
  readonly cameraViewMatrix?: readonly number[];
  /**
   * Projection matrix of the camera, 16 numbers in column-major order.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.cameraProjectionMatrix.determinant(), { cameraProjectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
   */
  readonly cameraProjectionMatrix?: readonly number[];
  /**
   * Second UV set at the evaluation point.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.uv(1), { uv1: [0.25, 0.75] });
   */
  readonly uv1?: readonly number[];
  readonly uv2?: readonly number[];
  readonly uv3?: readonly number[];
  readonly instanceIndex?: number;
  readonly vertexIndex?: number;
  readonly depth?: number;
  /**
   * Vertex colour (red, green, blue, alpha) at the evaluation point.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.vertexColor().rgb, { vertexColor: [1, 0.5, 0, 1] });
   */
  readonly vertexColor?: readonly number[];
  /**
   * Position of the fragment in pixels from the top-left corner of the frame (y down), at the pixel centre.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.screenUV, { screenCoordinate: [32, 96], screenSize: [128, 128] });
   */
  readonly screenCoordinate?: readonly number[];
  /**
   * Size of the frame in pixels.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.screenSize, { screenSize: [1280, 720] });
   */
  readonly screenSize?: readonly number[];
  /**
   * Whether the fragment belongs to a front-facing triangle.
   * @example
   * import { tsl } from "@aura3d/engine";
   *
   * tsl.evaluate(tsl.faceDirection, { frontFacing: false });
   */
  readonly frontFacing?: boolean;
}

const MAX_STEPS = 200_000;
const builtinType = (name: TslBuiltinName): TslType => TSL_BUILTIN_TYPES[name];

function uniformValue(node: TslNode, override: number | boolean | readonly number[] | undefined): readonly number[] {
  const raw = override ?? (node.data.k === "uniform" ? node.data.value : undefined);
  if (typeof raw === "number") return [raw];
  if (typeof raw === "boolean") return [raw ? 1 : 0];
  if (typeof raw === "string") return [...parseHexColor(raw)];
  if (Array.isArray(raw) || ArrayBuffer.isView(raw)) return Array.from(raw as ArrayLike<number>);
  return tslError("invalid-tsl-graph", `uniform node has no numeric value to evaluate`);
}

export function evaluateTsl(node: TslNode, context: TslEvalContext = {}): TslValue {
  const env = new Map<TslNode, number[]>();
  // Share expression results within one evaluation, as the shader emitters do.
  // A write starts a new scope so a loop never reuses its previous iteration.
  const expressions = new Map<TslNode, TslValue>();
  const write = (target: TslNode, data: number[]) => {
    expressions.clear();
    env.set(target, data);
  };
  let steps = 0;

  const builtin = (name: TslBuiltinName): readonly number[] => {
    if (typeof context.sceneLightCount === "number") {
      const light = /^sceneLight(Direction|Radiance|Visibility)(\d+)$/.exec(name);
      if (light && Number(light[2]) >= context.sceneLightCount) return light[1] === "Visibility" ? [1] : [0, 0, 0];
    }
    // Material property accessors read slots, not context values (see materialProperties.ts).
    const value = (context as Readonly<Record<string, unknown>>)[name] as number | boolean | readonly number[] | undefined;
    if (value === undefined) return tslError("invalid-tsl-graph", `evaluateTsl context is missing "${name}"`);
    const list = typeof value === "number" ? [value] : typeof value === "boolean" ? [value ? 1 : 0] : value;
    // A matrix of the wrong size would silently read the wrong cells.
    if ((isMat(builtinType(name)) || name.startsWith("scene")) && list.length !== componentCount(builtinType(name))) {
      return tslError("invalid-tsl-graph", `evaluateTsl context "${name}" needs ${componentCount(builtinType(name))} number(s), got ${list.length}`);
    }
    return list;
  };

  type FlowResult =
    | { readonly kind: "none" }
    | { readonly kind: "break" }
    | { readonly kind: "continue" }
    | { readonly kind: "discard" }
    | { readonly kind: "return"; readonly value?: TslValue };

  const run = (block: TslBlock): FlowResult => {
    for (const statement of block) {
      if (++steps > MAX_STEPS) tslError("invalid-tsl-graph", "interpreter step limit exceeded");
      switch (statement.s) {
        case "decl":
          write(statement.node, [...value((statement.node.data as { init: TslNode }).init).value]);
          break;
        case "assign": {
          const target = statement.target;
          if (!env.has(target)) return tslError("invalid-tsl-graph", "assignment outside declaring block");
          const rhs = value(statement.value);
          if (statement.op === undefined) write(target, [...rhs.value]);
          else {
            const name = statement.op === "+" ? "add" : statement.op === "-" ? "sub" : statement.op === "*" ? "mul" : "div";
            write(target, evalOp(name, [{ type: target.type, value: env.get(target)! }, rhs], target.type));
          }
          break;
        }
        case "if": {
          const taken = statement.branches.find((branch) => value(branch.cond).value[0] === 1);
          const branch = taken?.block ?? statement.otherwise;
          if (branch) {
            const flow = run(branch);
            leaveBlock(branch, env);
            expressions.clear();
            if (flow.kind !== "none") return flow;
          }
          break;
        }
        case "loop": {
          const start = value(statement.start).value[0]!;
          const end = value(statement.end).value[0]!;
          if (end - start > TSL_MAX_STATIC_LOOP) tslError("invalid-tsl-graph", "loop exceeds the iteration limit");
          let returned: FlowResult | undefined;
          for (let i = start; i < end; i++) {
            write(statement.index, [i]);
            const flow = run(statement.block);
            leaveBlock(statement.block, env);
            if (flow.kind === "break") break;
            if (flow.kind === "continue") continue;
            if (flow.kind === "return" || flow.kind === "discard") { returned = flow; break; }
          }
          env.delete(statement.index);
          expressions.clear();
          if (returned) return returned;
          break;
        }
        case "break": return { kind: "break" };
        case "continue": return { kind: "continue" };
        case "discard": return { kind: "discard" };
        case "return": return { kind: "return", ...(statement.value ? { value: value(statement.value) } : {}) };
      }
    }
    return { kind: "none" };
  };

  const value = (n: TslNode): TslValue => {
    const cached = expressions.get(n);
    if (cached) return cached;
    const result = compute(n);
    if (n.data.k !== "call") expressions.set(n, result);
    return result;
  };

  const compute = (n: TslNode): TslValue => {
    const d = n.data;
    switch (d.k) {
      case "const": return { type: n.type, value: d.value };
      case "builtin": return { type: n.type, value: builtin(d.name) };
      case "uniform": return { type: n.type, value: uniformValue(n, context.uniforms?.get(n)) };
      case "op":
        if (d.op === "lightProbeGrid") {
          const binding = context.probeGrid;
          if (!binding) return tslError("invalid-tsl-graph", "lightProbeGrid requires an attached probe grid");
          const vector = (i: number) => value(d.args[i]!).value as readonly [number, number, number];
          const normal = vector(1);
          const rgb = Math.hypot(...normal) > 1e-10 ? binding.grid.evaluate(vector(0), normal, binding.outside) : null;
          return { type: "vec3", value: (rgb ?? [0, 0, 0]).map(v => v * (binding.intensity ?? 1)) };
        }
        if (d.op === "viewportColor") {
          const sample = context.textures?.("viewport", value(d.args[0]!).value, { level: value(d.args[1]!).value[0]! }) ?? [0, 0, 0, 1];
          return { type: "vec4", value: sample };
        }
        if (d.op === "dFdx" || d.op === "dFdy" || d.op === "fwidth") {
          return tslError("invalid-tsl-graph", `${d.op}() is a screen-space derivative: it depends on neighbouring pixels and has no value at a single evaluation point`);
        }
        return { type: n.type, value: evalOp(d.op, d.args.map(value), n.type) };
      case "swizzle": {
        const src = value(d.src).value;
        return { type: n.type, value: [...d.comps].map((c) => src[("xyzw").indexOf(c)]!) };
      }
      case "construct": {
        const targetScalar = scalarOf(n.type);
        const flat = d.args.flatMap((arg) => [...value(arg).value]).map((v) =>
          targetScalar === "int" ? (Math.trunc(v) | 0)
          : targetScalar === "uint" ? (Math.trunc(v) >>> 0)
          : targetScalar === "bool" ? (v ? 1 : 0)
          : v
        );
        const need = dimOf(n.type);
        return { type: n.type, value: flat.length === 1 && need > 1 ? Array.from({ length: need }, () => flat[0]!) : flat };
      }
      case "matrix": return { type: n.type, value: matrixComponents(n.type, d.form, d.args.map(value)) };
      case "varying": return value(d.src);
      case "texture": {
        const handle = d.sampler.data.k === "uniform" ? d.sampler.data.value : undefined;
        const sample = context.textures?.(handle, value(d.uv).value,
          d.level ? { level: value(d.level).value[0]! } :
            d.gradients ? { gradients: [value(d.gradients[0]).value, value(d.gradients[1]).value] } : undefined) ?? [1, 1, 1, 1];
        return { type: "vec4", value: sample };
      }
      case "textureQuery": {
        const handle = d.sampler.data.k === "uniform" ? d.sampler.data.value : undefined;
        if (d.query === "size") {
          const size = context.textureSizes?.(handle, value(d.level).value[0]!) ?? (d.sampler.type === "sampler3D" ? [1, 1, 1] : [1, 1]);
          return { type: n.type, value: size };
        }
        const sample = context.textures?.(handle, value(d.coord!).value, { level: value(d.level).value[0]! }) ?? [1, 1, 1, 1];
        return { type: "vec4", value: sample };
      }
      case "element": {
        const index = value(d.index).value[0]!;
        const element = d.array.elements[index];
        if (!element) return tslError("invalid-tsl-graph", `uniformArray index ${index} is out of range`);
        return value(element);
      }
      case "var":
      case "loopIndex": {
        const stored = env.get(n);
        if (!stored) return tslError("invalid-tsl-graph", "variable read before its declaration executed");
        return { type: n.type as TslType, value: stored };
      }
      case "call": {
        const flow = run(d.block);
        if (flow.kind === "discard") {
          leaveBlock(d.block, env);
          expressions.clear();
          return { type: n.type, value: Array.from({ length: componentCount(n.type) }, () => Number.NaN) };
        }
        const result = flow.kind === "return" && flow.value ? { type: n.type, value: [...flow.value.value] } : value(d.result);
        leaveBlock(d.block, env);
        expressions.clear();
        return result;
      }
    }
  };

  return value(node);
}
