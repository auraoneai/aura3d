/** Optional, pure fragment translation. Parsing never evaluates JavaScript or accepts raw backend source. */
import { parseFragment } from "../../materials/graphAdapter.js";
import type { GlslAst } from "@aura3d/rendering/shader-graph";
import { compileDirect } from "./emit.js";
import { TslNode, constNode, construct, dimOf, op, swizzle, type TslOpName, type TslType } from "./ir.js";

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
  ["<=", "lessThanEqual"], [">=", "greaterThanEqual"], ["==", "equal"], ["!=", "notEqual"], ["&&", "and"], ["||", "or"]
]);
const arities = new Map<TslOpName, number>();
for (const [i, names] of [
  "sin cos tan abs sign sqrt exp log fract floor ceil normalize length asin acos atan exp2 log2 inverseSqrt trunc round degrees radians dFdx dFdy fwidth",
  "pow mod min max step dot cross distance reflect atan2",
  "mix smoothstep clamp refract faceForward"
].entries()) for (const name of names.split(" ")) arities.set(name as TslOpName, i + 1);

function check(node: TslNode, type: string, loc: Location): TslNode {
  return node.type === type ? node : fail(loc, `expected ${type}, received ${node.type}`);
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
      if (decl.storage === "uniform" && !init && /^(float|vec[234])$/.test(type)) {
        if (/^(gl_|tsl|t[0-9]+$|outColor$|__|constructor$|prototype$)/.test(name)) fail(loc, `reserved uniform name ${name}`);
        const n = dimOf(type as TslType);
        const value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : n === 1 ? 0 : Array(n).fill(0);
        const finite = (v: unknown) => typeof v === "number" && Number.isFinite(Math.fround(v));
        if (n === 1 ? !finite(value) : !Array.isArray(value) || value.length !== n || !Array.from(value).every(finite)) {
          fail(loc, `invalid ${type} uniform ${name}`);
        }
        node = new TslNode(type as TslType, { k: "uniform", name, value, specType: n === 1 ? "f32" : type });
        this.uniforms.set(name, node);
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
          if (expr.op !== "-" && expr.op !== "!") fail(loc, `unsupported operator ${expr.op}`);
          return op(expr.op === "-" ? "negate" : "not", lower(expr.a));
        case "bin": return op(operators.get(expr.op) ?? fail(loc, `unsupported operator ${expr.op}`), lower(expr.a), lower(expr.b));
        case "call": {
          const args = expr.args.map(lower);
          const name = expr.name;
          if (name === "vec2" || name === "vec3" || name === "vec4") return construct(name, args);
          if (name === "float" && args.length === 1 && args[0]!.type === "float") return args[0]!;
          const def = this.functions.get(name)?.find(({ fn }) =>
            fn.params.length === args.length && fn.params.every((p, i) => p.type === args[i]!.type));
          if (def) return this.invoke(def, args);
          const native = (name === "atan" && args.length === 2 ? "atan2" : name === "inversesqrt" ? "inverseSqrt" :
            name === "faceforward" ? "faceForward" : name) as TslOpName;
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
    let result: TslNode | undefined;
    for (const stmt of fn.body ?? []) {
      const pos = at(ast, stmt);
      const evaluate = (expr: Expr) => this.expression(ast, expr, scope, pos);
      if (result && !output) fail(pos, "statement after return");
      if (stmt.k === "decl") {
        for (const item of stmt.items) {
          if (locals.has(item.name) || item.name === output || !item.init) fail(pos, `duplicate or uninitialized local ${item.name}`);
          scope.set(item.name, check(evaluate(item.init), item.type, pos));
          locals.add(item.name);
          if (!stmt.isConst) mutable.add(item.name);
        }
      } else if (stmt.k === "expr" && stmt.e.k === "assign" && stmt.e.a.k === "id" && ["=", "+=", "-=", "*=", "/="].includes(stmt.e.op)) {
        const name = stmt.e.a.name;
        if (name !== output && !mutable.has(name)) fail(pos, `cannot assign ${name}`);
        const rhs: Expr = stmt.e.op === "=" ? stmt.e.b :
          { k: "bin", op: stmt.e.op[0]!, a: stmt.e.a, b: stmt.e.b };
        const node = check(evaluate(rhs), name === output ? "vec4" : scope.get(name)!.type, pos);
        scope.set(name, node);
        if (name === output) result = node;
      } else if (!output && stmt.k === "return" && stmt.e) {
        result = check(evaluate(stmt.e), fn.ret, pos);
      } else fail(pos, `unsupported statement ${stmt.k}`);
    }
    this.active.delete(fn);
    return result ?? fail(loc, `missing ${output ?? "return value"} in ${fn.name}`);
  }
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
