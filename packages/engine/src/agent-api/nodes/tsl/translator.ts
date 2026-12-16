/** Optional, pure fragment translation. Parsing never evaluates JavaScript or accepts raw backend source. */
import { parseFragment } from "../../materials/graphAdapter.js";
import type { GlslAst } from "@aura3d/rendering/shader-graph";
import { compileDirect } from "./emit.js";
import { TSL_MAX_STATIC_LOOP, TslNode, constNode, construct, constructMatrix, dimOf, op, swizzle, toNode, type TslInput, type TslOpName, type TslType, type TslVecType } from "./ir.js";

type Func = GlslAst["functions"][number];
type Statement = NonNullable<Func["body"]>[number];
type Expr = Extract<Statement, { k: "expr" }>["e"];
type Scope = Map<string, TslNode>;
type Location = { readonly file: string; readonly line: number };
type Definition = { ast: GlslAst; fn: Func };
export interface FragmentModule extends GlslAst {
  readonly dialect: "glsl" | "shadertoy";
}
export interface FragmentGraph {
  readonly colorNode: TslNode;
  readonly uniforms: ReadonlyMap<string, TslNode>;
  readonly sourceMap: ReadonlyMap<TslNode, Location>;
}

// Only parsed, immutable modules can enter the linker. A forged or edited AST
// must never inject identifiers into either backend.
const parsed = new WeakSet<FragmentModule>();
function readModule(source: string, file: string, dialect: FragmentModule["dialect"]): FragmentModule {
  const ast = parseFragment(source, file, dialect);
  parsed.add(ast);
  return ast;
}

export function readGlsl(source: string, file = "fragment.glsl"): FragmentModule {
  return readModule(source, file, "glsl");
}
export function readShaderToy(source: string, file = "image.glsl"): FragmentModule {
  return readModule(source, file, "shadertoy");
}

class TranslationError extends SyntaxError {}
function at(ast: GlslAst, node: object): Location {
  return { file: ast.file, line: ast.lineOf(node) ?? 1 };
}
function fail(loc: Location, reason: string): never {
  throw new TranslationError(`${loc.file}:${loc.line}: ${reason}`);
}
const operators = new Map<string, TslOpName>([
  ["+", "add"], ["-", "sub"], ["*", "mul"], ["/", "div"], ["<", "lessThan"], [">", "greaterThan"],
  ["<=", "lessThanEqual"], [">=", "greaterThanEqual"], ["==", "equal"], ["!=", "notEqual"], ["&&", "and"], ["||", "or"],
  ["&", "bitAnd"], ["|", "bitOr"], ["^", "bitXor"], ["<<", "shiftLeft"], [">>", "shiftRight"]
]);
const arities = new Map<TslOpName, number>();
for (const [i, names] of [
  "sin cos tan abs sign sqrt exp log fract floor ceil normalize length asin acos atan sinh cosh tanh asinh acosh atanh exp2 log2 inverseSqrt trunc round degrees radians dFdx dFdy fwidth transpose determinant inverse floatBitsToInt intBitsToFloat floatBitsToUint uintBitsToFloat packHalf2x16 unpackHalf2x16 packSnorm2x16 unpackSnorm2x16 packUnorm2x16 unpackUnorm2x16 packUnorm4x8 unpackUnorm4x8 packSnorm4x8 unpackSnorm4x8 countOneBits countLeadingZeros countTrailingZeros",
  "pow mod min max step dot cross distance reflect atan2",
  "mix smoothstep clamp refract faceForward"
].entries()) for (const name of names.split(" ")) arities.set(name as TslOpName, i + 1);

const VEC_CTORS = new Set<string>(["vec2", "vec3", "vec4", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4", "bvec2", "bvec3", "bvec4"]);
const MAT_CTORS = new Set<string>(["mat2", "mat3", "mat4"]);

function check(node: TslNode, type: string, loc: Location): TslNode {
  if (node.type === type) return node;
  if (type === "float" && (node.type === "int" || node.type === "uint")) return op("toFloat", node);
  if (type === "int" && node.type === "float" && node.data.k === "const" && Number.isInteger(node.data.value[0])) {
    return constNode("int", [node.data.value[0]!]);
  }
  if (type === "uint" && (node.type === "float" || node.type === "int") && node.data.k === "const" && Number.isInteger(node.data.value[0]) && node.data.value[0]! >= 0) {
    return constNode("uint", [node.data.value[0]! >>> 0]);
  }
  return fail(loc, `expected ${type}, received ${node.type}`);
}

class Linker {
  readonly globals: Scope = new Map();
  readonly uniforms: Scope = new Map();
  readonly sourceMap = new Map<TslNode, Location>();
  readonly functions = new Map<string, Definition[]>();
  readonly active = new Set<Func>();
  readonly coord: TslNode;
  output?: string;
  private remaining = 65536;

  constructor(toy: boolean) {
    const size = new TslNode("vec2", { k: "builtin", name: "screenSize" });
    const screen = new TslNode("vec2", { k: "builtin", name: "screenCoordinate" });
    // Aura screen coordinates are top-left. Both source dialects count pixels from the bottom.
    this.coord = construct("vec2", [swizzle(screen, "x"), op("sub", swizzle(size, "y"), swizzle(screen, "y"))]);
    this.globals.set("gl_FrontFacing", new TslNode("bool", { k: "builtin", name: "frontFacing" }));
    this.globals.set("v_uv", new TslNode("vec2", { k: "builtin", name: "uv" }));
    this.globals.set(toy ? "iTime" : "u_time", new TslNode("float", { k: "builtin", name: "time" }));
    if (toy) this.globals.set("iResolution", construct("vec3", [size, 1]));
  }

  collect(ast: GlslAst): void {
    for (const fn of ast.functions) {
      const defs = this.functions.get(fn.name) ?? [];
      const loc = at(ast, fn);
      if (defs.some(def => def.fn.params.length === fn.params.length && fn.params.every((p, i) => p.type === def.fn.params[i]!.type))) {
        fail(loc, `duplicate function ${fn.name}`);
      }
      if (new Set(fn.params.map(p => p.name)).size !== fn.params.length) fail(loc, "duplicate parameter");
      defs.push({ ast, fn });
      this.functions.set(fn.name, defs);
    }
  }

  declare(ast: GlslAst, values: Readonly<Record<string, unknown>>): void {
    const declared = new Set<string>();
    for (const decl of ast.globals) {
      const { name, type, init } = decl.item;
      const loc = at(ast, decl);
      if (declared.has(name) || this.functions.has(name) || this.output === name) fail(loc, `duplicate symbol ${name}`);
      declared.add(name);
      const existing = this.globals.get(name);
      if (existing) {
        // Independent compilation units can repeat a uniform declaration.
        // Reuse its node so both writers allocate a single live binding.
        if (this.uniforms.has(name) && decl.storage === "uniform" && !init) {
          if (existing.type !== type) fail(loc, `conflicting uniform ${name}: expected ${existing.type}, received ${type}`);
          continue;
        }
        if (decl.storage === "uniform" && !init && existing.type === type &&
            ((existing.data.k === "builtin" && existing.data.name === "time") || (name === "iResolution" && existing.data.k === "construct"))) continue;
        fail(loc, `duplicate symbol ${name}`);
      }
      if (decl.storage === "out" && !init && type === "vec4" && (decl.location ?? 0) === 0 && !this.output) {
        this.output = name;
        continue;
      }
      let node: TslNode;
      if (decl.storage === "uniform" && !init && /^(float|int|bool|vec[234]|sampler2D)$/.test(type)) {
        if (/^(gl_|tsl|t[0-9]+$|outColor$|__|constructor$|prototype$)/.test(name)) fail(loc, `reserved uniform name ${name}`);
        if (type === "sampler2D") {
          const handle = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined;
          node = new TslNode("sampler2D", { k: "uniform", name, value: handle, specType: "texture2d" });
          this.uniforms.set(name, node);
        } else if (type === "int") {
          const value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : 0;
          if (typeof value !== "number" || !Number.isInteger(value)) fail(loc, `invalid int uniform ${name}`);
          node = new TslNode("int", { k: "uniform", name, value, specType: "i32" });
          this.uniforms.set(name, node);
        } else if (type === "bool") {
          const value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : false;
          if (typeof value !== "boolean") fail(loc, `invalid bool uniform ${name}`);
          node = new TslNode("bool", { k: "uniform", name, value, specType: "bool" });
          this.uniforms.set(name, node);
        } else {
          const n = dimOf(type as TslType);
          const value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : n === 1 ? 0 : Array(n).fill(0);
          const finite = (v: unknown) => typeof v === "number" && Number.isFinite(Math.fround(v));
          if (n === 1 ? !finite(value) : !Array.isArray(value) || value.length !== n || !Array.from(value).every(finite)) {
            fail(loc, `invalid ${type} uniform ${name}`);
          }
          node = new TslNode(type as TslType, { k: "uniform", name, value, specType: n === 1 ? "f32" : type });
          this.uniforms.set(name, node);
        }
      } else if (decl.storage === "const" && init) {
        node = check(this.expression(ast, init, this.globals, loc), type, loc);
        if (node.data.k !== "const") fail(loc, "constant initializer required");
      } else fail(loc, `unsupported ${decl.storage} declaration ${type} ${name}`);
      this.globals.set(name, node);
      this.sourceMap.set(node, loc);
    }
  }

  expression(ast: GlslAst, expr: Expr, scope: Scope, parent: Location): TslNode {
    const loc = ast.lineOf(expr) ? at(ast, expr) : parent;
    if (--this.remaining < 0) fail(loc, "fragment expansion limit exceeded");
    const lower = (child: Expr) => this.expression(ast, child, scope, loc);
    const emit = (): TslNode => {
      switch (expr.k) {
        case "id": return scope.get(expr.name) ?? fail(loc, `unknown identifier ${expr.name}`);
        case "bool": return constNode("bool", [Number(expr.v)]);
        case "num": {
          if (/[uU]$/.test(expr.v)) {
            const raw = expr.v.slice(0, -1);
            const value = /^0x/i.test(raw) ? parseInt(raw, 16) : Number(raw);
            if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) fail(loc, "expected uint literal");
            return constNode("uint", [value >>> 0]);
          }
          if (/^\d+$/.test(expr.v)) {
            const value = Number(expr.v);
            if (!Number.isSafeInteger(value)) fail(loc, "expected finite decimal literal");
            return constNode("float", [value]);
          }
          const value = Number(expr.v.replace(/[fF]$/, ""));
          if (!Number.isFinite(Math.fround(value)) || /^0x/i.test(expr.v)) fail(loc, "expected finite decimal literal");
          return constNode("float", [value]);
        }
        case "member": {
          const field = /^[stpq]+$/.test(expr.name) ?
            expr.name.replace(/[stpq]/g, c => "xyzw"["stpq".indexOf(c)]!) : expr.name;
          if (expr.a.k === "id" && expr.a.name === "gl_FragCoord") {
            const depth = new TslNode("float", { k: "builtin", name: "depth" });
            if (field === "z" || field === "b") return depth;
            return swizzle(/[zb]/.test(field) ? construct("vec3", [this.coord, depth]) : this.coord, field);
          }
          return swizzle(lower(expr.a), field);
        }
        case "tern": return op("select", lower(expr.c), lower(expr.a), lower(expr.b));
        case "un":
          if (expr.op !== "-" && expr.op !== "!" && expr.op !== "~" && expr.op !== "+") fail(loc, `unsupported operator ${expr.op}`);
          if (expr.op === "+") return lower(expr.a);
          return op(expr.op === "-" ? "negate" : expr.op === "!" ? "not" : "bitNot", lower(expr.a));
        case "bin": return op(operators.get(expr.op) ?? fail(loc, `unsupported operator ${expr.op}`), lower(expr.a), lower(expr.b));
        case "call": {
          const args = expr.args.map(lower);
          const name = expr.name;
          if (VEC_CTORS.has(name)) return construct(name as TslVecType, args);
          if (MAT_CTORS.has(name)) return constructMatrix(name as "mat2" | "mat3" | "mat4", args);
          if (name === "float" && args.length === 1) return args[0]!.type === "float" ? args[0]! : op("toFloat", args[0]!);
          if (name === "int" && args.length === 1) return args[0]!.type === "int" ? args[0]! : op("toInt", args[0]!);
          if (name === "uint" && args.length === 1) return args[0]!.type === "uint" ? args[0]! : op("toUint", args[0]!);
          if (name === "bool" && args.length === 1 && args[0]!.type === "bool") return args[0]!;
          if (name === "texture" && args.length === 2 && args[0]!.type === "sampler2D" && args[1]!.type === "vec2") {
            return new TslNode("vec4", { k: "texture", sampler: args[0]!, uv: args[1]! });
          }
          if (name === "textureLod" && args.length === 3 && args[0]!.type === "sampler2D" && args[1]!.type === "vec2") {
            return new TslNode("vec4", { k: "texture", sampler: args[0]!, uv: args[1]!, level: check(args[2]!, "float", loc) });
          }
          const def = this.functions.get(name)?.find(({ fn }) =>
            fn.params.length === args.length && fn.params.every((p, i) => p.type === args[i]!.type));
          if (def) return this.invoke(def, args);
          const native = (name === "atan" && args.length === 2 ? "atan2" : name === "inversesqrt" ? "inverseSqrt" :
            name === "faceforward" ? "faceForward" : name === "saturate" ? "saturate" : name) as TslOpName;
          if (native === "saturate" && args.length === 1) return op("saturate", args[0]!);
          if (arities.get(native) !== args.length) fail(loc, `no matching function ${name}(${args.map(a => a.type).join(", ")})`);
          return op(native, ...args);
        }
        default: return fail(loc, `unsupported expression ${expr.k}`);
      }
    };
    try {
      const node = emit();
      if (!this.sourceMap.has(node)) this.sourceMap.set(node, loc);
      return node;
    } catch (error) {
      if (error instanceof TranslationError) throw error;
      return fail(loc, error instanceof Error ? error.message : String(error));
    }
  }

  invoke({ ast, fn }: Definition, args: TslNode[], output?: string): TslNode {
    const loc = at(ast, fn);
    if (this.active.has(fn)) fail(loc, `recursive call to ${fn.name}`);
    if (this.active.size >= 64) fail(loc, "call depth exceeded");
    this.active.add(fn);
    const scope = new Map(this.globals);
    const mutable = new Set<string>();
    const locals = new Set<string>();
    let i = 0;
    for (const param of fn.params) {
      if (output === param.name && param.qualifier === "out") continue;
      if (param.qualifier !== "in") fail(loc, "helper parameters must be inputs");
      scope.set(param.name, args[i++]!);
      locals.add(param.name);
    }
    const state: { result?: TslNode; jump?: "break" | "continue" } = {};
    const execBlock = (stmts: readonly Statement[], curScope: Scope, curMutable: Set<string>, curLocals: Set<string>, inLoop: boolean): void => {
      for (const stmt of stmts) {
        if (state.jump) break;
        const pos = at(ast, stmt);
        const evaluate = (expr: Expr) => this.expression(ast, expr, curScope, pos);
        if (state.result && !output) fail(pos, "statement after return");
        if (stmt.k === "block") {
          const innerScope = new Map(curScope);
          const innerMutable = new Set(curMutable);
          const innerLocals = new Set(curLocals);
          execBlock(stmt.body, innerScope, innerMutable, innerLocals, inLoop);
          for (const key of curMutable) {
            const v = innerScope.get(key);
            if (v !== undefined) curScope.set(key, v);
          }
          if (output && innerScope.has(output)) curScope.set(output, innerScope.get(output)!);
        } else if (stmt.k === "decl") {
          for (const item of stmt.items) {
            if (curLocals.has(item.name) || item.name === output || !item.init) fail(pos, `duplicate or uninitialized local ${item.name}`);
            curScope.set(item.name, check(evaluate(item.init), item.type, pos));
            curLocals.add(item.name);
            if (!stmt.isConst) curMutable.add(item.name);
          }
        } else if (stmt.k === "expr" && stmt.e.k === "assign" && stmt.e.a.k === "id" && ["=", "+=", "-=", "*=", "/="].includes(stmt.e.op)) {
          const name = stmt.e.a.name;
          if (name !== output && !curMutable.has(name)) fail(pos, `cannot assign ${name}`);
          const rhs: Expr = stmt.e.op === "=" ? stmt.e.b :
            { k: "bin", op: stmt.e.op[0]!, a: stmt.e.a, b: stmt.e.b };
          const node = check(evaluate(rhs), name === output ? "vec4" : curScope.get(name)!.type, pos);
          curScope.set(name, node);
          if (name === output) state.result = node;
        } else if (stmt.k === "expr" && stmt.e.k === "step" && stmt.e.a.k === "id") {
          const name = stmt.e.a.name;
          if (!curMutable.has(name)) fail(pos, `cannot step ${name}`);
          const current = curScope.get(name)!;
          const delta = current.type === "int" ? constNode("int", [1]) : current.type === "uint" ? constNode("uint", [1]) : constNode("float", [1]);
          curScope.set(name, op(stmt.e.op === "++" ? "add" : "sub", current, delta));
        } else if (stmt.k === "if") {
          const cond = check(evaluate(stmt.c), "bool", pos);
          if (cond.data.k === "const") {
            const branch = cond.data.value[0] ? stmt.a : stmt.b;
            if (branch) execBlock([branch], curScope, curMutable, curLocals, inLoop);
          } else {
            const savedResult = state.result;
            const thenScope = new Map(curScope);
            state.result = savedResult;
            execBlock([stmt.a], thenScope, new Set(curMutable), new Set(curLocals), inLoop);
            if (state.jump) fail(pos, "break/continue inside non-constant if requires constant loop condition");
            const thenResult = state.result;
            const elseScope = new Map(curScope);
            state.result = savedResult;
            if (stmt.b) {
              execBlock([stmt.b], elseScope, new Set(curMutable), new Set(curLocals), inLoop);
              if (state.jump) fail(pos, "break/continue inside non-constant if requires constant loop condition");
            }
            const elseResult = state.result;
            for (const key of curMutable) {
              const tv = thenScope.get(key), ev = elseScope.get(key);
              if (tv && ev && tv !== ev) curScope.set(key, op("select", cond, tv, ev));
            }
            if (output) {
              const tv = thenScope.get(output), ev = elseScope.get(output);
              if (tv && ev && tv !== ev) {
                const merged = op("select", cond, tv, ev);
                curScope.set(output, merged);
                state.result = merged;
              } else {
                state.result = thenResult ?? elseResult ?? savedResult;
              }
            } else if (thenResult && elseResult && thenResult !== savedResult && elseResult !== savedResult) {
              state.result = op("select", cond, thenResult, elseResult);
            } else {
              state.result = savedResult;
            }
          }
        } else if (stmt.k === "for") {
          const loopScope = new Map(curScope);
          const loopMutable = new Set(curMutable);
          const loopLocals = new Set(curLocals);
          if (stmt.init) execBlock([stmt.init], loopScope, loopMutable, loopLocals, false);
          let iterations = 0;
          while (true) {
            if (stmt.c) {
              const condNode = check(this.expression(ast, stmt.c, loopScope, pos), "bool", pos);
              if (condNode.data.k !== "const") fail(pos, "for loop condition must be statically bounded");
              if (!condNode.data.value[0]) break;
            }
            if (++iterations > TSL_MAX_STATIC_LOOP) fail(pos, "for loop exceeds static iteration limit");
            execBlock([stmt.body], loopScope, loopMutable, new Set(loopLocals), true);
            if (state.jump === "break") { state.jump = undefined; break; }
            if (state.jump === "continue") state.jump = undefined;
            if (state.result && !output) break;
            if (stmt.step) execBlock([{ k: "expr", e: stmt.step }], loopScope, loopMutable, loopLocals, false);
          }
          for (const key of curMutable) {
            const v = loopScope.get(key);
            if (v !== undefined) curScope.set(key, v);
          }
          if (output && loopScope.has(output)) curScope.set(output, loopScope.get(output)!);
        } else if (stmt.k === "jump" && (stmt.word === "break" || stmt.word === "continue") && inLoop) {
          state.jump = stmt.word;
          break;
        } else if (!output && stmt.k === "return" && stmt.e) {
          state.result = check(evaluate(stmt.e), fn.ret, pos);
        } else fail(pos, `unsupported statement ${stmt.k}`);
      }
    };
    execBlock(fn.body ?? [], scope, mutable, locals, false);
    this.active.delete(fn);
    return state.result ?? fail(loc, `missing ${output ?? "return value"} in ${fn.name}`);
  }
}

/**
 * Compile a pure GLSL function definition (and optional helper functions in the same snippet)
 * into a reusable TSL callable that lowers cleanly to GLSL 300 es, WGSL, and CPU evaluation.
 */
export function compileGlslFunction(source: string, file = "glslFn.glsl"): (...args: TslInput[]) => TslNode {
  const ast = readGlsl(source, file);
  if (ast.functions.length === 0) fail({ file, line: 1 }, "expected at least one GLSL function definition");
  const entry = ast.functions[ast.functions.length - 1]!;
  if (entry.ret === "void") fail(at(ast, entry), `glslFn "${entry.name}" must return a value (not void)`);
  const linker = new Linker(false);
  linker.collect(ast);
  linker.declare(ast, {});
  const def: Definition = { ast, fn: entry };
  return (...rawArgs: TslInput[]): TslNode => {
    if (rawArgs.length !== entry.params.length) {
      fail(at(ast, entry), `${entry.name}() expects ${entry.params.length} argument(s), got ${rawArgs.length}`);
    }
    const coerced = rawArgs.map((arg, index) => check(toNode(arg), entry.params[index]!.type, at(ast, entry)));
    return linker.invoke(def, coerced);
  };
}

/** Link by exact parameter types. Lower straight-line functions to one native, reusable TSL graph. */
export function writeGraph(entry: FragmentModule, libraries: readonly FragmentModule[] = [], values: Readonly<Record<string, unknown>> = {}): FragmentGraph {
  const modules = [...libraries, entry];
  if (!modules.every(module => parsed.has(module))) throw new TypeError("Use readGlsl or readShaderToy for each fragment module");
  const toy = entry.dialect === "shadertoy";
  const linker = new Linker(toy);
  for (const ast of modules) linker.collect(ast);
  for (const ast of modules) linker.declare(ast, values);
  for (const key of Object.keys(values)) if (!linker.uniforms.has(key)) fail({ file: entry.file, line: 1 }, `unknown uniform ${key}`);
  const name = toy ? "mainImage" : "main";
  const defs = linker.functions.get(name);
  if (defs?.length !== 1 || defs[0]!.ast !== entry) fail({ file: entry.file, line: 1 }, `expected one ${name} entry point`);
  const def = defs[0]!;
  const { params, ret } = def.fn;
  if (ret !== "void" || (toy ? params.length !== 2 || params[0]!.type !== "vec4" || params[0]!.qualifier !== "out" ||
      params[1]!.type !== "vec2" || params[1]!.qualifier !== "in" || linker.output : params.length !== 0)) {
    fail(at(entry, def.fn), `invalid ${name} signature`);
  }
  const output = toy ? params[0]!.name : linker.output ?? (def.fn.body?.some(stmt => stmt.k === "expr" && stmt.e.k === "assign" &&
    stmt.e.a.k === "id" && stmt.e.a.name === "outColor") ? "outColor" : "gl_FragColor");
  const colorNode = linker.invoke(def, toy ? [linker.coord] : [], output);
  return { colorNode, uniforms: linker.uniforms, sourceMap: linker.sourceMap };
}

/** Emit the paired engine material stages and 1-based fragment line maps for backend diagnostics. */
export function writeShaders(graph: FragmentGraph) {
  const trace = { glsl: new Map<string, TslNode>(), wgsl: new Map<string, TslNode>() };
  const result = compileDirect({ colorNode: graph.colorNode }, trace);
  const map = (source: string, nodes: Map<string, TslNode>) => {
    const lines = new Map<number, Location>();
    source.split("\n").forEach((line, index) => {
      const temp = /^\s*\w+ (t\d+|tslColor)[: ]/.exec(line)?.[1];
      const node = temp === "tslColor" ? graph.colorNode : temp && nodes.get(temp);
      const location = node && graph.sourceMap.get(node);
      if (location) lines.set(index + 1, location);
    });
    return lines;
  };
  return { ...result, wgsl: result.wgsl!, sourceMap: {
    glsl: map(result.fragment, trace.glsl), wgsl: map(result.wgsl!.fragment, trace.wgsl)
  } };
}
